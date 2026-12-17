from datetime import date
from decimal import Decimal

import pytest

from app.notifications.financial import (
    build_daily_financial_message,
    build_rejected_payment_message,
)


def build(days: int):
    return build_daily_financial_message(
        recipient_name="mARIA dA silva",
        group_name="Grupo Amigos",
        cycle_number=2,
        total_cycles=6,
        contemplated_name="JOÃO DOS SANTOS",
        amount=Decimal("200.00"),
        due_date=date(2026, 12, 20),
        days_until_due=days,
    )


@pytest.mark.parametrize(
    ("days", "title", "subject"),
    [
        (5, "Faltam 5 dias para pagamento", "Faltam 5 dias para o seu pagamento | toojunto"),
        (2, "Faltam 2 dias para pagamento", "Faltam 2 dias para o seu pagamento | toojunto"),
        (1, "Pagamento deve ser efetuado amanhã", "Lembrete: seu pagamento é amanhã | toojunto"),
        (0, "Pagamento deve ser efetuado hoje", "Atenção: seu pagamento vence hoje | toojunto"),
        (-1, "Pagamento atrasado", "Atenção: você possui um pagamento em atraso | toojunto"),
    ],
)
def test_catalogo_diario_html_texto_e_assuntos(days, title, subject):
    message = build(days)
    assert message.title == title
    assert message.email_subject == subject
    assert "Olá, Maria da Silva!" in message.email_body
    assert "Contemplado: João dos Santos" in message.email_body
    assert "R$ 200,00" in message.email_body
    assert "20/12/2026" in message.email_body
    assert message.action_label


def test_d6_nao_possui_mensagem():
    with pytest.raises(ValueError, match="before D-5"):
        build(6)


def test_atraso_respeita_singular_plural_e_rejeicao_anterior():
    assert "há 1 dia." in build(-1).internal_message
    assert "há 2 dias." in build(-2).internal_message
    rejected = build_daily_financial_message(
        recipient_name="Ana", group_name="Grupo", cycle_number=1,
        total_cycles=3, contemplated_name="Bia", amount=Decimal("10"),
        due_date=date(2026, 12, 1), days_until_due=-2,
        previously_rejected=True,
    )
    assert "pagamento rejeitado continua pendente" in rejected.email_body


def test_template_de_rejeicao_oficial():
    message = build_rejected_payment_message(
        recipient_name="ANA CLÁUDIA", group_name="Grupo Amigos",
        cycle_number=1, total_cycles=4, contemplated_name="JOÃO DOS SANTOS",
        amount=Decimal("99.90"),
    )
    assert message.title == "Pagamento rejeitado"
    assert message.email_subject == "Pagamento não confirmado — verifique | toojunto"
    assert "Olá, Ana Cláudia!" in message.email_body
    assert "Valor: R$ 99,90" in message.email_body
