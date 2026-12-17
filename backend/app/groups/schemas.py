from datetime import date, datetime
from decimal import Decimal
from enum import Enum

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .deadlines import data_atual_negocio


class GrupoCriacao(BaseModel):
    model_config = ConfigDict(extra="forbid")

    nome: str = Field(min_length=2, max_length=120)
    valor_cota: Decimal = Field(gt=0, le=Decimal("1000.00"), decimal_places=2)
    quantidade_participantes: int = Field(ge=2, le=12)
    quantidade_ciclos: int = Field(ge=2)
    data_inicio: date

    @field_validator("nome")
    @classmethod
    def validar_nome(cls, nome: str) -> str:
        nome = nome.strip()
        if len(nome) < 2:
            raise ValueError("O nome deve ter pelo menos 2 caracteres.")
        return nome

    @field_validator("data_inicio")
    @classmethod
    def validar_data_inicio(cls, data_inicio: date) -> date:
        if data_inicio < data_atual_negocio():
            raise ValueError(
                "A data de início do grupo não pode ser menor que a data de hoje."
            )
        return data_inicio

    @model_validator(mode="after")
    def validar_quantidade_ciclos(self):
        if self.quantidade_ciclos != self.quantidade_participantes:
            raise ValueError(
                "A quantidade de ciclos deve ser igual à quantidade de participantes."
            )
        return self


class GrupoAtualizacao(BaseModel):
    model_config = ConfigDict(extra="forbid")

    nome: str | None = Field(default=None, min_length=2, max_length=120)
    valor_cota: Decimal | None = Field(
        default=None, gt=0, le=Decimal("1000.00"), decimal_places=2
    )
    quantidade_participantes: int | None = Field(default=None, ge=2, le=12)
    data_inicio: date | None = None

    @field_validator("nome")
    @classmethod
    def validar_nome(cls, nome: str | None) -> str:
        if nome is None:
            raise ValueError("O nome não pode ser nulo.")
        nome = nome.strip()
        if len(nome) < 2:
            raise ValueError("O nome deve ter pelo menos 2 caracteres.")
        return nome

    @field_validator("valor_cota", "quantidade_participantes")
    @classmethod
    def validar_campo_nao_nulo(cls, valor):
        if valor is None:
            raise ValueError("O campo não pode ser nulo.")
        return valor

    @field_validator("data_inicio")
    @classmethod
    def validar_data_inicio(cls, data_inicio: date | None) -> date:
        if data_inicio is None:
            raise ValueError("A data de início não pode ser nula.")
        if data_inicio < data_atual_negocio():
            raise ValueError(
                "A data de início do grupo não pode ser menor que a data de hoje."
            )
        return data_inicio

    @model_validator(mode="after")
    def validar_campos_informados(self):
        if not self.model_fields_set:
            raise ValueError("Informe ao menos um campo para atualização.")
        return self


class GrupoResposta(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    nome: str
    gestor_id: int
    valor_cota: Decimal
    valor_premio: Decimal
    quantidade_participantes: int
    quantidade_ciclos: int
    compensacao_modelo: str
    compensacao_taxa_anual: Decimal | None
    compensacao_total: Decimal
    valor_previsto_pagador_ultimo_ciclo: Decimal
    total_previsto_ultimo_contemplado: Decimal
    total_efetivamente_transferido_ultimo_ciclo: Decimal
    valor_cota_ultimo_ciclo: Decimal
    compensacao_somente_ultimo_ciclo: bool
    data_inicio: date
    status: str
    created_at: datetime


class SimulacaoCompensacaoEntrada(BaseModel):
    model_config = ConfigDict(extra="forbid")

    valor_cota: Decimal = Field(
        gt=0, le=Decimal("1000.00"), decimal_places=2
    )
    quantidade_participantes: int = Field(ge=2, le=12)


class SimulacaoCompensacaoResposta(BaseModel):
    valor_cota: Decimal
    quantidade_participantes: int
    quantidade_ciclos: int
    compensacao_modelo: str
    compensacao_taxa_anual: Decimal
    compensacao_total: Decimal
    valor_cota_ultimo_ciclo: Decimal
    valor_previsto_pagador_ultimo_ciclo: Decimal
    valor_premio: Decimal
    total_previsto_ultimo_contemplado: Decimal
    total_efetivamente_transferido_ultimo_ciclo: Decimal
    compensacao_somente_ultimo_ciclo: bool


class PapelGrupo(str, Enum):
    GESTOR = "GESTOR"
    PARTICIPANTE = "PARTICIPANTE"


class CategoriaGrupo(str, Enum):
    ACOMPANHAMENTO = "acompanhamento"
    HISTORICO = "historico"


class SituacaoCiclo(str, Enum):
    ATUAL = "ATUAL"
    PROXIMO = "PROXIMO"
    CONCLUIDO = "CONCLUIDO"


class SituacaoObrigacao(str, Enum):
    PENDENTE = "PENDENTE"
    AGUARDANDO_CONFIRMACAO = "AGUARDANDO_CONFIRMACAO"
    CONFIRMADO = "CONFIRMADO"
    REJEITADO = "REJEITADO"
    ATRASADO = "ATRASADO"


class GrupoComPapelResposta(GrupoResposta):
    papel: PapelGrupo
    gestor_nome: str


class GrupoListaResposta(GrupoComPapelResposta):
    vagas_disponiveis: int
    ciclo_atual: int | None = None
    data_prevista_recebimento: date | None = None
    situacao_recebimento: SituacaoCiclo | None = None
    valor_obrigacao_atual: Decimal | None = None
    prazo_obrigacao_atual: date | None = None
    dias_ate_prazo_obrigacao_atual: int | None = None
    alerta_prazo_obrigacao_atual: bool | None = None
    situacao_obrigacao_atual: SituacaoObrigacao | None = None
    status_registro_obrigacao_atual: str | None = None


class IntegranteGrupoResposta(BaseModel):
    nome: str
    papel: PapelGrupo


class FormacaoGrupoResposta(BaseModel):
    quantidade_atual: int
    limite: int
    vagas_disponiveis: int
    participantes: list[IntegranteGrupoResposta]


class PosicaoSorteioResposta(BaseModel):
    posicao: int
    nome: str
    papel: PapelGrupo
    data_prevista: date


class GrupoDetalheResposta(GrupoComPapelResposta):
    formacao: FormacaoGrupoResposta
    ordem_recebimento: list[PosicaoSorteioResposta] | None = None


class CicloResposta(BaseModel):
    numero_ciclo: int
    nome: str
    papel: PapelGrupo
    data_prevista: date
    situacao: SituacaoCiclo


class ProgressoGrupoResposta(BaseModel):
    ciclo_atual: int
    total_ciclos: int
    contemplado_ciclo_atual: str
    data_prevista_ciclo_atual: date
    ciclos: list[CicloResposta]
    grupo_concluido: bool = False


class DeclaracaoPagamento(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ObrigacaoPagamentoResposta(BaseModel):
    grupo_id: int
    numero_ciclo: int
    pagador_id: int
    pagador_usuario_id: int
    pagamento_id: int | None
    pagador_nome: str
    recebedor_id: int
    recebedor_nome: str
    chave_pix_recebedor: str | None = None
    valor: Decimal
    data_prevista: date
    prazo_pagamento: date
    dias_ate_data_prevista: int
    dias_ate_prazo: int
    alerta_prazo: bool
    situacao: SituacaoObrigacao
    status_registro: str | None
    declarado_em: datetime | None
    pode_avaliar: bool = False


class ConviteResposta(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    group_id: int
    token: str
    invite_path: str
    created_at: datetime
