import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LandingSite, resolveLandingConfig } from "./LandingSite";

describe("TASK-063 — landing page oficial", () => {
  afterEach(cleanup);
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, "", "/");
    vi.stubGlobal("fetch", vi.fn());
  });

  it("renderiza o conteúdo homologado e as 12 dúvidas sem referência pública a MVP", async () => {
    render(<LandingSite />);
    expect(await screen.findByRole("heading", { name: /Você reúne as pessoas/ })).toBeInTheDocument();
    expect(screen.getByText("R$ 2.000,00")).toBeInTheDocument();
    expect(screen.getAllByText(/R\$ 1\.800,00/).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("group")).toHaveLength(12);
    expect(document.body).not.toHaveTextContent(/MVP/i);
  });

  it("abre e recolhe uma resposta do FAQ", async () => {
    render(<LandingSite />);
    const pergunta = await screen.findByText("O que é o toojunto?");
    const details = pergunta.closest("details")!;
    expect(details).not.toHaveAttribute("open");
    fireEvent.click(pergunta);
    expect(details).toHaveAttribute("open");
    fireEvent.click(pergunta);
    expect(details).not.toHaveAttribute("open");
  });

  it("apresenta taxas, totais, fontes e ressalvas do comparativo homologado", async () => {
    const { container } = render(<LandingSite />);
    await screen.findByRole("heading", { name: "Quanto custa a antecipação?" });
    expect(screen.getByText("Sem juros bancários · 9 contribuições somam até R$ 1.804,94")).toBeInTheDocument();
    expect(screen.getByText("1,95% ao mês · total R$ 1.980,02")).toBeInTheDocument();
    expect(screen.getByText("3,58% ao mês · total R$ 2.137,29")).toBeInTheDocument();
    expect(screen.queryByText(/3,70% ao mês/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Nubank" })).toHaveAttribute("href", "https://nubank.com.br/nu/emprestimos/pessoal");
    expect(screen.getByRole("link", { name: "Banco PAN" })).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.queryByText("Mercado Pago")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Mercado Pago" })).not.toBeInTheDocument();
    expect(Array.from(container.querySelectorAll<HTMLElement>(".compare-track span")).map((bar) => bar.style.width)).toEqual(["1.46%", "53.37%", "100%"]);
    expect(screen.getByText(/Não são ofertas nem taxas vigentes ou garantidas/)).toBeInTheDocument();
    expect(screen.getByText(/corresponde à compensação proporcional do último contemplado, não a juros bancários/)).toBeInTheDocument();
  });

  it("mantém os CTAs no site durante o pré-lançamento", async () => {
    render(<LandingSite config={{ mode: "prelaunch", appUrl: "https://app.toojunto.com.br" }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Entrar" }));
    expect(screen.getByRole("status")).toHaveTextContent("O aplicativo estará disponível em breve");
    expect(window.location.pathname).toBe("/");
  });

  it("aceita somente o domínio de produção aprovado no modo comercial", () => {
    expect(resolveLandingConfig({ VITE_LANDING_MODE: "production", VITE_LANDING_APP_URL: "https://app.toojunto.com.br/" })).toEqual({
      mode: "production",
      appUrl: "https://app.toojunto.com.br",
    });
    expect(() => resolveLandingConfig({ VITE_LANDING_MODE: "production", VITE_LANDING_APP_URL: "https://toojunto.com" })).toThrow(/app\.toojunto\.com\.br/);
  });

  it("navega pelo menu e alterna a demonstração acessível do gestor", async () => {
    render(<LandingSite />);
    const nav = await screen.findByRole("navigation", { name: "Navegação principal" });
    expect(within(nav).getByRole("link", { name: "Como funciona" })).toHaveAttribute("href", "#como-funciona");
    expect(screen.getByText("Cota do ciclo")).toBeInTheDocument();
    expect(screen.getByText("R$ 200")).toBeInTheDocument();
    expect(screen.getByText("3 de 5")).toBeInTheDocument();
    expect(screen.getByText("Ana Souza")).toBeInTheDocument();
    expect(screen.getByText("Pedro Lima")).toBeInTheDocument();
    expect(screen.getByText("Mariana Costa")).toBeInTheDocument();
    expect(screen.getByText("Lucas Santos")).toBeInTheDocument();
    expect(screen.getByText("Júlia Almeida")).toBeInTheDocument();
    expect(screen.getByLabelText("60% dos pagamentos confirmados")).toBeInTheDocument();

    const lembretes = screen.getByRole("tab", { name: "Lembretes" });
    fireEvent.click(lembretes);
    expect(lembretes).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Faltam 5 dias para pagamento");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Pagamento deve ser efetuado hoje");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Se houver rejeição, o acompanhamento retorna");

    const ciclos = screen.getByRole("tab", { name: "Ciclos" });
    fireEvent.keyDown(lembretes, { key: "ArrowRight" });
    expect(ciclos).toHaveFocus();
    expect(ciclos).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Participantes6");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Ciclo atual2 de 6");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("1º ciclo — Ana (gestora)");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("4º a 6º ciclo");
  });
});
