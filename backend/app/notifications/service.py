from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models import Notificacao, Usuario


class NotificationValidationError(ValueError):
    """Raised when notification data does not satisfy the persistence contract."""


class NotificationRecipientNotFoundError(LookupError):
    """Raised when the notification recipient does not exist."""


class NotificationNotFoundError(LookupError):
    """Raised when a notification is unavailable to the current user."""


class NotificationService:
    """Central entry point for creating and persisting notifications."""

    @staticmethod
    def _required_text(value: object, field: str, max_length: int | None) -> str:
        if not isinstance(value, str) or not value.strip():
            raise NotificationValidationError(f"{field} must be a non-empty string")
        normalized = value.strip()
        if max_length is not None and len(normalized) > max_length:
            raise NotificationValidationError(
                f"{field} must contain at most {max_length} characters"
            )
        return normalized

    @staticmethod
    def _optional_reference(value: object) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise NotificationValidationError(
                "referencia_contextual must be a string or None"
            )
        normalized = value.strip()
        if not normalized:
            return None
        if len(normalized) > 255:
            raise NotificationValidationError(
                "referencia_contextual must contain at most 255 characters"
            )
        return normalized

    @classmethod
    def criar_notificacao(
        cls,
        *,
        usuario_id: int,
        tipo: str,
        titulo: str,
        mensagem: str,
        db: Session,
        referencia_contextual: str | None = None,
        chave_idempotencia: str | None = None,
    ) -> Notificacao:
        if isinstance(usuario_id, bool) or not isinstance(usuario_id, int):
            raise NotificationValidationError("usuario_id must be an integer")
        if usuario_id <= 0:
            raise NotificationValidationError("usuario_id must be greater than zero")

        tipo_normalizado = cls._required_text(tipo, "tipo", 80)
        titulo_normalizado = cls._required_text(titulo, "titulo", 160)
        mensagem_normalizada = cls._required_text(mensagem, "mensagem", None)
        referencia_normalizada = cls._optional_reference(referencia_contextual)

        try:
            destinatario = db.scalar(
                select(Usuario).where(Usuario.id == usuario_id)
            )
            if destinatario is None:
                raise NotificationRecipientNotFoundError(
                    "Notification recipient was not found"
                )

            notificacao = Notificacao(
                usuario_id=usuario_id,
                tipo=tipo_normalizado,
                titulo=titulo_normalizado,
                mensagem=mensagem_normalizada,
                referencia_contextual=referencia_normalizada,
                chave_idempotencia=chave_idempotencia,
            )
            db.add(notificacao)
            db.commit()
            db.refresh(notificacao)
            return notificacao
        except Exception:
            db.rollback()
            raise

    @staticmethod
    def listar_notificacoes_do_usuario(
        usuario: Usuario,
        db: Session,
    ) -> list[Notificacao]:
        return list(
            db.scalars(
                select(Notificacao)
                .where(Notificacao.usuario_id == usuario.id)
                .order_by(Notificacao.created_at.desc(), Notificacao.id.desc())
            ).all()
        )

    @staticmethod
    def contar_notificacoes_nao_lidas(
        usuario: Usuario,
        db: Session,
    ) -> int:
        return db.scalar(
            select(func.count(Notificacao.id)).where(
                Notificacao.usuario_id == usuario.id,
                Notificacao.status == "NAO_LIDA",
            )
        ) or 0

    @staticmethod
    def marcar_como_lida(
        notificacao_id: int,
        usuario: Usuario,
        db: Session,
    ) -> Notificacao:
        notificacao = db.scalar(
            select(Notificacao).where(
                Notificacao.id == notificacao_id,
                Notificacao.usuario_id == usuario.id,
            )
        )
        if notificacao is None:
            raise NotificationNotFoundError(
                "Notification was not found for the current user"
            )
        if notificacao.status == "LIDA":
            return notificacao

        try:
            notificacao.status = "LIDA"
            notificacao.lida_em = datetime.now(timezone.utc).replace(tzinfo=None)
            db.commit()
            db.refresh(notificacao)
            return notificacao
        except Exception:
            db.rollback()
            raise
