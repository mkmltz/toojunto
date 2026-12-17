import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GroupList } from "./components/GroupList";
import { PersonalPaymentSummary } from "./components/PersonalPaymentSummary";
import type { GrupoLista, SituacaoObrigacao } from "./types/groups";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const base = {
  situacao_recebimento: "PROXIMO" as const,
  valor_obrigacao_atual: "200.00",
  prazo_obrigacao_atual: "2027-01-02",
  dias_ate_prazo_obrigacao_atual: 6,
  alerta_prazo_obrigacao_atual: false,
  situacao_obrigacao_atual: "PENDENTE" as SituacaoObrigacao,
  status_registro_obrigacao_atual: null,
};

const grupo = (dados: Partial<GrupoLista> = {}): GrupoLista => ({
  id: 1, nome: "Grupo dos Amigos", gestor_id: 1, gestor_nome: "Ana Souza", papel: "PARTICIPANTE",
  valor_cota: "200.00", valor_premio: "1200.00", quantidade_participantes: 6, quantidade_ciclos: 6,
  compensacao_modelo: "MODELO_B", data_inicio: "2027-01-10", status: "ATIVO", created_at: "2026-12-08T10:00:00",
  vagas_disponiveis: 0, ciclo_atual: 2, data_prevista_recebimento: "2027-03-09", ...base, ...dados,
});

describe("US-053 — próxima obrigação financeira", () => {
  it("exibe a obrigação pendente com valor oficial e data sem fuso", () => {
    render(<PersonalPaymentSummary {...base} />);
    expect(screen.getByText("Pagamento previsto")).toBeInTheDocument();
    expect(screen.getByText((_, e) => e?.textContent === "R$ 200,00")).toBeInTheDocument();
    expect(screen.getByText("Data de pagamento: 02/01/2027")).toBeInTheDocument();
  });

  it("exibe pagamento aguardando confirmação sem nova cobrança", () => {
    render(<PersonalPaymentSummary {...base} situacao_obrigacao_atual="AGUARDANDO_CONFIRMACAO" status_registro_obrigacao_atual="AGUARDANDO_CONFIRMACAO" />);
    expect(screen.getByText("Pagamento aguardando confirmação")).toBeInTheDocument();
    expect(screen.queryByText("Pagamento previsto")).not.toBeInTheDocument();
    expect(screen.queryByText(/R\$/)).not.toBeInTheDocument();
  });

  it("exibe pagamento confirmado", () => {
    render(<PersonalPaymentSummary {...base} situacao_obrigacao_atual="CONFIRMADO" status_registro_obrigacao_atual="CONFIRMADO" />);
    expect(screen.getByText("Pagamento confirmado")).toBeInTheDocument();
    expect(screen.queryByText(/R\$/)).not.toBeInTheDocument();
  });

  it("exibe atraso sem registro como cobrança em atenção", () => {
    render(<PersonalPaymentSummary {...base} dias_ate_prazo_obrigacao_atual={-2} situacao_obrigacao_atual="ATRASADO" />);
    expect(screen.getByText("Pagamento atrasado")).toBeInTheDocument();
    expect(screen.getByText("Data de pagamento: 02/01/2027")).toBeInTheDocument();
    expect(screen.getByText("2 dias de atraso.")).toBeInTheDocument();
    expect(screen.getByLabelText("Sua obrigação neste ciclo")).toHaveClass("personal-payment-overdue");
  });

  it("não cobra novamente atraso com pagamento já informado", () => {
    render(<PersonalPaymentSummary {...base} situacao_obrigacao_atual="ATRASADO" status_registro_obrigacao_atual="AGUARDANDO_CONFIRMACAO" />);
    expect(screen.getByText("Pagamento aguardando confirmação")).toBeInTheDocument();
    expect(screen.queryByText("Pagamento atrasado")).not.toBeInTheDocument();
    expect(screen.queryByText(/R\$/)).not.toBeInTheDocument();
  });

  it("exibe pagamento rejeitado e mantém Ver Grupo como única ação", () => {
    render(<GroupList grupos={[grupo({ situacao_obrigacao_atual: "REJEITADO", status_registro_obrigacao_atual: "REJEITADO" })]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.getByText("Pagamento rejeitado")).toBeInTheDocument();
    expect(screen.getByText("Pagamento previsto")).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Ver grupo" })).toBeInTheDocument();
  });

  it("identifica contemplado somente com quatro campos explicitamente nulos", () => {
    render(<PersonalPaymentSummary situacao_recebimento="ATUAL" valor_obrigacao_atual={null} prazo_obrigacao_atual={null} dias_ate_prazo_obrigacao_atual={null} alerta_prazo_obrigacao_atual={null} situacao_obrigacao_atual={null} status_registro_obrigacao_atual={null} />);
    expect(screen.getByText("Você não precisa pagar neste ciclo.")).toBeInTheDocument();
  });

  it.each(["PROXIMO", "CONCLUIDO"] as const)("não interpreta obrigação nula em recebimento %s como contemplação", (situacao) => {
    render(<PersonalPaymentSummary situacao_recebimento={situacao} valor_obrigacao_atual={null} prazo_obrigacao_atual={null} dias_ate_prazo_obrigacao_atual={null} alerta_prazo_obrigacao_atual={null} situacao_obrigacao_atual={null} status_registro_obrigacao_atual={null} />);
    expect(screen.queryByLabelText("Sua obrigação neste ciclo")).not.toBeInTheDocument();
  });

  it.each(["202.94", "204.93", "204.94"])("apresenta exatamente o valor individual %s", (valor) => {
    render(<PersonalPaymentSummary {...base} valor_obrigacao_atual={valor} />);
    expect(screen.getByText((_, e) => e?.classList.contains("personal-payment-value") === true && e.textContent?.includes(valor.replace(".", ",")) === true)).toBeInTheDocument();
  });

  it.each(["GESTOR", "PARTICIPANTE"] as const)("aplica o resumo ao papel %s", (papel) => {
    render(<GroupList grupos={[grupo({ papel })]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.getByLabelText("Sua obrigação neste ciclo")).toBeInTheDocument();
  });

  it("preserva o resumo de recebimento e posiciona a obrigação depois dele", () => {
    const { container } = render(<GroupList grupos={[grupo()]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.getByText("Sua vez está chegando! 😊")).toBeInTheDocument();
    const card = container.querySelector(".group-card")!;
    expect([...card.children].indexOf(card.querySelector(".personal-payment")!)).toBeGreaterThan([...card.children].indexOf(card.querySelector(".personal-receipt")!));
    expect([...card.children].indexOf(card.querySelector(".personal-payment")!)).toBeLessThan([...card.children].indexOf(screen.getByRole("button")));
  });

  it.each(["RASCUNHO", "SORTEIO", "ENCERRADO", "CANCELADO"])("não apresenta obrigação em grupo %s", (status) => {
    render(<GroupList grupos={[grupo({ status })]} ariaLabel="Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.queryByLabelText("Sua obrigação neste ciclo")).not.toBeInTheDocument();
  });

  it("preserva o progresso da formação", () => {
    render(<GroupList grupos={[grupo({ status: "RASCUNHO", vagas_disponiveis: 2 })]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.getByText("Faltam apenas 2 participantes.")).toBeInTheDocument();
  });

  it.each([
    { valor_obrigacao_atual: undefined }, { prazo_obrigacao_atual: undefined }, { situacao_obrigacao_atual: undefined }, { status_registro_obrigacao_atual: undefined },
    { valor_obrigacao_atual: null }, { prazo_obrigacao_atual: null }, { situacao_obrigacao_atual: null },
    { valor_obrigacao_atual: "0.00" }, { valor_obrigacao_atual: "200" }, { valor_obrigacao_atual: "invalido" },
    { prazo_obrigacao_atual: "2027-02-30" }, { prazo_obrigacao_atual: "02/01/2027" },
    { situacao_obrigacao_atual: "INVALIDA" as SituacaoObrigacao },
    { situacao_obrigacao_atual: "PENDENTE" as const, status_registro_obrigacao_atual: "AGUARDANDO_CONFIRMACAO" },
    { situacao_obrigacao_atual: "CONFIRMADO" as const, status_registro_obrigacao_atual: null },
    { situacao_obrigacao_atual: "REJEITADO" as const, status_registro_obrigacao_atual: null },
    { situacao_obrigacao_atual: "ATRASADO" as const, status_registro_obrigacao_atual: "CONFIRMADO" },
  ])("omite combinações ausentes ou inconsistentes", (dados) => {
    render(<GroupList grupos={[grupo(dados)]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.queryByLabelText("Sua obrigação neste ciclo")).not.toBeInTheDocument();
  });

  it("atualiza ao receber uma listagem recarregada", () => {
    const { rerender } = render(<GroupList grupos={[grupo()]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.getByText("Pagamento previsto")).toBeInTheDocument();
    rerender(<GroupList grupos={[grupo({ situacao_obrigacao_atual: "CONFIRMADO", status_registro_obrigacao_atual: "CONFIRMADO" })]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.getByText("Pagamento confirmado")).toBeInTheDocument();
  });

  it("não realiza requisições adicionais", () => {
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    render(<GroupList grupos={[grupo()]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([320, 360, 390, 430, 1024])("mantém a obrigação acessível em %ipx", (largura) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: largura });
    render(<PersonalPaymentSummary {...base} />);
    expect(screen.getByLabelText("Sua obrigação neste ciclo")).toBeInTheDocument();
  });
});
