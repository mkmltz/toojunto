from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from time import monotonic
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from jose import jwt
from pydantic import SecretStr
from sqlalchemy import delete, select, update

from app.auth import recovery
from app.auth.security import ALGORITHM, criar_token_acesso, gerar_hash_senha
from app.config import settings
from app.db import SessionLocal
from app.main import app
from app.models import PasswordRecoveryJob as Job, PasswordResetToken as Token, Usuario


@pytest.fixture
def accounts(monkeypatch):
    monkeypatch.setattr(settings, "password_recovery_secret", SecretStr(uuid4().hex))
    emails = [f"reset-{uuid4().hex}@example.com" for _ in range(2)]
    with SessionLocal.begin() as db:
        users = [Usuario(email=email, nome="Teste", senha_hash=gerar_hash_senha("senha-antiga"))
                 for email in emails]
        db.add_all(users)
        db.flush()
        ids = [user.id for user in users]
    yield emails, ids
    with SessionLocal.begin() as db:
        db.execute(delete(Usuario).where(Usuario.id.in_(ids)))


def enqueue(email):
    with SessionLocal.begin() as db:
        recovery.enqueue(db, email)


def reserve():
    with SessionLocal.begin() as db:
        return recovery.reserve(db)


def issue(lease):
    with SessionLocal.begin() as db:
        return recovery.issue(db, *lease)


def concurrent(function):
    gate = Barrier(2)

    def call():
        gate.wait(timeout=5)
        return function()

    with ThreadPoolExecutor(2) as pool:
        futures = [pool.submit(call) for _ in range(2)]
        return [future.result(timeout=15) for future in futures]


def test_contract_timing_and_rate_limit(accounts, monkeypatch):
    emails, ids = accounts
    monkeypatch.setattr(settings, "recovery_ip_limit", 50)
    with TestClient(app) as client:
        results = []
        for email in (emails[0], f"{uuid4().hex}@example.com") * 3:
            start = monotonic()
            reply = client.post("/auth/password-recovery", json={"email": email})
            results.append((reply, monotonic() - start))
        assert all(reply.status_code == 202 for reply, _ in results)
        assert len({reply.content for reply, _ in results}) == 1
        assert all(reply.headers == results[0][0].headers for reply, _ in results)
        # Local warm HTTP/DB budget: allow 75 ms for scheduler and socket jitter.
        assert abs(sorted(t for _, t in results[::2])[1]
                   - sorted(t for _, t in results[1::2])[1]) < .075
        assert client.post("/auth/password-recovery", json={"email": "invalid"}).status_code == 422
        assert client.post("/auth/login", json={"email": emails[0], "senha": "senha-antiga"}).status_code == 200
    with TestClient(app) as client:
        reply = client.post("/auth/password-recovery", json={"email": emails[0]})
        assert reply.status_code == 429 and int(reply.headers["Retry-After"]) > 0
    with SessionLocal.begin() as db:
        for _ in range(4):
            lease = recovery.reserve(db)
            if lease is None:
                break
            db.flush()
        db.execute(delete(Job).where(Job.user_id.is_(None), Job.status == "leased"))


def test_reset_and_session_isolation(accounts):
    emails, ids = accounts
    enqueue(emails[0])
    lease = reserve()
    _, token = issue(lease)
    legacy = jwt.encode({"sub": str(ids[0])}, settings.jwt_secret, algorithm=ALGORITHM)
    malformed = jwt.encode({"sub": str(ids[0]), "ver": True}, settings.jwt_secret, algorithm=ALGORITHM)

    def headers(value):
        return {"Authorization": f"Bearer {value}"}

    with SessionLocal() as db:
        row = db.scalar(select(Token).where(Token.user_id == ids[0]))
        assert row.token_hash == recovery.digest(token) and token != row.token_hash
        assert row.expires_at - row.created_at == timedelta(minutes=30)
    with TestClient(app) as client:
        assert client.get("/auth/me", headers=headers(legacy)).status_code == 200
        assert client.get("/auth/me", headers=headers(malformed)).status_code == 401
        bad = client.post("/auth/password-reset", json={"token": token, "new_password": "secret"})
        assert bad.status_code == 422 and b"secret" not in bad.content and token.encode() not in bad.content
        body = {"token": token, "new_password": "senha-nova"}
        statuses = concurrent(lambda: client.post("/auth/password-reset", json=body).status_code)
        assert sorted(statuses) == [204, 400]
        assert client.get("/auth/me", headers=headers(legacy)).status_code == 401
        assert client.get("/auth/me", headers=headers(criar_token_acesso(ids[1]))).status_code == 200
        assert client.post("/auth/login", json={"email": emails[0], "senha": "senha-antiga"}).status_code == 401
        login = client.post("/auth/login", json={"email": emails[0], "senha": "senha-nova"})
        assert client.get("/auth/me", headers=headers(login.json()["access_token"])).status_code == 200


def test_queue_order_leases_and_rollback(accounts):
    emails, ids = accounts
    concurrent(lambda: enqueue(emails[0]))
    leases = concurrent(reserve)
    assert sum(lease is not None for lease in leases) == 1
    lease = next(lease for lease in leases if lease is not None)
    _, original = issue(lease)
    with SessionLocal.begin() as db:
        db.execute(update(Job).where(Job.id == lease[0]).values(
            lease_until=recovery.database_now(db) - timedelta(seconds=1)
        ))
    recovered = reserve()
    assert recovered == (lease[0], lease[1] + 1)
    assert issue(lease) is None
    _, current = issue(recovered)
    with SessionLocal.begin() as db:
        assert not recovery.consume(db, recovery.digest(original), "senha-nova")
    with pytest.raises(RuntimeError):
        with SessionLocal.begin() as db:
            assert recovery.consume(db, recovery.digest(current), "senha-nova")
            raise RuntimeError("rollback")
    with SessionLocal.begin() as db:
        assert db.get(Usuario, ids[0]).auth_version == 0
        assert recovery.consume(db, recovery.digest(current), "senha-nova")


def test_stale_reservation_and_retention(accounts):
    emails, ids = accounts
    enqueue(emails[0])
    old = reserve()
    enqueue(emails[0])
    assert issue(old) is None
    _, raw = issue(reserve())
    with SessionLocal.begin() as db:
        now = recovery.database_now(db)
        db.add(Token(user_id=ids[0], token_hash=recovery.digest("expired"),
                     created_at=now - timedelta(days=32), expires_at=now - timedelta(days=31)))
        db.flush()
        assert not recovery.consume(db, recovery.digest("expired"), "senha-nova")
        recovery.cleanup(db)
        assert db.scalar(select(Token).where(Token.token_hash == recovery.digest("expired"))) is None
        assert db.scalar(select(Token).where(Token.token_hash == recovery.digest(raw))) is not None


def test_collision_suppresses_delivery(accounts):
    emails, ids = accounts
    with SessionLocal.begin() as db:
        db.get(Usuario, ids[1]).email = emails[0].upper()
    enqueue(emails[0])
    lease = reserve()
    try:
        assert issue(lease) is None
    finally:
        with SessionLocal.begin() as db:
            db.execute(delete(Job).where(Job.id == lease[0]))


def test_reissue_races_with_consumption(accounts):
    emails, _ = accounts
    enqueue(emails[0])
    lease = reserve()
    _, raw = issue(lease)
    with SessionLocal.begin() as db:
        db.get(Job, lease[0]).lease_until = recovery.database_now(db) - timedelta(seconds=1)
    retry = reserve()
    gate = Barrier(2)

    def consume():
        gate.wait(timeout=5)
        with SessionLocal.begin() as db:
            return recovery.consume(db, recovery.digest(raw), "senha-nova")

    with ThreadPoolExecutor(2) as pool:
        result = pool.submit(consume)
        gate.wait(timeout=5)
        emitted = issue(retry)
        consumed = result.result(timeout=15)
    assert consumed == (emitted is None)


def test_ip_limit_ignores_untrusted_forwarding_headers(accounts, monkeypatch):
    emails, _ = accounts
    monkeypatch.setattr(settings, "recovery_ip_limit", 1)
    with TestClient(app) as client:
        assert client.post("/auth/password-recovery", json={"email": emails[0]}).status_code == 202
        response = client.post("/auth/password-recovery", json={"email": emails[1]},
                               headers={"X-Forwarded-For": "192.0.2.1"})
        assert response.status_code == 429
        assert int(response.headers["Retry-After"]) > 0


def test_link_uses_configured_origin():
    assert recovery.recovery_link("https://app.toojunto.com.br", "test_token") == (
        "https://app.toojunto.com.br/reset-password#token=test_token"
    )
    with pytest.raises(ValueError):
        recovery.recovery_link("http://app.toojunto.com.br", "test_token")
