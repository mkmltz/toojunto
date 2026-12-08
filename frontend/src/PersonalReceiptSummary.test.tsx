import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GroupList } from "./components/GroupList";
import { PersonalReceiptSummary } from "./components/PersonalReceiptSummary";
import type { GrupoLista, SituacaoCiclo } from "./types/groups";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const grupo = (sobrescritas: Partial<GrupoLista> = {}): GrupoLista => ({
  id: 1, nome: "Grupo dos Amigos", gestor_id: 1, gestor_nome: "Ana Souza", papel: "PARTICIPANTE",
  valor_cota: "200.00", valor_premio: "1200.00", quantidade_participantes: 6, quantidade_ciclos: 6,
  compensacao_modelo: "MODELO_B", data_inicio: "2027-01-10", status: "ATIVO", created_at: "2026-12-08T10:00:00",
  vagas_disponiveis: 0, ciclo_atual: 2, data_prevista_recebimento: "2027-03-09", situacao_recebimento: "PROXIMO",
  ...sobrescritas,
});

const renderizarResumo = (situacao: SituacaoCiclo, ciclo = 2, total = 6) => render(
  <PersonalReceiptSummary ciclo_atual={ciclo} quantidade_ciclos={total} data_prevista_recebimento="2027-03-09" situacao_recebimento={situacao} />,
);

describe("US-052 — próximo recebimento em Meus Grupos", () => {
  it("apresenta a mensagem PROXIMO e formata a data sem deslocamento de fuso", () => {
    renderizarResumo("PROXIMO");
    expect(screen.getByText("Sua vez está chegando! 😊")).toBeInTheDocument();
    expect(screen.getByText("Data prevista para receber seu prêmio:")).toBeInTheDocument();
    expect(screen.getByText("09/03/2027")).toBeInTheDocument();
  });

  it("apresenta a mensagem ATUAL integralmente", () => {
    renderizarResumo("ATUAL");
    expect(screen.getByText("Oba! Chegou sua vez! 🎉")).toBeInTheDocument();
    expect(screen.getByText("Acompanhe o recebimento do seu prêmio.")).toBeInTheDocument();
  });

  it("apresenta a mensagem CONCLUIDO integralmente", () => {
    renderizarResumo("CONCLUIDO");
    expect(screen.getByText("Parabéns! Você já recebeu! 🥳")).toBeInTheDocument();
    expect(screen.getByText("Agora é a vez dos outros. Continue pagando suas cotas até o último ciclo. Juntos, todo mundo ganha!")).toBeInTheDocument();
  });

  it.each([
    ["GESTOR", "ATUAL", 1, 6],
    ["GESTOR", "CONCLUIDO", 2, 6],
    ["PARTICIPANTE", "PROXIMO", 2, 6],
    ["PARTICIPANTE", "ATUAL", 6, 6],
    ["PARTICIPANTE", "CONCLUIDO", 6, 6],
  ] as const)("aplica o resumo a %s na situação %s", (papel, situacao, ciclo, total) => {
    render(<GroupList grupos={[grupo({ papel, situacao_recebimento: situacao, ciclo_atual: ciclo, quantidade_ciclos: total })]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.getByText(`Grupo no ciclo ${ciclo} de ${total}`)).toBeInTheDocument();
  });

  it.each([[1, 2], [2, 2], [1, 12], [12, 12]])("representa o ciclo %i de %i", (ciclo, total) => {
    renderizarResumo("ATUAL", ciclo, total);
    const barra = screen.getByRole("progressbar", { name: `Progresso dos ciclos: ciclo ${ciclo} de ${total}` });
    expect(barra).toHaveAttribute("value", String(ciclo));
    expect(barra).toHaveAttribute("max", String(total));
  });

  it.each(["SORTEIO", "ENCERRADO", "CANCELADO"])("não apresenta o resumo em grupo %s", (status) => {
    render(<GroupList grupos={[grupo({ status })]} ariaLabel="Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.queryByLabelText("Seu próximo recebimento")).not.toBeInTheDocument();
  });

  it("preserva o progresso de formação incompleto e completo", () => {
    const { rerender } = render(<GroupList grupos={[grupo({ status: "RASCUNHO", vagas_disponiveis: 2 })]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.getByText("Faltam apenas 2 participantes.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Seu próximo recebimento")).not.toBeInTheDocument();
    rerender(<GroupList grupos={[grupo({ status: "RASCUNHO", vagas_disponiveis: 0 })]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.getByText("Grupo completo!")).toBeInTheDocument();
  });

  it.each([
    { ciclo_atual: null },
    { data_prevista_recebimento: null },
    { situacao_recebimento: null },
    { ciclo_atual: undefined },
    { data_prevista_recebimento: undefined },
    { situacao_recebimento: undefined },
    { ciclo_atual: 0 },
    { ciclo_atual: 7 },
    { ciclo_atual: 1.5 },
    { data_prevista_recebimento: "2027-02-30" },
    { situacao_recebimento: "INVALIDA" as SituacaoCiclo },
  ])("não inventa informações com dados ausentes ou inconsistentes", (dados) => {
    render(<GroupList grupos={[grupo(dados)]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.queryByLabelText("Seu próximo recebimento")).not.toBeInTheDocument();
  });

  it("mantém os valores financeiros e posiciona o resumo antes da ação", () => {
    const { container } = render(<GroupList grupos={[grupo()]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.getByText((_, elemento) => elemento?.tagName === "DD" && elemento.textContent === "R$ 200,00")).toBeInTheDocument();
    expect(screen.getByText((_, elemento) => elemento?.tagName === "DD" && elemento.textContent === "R$ 1.200,00")).toBeInTheDocument();
    const card = container.querySelector(".group-card")!;
    expect([...card.children].indexOf(card.querySelector(".personal-receipt")!)).toBeLessThan([...card.children].indexOf(screen.getByRole("button", { name: "Ver grupo" })));
  });

  it("não realiza requisições adicionais", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<GroupList grupos={[grupo()]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("atualiza o resumo quando a listagem recebe novos dados", () => {
    const { rerender } = render(<GroupList grupos={[grupo()]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.getByText("Sua vez está chegando! 😊")).toBeInTheDocument();
    rerender(<GroupList grupos={[grupo({ ciclo_atual: 3, situacao_recebimento: "ATUAL" })]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.getByText("Oba! Chegou sua vez! 🎉")).toBeInTheDocument();
    expect(screen.getByText("Grupo no ciclo 3 de 6")).toBeInTheDocument();
  });

  it.each([320, 360, 390, 430, 1024])("mantém conteúdo acessível na largura de %ipx", (largura) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: largura });
    renderizarResumo("PROXIMO", 7, 12);
    expect(screen.getByLabelText("Seu próximo recebimento")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("max", "12");
  });
});
