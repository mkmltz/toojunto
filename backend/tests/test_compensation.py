from decimal import Decimal

import pytest

from app.groups.compensation import (
    calcular_compensacao_total,
    ratear_compensacao,
    valores_ultimo_ciclo,
)


@pytest.mark.parametrize("participantes", [2, 8, 12])
@pytest.mark.parametrize("valor_cota", [Decimal("1.00"), Decimal("137.49"), Decimal("1000.00")])
def test_modelo_b_rateia_exatamente_a_compensacao(participantes, valor_cota):
    pagadores = list(range(1, participantes))

    compensacao, valores = valores_ultimo_ciclo(
        valor_cota, participantes, pagadores
    )

    assert compensacao == calcular_compensacao_total(valor_cota, participantes)
    assert sum(valores.values()) == valor_cota * len(pagadores) + compensacao
    assert set(valores) == set(pagadores)
    assert all(valor.as_tuple().exponent == -2 for valor in valores.values())


def test_rateio_de_centavos_e_deterministico():
    rateio = ratear_compensacao(Decimal("0.05"), [30, 10, 20])

    assert rateio == {
        10: Decimal("0.02"),
        20: Decimal("0.02"),
        30: Decimal("0.01"),
    }
    assert sum(rateio.values()) == Decimal("0.05")
