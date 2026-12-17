from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from ..formatting import format_person_name


@dataclass(frozen=True)
class FinancialMessage:
    event: str
    title: str
    internal_message: str
    email_subject: str
    email_body: str
    action_label: str


def _money(value: Decimal) -> str:
    rendered = f"{value:,.2f}".replace(",", "_").replace(".", ",").replace("_", ".")
    return f"R$ {rendered}"


def build_daily_financial_message(
    *,
    recipient_name: str,
    group_name: str,
    cycle_number: int,
    total_cycles: int,
    contemplated_name: str,
    amount: Decimal,
    due_date: date,
    days_until_due: int,
    previously_rejected: bool = False,
) -> FinancialMessage:
    name = format_person_name(recipient_name)
    contemplated = format_person_name(contemplated_name)
    value = _money(amount)
    due = due_date.strftime("%d/%m/%Y")
    details = (
        f"Grupo: {group_name}\n"
        f"Ciclo: {cycle_number} de {total_cycles}\n"
        f"Contemplado: {contemplated}\n"
        f"Valor da sua cota: {value}\n"
        f"Data de pagamento: {due}"
    )

    if 2 <= days_until_due <= 5:
        title = f"Faltam {days_until_due} dias para pagamento"
        return FinancialMessage(
            event="PAGAMENTO_VENCENDO",
            title=title,
            internal_message=(
                f"Prepare-se para pagar sua cota de {value} no {group_name}."
            ),
            email_subject=f"Faltam {days_until_due} dias para o seu pagamento | toojunto",
            email_body=(
                f"Olá, {name}!\n\nSeu próximo compromisso com o grupo está chegando.\n\n"
                f"{title}.\n\n{details}\n\n"
                "Organize-se para realizar seu pagamento até a data prevista.\n\n"
                "Se você já realizou o pagamento, registre-o no aplicativo para que "
                "o contemplado possa confirmar o recebimento.\n\n"
                "Juntos, construímos confiança a cada ciclo.\n\ntoojunto\nA vez de cada um."
            ),
            action_label="Acessar toojunto",
        )
    if days_until_due == 1:
        title = "Pagamento deve ser efetuado amanhã"
        return FinancialMessage(
            event="PAGAMENTO_VENCENDO",
            title=title,
            internal_message=f"Sua cota de {value} no {group_name} vence amanhã.",
            email_subject="Lembrete: seu pagamento é amanhã | toojunto",
            email_body=(
                f"Olá, {name}!\n\nSeu pagamento deve ser efetuado amanhã.\n\n"
                f"Confira os dados do seu compromisso:\n\n{details}\n\n"
                "Acesse o aplicativo para consultar os dados de pagamento e registrar "
                "sua transferência.\n\nSua pontualidade contribui para o sucesso de todo "
                "o grupo.\n\ntoojunto\nA vez de cada um."
            ),
            action_label="Acessar toojunto",
        )
    if days_until_due == 0:
        title = "Pagamento deve ser efetuado hoje"
        return FinancialMessage(
            event="PAGAMENTO_VENCENDO",
            title=title,
            internal_message=f"Sua cota de {value} no {group_name} vence hoje.",
            email_subject="Atenção: seu pagamento vence hoje | toojunto",
            email_body=(
                f"Olá, {name}!\n\nSeu pagamento deve ser efetuado hoje.\n\n{details}\n\n"
                "Realize seu pagamento diretamente ao contemplado e registre a "
                "transferência no aplicativo.\n\nContamos com você para manter os "
                "compromissos do grupo em dia.\n\ntoojunto\nA vez de cada um."
            ),
            action_label="Acessar toojunto",
        )
    if days_until_due < 0:
        late_days = abs(days_until_due)
        unit = "dia" if late_days == 1 else "dias"
        registration = (
            "Identificamos que seu pagamento rejeitado continua pendente no toojunto."
            if previously_rejected
            else "Identificamos que seu pagamento ainda não foi registrado no toojunto."
        )
        return FinancialMessage(
            event="PAGAMENTO_ATRASADO",
            title="Pagamento atrasado",
            internal_message=(
                f"Seu pagamento de {value} no {group_name} está atrasado há "
                f"{late_days} {unit}."
            ),
            email_subject="Atenção: você possui um pagamento em atraso | toojunto",
            email_body=(
                f"Olá, {name}!\n\n{registration}\n\nPagamento atrasado há "
                f"{late_days} {unit}.\n\n{details.replace('Valor da sua cota:', 'Valor pendente:')}\n\n"
                "Pedimos que regularize seu compromisso o quanto antes para que o grupo "
                "possa dar continuidade aos próximos ciclos.\n\nCaso já tenha realizado "
                "a transferência, registre o pagamento no aplicativo.\n\nO compromisso "
                "de cada participante é fundamental para o sucesso do grupo.\n\n"
                "toojunto\nA vez de cada um."
            ),
            action_label="Regularizar pagamento",
        )
    raise ValueError("No reminder is due before D-5")


def build_rejected_payment_message(
    *, recipient_name: str, group_name: str, cycle_number: int,
    total_cycles: int, contemplated_name: str, amount: Decimal,
) -> FinancialMessage:
    value = _money(amount)
    return FinancialMessage(
        event="PAGAMENTO_REJEITADO",
        title="Pagamento rejeitado",
        internal_message=(
            "O pagamento informado não foi confirmado pelo contemplado. "
            "Acesse o grupo para verificar e regularizar seu compromisso."
        ),
        email_subject="Pagamento não confirmado — verifique | toojunto",
        email_body=(
            f"Olá, {format_person_name(recipient_name)}!\n\nO pagamento que você "
            "registrou não foi confirmado pelo contemplado.\n\n"
            f"Grupo: {group_name}\nCiclo: {cycle_number} de {total_cycles}\n"
            f"Contemplado: {format_person_name(contemplated_name)}\nValor: {value}\n\n"
            "Acesse o aplicativo para verificar a situação e regularizar seu compromisso.\n\n"
            "Se necessário, entre em contato com o contemplado ou com o gestor do grupo.\n\n"
            "toojunto\nA vez de cada um."
        ),
        action_label="Verificar pagamento",
    )
