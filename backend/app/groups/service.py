import secrets
from datetime import date, datetime, time, timedelta
from decimal import Decimal, ROUND_HALF_UP

from fastapi import HTTPException, status
from sqlalchemy import func, select, tuple_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..models import (
    Ciclo,
    Convite,
    Grupo,
    Notificacao,
    Pagamento,
    Participante,
    Usuario,
)
from ..notifications.events import (
    notificar_ciclo_iniciado,
    notificar_cobranca_diaria,
    notificar_grupo_cancelado,
    notificar_pagamento_confirmado,
    notificar_pagamento_informado,
    notificar_pagamento_rejeitado,
    notificar_sorteio_realizado,
)
from .schemas import (
    CategoriaGrupo,
    ConviteResposta,
    GrupoAtualizacao,
    GrupoComPapelResposta,
    GrupoCriacao,
    GrupoDetalheResposta,
    GrupoListaResposta,
    GrupoResposta,
    FormacaoGrupoResposta,
    IntegranteGrupoResposta,
    PapelGrupo,
    PosicaoSorteioResposta,
    CicloResposta,
    ProgressoGrupoResposta,
    SituacaoCiclo,
    ObrigacaoPagamentoResposta,
    SituacaoObrigacao,
    SimulacaoCompensacaoEntrada,
    SimulacaoCompensacaoResposta,
)
from .compensation import (
    MODELO_COMPENSACAO_B,
    TAXA_ANUAL_COMPENSACAO,
    valores_ultimo_ciclo,
)
from .deadlines import calcular_prazo_pagamento, data_atual_negocio


def _normalizar_nome_grupo(nome: str) -> str:
    return " ".join(nome.split()).casefold()


def _garantir_nome_disponivel(
    nome: str,
    gestor_id: int,
    db: Session,
    grupo_id_ignorado: int | None = None,
) -> None:
    db.scalar(
        select(Usuario.id)
        .where(Usuario.id == gestor_id)
        .with_for_update()
    )
    consulta = select(Grupo).where(
        Grupo.gestor_id == gestor_id,
        Grupo.status.notin_(("ENCERRADO", "CANCELADO")),
    )
    if grupo_id_ignorado is not None:
        consulta = consulta.where(Grupo.id != grupo_id_ignorado)
    nome_normalizado = _normalizar_nome_grupo(nome)
    conflito = next(
        (
            grupo
            for grupo in db.scalars(consulta).all()
            if _normalizar_nome_grupo(grupo.nome) == nome_normalizado
        ),
        None,
    )
    if conflito is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f'Você já possui um grupo ativo chamado "{conflito.nome}". '
                "Escolha outro nome para o novo grupo."
            ),
        )


def criar_grupo(
    dados: GrupoCriacao,
    gestor: Usuario,
    db: Session,
) -> Grupo:
    _garantir_nome_disponivel(dados.nome, gestor.id, db)
    grupo = Grupo(
        nome=dados.nome,
        gestor_id=gestor.id,
        valor_cota=dados.valor_cota,
        valor_premio=dados.valor_cota * dados.quantidade_participantes,
        quantidade_participantes=dados.quantidade_participantes,
        quantidade_ciclos=dados.quantidade_ciclos,
        compensacao_modelo=MODELO_COMPENSACAO_B,
        compensacao_taxa_anual=TAXA_ANUAL_COMPENSACAO,
        data_inicio=datetime.combine(dados.data_inicio, time.min),
        status="RASCUNHO",
    )

    try:
        db.add(grupo)
        db.flush()
        db.add(
            Participante(
                grupo_id=grupo.id,
                usuario_id=gestor.id,
                ordem_sorteio=None,
                status="ATIVO",
            )
        )
        db.commit()
        db.refresh(grupo)
    except Exception:
        db.rollback()
        raise

    return grupo


def simular_compensacao(
    dados: SimulacaoCompensacaoEntrada,
) -> SimulacaoCompensacaoResposta:
    compensacao, _ = valores_ultimo_ciclo(
        dados.valor_cota,
        dados.quantidade_participantes,
        list(range(1, dados.quantidade_participantes)),
        TAXA_ANUAL_COMPENSACAO,
    )
    valor_premio = dados.valor_cota * dados.quantidade_participantes
    total_transferido = (
        dados.valor_cota * (dados.quantidade_participantes - 1)
        + compensacao
    )
    valor_cota_ultimo = (
        dados.valor_cota
        + compensacao / (dados.quantidade_participantes - 1)
    ).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return SimulacaoCompensacaoResposta(
        valor_cota=dados.valor_cota,
        quantidade_participantes=dados.quantidade_participantes,
        quantidade_ciclos=dados.quantidade_participantes,
        compensacao_modelo=MODELO_COMPENSACAO_B,
        compensacao_taxa_anual=TAXA_ANUAL_COMPENSACAO,
        compensacao_total=compensacao,
        valor_cota_ultimo_ciclo=valor_cota_ultimo,
        valor_previsto_pagador_ultimo_ciclo=valor_cota_ultimo,
        valor_premio=valor_premio,
        total_previsto_ultimo_contemplado=valor_premio + compensacao,
        total_efetivamente_transferido_ultimo_ciclo=total_transferido,
        compensacao_somente_ultimo_ciclo=True,
    )


def _grupo_com_papel(
    grupo: Grupo,
    usuario: Usuario,
    gestor_nome: str,
) -> GrupoComPapelResposta:
    papel = (
        PapelGrupo.GESTOR
        if grupo.gestor_id == usuario.id
        else PapelGrupo.PARTICIPANTE
    )
    dados_grupo = GrupoResposta.model_validate(grupo).model_dump()
    return GrupoComPapelResposta(
        **dados_grupo,
        papel=papel,
        gestor_nome=gestor_nome,
    )


def listar_grupos_do_usuario(
    usuario: Usuario,
    db: Session,
    categoria: CategoriaGrupo | None = None,
) -> list[GrupoListaResposta]:
    participacao_ativa = (
        select(Participante.id)
        .where(
            Participante.grupo_id == Grupo.id,
            Participante.usuario_id == usuario.id,
            Participante.status == "ATIVO",
        )
        .exists()
    )
    ocupacao = (
        select(
            Participante.grupo_id.label("grupo_id"),
            func.count(Participante.id).label("quantidade_atual"),
        )
        .group_by(Participante.grupo_id)
        .subquery()
    )
    consulta = (
        select(
            Grupo,
            Usuario.nome,
            func.coalesce(ocupacao.c.quantidade_atual, 0),
        )
        .join(Usuario, Usuario.id == Grupo.gestor_id)
        .outerjoin(ocupacao, ocupacao.c.grupo_id == Grupo.id)
        .where(participacao_ativa)
        .order_by(Grupo.created_at.desc(), Grupo.id.desc())
    )
    if categoria == CategoriaGrupo.ACOMPANHAMENTO:
        consulta = consulta.where(
            Grupo.status.in_(("RASCUNHO", "SORTEIO", "ATIVO"))
        )
    elif categoria == CategoriaGrupo.HISTORICO:
        consulta = consulta.where(Grupo.status.in_(("ENCERRADO", "CANCELADO")))
    grupos = db.execute(consulta).all()
    ids_ativos = [grupo.id for grupo, _, _ in grupos if grupo.status == "ATIVO"]
    integrantes_por_grupo: dict[int, list[tuple[Participante, Usuario]]] = {
        grupo_id: [] for grupo_id in ids_ativos
    }
    ciclos_concluidos: dict[int, set[int]] = {grupo_id: set() for grupo_id in ids_ativos}
    if ids_ativos:
        for participante, integrante in db.execute(
            select(Participante, Usuario)
            .join(Usuario, Usuario.id == Participante.usuario_id)
            .where(
                Participante.grupo_id.in_(ids_ativos),
                Participante.status == "ATIVO",
            )
            .order_by(Participante.id)
        ).all():
            integrantes_por_grupo[participante.grupo_id].append(
                (participante, integrante)
            )
        for grupo_id, numero in db.execute(
            select(Ciclo.grupo_id, Ciclo.numero).where(
                Ciclo.grupo_id.in_(ids_ativos),
                Ciclo.status == "CONCLUIDO",
            )
        ).all():
            ciclos_concluidos[grupo_id].add(numero)

    ciclos_atuais = {
        grupo.id: _numero_ciclo_atual_por_concluidos(
            grupo, ciclos_concluidos.get(grupo.id, set())
        )
        for grupo, _, _ in grupos
        if grupo.status == "ATIVO"
    }
    pagamentos_atuais: dict[tuple[int, int], Pagamento] = {}
    pares_ciclos_atuais = [
        (grupo_id, numero)
        for grupo_id, numero in ciclos_atuais.items()
        if numero >= 1
    ]
    if pares_ciclos_atuais:
        for ciclo, pagamento in db.execute(
            select(Ciclo, Pagamento)
            .outerjoin(Pagamento, Pagamento.ciclo_id == Ciclo.id)
            .where(tuple_(Ciclo.grupo_id, Ciclo.numero).in_(pares_ciclos_atuais))
        ).all():
            if pagamento is not None:
                pagamentos_atuais[(ciclo.grupo_id, pagamento.pagador_id)] = pagamento

    respostas = []
    for grupo, gestor_nome, quantidade_atual in grupos:
        ciclo_atual = None
        data_prevista_recebimento = None
        situacao_recebimento = None
        valor_obrigacao_atual = None
        prazo_obrigacao_atual = None
        dias_ate_prazo_obrigacao_atual = None
        alerta_prazo_obrigacao_atual = None
        situacao_obrigacao_atual = None
        status_registro_obrigacao_atual = None
        if grupo.status == "ATIVO":
            concluidos = ciclos_concluidos.get(grupo.id, set())
            ciclo_atual = ciclos_atuais[grupo.id]
            integrantes = integrantes_por_grupo.get(grupo.id, [])
            participante_usuario = next(
                (participante for participante, _ in integrantes
                 if participante.usuario_id == usuario.id),
                None,
            )
            posicao = (
                participante_usuario.ordem_sorteio
                if participante_usuario is not None else None
            )
            if posicao is not None:
                data_prevista_recebimento = _data_prevista_recebimento(
                    grupo, posicao
                )
                situacao_recebimento = (
                    SituacaoCiclo.CONCLUIDO
                    if posicao in concluidos
                    else SituacaoCiclo.ATUAL
                    if posicao == ciclo_atual
                    else SituacaoCiclo.PROXIMO
                )
            contemplados = [
                participante for participante, _ in integrantes
                if participante.ordem_sorteio == ciclo_atual
            ]
            if (
                participante_usuario is not None
                and len(integrantes) == grupo.quantidade_participantes
                and len(contemplados) == 1
                and participante_usuario.id != contemplados[0].id
            ):
                valores = _valores_obrigacoes(
                    grupo, integrantes, contemplados[0], ciclo_atual
                )
                pagamento = pagamentos_atuais.get(
                    (grupo.id, participante_usuario.id)
                )
                data_prevista_ciclo = _data_prevista_recebimento(
                    grupo, ciclo_atual
                )
                valor_obrigacao_atual = valores[participante_usuario.id]
                prazo = calcular_prazo_pagamento(data_prevista_ciclo)
                prazo_obrigacao_atual = prazo.data_vencimento
                dias_ate_prazo_obrigacao_atual = prazo.dias_restantes
                alerta_prazo_obrigacao_atual = prazo.em_alerta and (
                    pagamento is None or pagamento.status == "REJEITADO"
                )
                situacao_obrigacao_atual = _classificar_situacao_obrigacao(
                    pagamento, prazo.dias_restantes
                )
                status_registro_obrigacao_atual = (
                    pagamento.status if pagamento is not None else None
                )
        respostas.append(GrupoListaResposta(
            **_grupo_com_papel(grupo, usuario, gestor_nome).model_dump(),
            vagas_disponiveis=max(
                grupo.quantidade_participantes - quantidade_atual, 0
            ),
            ciclo_atual=ciclo_atual,
            data_prevista_recebimento=data_prevista_recebimento,
            situacao_recebimento=situacao_recebimento,
            valor_obrigacao_atual=valor_obrigacao_atual,
            prazo_obrigacao_atual=prazo_obrigacao_atual,
            dias_ate_prazo_obrigacao_atual=dias_ate_prazo_obrigacao_atual,
            alerta_prazo_obrigacao_atual=alerta_prazo_obrigacao_atual,
            situacao_obrigacao_atual=situacao_obrigacao_atual,
            status_registro_obrigacao_atual=status_registro_obrigacao_atual,
        ))
    return respostas


def _data_prevista_recebimento(grupo: Grupo, posicao: int) -> date:
    return (grupo.data_inicio + timedelta(days=(posicao - 1) * 30)).date()


def obter_grupo_do_usuario(
    grupo_id: int,
    usuario: Usuario,
    db: Session,
) -> GrupoDetalheResposta:
    participacao_ativa = (
        select(Participante.id)
        .where(
            Participante.grupo_id == Grupo.id,
            Participante.usuario_id == usuario.id,
            Participante.status == "ATIVO",
        )
        .exists()
    )
    resultado = db.execute(
        select(Grupo, Usuario.nome)
        .join(Usuario, Usuario.id == Grupo.gestor_id)
        .where(
            Grupo.id == grupo_id,
            participacao_ativa,
        )
    ).one_or_none()
    if resultado is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Grupo não encontrado.",
        )
    grupo, gestor_nome = resultado
    integrantes = db.execute(
        select(Participante, Usuario)
        .join(Usuario, Usuario.id == Participante.usuario_id)
        .where(Participante.grupo_id == grupo.id)
        .order_by(
            (Participante.usuario_id != grupo.gestor_id),
            Participante.id,
        )
    ).all()
    quantidade_atual = len(integrantes)
    formacao = FormacaoGrupoResposta(
        quantidade_atual=quantidade_atual,
        limite=grupo.quantidade_participantes,
        vagas_disponiveis=max(
            grupo.quantidade_participantes - quantidade_atual,
            0,
        ),
        participantes=[
            IntegranteGrupoResposta(
                nome=integrante.nome,
                papel=(
                    PapelGrupo.GESTOR
                    if integrante.id == grupo.gestor_id
                    else PapelGrupo.PARTICIPANTE
                ),
            )
            for _, integrante in integrantes
        ],
    )
    dados_grupo = _grupo_com_papel(
        grupo,
        usuario,
        gestor_nome,
    ).model_dump()
    ordem_recebimento = None
    if grupo.status in ("ATIVO", "ENCERRADO"):
        ordem_recebimento = [
            PosicaoSorteioResposta(
                posicao=participante.ordem_sorteio,
                nome=integrante.nome,
                papel=(
                    PapelGrupo.GESTOR
                    if integrante.id == grupo.gestor_id
                    else PapelGrupo.PARTICIPANTE
                ),
                data_prevista=_data_prevista_recebimento(
                    grupo, participante.ordem_sorteio
                ),
            )
            for participante, integrante in sorted(
                integrantes,
                key=lambda item: item[0].ordem_sorteio or 0,
            )
        ]
    return GrupoDetalheResposta(
        **dados_grupo,
        formacao=formacao,
        ordem_recebimento=ordem_recebimento,
    )


def obter_progresso_grupo(
    grupo_id: int, usuario: Usuario, db: Session
) -> ProgressoGrupoResposta:
    detalhe = obter_grupo_do_usuario(grupo_id, usuario, db)
    if detalhe.status not in ("ATIVO", "ENCERRADO") or not detalhe.ordem_recebimento:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Os ciclos ainda não estão disponíveis.",
        )

    concluidos = set(db.scalars(select(Ciclo.numero).where(
        Ciclo.grupo_id == grupo_id, Ciclo.status == "CONCLUIDO"
    )).all())
    grupo_concluido = detalhe.status == "ENCERRADO"
    numero_atual = next((numero for numero in range(1, detalhe.quantidade_ciclos + 1)
                         if numero not in concluidos), detalhe.quantidade_ciclos)
    ciclos = [
        CicloResposta(
            numero_ciclo=posicao.posicao,
            nome=posicao.nome,
            papel=posicao.papel,
            data_prevista=posicao.data_prevista,
            situacao=(
                SituacaoCiclo.CONCLUIDO if posicao.posicao in concluidos
                else SituacaoCiclo.ATUAL
                if posicao.posicao == numero_atual and not grupo_concluido
                else SituacaoCiclo.PROXIMO
            ),
        )
        for posicao in detalhe.ordem_recebimento
    ]
    return ProgressoGrupoResposta(
        ciclo_atual=numero_atual,
        total_ciclos=detalhe.quantidade_ciclos,
        contemplado_ciclo_atual=ciclos[numero_atual - 1].nome,
        data_prevista_ciclo_atual=ciclos[numero_atual - 1].data_prevista,
        ciclos=ciclos,
        grupo_concluido=grupo_concluido,
    )


def _numero_ciclo_atual(grupo: Grupo, db: Session) -> int:
    concluidos = set(db.scalars(select(Ciclo.numero).where(
        Ciclo.grupo_id == grupo.id, Ciclo.status == "CONCLUIDO"
    )).all())
    return _numero_ciclo_atual_por_concluidos(grupo, concluidos)


def _numero_ciclo_atual_por_concluidos(
    grupo: Grupo, concluidos: set[int]
) -> int:
    return next((numero for numero in range(1, grupo.quantidade_ciclos + 1)
                 if numero not in concluidos), grupo.quantidade_ciclos + 1)


def _contexto_pagamentos(
    grupo_id: int, numero_ciclo: int, usuario: Usuario, db: Session,
    bloquear: bool = False,
) -> tuple[Grupo, list[tuple[Participante, Usuario]], Participante, Usuario]:
    consulta = select(Grupo).where(Grupo.id == grupo_id)
    if bloquear:
        consulta = consulta.with_for_update()
    grupo = db.scalar(consulta)
    if grupo is None:
        raise HTTPException(status_code=404, detail="Grupo não encontrado.")
    integrantes = db.execute(
        select(Participante, Usuario)
        .join(Usuario, Usuario.id == Participante.usuario_id)
        .where(Participante.grupo_id == grupo_id, Participante.status == "ATIVO")
        .order_by(Participante.id)
    ).all()
    if not any(p.usuario_id == usuario.id for p, _ in integrantes):
        raise HTTPException(status_code=404, detail="Grupo não encontrado.")
    atual = _numero_ciclo_atual(grupo, db)
    if (grupo.status not in ("ATIVO", "ENCERRADO") or numero_ciclo < 1
            or numero_ciclo > grupo.quantidade_ciclos or numero_ciclo > atual):
        raise HTTPException(status_code=409, detail="Ciclo indisponível para pagamentos.")
    contemplados = [(p, u) for p, u in integrantes if p.ordem_sorteio == numero_ciclo]
    if len(contemplados) != 1 or len(integrantes) != grupo.quantidade_participantes:
        raise HTTPException(status_code=409, detail="Ciclo indisponível para pagamentos.")
    return grupo, integrantes, *contemplados[0]


def _classificar_situacao_obrigacao(
    pagamento: Pagamento | None,
    dias_ate_data_prevista: int,
) -> SituacaoObrigacao:
    if pagamento is not None and pagamento.status == "CONFIRMADO":
        return SituacaoObrigacao.CONFIRMADO
    if pagamento is not None and pagamento.status == "AGUARDANDO_CONFIRMACAO":
        return SituacaoObrigacao.AGUARDANDO_CONFIRMACAO
    if dias_ate_data_prevista < 0:
        return SituacaoObrigacao.ATRASADO
    if pagamento is not None and pagamento.status == "REJEITADO":
        return SituacaoObrigacao.REJEITADO
    return SituacaoObrigacao.PENDENTE


def _obrigacoes_pagamento(
    grupo: Grupo, integrantes: list[tuple[Participante, Usuario]],
    contemplado: Participante, recebedor: Usuario, numero_ciclo: int,
    usuario: Usuario, db: Session,
) -> list[ObrigacaoPagamentoResposta]:
    ciclo = db.scalar(select(Ciclo).where(Ciclo.grupo_id == grupo.id, Ciclo.numero == numero_ciclo))
    pagamentos = {
        pagamento.pagador_id: pagamento
        for pagamento in db.scalars(
            select(Pagamento).where(Pagamento.ciclo_id == ciclo.id)
        ).all()
    } if ciclo else {}
    data_prevista = (grupo.data_inicio + timedelta(days=(numero_ciclo - 1) * 30)).date()
    prazo = calcular_prazo_pagamento(data_prevista)
    ciclo_atual_ativo = (
        grupo.status == "ATIVO"
        and numero_ciclo == _numero_ciclo_atual(grupo, db)
    )
    pode_avaliar_ciclo = usuario.id == recebedor.id and ciclo_atual_ativo
    valores_por_pagador = _valores_obrigacoes(
        grupo, integrantes, contemplado, numero_ciclo
    )
    return [
        ObrigacaoPagamentoResposta(
            grupo_id=grupo.id,
            numero_ciclo=numero_ciclo,
            pagador_id=participante.id,
            pagador_usuario_id=pagador.id,
            pagamento_id=pagamentos[participante.id].id if participante.id in pagamentos else None,
            pagador_nome=pagador.nome,
            recebedor_id=contemplado.id,
            recebedor_nome=recebedor.nome,
            chave_pix_recebedor=(
                recebedor.chave_pix
                if ciclo_atual_ativo
                and pagador.id == usuario.id
                and (
                    participante.id not in pagamentos
                    or pagamentos[participante.id].status == "REJEITADO"
                )
                else None
            ),
            valor=valores_por_pagador[participante.id],
            data_prevista=data_prevista,
            prazo_pagamento=prazo.data_vencimento,
            dias_ate_data_prevista=prazo.dias_restantes,
            dias_ate_prazo=prazo.dias_restantes,
            alerta_prazo=prazo.em_alerta and (
                participante.id not in pagamentos or pagamentos[participante.id].status == "REJEITADO"
            ),
            situacao=_classificar_situacao_obrigacao(
                pagamentos.get(participante.id), prazo.dias_restantes
            ),
            status_registro=pagamentos[participante.id].status if participante.id in pagamentos else None,
            declarado_em=pagamentos[participante.id].data_pagamento if participante.id in pagamentos else None,
            pode_avaliar=(
                pode_avaliar_ciclo
                and participante.id in pagamentos
                and pagamentos[participante.id].status == "AGUARDANDO_CONFIRMACAO"
            ),
        )
        for participante, pagador in integrantes
        if participante.id != contemplado.id
    ]


def _valores_obrigacoes(
    grupo: Grupo,
    integrantes: list[tuple[Participante, Usuario]],
    contemplado: Participante,
    numero_ciclo: int,
) -> dict[int, Decimal]:
    pagadores = [
        participante.id
        for participante, _ in integrantes
        if participante.id != contemplado.id
    ]
    if (
        grupo.compensacao_modelo == MODELO_COMPENSACAO_B
        and numero_ciclo == grupo.quantidade_ciclos
    ):
        _, valores = valores_ultimo_ciclo(
            grupo.valor_cota,
            grupo.quantidade_participantes,
            pagadores,
            grupo.compensacao_taxa_anual or TAXA_ANUAL_COMPENSACAO,
        )
        return valores
    return {pagador_id: grupo.valor_cota for pagador_id in pagadores}


def listar_obrigacoes_pagamento(
    grupo_id: int, numero_ciclo: int, usuario: Usuario, db: Session,
) -> list[ObrigacaoPagamentoResposta]:
    grupo, integrantes, contemplado, recebedor = _contexto_pagamentos(
        grupo_id, numero_ciclo, usuario, db
    )
    return _obrigacoes_pagamento(grupo, integrantes, contemplado, recebedor, numero_ciclo, usuario, db)


def notificar_pendencias_financeiras(
    grupo_id: int,
    numero_ciclo: int,
    db: Session,
) -> list[Notificacao]:
    grupo = db.get(Grupo, grupo_id)
    if grupo is None:
        raise HTTPException(status_code=404, detail="Grupo não encontrado.")
    integrantes = db.execute(
        select(Participante, Usuario)
        .join(Usuario, Usuario.id == Participante.usuario_id)
        .where(
            Participante.grupo_id == grupo_id,
            Participante.status == "ATIVO",
        )
        .order_by(Participante.id)
    ).all()
    contemplados = [
        (participante, usuario)
        for participante, usuario in integrantes
        if participante.ordem_sorteio == numero_ciclo
    ]
    if (
        grupo.status != "ATIVO"
        or numero_ciclo != _numero_ciclo_atual(grupo, db)
        or len(contemplados) != 1
        or len(integrantes) != grupo.quantidade_participantes
    ):
        raise HTTPException(
            status_code=409,
            detail="Ciclo indisponível para pagamentos.",
        )
    contemplado, recebedor = contemplados[0]
    obrigacoes = _obrigacoes_pagamento(
        grupo,
        integrantes,
        contemplado,
        recebedor,
        numero_ciclo,
        recebedor,
        db,
    )
    usuarios = {usuario.id: usuario for _, usuario in integrantes}
    notificacoes = []
    data_local = data_atual_negocio()
    for obrigacao in obrigacoes:
        if obrigacao.pagamento_id is not None:
            db.expire_all()
            registro_atual = db.get(Pagamento, obrigacao.pagamento_id)
            if (
                registro_atual is None
                or registro_atual.status in {
                    "AGUARDANDO_CONFIRMACAO",
                    "CONFIRMADO",
                }
            ):
                continue
        pagador = usuarios[obrigacao.pagador_usuario_id]
        if obrigacao.alerta_prazo or obrigacao.situacao == SituacaoObrigacao.ATRASADO:
            notificacoes.append(notificar_cobranca_diaria(
                grupo,
                numero_ciclo,
                pagador,
                obrigacao.pagador_id,
                obrigacao.recebedor_nome,
                obrigacao.valor,
                obrigacao.prazo_pagamento,
                obrigacao.dias_ate_prazo,
                data_local,
                obrigacao.status_registro == "REJEITADO",
                db,
            ))
    return notificacoes


def declarar_pagamento(
    grupo_id: int, numero_ciclo: int, usuario: Usuario, db: Session,
) -> ObrigacaoPagamentoResposta:
    grupo, integrantes, contemplado, recebedor = _contexto_pagamentos(
        grupo_id, numero_ciclo, usuario, db, bloquear=True
    )
    if grupo.status != "ATIVO" or numero_ciclo != _numero_ciclo_atual(grupo, db):
        raise HTTPException(status_code=409, detail="Ciclo indisponível para pagamentos.")
    pagador = next(p for p, u in integrantes if u.id == usuario.id)
    if pagador.id == contemplado.id:
        raise HTTPException(status_code=409, detail="O contemplado não possui pagamento neste ciclo.")
    ciclo = db.scalar(select(Ciclo).where(Ciclo.grupo_id == grupo.id, Ciclo.numero == numero_ciclo))
    pagamento_existente = db.scalar(select(Pagamento).where(
        Pagamento.ciclo_id == ciclo.id, Pagamento.pagador_id == pagador.id
    )) if ciclo else None
    if pagamento_existente and pagamento_existente.status != "REJEITADO":
        raise HTTPException(status_code=409, detail="Pagamento já declarado neste ciclo.")
    valor_obrigacao = _valores_obrigacoes(
        grupo, integrantes, contemplado, numero_ciclo
    )[pagador.id]
    try:
        if ciclo is None:
            ciclo = Ciclo(grupo_id=grupo.id, numero=numero_ciclo,
                          data=grupo.data_inicio, contemplado_id=contemplado.id,
                          status="ABERTO")
            db.add(ciclo)
            db.flush()
        if pagamento_existente:
            pagamento_existente.status = "AGUARDANDO_CONFIRMACAO"
            pagamento_existente.valor = valor_obrigacao
            pagamento_existente.data_pagamento = datetime.utcnow()
        else:
            db.add(Pagamento(
                ciclo_id=ciclo.id, pagador_id=pagador.id, recebedor_id=contemplado.id,
                valor=valor_obrigacao, status="AGUARDANDO_CONFIRMACAO",
                data_pagamento=datetime.utcnow(),
            ))
        db.commit()
    except Exception:
        db.rollback()
        raise
    notificar_pagamento_informado(grupo, numero_ciclo, recebedor, db)
    return next(o for o in _obrigacoes_pagamento(
        grupo, integrantes, contemplado, recebedor, numero_ciclo, usuario, db
    ) if o.pagador_id == pagador.id)


def avaliar_pagamento(
    grupo_id: int, numero_ciclo: int, pagamento_id: int,
    usuario: Usuario, confirmar: bool, db: Session,
) -> ObrigacaoPagamentoResposta:
    grupo, integrantes, contemplado, recebedor = _contexto_pagamentos(
        grupo_id, numero_ciclo, usuario, db, bloquear=True
    )
    if usuario.id != recebedor.id:
        raise HTTPException(status_code=403, detail="Somente o contemplado pode avaliar pagamentos.")
    if grupo.status != "ATIVO" or numero_ciclo != _numero_ciclo_atual(grupo, db):
        raise HTTPException(status_code=409, detail="Ciclo indisponível para pagamentos.")
    ciclo = db.scalar(select(Ciclo).where(Ciclo.grupo_id == grupo_id, Ciclo.numero == numero_ciclo))
    if ciclo is None:
        raise HTTPException(status_code=404, detail="Pagamento não encontrado.")
    pagamento = db.scalar(select(Pagamento).where(
        Pagamento.id == pagamento_id,
        Pagamento.ciclo_id == ciclo.id,
    ))
    if pagamento is None or pagamento.recebedor_id != contemplado.id:
        raise HTTPException(status_code=404, detail="Pagamento não encontrado.")
    if pagamento.status != "AGUARDANDO_CONFIRMACAO":
        raise HTTPException(status_code=409, detail="Pagamento não aguarda confirmação.")

    proximo_ciclo_iniciado = None
    try:
        pagamento.status = "CONFIRMADO" if confirmar else "REJEITADO"
        db.flush()
        if confirmar:
            confirmados = db.scalar(select(func.count(func.distinct(Pagamento.pagador_id))).where(
                Pagamento.ciclo_id == ciclo.id, Pagamento.status == "CONFIRMADO"
            ))
            if confirmados == grupo.quantidade_participantes - 1:
                ciclo.status = "CONCLUIDO"
                proximo_numero = numero_ciclo + 1
                if proximo_numero <= grupo.quantidade_ciclos:
                    proximo_contemplado = next(
                        p for p, _ in integrantes if p.ordem_sorteio == proximo_numero
                    )
                    db.add(Ciclo(
                        grupo_id=grupo.id, numero=proximo_numero,
                        data=grupo.data_inicio + timedelta(days=(proximo_numero - 1) * 30),
                        contemplado_id=proximo_contemplado.id, status="ABERTO",
                    ))
                    proximo_ciclo_iniciado = proximo_numero
                else:
                    grupo.status = "ENCERRADO"
        db.commit()
    except Exception:
        db.rollback()
        raise
    pagador_usuario = next(
        integrante_usuario
        for participante, integrante_usuario in integrantes
        if participante.id == pagamento.pagador_id
    )
    if confirmar:
        notificar_pagamento_confirmado(
            grupo,
            numero_ciclo,
            pagador_usuario,
            db,
        )
    else:
        notificar_pagamento_rejeitado(
            grupo,
            numero_ciclo,
            pagador_usuario,
            db,
            recebedor_nome=recebedor.nome,
            valor=pagamento.valor,
        )
    if proximo_ciclo_iniciado is not None:
        notificar_ciclo_iniciado(grupo, proximo_ciclo_iniciado, db)
    return next(o for o in _obrigacoes_pagamento(
        grupo, integrantes, contemplado, recebedor, numero_ciclo, usuario, db
    ) if o.pagamento_id == pagamento_id)


def _buscar_grupo_gerenciavel(
    grupo_id: int,
    gestor: Usuario,
    db: Session,
) -> Grupo:
    grupo = db.scalar(
        select(Grupo).where(Grupo.id == grupo_id).with_for_update()
    )

    if grupo is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Grupo não encontrado.",
        )

    if grupo.gestor_id != gestor.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Somente o gestor proprietário pode gerenciar o grupo.",
        )

    if grupo.status != "RASCUNHO":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Somente grupos em RASCUNHO podem ser gerenciados.",
        )

    return grupo


def atualizar_grupo(
    grupo_id: int,
    dados: GrupoAtualizacao,
    gestor: Usuario,
    db: Session,
) -> Grupo:
    grupo = _buscar_grupo_gerenciavel(grupo_id, gestor, db)
    alteracoes = dados.model_dump(exclude_unset=True)

    primeiro_aceite = db.scalar(
        select(Participante.id).where(
            Participante.grupo_id == grupo.id,
            Participante.usuario_id != grupo.gestor_id,
        ).limit(1)
    )
    if primeiro_aceite is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "As condições do Grupo não podem ser alteradas após "
                "o primeiro participante aceitar o convite."
            ),
        )

    if "nome" in alteracoes:
        _garantir_nome_disponivel(
            alteracoes["nome"],
            gestor.id,
            db,
            grupo_id_ignorado=grupo.id,
        )

    nova_quantidade = alteracoes.get(
        "quantidade_participantes",
        grupo.quantidade_participantes,
    )
    quantidade_associada = db.scalar(
        select(func.count(Participante.id)).where(
            Participante.grupo_id == grupo.id
        )
    )
    if nova_quantidade < quantidade_associada:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "A quantidade de participantes não pode ser menor que a "
                "quantidade já associada ao grupo."
            ),
        )

    try:
        if "nome" in alteracoes:
            grupo.nome = alteracoes["nome"]
        if "valor_cota" in alteracoes:
            grupo.valor_cota = alteracoes["valor_cota"]
        if "quantidade_participantes" in alteracoes:
            grupo.quantidade_participantes = nova_quantidade
            grupo.quantidade_ciclos = nova_quantidade
        if "data_inicio" in alteracoes:
            grupo.data_inicio = datetime.combine(
                alteracoes["data_inicio"],
                time.min,
            )

        grupo.valor_premio = (
            grupo.valor_cota * grupo.quantidade_participantes
        )
        db.commit()
        db.refresh(grupo)
    except Exception:
        db.rollback()
        raise

    return grupo


def cancelar_grupo(
    grupo_id: int,
    gestor: Usuario,
    db: Session,
) -> Grupo:
    grupo = _buscar_grupo_gerenciavel(grupo_id, gestor, db)

    try:
        grupo.status = "CANCELADO"
        db.commit()
        db.refresh(grupo)
    except Exception:
        db.rollback()
        raise

    notificar_grupo_cancelado(grupo, db)

    return grupo


def preparar_sorteio(
    grupo_id: int,
    gestor: Usuario,
    db: Session,
) -> Grupo:
    grupo = db.scalar(
        select(Grupo).where(Grupo.id == grupo_id).with_for_update()
    )
    if grupo is None:
        raise HTTPException(status_code=404, detail="Grupo não encontrado.")
    if grupo.gestor_id != gestor.id:
        raise HTTPException(
            status_code=403,
            detail="Somente o gestor proprietário pode preparar o sorteio.",
        )
    if grupo.status != "RASCUNHO":
        raise HTTPException(
            status_code=409,
            detail="O estado do Grupo não permite preparar o sorteio.",
        )

    participantes = db.scalars(
        select(Participante).where(Participante.grupo_id == grupo.id)
    ).all()
    if (
        grupo.quantidade_participantes < 2
        or grupo.quantidade_ciclos != grupo.quantidade_participantes
        or len(participantes) != grupo.quantidade_participantes
        or len({p.usuario_id for p in participantes}) != len(participantes)
        or any(
            p.status != "ATIVO" or p.ordem_sorteio is not None
            for p in participantes
        )
        or sum(p.usuario_id == grupo.gestor_id for p in participantes) != 1
    ):
        raise HTTPException(
            status_code=409,
            detail="A formação do Grupo não está apta para o sorteio.",
        )

    try:
        grupo.status = "SORTEIO"
        db.commit()
        db.refresh(grupo)
    except Exception:
        db.rollback()
        raise
    return grupo


def realizar_sorteio(grupo_id: int, gestor: Usuario, db: Session) -> Grupo:
    grupo = db.scalar(
        select(Grupo).where(Grupo.id == grupo_id).with_for_update()
    )
    if grupo is None:
        raise HTTPException(status_code=404, detail="Grupo não encontrado.")
    if grupo.gestor_id != gestor.id:
        raise HTTPException(
            status_code=403,
            detail="Somente o gestor proprietário pode realizar o sorteio.",
        )
    if grupo.status != "SORTEIO":
        raise HTTPException(
            status_code=409,
            detail="O Grupo não está pronto para o sorteio.",
        )

    participantes = db.scalars(
        select(Participante).where(Participante.grupo_id == grupo.id)
    ).all()
    if (
        grupo.quantidade_participantes < 2
        or grupo.quantidade_ciclos != grupo.quantidade_participantes
        or len(participantes) != grupo.quantidade_participantes
        or len({p.usuario_id for p in participantes}) != len(participantes)
        or any(
            p.status != "ATIVO" or p.ordem_sorteio is not None
            for p in participantes
        )
        or sum(p.usuario_id == grupo.gestor_id for p in participantes) != 1
    ):
        raise HTTPException(
            status_code=409,
            detail="A formação do Grupo não está apta para o sorteio.",
        )

    gestor_participante = next(
        p for p in participantes if p.usuario_id == grupo.gestor_id
    )
    demais = [p for p in participantes if p.usuario_id != grupo.gestor_id]
    secrets.SystemRandom().shuffle(demais)
    try:
        gestor_participante.ordem_sorteio = 1
        for posicao, participante in enumerate(demais, start=2):
            participante.ordem_sorteio = posicao
        grupo.status = "ATIVO"
        db.commit()
        db.refresh(grupo)
    except Exception:
        db.rollback()
        raise
    notificar_sorteio_realizado(grupo, db)
    notificar_ciclo_iniciado(grupo, 1, db)
    return grupo


def gerar_ou_obter_convite(
    grupo_id: int,
    gestor: Usuario,
    db: Session,
) -> ConviteResposta:
    grupo = db.scalar(
        select(Grupo)
        .where(
            Grupo.id == grupo_id,
            Grupo.gestor_id == gestor.id,
        )
        .with_for_update()
    )
    if grupo is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Grupo não encontrado.",
        )

    if grupo.status != "RASCUNHO":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Somente grupos em RASCUNHO podem ser gerenciados.",
        )

    convite = db.scalar(
        select(Convite).where(Convite.grupo_id == grupo.id)
    )

    if convite is None:
        while convite is None:
            candidato = Convite(
                grupo_id=grupo.id,
                token=secrets.token_urlsafe(32),
            )
            try:
                with db.begin_nested():
                    db.add(candidato)
                    db.flush()
                convite = candidato
            except IntegrityError:
                convite = db.scalar(
                    select(Convite).where(Convite.grupo_id == grupo.id)
                )

        try:
            db.commit()
            db.refresh(convite)
        except Exception:
            db.rollback()
            raise

    return ConviteResposta(
        id=convite.id,
        group_id=convite.grupo_id,
        token=convite.token,
        invite_path=f"/invites/{convite.token}",
        created_at=convite.created_at,
    )
