import { describe, expect, it } from "vitest";
import { formatPersonName } from "./formatPersonName";

describe("formatPersonName", () => {
  it.each([
    ["MOISES MALTEZ", "Moises Maltez"],
    ["moises maltez", "Moises Maltez"],
    ["mOiSeS mAlTeZ", "Moises Maltez"],
    ["MARIA DA SILVA", "Maria da Silva"],
    ["JOÃO DOS SANTOS", "João dos Santos"],
    ["ANA CLÁUDIA", "Ana Cláudia"],
    ["JOSÉ DE OLIVEIRA", "José de Oliveira"],
    ["DE SOUZA", "De Souza"],
    ["MARIA E JOÃO", "Maria e João"],
    ["  MARIA   DAS   DORES  ", "Maria das Dores"],
    ["ANA-MARIA D'ÁVILA", "Ana-Maria D'Ávila"],
    ["LUIZ O’CONNOR", "Luiz O’Connor"],
  ])("formata %j como %j", (input, expected) => {
    expect(formatPersonName(input)).toBe(expected);
  });

  it.each([null, undefined, "", "   "])("trata valor ausente ou vazio: %j", (input) => {
    expect(formatPersonName(input)).toBe("");
  });
});
