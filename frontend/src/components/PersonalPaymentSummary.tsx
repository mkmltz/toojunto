import type { GrupoLista, SituacaoObrigacao } from "../types/groups";
import { paymentPresentation } from "../utils/paymentPresentation";

type PersonalPaymentSummaryProps = Pick<
  GrupoLista,
  "situacao_recebimento" | "valor_obrigacao_atual" | "prazo_obrigacao_atual" | "dias_ate_prazo_obrigacao_atual" | "alerta_prazo_obrigacao_atual" | "situacao_obrigacao_atual" | "status_registro_obrigacao_atual"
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
  const {
    situacao_recebimento,
    valor_obrigacao_atual,
    prazo_obrigacao_atual,
    dias_ate_prazo_obrigacao_atual,
    alerta_prazo_obrigacao_atual,
    situacao_obrigacao_atual,
    status_registro_obrigacao_atual,
  } = props;
  const camposExplicitamenteNulos = valor_obrigacao_atual === null
    && prazo_obrigacao_atual === null
    && dias_ate_prazo_obrigacao_atual === null
    && alerta_prazo_obrigacao_atual === null
    && situacao_obrigacao_atual === null
    && status_registro_obrigacao_atual === null;
  if (situacao_recebimento === "ATUAL" && camposExplicitamenteNulos) {
    return <section className="personal-payment personal-payment-exempt" aria-label="Sua obrigação neste ciclo"><strong>Você não precisa pagar neste ciclo.</strong></section>;
  }

  const valor = typeof valor_obrigacao_atual === "string" ? formatarValor(valor_obrigacao_atual) : null;
  const prazo = typeof prazo_obrigacao_atual === "string" ? formatarDataSemFuso(prazo_obrigacao_atual) : null;
  const dias = dias_ate_prazo_obrigacao_atual;
  const alerta = alerta_prazo_obrigacao_atual;
  const situacao = situacao_obrigacao_atual as SituacaoObrigacao | null | undefined;
  if (!valor || !prazo || !situacao || typeof dias !== "number" || typeof alerta !== "boolean") return null;
  if (!["PENDENTE", "AGUARDANDO_CONFIRMACAO", "CONFIRMADO", "REJEITADO", "ATRASADO"].includes(situacao)) return null;
  if (situacao === "PENDENTE" && status_registro_obrigacao_atual !== null) return null;
  if (situacao === "AGUARDANDO_CONFIRMACAO" && status_registro_obrigacao_atual !== "AGUARDANDO_CONFIRMACAO") return null;
  if (situacao === "CONFIRMADO" && status_registro_obrigacao_atual !== "CONFIRMADO") return null;
  if (situacao === "REJEITADO" && status_registro_obrigacao_atual !== "REJEITADO") return null;
  if (situacao === "ATRASADO" && status_registro_obrigacao_atual !== null && status_registro_obrigacao_atual !== "REJEITADO" && status_registro_obrigacao_atual !== "AGUARDANDO_CONFIRMACAO") return null;

  const presentation = paymentPresentation(situacao, status_registro_obrigacao_atual, dias, alerta);
  const semCobranca = presentation.tone === "waiting" || presentation.tone === "confirmed";
  return <section className={`personal-payment personal-payment-${presentation.tone}`} aria-label="Sua obrigação neste ciclo">
    <strong>{presentation.message}</strong>
    {!semCobranca && <><b className="personal-payment-value">{valor}</b><p>Data de pagamento: {prazo}</p></>}
    {presentation.details.map((detail) => <p key={detail}>{detail}</p>)}
  </section>;
}
