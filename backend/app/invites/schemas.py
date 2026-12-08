from datetime import date
from decimal import Decimal

from pydantic import BaseModel


class ConvitePublicoResposta(BaseModel):
    group_name: str
    manager_name: str
    quota_value: Decimal
    valor_premio: Decimal
    participant_limit: int
    quantidade_ciclos: int
    available_slots: int
    start_date: date
    compensacao_modelo: str
    compensacao_taxa_anual: Decimal | None
    compensacao_total: Decimal
    valor_cota_ultimo_ciclo: Decimal
    total_previsto_ultimo_contemplado: Decimal
    compensacao_somente_ultimo_ciclo: bool


class AceiteConviteResposta(BaseModel):
    group_id: int
    participant_id: int
    status: str


class RecusaConviteResposta(BaseModel):
    group_id: int
    status: str
