"""Transactional account email, separate from the financial notifications."""

from html import escape

from ..auth.recovery import recovery_link


RECOVERY = "PASSWORD_RESET"
COMPLETED = "PASSWORD_RESET_COMPLETED"
ORIGINS = {
    "development": {"http://localhost:5173"},
    "production": {"https://www.toojunto.com", "https://app.toojunto.com.br"},
}


def application_origin(settings):
    url = settings.public_app_url
    if not url or url.rstrip("/") not in ORIGINS[settings.app_env]:
        raise ValueError("PUBLIC_APP_URL inválida para recuperação de senha")
    return url.rstrip("/")


def message_for(service, recipient, name, token=None):
    origin = application_origin(service.settings)
    signature = "\n\nEquipe toojunto\nA vez de cada um."
    action = ""
    action_html = ""
    if token is None:
        subject = "Sua senha foi alterada | toojunto"
        body = (
            "A senha da sua conta no toojunto foi alterada com sucesso.\n\n"
            "Se você não realizou essa alteração, utilize a recuperação de senha "
            "para proteger sua conta.\n\nSuas sessões anteriores foram encerradas."
        )
        after_action = ""
    else:
        subject = "Recuperação de senha | toojunto"
        body = (
            "Recebemos uma solicitação para criar uma nova senha para sua conta no toojunto.\n\n"
            "Para continuar, clique no botão abaixo."
        )
        after_action = (
            "\n\n"
            "Este link é válido por 30 minutos e pode ser utilizado apenas uma vez.\n\n"
            "Se você não solicitou a recuperação de senha, basta ignorar este e-mail."
        )
        link = recovery_link(origin, token)
        action = f"\n\nCriar nova senha: {link}"
        action_html = (
            f'<p><a href="{escape(link, quote=True)}" '
            'style="display:inline-block;background:#0F3D25;color:#fff;padding:12px 18px;'
            'border-radius:8px;text-decoration:none;font-weight:bold">Criar nova senha</a></p>'
        )
    message = service.construir_mensagem(
        destinatario=recipient, assunto=subject, titulo=f"Olá, {name}!",
        mensagem=body,
    )
    message.get_body(preferencelist=("plain",)).set_content(
        f"Olá, {name}!\n\n{body}{action}{after_action}{signature}"
    )
    body_html = escape(body).replace("\n", "<br>")
    footer_html = escape(after_action + signature).strip().replace("\n", "<br>")
    message.get_body(preferencelist=("html",)).set_content(f"""<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;background:#f4f7f3;color:#0F3D25;font:16px/1.5 Arial,sans-serif">
  <main style="max-width:560px;margin:0 auto;padding:24px;background:white">
    <img alt="toojunto" width="156" src="{escape(origin, quote=True)}/brand/toojunto-logo.svg">
    <h1 style="font-size:24px">Olá, {escape(name)}!</h1>
    <p>{body_html}</p>
    {action_html}
    <p>{footer_html}</p>
  </main>
</body></html>""", subtype="html")
    return message
