import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppShell } from "./components/AppShell";
import { GroupList } from "./components/GroupList";
import { GroupDetailsPage } from "./pages/GroupDetailsPage";
import type { GrupoDetalhe, GrupoLista } from "./types/groups";

const baseGroup = {
  id: 1,
  nome: "GRUPO SEM ALTERAÇÃO",
  gestor_id: 1,
  gestor_nome: "MARIA DA SILVA",
  papel: "GESTOR" as const,
  valor_cota: "100.00",
  valor_premio: "300.00",
  quantidade_participantes: 3,
  quantidade_ciclos: 3,
  data_inicio: "2027-01-10",
  status: "RASCUNHO",
  created_at: "2026-12-16T00:00:00Z",
};

describe("exibição padronizada de nomes de pessoas", () => {
  it("formata o nome no perfil sem alterar o dado recebido", () => {
    const originalName = "  ANA   CLÁUDIA  ";
    render(<AppShell nome={originalName}><p>Conteúdo</p></AppShell>);

    expect(screen.getByLabelText("Perfil de Ana Cláudia")).toHaveTextContent("AC");
    expect(originalName).toBe("  ANA   CLÁUDIA  ");
  });

  it("formata o gestor em Meus Grupos e preserva o nome do grupo", () => {
    const group: GrupoLista = { ...baseGroup, vagas_disponiveis: 2 };
    render(<GroupList grupos={[group]} ariaLabel="Meus grupos" onAbrirGrupo={vi.fn()} />);

    expect(screen.getByText("Gestor: Maria da Silva")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "GRUPO SEM ALTERAÇÃO" })).toBeInTheDocument();
  });

  it("formata gestor e participantes no detalhamento do grupo", () => {
    const group: GrupoDetalhe = {
      ...baseGroup,
      formacao: {
        quantidade_atual: 3,
        limite: 3,
        vagas_disponiveis: 0,
        participantes: [
          { nome: "MARIA DA SILVA", papel: "GESTOR" },
          { nome: "joão dos santos", papel: "PARTICIPANTE" },
          { nome: "aNa-MaRiA d'ÁVILA", papel: "PARTICIPANTE" },
        ],
      },
    };
    const { container } = render(<GroupDetailsPage nomeUsuario="MARIA DA SILVA" usuarioId={1} grupo={group} aviso="" carregando={false} onVoltar={vi.fn()} onEditar={vi.fn()} onCancelar={vi.fn()} onObterConvite={vi.fn()} onPrepararSorteio={vi.fn()} onRealizarSorteio={vi.fn()} onSessaoExpirada={vi.fn()} />);
    const view = within(container);

    expect(view.getByText(/Gestor: Maria da Silva/)).toBeInTheDocument();
    expect(view.getByText("João dos Santos")).toBeInTheDocument();
    expect(view.getByText("Ana-Maria D'Ávila")).toBeInTheDocument();
    expect(view.getByRole("heading", { name: "GRUPO SEM ALTERAÇÃO" })).toBeInTheDocument();
  });
});
