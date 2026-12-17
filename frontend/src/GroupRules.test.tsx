import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GroupDetailsPage } from "./pages/GroupDetailsPage";
import type { GrupoDetalhe } from "./types/groups";

const acoes = {
  onVoltar: vi.fn(), onEditar: vi.fn(), onCancelar: vi.fn(), onObterConvite: vi.fn(),
  onPrepararSorteio: vi.fn(), onRealizarSorteio: vi.fn(), onSessaoExpirada: vi.fn(),
};

function grupo(sobrescritas: Partial<GrupoDetalhe> = {}): GrupoDetalhe {
  return {
    id: 1, nome: "Grupo Transparente", gestor_id: 1, gestor_nome: "Ana Souza", papel: "GESTOR",
    valor_cota: "200.00", valor_premio: "1600.00", quantidade_participantes: 8, quantidade_ciclos: 8,
    compensacao_modelo: "MODELO_B", compensacao_taxa_anual: "0.060000", compensacao_total: "44.38",
    valor_cota_ultimo_ciclo: "206.34", valor_previsto_pagador_ultimo_ciclo: "206.34",
    total_previsto_ultimo_contemplado: "1644.38", total_efetivamente_transferido_ultimo_ciclo: "1444.38",
    compensacao_somente_ultimo_ciclo: true, data_inicio: "2027-01-10", status: "RASCUNHO",
    created_at: "2026-12-08T10:00:00", vagas_disponiveis: 6,
    formacao: { quantidade_atual: 2, limite: 8, vagas_disponiveis: 6, participantes: [
      { nome: "Ana Souza", papel: "GESTOR" }, { nome: "Bruno Lima", papel: "PARTICIPANTE" },
    ] },
    ...sobrescritas,
  } as GrupoDetalhe;
}

function renderizar(dados = grupo()) {
  return render(<GroupDetailsPage nomeUsuario="Ana Souza" usuarioId={1} grupo={dados} aviso="" carregando={false} {...acoes} />);
}

describe("US-049 — transparência das regras", () => {
  beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); vi.stubGlobal("fetch", vi.fn()); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it.each(["RASCUNHO", "SORTEIO", "ATIVO", "ENCERRADO"])("disponibiliza as regras no estado %s", (status) => {
    renderizar(grupo({ status, papel: status === "ATIVO" ? "PARTICIPANTE" : "GESTOR" }));
    expect(screen.getByRole("button", { name: "Regras do grupo" })).toBeInTheDocument();
  });

  it("mantém a seção recolhida e permite abrir e fechar com um botão acessível", () => {
    renderizar();
    const botao = screen.getByRole("button", { name: "Regras do grupo" });
    const conteudo = document.getElementById("regras-grupo")!;
    expect(botao).toHaveAttribute("aria-expanded", "false");
    expect(botao).toHaveAttribute("aria-controls", "regras-grupo");
    expect(conteudo).toHaveAttribute("hidden");
    botao.focus();
    expect(botao).toHaveFocus();
    fireEvent.click(botao);
    expect(botao).toHaveAttribute("aria-expanded", "true");
    expect(conteudo).not.toHaveAttribute("hidden");
    fireEvent.click(botao);
    expect(botao).toHaveAttribute("aria-expanded", "false");
  });

  it("apresenta as sete regras aprovadas para grupos Modelo B", () => {
    renderizar();
    fireEvent.click(screen.getByRole("button", { name: "Regras do grupo" }));
    const regras = within(document.getElementById("regras-grupo")!);
    expect(regras.getAllByRole("term")).toHaveLength(7);
    expect(regras.getByText("Participação")).toBeInTheDocument();
    expect(regras.getByText("Sorteio")).toBeInTheDocument();
    expect(regras.getByText("Pagamento das cotas")).toBeInTheDocument();
    expect(regras.getByText("Prazo de pagamento")).toBeInTheDocument();
    expect(regras.getByText("Compensação financeira")).toBeInTheDocument();
    expect(regras.getByText("Transferências via Pix")).toBeInTheDocument();
    expect(regras.getByText("Pagamentos pendentes")).toBeInTheDocument();
    expect(regras.getByText("O pagamento deve ser efetuado até a data prevista do ciclo. O toojunto envia lembretes diários a partir de cinco dias antes do vencimento. Após a data prevista, pagamentos pendentes são considerados atrasados.")).toBeInTheDocument();
  });

  it("oculta somente a compensação em grupos legados sem compensação", () => {
    renderizar(grupo({ compensacao_modelo: "SEM_COMPENSACAO", compensacao_taxa_anual: null, compensacao_total: "0.00", compensacao_somente_ultimo_ciclo: false }));
    fireEvent.click(screen.getByRole("button", { name: "Regras do grupo" }));
    const regras = within(document.getElementById("regras-grupo")!);
    expect(regras.getAllByRole("term")).toHaveLength(6);
    expect(regras.queryByText("Compensação financeira")).not.toBeInTheDocument();
    expect(regras.getByText("Pagamentos pendentes")).toBeInTheDocument();
  });

  it("não faz chamadas adicionais ao Backend ao consultar as regras", () => {
    renderizar();
    fireEvent.click(screen.getByRole("button", { name: "Regras do grupo" }));
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([320, 360, 390, 430, 1024])("mantém o conteúdo disponível na largura de %ipx", (largura) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: largura });
    renderizar();
    fireEvent.click(screen.getByRole("button", { name: "Regras do grupo" }));
    expect(screen.getByText("Transferências via Pix")).toBeInTheDocument();
    expect(document.querySelector(".group-rules-list")).toBeInTheDocument();
  });
});
