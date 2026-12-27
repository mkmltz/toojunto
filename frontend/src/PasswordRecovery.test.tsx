import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";

const token = "x".repeat(43);
const fetchMock = vi.fn();
const recoveryUrl = "/reset-password";

function start(path = "/login") {
  history.replaceState(null, "", path);
  return render(<StrictMode><App /></StrictMode>);
}

function enterEmail(value: string) {
  fireEvent.change(screen.getByLabelText("E-mail"), { target: { value } });
}

function enterPasswords(first: string, second = first) {
  fireEvent.change(screen.getByLabelText("Nova senha"), { target: { value: first } });
  fireEvent.change(screen.getByLabelText("Confirme a nova senha"), { target: { value: second } });
}

function submit(name: string) {
  fireEvent.submit(screen.getByRole("button", { name }).closest("form")!);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("US-066 · solicitação", () => {
  it("navega a partir do login e retorna com histórico público", async () => {
    start("/");
    fireEvent.click(screen.getByRole("link", { name: "Esqueci minha senha" }));
    expect(location.pathname).toBe("/forgot-password");
    expect(screen.getByRole("heading", { name: "Esqueceu sua senha?" })).toHaveFocus();
    fireEvent.click(screen.getByRole("link", { name: "Voltar para o login" }));
    expect(location.pathname).toBe("/login");
    expect(screen.getByRole("button", { name: "Entrar" })).toBeVisible();
    act(() => { history.pushState(null, "", "/cadastro"); window.dispatchEvent(new PopStateEvent("popstate")); });
    expect(screen.getByLabelText(/^nome/i)).toBeVisible();
  });

  it.each(["", "email-invalido"])("valida o e-mail '%s' no formulário", (email) => {
    start("/forgot-password");
    enterEmail(email);
    submit("Recuperar senha");
    expect(screen.getByRole("alert")).toHaveTextContent("Informe um e-mail válido.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("preserva a caixa, impede duplicidade e confirma de modo genérico", async () => {
    let finish!: (response: Response) => void;
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => { finish = resolve; }));
    start("/forgot-password");
    enterEmail("Pessoa@example.com");
    submit("Recuperar senha");
    submit("Recuperar senha");
    expect(screen.getByRole("status")).toHaveTextContent("Enviando");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ email: "Pessoa@example.com" });
    await act(async () => finish(Response.json({ message: "conteúdo arbitrário" }, { status: 202 })));
    expect(screen.getByRole("heading", { name: "Confira seu e-mail" })).toHaveFocus();
    expect(screen.getByText(/Se o e-mail informado estiver cadastrado/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Corrigir e-mail" }));
    expect(screen.getByLabelText("E-mail")).toHaveValue("Pessoa@example.com");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([[422, "Informe um e-mail válido."], [503, "Não foi possível concluir sua solicitação."]])(
    "traduz falha %s", async (status, text) => {
      fetchMock.mockResolvedValue(Response.json({ detail: "detalhes internos" }, { status }));
      start("/forgot-password");
      enterEmail("pessoa@example.com");
      submit("Recuperar senha");
      expect(await screen.findByRole("alert")).toHaveTextContent(text);
      expect(screen.queryByText("detalhes internos")).toBeNull();
    },
  );

  it("respeita Retry-After e permite nova tentativa após a espera", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue(Response.json({}, { status: 429, headers: { "Retry-After": "2" } }));
    start("/forgot-password");
    enterEmail("pessoa@example.com");
    await act(async () => submit("Recuperar senha"));
    const button = screen.getByRole("button", { name: "Recuperar senha" });
    expect(button).toBeDisabled();
    submit("Recuperar senha");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(button).toBeEnabled();
  });
});

describe("US-066 · redefinição", () => {
  it("retira o fragmento em StrictMode, encerra a sessão e retorna ao login após 204", async () => {
    localStorage.setItem("toojunto_access_token", "sessao-ficticia");
    localStorage.setItem("toojunto_selected_group_id", "77");
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    start(`${recoveryUrl}#token=${token}`);
    expect(location.hash).toBe("");
    expect(history.state).toBeNull();
    expect(Object.values(localStorage)).not.toContain(token);
    expect(sessionStorage.length).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    enterPasswords("senha-ficticia");
    submit("Alterar senha");
    expect(await screen.findByRole("heading", { name: "Senha alterada com sucesso!" })).toHaveFocus();
    const [[url, options]] = fetchMock.mock.calls;
    expect(url).toMatch(/\/auth\/password-reset$/);
    expect(options.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(options.body)).toEqual({ token, new_password: "senha-ficticia" });
    expect(localStorage.getItem("toojunto_access_token")).toBeNull();
    expect(localStorage.getItem("toojunto_selected_group_id")).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "Entrar" }));
    expect(location.pathname).toBe("/login");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["", "#token=", "#token=inválido", `#token=${token}&extra=1`])(
    "trata entrada ausente ou fragmento malformado", (fragment) => {
      start(recoveryUrl + fragment);
      expect(location.hash).toBe("");
      expect(screen.getByRole("heading", { name: "Link inválido ou expirado" })).toHaveFocus();
      fireEvent.click(screen.getByRole("link", { name: "Solicitar novo link" }));
      expect(location.pathname).toBe("/forgot-password");
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("abandona o token ao sair e exige reabrir o e-mail após refresh", () => {
    const view = start(recoveryUrl + "#token=" + token);
    expect(screen.getByLabelText("Nova senha")).toBeVisible();
    view.unmount();
    start(location.pathname);
    expect(screen.getByRole("heading", { name: "Link inválido ou expirado" })).toBeVisible();
  });

  it("volta e avança pelo histórico sem recuperar o fragmento removido", async () => {
    history.replaceState(null, "", "/login");
    history.pushState(null, "", recoveryUrl + "#token=" + token);
    render(<StrictMode><App /></StrictMode>);
    expect(screen.getByLabelText("Nova senha")).toBeVisible();
    fireEvent.click(screen.getByRole("link", { name: "Voltar para o login" }));
    act(() => history.back());
    expect(await screen.findByRole("heading", { name: "Link inválido ou expirado" })).toBeVisible();
    expect(location.hash).toBe("");
    act(() => history.forward());
    expect(await screen.findByRole("heading", { name: "Bem-vindo ao toojunto" })).toBeVisible();
  });

  it("valida senha e confirmação, e alterna a visibilidade de cada campo", () => {
    start(recoveryUrl + "#token=" + token);
    for (const invalid of ["", "a".repeat(7), "a".repeat(129)]) {
      enterPasswords(invalid);
      submit("Alterar senha");
      expect(screen.getByRole("alert")).toHaveTextContent("entre 8 e 128");
    }
    enterPasswords("a".repeat(128), "diferente");
    submit("Alterar senha");
    expect(screen.getByRole("alert")).toHaveTextContent("As senhas precisam ser iguais.");
    const field = screen.getByLabelText("Nova senha");
    expect(field).toHaveAttribute("autocomplete", "new-password");
    fireEvent.click(screen.getByRole("button", { name: "Mostrar senha", description: "Nova senha" }));
    expect(field).toHaveAttribute("type", "text");
    expect(screen.getByLabelText("Confirme a nova senha")).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: "Ocultar senha", description: "Nova senha" }));
    expect(field).toHaveAttribute("type", "password");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("trata 400 como link inválido e não reenvia", async () => {
    fetchMock.mockResolvedValue(Response.json({}, { status: 400 }));
    start(recoveryUrl + "#token=" + token);
    enterPasswords("abcdefgh");
    submit("Alterar senha");
    expect(await screen.findByRole("heading", { name: "Link inválido ou expirado" })).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("orienta após falha de comunicação sem presumir o resultado", async () => {
    fetchMock.mockRejectedValue(new Error("simulação local"));
    start(recoveryUrl + "#token=" + token);
    enterPasswords("a".repeat(128));
    submit("Alterar senha");
    expect(await screen.findByRole("alert")).toHaveTextContent("Tente entrar com a nova senha");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("impede submissões simultâneas e trata Retry-After no reset", async () => {
    let finish!: (response: Response) => void;
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => { finish = resolve; }));
    start(recoveryUrl + "#token=" + token);
    enterPasswords("abcdefgh");
    submit("Alterar senha");
    submit("Alterar senha");
    expect(screen.getByRole("status")).toHaveTextContent("Alterando senha");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => finish(Response.json({}, { status: 429, headers: { "Retry-After": "10" } })));
    expect(screen.getByRole("alert")).toHaveTextContent("Você realizou muitas tentativas");
    expect(screen.getByRole("button", { name: "Alterar senha" })).toBeDisabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
