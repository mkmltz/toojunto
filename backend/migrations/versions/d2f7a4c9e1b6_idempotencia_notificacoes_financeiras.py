"""idempotencia das notificacoes financeiras

Revision ID: d2f7a4c9e1b6
Revises: b9d4f2a6c8e1
Create Date: 2026-12-16
"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "d2f7a4c9e1b6"
down_revision: str | None = "b9d4f2a6c8e1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "notificacoes",
        sa.Column("chave_idempotencia", sa.String(length=255), nullable=True),
    )
    op.create_index(
        "uq_notificacoes_chave_idempotencia",
        "notificacoes",
        ["chave_idempotencia"],
        unique=True,
    )
    op.add_column(
        "entregas_email",
        sa.Column("chave_idempotencia", sa.String(length=255), nullable=True),
    )
    op.create_index(
        "uq_entregas_email_chave_idempotencia",
        "entregas_email",
        ["chave_idempotencia"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index(
        "uq_entregas_email_chave_idempotencia",
        table_name="entregas_email",
    )
    op.drop_column("entregas_email", "chave_idempotencia")
    op.drop_index(
        "uq_notificacoes_chave_idempotencia",
        table_name="notificacoes",
    )
    op.drop_column("notificacoes", "chave_idempotencia")
