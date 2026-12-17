import type { GrupoLista } from "../types/groups";
import { FormationProgress } from "./FormationProgress";
import { PersonalReceiptSummary } from "./PersonalReceiptSummary";
import { PersonalPaymentSummary } from "./PersonalPaymentSummary";
import { formatPersonName } from "../utils/formatPersonName";

const formatarValor = (valor: string) => Number(valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const formatarPapel = (papel: GrupoLista["papel"]) => papel === "GESTOR" ? "Gestor" : "Participante";

function situacaoGrupo(grupo: GrupoLista) {
  if (grupo.status === "RASCUNHO") return grupo.vagas_disponiveis === 0
    ? { texto: "Grupo completo", classe: "complete" }
    : { texto: "Em formação", classe: "forming" };
  if (grupo.status === "SORTEIO") return { texto: "Pronto para sorteio", classe: "ready" };
  if (grupo.status === "ATIVO") return { texto: "Em andamento", classe: "drawn" };
  if (grupo.status === "ENCERRADO") return { texto: "Grupo concluído", classe: "finished" };
  if (grupo.status === "CANCELADO") return { texto: "Cancelado", classe: "danger" };
  return { texto: grupo.status, classe: "" };
}

interface GroupListProps {
  grupos: GrupoLista[];
  ariaLabel: string;
  onAbrirGrupo: (grupoId: number) => void;
}

export function GroupList({ grupos, ariaLabel, onAbrirGrupo }: GroupListProps) {
  return <section className="group-list" aria-label={ariaLabel}>
    {grupos.map((grupo) => {
      const situacao = situacaoGrupo(grupo);
      return <article className="card group-card" key={grupo.id}>
        <div className="group-card-heading"><h2>{grupo.nome}</h2><span className={`badge group-situation ${situacao.classe}`}>{situacao.texto}</span></div>
        <p className="role-label">{formatarPapel(grupo.papel)}</p>
        <p className="manager-label">Gestor: {formatPersonName(grupo.gestor_nome)}</p>
        {grupo.status === "RASCUNHO" && <FormationProgress quantidadeAtual={Math.max(grupo.quantidade_participantes - grupo.vagas_disponiveis, 0)} limite={grupo.quantidade_participantes} vagasDisponiveis={grupo.vagas_disponiveis} mostrarVagasVisuais={false} />}
        <dl><div><dt>Valor por ciclo</dt><dd>{formatarValor(grupo.valor_cota)}</dd></div><div><dt>Valor do prêmio</dt><dd>{formatarValor(grupo.valor_premio)}</dd></div></dl>
        {grupo.status === "ATIVO" && <PersonalReceiptSummary ciclo_atual={grupo.ciclo_atual} quantidade_ciclos={grupo.quantidade_ciclos} data_prevista_recebimento={grupo.data_prevista_recebimento} situacao_recebimento={grupo.situacao_recebimento} />}
        {grupo.status === "ATIVO" && <PersonalPaymentSummary situacao_recebimento={grupo.situacao_recebimento} valor_obrigacao_atual={grupo.valor_obrigacao_atual} prazo_obrigacao_atual={grupo.prazo_obrigacao_atual} dias_ate_prazo_obrigacao_atual={grupo.dias_ate_prazo_obrigacao_atual} alerta_prazo_obrigacao_atual={grupo.alerta_prazo_obrigacao_atual} situacao_obrigacao_atual={grupo.situacao_obrigacao_atual} status_registro_obrigacao_atual={grupo.status_registro_obrigacao_atual} />}
        <button className="btn btn-primary" type="button" onClick={() => onAbrirGrupo(grupo.id)}>Ver grupo</button>
      </article>;
    })}
  </section>;
}
