import { AppShell } from "../components/AppShell";
import { GroupList } from "../components/GroupList";
import type { Usuario } from "../types/auth";
import type { GrupoLista } from "../types/groups";

export type FiltroGrupos = "todos" | "formacao" | "aguardando_sorteio" | "andamento";

interface HomePageProps {
  usuario: Usuario;
  grupos: GrupoLista[];
  carregando: boolean;
  erro: string;
  filtro: FiltroGrupos;
  onAlterarFiltro: (filtro: FiltroGrupos) => void;
  onAbrirGrupo: (grupoId: number) => void;
  onRecarregar: () => void;
}

function classificarGrupo(grupo: GrupoLista): Exclude<FiltroGrupos, "todos"> | null {
  if (grupo.status === "SORTEIO") return "aguardando_sorteio";
  if (grupo.status === "ATIVO") return "andamento";
  if (grupo.status !== "RASCUNHO"
    || !Number.isFinite(grupo.vagas_disponiveis)
    || !Number.isInteger(grupo.vagas_disponiveis)
    || grupo.vagas_disponiveis < 0) return null;
  return grupo.vagas_disponiveis === 0 ? "aguardando_sorteio" : "formacao";
}

const filtros: { valor: FiltroGrupos; rotulo: string }[] = [
  { valor: "todos", rotulo: "Todos" },
  { valor: "formacao", rotulo: "Em formação" },
  { valor: "aguardando_sorteio", rotulo: "Aguardando sorteio" },
  { valor: "andamento", rotulo: "Em andamento" },
];

const mensagensVazias: Record<Exclude<FiltroGrupos, "todos">, string> = {
  formacao: "Nenhum grupo em formação.",
  aguardando_sorteio: "Nenhum grupo aguardando sorteio.",
  andamento: "Nenhum grupo em andamento.",
};

export function HomePage({ usuario, grupos, carregando, erro, filtro, onAlterarFiltro, onAbrirGrupo, onRecarregar }: HomePageProps) {
  const classificacoes = grupos.map((grupo) => ({ grupo, classificacao: classificarGrupo(grupo) }));
  const contadores: Record<FiltroGrupos, number> = {
    todos: grupos.length,
    formacao: classificacoes.filter(({ classificacao }) => classificacao === "formacao").length,
    aguardando_sorteio: classificacoes.filter(({ classificacao }) => classificacao === "aguardando_sorteio").length,
    andamento: classificacoes.filter(({ classificacao }) => classificacao === "andamento").length,
  };
  const gruposVisiveis = filtro === "todos"
    ? grupos
    : classificacoes.filter(({ classificacao }) => classificacao === filtro).map(({ grupo }) => grupo);

  return <AppShell nome={usuario.nome}>
    <section className="screen-title"><div><h1>Meus Grupos</h1><p className="subtitle">Escolha um grupo para ver os detalhes.</p></div></section>
    <div className="group-filters" role="group" aria-label="Filtrar grupos por situação">
      {filtros.map(({ valor, rotulo }) => <button
        className={filtro === valor ? "selected" : ""}
        type="button"
        aria-pressed={filtro === valor}
        aria-label={`${rotulo}: ${contadores[valor]}`}
        key={valor}
        onClick={() => onAlterarFiltro(valor)}
      ><span>{rotulo}</span><strong aria-hidden="true">{contadores[valor]}</strong></button>)}
    </div>
    {erro && <div className="alert error" role="alert">{erro}<button className="link-button" type="button" onClick={onRecarregar}>Tentar novamente</button></div>}
    {!erro && (carregando
      ? <p className="card center" role="status">Carregando grupos...</p>
      : grupos.length === 0 && filtro === "todos"
        ? <section className="card empty-state"><h2>Nenhum grupo em acompanhamento</h2><p>Crie seu primeiro grupo para começar.</p></section>
        : gruposVisiveis.length === 0 && filtro !== "todos"
          ? <section className="card empty-state"><h2>{mensagensVazias[filtro]}</h2></section>
          : <GroupList grupos={gruposVisiveis} ariaLabel="Meus Grupos" onAbrirGrupo={onAbrirGrupo} />)}
  </AppShell>;
}
