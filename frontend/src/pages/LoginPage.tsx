import { useState, type FormEvent } from "react";
import { PasswordField } from "../components/PasswordField";
import { followAuthLink } from "./PasswordRecoveryPage";

export function LoginPage({ aviso, carregando, onCadastrar, onEntrar, onVoltarConvite, onRecuperarSenha }: {
  aviso?: string;
  carregando: boolean;
  onCadastrar: () => void;
  onEntrar: (email: string, senha: string) => Promise<void>;
  onVoltarConvite?: () => void;
  onRecuperarSenha?: () => void;
}) {
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    setErro("");
    try {
      await onEntrar(email, senha);
    } catch (error) {
      setErro(error instanceof Error ? error.message : "Não foi possível entrar.");
    }
  }

  return <div className="auth-screen">
    {onVoltarConvite && <button className="back" type="button" onClick={onVoltarConvite}>← Voltar para o convite</button>}
    <div className="auth-brand">
      <h1>Bem-vindo ao toojunto</h1>
      <p className="subtitle">Seu grupo, organizado e transparente.</p>
    </div>
    <form className="card" onSubmit={enviar}>
      {aviso && <p className="alert success" role="status">{aviso}</p>}
      {erro && <p className="alert error" role="alert">{erro}</p>}
      <label htmlFor="login-email">E-mail</label>
      <input id="login-email" type="email" autoComplete="email" placeholder="seu@email.com"
        value={email} onChange={(evento) => setEmail(evento.target.value)} required />
      <PasswordField id="login-senha" name="login-senha" label="Senha" value={senha}
        onChange={(event) => setSenha(event.target.value)} autoComplete="current-password" required />
      <a className="auth-link login-recovery-link" href="/forgot-password" onClick={(event) => {
        if (onRecuperarSenha) followAuthLink(event, onRecuperarSenha);
      }}>Esqueci minha senha</a>
      <button className="btn btn-primary" type="submit" disabled={carregando}>{carregando ? "Entrando..." : "Entrar"}</button>
      <button className="btn btn-secondary" type="button" onClick={onCadastrar}>Criar minha conta</button>
    </form>
    <p className="center small">toojunto MVP 1.0</p>
  </div>;
}
