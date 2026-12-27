from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from .db import Base


class Usuario(Base):
    __tablename__ = "usuarios"
    id: Mapped[int] = mapped_column(primary_key=True)
    nome: Mapped[str] = mapped_column(String(120))
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    telefone: Mapped[str | None] = mapped_column(String(30), nullable=True)
    chave_pix: Mapped[str | None] = mapped_column(String(255), nullable=True)
    senha_hash: Mapped[str] = mapped_column(String(255))
    auth_version: Mapped[int] = mapped_column(Integer, server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    notificacoes: Mapped[list["Notificacao"]] = relationship(
        back_populates="destinatario"
    )

class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    invalidated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PasswordRecoveryJob(Base):
    __tablename__ = "password_recovery_jobs"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("usuarios.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(16), index=True)
    attempts: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PasswordRecoveryLimit(Base):
    __tablename__ = "password_recovery_limits"
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    count: Mapped[int] = mapped_column(Integer)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)


class Grupo(Base):
    __tablename__ = "grupos"
    id: Mapped[int] = mapped_column(primary_key=True)
    nome: Mapped[str] = mapped_column(String(120))
    gestor_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"))
    valor_cota: Mapped[Decimal] = mapped_column(Numeric(12,2))
    valor_premio: Mapped[Decimal] = mapped_column(Numeric(18,2))
    quantidade_participantes: Mapped[int] = mapped_column(Integer)
    quantidade_ciclos: Mapped[int] = mapped_column(Integer)
    compensacao_modelo: Mapped[str] = mapped_column(
        String(30), default="SEM_COMPENSACAO"
    )
    compensacao_taxa_anual: Mapped[Decimal | None] = mapped_column(
        Numeric(7, 6), nullable=True
    )
    data_inicio: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    status: Mapped[str] = mapped_column(String(30), default="RASCUNHO")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    @property
    def compensacao_total(self) -> Decimal:
        if self.compensacao_modelo != "MODELO_B":
            return Decimal("0.00")
        from .groups.compensation import calcular_compensacao_total

        return calcular_compensacao_total(
            self.valor_cota,
            self.quantidade_participantes,
            self.compensacao_taxa_anual or Decimal("0.060000"),
        )

    @property
    def valor_previsto_pagador_ultimo_ciclo(self) -> Decimal:
        return (
            self.valor_cota
            + self.compensacao_total / (self.quantidade_participantes - 1)
        ).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    @property
    def total_previsto_ultimo_contemplado(self) -> Decimal:
        return (
            self.valor_cota * self.quantidade_participantes
            + self.compensacao_total
        )

    @property
    def total_efetivamente_transferido_ultimo_ciclo(self) -> Decimal:
        return (
            self.valor_cota * (self.quantidade_participantes - 1)
            + self.compensacao_total
        )

    @property
    def valor_cota_ultimo_ciclo(self) -> Decimal:
        return self.valor_previsto_pagador_ultimo_ciclo

    @property
    def compensacao_somente_ultimo_ciclo(self) -> bool:
        return self.compensacao_modelo == "MODELO_B"

class Convite(Base):
    __tablename__ = "convites"
    id: Mapped[int] = mapped_column(primary_key=True)
    grupo_id: Mapped[int] = mapped_column(
        ForeignKey("grupos.id"), unique=True, index=True
    )
    token: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

class RecusaConvite(Base):
    __tablename__ = "recusas_convite"
    __table_args__ = (
        UniqueConstraint(
            "convite_id",
            "usuario_id",
            name="uq_recusas_convite_convite_usuario",
        ),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    convite_id: Mapped[int] = mapped_column(
        ForeignKey("convites.id"), index=True
    )
    usuario_id: Mapped[int] = mapped_column(
        ForeignKey("usuarios.id"), index=True
    )
    status: Mapped[str] = mapped_column(String(30), default="RECUSADO")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

class Participante(Base):
    __tablename__ = "participantes"
    id: Mapped[int] = mapped_column(primary_key=True)
    grupo_id: Mapped[int] = mapped_column(ForeignKey("grupos.id"))
    usuario_id: Mapped[int] = mapped_column(ForeignKey("usuarios.id"))
    ordem_sorteio: Mapped[int | None] = mapped_column(Integer, nullable=True)
    status: Mapped[str] = mapped_column(String(30), default="ATIVO")

class Ciclo(Base):
    __tablename__ = "ciclos"
    __table_args__ = (
        UniqueConstraint("grupo_id", "numero", name="uq_ciclos_grupo_numero"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    grupo_id: Mapped[int] = mapped_column(ForeignKey("grupos.id"))
    numero: Mapped[int] = mapped_column(Integer)
    data: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    contemplado_id: Mapped[int | None] = mapped_column(ForeignKey("participantes.id"), nullable=True)
    status: Mapped[str] = mapped_column(String(30), default="ABERTO")

class Pagamento(Base):
    __tablename__ = "pagamentos"
    __table_args__ = (
        UniqueConstraint(
            "ciclo_id", "pagador_id", name="uq_pagamentos_ciclo_pagador"
        ),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    ciclo_id: Mapped[int] = mapped_column(ForeignKey("ciclos.id"))
    pagador_id: Mapped[int] = mapped_column(ForeignKey("participantes.id"))
    recebedor_id: Mapped[int] = mapped_column(ForeignKey("participantes.id"))
    valor: Mapped[Decimal] = mapped_column(Numeric(12,2))
    status: Mapped[str] = mapped_column(String(30), default="PENDENTE")
    comprovante: Mapped[str | None] = mapped_column(Text, nullable=True)
    data_pagamento: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)

class Contemplacao(Base):
    __tablename__ = "contemplacoes"
    id: Mapped[int] = mapped_column(primary_key=True)
    ciclo_id: Mapped[int] = mapped_column(ForeignKey("ciclos.id"))
    participante_id: Mapped[int] = mapped_column(ForeignKey("participantes.id"))
    valor: Mapped[Decimal] = mapped_column(Numeric(12,2))
    status: Mapped[str] = mapped_column(String(30), default="REGISTRADA")
    data: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)

class Notificacao(Base):
    __tablename__ = "notificacoes"
    __table_args__ = (
        Index("uq_notificacoes_chave_idempotencia", "chave_idempotencia", unique=True),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    usuario_id: Mapped[int] = mapped_column(
        ForeignKey("usuarios.id"), index=True
    )
    tipo: Mapped[str] = mapped_column(String(80))
    titulo: Mapped[str] = mapped_column(String(160))
    mensagem: Mapped[str] = mapped_column(Text)
    referencia_contextual: Mapped[str | None] = mapped_column(
        String(255), nullable=True
    )
    chave_idempotencia: Mapped[str | None] = mapped_column(
        String(255), nullable=True
    )
    status: Mapped[str] = mapped_column(String(30), default="NAO_LIDA")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    lida_em: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    destinatario: Mapped[Usuario] = relationship(back_populates="notificacoes")
    entregas_email: Mapped[list["EntregaEmail"]] = relationship(
        back_populates="notificacao"
    )

class EntregaEmail(Base):
    __tablename__ = "entregas_email"
    __table_args__ = (
        Index("uq_entregas_email_chave_idempotencia", "chave_idempotencia", unique=True),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    notificacao_id: Mapped[int | None] = mapped_column(
        ForeignKey("notificacoes.id"), nullable=True, index=True
    )
    destinatario: Mapped[str] = mapped_column(String(255))
    evento: Mapped[str] = mapped_column(String(80))
    chave_idempotencia: Mapped[str | None] = mapped_column(
        String(255), nullable=True
    )
    status: Mapped[str] = mapped_column(String(30))
    tentativas: Mapped[int] = mapped_column(Integer, default=1)
    tentado_em: Mapped[datetime] = mapped_column(DateTime)
    enviado_em: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    erro: Mapped[str | None] = mapped_column(String(255), nullable=True)
    notificacao: Mapped[Notificacao | None] = relationship(
        back_populates="entregas_email"
    )
