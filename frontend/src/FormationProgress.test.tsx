import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FormationProgress } from "./components/FormationProgress";
import { GroupList } from "./components/GroupList";
import type { GrupoLista } from "./types/groups";

afterEach(cleanup);

const grupo = (status: string, vagasDisponiveis: number): GrupoLista => ({
  id: 1, nome: "Grupo dos Amigos", gestor_id: 1, gestor_nome: "Ana Souza", papel: "GESTOR",
  valor_cota: "200.00", valor_premio: "1200.00", quantidade_participantes: 6, quantidade_ciclos: 6,
  compensacao_modelo: "MODELO_B", data_inicio: "2027-01-10", status, created_at: "2026-12-08T10:00:00",
  vagas_disponiveis: vagasDisponiveis,
});

describe("US-051 — progresso da formação", () => {
  it.each([
    [1, 6, 5, "Faltam 5 participantes."],
    [4, 6, 2, "Faltam apenas 2 participantes."],
    [5, 6, 1, "Falta apenas 1 participante."],
    [6, 6, 0, "Grupo completo!"],
  ])("apresenta %i de %i com a mensagem oficial", (atual, limite, vagas, mensagem) => {
    render(<FormationProgress quantidadeAtual={atual} limite={limite} vagasDisponiveis={vagas} mostrarVagasVisuais={false} />);
    expect(screen.getByText(`${atual} de ${limite}`)).toBeInTheDocument();
    expect(screen.getByText(mensagem)).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: `Formação do grupo: ${atual} de ${limite} participantes` })).toHaveAttribute("value", String(atual));
  });

  it("limita defensivamente quantidades fora do intervalo", () => {
    const { rerender } = render(<FormationProgress quantidadeAtual={-2} limite={6} vagasDisponiveis={8} mostrarVagasVisuais={false} />);
    expect(screen.getByText("0 de 6")).toBeInTheDocument();
    expect(screen.getByText("Faltam 6 participantes.")).toBeInTheDocument();
    rerender(<FormationProgress quantidadeAtual={20} limite={6} vagasDisponiveis={-1} mostrarVagasVisuais={false} />);
    expect(screen.getByText("6 de 6")).toBeInTheDocument();
    expect(screen.getByText("Grupo completo!")).toBeInTheDocument();
  });

  it.each([2, 6, 10, 12])("representa visualmente as vagas de um grupo com limite %i", (limite) => {
    const { container } = render(<FormationProgress quantidadeAtual={1} limite={limite} vagasDisponiveis={limite - 1} mostrarVagasVisuais />);
    const vagas = container.querySelector(".formation-slots")!;
    expect(vagas).toHaveAttribute("aria-hidden", "true");
    expect(vagas.children).toHaveLength(limite);
    expect(vagas.querySelectorAll(".occupied")).toHaveLength(1);
    expect(vagas.querySelectorAll(".available")).toHaveLength(limite - 1);
  });

  it("contabiliza o gestor como a primeira vaga no card de Meus Grupos", () => {
    render(<GroupList grupos={[grupo("RASCUNHO", 5)]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.getByText("1 de 6")).toBeInTheDocument();
    expect(screen.getByText("Faltam 5 participantes.")).toBeInTheDocument();
  });

  it.each(["SORTEIO", "ATIVO", "ENCERRADO", "CANCELADO"])("não apresenta formação no card com status %s", (status) => {
    render(<GroupList grupos={[grupo(status, 0)]} ariaLabel="Meus Grupos" onAbrirGrupo={() => undefined} />);
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it.each([320, 360, 390, 430, 1024])("mantém conteúdo e vagas disponíveis na largura de %ipx", (largura) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: largura });
    const { container } = render(<FormationProgress quantidadeAtual={7} limite={12} vagasDisponiveis={5} mostrarVagasVisuais />);
    expect(screen.getByRole("progressbar")).toHaveAttribute("max", "12");
    expect(container.querySelectorAll(".formation-slots span")).toHaveLength(12);
  });
});
