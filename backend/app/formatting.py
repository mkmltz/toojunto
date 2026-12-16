import re


LOWERCASE_NAME_PARTICLES = frozenset({"de", "da", "do", "das", "dos", "e"})
COMPOUND_NAME_SEPARATOR = re.compile(r"([-'’])")


def _capitalize_name_part(part: str) -> str:
    lowercase_part = part.lower()
    if not lowercase_part:
        return ""
    return f"{lowercase_part[0].upper()}{lowercase_part[1:]}"


def _capitalize_compound_name(word: str) -> str:
    return "".join(
        part if part in {"-", "'", "’"} else _capitalize_name_part(part)
        for part in COMPOUND_NAME_SEPARATOR.split(word)
    )


def format_person_name(value: str | None) -> str:
    if not isinstance(value, str):
        return ""

    words = value.split()
    return " ".join(
        word.lower()
        if index > 0 and word.lower() in LOWERCASE_NAME_PARTICLES
        else _capitalize_compound_name(word)
        for index, word in enumerate(words)
    )
