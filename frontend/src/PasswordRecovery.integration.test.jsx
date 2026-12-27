import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { transferableAbortController } from "node:util";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React, { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";

const suite = import.meta.env.VITE_RUN_RECOVERY_INTEGRATION === "1" ? describe : describe.skip;
const capture = `
import re
import sys
from threading import Event
from sqlalchemy import text
from app.config import settings
from app.db import engine
from app.email.service import EmailService
from app.jobs.password_recovery import Worker

assert engine.url.host in {"localhost", "127.0.0.1"}
with engine.connect() as db:
    assert db.scalar(text("select current_schema()")).startswith("be066_validation_")

class Capture:
    def send(self, message):
        if message["To"] == sys.argv[1] and message["Subject"] == "Recuperação de senha | toojunto":
            body = message.get_body(preferencelist=("plain",)).get_content()
            self.token = re.search(r"#token=([A-Za-z0-9_-]{43})", body).group(1)

provider = Capture()
options = settings.model_copy(update={
    "public_app_url": "http://localhost:5173",
    "smtp_from_email": "fixture@example.com",
})
Worker(EmailService(options, provider)).batch(Event())
sys.stdout.write(provider.token)
`;

suite("US-066 · recuperação com API, PostgreSQL e worker reais", () => {
  afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

  it("abre o link capturado pelo provedor fake e entra com a nova senha", async () => {
    // Node fetch requires a native signal rather than jsdom's implementation.
    vi.stubGlobal("AbortController", transferableAbortController().constructor);
    const origin = import.meta.env.VITE_API_URL;
    expect(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)).toBe(true);
    const email = `fe066-${crypto.randomUUID()}@example.com`;
    const oldPassword = "senha-anterior-ficticia";
    const newPassword = "senha-nova-ficticia";
    const post = (path, data) => fetch(origin + path, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    });
    expect((await post("/auth/register", {
      nome: "Pessoa de teste", email, telefone: "71999990000", senha: oldPassword,
    })).status).toBe(201);
    const loggedIn = await post("/auth/login", { email, senha: oldPassword });
    expect(loggedIn.status).toBe(200);
    const previousSession = (await loggedIn.json()).access_token;
    history.replaceState(null, "", "/forgot-password");
    const application = render(<StrictMode><App /></StrictMode>);
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: email } });
    fireEvent.click(screen.getByRole("button", { name: "Recuperar senha" }));
    await screen.findByRole("heading", { name: "Confira seu e-mail" });
    application.unmount();

    // The child process returns the synthetic account's token only to memory.
    const token = execFileSync("python", ["-c", capture, email], {
      cwd: resolve(process.cwd(), "../backend"), encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"], timeout: 20_000,
    }).trim();
    expect(/^[A-Za-z0-9_-]{43}$/.test(token)).toBe(true);
    localStorage.setItem("toojunto_access_token", previousSession);
    history.replaceState(null, "", `/reset-password#token=${token}`);
    render(<StrictMode><App /></StrictMode>);
    expect(location.hash).toBe("");
    for (const label of ["Nova senha", "Confirme a nova senha"]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: newPassword } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Alterar senha" }));
    await screen.findByRole("heading", { name: "Senha alterada com sucesso!" });
    expect(localStorage.getItem("toojunto_access_token")).toBeNull();
    expect((await fetch(origin + "/auth/me", {
      headers: { Authorization: `Bearer ${previousSession}` },
    })).status).toBe(401);
    expect((await post("/auth/login", { email, senha: oldPassword })).status).toBe(401);
    fireEvent.click(screen.getByRole("link", { name: "Entrar" }));
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: email } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: newPassword } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    await screen.findByRole("heading", { name: "Nenhum grupo em acompanhamento" });
  }, 30_000);
});
