import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HomePage, type FiltroGrupos } from "./pages/HomePage";
import type { GrupoLista } from "./types/groups";

const usuario = { id: 1, nome: "Ana Souza", email: "ana@example.com", telefone: null };

function grupo(id: number, nome: string, status: string, vagas_disponiveis: number, papel: GrupoLista["papel"] = "GESTOR"): GrupoLista {
  return {
    id, nome, status, vagas_disponiveis, papel,
    gestor_id: papel === "GESTOR" ? 1 : 9,
    gestor_nome: papel === "GESTOR" ? "Ana Souza" : "Carlos Lima",
    valor_cota: "200.00", valor_premio: "1200.00",
    quantidade_participantes: 6, quantidade_ciclos: 6,
    data_inicio: "2027-01-07", created_at: `2026-12-${String(20 - id).padStart(2, "0")}T12:00:00`,
  };
}

const lista = [
  grupo(1, "Grupo em formação", "RASCUNHO", 2),
  grupo(2, "Grupo completo", "RASCUNHO", 0, "PARTICIPANTE"),
  grupo(3, "Grupo preparado", "SORTEIO", 0),
  grupo(4, "Grupo ativo", "ATIVO", 0, "PARTICIPANTE"),
];

function Tela({ grupos = lista, carregando = false, erro = "" }: { grupos?: GrupoLista[]; carregando?: boolean; erro?: string }) {
  const [filtro, setFiltro] = useState<FiltroGrupos>("todos");
  return <HomePage usuario={usuario} grupos={grupos} carregando={carregando} erro={erro} filtro={filtro} onAlterarFiltro={setFiltro} onAbrirGrupo={vi.fn()} onRecarregar={vi.fn()} />;
}

function selecionar(nome: string) {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${nome}:`) }));
}

describe("US-054 — filtros de grupos por status", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("exibe somente os quatro filtros na ordem aprovada e seleciona Todos", () => {
    render(<Tela />);
    const grupoFiltros = screen.getByRole("group", { name: "Filtrar grupos por situação" });
    const botoes = within(grupoFiltros).getAllByRole("button");
    expect(botoes.map((botao) => botao.getAttribute("aria-label"))).toEqual([
      "Todos: 4", "Em formação: 1", "Aguardando sorteio: 2", "Em andamento: 1",
    ]);
    expect(botoes[0]).toHaveAttribute("aria-pressed", "true");
    expect(botoes.slice(1).every((botao) => botao.getAttribute("aria-pressed") === "false")).toBe(true);
  });

  it("classifica RASCUNHO com vagas como Em formação", () => {
    render(<Tela />); selecionar("Em formação");
    expect(screen.getByText("Grupo em formação")).toBeInTheDocument();
    expect(screen.queryByText("Grupo completo")).not.toBeInTheDocument();
  });

  it("classifica RASCUNHO completo e SORTEIO juntos em Aguardando sorteio", () => {
    render(<Tela />); selecionar("Aguardando sorteio");
    expect(screen.getByRole("heading", { name: "Grupo completo" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Grupo preparado" })).toBeInTheDocument();
    expect(screen.getAllByRole("article").map((card) => within(card).getByRole("heading").textContent)).toEqual(["Grupo completo", "Grupo preparado"]);
  });

  it("classifica ATIVO como Em andamento para gestor e participante", () => {
    const ativos = [grupo(1, "Ativo gestor", "ATIVO", 3), grupo(2, "Ativo participante", "ATIVO", 0, "PARTICIPANTE")];
    render(<Tela grupos={ativos} />); selecionar("Em andamento");
    expect(screen.getByText("Ativo gestor")).toBeInTheDocument();
    expect(screen.getByText("Ativo participante")).toBeInTheDocument();
  });

  it("mantém a ordenação original em todos os filtros", () => {
    const grupos = [grupo(3, "Terceiro", "SORTEIO", 8), grupo(1, "Primeiro", "RASCUNHO", 0), grupo(2, "Segundo", "SORTEIO", -1)];
    render(<Tela grupos={grupos} />); selecionar("Aguardando sorteio");
    expect(screen.getAllByRole("article").map((card) => within(card).getByRole("heading").textContent)).toEqual(["Terceiro", "Primeiro", "Segundo"]);
  });

  it.each([
    ["ausentes", undefined], ["nulas", null], ["negativas", -1], ["fracionárias", 1.5], ["não finitas", Number.NaN],
  ])("mantém vagas %s de RASCUNHO exclusivamente em Todos", (_caso, vagas) => {
    const inconsistente = grupo(9, "Grupo inconsistente", "RASCUNHO", vagas as number);
    render(<Tela grupos={[inconsistente]} />);
    expect(screen.getByText("Grupo inconsistente")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Todos: 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Em formação: 0" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aguardando sorteio: 0" })).toBeInTheDocument();
  });

  it("mantém status desconhecido exclusivamente em Todos", () => {
    render(<Tela grupos={[grupo(9, "Grupo desconhecido", "NOVO_STATUS", 0)]} />);
    expect(screen.getByText("Grupo desconhecido")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Todos: 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aguardando sorteio: 0" })).toBeInTheDocument();
  });

  it.each([
    ["Em formação", "Nenhum grupo em formação."],
    ["Aguardando sorteio", "Nenhum grupo aguardando sorteio."],
    ["Em andamento", "Nenhum grupo em andamento."],
  ])("apresenta o estado vazio de %s sem trocar a seleção", (filtro, mensagem) => {
    render(<Tela grupos={[]} />); selecionar(filtro);
    expect(screen.getByRole("heading", { name: mensagem })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: new RegExp(`^${filtro}:`) })).toHaveAttribute("aria-pressed", "true");
  });

  it("preserva o estado vazio geral em Todos", () => {
    render(<Tela grupos={[]} />);
    expect(screen.getByRole("heading", { name: "Nenhum grupo em acompanhamento" })).toBeInTheDocument();
    expect(screen.getByText("Crie seu primeiro grupo para começar.")).toBeInTheDocument();
  });

  it("não gera requisições ao alternar filtros", () => {
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    render(<Tela />); selecionar("Em formação"); selecionar("Aguardando sorteio"); selecionar("Em andamento");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("recalcula contadores e preserva o filtro após atualização da lista", () => {
    const { rerender } = render(<Tela grupos={[grupo(1, "Formando", "RASCUNHO", 1)]} />);
    selecionar("Aguardando sorteio");
    expect(screen.getByText("Nenhum grupo aguardando sorteio.")).toBeInTheDocument();
    rerender(<Tela grupos={[grupo(1, "Completo", "RASCUNHO", 0)]} />);
    expect(screen.getByRole("button", { name: "Aguardando sorteio: 1" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Completo")).toBeInTheDocument();
  });

  it("acompanha as transições RASCUNHO completo, SORTEIO e ATIVO", () => {
    const { rerender } = render(<Tela grupos={[grupo(1, "Grupo", "RASCUNHO", 0)]} />);
    selecionar("Aguardando sorteio");
    expect(screen.getByText("Grupo")).toBeInTheDocument();
    rerender(<Tela grupos={[grupo(1, "Grupo", "SORTEIO", 0)]} />);
    expect(screen.getByText("Grupo")).toBeInTheDocument();
    rerender(<Tela grupos={[grupo(1, "Grupo", "ATIVO", 0)]} />);
    expect(screen.getByText("Nenhum grupo aguardando sorteio.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Em andamento: 1" })).toBeInTheDocument();
  });

  it("preserva loading e erro sem apresentar estados vazios", () => {
    const { rerender } = render(<Tela grupos={[]} carregando />);
    expect(screen.getByRole("status")).toHaveTextContent("Carregando grupos...");
    expect(screen.queryByText(/Nenhum grupo/)).not.toBeInTheDocument();
    rerender(<Tela grupos={[]} erro="Não foi possível carregar seus grupos." />);
    expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível carregar seus grupos.");
    expect(screen.queryByText(/Nenhum grupo/)).not.toBeInTheDocument();
  });

  it.each([320, 360, 390, 430, 1024])("mantém os filtros acessíveis em %ipx", (largura) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: largura });
    render(<Tela />);
    expect(screen.getByRole("group", { name: "Filtrar grupos por situação" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { pressed: false })).toHaveLength(3);
  });
});
