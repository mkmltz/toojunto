import type { CadastroDados, ChavePixAtualizacao, ChavePixResposta, LoginDados, TokenResposta, Usuario } from "../types/auth";
import { resolveApiUrl } from "../../api-url";

const API_URL = resolveApiUrl({
  configuredUrl: import.meta.env.VITE_API_URL,
  development: import.meta.env.DEV,
});
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly detail?: unknown,
    public readonly retryAfter?: string | null,
  ) { super(message); }
}

export async function requisicao<T>(caminho: string, opcoes: RequestInit = {}, statusEsperado?: number): Promise<T> {
  const resposta = await fetch(`${API_URL}${caminho}`, { ...opcoes, headers: { "Content-Type": "application/json", ...opcoes.headers } });
  if (resposta.ok && statusEsperado !== undefined && resposta.status !== statusEsperado) {
    throw new ApiError(resposta.status, "Resposta inesperada.");
  }
  if (resposta.status === 204) return undefined as T;
  const corpo = await resposta.json().catch(() => null);
  if (!resposta.ok) throw new ApiError(
    resposta.status,
    typeof corpo?.detail === "string"
      ? corpo.detail
      : "Não foi possível concluir esta ação.",
    corpo?.detail,
    resposta.headers?.get?.("Retry-After"),
  );
  return corpo as T;
}
export const fazerLogin = (dados: LoginDados) => requisicao<TokenResposta>("/auth/login", { method: "POST", body: JSON.stringify(dados) });
export const solicitarRecuperacao = (email: string, signal: AbortSignal) =>
  requisicao<{ message: string }>("/auth/password-recovery", {
    method: "POST", body: JSON.stringify({ email }), signal,
  }, 202);
export const redefinirSenha = (token: string, new_password: string, signal: AbortSignal) =>
  requisicao<void>("/auth/password-reset", {
    method: "POST", body: JSON.stringify({ token, new_password }), signal, referrerPolicy: "no-referrer",
  }, 204);
export const cadastrarUsuario = (dados: CadastroDados) => requisicao<Usuario>("/auth/register", { method: "POST", body: JSON.stringify(dados) });
export const buscarUsuarioAtual = (token: string) => requisicao<Usuario>("/auth/me", { headers: { Authorization: `Bearer ${token}` } });
export const buscarChavePix = (token: string) => requisicao<ChavePixResposta>("/auth/me/pix", { headers: { Authorization: `Bearer ${token}` } });
export const atualizarChavePix = (dados: ChavePixAtualizacao, token: string) => requisicao<ChavePixResposta>("/auth/me/pix", { method: "PUT", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(dados) });
