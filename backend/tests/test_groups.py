from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from jose import jwt
from sqlalchemy import delete, event, func, select

from app.auth.security import ALGORITHM, criar_token_acesso, gerar_hash_senha
from app.config import settings
from app.db import SessionLocal, engine
from app.groups.schemas import GrupoAtualizacao, GrupoCriacao
from app.groups.compensation import valores_ultimo_ciclo
from app.groups.deadlines import data_atual_negocio
from app.groups.service import atualizar_grupo, cancelar_grupo, criar_grupo
from app.main import app
from app.models import (
    Ciclo, Convite, EntregaEmail, Grupo, Notificacao, Pagamento,
    Participante, Usuario,
)


client = TestClient(app)


def limpar_notificacoes(db, usuario_id: int) -> None:
    ids = db.scalars(
        select(Notificacao.id).where(Notificacao.usuario_id == usuario_id)
    ).all()
    if ids:
        db.execute(delete(EntregaEmail).where(
            EntregaEmail.notificacao_id.in_(ids)
        ))
        db.execute(delete(Notificacao).where(Notificacao.id.in_(ids)))


@pytest.fixture
def usuario():
    db = SessionLocal()
    novo_usuario = Usuario(
        nome="Gestor de teste",
        email=f"grupo-{uuid4()}@example.com",
        senha_hash=gerar_hash_senha("senha-segura"),
    )
    db.add(novo_usuario)
    db.commit()
    db.refresh(novo_usuario)

    try:
        yield novo_usuario
    finally:
        limpar_notificacoes(db, novo_usuario.id)
        grupos = db.scalars(
            select(Grupo).where(Grupo.gestor_id == novo_usuario.id)
        ).all()
        ids_grupos = [grupo.id for grupo in grupos]
        if ids_grupos:
            db.execute(delete(Convite).where(Convite.grupo_id.in_(ids_grupos)))
            db.execute(
                delete(Participante).where(
                    Participante.grupo_id.in_(ids_grupos)
                )
            )
            db.execute(delete(Grupo).where(Grupo.id.in_(ids_grupos)))
        db.delete(novo_usuario)
        db.commit()
        db.close()


@pytest.fixture
def outro_usuario():
    db = SessionLocal()
    novo_usuario = Usuario(
        nome="Outro usuário de teste",
        email=f"outro-grupo-{uuid4()}@example.com",
        senha_hash=gerar_hash_senha("senha-segura"),
    )
    db.add(novo_usuario)
    db.commit()
    db.refresh(novo_usuario)

    try:
        yield novo_usuario
    finally:
        limpar_notificacoes(db, novo_usuario.id)
        grupos = db.scalars(
            select(Grupo).where(Grupo.gestor_id == novo_usuario.id)
        ).all()
        ids_grupos = [grupo.id for grupo in grupos]
        db.execute(
            delete(Participante).where(
                Participante.usuario_id == novo_usuario.id
            )
        )
        if ids_grupos:
            db.execute(delete(Convite).where(Convite.grupo_id.in_(ids_grupos)))
            db.execute(
                delete(Participante).where(
                    Participante.grupo_id.in_(ids_grupos)
                )
            )
            db.execute(delete(Grupo).where(Grupo.id.in_(ids_grupos)))
        db.delete(novo_usuario)
        db.commit()
        db.close()


def cabecalho_autorizacao(usuario: Usuario) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {criar_token_acesso(usuario.id)}"
    }


def dados_grupo(**sobrescritas):
    dados = {
        "nome": "Caixinha dos Amigos",
        "valor_cota": "200.00",
        "quantidade_participantes": 10,
        "quantidade_ciclos": 10,
        "data_inicio": data_atual_negocio().isoformat(),
    }
    dados.update(sobrescritas)
    return dados


def criar_grupo_via_api(usuario: Usuario, **sobrescritas) -> dict:
    response = client.post(
        "/groups",
        json=dados_grupo(**sobrescritas),
        headers=cabecalho_autorizacao(usuario),
    )
    assert response.status_code == 201
    return response.json()


def associar_usuario_ao_grupo(
    usuario: Usuario,
    grupo_id: int,
    status_participante: str = "ATIVO",
) -> None:
    db = SessionLocal()
    try:
        db.add(
            Participante(
                grupo_id=grupo_id,
                usuario_id=usuario.id,
                status=status_participante,
            )
        )
        db.commit()
    finally:
        db.close()


def test_participantes_e_ciclos_iguais_sao_aceitos(usuario):
    response = client.post(
        "/groups",
        json=dados_grupo(),
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 201
    assert response.json() == {
        "id": response.json()["id"],
        "nome": "Caixinha dos Amigos",
        "gestor_id": usuario.id,
        "valor_cota": "200.00",
        "valor_premio": "2000.00",
        "quantidade_participantes": 10,
        "quantidade_ciclos": 10,
        "compensacao_modelo": "MODELO_B",
        "compensacao_taxa_anual": "0.060000",
        "compensacao_total": "44.38",
        "valor_previsto_pagador_ultimo_ciclo": "204.93",
        "total_previsto_ultimo_contemplado": "2044.38",
        "total_efetivamente_transferido_ultimo_ciclo": "1844.38",
        "valor_cota_ultimo_ciclo": "204.93",
        "compensacao_somente_ultimo_ciclo": True,
        "data_inicio": data_atual_negocio().isoformat(),
        "status": "RASCUNHO",
        "created_at": response.json()["created_at"],
    }


def test_criacao_aceita_limite_de_12_e_preserva_ciclos_derivados(usuario):
    response = client.post(
        "/groups",
        json=dados_grupo(
            quantidade_participantes=12,
            quantidade_ciclos=12,
        ),
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 201
    assert response.json()["quantidade_participantes"] == 12
    assert response.json()["quantidade_ciclos"] == 12


@pytest.mark.parametrize(
    ("valor_cota", "status_esperado"),
    [("1000.00", 201), ("1000.01", 422)],
)
def test_limite_nominal_da_cota_na_criacao(usuario, valor_cota, status_esperado):
    response = client.post(
        "/groups",
        json=dados_grupo(valor_cota=valor_cota),
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == status_esperado


@pytest.mark.parametrize("participantes", [2, 8, 10, 12])
def test_simulacao_compensacao_reutiliza_contrato_sem_persistir(
    usuario,
    participantes,
):
    db = SessionLocal()
    quantidade_antes = len(db.scalars(select(Grupo)).all())
    db.close()

    response = client.post(
        "/groups/compensation-preview",
        json={
            "valor_cota": "100.00",
            "quantidade_participantes": participantes,
        },
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 200
    dados = response.json()
    assert dados["valor_cota"] == "100.00"
    assert dados["quantidade_participantes"] == participantes
    assert dados["quantidade_ciclos"] == participantes
    assert dados["compensacao_modelo"] == "MODELO_B"
    assert dados["compensacao_taxa_anual"] == "0.060000"
    assert dados["valor_premio"] == f"{participantes * 100}.00"
    assert Decimal(dados["total_previsto_ultimo_contemplado"]) == (
        Decimal(dados["valor_premio"])
        + Decimal(dados["compensacao_total"])
    )
    assert Decimal(dados["total_efetivamente_transferido_ultimo_ciclo"]) == (
        Decimal("100.00") * (participantes - 1)
        + Decimal(dados["compensacao_total"])
    )
    assert dados["valor_cota_ultimo_ciclo"] == dados[
        "valor_previsto_pagador_ultimo_ciclo"
    ]
    assert dados["compensacao_somente_ultimo_ciclo"] is True

    db = SessionLocal()
    try:
        assert len(db.scalars(select(Grupo)).all()) == quantidade_antes
    finally:
        db.close()


def test_simulacao_exige_autenticacao_e_valida_limite_da_cota(usuario):
    payload = {"valor_cota": "1000.01", "quantidade_participantes": 10}

    assert client.post("/groups/compensation-preview", json=payload).status_code == 401
    response = client.post(
        "/groups/compensation-preview",
        json=payload,
        headers=cabecalho_autorizacao(usuario),
    )
    assert response.status_code == 422


@pytest.mark.parametrize("quantidade", [13, 1000])
def test_criacao_rejeita_quantidade_acima_de_12_sem_persistir_grupo(
    usuario,
    quantidade,
):
    db = SessionLocal()
    quantidade_antes = len(db.scalars(
        select(Grupo).where(Grupo.gestor_id == usuario.id)
    ).all())
    db.close()

    response = client.post(
        "/groups",
        json=dados_grupo(
            quantidade_participantes=quantidade,
            quantidade_ciclos=quantidade,
        ),
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 422
    assert any(
        erro["loc"][-1] == "quantidade_participantes"
        for erro in response.json()["detail"]
    )
    db = SessionLocal()
    try:
        quantidade_depois = len(db.scalars(
            select(Grupo).where(Grupo.gestor_id == usuario.id)
        ).all())
        assert quantidade_depois == quantidade_antes
    finally:
        db.close()


def test_criacao_persiste_gestor_como_participante_ativo(usuario):
    response = client.post(
        "/groups",
        json=dados_grupo(),
        headers=cabecalho_autorizacao(usuario),
    )

    db = SessionLocal()
    try:
        participante = db.scalar(
            select(Participante).where(
                Participante.grupo_id == response.json()["id"],
                Participante.usuario_id == usuario.id,
            )
        )
        assert participante is not None
        assert participante.status == "ATIVO"
        assert participante.ordem_sorteio is None
    finally:
        db.close()


def test_valor_premio_e_calculado_e_persistido_pelo_backend(usuario):
    response = client.post(
        "/groups",
        json=dados_grupo(valor_cota="125.50"),
        headers=cabecalho_autorizacao(usuario),
    )

    db = SessionLocal()
    try:
        grupo = db.get(Grupo, response.json()["id"])
        assert response.status_code == 201
        assert response.json()["valor_premio"] == "1255.00"
        assert grupo is not None
        assert grupo.valor_premio == Decimal("1255.00")
    finally:
        db.close()


def test_campos_controlados_pelo_servidor_nao_podem_ser_manipulados(usuario):
    response = client.post(
        "/groups",
        json=dados_grupo(
            gestor_id=999999,
            status="ATIVO",
            valor_premio="1.00",
        ),
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 422


def test_cliente_nao_pode_informar_valor_premio(usuario):
    response = client.post(
        "/groups",
        json=dados_grupo(valor_premio="1.00"),
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 422


def test_participantes_e_ciclos_diferentes_retornam_422(usuario):
    response = client.post(
        "/groups",
        json=dados_grupo(quantidade_ciclos=9),
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 422


def test_criacao_de_grupo_sem_token_retorna_401():
    response = client.post("/groups", json=dados_grupo())

    assert response.status_code == 401


def test_criacao_de_grupo_com_token_invalido_retorna_401():
    response = client.post(
        "/groups",
        json=dados_grupo(),
        headers={"Authorization": "Bearer token-invalido"},
    )

    assert response.status_code == 401


@pytest.mark.parametrize(
    "sobrescritas",
    [
        {"nome": " "},
        {"valor_cota": "0"},
        {"valor_cota": "-1"},
        {"valor_cota": "10.001"},
        {"quantidade_participantes": 1},
        {"quantidade_ciclos": 1},
        {"data_inicio": (data_atual_negocio() - timedelta(days=1)).isoformat()},
        {"data_inicio": "data-invalida"},
    ],
)
def test_dados_invalidos_retornam_422(usuario, sobrescritas):
    response = client.post(
        "/groups",
        json=dados_grupo(**sobrescritas),
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 422


def test_data_anterior_retorna_mensagem_especifica(usuario):
    response = client.post(
        "/groups",
        json=dados_grupo(
            data_inicio=(data_atual_negocio() - timedelta(days=1)).isoformat(),
        ),
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 422
    assert any(
        erro["loc"][-1] == "data_inicio"
        and "A data de início do grupo não pode ser menor que a data de hoje."
        in erro["msg"]
        for erro in response.json()["detail"]
    )


@pytest.mark.parametrize("dias", [0, 10])
def test_data_de_hoje_ou_futura_e_permitida(usuario, dias):
    response = client.post(
        "/groups",
        json=dados_grupo(
            nome=f"Grupo data {dias}",
            data_inicio=(data_atual_negocio() + timedelta(days=dias)).isoformat(),
        ),
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 201


@pytest.mark.parametrize(
    "campo",
    [
        "nome",
        "valor_cota",
        "quantidade_participantes",
        "quantidade_ciclos",
        "data_inicio",
    ],
)
def test_campos_obrigatorios_retornam_422(usuario, campo):
    dados = dados_grupo()
    dados.pop(campo)

    response = client.post(
        "/groups",
        json=dados,
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 422


def test_servico_faz_rollback_quando_persistencia_falha(usuario):
    db = MagicMock()
    db.flush.side_effect = RuntimeError("falha de persistência")
    dados = GrupoCriacao(
        nome="Caixinha dos Amigos",
        valor_cota=Decimal("200.00"),
        quantidade_participantes=10,
        quantidade_ciclos=10,
        data_inicio=data_atual_negocio(),
    )

    with pytest.raises(RuntimeError, match="falha de persistência"):
        criar_grupo(dados, usuario, db)

    db.rollback.assert_called_once_with()
    db.commit.assert_not_called()


def test_gestor_edita_campos_e_backend_recalcula_derivados(usuario):
    grupo = criar_grupo_via_api(usuario)
    nova_data = data_atual_negocio() + timedelta(days=5)

    response = client.patch(
        f"/groups/{grupo['id']}",
        json={
            "nome": "  Caixinha Atualizada  ",
            "valor_cota": "125.50",
            "quantidade_participantes": 8,
            "data_inicio": nova_data.isoformat(),
        },
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 200
    assert response.json()["nome"] == "Caixinha Atualizada"
    assert response.json()["valor_cota"] == "125.50"
    assert response.json()["valor_premio"] == "1004.00"
    assert response.json()["quantidade_participantes"] == 8
    assert response.json()["quantidade_ciclos"] == 8
    assert response.json()["data_inicio"] == nova_data.isoformat()
    assert response.json()["status"] == "RASCUNHO"


def test_edicao_aceita_limite_de_12_e_recalcula_ciclos(usuario):
    grupo = criar_grupo_via_api(usuario)

    response = client.patch(
        f"/groups/{grupo['id']}",
        json={"quantidade_participantes": 12},
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 200
    assert response.json()["quantidade_participantes"] == 12
    assert response.json()["quantidade_ciclos"] == 12


@pytest.mark.parametrize(
    ("valor_cota", "status_esperado"),
    [("1000.00", 200), ("1000.01", 422)],
)
def test_limite_nominal_da_cota_na_edicao(usuario, valor_cota, status_esperado):
    grupo = criar_grupo_via_api(usuario)

    response = client.patch(
        f"/groups/{grupo['id']}",
        json={"valor_cota": valor_cota},
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == status_esperado


@pytest.mark.parametrize("quantidade", [13, 1000])
def test_edicao_rejeita_quantidade_acima_de_12_e_preserva_grupo(
    usuario,
    quantidade,
):
    grupo = criar_grupo_via_api(usuario)

    response = client.patch(
        f"/groups/{grupo['id']}",
        json={"quantidade_participantes": quantidade},
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 422
    assert any(
        erro["loc"][-1] == "quantidade_participantes"
        for erro in response.json()["detail"]
    )
    db = SessionLocal()
    try:
        grupo_persistido = db.get(Grupo, grupo["id"])
        assert grupo_persistido.quantidade_participantes == 10
        assert grupo_persistido.quantidade_ciclos == 10
    finally:
        db.close()


def test_edicao_parcial_preserva_campos_nao_informados(usuario):
    grupo = criar_grupo_via_api(usuario)

    response = client.patch(
        f"/groups/{grupo['id']}",
        json={"nome": "Novo nome"},
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 200
    assert response.json()["nome"] == "Novo nome"
    assert response.json()["valor_cota"] == grupo["valor_cota"]
    assert response.json()["valor_premio"] == grupo["valor_premio"]
    assert response.json()["quantidade_participantes"] == 10
    assert response.json()["quantidade_ciclos"] == 10
    assert response.json()["data_inicio"] == grupo["data_inicio"]


@pytest.mark.parametrize("estado", ["RASCUNHO", "FORMANDO", "SORTEIO", "ATIVO"])
def test_mesmo_gestor_nao_pode_repetir_nome_de_grupo_ativo(usuario, estado):
    grupo = criar_grupo_via_api(usuario, nome="Amigos")
    db = SessionLocal()
    try:
        db.get(Grupo, grupo["id"]).status = estado
        db.commit()
    finally:
        db.close()

    response = client.post(
        "/groups",
        json=dados_grupo(nome="Amigos"),
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 409
    assert response.json() == {
        "detail": (
            'Você já possui um grupo ativo chamado "Amigos". '
            "Escolha outro nome para o novo grupo."
        )
    }


@pytest.mark.parametrize("nome", ["amigos", "  AMIGOS  ", "Grupo   dos   Amigos"])
def test_comparacao_de_nome_ignora_caixa_e_espacos(usuario, nome):
    existente = "Grupo dos Amigos" if "Grupo" in nome else "Amigos"
    criar_grupo_via_api(usuario, nome=existente)

    response = client.post(
        "/groups",
        json=dados_grupo(nome=nome),
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 409


@pytest.mark.parametrize("estado", ["ENCERRADO", "CANCELADO"])
def test_nome_pode_ser_reutilizado_apos_estado_terminal(usuario, estado):
    grupo = criar_grupo_via_api(usuario, nome="Amigos")
    db = SessionLocal()
    try:
        db.get(Grupo, grupo["id"]).status = estado
        db.commit()
    finally:
        db.close()

    response = client.post(
        "/groups",
        json=dados_grupo(nome="amigos"),
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 201


def test_gestores_diferentes_podem_usar_o_mesmo_nome(usuario, outro_usuario):
    criar_grupo_via_api(usuario, nome="Amigos")

    response = client.post(
        "/groups",
        json=dados_grupo(nome="Amigos"),
        headers=cabecalho_autorizacao(outro_usuario),
    )

    assert response.status_code == 201


def test_edicao_rejeita_nome_conflitante_e_ignora_o_proprio_grupo(usuario):
    criar_grupo_via_api(usuario, nome="Amigos")
    outro_grupo = criar_grupo_via_api(usuario, nome="Família")

    conflito = client.patch(
        f"/groups/{outro_grupo['id']}",
        json={"nome": " amigos "},
        headers=cabecalho_autorizacao(usuario),
    )
    proprio_nome = client.patch(
        f"/groups/{outro_grupo['id']}",
        json={"nome": "  FAMÍLIA  "},
        headers=cabecalho_autorizacao(usuario),
    )

    assert conflito.status_code == 409
    assert proprio_nome.status_code == 200


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"nome": None},
        {"nome": " "},
        {"valor_cota": "0"},
        {"valor_cota": "10.001"},
        {"quantidade_participantes": 1},
        {"data_inicio": (data_atual_negocio() - timedelta(days=1)).isoformat()},
        {"data_inicio": "data-invalida"},
        {"valor_premio": "1.00"},
        {"quantidade_ciclos": 4},
        {"gestor_id": 999},
        {"status": "ATIVO"},
        {"campo_desconhecido": "valor"},
    ],
)
def test_edicao_rejeita_payload_invalido_ou_campo_controlado(usuario, payload):
    grupo = criar_grupo_via_api(usuario)

    response = client.patch(
        f"/groups/{grupo['id']}",
        json=payload,
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 422


def test_quantidade_nao_pode_ser_menor_que_participantes_associados(usuario):
    grupo = criar_grupo_via_api(
        usuario,
        quantidade_participantes=4,
        quantidade_ciclos=4,
    )
    db = SessionLocal()
    associados = [
        Usuario(
            nome=f"Participante associado {indice}",
            email=f"associado-{uuid4()}@example.com",
            senha_hash=gerar_hash_senha("senha-segura"),
        )
        for indice in range(2)
    ]
    db.add_all(associados)
    db.flush()
    db.add_all(
        [
        Participante(
            grupo_id=grupo["id"],
            usuario_id=associado.id,
            status="ATIVO",
        )
            for associado in associados
        ]
    )
    db.commit()

    try:
        response = client.patch(
            f"/groups/{grupo['id']}",
            json={"quantidade_participantes": 2},
            headers=cabecalho_autorizacao(usuario),
        )
        assert response.status_code == 409

        assert response.json()["detail"] == (
            "As condições do Grupo não podem ser alteradas após "
            "o primeiro participante aceitar o convite."
        )
    finally:
        db.execute(
            delete(Participante).where(
                Participante.usuario_id.in_(
                    [associado.id for associado in associados]
                )
            )
        )
        for associado in associados:
            db.delete(associado)
        db.commit()
        db.close()


def test_usuario_que_nao_e_gestor_nao_pode_editar_ou_cancelar(usuario):
    grupo = criar_grupo_via_api(usuario)
    db = SessionLocal()
    outro = Usuario(
        nome="Outro usuário",
        email=f"outro-{uuid4()}@example.com",
        senha_hash=gerar_hash_senha("senha-segura"),
    )
    db.add(outro)
    db.commit()
    db.refresh(outro)

    try:
        editar = client.patch(
            f"/groups/{grupo['id']}",
            json={"nome": "Tentativa indevida"},
            headers=cabecalho_autorizacao(outro),
        )
        cancelar = client.post(
            f"/groups/{grupo['id']}/cancel",
            headers=cabecalho_autorizacao(outro),
        )
        assert editar.status_code == 403
        assert cancelar.status_code == 403
    finally:
        db.delete(outro)
        db.commit()
        db.close()


def test_grupo_inexistente_retorna_404_na_edicao_e_cancelamento(usuario):
    headers = cabecalho_autorizacao(usuario)

    editar = client.patch(
        "/groups/999999999",
        json={"nome": "Grupo inexistente"},
        headers=headers,
    )
    cancelar = client.post("/groups/999999999/cancel", headers=headers)

    assert editar.status_code == 404
    assert cancelar.status_code == 404


def test_edicao_e_cancelamento_exigem_autenticacao(usuario):
    grupo = criar_grupo_via_api(usuario)

    editar = client.patch(
        f"/groups/{grupo['id']}",
        json={"nome": "Sem autenticação"},
    )
    cancelar = client.post(f"/groups/{grupo['id']}/cancel")

    assert editar.status_code == 401
    assert cancelar.status_code == 401


def test_cancelamento_e_logico_e_retorna_grupo_atualizado(usuario):
    grupo = criar_grupo_via_api(usuario)

    response = client.post(
        f"/groups/{grupo['id']}/cancel",
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 200
    assert response.json()["status"] == "CANCELADO"
    db = SessionLocal()
    try:
        persistido = db.get(Grupo, grupo["id"])
        participante = db.scalar(
            select(Participante).where(Participante.grupo_id == grupo["id"])
        )
        assert persistido is not None
        assert persistido.status == "CANCELADO"
        assert participante is not None
    finally:
        db.close()


def test_primeiro_aceite_bloqueia_edicao_mas_nao_cancelamento(
    usuario,
    outro_usuario,
):
    grupo = criar_grupo_via_api(usuario)
    associar_usuario_ao_grupo(outro_usuario, grupo["id"])

    editar = client.patch(
        f"/groups/{grupo['id']}",
        json={"nome": "Novo acordo"},
        headers=cabecalho_autorizacao(usuario),
    )
    cancelar = client.post(
        f"/groups/{grupo['id']}/cancel",
        headers=cabecalho_autorizacao(usuario),
    )

    assert editar.status_code == 409
    assert editar.json()["detail"] == (
        "As condições do Grupo não podem ser alteradas após "
        "o primeiro participante aceitar o convite."
    )
    assert cancelar.status_code == 200
    assert cancelar.json()["status"] == "CANCELADO"


def test_grupo_cancelado_nao_pode_ser_editado_nem_cancelado_novamente(usuario):
    grupo = criar_grupo_via_api(usuario)
    headers = cabecalho_autorizacao(usuario)
    primeira_resposta = client.post(
        f"/groups/{grupo['id']}/cancel",
        headers=headers,
    )
    assert primeira_resposta.status_code == 200

    editar = client.patch(
        f"/groups/{grupo['id']}",
        json={"nome": "Não permitido"},
        headers=headers,
    )
    cancelar = client.post(f"/groups/{grupo['id']}/cancel", headers=headers)

    assert editar.status_code == 409
    assert cancelar.status_code == 409


def test_atualizacao_faz_rollback_quando_persistencia_falha(usuario, monkeypatch):
    grupo = Grupo(
        id=123,
        nome="Grupo",
        gestor_id=usuario.id,
        valor_cota=Decimal("100.00"),
        valor_premio=Decimal("200.00"),
        quantidade_participantes=2,
        quantidade_ciclos=2,
        data_inicio=data_atual_negocio(),
        status="RASCUNHO",
    )
    db = MagicMock()
    db.scalar.side_effect = [None, usuario.id, 1]
    db.commit.side_effect = RuntimeError("falha de persistência")
    monkeypatch.setattr(
        "app.groups.service._buscar_grupo_gerenciavel",
        lambda *_: grupo,
    )

    with pytest.raises(RuntimeError, match="falha de persistência"):
        atualizar_grupo(
            grupo.id,
            GrupoAtualizacao(nome="Nome atualizado"),
            usuario,
            db,
        )

    db.rollback.assert_called_once_with()


def test_cancelamento_faz_rollback_quando_persistencia_falha(usuario, monkeypatch):
    grupo = Grupo(
        id=123,
        nome="Grupo",
        gestor_id=usuario.id,
        valor_cota=Decimal("100.00"),
        valor_premio=Decimal("200.00"),
        quantidade_participantes=2,
        quantidade_ciclos=2,
        data_inicio=data_atual_negocio(),
        status="RASCUNHO",
    )
    db = MagicMock()
    db.commit.side_effect = RuntimeError("falha de persistência")
    monkeypatch.setattr(
        "app.groups.service._buscar_grupo_gerenciavel",
        lambda *_: grupo,
    )

    with pytest.raises(RuntimeError, match="falha de persistência"):
        cancelar_grupo(grupo.id, usuario, db)

    db.rollback.assert_called_once_with()


def test_listagem_retorna_grupo_do_gestor_com_papel_gestor(usuario):
    grupo = criar_grupo_via_api(usuario)

    response = client.get(
        "/groups",
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 200
    assert response.json() == [
        {
            **grupo,
            "papel": "GESTOR",
            "gestor_nome": usuario.nome,
            "vagas_disponiveis": 9,
            "ciclo_atual": None,
            "data_prevista_recebimento": None,
            "situacao_recebimento": None,
            "valor_obrigacao_atual": None,
            "prazo_obrigacao_atual": None,
                "dias_ate_prazo_obrigacao_atual": None,
                "alerta_prazo_obrigacao_atual": None,
            "situacao_obrigacao_atual": None,
            "status_registro_obrigacao_atual": None,
        }
    ]


def test_listagem_retorna_grupo_associado_com_papel_participante(
    usuario,
    outro_usuario,
):
    grupo = criar_grupo_via_api(usuario)
    associar_usuario_ao_grupo(outro_usuario, grupo["id"])

    response = client.get(
        "/groups",
        headers=cabecalho_autorizacao(outro_usuario),
    )

    assert response.status_code == 200
    assert response.json() == [
        {
            **grupo,
            "papel": "PARTICIPANTE",
            "gestor_nome": usuario.nome,
            "vagas_disponiveis": 8,
            "ciclo_atual": None,
            "data_prevista_recebimento": None,
            "situacao_recebimento": None,
            "valor_obrigacao_atual": None,
            "prazo_obrigacao_atual": None,
                "dias_ate_prazo_obrigacao_atual": None,
                "alerta_prazo_obrigacao_atual": None,
            "situacao_obrigacao_atual": None,
            "status_registro_obrigacao_atual": None,
        }
    ]
    assert "gestor_email" not in response.json()[0]
    assert "gestor_telefone" not in response.json()[0]


@pytest.mark.parametrize("estado", ["RASCUNHO", "SORTEIO", "CANCELADO"])
def test_listagem_informa_grupo_completo_para_gestor_e_participante(
    usuario,
    outro_usuario,
    estado,
):
    grupo = criar_grupo_via_api(
        usuario, quantidade_participantes=2, quantidade_ciclos=2,
    )
    associar_usuario_ao_grupo(outro_usuario, grupo["id"])
    db = SessionLocal()
    try:
        db.get(Grupo, grupo["id"]).status = estado
        db.commit()
    finally:
        db.close()

    for pessoa, papel in [(usuario, "GESTOR"), (outro_usuario, "PARTICIPANTE")]:
        resposta = client.get("/groups", headers=cabecalho_autorizacao(pessoa))
        assert resposta.status_code == 200
        assert resposta.json()[0]["status"] == estado
        assert resposta.json()[0]["papel"] == papel
        assert resposta.json()[0]["vagas_disponiveis"] == 0


def test_listagem_conta_associacao_inativa_como_vaga_ocupada(
    usuario,
    outro_usuario,
):
    grupo = criar_grupo_via_api(
        usuario, quantidade_participantes=2, quantidade_ciclos=2,
    )
    associar_usuario_ao_grupo(outro_usuario, grupo["id"], "INATIVO")

    resposta = client.get("/groups", headers=cabecalho_autorizacao(usuario))

    assert resposta.status_code == 200
    assert resposta.json()[0]["vagas_disponiveis"] == 0


def test_listagem_nao_retorna_grupo_sem_participacao_ativa(
    usuario,
    outro_usuario,
):
    grupo = criar_grupo_via_api(usuario)
    associar_usuario_ao_grupo(
        outro_usuario,
        grupo["id"],
        status_participante="INATIVO",
    )

    response = client.get(
        "/groups",
        headers=cabecalho_autorizacao(outro_usuario),
    )

    assert response.status_code == 200
    assert response.json() == []


def test_listagem_nao_duplica_grupo_com_associacoes_ativas_repetidas(
    usuario,
    outro_usuario,
):
    grupo = criar_grupo_via_api(usuario)
    associar_usuario_ao_grupo(outro_usuario, grupo["id"])
    associar_usuario_ao_grupo(outro_usuario, grupo["id"])

    response = client.get(
        "/groups",
        headers=cabecalho_autorizacao(outro_usuario),
    )

    assert response.status_code == 200
    assert len(response.json()) == 1
    assert response.json()[0]["id"] == grupo["id"]


def test_listagem_inclui_grupo_cancelado(usuario):
    grupo = criar_grupo_via_api(usuario)
    cancelar = client.post(
        f"/groups/{grupo['id']}/cancel",
        headers=cabecalho_autorizacao(usuario),
    )
    assert cancelar.status_code == 200

    response = client.get(
        "/groups",
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 200
    assert response.json()[0]["id"] == grupo["id"]
    assert response.json()[0]["status"] == "CANCELADO"


def test_listagem_ordena_por_criacao_e_id_decrescentes(usuario):
    primeiro = criar_grupo_via_api(usuario, nome="Primeiro grupo")
    segundo = criar_grupo_via_api(usuario, nome="Segundo grupo")
    db = SessionLocal()
    try:
        grupo_primeiro = db.get(Grupo, primeiro["id"])
        grupo_segundo = db.get(Grupo, segundo["id"])
        grupo_segundo.created_at = grupo_primeiro.created_at
        db.commit()
    finally:
        db.close()

    response = client.get(
        "/groups",
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 200
    assert [grupo["id"] for grupo in response.json()] == [
        segundo["id"],
        primeiro["id"],
    ]


@pytest.mark.parametrize(
    ("categoria", "estados_esperados"),
    [
        ("acompanhamento", {"RASCUNHO", "SORTEIO", "ATIVO"}),
        ("historico", {"ENCERRADO", "CANCELADO"}),
    ],
)
def test_listagem_filtra_grupos_por_categoria(
    usuario,
    categoria,
    estados_esperados,
):
    grupos = [
        criar_grupo_via_api(usuario, nome=f"Grupo {estado}")
        for estado in ("RASCUNHO", "SORTEIO", "ATIVO", "ENCERRADO", "CANCELADO")
    ]
    db = SessionLocal()
    try:
        for grupo, estado in zip(
            grupos,
            ("RASCUNHO", "SORTEIO", "ATIVO", "ENCERRADO", "CANCELADO"),
        ):
            db.get(Grupo, grupo["id"]).status = estado
        db.commit()
    finally:
        db.close()

    response = client.get(
        f"/groups?categoria={categoria}",
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 200
    assert {grupo["status"] for grupo in response.json()} == estados_esperados
    assert all(
        set(grupo) == {
            "id", "nome", "gestor_id", "valor_cota", "valor_premio",
            "quantidade_participantes", "quantidade_ciclos", "data_inicio",
            "status", "created_at", "papel", "gestor_nome",
            "vagas_disponiveis",
            "compensacao_modelo", "compensacao_taxa_anual",
            "compensacao_total", "valor_previsto_pagador_ultimo_ciclo",
            "total_previsto_ultimo_contemplado",
            "total_efetivamente_transferido_ultimo_ciclo",
            "valor_cota_ultimo_ciclo",
            "compensacao_somente_ultimo_ciclo",
            "ciclo_atual", "data_prevista_recebimento",
            "situacao_recebimento",
            "valor_obrigacao_atual", "prazo_obrigacao_atual",
                "dias_ate_prazo_obrigacao_atual",
                "alerta_prazo_obrigacao_atual",
            "situacao_obrigacao_atual",
            "status_registro_obrigacao_atual",
        }
        for grupo in response.json()
    )


def test_listagem_sem_categoria_preserva_todos_os_status(usuario):
    grupos = [
        criar_grupo_via_api(usuario, nome=f"Grupo sem filtro {indice}")
        for indice in range(5)
    ]
    estados = ("RASCUNHO", "SORTEIO", "ATIVO", "ENCERRADO", "CANCELADO")
    db = SessionLocal()
    try:
        for grupo, estado in zip(grupos, estados):
            db.get(Grupo, grupo["id"]).status = estado
        db.commit()
    finally:
        db.close()

    response = client.get("/groups", headers=cabecalho_autorizacao(usuario))

    assert response.status_code == 200
    assert {grupo["status"] for grupo in response.json()} == set(estados)


def test_listagem_rejeita_categoria_invalida(usuario):
    response = client.get(
        "/groups?categoria=invalida",
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 422


def test_listagem_retorna_lista_vazia_sem_grupos_na_categoria(usuario):
    criar_grupo_via_api(usuario)

    response = client.get(
        "/groups?categoria=historico",
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 200
    assert response.json() == []


def test_listagem_filtrada_preserva_ordenacao(usuario):
    primeiro = criar_grupo_via_api(usuario, nome="Historico primeiro")
    segundo = criar_grupo_via_api(usuario, nome="Historico segundo")
    db = SessionLocal()
    try:
        grupo_primeiro = db.get(Grupo, primeiro["id"])
        grupo_segundo = db.get(Grupo, segundo["id"])
        grupo_primeiro.status = "ENCERRADO"
        grupo_segundo.status = "CANCELADO"
        grupo_segundo.created_at = grupo_primeiro.created_at
        db.commit()
    finally:
        db.close()

    response = client.get(
        "/groups?categoria=historico",
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 200
    assert [grupo["id"] for grupo in response.json()] == [
        segundo["id"],
        primeiro["id"],
    ]


def test_filtros_preservam_isolamento_e_identidade_exclusiva_do_jwt(
    usuario,
    outro_usuario,
):
    grupo_usuario = criar_grupo_via_api(usuario, nome="Grupo autorizado")
    grupo_terceiro = criar_grupo_via_api(
        outro_usuario,
        nome="Grupo de terceiro",
    )

    response = client.get(
        f"/groups?categoria=acompanhamento&usuario_id={outro_usuario.id}",
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 200
    assert [grupo["id"] for grupo in response.json()] == [grupo_usuario["id"]]
    assert grupo_terceiro["id"] not in {
        grupo["id"] for grupo in response.json()
    }


@pytest.mark.parametrize("estado", ["ENCERRADO", "CANCELADO"])
def test_historico_e_detalhe_negam_usuario_externo(
    usuario,
    outro_usuario,
    estado,
):
    grupo = criar_grupo_via_api(usuario, nome=f"Historico privado {estado}")
    db = SessionLocal()
    try:
        db.get(Grupo, grupo["id"]).status = estado
        db.commit()
    finally:
        db.close()

    historico = client.get(
        "/groups?categoria=historico",
        headers=cabecalho_autorizacao(outro_usuario),
    )
    detalhe = client.get(
        f"/groups/{grupo['id']}",
        headers=cabecalho_autorizacao(outro_usuario),
    )

    assert historico.status_code == 200
    assert historico.json() == []
    assert detalhe.status_code == 404


def test_historico_exige_participacao_ativa_para_lista_e_detalhe(
    usuario,
    outro_usuario,
):
    grupo = criar_grupo_via_api(usuario, nome="Historico inativo")
    associar_usuario_ao_grupo(
        outro_usuario,
        grupo["id"],
        status_participante="INATIVO",
    )
    db = SessionLocal()
    try:
        db.get(Grupo, grupo["id"]).status = "ENCERRADO"
        db.commit()
    finally:
        db.close()

    historico = client.get(
        "/groups?categoria=historico",
        headers=cabecalho_autorizacao(outro_usuario),
    )
    detalhe = client.get(
        f"/groups/{grupo['id']}",
        headers=cabecalho_autorizacao(outro_usuario),
    )

    assert historico.status_code == 200
    assert historico.json() == []
    assert detalhe.status_code == 404


@pytest.mark.parametrize("estado", ["ENCERRADO", "CANCELADO"])
def test_participante_ativo_acessa_grupo_historico_na_lista_e_no_detalhe(
    usuario,
    outro_usuario,
    estado,
):
    grupo = criar_grupo_via_api(
        usuario,
        nome=f"Historico compartilhado {estado}",
        quantidade_participantes=2,
        quantidade_ciclos=2,
    )
    associar_usuario_ao_grupo(outro_usuario, grupo["id"])
    db = SessionLocal()
    try:
        db.get(Grupo, grupo["id"]).status = estado
        if estado == "ENCERRADO":
            participantes = db.scalars(
                select(Participante)
                .where(Participante.grupo_id == grupo["id"])
                .order_by(Participante.id)
            ).all()
            for ordem, participante in enumerate(participantes, start=1):
                participante.ordem_sorteio = ordem
        db.commit()
    finally:
        db.close()

    historico = client.get(
        "/groups?categoria=historico",
        headers=cabecalho_autorizacao(outro_usuario),
    )
    detalhe = client.get(
        f"/groups/{grupo['id']}",
        headers=cabecalho_autorizacao(outro_usuario),
    )

    assert historico.status_code == 200
    assert [(item["id"], item["status"], item["papel"]) for item in historico.json()] == [
        (grupo["id"], estado, "PARTICIPANTE")
    ]
    assert detalhe.status_code == 200
    assert detalhe.json()["id"] == grupo["id"]
    assert detalhe.json()["papel"] == "PARTICIPANTE"


def test_detalhe_retorna_papel_gestor_para_proprietario(usuario):
    grupo = criar_grupo_via_api(usuario)

    response = client.get(
        f"/groups/{grupo['id']}",
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 200
    assert response.json() == {
        **grupo,
        "papel": "GESTOR",
        "gestor_nome": usuario.nome,
        "formacao": {
            "quantidade_atual": 1,
            "limite": 10,
            "vagas_disponiveis": 9,
            "participantes": [
                {"nome": usuario.nome, "papel": "GESTOR"},
            ],
        },
    }


def test_detalhe_retorna_papel_participante_para_associado_ativo(
    usuario,
    outro_usuario,
):
    grupo = criar_grupo_via_api(usuario)
    associar_usuario_ao_grupo(outro_usuario, grupo["id"])

    response = client.get(
        f"/groups/{grupo['id']}",
        headers=cabecalho_autorizacao(outro_usuario),
    )

    assert response.status_code == 200
    assert response.json() == {
        **grupo,
        "papel": "PARTICIPANTE",
        "gestor_nome": usuario.nome,
        "formacao": {
            "quantidade_atual": 2,
            "limite": 10,
            "vagas_disponiveis": 8,
            "participantes": [
                {"nome": usuario.nome, "papel": "GESTOR"},
                {
                    "nome": outro_usuario.nome,
                    "papel": "PARTICIPANTE",
                },
            ],
        },
    }


def test_detalhe_contabiliza_associacao_inativa_na_formacao(
    usuario,
    outro_usuario,
):
    grupo = criar_grupo_via_api(usuario)
    associar_usuario_ao_grupo(
        outro_usuario,
        grupo["id"],
        status_participante="INATIVO",
    )

    response = client.get(
        f"/groups/{grupo['id']}",
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 200
    assert response.json()["formacao"] == {
        "quantidade_atual": 2,
        "limite": 10,
        "vagas_disponiveis": 8,
        "participantes": [
            {"nome": usuario.nome, "papel": "GESTOR"},
            {"nome": outro_usuario.nome, "papel": "PARTICIPANTE"},
        ],
    }


def test_detalhe_de_grupo_completo_retorna_zero_vagas(
    usuario,
    outro_usuario,
):
    grupo = criar_grupo_via_api(
        usuario,
        quantidade_participantes=2,
        quantidade_ciclos=2,
    )
    associar_usuario_ao_grupo(outro_usuario, grupo["id"])

    response = client.get(
        f"/groups/{grupo['id']}",
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 200
    assert response.json()["formacao"]["quantidade_atual"] == 2
    assert response.json()["formacao"]["limite"] == 2
    assert response.json()["formacao"]["vagas_disponiveis"] == 0


def test_detalhe_retorna_404_para_usuario_externo_ou_inativo(
    usuario,
    outro_usuario,
):
    grupo = criar_grupo_via_api(usuario)

    externo = client.get(
        f"/groups/{grupo['id']}",
        headers=cabecalho_autorizacao(outro_usuario),
    )
    associar_usuario_ao_grupo(
        outro_usuario,
        grupo["id"],
        status_participante="INATIVO",
    )
    inativo = client.get(
        f"/groups/{grupo['id']}",
        headers=cabecalho_autorizacao(outro_usuario),
    )

    assert externo.status_code == 404
    assert inativo.status_code == 404


def test_detalhe_retorna_404_para_grupo_inexistente(usuario):
    response = client.get(
        "/groups/999999999",
        headers=cabecalho_autorizacao(usuario),
    )

    assert response.status_code == 404


@pytest.mark.parametrize(
    "caminho",
    [
        "/groups",
        "/groups?categoria=acompanhamento",
        "/groups?categoria=historico",
        "/groups?categoria=invalida",
        "/groups/1",
    ],
)
def test_consultas_de_grupo_exigem_autenticacao(caminho):
    response = client.get(caminho)

    assert response.status_code == 401


@pytest.mark.parametrize(
    "caminho",
    [
        "/groups",
        "/groups?categoria=acompanhamento",
        "/groups?categoria=historico",
        "/groups?categoria=invalida",
        "/groups/1",
    ],
)
def test_consultas_de_grupo_rejeitam_token_invalido(caminho):
    response = client.get(
        caminho,
        headers={"Authorization": "Bearer token-invalido"},
    )

    assert response.status_code == 401


@pytest.mark.parametrize(
    "caminho",
    [
        "/groups",
        "/groups?categoria=acompanhamento",
        "/groups?categoria=historico",
        "/groups?categoria=invalida",
        "/groups/1",
    ],
)
def test_consultas_de_grupo_rejeitam_token_expirado(usuario, caminho):
    token_expirado = jwt.encode(
        {
            "sub": str(usuario.id),
            "exp": datetime.now(timezone.utc) - timedelta(minutes=1),
        },
        settings.jwt_secret,
        algorithm=ALGORITHM,
    )

    response = client.get(
        caminho,
        headers={"Authorization": f"Bearer {token_expirado}"},
    )

    assert response.status_code == 401


def _ativar_grupo_com_ordem(grupo_id: int, ordens: dict[int, int]) -> None:
    db = SessionLocal()
    try:
        db.get(Grupo, grupo_id).status = "ATIVO"
        participantes = db.scalars(
            select(Participante).where(Participante.grupo_id == grupo_id)
        ).all()
        for participante in participantes:
            participante.ordem_sorteio = ordens[participante.usuario_id]
        db.commit()
    finally:
        db.close()


def _remover_ciclos(grupo_id: int) -> None:
    db = SessionLocal()
    try:
        ids_ciclos = select(Ciclo.id).where(Ciclo.grupo_id == grupo_id)
        db.execute(delete(Pagamento).where(Pagamento.ciclo_id.in_(ids_ciclos)))
        db.execute(delete(Ciclo).where(Ciclo.grupo_id == grupo_id))
        db.commit()
    finally:
        db.close()


@pytest.mark.parametrize("estado", ["RASCUNHO", "SORTEIO", "ENCERRADO", "CANCELADO"])
def test_resumo_pessoal_fica_nulo_fora_de_grupo_ativo(usuario, estado):
    grupo = criar_grupo_via_api(usuario, nome=f"Resumo {estado}")
    db = SessionLocal()
    try:
        db.get(Grupo, grupo["id"]).status = estado
        db.commit()
    finally:
        db.close()
    categoria = "historico" if estado in ("ENCERRADO", "CANCELADO") else "acompanhamento"

    response = client.get(
        f"/groups?categoria={categoria}",
        headers=cabecalho_autorizacao(usuario),
    )

    item = next(item for item in response.json() if item["id"] == grupo["id"])
    assert response.status_code == 200
    assert item["ciclo_atual"] is None
    assert item["data_prevista_recebimento"] is None
    assert item["situacao_recebimento"] is None
    assert item["valor_obrigacao_atual"] is None
    assert item["prazo_obrigacao_atual"] is None
    assert item["dias_ate_prazo_obrigacao_atual"] is None
    assert item["alerta_prazo_obrigacao_atual"] is None
    assert item["situacao_obrigacao_atual"] is None
    assert item["status_registro_obrigacao_atual"] is None


@pytest.mark.parametrize("modelo", ["MODELO_B", "SEM_COMPENSACAO"])
def test_gestor_e_primeiro_ciclo_sem_registro_fisico_sao_atuais(
    usuario, modelo,
):
    grupo = criar_grupo_via_api(
        usuario, nome="Primeiro ciclo sem registro",
        quantidade_participantes=2, quantidade_ciclos=2,
    )
    db = SessionLocal()
    try:
        db.get(Grupo, grupo["id"]).compensacao_modelo = modelo
        db.commit()
    finally:
        db.close()
    _ativar_grupo_com_ordem(grupo["id"], {usuario.id: 1})

    response = client.get(
        "/groups?categoria=acompanhamento",
        headers=cabecalho_autorizacao(usuario),
    )

    item = next(item for item in response.json() if item["id"] == grupo["id"])
    assert item["ciclo_atual"] == 1
    assert item["data_prevista_recebimento"] == grupo["data_inicio"]
    assert item["situacao_recebimento"] == "ATUAL"


def test_participante_e_identificado_por_id_mesmo_com_nomes_iguais(
    usuario, outro_usuario,
):
    grupo = criar_grupo_via_api(
        usuario, nome="Participantes homonimos",
        quantidade_participantes=2, quantidade_ciclos=2,
    )
    associar_usuario_ao_grupo(outro_usuario, grupo["id"])
    db = SessionLocal()
    try:
        db.get(Usuario, outro_usuario.id).nome = usuario.nome
        db.commit()
    finally:
        db.close()
    _ativar_grupo_com_ordem(grupo["id"], {usuario.id: 1, outro_usuario.id: 2})

    response = client.get(
        "/groups?categoria=acompanhamento",
        headers=cabecalho_autorizacao(outro_usuario),
    )

    item = next(item for item in response.json() if item["id"] == grupo["id"])
    assert item["ciclo_atual"] == 1
    assert item["data_prevista_recebimento"] == (
        date.fromisoformat(grupo["data_inicio"]) + timedelta(days=30)
    ).isoformat()
    assert item["situacao_recebimento"] == "PROXIMO"


def test_avanco_oficial_atualiza_situacoes_pessoais(usuario, outro_usuario):
    grupo = criar_grupo_via_api(
        usuario, nome="Avanco do resumo pessoal",
        quantidade_participantes=2, quantidade_ciclos=2,
    )
    associar_usuario_ao_grupo(outro_usuario, grupo["id"])
    _ativar_grupo_com_ordem(grupo["id"], {usuario.id: 1, outro_usuario.id: 2})
    db = SessionLocal()
    try:
        contemplado = db.scalar(select(Participante).where(
            Participante.grupo_id == grupo["id"],
            Participante.usuario_id == usuario.id,
        ))
        db.add(Ciclo(
            grupo_id=grupo["id"], numero=1,
            contemplado_id=contemplado.id, status="CONCLUIDO",
        ))
        db.commit()
    finally:
        db.close()
    try:
        resposta_gestor = client.get(
            "/groups?categoria=acompanhamento",
            headers=cabecalho_autorizacao(usuario),
        )
        resposta_participante = client.get(
            "/groups?categoria=acompanhamento",
            headers=cabecalho_autorizacao(outro_usuario),
        )
        gestor = next(item for item in resposta_gestor.json() if item["id"] == grupo["id"])
        participante = next(item for item in resposta_participante.json() if item["id"] == grupo["id"])
        assert (gestor["ciclo_atual"], gestor["situacao_recebimento"]) == (2, "CONCLUIDO")
        assert (participante["ciclo_atual"], participante["situacao_recebimento"]) == (2, "ATUAL")
    finally:
        _remover_ciclos(grupo["id"])


def test_data_vencida_e_ciclo_aberto_nao_concluem_recebimento(usuario):
    grupo = criar_grupo_via_api(
        usuario, nome="Ciclo vencido ainda atual",
        quantidade_participantes=2, quantidade_ciclos=2,
    )
    db = SessionLocal()
    try:
        db.get(Grupo, grupo["id"]).data_inicio = datetime.combine(
            data_atual_negocio() - timedelta(days=60), datetime.min.time()
        )
        db.commit()
    finally:
        db.close()
    _ativar_grupo_com_ordem(grupo["id"], {usuario.id: 1})
    db = SessionLocal()
    try:
        contemplado = db.scalar(select(Participante).where(
            Participante.grupo_id == grupo["id"],
            Participante.usuario_id == usuario.id,
        ))
        db.add(Ciclo(
            grupo_id=grupo["id"], numero=1,
            contemplado_id=contemplado.id, status="ABERTO",
        ))
        db.commit()
    finally:
        db.close()
    try:
        response = client.get(
            "/groups?categoria=acompanhamento",
            headers=cabecalho_autorizacao(usuario),
        )
        item = next(item for item in response.json() if item["id"] == grupo["id"])
        assert item["data_prevista_recebimento"] < data_atual_negocio().isoformat()
        assert item["ciclo_atual"] == 1
        assert item["situacao_recebimento"] == "ATUAL"
    finally:
        _remover_ciclos(grupo["id"])


def test_listagem_nao_cria_ciclos_nem_altera_ordem(usuario):
    grupo = criar_grupo_via_api(
        usuario, nome="Consulta sem efeitos",
        quantidade_participantes=2, quantidade_ciclos=2,
    )
    _ativar_grupo_com_ordem(grupo["id"], {usuario.id: 1})

    assert client.get(
        "/groups?categoria=acompanhamento",
        headers=cabecalho_autorizacao(usuario),
    ).status_code == 200

    db = SessionLocal()
    try:
        assert db.scalar(select(func.count(Ciclo.id)).where(
            Ciclo.grupo_id == grupo["id"]
        )) == 0
        assert db.scalar(select(Participante.ordem_sorteio).where(
            Participante.grupo_id == grupo["id"],
            Participante.usuario_id == usuario.id,
        )) == 1
    finally:
        db.close()


def test_quantidade_de_selects_da_listagem_nao_cresce_com_grupos(usuario):
    primeiro = criar_grupo_via_api(
        usuario, nome="Desempenho resumo 1",
        quantidade_participantes=2, quantidade_ciclos=2,
    )
    _ativar_grupo_com_ordem(primeiro["id"], {usuario.id: 1})
    contagem = 0

    def contar_selects(_conn, _cursor, statement, _parameters, _context, _many):
        nonlocal contagem
        if statement.lstrip().upper().startswith("SELECT"):
            contagem += 1

    event.listen(engine, "before_cursor_execute", contar_selects)
    try:
        client.get(
            "/groups?categoria=acompanhamento",
            headers=cabecalho_autorizacao(usuario),
        )
        uma_listagem = contagem
        for indice in range(2, 5):
            grupo = criar_grupo_via_api(
                usuario, nome=f"Desempenho resumo {indice}",
                quantidade_participantes=2, quantidade_ciclos=2,
            )
            _ativar_grupo_com_ordem(grupo["id"], {usuario.id: 1})
        contagem = 0
        client.get(
            "/groups?categoria=acompanhamento",
            headers=cabecalho_autorizacao(usuario),
        )
        varios_grupos = contagem
    finally:
        event.remove(engine, "before_cursor_execute", contar_selects)

    assert varios_grupos == uma_listagem
    assert varios_grupos == 5


def _grupo_ativo_duas_pessoas(usuario, outro_usuario, nome: str, data_inicio: date):
    grupo = criar_grupo_via_api(
        usuario,
        nome=nome,
        quantidade_participantes=2,
        quantidade_ciclos=2,
        data_inicio=data_inicio.isoformat(),
    )
    associar_usuario_ao_grupo(outro_usuario, grupo["id"])
    _ativar_grupo_com_ordem(grupo["id"], {usuario.id: 1, outro_usuario.id: 2})
    return grupo


def _criar_pagamento_teste(
    grupo_id: int,
    gestor_id: int,
    pagador_usuario_id: int,
    status_pagamento: str,
) -> None:
    db = SessionLocal()
    try:
        gestor = db.scalar(select(Participante).where(
            Participante.grupo_id == grupo_id,
            Participante.usuario_id == gestor_id,
        ))
        pagador = db.scalar(select(Participante).where(
            Participante.grupo_id == grupo_id,
            Participante.usuario_id == pagador_usuario_id,
        ))
        ciclo = Ciclo(
            grupo_id=grupo_id,
            numero=1,
            contemplado_id=gestor.id,
            status="ABERTO",
        )
        db.add(ciclo)
        db.flush()
        db.add(Pagamento(
            ciclo_id=ciclo.id,
            pagador_id=pagador.id,
            recebedor_id=gestor.id,
            valor=Decimal("200.00"),
            status=status_pagamento,
            data_pagamento=datetime.utcnow(),
        ))
        db.commit()
    finally:
        db.close()


@pytest.mark.parametrize(
    ("status_persistido", "situacao_esperada"),
    [
        (None, "PENDENTE"),
        ("AGUARDANDO_CONFIRMACAO", "AGUARDANDO_CONFIRMACAO"),
        ("CONFIRMADO", "CONFIRMADO"),
        ("REJEITADO", "REJEITADO"),
    ],
)
def test_resumo_obrigacao_preserva_estados_financeiros(
    usuario,
    outro_usuario,
    status_persistido,
    situacao_esperada,
):
    inicio = data_atual_negocio() + timedelta(days=30)
    grupo = _grupo_ativo_duas_pessoas(
        usuario, outro_usuario, f"Obrigacao {situacao_esperada}", inicio
    )
    if status_persistido is not None:
        _criar_pagamento_teste(
            grupo["id"], usuario.id, outro_usuario.id, status_persistido
        )
    try:
        response = client.get(
            "/groups?categoria=acompanhamento",
            headers=cabecalho_autorizacao(outro_usuario),
        )
        item = next(item for item in response.json() if item["id"] == grupo["id"])
        assert item["valor_obrigacao_atual"] == "200.00"
        assert item["prazo_obrigacao_atual"] == inicio.isoformat()
        assert item["situacao_obrigacao_atual"] == situacao_esperada
        assert item["status_registro_obrigacao_atual"] == status_persistido
    finally:
        _remover_ciclos(grupo["id"])


@pytest.mark.parametrize(
    ("status_persistido", "situacao_esperada"),
    [
        (None, "ATRASADO"),
        ("AGUARDANDO_CONFIRMACAO", "AGUARDANDO_CONFIRMACAO"),
        ("CONFIRMADO", "CONFIRMADO"),
        ("REJEITADO", "ATRASADO"),
    ],
)
def test_resumo_obrigacao_preserva_precedencia_na_data_vencida(
    usuario,
    outro_usuario,
    status_persistido,
    situacao_esperada,
):
    grupo = _grupo_ativo_duas_pessoas(
        usuario, outro_usuario, f"Obrigacao vencida {situacao_esperada}",
        data_atual_negocio() + timedelta(days=30),
    )
    db = SessionLocal()
    try:
        db.get(Grupo, grupo["id"]).data_inicio = datetime.combine(
            data_atual_negocio() - timedelta(days=1), datetime.min.time()
        )
        db.commit()
    finally:
        db.close()
    if status_persistido is not None:
        _criar_pagamento_teste(
            grupo["id"], usuario.id, outro_usuario.id, status_persistido
        )
    try:
        response = client.get(
            "/groups?categoria=acompanhamento",
            headers=cabecalho_autorizacao(outro_usuario),
        )
        item = next(item for item in response.json() if item["id"] == grupo["id"])
        assert item["situacao_obrigacao_atual"] == situacao_esperada
        assert item["status_registro_obrigacao_atual"] == status_persistido
    finally:
        _remover_ciclos(grupo["id"])


def test_data_do_ciclo_futura_e_o_proprio_prazo_e_permanece_pendente(
    usuario, outro_usuario,
):
    inicio = data_atual_negocio() + timedelta(days=2)
    grupo = _grupo_ativo_duas_pessoas(
        usuario, outro_usuario, "Prazo vencido sem atraso", inicio
    )

    response = client.get(
        "/groups?categoria=acompanhamento",
        headers=cabecalho_autorizacao(outro_usuario),
    )

    item = next(item for item in response.json() if item["id"] == grupo["id"])
    assert item["prazo_obrigacao_atual"] == inicio.isoformat()
    assert item["situacao_obrigacao_atual"] == "PENDENTE"
    assert item["status_registro_obrigacao_atual"] is None


def test_contemplado_atual_nao_possui_obrigacao_propria(usuario, outro_usuario):
    grupo = _grupo_ativo_duas_pessoas(
        usuario, outro_usuario, "Contemplado sem obrigacao",
        data_atual_negocio() + timedelta(days=30),
    )

    response = client.get(
        "/groups?categoria=acompanhamento",
        headers=cabecalho_autorizacao(usuario),
    )

    item = next(item for item in response.json() if item["id"] == grupo["id"])
    assert item["situacao_recebimento"] == "ATUAL"
    assert item["valor_obrigacao_atual"] is None
    assert item["prazo_obrigacao_atual"] is None
    assert item["situacao_obrigacao_atual"] is None
    assert item["status_registro_obrigacao_atual"] is None


@pytest.mark.parametrize(
    ("participantes", "compensacao", "valores_esperados", "total"),
    [
        (6, Decimal("14.70"), [Decimal("202.94")] * 5, Decimal("1014.70")),
        (
            10,
            Decimal("44.38"),
            [Decimal("204.94")] + [Decimal("204.93")] * 8,
            Decimal("1844.38"),
        ),
    ],
)
def test_us053_valores_oficiais_do_ultimo_ciclo(
    participantes, compensacao, valores_esperados, total,
):
    calculada, valores = valores_ultimo_ciclo(
        Decimal("200.00"), participantes,
        list(range(101, 101 + participantes - 1)),
    )

    assert calculada == compensacao
    assert list(valores.values()) == valores_esperados
    assert sum(valores.values()) == total


@pytest.mark.parametrize("modelo", ["MODELO_B", "SEM_COMPENSACAO"])
def test_resumo_usa_valor_individual_oficial_no_ultimo_ciclo(
    usuario, outro_usuario, modelo,
):
    grupo = _grupo_ativo_duas_pessoas(
        usuario, outro_usuario, f"Ultimo ciclo {modelo}",
        data_atual_negocio() + timedelta(days=30),
    )
    db = SessionLocal()
    try:
        grupo_db = db.get(Grupo, grupo["id"])
        grupo_db.compensacao_modelo = modelo
        gestor = db.scalar(select(Participante).where(
            Participante.grupo_id == grupo["id"],
            Participante.usuario_id == usuario.id,
        ))
        db.add(Ciclo(
            grupo_id=grupo["id"], numero=1,
            contemplado_id=gestor.id, status="CONCLUIDO",
        ))
        db.commit()
        gestor_id = gestor.id
    finally:
        db.close()
    try:
        response = client.get(
            "/groups?categoria=acompanhamento",
            headers=cabecalho_autorizacao(usuario),
        )
        item = next(item for item in response.json() if item["id"] == grupo["id"])
        if modelo == "MODELO_B":
            _, valores = valores_ultimo_ciclo(
                Decimal("200.00"), 2, [gestor_id]
            )
            esperado = f"{valores[gestor_id]:.2f}"
        else:
            esperado = "200.00"
        assert item["ciclo_atual"] == 2
        assert item["situacao_recebimento"] == "CONCLUIDO"
        assert item["valor_obrigacao_atual"] == esperado
    finally:
        _remover_ciclos(grupo["id"])


def test_listagem_sem_grupos_ativos_mantem_duas_consultas(usuario):
    criar_grupo_via_api(usuario, nome="Somente grupo em formacao")
    contagem = 0

    def contar_selects(_conn, _cursor, statement, _parameters, _context, _many):
        nonlocal contagem
        if statement.lstrip().upper().startswith("SELECT"):
            contagem += 1

    event.listen(engine, "before_cursor_execute", contar_selects)
    try:
        response = client.get(
            "/groups?categoria=acompanhamento",
            headers=cabecalho_autorizacao(usuario),
        )
    finally:
        event.remove(engine, "before_cursor_execute", contar_selects)

    assert response.status_code == 200
    assert contagem == 2


def test_resumo_e_endpoint_de_pagamentos_sao_consistentes(
    usuario, outro_usuario,
):
    grupo = _grupo_ativo_duas_pessoas(
        usuario, outro_usuario, "Contratos financeiros consistentes",
        data_atual_negocio() + timedelta(days=30),
    )
    _criar_pagamento_teste(
        grupo["id"], usuario.id, outro_usuario.id,
        "AGUARDANDO_CONFIRMACAO",
    )
    try:
        listagem = client.get(
            "/groups?categoria=acompanhamento",
            headers=cabecalho_autorizacao(outro_usuario),
        ).json()
        obrigacoes = client.get(
            f"/groups/{grupo['id']}/cycles/1/payments",
            headers=cabecalho_autorizacao(outro_usuario),
        ).json()
        resumo = next(item for item in listagem if item["id"] == grupo["id"])
        obrigacao = next(
            item for item in obrigacoes
            if item["pagador_usuario_id"] == outro_usuario.id
        )

        assert resumo["valor_obrigacao_atual"] == obrigacao["valor"]
        assert resumo["prazo_obrigacao_atual"] == obrigacao["prazo_pagamento"]
        assert resumo["dias_ate_prazo_obrigacao_atual"] == obrigacao["dias_ate_prazo"]
        assert resumo["alerta_prazo_obrigacao_atual"] == obrigacao["alerta_prazo"]
        assert resumo["situacao_obrigacao_atual"] == obrigacao["situacao"]
        assert resumo["status_registro_obrigacao_atual"] == obrigacao["status_registro"]
    finally:
        _remover_ciclos(grupo["id"])


@pytest.mark.parametrize(
    ("dias_restantes", "alerta", "situacao"),
    [
        (6, False, "PENDENTE"),
        (5, True, "PENDENTE"),
        (4, True, "PENDENTE"),
        (3, True, "PENDENTE"),
        (2, True, "PENDENTE"),
        (1, True, "PENDENTE"),
        (0, True, "PENDENTE"),
        (-1, False, "ATRASADO"),
        (-2, False, "ATRASADO"),
    ],
)
def test_resumo_expoe_contagem_e_alerta_calculados_pelo_backend(
    usuario, outro_usuario, dias_restantes, alerta, situacao,
):
    grupo = _grupo_ativo_duas_pessoas(
        usuario,
        outro_usuario,
        f"Prazo do resumo {dias_restantes}",
        data_atual_negocio() + timedelta(days=30),
    )
    db = SessionLocal()
    try:
        db.get(Grupo, grupo["id"]).data_inicio = datetime.combine(
            data_atual_negocio() + timedelta(days=dias_restantes),
            datetime.min.time(),
        )
        db.commit()
    finally:
        db.close()

    try:
        listagem = client.get(
            "/groups?categoria=acompanhamento",
            headers=cabecalho_autorizacao(outro_usuario),
        ).json()
        resumo = next(item for item in listagem if item["id"] == grupo["id"])

        assert resumo["dias_ate_prazo_obrigacao_atual"] == dias_restantes
        assert resumo["alerta_prazo_obrigacao_atual"] is alerta
        assert resumo["situacao_obrigacao_atual"] == situacao
    finally:
        _remover_ciclos(grupo["id"])


@pytest.mark.parametrize(
    ("status_pagamento", "alerta", "situacao"),
    [
        ("AGUARDANDO_CONFIRMACAO", False, "AGUARDANDO_CONFIRMACAO"),
        ("CONFIRMADO", False, "CONFIRMADO"),
        ("REJEITADO", True, "REJEITADO"),
    ],
)
def test_alerta_do_resumo_respeita_estado_persistido_do_pagamento(
    usuario, outro_usuario, status_pagamento, alerta, situacao,
):
    grupo = _grupo_ativo_duas_pessoas(
        usuario,
        outro_usuario,
        f"Alerta por status {status_pagamento}",
        data_atual_negocio() + timedelta(days=5),
    )
    _criar_pagamento_teste(
        grupo["id"], usuario.id, outro_usuario.id, status_pagamento
    )

    try:
        listagem = client.get(
            "/groups?categoria=acompanhamento",
            headers=cabecalho_autorizacao(outro_usuario),
        ).json()
        resumo = next(item for item in listagem if item["id"] == grupo["id"])

        assert resumo["dias_ate_prazo_obrigacao_atual"] == 5
        assert resumo["alerta_prazo_obrigacao_atual"] is alerta
        assert resumo["situacao_obrigacao_atual"] == situacao
        assert resumo["status_registro_obrigacao_atual"] == status_pagamento
    finally:
        _remover_ciclos(grupo["id"])
