from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
import smtplib
from threading import Event
from uuid import uuid4

import pytest
from sqlalchemy import delete, select

from app.auth import recovery
from app.config import settings
from app.db import SessionLocal
from app.email.password_recovery import COMPLETED, RECOVERY, message_for
from app.email.service import EmailService
from app.jobs.password_recovery import Worker
from app.models import EntregaEmail, PasswordRecoveryJob as Job, PasswordResetToken as Token, Usuario


class FakeSMTP:
    def __init__(self):
        self.messages = []
        self.error = None

    def send(self, message):
        self.messages.append(message)
        if self.error:
            raise self.error


@pytest.fixture
def scenario():
    address = f"{uuid4().hex}@example.com"
    with SessionLocal.begin() as db:
        user = Usuario(nome="<Teste>", email=address, senha_hash="fixture")
        db.add(user)
        db.flush()
        user_id = user.id
    fake = FakeSMTP()
    options = settings.model_copy(update={
        "app_env": "development",
        "public_app_url": "http://localhost:5173",
        "smtp_from_email": "test@example.com",
    })
    yield Worker(EmailService(options, fake)), fake, address, user_id
    with SessionLocal.begin() as db:
        db.execute(delete(EntregaEmail).where(EntregaEmail.destinatario == address))
        db.execute(delete(Usuario).where(Usuario.id == user_id))


def accept(address):
    with SessionLocal.begin() as db:
        recovery.enqueue(db, address)


def reserve():
    with SessionLocal.begin() as db:
        return recovery.reserve(db, include_confirmation=True)


def expire(lease):
    with SessionLocal.begin() as db:
        db.get(Job, lease[0]).lease_until = recovery.database_now(db) - timedelta(seconds=1)


def test_worker_delivers_once_and_never_persists_secret(scenario, caplog):
    worker, fake, address, user_id = scenario
    accept(address)
    with ThreadPoolExecutor(2) as pool:
        list(pool.map(worker.batch, [Event(), Event()]))
    assert len(fake.messages) == 1
    message = fake.messages[0]
    plain = message.get_body(preferencelist=("plain",)).get_content()
    html = message.get_body(preferencelist=("html",)).get_content()
    raw = plain.split("#token=")[1].split()[0]
    assert "Criar nova senha" in html and "&lt;Teste&gt;" in html
    assert "30 minutos" in plain and "toojunto-logo.svg" in html
    assert raw not in caplog.text
    with SessionLocal() as db:
        token = db.scalar(select(Token).where(Token.user_id == user_id))
        assert token.token_hash == recovery.digest(raw)
        assert token.expires_at - token.created_at == timedelta(minutes=30)
        delivery = db.scalar(select(EntregaEmail).where(EntregaEmail.destinatario == address))
        assert delivery.evento == RECOVERY and delivery.status == "SUCESSO"
        assert all(raw not in str(getattr(delivery, col.name)) for col in delivery.__table__.columns)
    worker.batch(Event())
    assert len(fake.messages) == 1


def test_confirmation_atomic_with_reset(scenario):
    worker, fake, address, _ = scenario
    accept(address)
    lease = reserve()
    _, _, raw = worker.prepare(lease)
    with pytest.raises(RuntimeError):
        with SessionLocal.begin() as db:
            assert recovery.consume(db, recovery.digest(raw), "nova-senha")
            raise RuntimeError("abort")
    with SessionLocal() as db:
        assert db.scalar(select(Job).where(Job.status == "c_pending")) is None
    with SessionLocal.begin() as db:
        assert recovery.consume(db, recovery.digest(raw), "nova-senha")
    worker.batch(Event())
    assert len(fake.messages) == 1
    for kind in ("plain", "html"):
        content = fake.messages[0].get_body(preferencelist=(kind,)).get_content()
        assert "Suas sessões anteriores foram encerradas" in content
        assert raw not in content and "nova-senha" not in content
    with SessionLocal() as db:
        assert db.scalar(select(EntregaEmail.evento).where(EntregaEmail.destinatario == address)) == COMPLETED


def test_confirmed_failure_retries_with_new_token(scenario):
    worker, fake, address, user_id = scenario
    accept(address)
    lease = reserve()
    fake.error = smtplib.SMTPDataError(451, b"private diagnostic")
    worker.process(lease)
    assert reserve() is None
    with SessionLocal() as db:
        token = db.scalar(select(Token).where(Token.user_id == user_id))
        assert token.invalidated_at is not None
        digest = token.token_hash
        delivery = db.scalar(select(EntregaEmail).where(EntregaEmail.destinatario == address))
        assert delivery.status == "FALHA" and "private diagnostic" not in delivery.erro
    expire(lease)
    fake.error = None
    worker.batch(Event())
    assert len(fake.messages) == 2
    with SessionLocal() as db:
        active = db.scalar(select(Token).where(Token.user_id == user_id, Token.invalidated_at.is_(None)))
        assert active.token_hash != digest


@pytest.mark.parametrize("phase", ["reserved", "issued", "marked", "accepted", "timeout"])
def test_interruption_and_indeterminate(scenario, phase):
    worker, fake, address, _ = scenario
    accept(address)
    lease = reserve()
    if phase == "timeout":
        fake.error = TimeoutError("private diagnostic")
        worker.process(lease)
    elif phase != "reserved":
        recipient, _, raw = worker.prepare(lease)
        if phase in {"marked", "accepted"}:
            assert worker.start_send(lease, recipient, raw)
        if phase == "accepted":
            fake.send(message_for(worker.service, recipient, "Teste", raw))
    expire(lease)
    fake.error = None
    Worker(worker.service).batch(Event())
    with SessionLocal() as db:
        status = db.get(Job, lease[0]).status
        if phase in {"reserved", "issued"}:
            assert status == "done" and len(fake.messages) == 1
        else:
            assert status == "indeterminate"
            assert len(fake.messages) == (0 if phase == "marked" else 1)
            delivery = db.scalar(select(EntregaEmail).where(EntregaEmail.destinatario == address))
            assert delivery.status == "INDETERMINADO"
            assert "private diagnostic" not in delivery.erro


def test_obsolete_expired_and_unknown_requests(scenario):
    worker, fake, address, user_id = scenario
    accept(address)
    older = reserve()
    recipient, _, raw = worker.prepare(older)
    accept(address)
    assert not worker.start_send(older, recipient, raw)
    current = reserve()
    with SessionLocal.begin() as db:
        db.get(Job, current[0]).created_at -= timedelta(minutes=31)
    worker.process(current)
    accept(f"{uuid4().hex}@example.com")
    unknown = reserve()
    worker.process(unknown)
    with SessionLocal.begin() as db:
        assert db.get(Job, current[0]).status == "expired"
        assert db.get(Job, unknown[0]).status == "done"
        db.delete(db.get(Job, unknown[0]))
        token = db.scalar(select(Token).where(Token.user_id == user_id))
        assert token.invalidated_at is not None
    assert not fake.messages


@pytest.mark.parametrize("env,origin", [
    ("development", "http://localhost:5173"),
    ("production", "https://www.toojunto.com"),
    ("production", "https://app.toojunto.com.br"),
])
def test_link_and_templates(scenario, env, origin):
    worker, _, address, _ = scenario
    options = worker.settings.model_copy(update={"app_env": env, "public_app_url": origin})
    message = message_for(EmailService(options), address, "<Nome>", "synthetic")
    for kind in ("html", "plain"):
        assert f"{origin}/reset-password#token=synthetic" in message.get_body(preferencelist=(kind,)).get_content()
    options.public_app_url = "https://external.example"
    with pytest.raises(ValueError):
        Worker(EmailService(options))


def test_batched_cleanup_preserves_valid_and_unresolved(scenario):
    worker, _, address, user_id = scenario
    accept(address)
    lease = reserve()
    _, _, raw = worker.prepare(lease)
    with SessionLocal.begin() as db:
        now = recovery.database_now(db)
        old = now - timedelta(days=31)
        db.add(Token(user_id=user_id, token_hash=recovery.digest("old"),
                     created_at=old, expires_at=old + timedelta(minutes=30)))
        jobs = [Job(user_id=user_id, status=status, attempts=1, created_at=old, updated_at=old)
                for status in ("done", "indeterminate", "pending")]
        db.add_all(jobs)
        db.flush()
        done, unresolved, pending = [job.id for job in jobs]
    worker.cleanup()
    worker.cleanup()
    with SessionLocal() as db:
        assert db.get(Job, done) is None
        assert db.get(Job, unresolved) and db.get(Job, pending)
        assert db.scalar(select(Token.id).where(Token.token_hash == recovery.digest("old"))) is None
        assert db.scalar(select(Token.id).where(Token.token_hash == recovery.digest(raw)))
