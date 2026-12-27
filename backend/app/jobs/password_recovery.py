"""Run the password recovery queue independently of the HTTP process."""

import argparse
from datetime import timedelta
import logging
import signal
import smtplib
from threading import Event
from time import monotonic

from sqlalchemy import func, select

from ..auth import recovery
from ..config import settings
from ..db import SessionLocal
from ..email.password_recovery import COMPLETED, RECOVERY, application_origin, message_for
from ..email.service import EmailConfigurationError, EmailService
from ..models import EntregaEmail, PasswordRecoveryJob as Job, PasswordResetToken as Token, Usuario

log = logging.getLogger(__name__)
SENDING = ("sending", "c_sending")
CONFIRMED_FAILURE = (
    EmailConfigurationError, smtplib.SMTPAuthenticationError, smtplib.SMTPConnectError,
    smtplib.SMTPHeloError, smtplib.SMTPSenderRefused, smtplib.SMTPRecipientsRefused,
    smtplib.SMTPDataError,
)


def delivery_key(job_id, attempt):
    return f"password-recovery:{job_id}:{attempt}"


def transition(job, status, now, available_at=None):
    job.status = status
    job.updated_at = now
    job.lease_until = available_at


class Worker:
    def __init__(self, service, sessions=SessionLocal):
        self.service = service
        self.settings = service.settings
        self.sessions = sessions
        application_origin(self.settings)

    def reconcile(self):
        with self.sessions.begin() as db:
            now = recovery.database_now(db)
            jobs = db.scalars(select(Job).where(
                Job.status.in_(SENDING), Job.lease_until <= now,
            ).order_by(Job.id).limit(self.settings.recovery_batch_size)
                .with_for_update(skip_locked=True))
            for job in jobs:
                self.record(db, job, now, "INDETERMINADO")
                transition(job, "indeterminate", now)
                log.warning("delivery_indeterminate job=%s attempt=%s", job.id, job.attempts)

    def prepare(self, lease):
        with self.sessions.begin() as db:
            job, user, now = recovery.locked_lease(db, *lease)
            if job is None:
                return None
            if user is None:
                transition(job, "done", now)
                return None
            if (now >= job.created_at + timedelta(seconds=self.settings.recovery_max_age_seconds)
                    or job.attempts > self.settings.recovery_max_attempts):
                transition(job, "expired", now)
                return None
            confirmation = job.status == "c_leased"
            issued = None if confirmation else recovery.issue(db, *lease)
            if not confirmation and issued is None:
                return None
            token = issued[1] if issued else None
            return user.email, user.nome, token

    def start_send(self, lease, recipient, raw):
        with self.sessions.begin() as db:
            job, user, now = recovery.locked_lease(db, *lease)
            if job is None:
                return False
            if user is None or user.email != recipient or (
                now >= job.created_at + timedelta(seconds=self.settings.recovery_max_age_seconds)
            ):
                transition(job, "cancelled", now)
                return False
            if raw is not None:
                matches = db.scalar(select(func.count()).select_from(Usuario).where(
                    func.lower(Usuario.email) == func.lower(recipient),
                ))
                token = self.current_token(db, job.user_id, recovery.digest(raw), now)
                if matches != 1 or token is None:
                    if token is not None:
                        token.invalidated_at = now
                    transition(job, "cancelled", now)
                    return False
            status = "sending" if raw is not None else "c_sending"
            # Commit the durable send marker before contacting the provider.
            transition(job, status, now, now + timedelta(seconds=self.settings.recovery_lease_seconds))
            db.add(EntregaEmail(
                destinatario=recipient, evento=RECOVERY if raw is not None else COMPLETED,
                chave_idempotencia=delivery_key(*lease), status="PENDENTE",
                tentativas=job.attempts, tentado_em=now.replace(tzinfo=None),
            ))
            return True

    @staticmethod
    def current_token(db, user_id, digest, now):
        return db.scalar(select(Token).where(
            Token.user_id == user_id, Token.token_hash == digest, Token.consumed_at.is_(None),
            Token.invalidated_at.is_(None), Token.expires_at > now,
        ))

    @staticmethod
    def record(db, job, now, result):
        delivery = db.scalar(select(EntregaEmail).where(
            EntregaEmail.chave_idempotencia == delivery_key(job.id, job.attempts),
        ))
        delivery.status = result
        if result == "SUCESSO":
            delivery.enviado_em = now.replace(tzinfo=None)
        elif result == "FALHA":
            delivery.erro = "Falha confirmada do provedor de e-mail."
        else:
            delivery.erro = "Aceite do provedor indeterminado."

    def finish(self, lease, raw, result):
        with self.sessions.begin() as db:
            user_id = db.scalar(select(Job.user_id).where(Job.id == lease[0]))
            if user_id is not None:
                recovery.lock_user(db, user_id)
            job = db.get(Job, lease[0], with_for_update=True)
            if job is None or job.attempts != lease[1] or job.status not in SENDING:
                return
            now = recovery.database_now(db)
            self.record(db, job, now, result)
            if result == "SUCESSO":
                transition(job, "done", now)
            elif result == "INDETERMINADO":
                transition(job, "indeterminate", now)
            else:
                token = None if raw is None else self.current_token(
                    db, job.user_id, recovery.digest(raw), now,
                )
                if token is not None:
                    token.invalidated_at = now
                retry_at = now + timedelta(seconds=self.settings.recovery_retry_seconds)
                if ((raw is None or token is not None)
                        and job.attempts < self.settings.recovery_max_attempts
                        and retry_at < job.created_at + timedelta(seconds=self.settings.recovery_max_age_seconds)):
                    transition(job, "c_pending" if raw is None else "pending", now, retry_at)
                    log.info("retry_scheduled job=%s attempt=%s", *lease)
                else:
                    transition(job, "failed", now)
            log.info("delivery_%s job=%s attempt=%s", result, *lease)

    def process(self, lease):
        prepared = self.prepare(lease)
        if prepared is None:
            log.info("job_ignored job=%s attempt=%s", *lease)
            return
        recipient, name, token = prepared
        message = message_for(self.service, recipient, name, token)
        if not self.start_send(lease, recipient, token):
            log.info("job_ignored job=%s attempt=%s", *lease)
            return
        try:
            self.service.provider.send(message)
        except CONFIRMED_FAILURE:
            result = "FALHA"
        except Exception:
            result = "INDETERMINADO"
        else:
            result = "SUCESSO"
        self.finish(lease, token, result)

    def batch(self, stop):
        self.reconcile()
        for _ in range(self.settings.recovery_batch_size):
            if stop.is_set():
                return
            with self.sessions.begin() as db:
                lease = recovery.reserve(db, include_confirmation=True,
                                         lease_seconds=self.settings.recovery_lease_seconds)
            if lease is None:
                return
            log.info("job_reserved job=%s attempt=%s resumed=%s", *lease, lease[1] > 1)
            try:
                self.process(lease)
            except Exception:
                # Do not serialize exceptions that could include message content.
                log.warning("job_interrupted job=%s attempt=%s", *lease)

    def cleanup(self):
        with self.sessions.begin() as db:
            recovery.cleanup(db, self.settings.recovery_cleanup_batch,
                             self.settings.recovery_job_retention_days)
        log.info("recovery_cleanup")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--once", action="store_true", help="Process one bounded batch")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    if not settings.recovery_worker_enabled:
        log.info("recovery_worker_disabled")
        return
    if (not settings.smtp_host or not settings.smtp_from_email
            or not 0 < settings.smtp_timeout_seconds <= settings.recovery_lease_seconds / 6
            or bool(settings.smtp_username) != bool(settings.smtp_password)
            or (settings.app_env == "production" and not settings.smtp_use_tls)):
        raise SystemExit("Configuração SMTP inválida para o worker de recuperação.")
    try:
        worker = Worker(EmailService(settings))
    except ValueError:
        raise SystemExit("Origem pública inválida para o worker de recuperação.") from None
    stop = Event()
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: stop.set())
    next_cleanup = monotonic()
    log.info("recovery_worker_started")
    try:
        while not stop.is_set():
            try:
                worker.batch(stop)
                if monotonic() >= next_cleanup:
                    worker.cleanup()
                    next_cleanup = monotonic() + settings.recovery_cleanup_seconds
            except Exception:
                log.warning("recovery_batch_interrupted")
                if args.once:
                    raise SystemExit(1) from None
            if args.once:
                break
            stop.wait(settings.recovery_poll_seconds)
    finally:
        log.info("recovery_worker_stopped")


if __name__ == "__main__":
    main()
