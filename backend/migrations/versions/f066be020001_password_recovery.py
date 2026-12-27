"""Add password recovery and per-user session versions."""

from alembic import op
import sqlalchemy as sa

revision = "f066be020001"
down_revision = "d2f7a4c9e1b6"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("usuarios", sa.Column("auth_version", sa.Integer(), server_default="0", nullable=False))
    op.create_table(
        "password_reset_tokens",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("usuarios.id", ondelete="CASCADE"), nullable=False),
        sa.Column("token_hash", sa.String(64), unique=True, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True)),
        sa.Column("invalidated_at", sa.DateTime(timezone=True)),
    )
    op.create_index("ix_password_reset_tokens_user_id", "password_reset_tokens", ["user_id"])
    op.create_table(
        "password_recovery_jobs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("usuarios.id", ondelete="CASCADE")),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("lease_until", sa.DateTime(timezone=True)),
    )
    op.create_index("ix_password_recovery_jobs_user_id", "password_recovery_jobs", ["user_id"])
    op.create_index("ix_password_recovery_jobs_status", "password_recovery_jobs", ["status"])
    op.create_table(
        "password_recovery_limits",
        sa.Column("key", sa.String(64), primary_key=True),
        sa.Column("count", sa.Integer(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_password_recovery_limits_expires_at", "password_recovery_limits", ["expires_at"])


def downgrade():
    # Isolated validation only. Old application versions ignore revocations.
    op.drop_table("password_recovery_limits")
    op.drop_table("password_recovery_jobs")
    op.drop_table("password_reset_tokens")
    op.drop_column("usuarios", "auth_version")
