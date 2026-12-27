from contextlib import nullcontext
import importlib.util
from pathlib import Path
import runpy
from unittest.mock import Mock

from alembic import context
from alembic.config import Config
from alembic.script import ScriptDirectory

from app.config import settings


BACKEND_ROOT = Path(__file__).resolve().parents[1]
ALEMBIC_CONFIG = BACKEND_ROOT / "alembic.ini"
NOTIFICATION_MIGRATION = (
    BACKEND_ROOT
    / "migrations"
    / "versions"
    / "c4a8e2f6b1d3_persistencia_de_notificacoes.py"
)
EMAIL_DELIVERY_MIGRATION = (
    BACKEND_ROOT
    / "migrations"
    / "versions"
    / "e7d3a9c5f2b4_confiabilidade_do_email.py"
)
INVITE_REJECTION_MIGRATION = (
    BACKEND_ROOT
    / "migrations"
    / "versions"
    / "f1b6c8d4a2e9_recusa_explicita_de_convite.py"
)
PIX_MIGRATION = (
    BACKEND_ROOT
    / "migrations"
    / "versions"
    / "a8c3e1f5b7d9_chave_pix_opcional.py"
)
COMPENSATION_MIGRATION = (
    BACKEND_ROOT
    / "migrations"
    / "versions"
    / "b9d4f2a6c8e1_compensacao_modelo_b.py"
)
IDEMPOTENCY_MIGRATION = (
    BACKEND_ROOT
    / "migrations"
    / "versions"
    / "d2f7a4c9e1b6_idempotencia_notificacoes_financeiras.py"
)
EXPECTED_TABLES = {
    "ciclos",
    "contemplacoes",
    "convites",
    "entregas_email",
    "grupos",
    "notificacoes",
    "pagamentos",
    "participantes",
    "recusas_convite",
    "usuarios",
    "password_reset_tokens",
    "password_recovery_jobs",
    "password_recovery_limits",
}


def test_alembic_has_single_head_with_compensation_revision():
    config = Config(ALEMBIC_CONFIG)
    scripts = ScriptDirectory.from_config(config)
    revisions = list(scripts.walk_revisions())

    assert Path(scripts.dir).resolve() == BACKEND_ROOT / "migrations"
    assert len(revisions) == 8
    assert revisions[0].revision == "f066be020001"
    assert revisions[0].down_revision == "d2f7a4c9e1b6"
    assert revisions[1].down_revision == "b9d4f2a6c8e1"
    assert revisions[-1].revision == "9b2f1c4d7e6a"
    assert revisions[-1].down_revision is None
    assert scripts.get_heads() == ["f066be020001"]


def test_financial_idempotency_migration_is_additive_and_symmetric():
    spec = importlib.util.spec_from_file_location(
        "idempotency_migration", IDEMPOTENCY_MIGRATION
    )
    assert spec is not None and spec.loader is not None
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    migration.op = Mock()

    migration.upgrade()

    assert migration.op.add_column.call_count == 2
    assert migration.op.create_index.call_count == 2
    assert all(
        call.kwargs["unique"] is True
        for call in migration.op.create_index.call_args_list
    )

    migration.op.reset_mock()
    migration.downgrade()

    assert migration.op.drop_index.call_count == 2
    assert migration.op.drop_column.call_count == 2


def test_alembic_env_uses_application_database_url_and_metadata(monkeypatch):
    configure = Mock()
    monkeypatch.setattr(
        context, "config", Config(ALEMBIC_CONFIG), raising=False
    )
    monkeypatch.setattr(context, "is_offline_mode", lambda: True)
    monkeypatch.setattr(context, "configure", configure)
    monkeypatch.setattr(context, "begin_transaction", nullcontext)
    monkeypatch.setattr(context, "run_migrations", Mock())

    namespace = runpy.run_path(str(BACKEND_ROOT / "migrations" / "env.py"))

    metadata = namespace["target_metadata"]
    assert set(metadata.tables) == EXPECTED_TABLES
    assert configure.call_args.kwargs["url"] == settings.database_url
    assert configure.call_args.kwargs["target_metadata"] is metadata


def test_notification_migration_upgrade_and_downgrade_are_symmetric():
    spec = importlib.util.spec_from_file_location(
        "notification_migration", NOTIFICATION_MIGRATION
    )
    assert spec is not None and spec.loader is not None
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    migration.op = Mock()
    migration.op.f.side_effect = lambda name: name

    migration.upgrade()

    migration.op.create_table.assert_called_once()
    assert migration.op.create_table.call_args.args[0] == "notificacoes"
    migration.op.create_index.assert_called_once_with(
        "ix_notificacoes_usuario_id",
        "notificacoes",
        ["usuario_id"],
        unique=False,
    )

    migration.op.reset_mock()
    migration.op.f.side_effect = lambda name: name
    migration.downgrade()

    migration.op.drop_index.assert_called_once_with(
        "ix_notificacoes_usuario_id", table_name="notificacoes"
    )
    migration.op.drop_table.assert_called_once_with("notificacoes")


def test_email_delivery_migration_upgrade_and_downgrade_are_symmetric():
    spec = importlib.util.spec_from_file_location(
        "email_delivery_migration", EMAIL_DELIVERY_MIGRATION
    )
    assert spec is not None and spec.loader is not None
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    migration.op = Mock()
    migration.op.f.side_effect = lambda name: name

    migration.upgrade()

    migration.op.create_table.assert_called_once()
    assert migration.op.create_table.call_args.args[0] == "entregas_email"
    migration.op.create_index.assert_called_once_with(
        "ix_entregas_email_notificacao_id",
        "entregas_email",
        ["notificacao_id"],
        unique=False,
    )

    migration.op.reset_mock()
    migration.op.f.side_effect = lambda name: name
    migration.downgrade()

    migration.op.drop_index.assert_called_once_with(
        "ix_entregas_email_notificacao_id", table_name="entregas_email"
    )
    migration.op.drop_table.assert_called_once_with("entregas_email")


def test_invite_rejection_migration_upgrade_and_downgrade_are_symmetric():
    spec = importlib.util.spec_from_file_location(
        "invite_rejection_migration", INVITE_REJECTION_MIGRATION
    )
    assert spec is not None and spec.loader is not None
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    migration.op = Mock()
    migration.op.f.side_effect = lambda name: name

    migration.upgrade()

    migration.op.create_table.assert_called_once()
    assert migration.op.create_table.call_args.args[0] == "recusas_convite"
    assert migration.op.create_index.call_count == 2

    migration.op.reset_mock()
    migration.op.f.side_effect = lambda name: name
    migration.downgrade()

    assert migration.op.drop_index.call_count == 2
    migration.op.drop_table.assert_called_once_with("recusas_convite")


def test_pix_migration_upgrade_and_downgrade_are_symmetric():
    spec = importlib.util.spec_from_file_location("pix_migration", PIX_MIGRATION)
    assert spec is not None and spec.loader is not None
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    migration.op = Mock()

    migration.upgrade()

    migration.op.add_column.assert_called_once()
    table_name, column = migration.op.add_column.call_args.args
    assert table_name == "usuarios"
    assert column.name == "chave_pix"
    assert column.type.length == 255
    assert column.nullable is True

    migration.op.reset_mock()
    migration.downgrade()

    migration.op.drop_column.assert_called_once_with("usuarios", "chave_pix")


def test_compensation_migration_audits_before_constraints_and_is_symmetric():
    spec = importlib.util.spec_from_file_location(
        "compensation_migration", COMPENSATION_MIGRATION
    )
    assert spec is not None and spec.loader is not None
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    migration.op = Mock()
    bind = migration.op.get_bind.return_value
    bind.execute.return_value.first.return_value = None

    migration.upgrade()

    assert bind.execute.call_count == 2
    assert migration.op.add_column.call_count == 2
    assert migration.op.create_unique_constraint.call_count == 2

    migration.op.reset_mock()
    migration.downgrade()

    assert migration.op.drop_constraint.call_count == 2
    assert migration.op.drop_column.call_count == 2
