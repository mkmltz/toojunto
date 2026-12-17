import type { SituacaoObrigacao } from "../types/groups";

export type PaymentTone = "neutral" | "alert" | "attention" | "overdue" | "waiting" | "confirmed" | "rejected";

export interface PaymentPresentation {
  message: string;
  tone: PaymentTone;
  details: string[];
}

function temporalPresentation(days: number, alert: boolean): PaymentPresentation {
  if (days < 0) {
    const overdueDays = Math.abs(days);
    return {
      message: "Pagamento atrasado",
      tone: "overdue",
      details: [`${overdueDays} ${overdueDays === 1 ? "dia" : "dias"} de atraso.`],
    };
  }
  if (days === 0) return { message: "Pagamento deve ser efetuado hoje", tone: "attention", details: [] };
  if (days === 1) return { message: "Pagamento deve ser efetuado amanhã", tone: "alert", details: [] };
  if (days <= 5 && alert) return { message: `Faltam ${days} dias para pagamento`, tone: "alert", details: [] };
  return { message: "Pagamento previsto", tone: "neutral", details: [] };
}

export function paymentPresentation(
  situation: SituacaoObrigacao,
  registrationStatus: string | null | undefined,
  days: number,
  alert: boolean,
): PaymentPresentation {
  if (registrationStatus === "AGUARDANDO_CONFIRMACAO" || situation === "AGUARDANDO_CONFIRMACAO") {
    return { message: "Pagamento aguardando confirmação", tone: "waiting", details: [] };
  }
  if (registrationStatus === "CONFIRMADO" || situation === "CONFIRMADO") {
    return { message: "Pagamento confirmado", tone: "confirmed", details: [] };
  }

  const temporal = temporalPresentation(days, alert);
  if (registrationStatus === "REJEITADO" || situation === "REJEITADO") {
    if (situation === "ATRASADO" || days < 0) {
      return { ...temporal, details: [...temporal.details, "Pagamento anterior rejeitado."] };
    }
    return {
      message: "Pagamento rejeitado",
      tone: "rejected",
      details: [temporal.message],
    };
  }
  return temporal;
}
