import { describe, expect, it } from "vitest";
import { paymentPresentation } from "./paymentPresentation";

describe("TASK-065 — catálogo de mensagens de pagamento", () => {
  it.each([
    [6, false, "Pagamento previsto", "neutral"],
    [5, true, "Faltam 5 dias para pagamento", "alert"],
    [4, true, "Faltam 4 dias para pagamento", "alert"],
    [3, true, "Faltam 3 dias para pagamento", "alert"],
    [2, true, "Faltam 2 dias para pagamento", "alert"],
    [1, true, "Pagamento deve ser efetuado amanhã", "alert"],
    [0, true, "Pagamento deve ser efetuado hoje", "attention"],
  ] as const)("apresenta D%+d conforme o contrato", (days, alert, message, tone) => {
    expect(paymentPresentation("PENDENTE", null, days, alert)).toEqual({ message, tone, details: [] });
  });

  it.each([[1, "1 dia de atraso."], [2, "2 dias de atraso."], [12, "12 dias de atraso."]] as const)(
    "apresenta %d dia(s) de atraso",
    (overdueDays, detail) => {
      expect(paymentPresentation("ATRASADO", null, -overdueDays, false)).toEqual({
        message: "Pagamento atrasado", tone: "overdue", details: [detail],
      });
    },
  );

  it("preserva aguardando confirmação e confirmado sem cobrança", () => {
    expect(paymentPresentation("AGUARDANDO_CONFIRMACAO", "AGUARDANDO_CONFIRMACAO", -2, false).message).toBe("Pagamento aguardando confirmação");
    expect(paymentPresentation("CONFIRMADO", "CONFIRMADO", -2, false).message).toBe("Pagamento confirmado");
  });

  it("informa atraso e rejeição anterior sem ocultar nenhum estado", () => {
    expect(paymentPresentation("ATRASADO", "REJEITADO", -2, false)).toEqual({
      message: "Pagamento atrasado",
      tone: "overdue",
      details: ["2 dias de atraso.", "Pagamento anterior rejeitado."],
    });
  });
});
