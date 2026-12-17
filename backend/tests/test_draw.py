from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from decimal import Decimal
from threading import Barrier
from unittest.mock import Mock
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from app.auth.security import criar_token_acesso, gerar_hash_senha
from app.db import SessionLocal
from app.email import EmailDeliveryPersistenceError, ReliableEmailService
from app.groups import service as groups_service
from app.groups.deadlines import data_atual_negocio
from app.jobs import financial_notifications
from app.main import app
from app.models import (
    Ciclo, Convite, EntregaEmail, Grupo, Notificacao, Pagamento,
    Participante, Usuario,
)
from app.notifications import events


client = TestClient(app)


class FailingEmailDelivery:
    def __init__(self):
        self.calls = []

    def enviar_e_registrar(self, **data):
        self.calls.append(data)
        raise EmailDeliveryPersistenceError("falha isolada de teste")


def headers(usuario):
    return {"Authorization": f"Bearer {criar_token_acesso(usuario.id)}"}


@pytest.fixture
def contexto():
    db = SessionLocal()
    usuarios = [
        Usuario(
            nome=nome,
            email=f"us009-{uuid4()}@example.com",
            senha_hash=gerar_hash_senha("senha-segura"),
        )
        for nome in ("Gestor", "Pessoa A", "Pessoa B", "Externo")
    ]
    db.add_all(usuarios)
    db.commit()
    try:
        yield usuarios
    finally:
        ids = [u.id for u in usuarios]
        ids_notificacoes = db.scalars(
            select(Notificacao.id).where(Notificacao.usuario_id.in_(ids))
        ).all()
        if ids_notificacoes:
            db.execute(delete(EntregaEmail).where(
                EntregaEmail.notificacao_id.in_(ids_notificacoes)
            ))
            db.execute(delete(Notificacao).where(
                Notificacao.id.in_(ids_notificacoes)
            ))
        grupos = db.scalars(select(Grupo).where(Grupo.gestor_id.in_(ids))).all()
        ids_grupos = [g.id for g in grupos]
        if ids_grupos:
            db.execute(delete(Convite).where(Convite.grupo_id.in_(ids_grupos)))
            ids_ciclos = db.scalars(select(Ciclo.id).where(Ciclo.grupo_id.in_(ids_grupos))).all()
            if ids_ciclos:
                db.execute(delete(Pagamento).where(Pagamento.ciclo_id.in_(ids_ciclos)))
                db.execute(delete(Ciclo).where(Ciclo.id.in_(ids_ciclos)))
            db.execute(delete(Participante).where(Participante.grupo_id.in_(ids_grupos)))
            db.execute(delete(Grupo).where(Grupo.id.in_(ids_grupos)))
        db.execute(delete(Usuario).where(Usuario.id.in_(ids)))
        db.commit()
        db.close()


def criar_grupo(gestor, nome="Grupo para sorteio"):
    inicio = data_atual_negocio() + timedelta(days=40)
    resposta = client.post("/groups", json={
        "nome": nome, "valor_cota": "100.00",
        "quantidade_participantes": 3, "quantidade_ciclos": 3,
        "data_inicio": inicio.isoformat(),
    }, headers=headers(gestor))
    assert resposta.status_code == 201
    return resposta.json(), inicio


def preparar_grupo(usuarios, nome="Grupo para sorteio"):
    gestor, primeiro, segundo, _ = usuarios
    grupo, inicio = criar_grupo(gestor, nome)
    convite = client.post(f"/groups/{grupo['id']}/invite", headers=headers(gestor))
    assert convite.status_code == 200
    for pessoa in (primeiro, segundo):
        assert client.post(
            f"/invites/{convite.json()['token']}/accept",
            headers=headers(pessoa),
        ).status_code == 200
    assert client.post(
        f"/groups/{grupo['id']}/prepare-draw", headers=headers(gestor),
    ).status_code == 200
    return grupo, inicio


def test_sorteio_persiste_ordem_e_calendario_de_30_dias(contexto):
    gestor, participante, _, externo = contexto
    grupo, inicio = preparar_grupo(contexto)
    caminho = f"/groups/{grupo['id']}"
    assert "ordem_recebimento" not in client.get(caminho, headers=headers(gestor)).json()
    assert client.post(f"{caminho}/draw", headers=headers(participante)).status_code == 403
    assert client.post(f"{caminho}/draw", headers=headers(externo)).status_code == 403
    assert client.get(caminho, headers=headers(externo)).status_code == 404
    assert client.post(f"{caminho}/draw").status_code == 401

    resposta = client.post(f"{caminho}/draw", headers=headers(gestor))
    assert resposta.status_code == 200
    assert resposta.json()["status"] == "ATIVO"
    ordem = resposta.json()["ordem_recebimento"]
    assert [item["posicao"] for item in ordem] == [1, 2, 3]
    assert ordem[0]["nome"] == "Gestor"
    assert {item["nome"] for item in ordem} == {
        "Gestor", "Pessoa A", "Pessoa B",
    }
    assert [item["papel"] for item in ordem] == [
        "GESTOR", "PARTICIPANTE", "PARTICIPANTE",
    ]
    assert [item["data_prevista"] for item in ordem] == [
        (inicio + timedelta(days=30 * indice)).isoformat()
        for indice in range(3)
    ]
    assert client.post(f"{caminho}/draw", headers=headers(gestor)).status_code == 409
    assert client.get(caminho, headers=headers(gestor)).json()["ordem_recebimento"] == ordem
    assert client.get(caminho, headers=headers(participante)).json()["ordem_recebimento"] == ordem
    assert client.get(caminho, headers=headers(externo)).status_code == 404
    db = SessionLocal()
    try:
        participantes = db.scalars(select(Participante).where(Participante.grupo_id == grupo["id"])).all()
        assert sorted(p.ordem_sorteio for p in participantes) == [1, 2, 3]
        assert next(p for p in participantes if p.usuario_id == gestor.id).ordem_sorteio == 1
        assert db.scalars(select(Ciclo).where(Ciclo.grupo_id == grupo["id"])).all() == []
    finally:
        db.close()


def test_progresso_dos_ciclos_para_integrantes_autorizados(contexto):
    gestor, participante, _, externo = contexto
    grupo, inicio = preparar_grupo(contexto)
    caminho = f"/groups/{grupo['id']}/cycles"
    assert client.get(caminho, headers=headers(gestor)).status_code == 409
    assert client.get(caminho, headers=headers(externo)).status_code == 404
    assert client.get(caminho).status_code == 401

    assert client.post(
        f"/groups/{grupo['id']}/draw", headers=headers(gestor)
    ).status_code == 200
    progresso = client.get(caminho, headers=headers(gestor))
    assert progresso.status_code == 200
    dados = progresso.json()
    assert dados["ciclo_atual"] == 1
    assert dados["total_ciclos"] == 3
    assert dados["contemplado_ciclo_atual"] == "Gestor"
    assert dados["data_prevista_ciclo_atual"] == inicio.isoformat()
    assert [c["numero_ciclo"] for c in dados["ciclos"]] == [1, 2, 3]
    assert [c["situacao"] for c in dados["ciclos"]] == [
        "ATUAL", "PROXIMO", "PROXIMO"
    ]
    assert [c["data_prevista"] for c in dados["ciclos"]] == [
        (inicio + timedelta(days=30 * i)).isoformat() for i in range(3)
    ]
    assert dados["ciclos"][0]["papel"] == "GESTOR"
    assert all(c["papel"] == "PARTICIPANTE" for c in dados["ciclos"][1:])
    assert client.get(caminho, headers=headers(participante)).json() == dados
    assert client.get(caminho, headers=headers(externo)).status_code == 404

    db = SessionLocal()
    try:
        db.get(Grupo, grupo["id"]).data_inicio = inicio - timedelta(days=100)
        db.commit()
    finally:
        db.close()
    apos_datas_previstas = client.get(caminho, headers=headers(gestor)).json()
    assert apos_datas_previstas["ciclo_atual"] == 1
    assert [c["situacao"] for c in apos_datas_previstas["ciclos"]] == [
        "ATUAL", "PROXIMO", "PROXIMO"
    ]


@pytest.mark.parametrize("estado", ["RASCUNHO", "CANCELADO", "ATIVO"])
def test_estado_incorreto_impede_sorteio(contexto, estado):
    gestor = contexto[0]
    grupo, _ = criar_grupo(gestor)
    db = SessionLocal()
    try:
        db.get(Grupo, grupo["id"]).status = estado
        db.commit()
    finally:
        db.close()
    assert client.post(f"/groups/{grupo['id']}/draw", headers=headers(gestor)).status_code == 409


def test_sorteios_concorrentes_tem_um_unico_vencedor(contexto):
    gestor = contexto[0]
    grupo, _ = preparar_grupo(contexto)
    barreira = Barrier(2)

    def sortear(_):
        with TestClient(app) as cliente:
            barreira.wait()
            return cliente.post(
                f"/groups/{grupo['id']}/draw", headers=headers(gestor),
            ).status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        resultados = list(executor.map(sortear, range(2)))
    assert sorted(resultados) == [200, 409]
    ordem = client.get(f"/groups/{grupo['id']}", headers=headers(gestor)).json()["ordem_recebimento"]
    assert [item["posicao"] for item in ordem] == [1, 2, 3]


def test_sorteio_notifica_integrantes_sem_externo_e_registra_entregas(
    contexto,
    monkeypatch,
):
    gestor, _, _, externo = contexto
    grupo, _ = preparar_grupo(contexto)
    email_service = Mock()
    monkeypatch.setattr(
        events,
        "_reliable_email_service",
        lambda: ReliableEmailService(email_service),
    )

    response = client.post(
        f"/groups/{grupo['id']}/draw", headers=headers(gestor)
    )
    ordem = response.json()["ordem_recebimento"]
    repeticao = client.post(
        f"/groups/{grupo['id']}/draw", headers=headers(gestor)
    )

    assert response.status_code == 200
    assert repeticao.status_code == 409
    assert client.get(
        f"/groups/{grupo['id']}", headers=headers(gestor)
    ).json()["ordem_recebimento"] == ordem
    db = SessionLocal()
    try:
        for evento in ("SORTEIO_REALIZADO", "CICLO_INICIADO"):
            notificacoes = db.scalars(select(Notificacao).where(
                Notificacao.tipo == evento,
                Notificacao.referencia_contextual == f"/groups/{grupo['id']}",
            )).all()
            assert {item.usuario_id for item in notificacoes} == {
                usuario.id for usuario in contexto[:3]
            }
            assert externo.id not in {item.usuario_id for item in notificacoes}
            entregas = db.scalars(select(EntregaEmail).where(
                EntregaEmail.notificacao_id.in_(
                    [item.id for item in notificacoes]
                ),
                EntregaEmail.evento == evento,
            )).all()
            assert len(entregas) == 3
            assert all(entrega.status == "SUCESSO" for entrega in entregas)
    finally:
        db.close()
    assert email_service.enviar_email.call_count == 6


def test_falha_de_email_preserva_sorteio_e_inicio_do_proximo_ciclo(
    contexto,
    monkeypatch,
):
    gestor, primeiro, segundo, externo = contexto
    grupo, _ = preparar_grupo(contexto)
    failing_delivery = FailingEmailDelivery()
    monkeypatch.setattr(
        events,
        "_reliable_email_service",
        lambda: failing_delivery,
    )

    sorteio = client.post(
        f"/groups/{grupo['id']}/draw", headers=headers(gestor)
    )
    assert sorteio.status_code == 200
    ordem = sorteio.json()["ordem_recebimento"]
    usuarios_por_nome = {
        usuario.nome: usuario for usuario in (gestor, primeiro, segundo)
    }
    contemplado = usuarios_por_nome[ordem[0]["nome"]]
    caminho, obrigacoes = _pagamentos_do_ciclo(grupo["id"], 1, contexto)
    for indice, obrigacao in enumerate(obrigacoes):
        pagador = usuarios_por_nome[obrigacao["pagador_nome"]]
        pagamento_id = client.post(
            caminho, headers=headers(pagador)
        ).json()["pagamento_id"]
        assert client.post(
            f"{caminho}/{pagamento_id}/confirm",
            headers=headers(contemplado),
        ).status_code == 200
        if indice == 0:
            db = SessionLocal()
            try:
                assert db.scalar(select(Notificacao).where(
                    Notificacao.tipo == "CICLO_INICIADO",
                    Notificacao.referencia_contextual
                    == f"/groups/{grupo['id']}",
                    Notificacao.mensagem.contains("ciclo 2"),
                )) is None
            finally:
                db.close()

    db = SessionLocal()
    try:
        participantes = db.scalars(select(Participante).where(
            Participante.grupo_id == grupo["id"]
        )).all()
        assert sorted(item.ordem_sorteio for item in participantes) == [1, 2, 3]
        ciclo_dois = db.scalar(select(Ciclo).where(
            Ciclo.grupo_id == grupo["id"], Ciclo.numero == 2
        ))
        assert ciclo_dois is not None
        assert ciclo_dois.status == "ABERTO"
        notificacoes_ciclo_dois = db.scalars(select(Notificacao).where(
            Notificacao.tipo == "CICLO_INICIADO",
            Notificacao.referencia_contextual == f"/groups/{grupo['id']}",
            Notificacao.mensagem.contains("ciclo 2"),
        )).all()
        assert {item.usuario_id for item in notificacoes_ciclo_dois} == {
            usuario.id for usuario in contexto[:3]
        }
        assert externo.id not in {
            item.usuario_id for item in notificacoes_ciclo_dois
        }
        assert any(
            call["evento"] == "SORTEIO_REALIZADO"
            for call in failing_delivery.calls
        )
        assert any(
            call["evento"] == "CICLO_INICIADO"
            for call in failing_delivery.calls
        )
    finally:
        db.close()


def test_us011_obrigacoes_autorizacao_e_declaracao(contexto):
    gestor, pagador, outro, externo = contexto
    grupo, inicio = preparar_grupo(contexto)
    caminho = f"/groups/{grupo['id']}/cycles/1/payments"
    assert client.get(caminho, headers=headers(gestor)).status_code == 409
    assert client.post(caminho, headers=headers(pagador)).status_code == 409
    assert client.get(caminho, headers=headers(externo)).status_code == 404
    assert client.post(caminho, headers=headers(externo)).status_code == 404
    assert client.get(caminho).status_code == 401
    assert client.post(f"/groups/{grupo['id']}/cycles/2/payments", headers=headers(pagador)).status_code == 409

    assert client.post(f"/groups/{grupo['id']}/draw", headers=headers(gestor)).status_code == 200
    obrigacoes = client.get(caminho, headers=headers(gestor)).json()
    assert len(obrigacoes) == 2
    assert {o["pagador_nome"] for o in obrigacoes} == {"Pessoa A", "Pessoa B"}
    assert {o["pagador_usuario_id"] for o in obrigacoes} == {pagador.id, outro.id}
    assert all(o["recebedor_nome"] == "Gestor" for o in obrigacoes)
    assert all(o["valor"] == "100.00" for o in obrigacoes)
    assert all(o["prazo_pagamento"] == inicio.isoformat() for o in obrigacoes)
    assert all(
        o["dias_ate_prazo"] == (inicio - data_atual_negocio()).days
        for o in obrigacoes
    )
    assert all(o["situacao"] == "PENDENTE" and o["status_registro"] is None for o in obrigacoes)
    assert client.post(caminho, headers=headers(gestor)).status_code == 409
    assert client.post(caminho, headers=headers(pagador), json={"valor": "1.00"}).status_code == 422
    assert client.post(caminho, headers=headers(pagador), json={"pagador_id": 999}).status_code == 422
    resposta_pagamento = client.post(caminho, headers=headers(pagador))
    assert resposta_pagamento.status_code == 201
    assert resposta_pagamento.json()["pagador_usuario_id"] == pagador.id
    declaracao = client.get(caminho, headers=headers(outro)).json()
    propria = next(o for o in declaracao if o["pagador_nome"] == "Pessoa A")
    assert propria["pagador_usuario_id"] == pagador.id
    assert propria["situacao"] == "AGUARDANDO_CONFIRMACAO"
    assert propria["status_registro"] == "AGUARDANDO_CONFIRMACAO"
    assert propria["declarado_em"] is not None
    assert client.post(caminho, headers=headers(pagador)).status_code == 409
    assert client.get(f"/groups/{grupo['id']}/cycles", headers=headers(gestor)).json()["ciclo_atual"] == 1
    db = SessionLocal()
    try:
        participante_pagador = db.scalar(select(Participante).where(
            Participante.grupo_id == grupo["id"], Participante.usuario_id == pagador.id
        ))
        assert propria["pagador_id"] == participante_pagador.id
        assert resposta_pagamento.json()["pagador_id"] == participante_pagador.id
        registro = db.scalar(select(Pagamento).join(Ciclo).where(Ciclo.grupo_id == grupo["id"]))
        assert registro.pagador_id == propria["pagador_id"]
        assert registro.recebedor_id == propria["recebedor_id"]
        assert str(registro.valor) == "100.00"
    finally:
        db.close()


def test_us034_pix_do_contemplado_so_aparece_na_obrigacao_autorizada(contexto):
    gestor, pagador, outro, externo = contexto
    gestor.chave_pix = "gestor@example.com"
    db = SessionLocal()
    try:
        db.get(Usuario, gestor.id).chave_pix = gestor.chave_pix
        db.commit()
    finally:
        db.close()
    grupo, _ = preparar_grupo(contexto)
    assert client.post(
        f"/groups/{grupo['id']}/draw", headers=headers(gestor)
    ).status_code == 200
    caminho = f"/groups/{grupo['id']}/cycles/1/payments"

    obrigacoes_pagador = client.get(caminho, headers=headers(pagador)).json()
    propria_pagador = next(
        item for item in obrigacoes_pagador
        if item["pagador_usuario_id"] == pagador.id
    )
    alheia_pagador = next(
        item for item in obrigacoes_pagador
        if item["pagador_usuario_id"] == outro.id
    )
    assert propria_pagador["chave_pix_recebedor"] == "gestor@example.com"
    assert alheia_pagador["chave_pix_recebedor"] is None

    obrigacoes_outro = client.get(caminho, headers=headers(outro)).json()
    propria_outro = next(
        item for item in obrigacoes_outro
        if item["pagador_usuario_id"] == outro.id
    )
    alheia_outro = next(
        item for item in obrigacoes_outro
        if item["pagador_usuario_id"] == pagador.id
    )
    assert propria_outro["chave_pix_recebedor"] == "gestor@example.com"
    assert alheia_outro["chave_pix_recebedor"] is None

    assert all(
        item["chave_pix_recebedor"] is None
        for item in client.get(caminho, headers=headers(gestor)).json()
    )
    assert client.get(caminho, headers=headers(externo)).status_code == 404
    assert client.get(caminho).status_code == 401

    declaracao_pagador = client.post(caminho, headers=headers(pagador)).json()
    apos_declarar = client.get(caminho, headers=headers(pagador)).json()
    assert all(item["chave_pix_recebedor"] is None for item in apos_declarar)
    assert client.post(
        f"{caminho}/{declaracao_pagador['pagamento_id']}/reject",
        headers=headers(gestor),
    ).status_code == 200
    rejeitada = next(
        item for item in client.get(caminho, headers=headers(pagador)).json()
        if item["pagador_usuario_id"] == pagador.id
    )
    assert rejeitada["chave_pix_recebedor"] == "gestor@example.com"

    redeclarada = client.post(caminho, headers=headers(pagador)).json()
    assert client.post(
        f"{caminho}/{redeclarada['pagamento_id']}/confirm",
        headers=headers(gestor),
    ).status_code == 200
    declaracao_outro = client.post(caminho, headers=headers(outro)).json()
    assert client.post(
        f"{caminho}/{declaracao_outro['pagamento_id']}/confirm",
        headers=headers(gestor),
    ).status_code == 200
    historico = client.get(caminho, headers=headers(pagador)).json()
    assert all(item["chave_pix_recebedor"] is None for item in historico)


def test_us034_pix_ausente_nao_bloqueia_declaracao_e_declarado_nao_expoe(contexto):
    gestor, pagador, _, _ = contexto
    grupo, _ = preparar_grupo(contexto)
    assert client.post(
        f"/groups/{grupo['id']}/draw", headers=headers(gestor)
    ).status_code == 200
    caminho = f"/groups/{grupo['id']}/cycles/1/payments"

    propria = next(
        item for item in client.get(caminho, headers=headers(pagador)).json()
        if item["pagador_usuario_id"] == pagador.id
    )
    assert propria["chave_pix_recebedor"] is None

    declaracao = client.post(caminho, headers=headers(pagador))
    assert declaracao.status_code == 201
    assert declaracao.json()["status_registro"] == "AGUARDANDO_CONFIRMACAO"
    assert declaracao.json()["chave_pix_recebedor"] is None


def test_us034_pix_nao_vaza_em_contratos_genericos(contexto):
    gestor, pagador, _, _ = contexto
    gestor.chave_pix = "privada@example.com"
    db = SessionLocal()
    try:
        db.get(Usuario, gestor.id).chave_pix = gestor.chave_pix
        db.commit()
    finally:
        db.close()
    grupo, _ = criar_grupo(gestor)
    convite = client.post(
        f"/groups/{grupo['id']}/invite", headers=headers(gestor)
    ).json()

    assert "chave_pix" not in client.get(
        "/auth/me", headers=headers(gestor)
    ).json()
    detalhe = client.get(
        f"/groups/{grupo['id']}", headers=headers(gestor)
    ).json()
    assert "chave_pix" not in detalhe
    assert all("chave_pix" not in item for item in detalhe["formacao"]["participantes"])
    convite_publico = client.get(f"/invites/{convite['token']}").json()
    assert all("pix" not in chave.lower() for chave in convite_publico)


def test_us011_prazo_alerta_e_atraso(contexto):
    gestor, pagador, _, _ = contexto
    grupo, _ = preparar_grupo(contexto)
    assert client.post(f"/groups/{grupo['id']}/draw", headers=headers(gestor)).status_code == 200
    caminho = f"/groups/{grupo['id']}/cycles/1/payments"

    def definir_vencimento(dias_restantes):
        db = SessionLocal()
        try:
            db.get(Grupo, grupo["id"]).data_inicio = (
                data_atual_negocio() + timedelta(days=dias_restantes)
            )
            db.commit()
        finally:
            db.close()

    for dias_restantes, em_alerta in (
        (6, False), (5, True), (2, True), (1, True), (0, True),
    ):
        definir_vencimento(dias_restantes)
        obrigacao = client.get(caminho, headers=headers(pagador)).json()[0]
        assert obrigacao["prazo_pagamento"] == (
            data_atual_negocio() + timedelta(days=dias_restantes)
        ).isoformat()
        assert obrigacao["dias_ate_data_prevista"] == dias_restantes
        assert obrigacao["dias_ate_prazo"] == dias_restantes
        assert obrigacao["alerta_prazo"] is em_alerta
        assert obrigacao["situacao"] == "PENDENTE"

    declarada = client.post(caminho, headers=headers(pagador))
    assert declarada.status_code == 201
    pagamento_id = declarada.json()["pagamento_id"]

    definir_vencimento(-1)
    aguardando = client.get(caminho, headers=headers(pagador)).json()[0]
    assert aguardando["situacao"] == "AGUARDANDO_CONFIRMACAO"
    assert aguardando["alerta_prazo"] is False

    assert client.post(
        f"{caminho}/{pagamento_id}/reject", headers=headers(gestor)
    ).status_code == 200
    rejeitada = client.get(caminho, headers=headers(pagador)).json()[0]
    assert rejeitada["situacao"] == "ATRASADO"
    assert rejeitada["status_registro"] == "REJEITADO"
    assert rejeitada["dias_ate_data_prevista"] == -1

    redeclarada = client.post(caminho, headers=headers(pagador))
    assert redeclarada.status_code == 201
    assert client.post(
        f"{caminho}/{redeclarada.json()['pagamento_id']}/confirm",
        headers=headers(gestor),
    ).status_code == 200
    confirmada = client.get(caminho, headers=headers(pagador)).json()[0]
    assert confirmada["situacao"] == "CONFIRMADO"
    assert confirmada["alerta_prazo"] is False


def test_declaracao_notifica_so_contemplado_pos_commit_com_email_associado(
    contexto,
    monkeypatch,
):
    gestor, primeiro, segundo, externo = contexto
    grupo, _ = preparar_grupo(contexto)
    sorteio = client.post(
        f"/groups/{grupo['id']}/draw", headers=headers(gestor)
    ).json()
    usuarios_por_nome = {
        usuario.nome: usuario for usuario in (gestor, primeiro, segundo)
    }
    contemplado = usuarios_por_nome[sorteio["ordem_recebimento"][0]["nome"]]
    caminho, obrigacoes = _pagamentos_do_ciclo(grupo["id"], 1, contexto)
    pagador = usuarios_por_nome[obrigacoes[0]["pagador_nome"]]
    email_service = Mock()
    monkeypatch.setattr(
        events,
        "_reliable_email_service",
        lambda: ReliableEmailService(email_service),
    )
    evento_original = groups_service.notificar_pagamento_informado
    observado = {}

    def notificar_apos_commit(grupo_evento, numero_ciclo, destinatario, db):
        verificacao = SessionLocal()
        try:
            pagamento = verificacao.scalar(
                select(Pagamento).join(Ciclo).where(
                    Ciclo.grupo_id == grupo_evento.id,
                    Ciclo.numero == numero_ciclo,
                    Pagamento.status == "AGUARDANDO_CONFIRMACAO",
                )
            )
            observado["pagamento_id"] = pagamento.id if pagamento else None
        finally:
            verificacao.close()
        return evento_original(grupo_evento, numero_ciclo, destinatario, db)

    monkeypatch.setattr(
        groups_service,
        "notificar_pagamento_informado",
        notificar_apos_commit,
    )

    resposta = client.post(caminho, headers=headers(pagador))
    repetida = client.post(caminho, headers=headers(pagador))
    assert resposta.status_code == 201
    assert repetida.status_code == 409
    assert observado["pagamento_id"] == resposta.json()["pagamento_id"]

    db = SessionLocal()
    try:
        notificacoes = db.scalars(select(Notificacao).where(
            Notificacao.tipo == "PAGAMENTO_INFORMADO",
            Notificacao.referencia_contextual == f"/groups/{grupo['id']}",
        )).all()
        assert len(notificacoes) == 1
        assert notificacoes[0].usuario_id == contemplado.id
        assert notificacoes[0].usuario_id not in {
            pagador.id,
            externo.id,
            *(usuario.id for usuario in (gestor, primeiro, segundo)
              if usuario.id != contemplado.id),
        }
        assert notificacoes[0].titulo == "Pagamento informado"
        assert notificacoes[0].mensagem == (
            "Um participante informou um pagamento do ciclo atual. "
            "Confirme ou rejeite o recebimento."
        )
        entregas = db.scalars(select(EntregaEmail).where(
            EntregaEmail.notificacao_id == notificacoes[0].id,
            EntregaEmail.evento == "PAGAMENTO_INFORMADO",
        )).all()
        assert len(entregas) == 1
        assert entregas[0].status == "SUCESSO"
        assert email_service.enviar_email.call_args.kwargs["action_path"] == (
            f"/groups/{grupo['id']}"
        )
        assert email_service.enviar_email.call_args.kwargs["action_label"] == (
            "Ver pagamentos"
        )
    finally:
        db.close()


def test_falha_email_nao_desfaz_pagamento_informado_ou_notificacao(
    contexto,
    monkeypatch,
):
    gestor, primeiro, segundo, _ = contexto
    grupo, _ = preparar_grupo(contexto)
    sorteio = client.post(
        f"/groups/{grupo['id']}/draw", headers=headers(gestor)
    ).json()
    usuarios_por_nome = {
        usuario.nome: usuario for usuario in (gestor, primeiro, segundo)
    }
    contemplado = usuarios_por_nome[sorteio["ordem_recebimento"][0]["nome"]]
    caminho, obrigacoes = _pagamentos_do_ciclo(grupo["id"], 1, contexto)
    pagador = usuarios_por_nome[obrigacoes[0]["pagador_nome"]]
    failing_delivery = FailingEmailDelivery()
    monkeypatch.setattr(
        events,
        "_reliable_email_service",
        lambda: failing_delivery,
    )

    resposta = client.post(caminho, headers=headers(pagador))
    assert resposta.status_code == 201

    db = SessionLocal()
    try:
        assert db.get(Pagamento, resposta.json()["pagamento_id"]).status == (
            "AGUARDANDO_CONFIRMACAO"
        )
        notificacoes = db.scalars(select(Notificacao).where(
            Notificacao.tipo == "PAGAMENTO_INFORMADO",
            Notificacao.usuario_id == contemplado.id,
            Notificacao.referencia_contextual == f"/groups/{grupo['id']}",
        )).all()
        assert len(notificacoes) == 1
        assert failing_delivery.calls[0]["notificacao_id"] == notificacoes[0].id
        assert failing_delivery.calls[0]["evento"] == "PAGAMENTO_INFORMADO"
    finally:
        db.close()


def test_eventos_de_vencimento_e_atraso_sao_idempotentes_e_isolados(
    contexto,
    monkeypatch,
):
    gestor, _, _, externo = contexto
    grupo, _ = preparar_grupo(contexto)
    assert client.post(
        f"/groups/{grupo['id']}/draw", headers=headers(gestor)
    ).status_code == 200
    email_service = Mock()
    monkeypatch.setattr(
        events,
        "_reliable_email_service",
        lambda: ReliableEmailService(email_service),
    )
    monkeypatch.setattr(
        financial_notifications,
        "_active_groups",
        lambda job_db: [job_db.get(Grupo, grupo["id"])],
    )

    db = SessionLocal()
    try:
        grupo_persistido = db.get(Grupo, grupo["id"])
        grupo_persistido.data_inicio = data_atual_negocio() + timedelta(days=10)
        db.commit()
        resultado = financial_notifications.run_financial_notification_job()
        assert resultado.groups_processed == 1
        assert db.scalar(select(Notificacao).where(
            Notificacao.tipo == "PAGAMENTO_ATRASADO",
            Notificacao.referencia_contextual == f"/groups/{grupo['id']}",
        )) is None

        grupo_persistido.data_inicio = data_atual_negocio() + timedelta(days=5)
        db.commit()
        primeira = financial_notifications.run_financial_notification_job()
        repetida = financial_notifications.run_financial_notification_job()
        assert primeira.groups_processed == repetida.groups_processed == 1
        lembretes = db.scalars(select(Notificacao).where(
            Notificacao.tipo == "PAGAMENTO_VENCENDO",
            Notificacao.referencia_contextual == f"/groups/{grupo['id']}",
        )).all()
        assert {item.usuario_id for item in lembretes} == {
            usuario.id for usuario in contexto[1:3]
        }
        assert externo.id not in {item.usuario_id for item in lembretes}
        assert email_service.enviar_email.call_count == 2
        entregas = db.scalars(select(EntregaEmail).where(
            EntregaEmail.notificacao_id.in_([item.id for item in lembretes]),
            EntregaEmail.evento == "PAGAMENTO_VENCENDO",
        )).all()
        assert len(entregas) == 2
        assert all(entrega.status == "SUCESSO" for entrega in entregas)

        grupo_persistido.data_inicio = data_atual_negocio() - timedelta(days=1)
        db.commit()
        failing_delivery = FailingEmailDelivery()
        monkeypatch.setattr(
            events,
            "_reliable_email_service",
            lambda: failing_delivery,
        )
        atrasadas = financial_notifications.run_financial_notification_job()
        atraso_repetido = financial_notifications.run_financial_notification_job()
        assert atrasadas.groups_processed == 1
        assert atraso_repetido.groups_processed == 1
        # A falha simulada não persiste resultado; cada reexecução tenta o canal
        # novamente sem afetar a idempotência da notificação interna.
        assert len(failing_delivery.calls) == 4
        notificacoes_atraso = db.scalars(select(Notificacao).where(
            Notificacao.tipo == "PAGAMENTO_ATRASADO",
            Notificacao.referencia_contextual == f"/groups/{grupo['id']}",
        )).all()
        # A chave homologada não inclui o tipo do lembrete: uma obrigação que
        # teve a data alterada artificialmente no mesmo dia não recebe segunda
        # cobrança diária em outro evento.
        assert notificacoes_atraso == []
    finally:
        db.close()


def test_confirmacao_notifica_pagador_pos_commit_e_resiste_a_falha_email(
    contexto,
    monkeypatch,
):
    gestor, primeiro, segundo, externo = contexto
    grupo, _ = preparar_grupo(contexto)
    sorteio = client.post(
        f"/groups/{grupo['id']}/draw", headers=headers(gestor)
    ).json()
    usuarios_por_nome = {
        usuario.nome: usuario for usuario in (gestor, primeiro, segundo)
    }
    contemplado = usuarios_por_nome[sorteio["ordem_recebimento"][0]["nome"]]
    caminho, obrigacoes = _pagamentos_do_ciclo(grupo["id"], 1, contexto)
    obrigacao = obrigacoes[0]
    pagador = usuarios_por_nome[obrigacao["pagador_nome"]]
    failing_delivery = FailingEmailDelivery()
    monkeypatch.setattr(
        events,
        "_reliable_email_service",
        lambda: failing_delivery,
    )
    pagamento_id = client.post(
        caminho, headers=headers(pagador)
    ).json()["pagamento_id"]

    db = SessionLocal()
    try:
        assert db.scalar(select(Notificacao).where(
            Notificacao.tipo == "PAGAMENTO_CONFIRMADO",
            Notificacao.usuario_id == pagador.id,
        )) is None
    finally:
        db.close()

    confirmar = f"{caminho}/{pagamento_id}/confirm"
    response = client.post(confirmar, headers=headers(contemplado))
    repetida = client.post(confirmar, headers=headers(contemplado))

    assert response.status_code == 200
    assert response.json()["status_registro"] == "CONFIRMADO"
    assert repetida.status_code == 409
    db = SessionLocal()
    try:
        pagamento = db.get(Pagamento, pagamento_id)
        assert pagamento.status == "CONFIRMADO"
        confirmacoes = db.scalars(select(Notificacao).where(
            Notificacao.tipo == "PAGAMENTO_CONFIRMADO",
            Notificacao.usuario_id == pagador.id,
            Notificacao.referencia_contextual == f"/groups/{grupo['id']}",
        )).all()
        assert len(confirmacoes) == 1
        assert externo.id not in {item.usuario_id for item in confirmacoes}
        assert any(
            call["evento"] == "PAGAMENTO_CONFIRMADO"
            for call in failing_delivery.calls
        )
    finally:
        db.close()


def test_rejeicao_notifica_so_pagador_pos_commit_e_cada_nova_rejeicao(
    contexto,
    monkeypatch,
):
    gestor, primeiro, segundo, externo = contexto
    grupo, _ = preparar_grupo(contexto)
    sorteio = client.post(
        f"/groups/{grupo['id']}/draw", headers=headers(gestor)
    ).json()
    usuarios_por_nome = {
        usuario.nome: usuario for usuario in (gestor, primeiro, segundo)
    }
    contemplado = usuarios_por_nome[sorteio["ordem_recebimento"][0]["nome"]]
    caminho, obrigacoes = _pagamentos_do_ciclo(grupo["id"], 1, contexto)
    pagador = usuarios_por_nome[obrigacoes[0]["pagador_nome"]]
    pagamento_id = client.post(
        caminho, headers=headers(pagador)
    ).json()["pagamento_id"]
    rejeitar = f"{caminho}/{pagamento_id}/reject"
    email_service = Mock()
    monkeypatch.setattr(
        events,
        "_reliable_email_service",
        lambda: ReliableEmailService(email_service),
    )
    evento_original = groups_service.notificar_pagamento_rejeitado
    estados_observados = []

    def notificar_apos_commit(
        grupo_evento, numero_ciclo, destinatario, db, **kwargs
    ):
        verificacao = SessionLocal()
        try:
            estados_observados.append(
                verificacao.get(Pagamento, pagamento_id).status
            )
        finally:
            verificacao.close()
        return evento_original(
            grupo_evento, numero_ciclo, destinatario, db, **kwargs
        )

    monkeypatch.setattr(
        groups_service,
        "notificar_pagamento_rejeitado",
        notificar_apos_commit,
    )

    assert client.post(rejeitar, headers=headers(externo)).status_code == 404
    assert client.post(rejeitar, headers=headers(pagador)).status_code == 403
    primeira = client.post(rejeitar, headers=headers(contemplado))
    repetida = client.post(rejeitar, headers=headers(contemplado))
    assert primeira.status_code == 200
    assert primeira.json()["status_registro"] == "REJEITADO"
    assert repetida.status_code == 409

    nova_declaracao = client.post(caminho, headers=headers(pagador))
    assert nova_declaracao.status_code == 201
    assert nova_declaracao.json()["pagamento_id"] == pagamento_id
    segunda = client.post(rejeitar, headers=headers(contemplado))
    assert segunda.status_code == 200
    assert segunda.json()["status_registro"] == "REJEITADO"
    assert estados_observados == ["REJEITADO", "REJEITADO"]

    db = SessionLocal()
    try:
        rejeicoes = db.scalars(select(Notificacao).where(
            Notificacao.tipo == "PAGAMENTO_REJEITADO",
            Notificacao.referencia_contextual == f"/groups/{grupo['id']}",
        )).all()
        assert len(rejeicoes) == 2
        assert {item.usuario_id for item in rejeicoes} == {pagador.id}
        assert contemplado.id not in {item.usuario_id for item in rejeicoes}
        assert segundo.id not in {
            item.usuario_id for item in rejeicoes if segundo.id != pagador.id
        }
        assert externo.id not in {item.usuario_id for item in rejeicoes}
        assert all(
            item.titulo == "Pagamento rejeitado" for item in rejeicoes
        )
        assert all(
            item.mensagem == (
                "O pagamento informado não foi confirmado pelo contemplado. "
                "Acesse o grupo para verificar e regularizar seu compromisso."
            )
            for item in rejeicoes
        )
        entregas = db.scalars(select(EntregaEmail).where(
            EntregaEmail.notificacao_id.in_([item.id for item in rejeicoes]),
            EntregaEmail.evento == "PAGAMENTO_REJEITADO",
        )).all()
        assert len(entregas) == 2
        assert all(entrega.status == "SUCESSO" for entrega in entregas)
        assert email_service.enviar_email.call_count == 3
        chamadas_rejeicao = [
            call for call in email_service.enviar_email.call_args_list
            if call.kwargs["action_label"] == "Verificar pagamento"
        ]
        assert len(chamadas_rejeicao) == 2
        assert all(
            call.kwargs["action_path"] == f"/groups/{grupo['id']}"
            for call in chamadas_rejeicao
        )
    finally:
        db.close()


def test_falha_email_nao_desfaz_rejeicao_ou_notificacao(
    contexto,
    monkeypatch,
):
    gestor, primeiro, segundo, _ = contexto
    grupo, _ = preparar_grupo(contexto)
    sorteio = client.post(
        f"/groups/{grupo['id']}/draw", headers=headers(gestor)
    ).json()
    usuarios_por_nome = {
        usuario.nome: usuario for usuario in (gestor, primeiro, segundo)
    }
    contemplado = usuarios_por_nome[sorteio["ordem_recebimento"][0]["nome"]]
    caminho, obrigacoes = _pagamentos_do_ciclo(grupo["id"], 1, contexto)
    pagador = usuarios_por_nome[obrigacoes[0]["pagador_nome"]]
    pagamento_id = client.post(
        caminho, headers=headers(pagador)
    ).json()["pagamento_id"]
    failing_delivery = FailingEmailDelivery()
    monkeypatch.setattr(
        events,
        "_reliable_email_service",
        lambda: failing_delivery,
    )

    resposta = client.post(
        f"{caminho}/{pagamento_id}/reject",
        headers=headers(contemplado),
    )
    assert resposta.status_code == 200
    assert resposta.json()["status_registro"] == "REJEITADO"

    db = SessionLocal()
    try:
        assert db.get(Pagamento, pagamento_id).status == "REJEITADO"
        notificacoes = db.scalars(select(Notificacao).where(
            Notificacao.tipo == "PAGAMENTO_REJEITADO",
            Notificacao.usuario_id == pagador.id,
            Notificacao.referencia_contextual == f"/groups/{grupo['id']}",
        )).all()
        assert len(notificacoes) == 1
        assert failing_delivery.calls[0]["notificacao_id"] == notificacoes[0].id
        assert failing_delivery.calls[0]["evento"] == "PAGAMENTO_REJEITADO"
    finally:
        db.close()


def test_us011_declaracoes_concorrentes_nao_duplicam(contexto):
    gestor, pagador, _, _ = contexto
    grupo, _ = preparar_grupo(contexto)
    assert client.post(f"/groups/{grupo['id']}/draw", headers=headers(gestor)).status_code == 200
    caminho = f"/groups/{grupo['id']}/cycles/1/payments"
    barreira = Barrier(2)

    def declarar(_):
        with TestClient(app) as cliente:
            barreira.wait()
            return cliente.post(caminho, headers=headers(pagador)).status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        resultados = list(executor.map(declarar, range(2)))
    assert sorted(resultados) == [201, 409]


def _pagamentos_do_ciclo(grupo_id, numero, usuarios):
    caminho = f"/groups/{grupo_id}/cycles/{numero}/payments"
    resposta = client.get(caminho, headers=headers(usuarios[0]))
    assert resposta.status_code == 200
    return caminho, resposta.json()


def test_us012_rejeicao_nova_declaracao_e_permissoes(contexto):
    gestor, pagador, terceiro, externo = contexto
    grupo, _ = preparar_grupo(contexto)
    assert client.post(f"/groups/{grupo['id']}/draw", headers=headers(gestor)).status_code == 200
    caminho, _ = _pagamentos_do_ciclo(grupo["id"], 1, contexto)
    declaracao = client.post(caminho, headers=headers(pagador)).json()
    pagamento_id = declaracao["pagamento_id"]
    rejeitar = f"{caminho}/{pagamento_id}/reject"
    confirmar = f"{caminho}/{pagamento_id}/confirm"
    assert declaracao["pode_avaliar"] is False
    assert client.get(caminho, headers=headers(gestor)).json()[0]["pode_avaliar"] is True
    assert client.post(confirmar).status_code == 401
    assert client.post(confirmar, headers=headers(externo)).status_code == 404
    assert client.post(confirmar, headers=headers(pagador)).status_code == 403
    assert client.post(confirmar, headers=headers(terceiro)).status_code == 403
    assert client.post(rejeitar, headers=headers(gestor)).json()["status_registro"] == "REJEITADO"
    assert client.post(rejeitar, headers=headers(gestor)).status_code == 409
    rejeitada = client.get(caminho, headers=headers(terceiro)).json()[0]
    assert rejeitada["situacao"] == "REJEITADO"
    assert rejeitada["status_registro"] == "REJEITADO"
    assert rejeitada["pagamento_id"] == pagamento_id
    nova = client.post(caminho, headers=headers(pagador))
    assert nova.status_code == 201
    assert nova.json()["pagamento_id"] == pagamento_id
    assert nova.json()["status_registro"] == "AGUARDANDO_CONFIRMACAO"
    assert client.post(confirmar, headers=headers(gestor)).json()["situacao"] == "CONFIRMADO"
    assert client.post(confirmar, headers=headers(gestor)).status_code == 409
    assert client.get(f"/groups/{grupo['id']}/cycles", headers=headers(gestor)).json()["ciclo_atual"] == 1


def test_pagamento_id_de_outro_grupo_nao_pode_ser_avaliado(contexto):
    gestor, pagador, _, _ = contexto
    grupo_a, _ = preparar_grupo(contexto, "Grupo A isolado")
    grupo_b, _ = preparar_grupo(contexto, "Grupo B isolado")
    for grupo in (grupo_a, grupo_b):
        assert client.post(
            f"/groups/{grupo['id']}/draw", headers=headers(gestor)
        ).status_code == 200

    caminho_a = f"/groups/{grupo_a['id']}/cycles/1/payments"
    caminho_b = f"/groups/{grupo_b['id']}/cycles/1/payments"
    pagamento_a = client.post(caminho_a, headers=headers(pagador)).json()
    pagamento_b = client.post(caminho_b, headers=headers(pagador)).json()

    resposta = client.post(
        f"{caminho_b}/{pagamento_a['pagamento_id']}/confirm",
        headers=headers(gestor),
    )

    assert resposta.status_code == 404
    db = SessionLocal()
    try:
        assert db.get(Pagamento, pagamento_a["pagamento_id"]).status == (
            "AGUARDANDO_CONFIRMACAO"
        )
        assert db.get(Pagamento, pagamento_b["pagamento_id"]).status == (
            "AGUARDANDO_CONFIRMACAO"
        )
    finally:
        db.close()


def test_us012_conclusao_avanco_e_encerramento(contexto):
    gestor, primeiro, segundo, _ = contexto
    usuarios_por_nome = {u.nome: u for u in (gestor, primeiro, segundo)}
    grupo, inicio = preparar_grupo(contexto)
    sorteio = client.post(f"/groups/{grupo['id']}/draw", headers=headers(gestor)).json()
    ordem = sorteio["ordem_recebimento"]
    for numero in (1, 2, 3):
        contemplado = usuarios_por_nome[ordem[numero - 1]["nome"]]
        caminho, obrigacoes = _pagamentos_do_ciclo(grupo["id"], numero, contexto)
        assert len(obrigacoes) == 2
        assert all(o["recebedor_nome"] == contemplado.nome for o in obrigacoes)
        if numero < 3:
            assert {o["valor"] for o in obrigacoes} == {"100.00"}
        else:
            resumo = client.get(
                f"/groups/{grupo['id']}", headers=headers(gestor)
            ).json()
            assert sum(Decimal(o["valor"]) for o in obrigacoes) == Decimal(
                resumo["total_efetivamente_transferido_ultimo_ciclo"]
            )
            assert all(Decimal(o["valor"]) > Decimal("100.00") for o in obrigacoes)
        assert all(o["data_prevista"] == (inicio + timedelta(days=(numero - 1) * 30)).isoformat() for o in obrigacoes)
        for indice, obrigacao in enumerate(obrigacoes):
            pagador = usuarios_por_nome[obrigacao["pagador_nome"]]
            declarada = client.post(caminho, headers=headers(pagador))
            assert declarada.status_code == 201
            assert declarada.json()["valor"] == obrigacao["valor"]
            pagamento_id = declarada.json()["pagamento_id"]
            assert client.post(f"{caminho}/{pagamento_id}/confirm", headers=headers(gestor if contemplado != gestor else pagador)).status_code == 403
            confirmada = client.post(f"{caminho}/{pagamento_id}/confirm", headers=headers(contemplado))
            assert confirmada.status_code == 200
            assert confirmada.json()["status_registro"] == "CONFIRMADO"
            progresso = client.get(f"/groups/{grupo['id']}/cycles", headers=headers(pagador)).json()
            if indice == 0:
                assert progresso["ciclo_atual"] == numero
                assert progresso["ciclos"][numero - 1]["situacao"] == "ATUAL"
            elif numero < 3:
                assert progresso["ciclo_atual"] == numero + 1
                assert progresso["ciclos"][numero - 1]["situacao"] == "CONCLUIDO"
                assert progresso["ciclos"][numero]["situacao"] == "ATUAL"
            else:
                assert progresso["grupo_concluido"] is True
                assert all(c["situacao"] == "CONCLUIDO" for c in progresso["ciclos"])
                assert client.get(f"/groups/{grupo['id']}", headers=headers(pagador)).json()["status"] == "ENCERRADO"
        assert client.post(caminho, headers=headers(usuarios_por_nome[obrigacoes[0]["pagador_nome"]])).status_code == 409

    acompanhamento = client.get(
        "/groups?categoria=acompanhamento",
        headers=headers(gestor),
    )
    historico = client.get(
        "/groups?categoria=historico",
        headers=headers(gestor),
    )
    assert acompanhamento.status_code == 200
    assert grupo["id"] not in {item["id"] for item in acompanhamento.json()}
    assert historico.status_code == 200
    assert [(item["id"], item["status"]) for item in historico.json()] == [
        (grupo["id"], "ENCERRADO")
    ]
    db = SessionLocal()
    try:
        ciclos = db.scalars(select(Ciclo).where(Ciclo.grupo_id == grupo["id"]).order_by(Ciclo.numero)).all()
        assert [c.numero for c in ciclos] == [1, 2, 3]
        assert all(c.status == "CONCLUIDO" for c in ciclos)
    finally:
        db.close()


def test_us012_confirmacoes_concorrentes_avancam_uma_vez(contexto):
    gestor, primeiro, segundo, _ = contexto
    grupo, _ = preparar_grupo(contexto)
    assert client.post(f"/groups/{grupo['id']}/draw", headers=headers(gestor)).status_code == 200
    caminho, _ = _pagamentos_do_ciclo(grupo["id"], 1, contexto)
    ids = [client.post(caminho, headers=headers(usuario)).json()["pagamento_id"] for usuario in (primeiro, segundo)]
    barreira = Barrier(2)

    def confirmar(pagamento_id):
        with TestClient(app) as cliente:
            barreira.wait()
            return cliente.post(f"{caminho}/{pagamento_id}/confirm", headers=headers(gestor)).status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        resultados = list(executor.map(confirmar, ids))
    assert resultados == [200, 200]
    progresso = client.get(f"/groups/{grupo['id']}/cycles", headers=headers(gestor)).json()
    assert progresso["ciclo_atual"] == 2
    db = SessionLocal()
    try:
        ciclos = db.scalars(select(Ciclo).where(Ciclo.grupo_id == grupo["id"])).all()
        assert sorted(c.numero for c in ciclos) == [1, 2]
    finally:
        db.close()


def test_us012_confirmacao_repetida_concorrente_nao_antecipa_ciclo(contexto):
    gestor, pagador, _, _ = contexto
    grupo, _ = preparar_grupo(contexto)
    assert client.post(f"/groups/{grupo['id']}/draw", headers=headers(gestor)).status_code == 200
    caminho, _ = _pagamentos_do_ciclo(grupo["id"], 1, contexto)
    pagamento_id = client.post(caminho, headers=headers(pagador)).json()["pagamento_id"]
    barreira = Barrier(2)

    def confirmar(_):
        with TestClient(app) as cliente:
            barreira.wait()
            return cliente.post(f"{caminho}/{pagamento_id}/confirm", headers=headers(gestor)).status_code

    with ThreadPoolExecutor(max_workers=2) as executor:
        resultados = list(executor.map(confirmar, range(2)))
    assert sorted(resultados) == [200, 409]
    progresso = client.get(f"/groups/{grupo['id']}/cycles", headers=headers(gestor)).json()
    assert progresso["ciclo_atual"] == 1
    assert progresso["ciclos"][0]["situacao"] == "ATUAL"
