import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InvitePage } from "./pages/InvitePage";
import type { ConvitePublico } from "./types/invites";

const conviteComCompensacao: ConvitePublico = {
  group_name: "Grupo de Amigos e Familiares com um nome muito extenso",
  manager_name: "GESTORA COM UM NOME COMPLETO BASTANTE EXTENSO",
  quota_value: "200.00",
  valor_premio: "1600.00",
  participant_limit: 8,
  quantidade_ciclos: 8,
  available_slots: 3,
  start_date: "2027-01-10",
  compensacao_modelo: "MODELO_B",
  compensacao_taxa_anual: "0.060000",
  compensacao_total: "44.38",
  valor_cota_ultimo_ciclo: "206.34",
  total_previsto_ultimo_contemplado: "1644.38",
  compensacao_somente_ultimo_ciclo: true,
};

const props = {
  aceite: null,
  recusa: null,
  carregando: false,
  processando: false,
  erro: "",
  autenticado: false,
  indisponivel: false,
  onEntrar: vi.fn(),
  onRecusar: vi.fn(),
  onAgoraNao: vi.fn(),
  onTentarNovamente: vi.fn(),
  onVerGrupo: vi.fn(),
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("US-048 — convite inteligente", () => {
  it("apresenta os valores oficiais e a compensação sem recalcular dados", () => {
    render(<InvitePage convite={conviteComCompensacao} {...props} />);

    const resumo = screen.getByRole("region", { name: "Resumo do grupo" });
    expect(within(resumo).getByText("R$ 200,00")).toBeInTheDocument();
    expect(within(resumo).getByText("R$ 206,34")).toBeInTheDocument();
    expect(within(resumo).getByText("R$ 1.600,00")).toBeInTheDocument();
    expect(within(resumo).getByText("R$ 1.644,38")).toBeInTheDocument();
    expect(within(resumo).getByText("8 / 8")).toBeInTheDocument();
    expect(within(resumo).getByText(/Taxa anual de 6%/)).toBeInTheDocument();
    expect(within(resumo).getByText(/R\$\s*44,38 de compensação total/)).toBeInTheDocument();
    expect(within(resumo).getByText(/diferença de centavos/)).toBeInTheDocument();
  });

  it("oculta todos os valores e textos adicionais para grupo sem compensação", () => {
    const semCompensacao: ConvitePublico = {
      ...conviteComCompensacao,
      compensacao_modelo: "SEM_COMPENSACAO",
      compensacao_taxa_anual: null,
      compensacao_total: "0.00",
      valor_cota_ultimo_ciclo: "200.00",
      total_previsto_ultimo_contemplado: "1600.00",
      compensacao_somente_ultimo_ciclo: false,
    };
    render(<InvitePage convite={semCompensacao} {...props} />);

    expect(screen.queryByText("Cota prevista no último ciclo")).not.toBeInTheDocument();
    expect(screen.queryByText("Prêmio de referência no último ciclo")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Compensação do último ciclo")).not.toBeInTheDocument();
    expect(screen.queryByText("Por que o último recebe mais?")).not.toBeInTheDocument();
  });

  it("mantém o FAQ nativo recolhido e permite expansão por teclado ou clique", () => {
    render(<InvitePage convite={conviteComCompensacao} {...props} />);

    const pergunta = screen.getByText("Preciso pagar quando for minha vez de receber?");
    const details = pergunta.closest("details");
    expect(details).not.toHaveAttribute("open");
    fireEvent.click(pergunta);
    expect(details).toHaveAttribute("open");
    expect(screen.getByText("Não. Quem recebe não precisa pagar sua própria cota.")).toBeInTheDocument();
  });

  it("preserva ações distintas para visitante e usuário autenticado", () => {
    const { rerender } = render(<InvitePage convite={conviteComCompensacao} {...props} />);
    expect(screen.getByRole("button", { name: "Entrar para aceitar ou recusar" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Não quero participar" })).not.toBeInTheDocument();

    rerender(<InvitePage convite={conviteComCompensacao} {...props} autenticado />);
    expect(screen.getByRole("button", { name: "Aceitar convite" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Não quero participar" })).toBeInTheDocument();
    expect(screen.getByText(/recusa será definitiva/)).toBeInTheDocument();
  });

  it.each([320, 360, 390, 430, 1024])("renderiza conteúdo completo na largura de %ipx", (largura) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: largura });
    render(<InvitePage convite={conviteComCompensacao} {...props} />);

    expect(screen.getByText(conviteComCompensacao.group_name)).toBeInTheDocument();
    expect(screen.getByText("Gestora Com Um Nome Completo Bastante Extenso")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Como funciona?" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Dúvidas frequentes" })).toBeInTheDocument();
  });
});
