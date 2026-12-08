from decimal import Decimal, ROUND_DOWN, ROUND_HALF_UP, localcontext


MODELO_SEM_COMPENSACAO = "SEM_COMPENSACAO"
MODELO_COMPENSACAO_B = "MODELO_B"
TAXA_ANUAL_COMPENSACAO = Decimal("0.060000")
CENTAVO = Decimal("0.01")


def calcular_compensacao_total(
    valor_cota: Decimal,
    quantidade_participantes: int,
    taxa_anual: Decimal = TAXA_ANUAL_COMPENSACAO,
) -> Decimal:
    """Calcula o Modelo B e arredonda somente o resultado final para centavos."""
    if quantidade_participantes < 2:
        raise ValueError("A compensacao exige ao menos dois participantes.")

    with localcontext() as contexto:
        contexto.prec = 50
        taxa_mensal = (
            (Decimal("1") + taxa_anual)
            ** (Decimal("1") / Decimal("12"))
        ) - Decimal("1")
        acumulado = valor_cota * sum(
            (
                (Decimal("1") + taxa_mensal) ** expoente
                for expoente in range(1, quantidade_participantes)
            ),
            Decimal("0"),
        )
        contribuicoes_nominais = valor_cota * (
            quantidade_participantes - 1
        )
        return (acumulado - contribuicoes_nominais).quantize(
            CENTAVO,
            rounding=ROUND_HALF_UP,
        )


def ratear_compensacao(
    compensacao_total: Decimal,
    identificadores_pagadores: list[int],
) -> dict[int, Decimal]:
    """Rateia centavos de forma deterministica pela ordem dos identificadores."""
    if not identificadores_pagadores:
        raise ValueError("A compensacao exige ao menos um pagador.")

    pagadores = sorted(identificadores_pagadores)
    parcela_base = (
        compensacao_total / len(pagadores)
    ).quantize(CENTAVO, rounding=ROUND_DOWN)
    centavos_restantes = int(
        ((compensacao_total - parcela_base * len(pagadores)) / CENTAVO)
        .to_integral_value()
    )
    return {
        pagador_id: parcela_base + (CENTAVO if indice < centavos_restantes else Decimal("0"))
        for indice, pagador_id in enumerate(pagadores)
    }


def valores_ultimo_ciclo(
    valor_cota: Decimal,
    quantidade_participantes: int,
    identificadores_pagadores: list[int],
    taxa_anual: Decimal = TAXA_ANUAL_COMPENSACAO,
) -> tuple[Decimal, dict[int, Decimal]]:
    compensacao = calcular_compensacao_total(
        valor_cota,
        quantidade_participantes,
        taxa_anual,
    )
    parcelas = ratear_compensacao(compensacao, identificadores_pagadores)
    return compensacao, {
        pagador_id: valor_cota + parcela
        for pagador_id, parcela in parcelas.items()
    }
