import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { ApiError, redefinirSenha, solicitarRecuperacao } from "../services/auth";
import { PasswordField } from "../components/PasswordField";

export type RecoveryPath = "/forgot-password" | "/reset-password" | "/login";

export function followAuthLink(event: MouseEvent<HTMLAnchorElement>, navigate: () => void) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigate();
}


function retryDelay(value: string | null | undefined) {
  if (!value) return 0;
  if (/^\d+$/.test(value.trim())) return Math.min(Number(value) * 1000, 2_147_483_647);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0;
}

type Stage = "form" | "accepted" | "invalid" | "success";

export function PasswordRecoveryPage({ reset, token, navigate, clearToken, onSuccess }: {
  reset: boolean;
  token: string | null;
  navigate: (path: RecoveryPath) => void;
  clearToken: () => void;
  onSuccess: () => void;
}) {
  const [stage, setStage] = useState<Stage>("form");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retryAt, setRetryAt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const request = useRef<AbortController | null>(null);
  const screen = reset && !token && stage === "form" ? "invalid" : stage;
  useEffect(() => { heading.current?.focus(); }, [screen]);
  useEffect(() => () => { request.current?.abort(); request.current = null; }, []);
  useEffect(() => {
    if (!retryAt) return;
    const remaining = retryAt - Date.now();
    const timer = window.setTimeout(() => {
      if (retryAt <= Date.now()) setRetryAt(0);
    }, Math.min(Math.max(0, remaining), 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [retryAt]);

  const titles = {
    form: reset ? "Crie sua nova senha" : "Esqueceu sua senha?",
    accepted: "Confira seu e-mail",
    invalid: "Link inválido ou expirado",
    success: "Senha alterada com sucesso!",
  };

  function link(path: RecoveryPath, text: string, className = "auth-link") {
    return <a href={path} className={className} onClick={(event) =>
      followAuthLink(event, () => navigate(path))}>{text}</a>;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || retryAt > Date.now()) return;
    setError("");
    if (!reset && !form.current?.checkValidity()) {
      setError("Informe um e-mail válido.");
      form.current?.querySelector("input")?.focus();
      return;
    }
    const length = Array.from(password).length;
    if (reset && (length < 8 || length > 128)) {
      setError("A senha deve ter entre 8 e 128 caracteres.");
      form.current?.querySelector("input")?.focus();
      return;
    }
    if (reset && password !== confirmation) {
      setError("As senhas precisam ser iguais.");
      form.current?.querySelector<HTMLInputElement>("#confirm-password")?.focus();
      return;
    }
    if (reset && !token) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      if (reset && token) {
        await redefinirSenha(token, password, controller.signal);
        if (controller.signal.aborted) return;
        setPassword("");
        setConfirmation("");
        setStage("success");
        onSuccess();
        clearToken();
      } else {
        await solicitarRecuperacao(email.trim(), controller.signal);
        if (!controller.signal.aborted) setStage("accepted");
      }
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure instanceof ApiError && failure.status === 429) {
        setRetryAt(Date.now() + retryDelay(failure.retryAfter));
        setError(reset
          ? "Você realizou muitas tentativas. Aguarde alguns minutos e tente novamente."
          : "Você realizou muitas solicitações. Aguarde alguns minutos e tente novamente.");
      } else if (failure instanceof ApiError && failure.status === 422) {
        setError(reset ? "A senha deve ter entre 8 e 128 caracteres." : "Informe um e-mail válido.");
      } else if (failure instanceof ApiError && failure.status === 400 && reset) {
        setPassword("");
        setConfirmation("");
        setStage("invalid");
        clearToken();
      } else if (reset) {
        setError("Não foi possível concluir a alteração. Tente entrar com a nova senha. Se precisar, tente novamente em instantes ou solicite outro link.");
      } else {
        setError("Não foi possível concluir sua solicitação. Tente novamente em instantes.");
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  return <div className="auth-screen recovery-screen">
    <div className="auth-heading"><h1 ref={heading} tabIndex={-1}>{titles[screen]}</h1></div>
    {screen === "form" ? <form className="card" noValidate ref={form} onSubmit={submit}>
      {reset ? <>
        <p id="password-policy">A senha deve ter pelo menos 8 caracteres.</p>
        <PasswordField id="new-password" name="new-password" label="Nova senha" value={password}
          onChange={(event) => setPassword(event.target.value)} autoComplete="new-password"
          aria-describedby="password-policy" required />
        <PasswordField id="confirm-password" name="confirm-password" label="Confirme a nova senha"
          value={confirmation} onChange={(event) => setConfirmation(event.target.value)}
          autoComplete="new-password" aria-describedby="password-policy" required />
      </> : <>
        <p>Não se preocupe! Informe seu e-mail para recuperar o acesso à sua conta.</p>
        <label htmlFor="recovery-email">E-mail</label>
        <input id="recovery-email" name="email" type="email" autoComplete="email"
          placeholder="Seu e-mail cadastrado" required value={email}
          onChange={(event) => setEmail(event.target.value)} />
      </>}
      {error && <p className="alert error recovery-feedback" role="alert">{error}</p>}
      {busy && <p className="recovery-feedback" role="status">{reset ? "Alterando senha…" : "Enviando solicitação…"}</p>}
      <button className="btn btn-primary" disabled={busy || retryAt > Date.now()}>
        {reset ? "Alterar senha" : "Recuperar senha"}
      </button>
      {link("/login", "Voltar para o login")}
    </form> : <div className="card">
      {screen === "accepted" && <>
        <p>Se o e-mail informado estiver cadastrado, você receberá um link para criar uma nova senha.</p>
        <p>Verifique também sua caixa de spam ou lixo eletrônico.</p>
        <p>O link será válido por 30 minutos após a emissão.</p>
        {link("/login", "Voltar para o login", "btn btn-primary")}
        <button type="button" className="auth-link" onClick={() => setStage("form")}>Corrigir e-mail</button>
      </>}
      {screen === "invalid" && <>
        <p>Solicite um novo link para recuperar o acesso à sua conta.</p>
        {!token && <p>Se você já recebeu um e-mail, pode reabrir o link por lá.</p>}
        {link("/forgot-password", "Solicitar novo link", "btn btn-primary")}
        {link("/login", "Voltar para o login")}
      </>}
      {screen === "success" && <>
        <p>Pronto! Você já pode entrar no toojunto utilizando sua nova senha.</p>
        {link("/login", "Entrar", "btn btn-primary")}
      </>}
    </div>}
  </div>;
}
