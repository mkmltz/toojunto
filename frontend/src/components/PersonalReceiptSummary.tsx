import type { GrupoLista, SituacaoCiclo } from "../types/groups";

type PersonalReceiptSummaryProps = Pick<
  GrupoLista,
  "ciclo_atual" | "quantidade_ciclos" | "data_prevista_recebimento" | "situacao_recebimento"
>;

const situacoesValidas: SituacaoCiclo[] = ["PROXIMO", "ATUAL", "CONCLUIDO"];

function formatarDataSemFuso(data: string) {
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data);
  if (!partes) return null;
  const [, ano, mes, dia] = partes;
  const dataUtc = new Date(Date.UTC(Number(ano), Number(mes) - 1, Number(dia)));
  if (
    dataUtc.getUTCFullYear() !== Number(ano)
    || dataUtc.getUTCMonth() !== Number(mes) - 1
    || dataUtc.getUTCDate() !== Number(dia)
  ) return null;
  return `${dia}/${mes}/${ano}`;
}

export function PersonalReceiptSummary({ ciclo_atual, quantidade_ciclos, data_prevista_recebimento, situacao_recebimento }: PersonalReceiptSummaryProps) {
  const dataFormatada = typeof data_prevista_recebimento === "string"
    ? formatarDataSemFuso(data_prevista_recebimento)
    : null;
  const dadosValidos = Number.isInteger(ciclo_atual)
    && ciclo_atual! >= 1
    && Number.isInteger(quantidade_ciclos)
    && quantidade_ciclos >= ciclo_atual!
    && situacao_recebimento != null
    && situacoesValidas.includes(situacao_recebimento)
    && dataFormatada != null;
  if (!dadosValidos) return null;

  return <section className={`personal-receipt personal-receipt-${situacao_recebimento.toLowerCase()}`} aria-label="Seu próximo recebimento">
    {situacao_recebimento === "PROXIMO" && <>
      <strong className="personal-receipt-title">Sua vez está chegando! 😊</strong>
      <p>Data prevista para receber seu prêmio:</p>
      <strong className="personal-receipt-date">{dataFormatada}</strong>
    </>}
    {situacao_recebimento === "ATUAL" && <>
      <strong className="personal-receipt-title">Oba! Chegou sua vez! 🎉</strong>
      <p>Acompanhe o recebimento do seu prêmio.</p>
    </>}
    {situacao_recebimento === "CONCLUIDO" && <>
      <strong className="personal-receipt-title">Parabéns! Você já recebeu! 🥳</strong>
      <p>Agora é a vez dos outros. Continue pagando suas cotas até o último ciclo. Juntos, todo mundo ganha!</p>
    </>}
    <div className="personal-cycle-progress">
      <strong>Grupo no ciclo {ciclo_atual} de {quantidade_ciclos}</strong>
      <progress value={ciclo_atual!} max={quantidade_ciclos} aria-label={`Progresso dos ciclos: ciclo ${ciclo_atual} de ${quantidade_ciclos}`}>
        Ciclo {ciclo_atual} de {quantidade_ciclos}
      </progress>
    </div>
  </section>;
}
