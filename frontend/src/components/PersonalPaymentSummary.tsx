import type { GrupoLista, SituacaoObrigacao } from "../types/groups";

type PersonalPaymentSummaryProps = Pick<
  GrupoLista,
  "situacao_recebimento" | "valor_obrigacao_atual" | "prazo_obrigacao_atual" | "situacao_obrigacao_atual" | "status_registro_obrigacao_atual"
>;

function formatarDataSemFuso(data: string) {
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data);
  if (!partes) return null;
  const [, ano, mes, dia] = partes;
  const dataUtc = new Date(Date.UTC(Number(ano), Number(mes) - 1, Number(dia)));
  if (dataUtc.getUTCFullYear() !== Number(ano) || dataUtc.getUTCMonth() !== Number(mes) - 1 || dataUtc.getUTCDate() !== Number(dia)) return null;
  return `${dia}/${mes}/${ano}`;
}

function formatarValor(valor: string) {
  if (!/^\d+(\.\d{2})$/.test(valor) || Number(valor) <= 0) return null;
  return Number(valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function PersonalPaymentSummary(props: PersonalPaymentSummaryProps) {
  const { situacao_recebimento, valor_obrigacao_atual, prazo_obrigacao_atual, situacao_obrigacao_atual, status_registro_obrigacao_atual } = props;
  const camposExplicitamenteNulos = valor_obrigacao_atual === null
    && prazo_obrigacao_atual === null
    && situacao_obrigacao_atual === null
    && status_registro_obrigacao_atual === null;
  if (situacao_recebimento === "ATUAL" && camposExplicitamenteNulos) {
    return <section className="personal-payment personal-payment-exempt" aria-label="Sua obrigação neste ciclo"><strong>Você não precisa pagar neste ciclo.</strong></section>;
  }

  const valor = typeof valor_obrigacao_atual === "string" ? formatarValor(valor_obrigacao_atual) : null;
  const prazo = typeof prazo_obrigacao_atual === "string" ? formatarDataSemFuso(prazo_obrigacao_atual) : null;
  const situacao = situacao_obrigacao_atual as SituacaoObrigacao | null | undefined;
  if (!valor || !prazo || !situacao) return null;

  const aguardando = situacao === "AGUARDANDO_CONFIRMACAO"
    || (situacao === "ATRASADO" && status_registro_obrigacao_atual === "AGUARDANDO_CONFIRMACAO");
  if (aguardando) {
    if (status_registro_obrigacao_atual !== "AGUARDANDO_CONFIRMACAO") return null;
    return <section className="personal-payment personal-payment-waiting" aria-label="Sua obrigação neste ciclo"><strong>Aguardando confirmação</strong><p>Seu pagamento já foi informado.</p></section>;
  }
  if (situacao === "CONFIRMADO") {
    if (status_registro_obrigacao_atual !== "CONFIRMADO") return null;
    return <section className="personal-payment personal-payment-confirmed" aria-label="Sua obrigação neste ciclo"><strong>Pagamento do ciclo confirmado!</strong></section>;
  }
  if (situacao === "REJEITADO") {
    if (status_registro_obrigacao_atual !== "REJEITADO") return null;
    return <section className="personal-payment personal-payment-rejected" aria-label="Sua obrigação neste ciclo"><strong>Pagamento rejeitado</strong><b>{valor}</b><p>Prazo: {prazo}</p><p>Verifique os detalhes.</p></section>;
  }
  if (situacao === "PENDENTE") {
    if (status_registro_obrigacao_atual !== null) return null;
    return <section className="personal-payment" aria-label="Sua obrigação neste ciclo"><span>Seu próximo pagamento</span><strong className="personal-payment-value">{valor}</strong><p>Pagar até {prazo}</p></section>;
  }
  if (situacao === "ATRASADO" && status_registro_obrigacao_atual === null) {
    return <section className="personal-payment personal-payment-overdue" aria-label="Sua obrigação neste ciclo"><span>Seu próximo pagamento</span><strong className="personal-payment-value">{valor}</strong><p>Prazo: {prazo}</p><strong>Pagamento atrasado</strong></section>;
  }
  return null;
}
