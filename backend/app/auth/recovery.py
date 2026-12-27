"""Transactional password recovery primitives. Call each operation in its own transaction."""

from datetime import timedelta
from hashlib import sha256
import hmac
from math import ceil
import secrets
from urllib.parse import urlencode, urlsplit, urlunsplit

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert

from ..models import PasswordRecoveryJob as Job, PasswordRecoveryLimit as Limit
from ..models import PasswordResetToken as Token, Usuario
from .security import gerar_hash_senha


def database_now(db):
    return db.scalar(select(func.clock_timestamp()))


def digest(token):
    return sha256(token.encode()).hexdigest()


def apply_limits(db, secret, scopes):
    retry_after = 0
    keyed = [
        (hmac.digest(secret.encode(), f"{scope}:{value}".encode(), "sha256").hex(),
         maximum, seconds)
        for scope, value, maximum, seconds in scopes
    ]
    for key, maximum, seconds in sorted(keyed):
        db.execute(insert(Limit).values(
            key=key, count=0, expires_at=func.clock_timestamp(),
        ).on_conflict_do_update(index_elements=[Limit.key], set_={"key": key}))
        row = db.get(Limit, key, with_for_update=True)
        now = database_now(db)
        if row.expires_at <= now:
            row.count = 0
            row.expires_at = now + timedelta(seconds=seconds)
        if row.count >= maximum:
            retry_after = max(retry_after, ceil((row.expires_at - now).total_seconds()))
        else:
            row.count += 1
    return retry_after


def lock_user(db, user_id):
    return db.get(Usuario, user_id, with_for_update=True, populate_existing=True)


def invalidate_tokens(db, user_id, now):
    db.execute(update(Token).where(
        Token.user_id == user_id, Token.consumed_at.is_(None),
        Token.invalidated_at.is_(None), Token.expires_at > now,
    ).values(invalidated_at=now))


def cancel_jobs(db, user_id, now):
    db.execute(update(Job).where(
        Job.user_id == user_id, Job.status.in_(("pending", "leased", "issued")),
    ).values(status="cancelled", updated_at=now, lease_until=None))


def enqueue(db, email):
    # Preserve exact login identity and suppress ambiguous historical addresses.
    matches = db.execute(select(Usuario.id, Usuario.email).where(
        func.lower(Usuario.email) == func.lower(email),
    ).limit(2)).all()
    user = None
    if len(matches) == 1 and matches[0].email == email:
        user = lock_user(db, matches[0].id)
    now = database_now(db)
    if user is not None:
        invalidate_tokens(db, user.id, now)
        cancel_jobs(db, user.id, now)
    db.add(Job(user_id=user.id if user else None, status="pending", attempts=0,
               created_at=now, updated_at=now))


def reserve(db, *, include_confirmation=False, lease_seconds=120):
    now = database_now(db)
    available = [
        (Job.status == "pending") & or_(Job.lease_until.is_(None), Job.lease_until <= now),
        Job.status.in_(("leased", "issued")) & (Job.lease_until <= now),
    ]
    if include_confirmation:
        available.append(
            Job.status.in_(("c_pending", "c_leased"))
            & or_(Job.lease_until.is_(None), Job.lease_until <= now)
        )
    job = db.scalar(select(Job).where(or_(*available))
                    .order_by(Job.id).limit(1).with_for_update(skip_locked=True))
    if job is None:
        return None
    job.status = "c_leased" if job.status.startswith("c_") else "leased"
    job.attempts += 1
    job.updated_at = now
    job.lease_until = now + timedelta(seconds=lease_seconds)
    return job.id, job.attempts


def locked_lease(db, job_id, attempt):
    # Read the owner without locking the job. All operations that lock both
    # records take the user lock first.
    user_id = db.scalar(select(Job.user_id).where(Job.id == job_id))
    user = lock_user(db, user_id) if user_id is not None else None
    job = db.get(Job, job_id, with_for_update=True, populate_existing=True)
    now = database_now(db)
    if (job is None or job.status not in {"leased", "issued", "c_leased"} or job.attempts != attempt
            or job.lease_until <= now):
        return None, None, now
    return job, user, now


def issue(db, job_id, attempt):
    job, user, now = locked_lease(db, job_id, attempt)
    if job is None or job.status != "leased":
        return None
    if user is None:
        job.status = "done"
        job.updated_at = now
        job.lease_until = None
        return None
    invalidate_tokens(db, user.id, now)
    raw = secrets.token_urlsafe(32)
    db.add(Token(user_id=user.id, token_hash=digest(raw), created_at=now,
                 expires_at=now + timedelta(minutes=30)))
    job.status = "issued"
    job.updated_at = now
    return user.email, raw


def acknowledge(db, job_id, attempt):
    job, _, now = locked_lease(db, job_id, attempt)
    if job is None or job.status != "issued":
        return False
    job.status = "done"
    job.updated_at = now
    job.lease_until = None
    return True


def recovery_link(public_app_url, raw_token):
    origin = urlsplit(public_app_url)
    if (not origin.hostname or origin.username is not None or origin.password is not None
            or origin.path not in {"", "/"} or origin.query or origin.fragment
            or (origin.scheme != "https" and not (
                origin.scheme == "http" and origin.hostname in {"localhost", "127.0.0.1"}
            ))):
        raise ValueError("PUBLIC_APP_URL must be a trusted application origin")
    return urlunsplit((origin.scheme, origin.netloc, "/reset-password", "",
                       urlencode({"token": raw_token})))


def consume(db, token_hash, password):
    user_id = db.scalar(select(Token.user_id).where(Token.token_hash == token_hash))
    if user_id is None:
        return False
    user = lock_user(db, user_id)
    token = db.scalar(select(Token).where(Token.token_hash == token_hash).with_for_update())
    now = database_now(db)
    if (user is None or token is None or token.consumed_at is not None
            or token.invalidated_at is not None or token.expires_at <= now):
        return False
    user.senha_hash = gerar_hash_senha(password)
    user.auth_version += 1
    token.consumed_at = now
    db.flush()
    invalidate_tokens(db, user_id, now)
    cancel_jobs(db, user_id, now)
    db.add(Job(user_id=user_id, status="c_pending", attempts=0, created_at=now, updated_at=now))
    return True


def cleanup(db, batch_size=100, job_retention_days=30):
    now = database_now(db)
    cutoff = now - timedelta(days=30)
    targets = (
        (Token, Token.id, func.coalesce(Token.consumed_at, Token.invalidated_at, Token.expires_at) <= cutoff),
        (Job, Job.id, Job.status.in_(("done", "cancelled", "failed", "expired"))
         & (Job.updated_at <= now - timedelta(days=job_retention_days))),
        (Limit, Limit.key, Limit.expires_at <= now),
    )
    for model, key, condition in targets:
        rows = select(key).where(condition).order_by(key).limit(batch_size).with_for_update(skip_locked=True)
        db.execute(delete(model).where(key.in_(rows)).execution_options(synchronize_session=False))
