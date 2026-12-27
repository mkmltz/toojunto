from time import monotonic, sleep

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, EmailStr, Field, SecretStr
from sqlalchemy.exc import SQLAlchemyError

from ..config import settings
from ..db import get_db
from . import recovery


class RecoveryRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def sanitized(request):
            try:
                return await handler(request)
            except RequestValidationError:
                raise HTTPException(422, "Dados de recuperação inválidos.") from None

        return sanitized


class RecoveryRequest(BaseModel):
    email: EmailStr


class ResetRequest(BaseModel):
    token: SecretStr = Field(max_length=256)
    new_password: SecretStr = Field(min_length=8, max_length=128)


class RecoveryAccepted(BaseModel):
    message: str


router = APIRouter(prefix="/auth", tags=["Autenticação"], route_class=RecoveryRoute)


def limited(db, scopes):
    secret = settings.password_recovery_secret
    if secret is None:
        raise HTTPException(503, "Recuperação temporariamente indisponível.")
    try:
        with db.begin():
            retry = recovery.apply_limits(db, secret.get_secret_value(), scopes)
    except SQLAlchemyError:
        raise HTTPException(503, "Recuperação temporariamente indisponível.") from None
    if retry:
        raise HTTPException(429, "Muitas tentativas.", headers={"Retry-After": str(retry)})


def client_ip(request):
    # Uvicorn may resolve forwarded addresses for explicitly trusted peers.
    # Do not parse forwarding headers directly.
    return request.client.host if request.client else "unknown"


@router.post("/password-recovery", status_code=202, response_model=RecoveryAccepted)
def request_recovery(data: RecoveryRequest, request: Request, db=Depends(get_db)):
    started = monotonic()
    limited(db, (
        ("recovery-ip", client_ip(request), settings.recovery_ip_limit, settings.recovery_ip_window),
        ("recovery-account", data.email.lower(), settings.recovery_account_limit,
         settings.recovery_account_window),
    ))
    try:
        with db.begin():
            recovery.enqueue(db, data.email)
    except SQLAlchemyError:
        raise HTTPException(503, "Recuperação temporariamente indisponível.") from None
    sleep(max(0, 0.100 - (monotonic() - started)))
    return RecoveryAccepted(
        message="Se o e-mail estiver cadastrado, você receberá as instruções para redefinir sua senha."
    )


@router.post("/password-reset", status_code=204)
def reset_password(data: ResetRequest, request: Request, db=Depends(get_db)):
    token_hash = recovery.digest(data.token.get_secret_value())
    limited(db, (
        ("reset-ip", client_ip(request), settings.reset_attempt_limit, settings.reset_attempt_window),
        ("reset-token", token_hash, settings.reset_attempt_limit, settings.reset_attempt_window),
    ))
    try:
        with db.begin():
            success = recovery.consume(db, token_hash, data.new_password.get_secret_value())
    except SQLAlchemyError:
        raise HTTPException(503, "Recuperação temporariamente indisponível.") from None
    if not success:
        raise HTTPException(400, "Link inválido ou expirado.")
    return Response(status_code=204)
