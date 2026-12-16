import type { ReactNode } from "react";
import { AuthLayout } from "../components/AuthLayout";
import type { AceiteConvite, ConvitePublico, RecusaConvite } from "../types/invites";
import { formatPersonName } from "../utils/formatPersonName";

const formatarValor = (valor: string) => Number(valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const formatarTaxa = (taxa: string) => Number(taxa).toLocaleString("pt-BR", { style: "percent", maximumFractionDigits: 2 });
const formatarData = (data: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" }).format(new Date(`${data}T00:00:00Z`));

interface InvitePageProps {
  convite: ConvitePublico | null;
  aceite: AceiteConvite | null;
  recusa: RecusaConvite | null;
  carregando: boolean;
  processando: boolean;
  erro: string;
  autenticado: boolean;
  indisponivel: boolean;
  onEntrar: () => void;
  onRecusar: () => void;
  onAgoraNao: () => void;
  onTentarNovamente: () => void;
  onVerGrupo: (grupoId: number) => void;
}

function Icone({ children }: { children: ReactNode }) {
  return <span className="invite-step-icon" aria-hidden="true">{children}</span>;
}

function ResumoGrupo({ convite }: { convite: ConvitePublico }) {
  const temCompensacao = convite.compensacao_modelo === "MODELO_B" && convite.compensacao_somente_ultimo_ciclo;
  return <section className="card invite-summary" aria-labelledby="invite-summary-title">
    <h2 id="invite-summary-title">Resumo do grupo</h2>
    <dl>
      <div><dt>Valor da cota</dt><dd>{formatarValor(convite.quota_value)}</dd></div>
      {temCompensacao && <div><dt>Cota prevista no último ciclo</dt><dd>{formatarValor(convite.valor_cota_ultimo_ciclo)}</dd></div>}
      <div><dt>Prêmio de referência</dt><dd>{formatarValor(convite.valor_premio)}</dd></div>
      {temCompensacao && <div><dt>Prêmio de referência no último ciclo</dt><dd>{formatarValor(convite.total_previsto_ultimo_contemplado)}</dd></div>}
      <div><dt>Participantes / ciclos</dt><dd>{convite.participant_limit} / {convite.quantidade_ciclos}</dd></div>
      <div><dt>Vagas disponíveis</dt><dd>{convite.available_slots}</dd></div>
      <div><dt>Data de início</dt><dd>{formatarData(convite.start_date)}</dd></div>
    </dl>
    <p className="invite-reference-note">O prêmio de referência inclui a própria cota de quem recebe, que não precisa ser transferida.</p>
    {temCompensacao && convite.compensacao_taxa_anual && <aside className="compensation-notice" aria-label="Compensação do último ciclo">
      <strong>Compensação pela espera</strong>
      <p>Taxa anual de {formatarTaxa(convite.compensacao_taxa_anual)}, com {formatarValor(convite.compensacao_total)} de compensação total prevista.</p>
      <p>Ela ocorre somente no último ciclo. A cota final prevista pode ter diferença de centavos entre os pagadores.</p>
    </aside>}
  </section>;
}

function ComoFunciona() {
  return <section className="card invite-how" aria-labelledby="invite-how-title">
    <h2 id="invite-how-title">Como funciona?</h2>
    <ul>
      <li><Icone>↗</Icone><div><strong>Contribuam juntos</strong><p>A cada ciclo, uma pessoa recebe as contribuições das demais.</p></div></li>
      <li><Icone>⌁</Icone><div><strong>Descubra sua vez</strong><p>O gestor recebe primeiro e as demais posições são sorteadas.</p></div></li>
      <li><Icone>◇</Icone><div><strong>Receba diretamente</strong><p>Os pagamentos são feitos via Pix entre os participantes.</p></div></li>
    </ul>
  </section>;
}

function Pergunta({ pergunta, children }: { pergunta: string; children: ReactNode }) {
  return <details><summary>{pergunta}</summary><p>{children}</p></details>;
}

function DuvidasFrequentes({ comCompensacao }: { comCompensacao: boolean }) {
  return <section className="card invite-faq" aria-labelledby="invite-faq-title">
    <h2 id="invite-faq-title">Dúvidas frequentes</h2>
    <Pergunta pergunta="Preciso pagar quando for minha vez de receber?">Não. Quem recebe não precisa pagar sua própria cota.</Pergunta>
    {comCompensacao && <Pergunta pergunta="Por que o último recebe mais?">Porque recebe uma compensação pela espera, paga pelos demais participantes somente no último ciclo.</Pergunta>}
    <Pergunta pergunta="O toojunto guarda meu dinheiro?">Não. O dinheiro é transferido diretamente entre os participantes.</Pergunta>
    <Pergunta pergunta="E se alguém não pagar?">O ciclo não avança até que todos os pagamentos obrigatórios sejam confirmados. O toojunto não garante esses pagamentos.</Pergunta>
    <Pergunta pergunta="Posso escolher minha posição?">Não. O gestor recebe primeiro e as demais posições são sorteadas. A ordem é definitiva.</Pergunta>
  </section>;
}

export function InvitePage({ convite, aceite, recusa, carregando, processando, erro, autenticado, indisponivel, onEntrar, onRecusar, onAgoraNao, onTentarNovamente, onVerGrupo }: InvitePageProps) {
  if (carregando) return <AuthLayout><p className="card center" role="status">Carregando convite...</p></AuthLayout>;
  if (aceite) return <AuthLayout><section className="card invite-received center"><span className="badge">Tudo certo</span><h1>Você entrou no Grupo</h1><p>Agora você já pode acompanhar o Grupo no toojunto.</p><button className="btn btn-primary" type="button" onClick={() => onVerGrupo(aceite.group_id)}>Ver Grupo</button></section></AuthLayout>;
  if (recusa) return <AuthLayout><section className="card invite-received center"><span className="badge">Decisão registrada</span><h1>Você recusou este convite</h1><p>Você não entrará neste grupo.</p><button className="btn btn-secondary" type="button" onClick={onAgoraNao}>Ir para o início</button></section></AuthLayout>;
  if (indisponivel) return <AuthLayout><section className="card invite-received center"><h1>Convite indisponível</h1><p>Este convite não está mais disponível.</p><button className="btn btn-secondary" type="button" onClick={onAgoraNao}>Ir para o início</button></section></AuthLayout>;
  if (!convite) return <AuthLayout><section className="card invite-received center"><h1>Não foi possível abrir o convite</h1><p className="alert error" role="alert">{erro || "Tente novamente."}</p><button className="btn btn-primary" type="button" onClick={onTentarNovamente}>Tentar novamente</button><button className="btn btn-secondary" type="button" onClick={onAgoraNao}>Ir para o início</button></section></AuthLayout>;

  const temCompensacao = convite.compensacao_modelo === "MODELO_B" && convite.compensacao_somente_ultimo_ciclo;
  return <AuthLayout><div className="smart-invite">
    <section className="card invite-received invite-presentation">
      <span className="badge">Convite toojunto</span>
      <h1>Você recebeu um convite!</h1>
      <p><strong className="invite-manager-name">{formatPersonName(convite.manager_name)}</strong> convidou você para participar do grupo:</p>
      <p className="invite-group-name">{convite.group_name}</p>
    </section>
    <ResumoGrupo convite={convite} />
    <ComoFunciona />
    <section className="card invite-action" aria-label="Responder ao convite">
      {erro && <p className="alert error" role="alert">{erro}</p>}
      {!autenticado ? <><p className="invite-guidance">Entre na sua conta ou crie uma conta para aceitar ou recusar este convite.</p><button className="btn btn-primary" type="button" onClick={onEntrar}>Entrar para aceitar ou recusar</button></> : <><button className="btn btn-primary" type="button" disabled={processando} onClick={onEntrar}>{processando ? "Aguarde..." : "Aceitar convite"}</button><p className="invite-guidance">Se não quiser participar, sua recusa será definitiva.</p><button className="btn btn-danger" type="button" disabled={processando} onClick={onRecusar}>{processando ? "Registrando decisão..." : "Não quero participar"}</button></>}
    </section>
    <DuvidasFrequentes comCompensacao={temCompensacao} />
  </div></AuthLayout>;
}
