import pytest

from app.formatting import format_person_name


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("MOISES MALTEZ", "Moises Maltez"),
        ("moises maltez", "Moises Maltez"),
        ("mOiSeS mAlTeZ", "Moises Maltez"),
        ("MARIA DA SILVA", "Maria da Silva"),
        ("JOÃO DOS SANTOS", "João dos Santos"),
        ("ANA CLÁUDIA", "Ana Cláudia"),
        ("JOSÉ DE OLIVEIRA", "José de Oliveira"),
        ("DE SOUZA", "De Souza"),
        ("MARIA E JOÃO", "Maria e João"),
        ("  MARIA   DAS   DORES  ", "Maria das Dores"),
        ("ANA-MARIA D'ÁVILA", "Ana-Maria D'Ávila"),
        ("LUIZ O’CONNOR", "Luiz O’Connor"),
        (None, ""),
        ("", ""),
        ("   ", ""),
    ],
)
def test_format_person_name_matches_frontend_cases(value, expected):
    assert format_person_name(value) == expected


def test_format_person_name_safely_handles_non_string_value():
    assert format_person_name(42) == ""  # type: ignore[arg-type]
