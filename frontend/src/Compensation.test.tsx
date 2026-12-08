import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GroupForm } from "./components/GroupForm";
import { InvitePage } from "./pages/InvitePage";
import type { SimulacaoCompensacao } from "./types/groups";

afterEach(cleanup);

const simulacao = (participantes: number, valorCota = "100.00"): SimulacaoCompensacao => ({
  valor_cota: valorCota,
  quantidade_participantes: participantes,
  quantidade_ciclos: participantes,
  compensacao_modelo: "MODELO_B",
  compensacao_taxa_anual: "0.060000",
  compensacao_total: "22.19",
  valor_cota_ultimo_ciclo: "102.47",
  valor_previsto_pagador_ultimo_ciclo: "102.47",
  valor_premio: `${participantes * Number(valorCota)}.00`,
  total_previsto_ultimo_contemplado: `${participantes * Number(valorCota) + 22.19}`,
  total_efetivamente_transferido_ultimo_ciclo: `${(participantes - 1) * Number(valorCota) + 22.19}`,
  compensacao_somente_ultimo_ciclo: true,
});

describe("US-046 — ajustes finais de compensação", () => {
  it.each([2, 8, 10, 12])("consulta a API e identifica os ciclos para %i participantes", async (participantes) => {
    const onSimular = vi.fn().mockResolvedValue(simulacao(participantes));
    render(<GroupForm carregando={false} dadosIniciais={{ nome: "Amigos", valor_cota: "100.00", quantidade_participantes: participantes, data_inicio: "2026-12-01" }} textoBotao="Criar grupo" textoCarregando="Criando..." onEnviar={vi.fn()} onSimularCompensacao={onSimular} />);

    expect(await screen.findByRole("heading", { name: "Como ficam as cotas e os prêmios" })).toBeInTheDocument();
    expect(onSimular).toHaveBeenCalledWith({ valor_cota: "100.00", quantidade_participantes: participantes });
    expect(screen.getByText(`Cota por ciclo (1 a ${participantes - 1})`)).toBeInTheDocument();
    expect(screen.getByText(`Cota do ciclo ${participantes}`)).toBeInTheDocument();
    expect(screen.getByText(`Valor do prêmio no ciclo ${participantes}`)).toBeInTheDocument();
    expect(screen.getByText("Em todos os ciclos, quem recebe o prêmio não precisa pagar sua própria cota. No último ciclo, o prêmio terá um valor adicional como compensação pela espera.")).toBeInTheDocument();
  });

  it("aceita a cota máxima e usa exclusivamente os valores da API", async () => {
    const resposta = { ...simulacao(12, "1000.00"), valor_cota_ultimo_ciclo: "1029.68", valor_premio: "12000.00", total_previsto_ultimo_contemplado: "12326.53", total_efetivamente_transferido_ultimo_ciclo: "11326.53" };
    render(<GroupForm carregando={false} dadosIniciais={{ nome: "Amigos", valor_cota: "1000.00", quantidade_participantes: 12, data_inicio: "2026-12-01" }} textoBotao="Criar grupo" textoCarregando="Criando..." onEnviar={vi.fn()} onSimularCompensacao={vi.fn().mockResolvedValue(resposta)} />);

    expect(await screen.findByText(/R\$\s*12\.326,53/)).toBeInTheDocument();
    expect(screen.getByLabelText("Valor por ciclo (R$) *")).toHaveAttribute("max", "1000");
  });

  it("informa falha de comunicação sem inventar valores", async () => {
    render(<GroupForm carregando={false} dadosIniciais={{ nome: "Amigos", valor_cota: "100.00", quantidade_participantes: 10, data_inicio: "2026-12-01" }} textoBotao="Criar grupo" textoCarregando="Criando..." onEnviar={vi.fn()} onSimularCompensacao={vi.fn().mockRejectedValue(new Error("offline"))} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível calcular a previsão agora");
    expect(screen.queryByRole("heading", { name: "Como ficam as cotas e os prêmios" })).not.toBeInTheDocument();
  });

  it("informa a regra antes do aceite somente quando o convite identifica Modelo B", () => {
    const convite = { group_name: "Amigos", manager_name: "Ana", quota_value: "200.00", valor_premio: "1600.00", participant_limit: 8, quantidade_ciclos: 8, available_slots: 3, start_date: "2026-12-01", compensacao_modelo: "MODELO_B", compensacao_taxa_anual: "0.060000", compensacao_total: "44.38", valor_cota_ultimo_ciclo: "206.34", total_previsto_ultimo_contemplado: "1644.38", compensacao_somente_ultimo_ciclo: true };
    const props = { aceite: null, recusa: null, carregando: false, processando: false, erro: "", autenticado: true, indisponivel: false, onEntrar: vi.fn(), onRecusar: vi.fn(), onAgoraNao: vi.fn(), onTentarNovamente: vi.fn(), onVerGrupo: vi.fn() };
    const { rerender } = render(<InvitePage convite={convite} {...props} />);

    expect(screen.getByLabelText("Compensação do último ciclo")).toHaveTextContent("Taxa anual de 6%");
    rerender(<InvitePage convite={{ ...convite, compensacao_modelo: "SEM_COMPENSACAO", compensacao_taxa_anual: null, compensacao_total: "0.00", valor_cota_ultimo_ciclo: "200.00", total_previsto_ultimo_contemplado: "1600.00", compensacao_somente_ultimo_ciclo: false }} {...props} />);
    expect(screen.queryByLabelText("Compensação do último ciclo")).not.toBeInTheDocument();
  });
});
