from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models import Convite, Grupo, Participante, RecusaConvite, Usuario
from ..notifications.events import (
    notificar_convite_aceito,
    notificar_convite_recusado,
    notificar_grupo_completo,
)
from .schemas import (
    AceiteConviteResposta,
    ConvitePublicoResposta,
    RecusaConviteResposta,
)


def _convite_indisponivel() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="Convite não encontrado ou indisponível.",
    )


def _quantidade_associada(grupo_id: int, db: Session) -> int:
    return db.scalar(
        select(func.count(Participante.id)).where(
            Participante.grupo_id == grupo_id
        )
    ) or 0


def consultar_convite(
    token: str,
    db: Session,
) -> ConvitePublicoResposta:
    grupo = db.scalar(
        select(Grupo)
        .join(Convite, Convite.grupo_id == Grupo.id)
        .where(Convite.token == token)
    )
    if grupo is None or grupo.status != "RASCUNHO":
        raise _convite_indisponivel()

    quantidade_associada = _quantidade_associada(grupo.id, db)
    vagas_disponiveis = grupo.quantidade_participantes - quantidade_associada
    if vagas_disponiveis <= 0:
        raise _convite_indisponivel()

    gestor_nome = db.scalar(
        select(Usuario.nome).where(Usuario.id == grupo.gestor_id)
    )

    return ConvitePublicoResposta(
        group_name=grupo.nome,
        manager_name=gestor_nome,
        quota_value=grupo.valor_cota,
        valor_premio=grupo.valor_premio,
        participant_limit=grupo.quantidade_participantes,
        quantidade_ciclos=grupo.quantidade_ciclos,
        available_slots=vagas_disponiveis,
        start_date=grupo.data_inicio.date(),
        compensacao_modelo=grupo.compensacao_modelo,
        compensacao_taxa_anual=grupo.compensacao_taxa_anual,
        compensacao_total=grupo.compensacao_total,
        valor_cota_ultimo_ciclo=grupo.valor_cota_ultimo_ciclo,
        total_previsto_ultimo_contemplado=(
            grupo.total_previsto_ultimo_contemplado
        ),
        compensacao_somente_ultimo_ciclo=(grupo.compensacao_somente_ultimo_ciclo),
    )


def aceitar_convite(
    token: str,
    usuario: Usuario,
    db: Session,
) -> AceiteConviteResposta:
    resultado = db.execute(
        select(Grupo, Convite)
        .join(Convite, Convite.grupo_id == Grupo.id)
        .where(Convite.token == token)
        .with_for_update(of=Grupo)
    ).first()
    if resultado is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Convite não encontrado.",
        )

    grupo, convite = resultado
    if grupo.status != "RASCUNHO":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Este Grupo não permite mais entradas.",
        )

    participacao_existente = db.scalar(
        select(Participante).where(
            Participante.grupo_id == grupo.id,
            Participante.usuario_id == usuario.id,
        )
    )
    if grupo.gestor_id == usuario.id or participacao_existente is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Você já participa deste Grupo.",
        )

    recusa_existente = db.scalar(
        select(RecusaConvite).where(
            RecusaConvite.convite_id == convite.id,
            RecusaConvite.usuario_id == usuario.id,
        )
    )
    if recusa_existente is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Você já recusou este convite.",
        )

    if _quantidade_associada(grupo.id, db) >= grupo.quantidade_participantes:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Este Grupo não possui vagas disponíveis.",
        )

    participante = Participante(
        grupo_id=grupo.id,
        usuario_id=usuario.id,
        ordem_sorteio=None,
        status="ATIVO",
    )
    try:
        db.add(participante)
        db.commit()
        db.refresh(participante)
    except Exception:
        db.rollback()
        raise

    notificar_convite_aceito(grupo, usuario, db)
    if _quantidade_associada(grupo.id, db) == grupo.quantidade_participantes:
        notificar_grupo_completo(grupo, db)

    return AceiteConviteResposta(
        group_id=participante.grupo_id,
        participant_id=participante.id,
        status=participante.status,
    )


def recusar_convite(
    token: str,
    usuario: Usuario,
    db: Session,
) -> RecusaConviteResposta:
    resultado = db.execute(
        select(Grupo, Convite)
        .join(Convite, Convite.grupo_id == Grupo.id)
        .where(Convite.token == token)
        .with_for_update(of=Grupo)
    ).first()
    if resultado is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Convite não encontrado.",
        )

    grupo, convite = resultado
    if grupo.status != "RASCUNHO":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Este Grupo não permite mais entradas.",
        )

    participacao_existente = db.scalar(
        select(Participante).where(
            Participante.grupo_id == grupo.id,
            Participante.usuario_id == usuario.id,
        )
    )
    if grupo.gestor_id == usuario.id or participacao_existente is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Você já participa deste Grupo.",
        )

    recusa_existente = db.scalar(
        select(RecusaConvite).where(
            RecusaConvite.convite_id == convite.id,
            RecusaConvite.usuario_id == usuario.id,
        )
    )
    if recusa_existente is not None:
        return RecusaConviteResposta(
            group_id=grupo.id,
            status=recusa_existente.status,
        )

    recusa = RecusaConvite(
        convite_id=convite.id,
        usuario_id=usuario.id,
        status="RECUSADO",
    )
    try:
        db.add(recusa)
        db.commit()
        db.refresh(recusa)
    except Exception:
        db.rollback()
        raise

    notificar_convite_recusado(grupo, usuario, db)
    return RecusaConviteResposta(group_id=grupo.id, status=recusa.status)
