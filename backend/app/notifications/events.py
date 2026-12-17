from datetime import date
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..config import settings
from ..email import (
    EmailDeliveryPersistenceError,
    EmailService,
    ReliableEmailService,
)
from ..formatting import format_person_name
from ..models import Grupo, Notificacao, Participante, Usuario
from .service import NotificationService
from .financial import (
    FinancialMessage,
    build_daily_financial_message,
    build_rejected_payment_message,
)


def _reliable_email_service() -> ReliableEmailService:
    return ReliableEmailService(EmailService(settings))


def _notify_user(
    *,
    recipient: Usuario,
    event: str,
    title: str,
    message: str,
    reference: str,
    action_label: str,
    db: Session,
    email_subject: str | None = None,
    email_message: str | None = None,
) -> Notificacao:
    notification = NotificationService.criar_notificacao(
        usuario_id=recipient.id,
        tipo=event,
        titulo=title,
        mensagem=message,
        referencia_contextual=reference,
        db=db,
    )
    try:
        _reliable_email_service().enviar_e_registrar(
            destinatario=recipient.email,
            evento=event,
            assunto=email_subject or title,
            titulo=title,
            mensagem=email_message or message,
            notificacao_id=notification.id,
            action_path=reference,
            action_label=action_label,
        )
    except EmailDeliveryPersistenceError:
        # The domain operation and in-app notification are already committed.
        # Delivery persistence/provider failures must not undo either one.
        pass
    return notification


def _notify_user_once(
    *,
    recipient: Usuario,
    event: str,
    title: str,
    message: str,
    reference: str,
    action_label: str,
    db: Session,
) -> Notificacao:
    existing = db.scalar(
        select(Notificacao).where(
            Notificacao.usuario_id == recipient.id,
            Notificacao.tipo == event,
            Notificacao.mensagem == message,
            Notificacao.referencia_contextual == reference,
        )
    )
    if existing is not None:
        return existing
    return _notify_user(
        recipient=recipient,
        event=event,
        title=title,
        message=message,
        reference=reference,
        action_label=action_label,
        db=db,
    )


def _notify_financial_daily(
    *,
    recipient: Usuario,
    group: Grupo,
    cycle_number: int,
    participant_id: int,
    local_date: date,
    content: FinancialMessage,
    db: Session,
) -> Notificacao:
    key_base = (
        f"financeiro:grupo:{group.id}:ciclo:{cycle_number}:"
        f"participante:{participant_id}:{local_date.isoformat()}"
    )
    internal_key = f"{key_base}:IN_APP"
    try:
        notification = NotificationService.criar_notificacao(
            usuario_id=recipient.id,
            tipo=content.event,
            titulo=content.title,
            mensagem=content.internal_message,
            referencia_contextual=f"/groups/{group.id}",
            chave_idempotencia=internal_key,
            db=db,
        )
    except IntegrityError:
        db.rollback()
        notification = db.scalar(
            select(Notificacao).where(
                Notificacao.chave_idempotencia == internal_key
            )
        )
        if notification is None:
            raise

    try:
        _reliable_email_service().enviar_e_registrar(
            destinatario=recipient.email,
            evento=content.event,
            assunto=content.email_subject,
            titulo=content.title,
            mensagem=content.email_body,
            notificacao_id=notification.id,
            action_path=f"/groups/{group.id}",
            action_label=content.action_label,
            chave_idempotencia=f"{key_base}:EMAIL",
        )
    except EmailDeliveryPersistenceError:
        pass
    return notification


def notificar_cobranca_diaria(
    grupo: Grupo,
    numero_ciclo: int,
    pagador: Usuario,
    participante_id: int,
    recebedor_nome: str,
    valor: Decimal,
    prazo: date,
    dias_ate_prazo: int,
    data_local: date,
    pagamento_rejeitado: bool,
    db: Session,
) -> Notificacao:
    content = build_daily_financial_message(
        recipient_name=pagador.nome,
        group_name=grupo.nome,
        cycle_number=numero_ciclo,
        total_cycles=grupo.quantidade_ciclos,
        contemplated_name=recebedor_nome,
        amount=valor,
        due_date=prazo,
        days_until_due=dias_ate_prazo,
        previously_rejected=pagamento_rejeitado,
    )
    return _notify_financial_daily(
        recipient=pagador,
        group=grupo,
        cycle_number=numero_ciclo,
        participant_id=participante_id,
        local_date=data_local,
        content=content,
        db=db,
    )


def notificar_convite_aceito(
    grupo: Grupo,
    participante: Usuario,
    db: Session,
) -> Notificacao:
    gestor = db.get(Usuario, grupo.gestor_id)
    return _notify_user(
        recipient=gestor,
        event="CONVITE_ACEITO",
        title="Convite aceito",
        message=(
            f"{format_person_name(participante.nome)} entrou no grupo "
            f"{grupo.nome}."
        ),
        reference=f"/groups/{grupo.id}",
        action_label="Ver grupo",
        db=db,
    )


def notificar_convite_recusado(
    grupo: Grupo,
    convidado: Usuario,
    db: Session,
) -> Notificacao:
    gestor = db.get(Usuario, grupo.gestor_id)
    return _notify_user(
        recipient=gestor,
        event="CONVITE_RECUSADO",
        title="Convite recusado",
        message=(
            f"{format_person_name(convidado.nome)} recusou o convite para "
            f"{grupo.nome}."
        ),
        reference=f"/groups/{grupo.id}",
        action_label="Ver grupo",
        db=db,
    )


def notificar_grupo_completo(grupo: Grupo, db: Session) -> list[Notificacao]:
    recipients = db.scalars(
        select(Usuario)
        .join(Participante, Participante.usuario_id == Usuario.id)
        .where(Participante.grupo_id == grupo.id)
        .order_by(Usuario.id)
    ).all()
    notifications = []
    for recipient in recipients:
        action_label = (
            "Fazer sorteio" if recipient.id == grupo.gestor_id else "Ver grupo"
        )
        notifications.append(
            _notify_user(
                recipient=recipient,
                event="GRUPO_COMPLETO",
                title="Grupo completo",
                message=f"O grupo {grupo.nome} esta completo.",
                reference=f"/groups/{grupo.id}",
                action_label=action_label,
                db=db,
            )
        )
    return notifications


def notificar_sorteio_realizado(
    grupo: Grupo,
    db: Session,
) -> list[Notificacao]:
    recipients = db.scalars(
        select(Usuario)
        .join(Participante, Participante.usuario_id == Usuario.id)
        .where(Participante.grupo_id == grupo.id)
        .order_by(Usuario.id)
    ).all()
    return [
        _notify_user(
            recipient=recipient,
            event="SORTEIO_REALIZADO",
            title="Sorteio realizado",
            message=(
                f"A ordem de recebimento do grupo {grupo.nome} foi definida."
            ),
            reference=f"/groups/{grupo.id}",
            action_label="Ver grupo",
            db=db,
        )
        for recipient in recipients
    ]


def notificar_ciclo_iniciado(
    grupo: Grupo,
    numero_ciclo: int,
    db: Session,
) -> list[Notificacao]:
    recipients = db.scalars(
        select(Usuario)
        .join(Participante, Participante.usuario_id == Usuario.id)
        .where(Participante.grupo_id == grupo.id)
        .order_by(Usuario.id)
    ).all()
    return [
        _notify_user(
            recipient=recipient,
            event="CICLO_INICIADO",
            title="Novo ciclo iniciado",
            message=f"O ciclo {numero_ciclo} do grupo {grupo.nome} foi iniciado.",
            reference=f"/groups/{grupo.id}",
            action_label="Ver grupo",
            db=db,
        )
        for recipient in recipients
    ]


def notificar_pagamento_vencendo(
    grupo: Grupo,
    numero_ciclo: int,
    pagador: Usuario,
    prazo: date,
    db: Session,
) -> Notificacao:
    return _notify_user_once(
        recipient=pagador,
        event="PAGAMENTO_VENCENDO",
        title="Pagamento próximo do prazo",
        message=(
            f"O pagamento do ciclo {numero_ciclo} do grupo {grupo.nome} "
            f"vence em {prazo.strftime('%d/%m/%Y')}."
        ),
        reference=f"/groups/{grupo.id}",
        action_label="Ver pagamento",
        db=db,
    )


def notificar_pagamento_confirmado(
    grupo: Grupo,
    numero_ciclo: int,
    pagador: Usuario,
    db: Session,
) -> Notificacao:
    return _notify_user_once(
        recipient=pagador,
        event="PAGAMENTO_CONFIRMADO",
        title="Pagamento confirmado",
        message=(
            f"Seu pagamento do ciclo {numero_ciclo} do grupo {grupo.nome} "
            "foi confirmado."
        ),
        reference=f"/groups/{grupo.id}",
        action_label="Ver grupo",
        db=db,
    )


def notificar_pagamento_informado(
    grupo: Grupo,
    numero_ciclo: int,
    contemplado: Usuario,
    db: Session,
) -> Notificacao:
    return _notify_user(
        recipient=contemplado,
        event="PAGAMENTO_INFORMADO",
        title="Pagamento informado",
        message=(
            "Um participante informou um pagamento do ciclo atual. "
            "Confirme ou rejeite o recebimento."
        ),
        reference=f"/groups/{grupo.id}",
        action_label="Ver pagamentos",
        db=db,
    )


def notificar_pagamento_rejeitado(
    grupo: Grupo,
    numero_ciclo: int,
    pagador: Usuario,
    db: Session,
    recebedor_nome: str | None = None,
    valor: Decimal | None = None,
) -> Notificacao:
    if recebedor_nome is None or valor is None:
        return _notify_user(
            recipient=pagador,
            event="PAGAMENTO_REJEITADO",
            title="Pagamento rejeitado",
            message=(
                "O pagamento informado não foi confirmado pelo contemplado. "
                "Acesse o grupo para verificar e regularizar seu compromisso."
            ),
            reference=f"/groups/{grupo.id}",
            action_label="Verificar pagamento",
            db=db,
        )
    content = build_rejected_payment_message(
        recipient_name=pagador.nome,
        group_name=grupo.nome,
        cycle_number=numero_ciclo,
        total_cycles=grupo.quantidade_ciclos,
        contemplated_name=recebedor_nome,
        amount=valor,
    )
    return _notify_user(
        recipient=pagador,
        event=content.event,
        title=content.title,
        message=content.internal_message,
        reference=f"/groups/{grupo.id}",
        action_label=content.action_label,
        db=db,
        email_subject=content.email_subject,
        email_message=content.email_body,
    )


def notificar_pagamento_atrasado(
    grupo: Grupo,
    numero_ciclo: int,
    pagador: Usuario,
    db: Session,
) -> Notificacao:
    return _notify_user_once(
        recipient=pagador,
        event="PAGAMENTO_ATRASADO",
        title="Pagamento atrasado",
        message=(
            f"O pagamento do ciclo {numero_ciclo} do grupo {grupo.nome} "
            "está atrasado."
        ),
        reference=f"/groups/{grupo.id}",
        action_label="Ver pagamento",
        db=db,
    )


def notificar_grupo_cancelado(grupo: Grupo, db: Session) -> list[Notificacao]:
    recipients = db.scalars(
        select(Usuario)
        .join(Participante, Participante.usuario_id == Usuario.id)
        .where(
            Participante.grupo_id == grupo.id,
            Usuario.id != grupo.gestor_id,
        )
        .order_by(Usuario.id)
    ).all()
    return [
        _notify_user(
            recipient=recipient,
            event="GRUPO_CANCELADO",
            title="Grupo cancelado",
            message=f"O grupo {grupo.nome} foi cancelado.",
            reference=f"/groups/{grupo.id}",
            action_label="Ver meus grupos",
            db=db,
        )
        for recipient in recipients
    ]
