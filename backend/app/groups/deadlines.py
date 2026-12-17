from dataclasses import dataclass
from datetime import date, datetime
from zoneinfo import ZoneInfo


FUSO_BAHIA = ZoneInfo("America/Bahia")


@dataclass(frozen=True)
class PrazoPagamento:
    data_vencimento: date
    dias_restantes: int
    em_alerta: bool


def data_atual_bahia(agora: datetime | None = None) -> date:
    instante = agora or datetime.now(FUSO_BAHIA)
    if instante.tzinfo is None:
        instante = instante.replace(tzinfo=FUSO_BAHIA)
    return instante.astimezone(FUSO_BAHIA).date()


def calcular_prazo_pagamento(
    data_ciclo: date,
    agora: datetime | None = None,
) -> PrazoPagamento:
    dias_restantes = (data_ciclo - data_atual_bahia(agora)).days
    return PrazoPagamento(
        data_vencimento=data_ciclo,
        dias_restantes=dias_restantes,
        em_alerta=0 <= dias_restantes <= 5,
    )
