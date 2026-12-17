from datetime import date, datetime, timedelta, timezone

import pytest

from app.groups.deadlines import calcular_prazo_pagamento, data_atual_negocio


@pytest.mark.parametrize(
    ("dias_restantes", "em_alerta"),
    [
        (6, False),
        (5, True),
        (2, True),
        (1, True),
        (0, True),
        (-1, False),
    ],
)
def test_calculo_do_prazo_usa_data_do_ciclo_como_vencimento(
    dias_restantes,
    em_alerta,
):
    hoje = date(2026, 12, 16)
    agora = datetime(2026, 12, 16, 12, tzinfo=timezone.utc)
    data_ciclo = hoje + timedelta(days=dias_restantes)

    prazo = calcular_prazo_pagamento(data_ciclo, agora)

    assert prazo.data_vencimento == data_ciclo
    assert prazo.dias_restantes == dias_restantes
    assert prazo.em_alerta is em_alerta


def test_data_corrente_respeita_virada_do_dia_em_america_sao_paulo():
    antes_da_virada = datetime(2026, 12, 17, 2, 59, tzinfo=timezone.utc)
    depois_da_virada = datetime(2026, 12, 17, 3, 0, tzinfo=timezone.utc)

    assert data_atual_negocio(antes_da_virada) == date(2026, 12, 16)
    assert data_atual_negocio(depois_da_virada) == date(2026, 12, 17)
