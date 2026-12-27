import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import App from "./App";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each([
  ["/login", "Senha", "current-password"],
  ["/cadastro", "Senha *", "new-password"],
  ["/cadastro", "Confirmar senha *", "new-password"],
  [`/reset-password#token=${"x".repeat(43)}`, "Nova senha", "new-password"],
  [`/reset-password#token=${"x".repeat(43)}`, "Confirme a nova senha", "new-password"],
])("alterna o campo %s / %s sem enviar o formulário", (path, label, autocomplete) => {
  localStorage.clear();
  history.replaceState(null, "", path);
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  render(<App />);
  const field = screen.getByLabelText(label) as HTMLInputElement;
  const toggle = screen.getByRole("button", { name: "Mostrar senha", description: label });
  const otherFields = [...document.querySelectorAll(".password-field input")].filter(
    (input) => input !== field,
  );
  expect(field).toHaveAttribute("type", "password");
  expect(field).toHaveAttribute("autocomplete", autocomplete);
  expect(field).toBeRequired();
  expect(toggle).toHaveAttribute("type", "button");
  expect(toggle.textContent).toBe("");
  expect(toggle.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  const hiddenIcon = toggle.querySelector("svg")!.innerHTML;
  fireEvent.change(field, { target: { value: "amostra-ficticia" } });
  field.focus();
  field.setSelectionRange(2, 6, "backward");
  fireEvent.pointerDown(toggle, { button: 0 });
  fireEvent.click(toggle);
  expect(field).toHaveAttribute("type", "text");
  expect(field).toHaveValue("amostra-ficticia");
  expect(field).toHaveFocus();
  expect([field.selectionStart, field.selectionEnd, field.selectionDirection]).toEqual([2, 6, "backward"]);
  expect(toggle).toHaveAccessibleName("Ocultar senha");
  expect(toggle.querySelector("svg")!.innerHTML).not.toBe(hiddenIcon);
  otherFields.forEach((other) => expect(other).toHaveAttribute("type", "password"));
  toggle.focus();
  fireEvent.click(toggle, { detail: 0 });
  expect(toggle).toHaveFocus();
  expect(field).toHaveAttribute("type", "password");
  expect(field).toHaveValue("amostra-ficticia");
  expect(fetchMock).not.toHaveBeenCalled();
});
