"""compensacao modelo b

Revision ID: b9d4f2a6c8e1
Revises: a8c3e1f5b7d9
Create Date: 2026-11-22
"""

from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa


revision: str = "b9d4f2a6c8e1"
down_revision: str | None = "a8c3e1f5b7d9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _auditar_duplicidades() -> None:
    conexao = op.get_bind()
    ciclos_duplicados = conexao.execute(sa.text("""
        SELECT grupo_id, numero
        FROM ciclos
        GROUP BY grupo_id, numero
        HAVING COUNT(*) > 1
        LIMIT 1
    """)).first()
    if ciclos_duplicados is not None:
        raise RuntimeError(
            "Migration interrompida: existem ciclos duplicados por grupo e numero."
        )

    pagamentos_duplicados = conexao.execute(sa.text("""
        SELECT ciclo_id, pagador_id
        FROM pagamentos
        GROUP BY ciclo_id, pagador_id
        HAVING COUNT(*) > 1
        LIMIT 1
    """)).first()
    if pagamentos_duplicados is not None:
        raise RuntimeError(
            "Migration interrompida: existem pagamentos duplicados por ciclo e pagador."
        )


def upgrade() -> None:
    _auditar_duplicidades()
    op.add_column(
        "grupos",
        sa.Column(
            "compensacao_modelo",
            sa.String(length=30),
            nullable=False,
            server_default="SEM_COMPENSACAO",
        ),
    )
    op.add_column(
        "grupos",
        sa.Column(
            "compensacao_taxa_anual",
            sa.Numeric(precision=7, scale=6),
            nullable=True,
        ),
    )
    op.create_unique_constraint(
        "uq_ciclos_grupo_numero",
        "ciclos",
        ["grupo_id", "numero"],
    )
    op.create_unique_constraint(
        "uq_pagamentos_ciclo_pagador",
        "pagamentos",
        ["ciclo_id", "pagador_id"],
    )


def downgrade() -> None:
    op.drop_constraint(
        "uq_pagamentos_ciclo_pagador", "pagamentos", type_="unique"
    )
    op.drop_constraint(
        "uq_ciclos_grupo_numero", "ciclos", type_="unique"
    )
    op.drop_column("grupos", "compensacao_taxa_anual")
    op.drop_column("grupos", "compensacao_modelo")
