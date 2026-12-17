from datetime import datetime, timezone
import smtplib
from typing import Callable

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import SessionLocal
from ..models import EntregaEmail
from .service import EmailService


class EmailDeliveryPersistenceError(RuntimeError):
    """Raised when an email attempt result cannot be persisted."""


def _utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def sanitize_provider_error(error: Exception) -> str:
    if isinstance(error, smtplib.SMTPAuthenticationError):
        return "Falha de autenticacao no provedor de e-mail."
    if isinstance(error, (TimeoutError, smtplib.SMTPServerDisconnected)):
        return "Tempo limite ou desconexao do provedor de e-mail."
    if isinstance(error, (ConnectionError, OSError)):
        return "Falha de conexao com o provedor de e-mail."
    return "Falha no provedor de e-mail."


class ReliableEmailService:
    """Sends email and records its result in an isolated transaction."""

    def __init__(
        self,
        email_service: EmailService,
        session_factory: Callable[[], Session] = SessionLocal,
    ):
        self.email_service = email_service
        self.session_factory = session_factory

    def enviar_e_registrar(
        self,
        *,
        destinatario: str,
        evento: str,
        assunto: str,
        titulo: str,
        mensagem: str,
        notificacao_id: int | None = None,
        action_path: str | None = None,
        action_label: str = "Abrir toojunto",
        chave_idempotencia: str | None = None,
    ) -> EntregaEmail:
        if chave_idempotencia is not None:
            entrega = self._reservar_entrega(
                chave_idempotencia=chave_idempotencia,
                destinatario=destinatario,
                evento=evento,
                notificacao_id=notificacao_id,
            )
            # SUCESSO is final. PENDENTE means another worker owns the send or
            # that provider acceptance was indeterminate; neither is retried blindly.
            if entrega.status in {"SUCESSO", "PENDENTE"}:
                return entrega

        tentado_em = _utc_now()
        status = "SUCESSO"
        enviado_em = None
        erro = None
        try:
            self.email_service.enviar_email(
                destinatario=destinatario,
                assunto=assunto,
                titulo=titulo,
                mensagem=mensagem,
                action_path=action_path,
                action_label=action_label,
            )
            enviado_em = _utc_now()
        except Exception as provider_error:
            status = "FALHA"
            erro = sanitize_provider_error(provider_error)

        db = self.session_factory()
        try:
            if chave_idempotencia is None:
                entrega = EntregaEmail(
                    notificacao_id=notificacao_id,
                    destinatario=destinatario,
                    evento=evento,
                    status=status,
                    tentativas=1,
                    tentado_em=tentado_em,
                    enviado_em=enviado_em,
                    erro=erro,
                )
                db.add(entrega)
            else:
                entrega = db.scalar(
                    select(EntregaEmail).where(
                        EntregaEmail.chave_idempotencia == chave_idempotencia
                    )
                )
                if entrega is None:
                    raise EmailDeliveryPersistenceError(
                        "Reserved email delivery was not found"
                    )
                entrega.status = status
                entrega.tentado_em = tentado_em
                entrega.enviado_em = enviado_em
                entrega.erro = erro
            db.commit()
            db.refresh(entrega)
            db.expunge(entrega)
        except Exception as persistence_error:
            db.rollback()
            raise EmailDeliveryPersistenceError(
                "Email delivery result could not be persisted"
            ) from persistence_error
        finally:
            db.close()
        return entrega

    def _reservar_entrega(
        self,
        *,
        chave_idempotencia: str,
        destinatario: str,
        evento: str,
        notificacao_id: int | None,
    ) -> EntregaEmail:
        db = self.session_factory()
        try:
            existente = db.scalar(
                select(EntregaEmail).where(
                    EntregaEmail.chave_idempotencia == chave_idempotencia
                ).with_for_update()
            )
            if existente is not None:
                if existente.status != "FALHA":
                    db.expunge(existente)
                    return existente
                existente.status = "PENDENTE"
                existente.tentativas += 1
                existente.tentado_em = _utc_now()
                existente.erro = None
                db.commit()
                db.refresh(existente)
                db.expunge(existente)
                # The caller owns this freshly reserved retry.
                existente.status = "RESERVADO"
                return existente

            entrega = EntregaEmail(
                notificacao_id=notificacao_id,
                destinatario=destinatario,
                evento=evento,
                chave_idempotencia=chave_idempotencia,
                status="PENDENTE",
                tentativas=1,
                tentado_em=_utc_now(),
            )
            db.add(entrega)
            db.commit()
            db.refresh(entrega)
            db.expunge(entrega)
            entrega.status = "RESERVADO"
            return entrega
        except IntegrityError:
            db.rollback()
            existente = db.scalar(
                select(EntregaEmail).where(
                    EntregaEmail.chave_idempotencia == chave_idempotencia
                )
            )
            if existente is None:
                raise EmailDeliveryPersistenceError(
                    "Concurrent email reservation could not be loaded"
                )
            db.expunge(existente)
            return existente
        finally:
            db.close()
