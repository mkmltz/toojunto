import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import type { GrupoDetalhe, GrupoLista } from "./types/groups";

const usuario = { id: 1, nome: "Ana Souza", email: "ana@example.com", telefone: null };

function resposta(corpo: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: vi.fn().mockResolvedValue(corpo) } as unknown as Response;
}

const previsaoCompensacao = {
  valor_cota: "200.00", quantidade_participantes: 10, quantidade_ciclos: 10, compensacao_modelo: "MODELO_B",
  compensacao_taxa_anual: "0.060000", compensacao_total: "55.48", valor_cota_ultimo_ciclo: "206.16",
  valor_previsto_pagador_ultimo_ciclo: "206.16", valor_premio: "2000.00",
  total_previsto_ultimo_contemplado: "2055.48", total_efetivamente_transferido_ultimo_ciclo: "1855.48",
  compensacao_somente_ultimo_ciclo: true,
};

function mockarComPrevisao(...respostas: Response[]) {
  let indice = 0;
  vi.mocked(fetch).mockReset();
  vi.mocked(fetch).mockImplementation(async (input) => {
    if (String(input).endsWith("/groups/compensation-preview")) return resposta(previsaoCompensacao);
    return respostas[indice++];
  });
}

function grupo(sobrescritas: Partial<GrupoDetalhe & GrupoLista> = {}): GrupoDetalhe & GrupoLista {
  return { id: 1, nome: "Grupo dos Amigos", gestor_id: 1, gestor_nome: "Ana Souza", valor_cota: "200.00", valor_premio: "2000.00", quantidade_participantes: 10, quantidade_ciclos: 10, data_inicio: "2026-10-01", status: "RASCUNHO", created_at: "2026-09-16T12:00:00", papel: "GESTOR", vagas_disponiveis: 8, formacao: { quantidade_atual: 2, limite: 10, vagas_disponiveis: 8, participantes: [{ nome: "Ana Souza", papel: "GESTOR" }, { nome: "Bruno Lima", papel: "PARTICIPANTE" }] }, ...sobrescritas };
}

function progressoSorteado() {
  return {
    ciclo_atual: 1, total_ciclos: 2, contemplado_ciclo_atual: "Ana Souza", data_prevista_ciclo_atual: "2026-10-10",
    ciclos: [
      { numero_ciclo: 1, nome: "Ana Souza", papel: "GESTOR", data_prevista: "2026-10-10", situacao: "ATUAL" },
      { numero_ciclo: 2, nome: "Bruno Lima", papel: "PARTICIPANTE", data_prevista: "2026-11-09", situacao: "PROXIMO" },
    ],
  };
}

function grupoEditavel(sobrescritas: Partial<GrupoDetalhe & GrupoLista> = {}): GrupoDetalhe & GrupoLista {
  return grupo({
    data_inicio: "2027-01-10",
    vagas_disponiveis: 9,
    formacao: { quantidade_atual: 1, limite: 10, vagas_disponiveis: 9, participantes: [{ nome: "Ana Souza", papel: "GESTOR" }] },
    ...sobrescritas,
  });
}

const convite = {
  id: 7,
  group_id: 1,
  token: "token-seguro",
  invite_path: "/invites/token-seguro",
  created_at: "2026-09-20T12:00:00",
};

async function autenticar(grupos: GrupoLista[] = []) {
  localStorage.setItem("toojunto_access_token", "token-valido");
  vi.mocked(fetch).mockResolvedValueOnce(resposta(usuario)).mockResolvedValueOnce(resposta(grupos));
  const app = render(<App />);
  await screen.findByRole("heading", { name: "Meus Grupos" });
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:8000/groups?categoria=acompanhamento", expect.anything()));
  return app;
}

async function abrirDetalhes(dadosGrupo = grupo()) {
  await autenticar([dadosGrupo]);
  vi.mocked(fetch).mockResolvedValueOnce(resposta(dadosGrupo));
  fireEvent.click(screen.getByRole("button", { name: "Ver grupo" }));
  await screen.findByRole("heading", { name: dadosGrupo.nome });
}

function preencherFormulario(nome = "Grupo Atualizado", valor = "250.00", participantes = "8") {
  fireEvent.change(screen.getByLabelText("Nome do grupo *"), { target: { value: nome } });
  fireEvent.change(screen.getByLabelText("Valor por ciclo (R$) *"), { target: { value: valor } });
  fireEvent.change(screen.getByLabelText("Quantidade de participantes *"), { target: { value: participantes } });
  fireEvent.change(screen.getByLabelText("Data de início *"), { target: { value: "2027-01-10" } });
}

describe("US-003.1 e US-004", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  beforeEach(() => { localStorage.clear(); vi.stubGlobal("fetch", vi.fn()); });

  it("não mostra navegação autenticada no login nem no cadastro", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Bem-vindo ao toojunto" });
    expect(screen.queryByRole("navigation", { name: "Navegação autenticada" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Criar minha conta" }));
    expect(screen.getByRole("heading", { name: "Criar sua conta" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Navegação autenticada" })).not.toBeInTheDocument();
  });

  it("mostra a identificação do MVP logo após o formulário de login", async () => {
    render(<App />);
    const identificacao = await screen.findByText("toojunto MVP 1.0", { exact: true });
    const formulario = screen.getByRole("button", { name: "Entrar" }).closest("form");
    expect(identificacao).toBeVisible();
    expect(identificacao).toHaveClass("center", "small");
    expect(identificacao.previousElementSibling).toBe(formulario);
  });

  it("carrega Meus Grupos com dados simples de gestor e participante", async () => {
    await autenticar([grupo(), grupo({ id: 2, nome: "Grupo da Família", papel: "PARTICIPANTE", gestor_id: 9, gestor_nome: "Carlos Lima" })]);
    expect(screen.getByText("Grupo dos Amigos")).toBeInTheDocument();
    expect(screen.getByText("Grupo da Família")).toBeInTheDocument();
    expect(screen.getByText("Gestor")).toBeInTheDocument();
    expect(screen.getByText("Participante")).toBeInTheDocument();
    expect(screen.getByText("Gestor: Ana Souza")).toBeInTheDocument();
    expect(screen.getByText("Gestor: Carlos Lima")).toBeInTheDocument();
    expect(screen.queryByText(/@example.com/)).not.toBeInTheDocument();
    const cardProprio = screen.getByText("Grupo dos Amigos").closest("article")!;
    const papel = within(cardProprio).getByText("Gestor");
    const nomeGestor = within(cardProprio).getByText("Gestor: Ana Souza");
    expect(papel.compareDocumentPosition(nomeGestor) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByText("R$ 200,00")).toHaveLength(2);
    expect(screen.getAllByText("R$ 2.000,00")).toHaveLength(2);
  });

  it("mostra estado vazio", async () => {
    await autenticar();
    expect(await screen.findByRole("heading", { name: "Nenhum grupo em acompanhamento" })).toBeInTheDocument();
  });

  it("separa Meus Grupos e Histórico e preserva a origem ao voltar dos detalhes", async () => {
    const emAcompanhamento = grupo({ nome: "Grupo em andamento", status: "ATIVO" });
    const encerrado = grupo({ id: 2, nome: "Grupo encerrado", status: "ENCERRADO" });
    const cancelado = grupo({ id: 3, nome: "Grupo cancelado", status: "CANCELADO" });
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/auth/me")) return resposta(usuario);
      if (url.endsWith("/notifications/unread-count")) return resposta({ count: 0 });
      if (url.endsWith("/groups?categoria=acompanhamento")) return resposta([emAcompanhamento]);
      if (url.endsWith("/groups?categoria=historico")) return resposta([encerrado, cancelado]);
      if (url.endsWith("/groups/2")) return resposta(encerrado);
      return resposta({}, 404);
    });
    localStorage.setItem("toojunto_access_token", "token-valido");

    render(<App />);

    expect(await screen.findByText("Grupo em andamento")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Grupos" })).toHaveAttribute("aria-current", "page");
    const navegacao = screen.getByRole("navigation", { name: "Navegação autenticada" });
    expect(within(navegacao).getAllByRole("button")).toHaveLength(4);
    expect(within(navegacao).queryByRole("button", { name: "Sair" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sair" })).toBeInTheDocument();
    expect(screen.queryByText("Grupo encerrado")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Histórico" }));
    expect(screen.getByRole("status")).toHaveTextContent("Carregando histórico...");
    expect(await screen.findByRole("heading", { name: "Histórico" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Histórico" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByText("Grupo encerrado")).toBeInTheDocument();
    expect(screen.getByText("Grupo cancelado")).toBeInTheDocument();
    expect(screen.getByText("Grupo concluído")).toBeInTheDocument();
    expect(screen.getByText("Cancelado")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:8000/groups?categoria=historico", expect.anything());

    const cardEncerrado = screen.getByText("Grupo encerrado").closest("article")!;
    fireEvent.click(within(cardEncerrado).getByRole("button", { name: "Ver grupo" }));
    fireEvent.click(await screen.findByRole("button", { name: "← Voltar para o Histórico" }));

    expect(await screen.findByRole("heading", { name: "Histórico" })).toBeInTheDocument();
    await waitFor(() => expect(
      vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/groups?categoria=historico")),
    ).toHaveLength(2));
  });

  it("preserva o filtro ao abrir Ver Grupo, retornar e atualizar a listagem", async () => {
    const formando = grupo({ nome: "Grupo filtrado", status: "RASCUNHO", vagas_disponiveis: 2 });
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/auth/me")) return resposta(usuario);
      if (url.endsWith("/notifications/unread-count")) return resposta({ count: 0 });
      if (url.endsWith("/groups?categoria=acompanhamento")) return resposta([formando]);
      if (url.endsWith("/groups/1")) return resposta(formando);
      return resposta({}, 404);
    });
    localStorage.setItem("toojunto_access_token", "token-valido");
    render(<App />);

    await screen.findByText("Grupo filtrado");
    fireEvent.click(screen.getByRole("button", { name: "Em formação: 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Ver grupo" }));
    fireEvent.click(await screen.findByRole("button", { name: /Voltar para Meus Grupos/ }));

    expect(await screen.findByRole("button", { name: "Em formação: 1" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Grupo filtrado")).toBeInTheDocument();
    await waitFor(() => expect(
      vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/groups?categoria=acompanhamento")),
    ).toHaveLength(2));
  });

  it("trata vazio e erro no Histórico e permite tentar novamente", async () => {
    let tentativasHistorico = 0;
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/auth/me")) return resposta(usuario);
      if (url.endsWith("/notifications/unread-count")) return resposta({ count: 0 });
      if (url.endsWith("/groups?categoria=acompanhamento")) return resposta([]);
      if (url.endsWith("/groups?categoria=historico")) {
        tentativasHistorico += 1;
        return tentativasHistorico === 1 ? resposta({}, 500) : resposta([]);
      }
      return resposta({}, 404);
    });
    localStorage.setItem("toojunto_access_token", "token-valido");
    render(<App />);
    await screen.findByRole("heading", { name: "Meus Grupos" });

    fireEvent.click(screen.getByRole("button", { name: "Histórico" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar o histórico.");
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));

    expect(await screen.findByRole("heading", { name: "Nenhum grupo no histórico" })).toBeInTheDocument();
  });

  it("mantém uma única barra e espaço inferior com muitos grupos", async () => {
    const muitosGrupos = Array.from({ length: 15 }, (_, indice) => grupo({ id: indice + 1, nome: `Grupo ${indice + 1}` }));
    await autenticar(muitosGrupos);

    expect(screen.getAllByRole("article")).toHaveLength(15);
    expect(screen.getAllByRole("navigation", { name: "Navegação autenticada" })).toHaveLength(1);
    expect(document.querySelector(".authenticated-area .main-content")).toBeInTheDocument();
  });

  it("abre detalhes por GET e persiste o id selecionado", async () => {
    await abrirDetalhes();
    expect(screen.getAllByRole("navigation", { name: "Navegação autenticada" })).toHaveLength(1);
    expect(screen.getByRole("img", { name: "toojunto" })).toHaveAttribute("src", "/brand/toojunto-logo.svg");
    expect(fetch).toHaveBeenLastCalledWith("http://127.0.0.1:8000/groups/1", expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer token-valido" }) }));
    expect(localStorage.getItem("toojunto_selected_group_id")).toBe("1");
    expect(screen.getByText("Seu papel: Gestor")).toBeInTheDocument();
    expect(screen.getByText("01/10/2026")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Navegação principal" })).not.toBeInTheDocument();
    expect(screen.queryByText("Pagamentos")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Histórico" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "← Voltar para Meus Grupos" }));
    expect(await screen.findByRole("heading", { name: "Meus Grupos" })).toBeInTheDocument();
  });

  it("restaura detalhes após F5 usando GET", async () => {
    localStorage.setItem("toojunto_access_token", "token-valido");
    localStorage.setItem("toojunto_selected_group_id", "1");
    vi.mocked(fetch).mockResolvedValueOnce(resposta(usuario)).mockResolvedValueOnce(resposta(grupo()));
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Grupo dos Amigos" })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:8000/groups/1", expect.anything());
  });

  it("participante visualiza sem ações de gestão", async () => {
    await abrirDetalhes(grupo({ papel: "PARTICIPANTE", gestor_id: 9 }));
    expect(screen.getByText("Seu papel: Participante")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Editar grupo" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancelar grupo" })).not.toBeInTheDocument();
  });

  it("grupo cancelado permanece na lista e não apresenta ações", async () => {
    const cancelado = grupo({ status: "CANCELADO" });
    await abrirDetalhes(cancelado);
    expect(screen.getByText("CANCELADO")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Editar grupo" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancelar grupo" })).not.toBeInTheDocument();
  });

  it("edita, recalcula visualmente e envia somente campos permitidos", async () => {
    await abrirDetalhes(grupoEditavel());
    fireEvent.click(screen.getByRole("button", { name: "Editar grupo" }));
    preencherFormulario();
    expect(screen.getByLabelText("Quantidade de ciclos")).toHaveValue(8);
    expect(screen.getByText("R$ 2.000,00")).toBeInTheDocument();
    const atualizado = { ...grupoEditavel(), nome: "Grupo Atualizado", valor_cota: "250.00", valor_premio: "2000.00", quantidade_participantes: 8, quantidade_ciclos: 8, data_inicio: "2027-01-10", formacao: { ...grupoEditavel().formacao, limite: 8, vagas_disponiveis: 7 } };
    mockarComPrevisao(resposta(atualizado), resposta(atualizado));
    fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));
    expect(await screen.findByText("Grupo atualizado com sucesso.")).toBeInTheDocument();
    expect(screen.getByText("1 de 8 pessoas")).toBeInTheDocument();
    const payload = { nome: "Grupo Atualizado", valor_cota: "250.00", quantidade_participantes: 8, data_inicio: "2027-01-10" };
    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:8000/groups/1", expect.objectContaining({ method: "PATCH", body: JSON.stringify(payload) }));
    expect(payload).not.toHaveProperty("quantidade_ciclos");
    expect(payload).not.toHaveProperty("valor_premio");
    expect(payload).not.toHaveProperty("gestor_id");
    expect(payload).not.toHaveProperty("status");
    expect(payload).not.toHaveProperty("papel");
  });

  it("solicita confirmação antes de cancelar e permite voltar", async () => {
    await abrirDetalhes();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar grupo" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("não será excluído");
    expect(fetch).toHaveBeenCalledTimes(4);
    fireEvent.click(screen.getByRole("button", { name: "Voltar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("cancela, mantém detalhes e remove ações", async () => {
    await abrirDetalhes();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar grupo" }));
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ ...grupo(), status: "CANCELADO" }));
    fireEvent.click(screen.getByRole("button", { name: "Sim, cancelar grupo" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Grupo cancelado");
    expect(screen.getByText("CANCELADO")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Grupo dos Amigos" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Editar grupo" })).not.toBeInTheDocument();
    expect(fetch).toHaveBeenLastCalledWith("http://127.0.0.1:8000/groups/1/cancel", expect.objectContaining({ method: "POST" }));
  });

  it("trata 404 ao abrir detalhes", async () => {
    await autenticar([grupo()]);
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ detail: "Grupo não encontrado." }, 404));
    fireEvent.click(screen.getByRole("button", { name: "Ver grupo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Grupo não encontrado ou sem acesso.");
  });

  it.each([
    [403, "Você não tem permissão"],
    [422, "Confira os dados"],
    [500, "Falha interna"],
  ])("trata erro %s na edição", async (status, mensagem) => {
    await abrirDetalhes(grupoEditavel());
    fireEvent.click(screen.getByRole("button", { name: "Editar grupo" }));
    mockarComPrevisao(resposta({ detail: status === 500 ? "Falha interna" : "erro" }, status));
    fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(mensagem);
  });

  it("trata 409 e recarrega o grupo", async () => {
    await abrirDetalhes(grupoEditavel());
    fireEvent.click(screen.getByRole("button", { name: "Editar grupo" }));
    mockarComPrevisao(resposta({ detail: "conflito" }, 409), resposta(grupo({ status: "CANCELADO" })));
    fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("não pode mais ser alterado");
  });

  it("encerra sessão quando a listagem retorna 401", async () => {
    localStorage.setItem("toojunto_access_token", "token-valido");
    vi.mocked(fetch).mockResolvedValueOnce(resposta(usuario)).mockResolvedValueOnce(resposta({ detail: "Credenciais inválidas." }, 401));
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Bem-vindo ao toojunto" })).toBeInTheDocument();
    expect(localStorage.getItem("toojunto_access_token")).toBeNull();
  });

  it("trata falha de rede na listagem e permite tentar novamente", async () => {
    localStorage.setItem("toojunto_access_token", "token-valido");
    vi.mocked(fetch).mockResolvedValueOnce(resposta(usuario)).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar seus grupos.");
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeInTheDocument();
  });

  it("preserva criação com ciclos calculados e sem valor do prêmio", async () => {
    await autenticar();
    fireEvent.click(screen.getByRole("button", { name: "Criar novo grupo" }));
    expect(screen.getAllByRole("navigation", { name: "Navegação autenticada" })).toHaveLength(1);
    preencherFormulario("Grupo Novo", "200.00", "5");
    mockarComPrevisao(resposta(grupo({ nome: "Grupo Novo", quantidade_participantes: 5, quantidade_ciclos: 5 }), 201));
    fireEvent.click(screen.getByRole("button", { name: "Criar grupo" }));
    expect(await screen.findByText("Grupo criado com sucesso.")).toBeInTheDocument();
    const payload = { nome: "Grupo Novo", valor_cota: "200.00", quantidade_participantes: 5, quantidade_ciclos: 5, data_inicio: "2027-01-10" };
    const chamadas = vi.mocked(fetch).mock.calls;
    const ultimaChamada = chamadas[chamadas.length - 1];
    expect(ultimaChamada[0]).toBe("http://127.0.0.1:8000/groups");
    expect(ultimaChamada[1]).toEqual(expect.objectContaining({ method: "POST" }));
    expect(JSON.parse(String(ultimaChamada[1]?.body))).toEqual(payload);
    expect(payload).not.toHaveProperty("valor_premio");
  });

  it("permite criar com 12 participantes e deriva 12 ciclos", async () => {
    await autenticar();
    fireEvent.click(screen.getByRole("button", { name: "Criar novo grupo" }));
    preencherFormulario("Grupo Limite", "200.00", "12");
    expect(screen.getByLabelText("Quantidade de participantes *")).toHaveAttribute("max", "12");
    expect(screen.getByLabelText("Quantidade de ciclos")).toHaveValue(12);
    mockarComPrevisao(resposta(grupo({ nome: "Grupo Limite", quantidade_participantes: 12, quantidade_ciclos: 12 }), 201));

    fireEvent.click(screen.getByRole("button", { name: "Criar grupo" }));

    expect(await screen.findByText("Grupo criado com sucesso.")).toBeInTheDocument();
    const chamadas = vi.mocked(fetch).mock.calls;
    const [, opcoes] = chamadas[chamadas.length - 1];
    expect(JSON.parse(String(opcoes?.body))).toEqual(expect.objectContaining({
      quantidade_participantes: 12,
      quantidade_ciclos: 12,
    }));
  });

  it("bloqueia criação acima de 12 sem enviar payload", async () => {
    await autenticar();
    fireEvent.click(screen.getByRole("button", { name: "Criar novo grupo" }));
    preencherFormulario("Grupo Grande", "200.00", "100");
    const chamadasAntes = vi.mocked(fetch).mock.calls.length;

    fireEvent.click(screen.getByRole("button", { name: "Criar grupo" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Máximo de 12 participantes.");
    expect(screen.getByLabelText("Quantidade de ciclos")).toHaveValue(100);
    expect(fetch).toHaveBeenCalledTimes(chamadasAntes);
  });

  it("bloqueia edição acima de 12 sem enviar payload", async () => {
    await abrirDetalhes(grupoEditavel());
    fireEvent.click(screen.getByRole("button", { name: "Editar grupo" }));
    fireEvent.change(screen.getByLabelText("Quantidade de participantes *"), { target: { value: "1000" } });
    const chamadasAntes = vi.mocked(fetch).mock.calls.length;

    fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Máximo de 12 participantes.");
    expect(screen.getByLabelText("Quantidade de participantes *")).toHaveAttribute("max", "12");
    expect(fetch).toHaveBeenCalledTimes(chamadasAntes);
  });

  it("mostra erro específico de data e preserva o formulário", async () => {
    await autenticar();
    fireEvent.click(screen.getByRole("button", { name: "Criar novo grupo" }));
    preencherFormulario("Grupo Data", "180.00", "4");
    mockarComPrevisao(resposta({ detail: [{ loc: ["body", "data_inicio"], msg: "Value error, A data de início do grupo não pode ser menor que a data de hoje.", type: "value_error" }] }, 422));

    fireEvent.click(screen.getByRole("button", { name: "Criar grupo" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("A data de início do grupo não pode ser menor que a data de hoje.");
    expect(screen.getByLabelText("Nome do grupo *")).toHaveValue("Grupo Data");
    expect(screen.getByLabelText("Valor por ciclo (R$) *")).toHaveValue(180);
    expect(screen.getByLabelText("Data de início *")).toHaveAttribute("min");
  });

  it("mostra erro específico de nome duplicado na criação", async () => {
    await autenticar();
    fireEvent.click(screen.getByRole("button", { name: "Criar novo grupo" }));
    preencherFormulario("Amigos", "200.00", "5");
    const mensagem = 'Você já possui um grupo ativo chamado "Amigos". Escolha outro nome para o novo grupo.';
    mockarComPrevisao(resposta({ detail: mensagem }, 409));

    fireEvent.click(screen.getByRole("button", { name: "Criar grupo" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(mensagem);
    expect(screen.getByLabelText("Nome do grupo *")).toHaveValue("Amigos");
  });

  it("mostra erro específico de nome duplicado na edição", async () => {
    const editavel = grupoEditavel();
    await abrirDetalhes(editavel);
    fireEvent.click(screen.getByRole("button", { name: "Editar grupo" }));
    fireEvent.change(screen.getByLabelText("Nome do grupo *"), { target: { value: "Amigos" } });
    const mensagem = 'Você já possui um grupo ativo chamado "Amigos". Escolha outro nome para o novo grupo.';
    mockarComPrevisao(resposta({ detail: mensagem }, 409), resposta(editavel));

    fireEvent.click(screen.getByRole("button", { name: "Salvar alterações" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(mensagem);
    expect(screen.getByLabelText("Nome do grupo *")).toHaveValue("Amigos");
  });

  it("preserva login e logout", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ access_token: "token-valido", token_type: "bearer" })).mockResolvedValueOnce(resposta(usuario)).mockResolvedValueOnce(resposta([]));
    render(<App />);
    expect(screen.getByRole("img", { name: "toojunto" })).toHaveAttribute("src", "/brand/toojunto-logo.svg");
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "ana@example.com" } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "senha-segura" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    await screen.findByRole("heading", { name: "Meus Grupos" });
    fireEvent.click(screen.getByRole("button", { name: "Sair" }));
    expect(await screen.findByRole("heading", { name: "Bem-vindo ao toojunto" })).toBeInTheDocument();
    expect(localStorage.getItem("toojunto_access_token")).toBeNull();
  });

  it("limpa grupos e chave Pix ao trocar da sessão A para a sessão B", async () => {
    const usuarioB = { id: 2, nome: "Bruna Lima", email: "bruna@example.com", telefone: null };
    let logins = 0;
    vi.mocked(fetch).mockImplementation(async (input, options) => {
      const url = String(input);
      const authorization = (options?.headers as Record<string, string> | undefined)?.Authorization;
      if (url.endsWith("/auth/login")) {
        logins += 1;
        return resposta({ access_token: logins === 1 ? "token-a" : "token-b", token_type: "bearer" });
      }
      if (url.endsWith("/auth/me")) return resposta(authorization === "Bearer token-a" ? usuario : usuarioB);
      if (url.endsWith("/groups?categoria=acompanhamento")) return resposta(authorization === "Bearer token-a" ? [grupo({ nome: "Grupo privado A" })] : []);
      if (url.endsWith("/notifications/unread-count")) return resposta({ count: 0 });
      if (url.endsWith("/auth/me/pix")) return resposta({ chave_pix: authorization === "Bearer token-a" ? "pix-privado-a" : null });
      throw new Error(`Requisição inesperada: ${url}`);
    });
    render(<App />);

    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "ana@example.com" } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "senha-segura" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await screen.findByText("Grupo privado A")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Em formação: 1" }));
    expect(screen.getByRole("button", { name: "Em formação: 1" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Minha chave Pix" }));
    await waitFor(() => expect(screen.getByLabelText("Chave Pix")).toHaveValue("pix-privado-a"));
    fireEvent.click(screen.getByRole("button", { name: "Sair" }));

    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "bruna@example.com" } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "senha-segura" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await screen.findByRole("heading", { name: "Nenhum grupo em acompanhamento" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Todos: 0" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("Grupo privado A")).not.toBeInTheDocument();
    expect(screen.queryByText("pix-privado-a")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Minha chave Pix" }));
    expect(await screen.findByLabelText("Chave Pix")).toHaveValue("");
  });

  it("usa sempre a terminologia Grupo", async () => {
    await autenticar();
    expect(document.body.textContent).not.toMatch(/caixinha/i);
  });
});

describe("US-007", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  beforeEach(() => { localStorage.clear(); vi.stubGlobal("fetch", vi.fn()); });

  it("renderiza a formação e os papéis usando os dados do Backend", async () => {
    await abrirDetalhes();

    const formacao = screen.getByRole("region", { name: "Participantes" });
    expect(within(formacao).getByText("2 de 10 pessoas")).toBeInTheDocument();
    expect(within(formacao).getByText("Ana Souza")).toBeInTheDocument();
    expect(within(formacao).getByText("Gestor")).toBeInTheDocument();
    expect(within(formacao).getByText("Bruno Lima")).toBeInTheDocument();
    expect(within(formacao).getByText("Participante")).toBeInTheDocument();
    expect(within(formacao).getByText("Faltam 8 participantes.")).toBeInTheDocument();
  });

  it("trata uma vaga restante no singular", async () => {
    await abrirDetalhes(grupo({
      formacao: {
        quantidade_atual: 9,
        limite: 10,
        vagas_disponiveis: 1,
        participantes: [{ nome: "Ana Souza", papel: "GESTOR" }],
      },
    }));

    expect(screen.getByText("Falta apenas 1 participante.")).toBeInTheDocument();
  });

  it("informa quando o Grupo está completo", async () => {
    await abrirDetalhes(grupo({
      formacao: {
        quantidade_atual: 10,
        limite: 10,
        vagas_disponiveis: 0,
        participantes: [{ nome: "Ana Souza", papel: "GESTOR" }],
      },
    }));

    expect(screen.getByText("Grupo completo!")).toBeInTheDocument();
  });

  it("mantém edição antes do primeiro aceite", async () => {
    await abrirDetalhes(grupoEditavel());

    expect(screen.getByRole("button", { name: "Convidar pessoas" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Editar grupo" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancelar grupo" })).toBeInTheDocument();
  });

  it("oculta edição após aceite e preserva cancelamento", async () => {
    await abrirDetalhes();

    expect(screen.queryByRole("button", { name: "Editar grupo" })).not.toBeInTheDocument();
    expect(screen.getByText("As regras deste grupo não podem mais ser alteradas porque um participante já aceitou o convite.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancelar grupo" })).toBeInTheDocument();
  });

  it("não oferece ações de Gestor ao Participante", async () => {
    await abrirDetalhes(grupo({ papel: "PARTICIPANTE", gestor_id: 9 }));

    expect(screen.getByRole("region", { name: "Participantes" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Convidar pessoas" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Editar grupo" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancelar grupo" })).not.toBeInTheDocument();
  });
});

describe("US-005", () => {
  const escreverClipboard = vi.fn().mockResolvedValue(undefined);

  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("fetch", vi.fn());
    escreverClipboard.mockClear();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: escreverClipboard },
    });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: undefined,
    });
  });

  it("mostra Convidar pessoas apenas para Gestor em RASCUNHO", async () => {
    await abrirDetalhes();
    expect(screen.getByRole("button", { name: "Convidar pessoas" })).toBeInTheDocument();

    cleanup();
    localStorage.clear();
    await abrirDetalhes(grupo({ papel: "PARTICIPANTE", gestor_id: 9 }));
    expect(screen.queryByRole("button", { name: "Convidar pessoas" })).not.toBeInTheDocument();

    cleanup();
    localStorage.clear();
    await abrirDetalhes(grupo({ status: "FORMANDO" }));
    expect(screen.queryByRole("button", { name: "Convidar pessoas" })).not.toBeInTheDocument();
  });

  it("solicita o convite por POST e monta o link com a origem atual", async () => {
    await abrirDetalhes();
    vi.mocked(fetch).mockResolvedValueOnce(resposta(convite));

    fireEvent.click(screen.getByRole("button", { name: "Convidar pessoas" }));

    const link = `${window.location.origin}/invites/token-seguro`;
    expect(await screen.findByLabelText("Link do convite")).toHaveTextContent(link);
    expect(fetch).toHaveBeenLastCalledWith(
      "http://127.0.0.1:8000/groups/1/invite",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer token-valido" }),
      }),
    );
  });

  it("copia o link completo e apresenta feedback", async () => {
    await abrirDetalhes();
    vi.mocked(fetch).mockResolvedValueOnce(resposta(convite));
    fireEvent.click(screen.getByRole("button", { name: "Convidar pessoas" }));
    await screen.findByRole("button", { name: "Copiar link" });

    fireEvent.click(screen.getByRole("button", { name: "Copiar link" }));

    await waitFor(() => expect(escreverClipboard).toHaveBeenCalledWith(`${window.location.origin}/invites/token-seguro`));
    expect(screen.getByRole("status")).toHaveTextContent("Link copiado com sucesso.");
  });

  it("usa o compartilhamento nativo com Gestor, Grupo e URL completa", async () => {
    const compartilhar = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", { configurable: true, value: compartilhar });
    await abrirDetalhes();
    vi.mocked(fetch).mockResolvedValueOnce(resposta(convite));
    fireEvent.click(screen.getByRole("button", { name: "Convidar pessoas" }));
    await screen.findByRole("button", { name: "Compartilhar convite" });

    fireEvent.click(screen.getByRole("button", { name: "Compartilhar convite" }));

    const urlCompleta = `${window.location.origin}/invites/token-seguro`;
    await waitFor(() => expect(compartilhar).toHaveBeenCalledOnce());
    const dadosCompartilhados = compartilhar.mock.calls[0][0];
    expect(dadosCompartilhados).toEqual(expect.objectContaining({ url: urlCompleta }));
    expect(dadosCompartilhados.text).toContain("Ana Souza");
    expect(dadosCompartilhados.text).toContain("Grupo dos Amigos");
    expect(dadosCompartilhados.text).toContain(urlCompleta);
    expect(dadosCompartilhados.text).not.toContain("127.0.0.1");
    expect(screen.getByRole("status")).toHaveTextContent("Convite compartilhado.");
  });

  it("copia o link como fallback quando navigator.share não existe", async () => {
    await abrirDetalhes();
    vi.mocked(fetch).mockResolvedValueOnce(resposta(convite));
    fireEvent.click(screen.getByRole("button", { name: "Convidar pessoas" }));
    await screen.findByRole("button", { name: "Compartilhar convite" });

    fireEvent.click(screen.getByRole("button", { name: "Compartilhar convite" }));

    await waitFor(() => expect(escreverClipboard).toHaveBeenCalledOnce());
    expect(screen.getByRole("status")).toHaveTextContent("Link copiado com sucesso.");
  });

  it.each([
    [404, "Este Grupo não está disponível."],
    [409, "Este Grupo não permite mais convites."],
    [500, "Não foi possível obter o convite. Tente novamente."],
  ])("trata erro %s ao obter convite", async (status, mensagem) => {
    await abrirDetalhes();
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ detail: "erro" }, status));
    fireEvent.click(screen.getByRole("button", { name: "Convidar pessoas" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(mensagem);
    expect(screen.getByRole("button", { name: "Convidar pessoas" })).toBeInTheDocument();
  });

  it("encerra a sessão quando o convite retorna 401", async () => {
    await abrirDetalhes();
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ detail: "Credenciais inválidas." }, 401));
    fireEvent.click(screen.getByRole("button", { name: "Convidar pessoas" }));
    expect(await screen.findByRole("heading", { name: "Bem-vindo ao toojunto" })).toBeInTheDocument();
    expect(localStorage.getItem("toojunto_access_token")).toBeNull();
  });
});

describe("US-008 — sinalização em Meus Grupos", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  beforeEach(() => { localStorage.clear(); vi.stubGlobal("fetch", vi.fn()); });

  it.each(["GESTOR", "PARTICIPANTE"] as const)("mostra todas as situações para %s", async (papel) => {
    const grupos = [
      grupo({ id: 1, nome: "Formando", papel, vagas_disponiveis: 3 }),
      grupo({ id: 2, nome: "Completo", papel, vagas_disponiveis: 0 }),
      grupo({ id: 3, nome: "Preparado", papel, status: "SORTEIO", vagas_disponiveis: 0 }),
      grupo({ id: 4, nome: "Cancelado teste", papel, status: "CANCELADO", vagas_disponiveis: 2 }),
    ];
    await autenticar(grupos);
    const lista = screen.getByRole("region", { name: "Meus Grupos" });
    const badges = Array.from(lista.querySelectorAll(".group-situation"));
    expect(badges.map((badge) => badge.textContent)).toEqual(["Em formação", "Grupo completo", "Pronto para sorteio", "Cancelado"]);
    expect(badges.map((badge) => badge.className)).toEqual([
      "badge group-situation forming", "badge group-situation complete",
      "badge group-situation ready", "badge group-situation danger",
    ]);
    expect(within(lista).queryByText("RASCUNHO")).not.toBeInTheDocument();
    expect(within(lista).queryByRole("button", { name: "Realizar sorteio" })).not.toBeInTheDocument();
  });
});

describe("US-008", () => {
  const completo = grupo({ formacao: { ...grupo().formacao, quantidade_atual: 10, vagas_disponiveis: 0 } });

  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  beforeEach(() => { localStorage.clear(); vi.stubGlobal("fetch", vi.fn()); });

  it("mostra a preparação somente ao gestor de grupo completo", async () => {
    await abrirDetalhes();
    expect(screen.queryByRole("button", { name: "Preparar sorteio" })).not.toBeInTheDocument();
    cleanup(); localStorage.clear();
    await abrirDetalhes(grupo({ ...completo, papel: "PARTICIPANTE" }));
    expect(screen.queryByRole("button", { name: "Preparar sorteio" })).not.toBeInTheDocument();
    cleanup(); localStorage.clear();
    await abrirDetalhes(completo);
    expect(screen.getByRole("button", { name: "Preparar sorteio" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Convidar pessoas" })).not.toBeInTheDocument();
  });

  it("confirma a regra do gestor antes de chamar a API e permite cancelar", async () => {
    await abrirDetalhes(completo);
    const chamadas = vi.mocked(fetch).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Preparar sorteio" }));
    const dialogo = screen.getByRole("dialog", { name: "Preparar sorteio" });
    expect(dialogo).toHaveTextContent("O grupo está completo. Ao realizar o sorteio");
    expect(dialogo).toHaveAttribute("aria-modal", "true");
    expect(fetch).toHaveBeenCalledTimes(chamadas);
    fireEvent.click(within(dialogo).getByRole("button", { name: "Cancelar" }));
    expect(fetch).toHaveBeenCalledTimes(chamadas);
  });

  it("prepara e realiza o sorteio com uma confirmação e mostra o resultado", async () => {
    await abrirDetalhes(completo);
    const sorteado = grupo({ ...completo, status: "ATIVO", ordem_recebimento: [{ posicao: 1, nome: "Ana Souza", papel: "GESTOR", data_prevista: "2026-10-10" }] });
    vi.mocked(fetch).mockResolvedValueOnce(resposta(grupo({ ...completo, status: "SORTEIO" }))).mockResolvedValueOnce(resposta(sorteado)).mockResolvedValueOnce(resposta(sorteado)).mockResolvedValueOnce(resposta(progressoSorteado())).mockResolvedValueOnce(resposta([]));
    fireEvent.click(screen.getByRole("button", { name: "Preparar sorteio" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Preparar sorteio" })).getByRole("button", { name: "Realizar sorteio" }));
    expect(await screen.findByRole("heading", { name: "Próximos recebimentos" })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:8000/groups/1/prepare-draw", expect.objectContaining({ method: "POST", headers: expect.objectContaining({ Authorization: "Bearer token-valido" }) }));
    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:8000/groups/1/draw", expect.objectContaining({ method: "POST" }));
    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:8000/groups/1", expect.anything());
    expect(screen.queryByRole("button", { name: "Preparar sorteio" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Realizar sorteio" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("atualiza o grupo e explica quando a preparação é recusada", async () => {
    await abrirDetalhes(completo);
    const incompleto = grupo();
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ detail: "Formação incompleta." }, 409)).mockResolvedValueOnce(resposta(incompleto));
    fireEvent.click(screen.getByRole("button", { name: "Preparar sorteio" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Preparar sorteio" })).getByRole("button", { name: "Realizar sorteio" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("O sorteio não pôde ser realizado.");
    expect(screen.getByText("Faltam 8 participantes.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Preparar sorteio" })).not.toBeInTheDocument();
  });

  it("impede cliques repetidos durante o sorteio", async () => {
    await abrirDetalhes(completo);
    vi.mocked(fetch).mockImplementationOnce(() => new Promise(() => {}));
    fireEvent.click(screen.getByRole("button", { name: "Preparar sorteio" }));
    const dialogo = screen.getByRole("dialog", { name: "Preparar sorteio" });
    const realizar = within(dialogo).getByRole("button", { name: "Realizar sorteio" });
    fireEvent.click(realizar);
    fireEvent.click(realizar);
    expect(within(dialogo).getByRole("button", { name: "Sorteando..." })).toBeDisabled();
    expect(within(dialogo).getByRole("button", { name: "Cancelar" })).toBeDisabled();
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/prepare-draw"))).toHaveLength(1);
  });

  it("permite retomar o sorteio se a preparação ocorreu e a realização falhou", async () => {
    await abrirDetalhes(completo);
    const preparado = grupo({ ...completo, status: "SORTEIO" });
    vi.mocked(fetch).mockResolvedValueOnce(resposta(preparado)).mockResolvedValueOnce(resposta({ detail: "Falha no sorteio." }, 500)).mockResolvedValueOnce(resposta(preparado));
    fireEvent.click(screen.getByRole("button", { name: "Preparar sorteio" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Preparar sorteio" })).getByRole("button", { name: "Realizar sorteio" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("O grupo foi preparado, mas o sorteio não pôde ser realizado.");
    expect(screen.getByRole("button", { name: "Realizar sorteio" })).toBeEnabled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/prepare-draw"))).toHaveLength(1);
  });
});

describe("US-009", () => {
  const preparado = grupo({ status: "SORTEIO", vagas_disponiveis: 0 });
  const sorteado = grupo({
    status: "ATIVO",
    vagas_disponiveis: 0,
    ordem_recebimento: [
      { posicao: 1, nome: "Ana Souza", papel: "GESTOR", data_prevista: "2026-10-10" },
      { posicao: 2, nome: "Bruno Lima", papel: "PARTICIPANTE", data_prevista: "2026-11-09" },
    ],
  });

  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  beforeEach(() => { localStorage.clear(); vi.stubGlobal("fetch", vi.fn()); });

  it("realiza diretamente um sorteio já preparado e recarrega o resultado", async () => {
    await abrirDetalhes(preparado);
    vi.mocked(fetch).mockResolvedValueOnce(resposta(sorteado)).mockResolvedValueOnce(resposta(sorteado)).mockResolvedValueOnce(resposta(progressoSorteado())).mockResolvedValueOnce(resposta([]));
    fireEvent.click(screen.getByRole("button", { name: "Realizar sorteio" }));
    expect(await screen.findByRole("heading", { name: "Próximos recebimentos" })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:8000/groups/1/draw", expect.objectContaining({ method: "POST", headers: expect.objectContaining({ Authorization: "Bearer token-valido" }) }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:8000/groups/1/cycles", expect.anything()));
    const ordem = screen.getByRole("region", { name: "Próximos recebimentos" });
    expect(within(ordem).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "1º cicloEm andamentoAna Souza · GestorData prevista: 10/10/2026",
      "2º cicloPróximoBruno Lima · ParticipanteData prevista: 09/11/2026",
    ]);
    expect(screen.getAllByText("Em andamento").find((item) => item.classList.contains("drawn"))).toBeDefined();
    expect(screen.queryByRole("button", { name: "Realizar sorteio" })).not.toBeInTheDocument();
  });

  it("mostra a mesma ordem após recarregar e oculta a ação do participante", async () => {
    localStorage.setItem("toojunto_access_token", "token-valido");
    localStorage.setItem("toojunto_selected_group_id", "1");
    vi.mocked(fetch).mockResolvedValueOnce(resposta(usuario)).mockResolvedValueOnce(resposta(grupo({ ...sorteado, papel: "PARTICIPANTE" }))).mockResolvedValueOnce(resposta(progressoSorteado())).mockResolvedValueOnce(resposta([]));
    render(<App />);
    const ordem = await screen.findByRole("region", { name: "Próximos recebimentos" });
    expect(within(ordem).getAllByRole("listitem")).toHaveLength(2);
    expect(within(ordem).getByText("Data prevista: 09/11/2026")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Realizar sorteio" })).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalledWith("http://127.0.0.1:8000/groups/1/draw", expect.anything());
  });

  it("atualiza o resultado após conflito sem mostrar novo botão", async () => {
    await abrirDetalhes(preparado);
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ detail: "O sorteio já ocorreu." }, 409)).mockResolvedValueOnce(resposta(sorteado)).mockResolvedValueOnce(resposta(progressoSorteado())).mockResolvedValueOnce(resposta([]));
    fireEvent.click(screen.getByRole("button", { name: "Realizar sorteio" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("O sorteio não pôde ser realizado.");
    expect(await screen.findByRole("heading", { name: "Próximos recebimentos" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Realizar sorteio" })).not.toBeInTheDocument();
  });

  it("mostra Em andamento na lista para ambos os papéis", async () => {
    await autenticar([sorteado, grupo({ ...sorteado, id: 2, papel: "PARTICIPANTE" })]);
    const badges = within(screen.getByRole("region", { name: "Meus Grupos" })).getAllByText("Em andamento");
    expect(badges).toHaveLength(2);
    badges.forEach((badge) => expect(badge).toHaveClass("drawn"));
    expect(badges.every((badge) => !badge.classList.contains("complete"))).toBe(true);
    expect(screen.queryByText("ATIVO")).not.toBeInTheDocument();
  });
});

describe("US-010", () => {
  const progresso = {
    ciclo_atual: 2,
    total_ciclos: 3,
    contemplado_ciclo_atual: "Bruno Lima",
    data_prevista_ciclo_atual: "2026-11-09",
    ciclos: [
      { numero_ciclo: 1, nome: "Ana Souza", papel: "GESTOR", data_prevista: "2026-10-10", situacao: "CONCLUIDO" },
      { numero_ciclo: 2, nome: "Bruno Lima", papel: "PARTICIPANTE", data_prevista: "2026-11-09", situacao: "ATUAL" },
      { numero_ciclo: 3, nome: "Carla Dias", papel: "PARTICIPANTE", data_prevista: "2026-12-09", situacao: "PROXIMO" },
    ],
  };

  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  beforeEach(() => { localStorage.clear(); vi.stubGlobal("fetch", vi.fn()); });

  it("exibe o progresso recebido da API para participante, com texto e destaque por situação", async () => {
    await autenticar([grupo({ status: "ATIVO", papel: "PARTICIPANTE" })]);
    vi.mocked(fetch).mockResolvedValueOnce(resposta(grupo({ status: "ATIVO", papel: "PARTICIPANTE" }))).mockResolvedValueOnce(resposta(progresso)).mockResolvedValueOnce(resposta([]));
    fireEvent.click(screen.getByRole("button", { name: "Ver grupo" }));
    const area = await screen.findByRole("region", { name: "Ciclo atual" });
    expect(within(area).getByText("Ciclo 2 de 3")).toBeInTheDocument();
    expect(within(area).getByText("Contemplado:").parentElement).toHaveTextContent("Bruno Lima");
    expect(within(area).getByText("Data prevista:").parentElement).toHaveTextContent("09/11/2026");
    const agenda = screen.getByRole("region", { name: "Próximos recebimentos" });
    const itens = within(agenda).getAllByRole("listitem");
    expect(itens.map((item) => item.textContent)).toEqual([
      "1º cicloConcluídoAna Souza · GestorData prevista: 10/10/2026",
      "2º cicloEm andamentoBruno Lima · ParticipanteData prevista: 09/11/2026",
      "3º cicloPróximoCarla Dias · ParticipanteData prevista: 09/12/2026",
    ]);
    expect(itens[1]).toHaveClass("cycle-atual");
    expect(screen.queryByRole("heading", { name: "Progresso do grupo" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Calendário dos ciclos" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Ordem de recebimento" })).not.toBeInTheDocument();
    const resumo = screen.getByRole("button", { name: "Resumo do grupo" });
    const participantes = screen.getByRole("button", { name: "Participantes (2)" });
    expect(resumo).toHaveAttribute("aria-expanded", "false");
    expect(participantes).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(resumo);
    expect(resumo).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById("resumo-grupo")).not.toHaveAttribute("hidden");
    expect(screen.queryByText("Valor da cota no último ciclo")).not.toBeInTheDocument();
    expect(screen.queryByText("Valor do prêmio no último ciclo")).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:8000/groups/1/cycles", expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer token-valido" }) }));
    expect(screen.queryByRole("button", { name: /avançar ciclo|pagamento/i })).not.toBeInTheDocument();
  });

  it("integra os dois valores do último ciclo ao quadro inferior do Modelo B", async () => {
    const modeloB = grupo({
      status: "ATIVO", papel: "PARTICIPANTE", valor_cota: "200.00",
      valor_premio: "1200.00", quantidade_participantes: 6,
      quantidade_ciclos: 6, data_inicio: "2026-11-25",
      compensacao_modelo: "MODELO_B", valor_cota_ultimo_ciclo: "202.94",
      total_previsto_ultimo_contemplado: "1214.70",
    });
    await autenticar([modeloB]);
    vi.mocked(fetch).mockResolvedValueOnce(resposta(modeloB)).mockResolvedValueOnce(resposta(progresso)).mockResolvedValueOnce(resposta([]));
    fireEvent.click(screen.getByRole("button", { name: "Ver grupo" }));
    await screen.findByRole("region", { name: "Ciclo atual" });

    expect(screen.queryByRole("heading", { name: "Cotas e prêmios do grupo" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Total efetivamente transferido/)).not.toBeInTheDocument();
    expect(screen.queryByText(/não transfere dinheiro para si mesmo/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Resumo do grupo" }));
    const resumo = document.getElementById("resumo-grupo")!;
    expect(resumo).toHaveTextContent("Valor por cicloR$ 200,00");
    expect(resumo).toHaveTextContent("Valor da cota no último cicloR$ 202,94");
    expect(resumo).toHaveTextContent("Valor do prêmioR$ 1.200,00");
    expect(resumo).toHaveTextContent("Valor do prêmio no último cicloR$ 1.214,70");
    expect(resumo).toHaveTextContent("Participantes6");
    expect(resumo).toHaveTextContent("Ciclos6");
    expect(resumo).toHaveTextContent("Data de início25/11/2026");
  });

  it("não consulta nem mostra progresso antes do sorteio", async () => {
    await abrirDetalhes(grupo({ status: "SORTEIO" }));
    expect(screen.queryByRole("region", { name: "Ciclo atual" })).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalledWith("http://127.0.0.1:8000/groups/1/cycles", expect.anything());
  });

  it("encerra a sessão quando o carregamento financeiro retorna 401", async () => {
    const ativo = grupo({ status: "ATIVO", papel: "PARTICIPANTE" });
    await autenticar([ativo]);
    vi.mocked(fetch)
      .mockResolvedValueOnce(resposta(ativo))
      .mockResolvedValueOnce(resposta({ detail: "Credenciais inválidas." }, 401));

    fireEvent.click(screen.getByRole("button", { name: "Ver grupo" }));

    expect(await screen.findByRole("heading", { name: "Bem-vindo ao toojunto" })).toBeInTheDocument();
    expect(localStorage.getItem("toojunto_access_token")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Navegação autenticada" })).not.toBeInTheDocument();
  });
});

describe("US-011", () => {
  const grupoAtivo = grupo({ status: "ATIVO", papel: "PARTICIPANTE", gestor_id: 9 });
  const progresso = {
    ciclo_atual: 1, total_ciclos: 3, contemplado_ciclo_atual: "Maria",
    data_prevista_ciclo_atual: "2026-10-10", ciclos: [],
  };
  const propria = {
    grupo_id: 1, numero_ciclo: 1, pagador_id: 42, pagador_usuario_id: 1,
    pagador_nome: "Ana Souza", recebedor_id: 8, recebedor_nome: "Maria", chave_pix_recebedor: null, valor: "200.00",
    data_prevista: "2026-10-10", prazo_pagamento: "2026-10-10",
    dias_ate_data_prevista: 5, dias_ate_prazo: 5, alerta_prazo: true,
    situacao: "PENDENTE", status_registro: null, declarado_em: null,
  };
  const outra = { ...propria, pagador_id: 43, pagador_usuario_id: 2, pagador_nome: "Bruno Lima", dias_ate_data_prevista: 2, dias_ate_prazo: 2 };

  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  beforeEach(() => { localStorage.clear(); vi.stubGlobal("fetch", vi.fn()); });

  async function abrirComObrigacoes(dados: unknown[]) {
    await autenticar([grupoAtivo]);
    vi.mocked(fetch).mockResolvedValueOnce(resposta(grupoAtivo)).mockResolvedValueOnce(resposta(progresso)).mockResolvedValueOnce(resposta(dados));
    fireEvent.click(screen.getByRole("button", { name: "Ver grupo" }));
    return screen.findByRole("region", { name: "Pagamentos do ciclo atual" });
  }

  it("mostra obrigações coletivas e permite informar apenas a própria após confirmação", async () => {
    const area = await abrirComObrigacoes([propria, outra]);
    expect(screen.getByRole("region", { name: "Ciclo atual" })).toHaveTextContent("0 de 2 pagamentos confirmados");
    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:8000/groups/1/cycles/1/payments", expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer token-valido" }) }));
    const itens = within(area).getAllByRole("listitem");
    expect(itens).toHaveLength(2);
    expect(itens[0]).toHaveTextContent("Ana Souza (você)");
    expect(itens[0]).toHaveTextContent("R$ 200,00 para Maria");
    expect(itens[0]).toHaveTextContent("Data de pagamento: 10/10/2026");
    expect(itens[0]).toHaveTextContent("Faltam 5 dias para pagamento");
    expect(itens[0]).toHaveClass("payment-alert");
    expect(itens[1]).toHaveTextContent("Bruno Lima");
    expect(itens[1]).toHaveTextContent("Faltam 2 dias para pagamento");
    expect(within(itens[1]).queryByRole("button", { name: "Informar pagamento" })).not.toBeInTheDocument();
    fireEvent.click(within(itens[0]).getByRole("button", { name: "Informar pagamento" }));
    const dialogo = screen.getByRole("dialog", { name: "Confirmar pagamento" });
    expect(dialogo).toHaveTextContent("Você está informando que pagou R$ 200,00 para Maria.");
    expect(dialogo).toHaveTextContent("O pagamento ficará aguardando a confirmação de Maria.");
    expect(dialogo).toHaveAttribute("aria-modal", "true");
    expect(within(dialogo).getByRole("button", { name: "Cancelar" })).toHaveFocus();
    expect(fetch).not.toHaveBeenCalledWith("http://127.0.0.1:8000/groups/1/cycles/1/payments", expect.objectContaining({ method: "POST" }));
    fireEvent.click(within(dialogo).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog", { name: "Confirmar pagamento" })).not.toBeInTheDocument();
    expect(within(itens[0]).getByRole("button", { name: "Informar pagamento" })).toHaveFocus();
    fireEvent.click(within(itens[0]).getByRole("button", { name: "Informar pagamento" }));
    const declarada = { ...propria, situacao: "AGUARDANDO_CONFIRMACAO", status_registro: "AGUARDANDO_CONFIRMACAO", declarado_em: "2026-09-22T10:00:00" };
    vi.mocked(fetch).mockResolvedValueOnce(resposta(declarada)).mockResolvedValueOnce(resposta([declarada, outra]));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Confirmar pagamento" })).getByRole("button", { name: "Sim, já paguei" }));
    await waitFor(() => expect(within(itens[0]).getByText("Pagamento aguardando confirmação")).toBeInTheDocument());
    expect(within(itens[0]).queryByRole("button", { name: "Informar pagamento" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Confirmar pagamento" })).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:8000/groups/1/cycles/1/payments", expect.objectContaining({ method: "POST", headers: expect.objectContaining({ Authorization: "Bearer token-valido" }) }));
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => url === "http://127.0.0.1:8000/groups/1/cycles/1/payments")).toHaveLength(3);
    expect(screen.getByRole("region", { name: "Ciclo atual" })).toBeInTheDocument();
  });

  it("respeita os valores individuais retornados pelo Backend no último ciclo", async () => {
    const area = await abrirComObrigacoes([
      { ...propria, numero_ciclo: 3, valor: "204.93" },
      { ...outra, numero_ciclo: 3, valor: "204.94" },
    ]);
    const itens = within(area).getAllByRole("listitem");

    expect(itens[0]).toHaveTextContent("R$ 204,93 para Maria");
    expect(itens[1]).toHaveTextContent("R$ 204,94 para Maria");
  });

  it("mostra atraso e não cria obrigação para o contemplado", async () => {
    const atrasada = { ...outra, situacao: "ATRASADO", alerta_prazo: false, dias_ate_data_prevista: -2, dias_ate_prazo: -2 };
    await autenticar([grupo({ status: "ATIVO" })]);
    vi.mocked(fetch).mockResolvedValueOnce(resposta(grupo({ status: "ATIVO" }))).mockResolvedValueOnce(resposta({ ...progresso, contemplado_ciclo_atual: "Ana Souza" })).mockResolvedValueOnce(resposta([atrasada]));
    fireEvent.click(screen.getByRole("button", { name: "Ver grupo" }));
    const area = await screen.findByRole("region", { name: "Pagamentos do ciclo atual" });
    expect(within(area).getByText("Pagamento atrasado")).toBeInTheDocument();
    expect(within(area).getByText("Pagamento atrasado")).toBeInTheDocument();
    expect(within(area).getByText("2 dias de atraso.")).toBeInTheDocument();
    expect(within(area).getByRole("listitem")).toHaveClass("payment-overdue");
    expect(within(area).queryByRole("button", { name: "Informar pagamento" })).not.toBeInTheDocument();
    expect(within(area).queryByText("Ana Souza (você)")).not.toBeInTheDocument();
  });

  it("mostra pendência neutra e mensagem para a data prevista de hoje", async () => {
    const pendente = { ...propria, alerta_prazo: false, dias_ate_data_prevista: 12 };
    const hoje = { ...outra, situacao: "PENDENTE", alerta_prazo: true, dias_ate_data_prevista: 0, dias_ate_prazo: 0 };
    const area = await abrirComObrigacoes([pendente, hoje]);
    expect(within(area).getByText("Pagamento previsto")).toBeInTheDocument();
    expect(within(area).getByText("Pagamento deve ser efetuado hoje")).toBeInTheDocument();
    expect(within(area).getAllByRole("listitem")[0]).not.toHaveClass("payment-alert");
  });

  it("informa erro ao carregar obrigações e não mostra ação", async () => {
    await autenticar([grupoAtivo]);
    vi.mocked(fetch).mockResolvedValueOnce(resposta(grupoAtivo)).mockResolvedValueOnce(resposta(progresso)).mockResolvedValueOnce(resposta({ detail: "Falha" }, 500));
    fireEvent.click(screen.getByRole("button", { name: "Ver grupo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar os pagamentos do ciclo.");
    expect(screen.queryByRole("button", { name: "Informar pagamento" })).not.toBeInTheDocument();
  });

  it("mantém a obrigação disponível quando o POST falha", async () => {
    const area = await abrirComObrigacoes([propria]);
    fireEvent.click(within(area).getByRole("button", { name: "Informar pagamento" }));
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ detail: "Falha" }, 500));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Confirmar pagamento" })).getByRole("button", { name: "Sim, já paguei" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível informar o pagamento.");
    expect(within(area).getByRole("button", { name: "Informar pagamento" })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Confirmar pagamento" })).toBeInTheDocument();
    const declarada = { ...propria, situacao: "AGUARDANDO_CONFIRMACAO", status_registro: "AGUARDANDO_CONFIRMACAO" };
    vi.mocked(fetch).mockResolvedValueOnce(resposta(declarada)).mockResolvedValueOnce(resposta([declarada]));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Confirmar pagamento" })).getByRole("button", { name: "Sim, já paguei" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Confirmar pagamento" })).not.toBeInTheDocument());
    expect(within(area).getByText("Pagamento aguardando confirmação")).toBeInTheDocument();
  });

  it("bloqueia envios repetidos durante o POST e fecha após sucesso", async () => {
    const area = await abrirComObrigacoes([propria]);
    fireEvent.click(within(area).getByRole("button", { name: "Informar pagamento" }));
    let resolver!: (valor: Response) => void;
    const declarada = { ...propria, situacao: "AGUARDANDO_CONFIRMACAO", status_registro: "AGUARDANDO_CONFIRMACAO" };
    vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>((resolve) => { resolver = resolve; })).mockResolvedValueOnce(resposta([declarada]));
    const dialogo = screen.getByRole("dialog", { name: "Confirmar pagamento" });
    const confirmar = within(dialogo).getByRole("button", { name: "Sim, já paguei" });
    fireEvent.click(confirmar);
    expect(within(dialogo).getByRole("button", { name: "Enviando..." })).toBeDisabled();
    fireEvent.click(confirmar);
    expect(vi.mocked(fetch).mock.calls.filter(([url, opcoes]) => url === "http://127.0.0.1:8000/groups/1/cycles/1/payments" && (opcoes as RequestInit).method === "POST")).toHaveLength(1);
    await act(async () => { resolver(resposta(declarada)); });
    expect(screen.queryByRole("dialog", { name: "Confirmar pagamento" })).not.toBeInTheDocument();
    expect(within(area).getByText("Pagamento aguardando confirmação")).toBeInTheDocument();
  });

  it("mantém o foco na modal e fecha com Escape", async () => {
    const area = await abrirComObrigacoes([propria]);
    fireEvent.click(within(area).getByRole("button", { name: "Informar pagamento" }));
    const dialogo = screen.getByRole("dialog", { name: "Confirmar pagamento" });
    fireEvent.keyDown(document, { key: "Tab" });
    expect(within(dialogo).getByRole("button", { name: "Sim, já paguei" })).toHaveFocus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(within(dialogo).getByRole("button", { name: "Cancelar" })).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Confirmar pagamento" })).not.toBeInTheDocument();
    expect(within(area).getByRole("button", { name: "Informar pagamento" })).toHaveFocus();
  });

  it("mostra a chave somente no card próprio autorizado e suporta chave longa", async () => {
    const chaveLonga = "123e4567-e89b-12d3-a456-426614174000-chave-longa-sem-espacos";
    const area = await abrirComObrigacoes([
      { ...propria, chave_pix_recebedor: chaveLonga },
      { ...outra, chave_pix_recebedor: "nao-deve-aparecer@example.com" },
    ]);
    const itens = within(area).getAllByRole("listitem");

    expect(within(itens[0]).getByText("Chave Pix de Maria")).toBeInTheDocument();
    expect(within(itens[0]).getByText(chaveLonga)).toBeInTheDocument();
    expect(within(itens[0]).getByText(chaveLonga).parentElement).toHaveClass("payment-pix");
    expect(within(itens[1]).queryByText(/Chave Pix/)).not.toBeInTheDocument();
    expect(screen.queryByText("nao-deve-aparecer@example.com")).not.toBeInTheDocument();
    expect(within(itens[0]).getByRole("button", { name: "Copiar chave Pix" })).toBeInTheDocument();
    expect(within(itens[1]).queryByRole("button", { name: "Copiar chave Pix" })).not.toBeInTheDocument();
  });

  it("informa ausência somente no card próprio e não bloqueia Informar pagamento", async () => {
    const area = await abrirComObrigacoes([propria, outra]);
    const itens = within(area).getAllByRole("listitem");

    expect(within(itens[0]).getByText("Chave Pix não informada.")).toBeInTheDocument();
    expect(within(itens[1]).queryByText("Chave Pix não informada.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copiar chave Pix" })).not.toBeInTheDocument();
    fireEvent.click(within(itens[0]).getByRole("button", { name: "Informar pagamento" }));
    expect(screen.getByRole("dialog", { name: "Confirmar pagamento" })).toBeInTheDocument();
  });

  it("mostra Pix em rejeitado e oculta em aguardando confirmação e confirmado", async () => {
    const chave = "maria@example.com";
    const area = await abrirComObrigacoes([
      { ...propria, situacao: "REJEITADO", status_registro: "REJEITADO", chave_pix_recebedor: chave },
      { ...outra, pagador_usuario_id: 1, situacao: "AGUARDANDO_CONFIRMACAO", status_registro: "AGUARDANDO_CONFIRMACAO", chave_pix_recebedor: chave },
      { ...outra, pagador_id: 44, pagador_usuario_id: 1, situacao: "CONFIRMADO", status_registro: "CONFIRMADO", chave_pix_recebedor: chave },
    ]);
    const itens = within(area).getAllByRole("listitem");

    expect(within(itens[0]).getByText(chave)).toBeInTheDocument();
    expect(within(itens[0]).getByRole("button", { name: "Informar pagamento" })).toBeInTheDocument();
    expect(within(itens[1]).queryByText(chave)).not.toBeInTheDocument();
    expect(within(itens[2]).queryByText(chave)).not.toBeInTheDocument();
    expect(within(itens[1]).queryByRole("button", { name: "Copiar chave Pix" })).not.toBeInTheDocument();
    expect(within(itens[2]).queryByRole("button", { name: "Copiar chave Pix" })).not.toBeInTheDocument();
  });

  it("copia exatamente a chave Pix e apresenta sucesso", async () => {
    const escreverClipboard = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: escreverClipboard } });
    const chave = "maria@example.com";
    const area = await abrirComObrigacoes([{ ...propria, chave_pix_recebedor: chave }]);

    fireEvent.click(within(area).getByRole("button", { name: "Copiar chave Pix" }));

    await waitFor(() => expect(escreverClipboard).toHaveBeenCalledWith(chave));
    expect(within(area).getByRole("status")).toHaveTextContent("Chave Pix copiada.");
  });

  it("mantém a chave visível e apresenta erro quando o clipboard falha", async () => {
    const escreverClipboard = vi.fn().mockRejectedValue(new Error("indisponível"));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: escreverClipboard } });
    const chave = "maria@example.com";
    const area = await abrirComObrigacoes([{ ...propria, chave_pix_recebedor: chave }]);

    fireEvent.click(within(area).getByRole("button", { name: "Copiar chave Pix" }));

    expect(await within(area).findByRole("alert")).toHaveTextContent("Não foi possível copiar. Copie a chave manualmente.");
    expect(within(area).getByText(chave)).toBeInTheDocument();
    expect(within(area).queryByText("Chave Pix copiada.")).not.toBeInTheDocument();
  });

  it("não mostra Pix nem ação quando o ciclo exibido é histórico", async () => {
    await autenticar([grupoAtivo]);
    const progressoHistorico = { ...progresso, grupo_concluido: true };
    vi.mocked(fetch).mockResolvedValueOnce(resposta(grupoAtivo)).mockResolvedValueOnce(resposta(progressoHistorico)).mockResolvedValueOnce(resposta([{ ...propria, chave_pix_recebedor: "maria@example.com" }]));
    fireEvent.click(screen.getByRole("button", { name: "Ver grupo" }));
    const area = await screen.findByRole("region", { name: "Pagamentos do último ciclo" });

    expect(within(area).queryByText(/Chave Pix/)).not.toBeInTheDocument();
    expect(within(area).queryByRole("button", { name: "Informar pagamento" })).not.toBeInTheDocument();
  });
});

describe("US-012", () => {
  const ativo = grupo({ status: "ATIVO", quantidade_ciclos: 2 });
  const progresso = {
    ciclo_atual: 1, total_ciclos: 2, contemplado_ciclo_atual: "Ana Souza",
    data_prevista_ciclo_atual: "2026-10-10", grupo_concluido: false,
    ciclos: [
      { numero_ciclo: 1, nome: "Ana Souza", papel: "GESTOR", data_prevista: "2026-10-10", situacao: "ATUAL" },
      { numero_ciclo: 2, nome: "Bruno Lima", papel: "PARTICIPANTE", data_prevista: "2026-11-09", situacao: "PROXIMO" },
    ],
  };
  const pagamento = {
    grupo_id: 1, numero_ciclo: 1, pagador_id: 42, pagador_usuario_id: 2,
    pagamento_id: 77, pode_avaliar: true, pagador_nome: "Bruno Lima",
    recebedor_id: 8, recebedor_nome: "Ana Souza", valor: "200.00",
    data_prevista: "2026-10-10", prazo_pagamento: "2026-10-10",
    dias_ate_data_prevista: 5, dias_ate_prazo: 5, alerta_prazo: true,
    situacao: "AGUARDANDO_CONFIRMACAO", status_registro: "AGUARDANDO_CONFIRMACAO", declarado_em: "2026-09-22T10:00:00",
  };
  const caminho = "http://127.0.0.1:8000/groups/1/cycles/1/payments/77";

  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  beforeEach(() => { localStorage.clear(); vi.stubGlobal("fetch", vi.fn()); });

  async function abrirComPagamentos(obrigacoes: unknown[]) {
    await autenticar([ativo]);
    vi.mocked(fetch).mockResolvedValueOnce(resposta(ativo)).mockResolvedValueOnce(resposta(progresso)).mockResolvedValueOnce(resposta(obrigacoes));
    fireEvent.click(screen.getByRole("button", { name: "Ver grupo" }));
    return screen.findByRole("region", { name: "Pagamentos do ciclo atual" });
  }

  it("mostra ações só para pagamento avaliável; confirmação exige aceite e atualiza o estado", async () => {
    const semPermissao = { ...pagamento, pagador_id: 43, pagamento_id: 78, pagador_nome: "Carla", pode_avaliar: false };
    const area = await abrirComPagamentos([pagamento, semPermissao]);
    const itens = within(area).getAllByRole("listitem");
    expect(within(itens[0]).getByRole("button", { name: "Confirmar" })).toBeInTheDocument();
    expect(within(itens[0]).getByRole("button", { name: "Rejeitar" })).toBeInTheDocument();
    expect(within(itens[1]).queryByRole("button", { name: "Confirmar" })).not.toBeInTheDocument();
    fireEvent.click(within(itens[0]).getByRole("button", { name: "Confirmar" }));
    const dialogo = screen.getByRole("dialog", { name: "Confirmar recebimento?" });
    expect(dialogo).toHaveTextContent("Você confirma que recebeu o pagamento de Bruno Lima no valor de R$ 200,00?");
    expect(within(dialogo).getByRole("button", { name: "Cancelar" })).toHaveFocus();
    fireEvent.click(within(dialogo).getByRole("button", { name: "Cancelar" }));
    expect(fetch).not.toHaveBeenCalledWith(`${caminho}/confirm`, expect.anything());
    fireEvent.click(within(itens[0]).getByRole("button", { name: "Confirmar" }));
    const confirmado = { ...pagamento, situacao: "CONFIRMADO", status_registro: "CONFIRMADO", pode_avaliar: false };
    vi.mocked(fetch).mockResolvedValueOnce(resposta(confirmado)).mockResolvedValueOnce(resposta(progresso)).mockResolvedValueOnce(resposta([confirmado, semPermissao]));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Confirmar recebimento?" })).getByRole("button", { name: "Sim, recebi" }));
    await waitFor(() => expect(within(itens[0]).getByText("Pagamento confirmado")).toBeInTheDocument());
    expect(screen.queryByRole("dialog", { name: "Confirmar recebimento?" })).not.toBeInTheDocument();
    expect(within(itens[0]).queryByRole("button", { name: "Confirmar" })).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(`${caminho}/confirm`, expect.objectContaining({ method: "POST" }));
  });

  it("rejeita após confirmação na modal e mostra estado rejeitado", async () => {
    const area = await abrirComPagamentos([pagamento]);
    fireEvent.click(within(area).getByRole("button", { name: "Rejeitar" }));
    const dialogo = screen.getByRole("dialog", { name: "Rejeitar pagamento?" });
    expect(dialogo).toHaveTextContent("Você está informando que ainda não recebeu o pagamento de Bruno Lima.");
    expect(dialogo).toHaveTextContent("O participante poderá informar o pagamento novamente.");
    fireEvent.click(within(dialogo).getByRole("button", { name: "Cancelar" }));
    expect(fetch).not.toHaveBeenCalledWith(`${caminho}/reject`, expect.anything());
    fireEvent.click(within(area).getByRole("button", { name: "Rejeitar" }));
    const rejeitado = { ...pagamento, situacao: "REJEITADO", status_registro: "REJEITADO", pode_avaliar: false };
    vi.mocked(fetch).mockResolvedValueOnce(resposta(rejeitado)).mockResolvedValueOnce(resposta(progresso)).mockResolvedValueOnce(resposta([rejeitado]));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Rejeitar pagamento?" })).getByRole("button", { name: "Rejeitar pagamento" }));
    await waitFor(() => expect(within(area).getByText("Pagamento rejeitado")).toBeInTheDocument());
    expect(within(area).getByRole("listitem")).toHaveClass("payment-rejected");
    expect(fetch).toHaveBeenCalledWith(`${caminho}/reject`, expect.objectContaining({ method: "POST" }));
  });

  it("usa o progresso atualizado para mostrar o próximo ciclo e suas obrigações", async () => {
    const area = await abrirComPagamentos([pagamento]);
    fireEvent.click(within(area).getByRole("button", { name: "Confirmar" }));
    const confirmado = { ...pagamento, situacao: "CONFIRMADO", status_registro: "CONFIRMADO", pode_avaliar: false };
    const avancado = { ...progresso, ciclo_atual: 2, contemplado_ciclo_atual: "Bruno Lima", data_prevista_ciclo_atual: "2026-11-09", ciclos: [
      { ...progresso.ciclos[0], situacao: "CONCLUIDO" }, { ...progresso.ciclos[1], situacao: "ATUAL" },
    ] };
    const novaObrigacao = { ...pagamento, numero_ciclo: 2, pagador_id: 44, pagador_usuario_id: 1, pagamento_id: null, pode_avaliar: false, pagador_nome: "Ana Souza", recebedor_nome: "Bruno Lima", situacao: "PENDENTE", status_registro: null };
    vi.mocked(fetch).mockResolvedValueOnce(resposta(confirmado)).mockResolvedValueOnce(resposta(avancado)).mockResolvedValueOnce(resposta([novaObrigacao]));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Confirmar recebimento?" })).getByRole("button", { name: "Sim, recebi" }));
    expect(await screen.findByText("Ciclo 2 de 2")).toBeInTheDocument();
    const calendario = screen.getByRole("region", { name: "Próximos recebimentos" });
    expect(within(calendario).getAllByRole("listitem")[0]).toHaveClass("cycle-concluido");
    expect(within(calendario).getAllByRole("listitem")[1]).toHaveClass("cycle-atual");
    expect(await screen.findByText("Ana Souza (você)")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:8000/groups/1/cycles/2/payments", expect.anything());
  });

  it("mostra Grupo concluído e oculta ações após o último ciclo", async () => {
    const area = await abrirComPagamentos([pagamento]);
    fireEvent.click(within(area).getByRole("button", { name: "Confirmar" }));
    const confirmado = { ...pagamento, situacao: "CONFIRMADO", status_registro: "CONFIRMADO", pode_avaliar: false };
    const encerrado = { ...progresso, grupo_concluido: true, ciclo_atual: 2, ciclos: progresso.ciclos.map((ciclo) => ({ ...ciclo, situacao: "CONCLUIDO" })) };
    vi.mocked(fetch).mockResolvedValueOnce(resposta(confirmado)).mockResolvedValueOnce(resposta(encerrado)).mockResolvedValueOnce(resposta([confirmado]));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Confirmar recebimento?" })).getByRole("button", { name: "Sim, recebi" }));
    expect(await screen.findByText(/Todos os ciclos e pagamentos deste Grupo foram concluídos/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Último ciclo" })).toHaveTextContent("Ciclo 2 de 2");
    expect(within(screen.getByRole("region", { name: "Próximos recebimentos" })).getAllByRole("listitem").every((item) => item.classList.contains("cycle-concluido"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Confirmar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Informar pagamento" })).not.toBeInTheDocument();
  });

  it("bloqueia confirmações repetidas durante a requisição", async () => {
    const area = await abrirComPagamentos([pagamento]);
    fireEvent.click(within(area).getByRole("button", { name: "Confirmar" }));
    let resolver!: (valor: Response) => void;
    const confirmado = { ...pagamento, situacao: "CONFIRMADO", status_registro: "CONFIRMADO", pode_avaliar: false };
    vi.mocked(fetch).mockImplementationOnce(() => new Promise<Response>((resolve) => { resolver = resolve; })).mockResolvedValueOnce(resposta(progresso)).mockResolvedValueOnce(resposta([confirmado]));
    const dialogo = screen.getByRole("dialog", { name: "Confirmar recebimento?" });
    const botao = within(dialogo).getByRole("button", { name: "Sim, recebi" });
    fireEvent.click(botao);
    expect(within(dialogo).getByRole("button", { name: "Enviando..." })).toBeDisabled();
    fireEvent.click(botao);
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => url === `${caminho}/confirm`)).toHaveLength(1);
    await act(async () => { resolver(resposta(confirmado)); });
    expect(screen.queryByRole("dialog", { name: "Confirmar recebimento?" })).not.toBeInTheDocument();
  });

  it("mantém a modal e permite tentar novamente após erro de avaliação", async () => {
    const area = await abrirComPagamentos([pagamento]);
    fireEvent.click(within(area).getByRole("button", { name: "Rejeitar" }));
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ detail: "Falha" }, 500));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Rejeitar pagamento?" })).getByRole("button", { name: "Rejeitar pagamento" }));
    const dialogo = screen.getByRole("dialog", { name: "Rejeitar pagamento?" });
    expect(await within(dialogo).findByRole("alert")).toHaveTextContent("Não foi possível avaliar o pagamento.");
    expect(within(area).getByText("Pagamento aguardando confirmação")).toBeInTheDocument();
    const rejeitado = { ...pagamento, situacao: "REJEITADO", status_registro: "REJEITADO", pode_avaliar: false };
    vi.mocked(fetch).mockResolvedValueOnce(resposta(rejeitado)).mockResolvedValueOnce(resposta(progresso)).mockResolvedValueOnce(resposta([rejeitado]));
    fireEvent.click(within(dialogo).getByRole("button", { name: "Rejeitar pagamento" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Rejeitar pagamento?" })).not.toBeInTheDocument());
    expect(await within(area).findByText("Pagamento rejeitado")).toBeInTheDocument();
  });

  it("mostra o estado ENCERRADO na lista e ao reabrir o Grupo", async () => {
    const encerrado = grupo({ status: "ENCERRADO" });
    await autenticar([encerrado]);
    expect(screen.getByText("Grupo concluído")).toHaveClass("finished");
    const final = { ...progresso, grupo_concluido: true, ciclo_atual: 2, ciclos: progresso.ciclos.map((ciclo) => ({ ...ciclo, situacao: "CONCLUIDO" })) };
    const confirmado = { ...pagamento, situacao: "CONFIRMADO", status_registro: "CONFIRMADO", pode_avaliar: false };
    vi.mocked(fetch).mockResolvedValueOnce(resposta(encerrado)).mockResolvedValueOnce(resposta(final)).mockResolvedValueOnce(resposta([confirmado]));
    fireEvent.click(screen.getByRole("button", { name: "Ver grupo" }));
    expect(await screen.findByText(/Todos os ciclos e pagamentos deste Grupo foram concluídos/)).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Pagamentos do último ciclo" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirmar" })).not.toBeInTheDocument();
  });

  it("usa badges distintos para Em andamento e Grupo concluído em Meus Grupos", async () => {
    await autenticar([
      grupo({ id: 1, status: "ATIVO" }),
      grupo({ id: 2, status: "ENCERRADO" }),
      grupo({ id: 3, vagas_disponiveis: 0 }),
    ]);
    const lista = screen.getByRole("region", { name: "Meus Grupos" });
    expect(within(lista).getByText("Em andamento")).toHaveClass("drawn");
    expect(within(lista).getByText("Grupo concluído")).toHaveClass("finished");
    expect(within(lista).getByText("Grupo completo")).toHaveClass("complete");
  });

  it("permite ao pagador informar novamente um pagamento rejeitado", async () => {
    const participante = grupo({ status: "ATIVO", papel: "PARTICIPANTE", gestor_id: 9 });
    const rejeitado = { ...pagamento, pagador_usuario_id: 1, pagador_nome: "Ana Souza", recebedor_nome: "Maria", situacao: "REJEITADO", status_registro: "REJEITADO", pode_avaliar: false };
    await autenticar([participante]);
    vi.mocked(fetch).mockResolvedValueOnce(resposta(participante)).mockResolvedValueOnce(resposta({ ...progresso, contemplado_ciclo_atual: "Maria" })).mockResolvedValueOnce(resposta([rejeitado]));
    fireEvent.click(screen.getByRole("button", { name: "Ver grupo" }));
    const area = await screen.findByRole("region", { name: "Pagamentos do ciclo atual" });
    expect(within(area).getByText("Pagamento rejeitado")).toBeInTheDocument();
    fireEvent.click(within(area).getByRole("button", { name: "Informar pagamento" }));
    const novaDeclaracao = { ...rejeitado, situacao: "AGUARDANDO_CONFIRMACAO", status_registro: "AGUARDANDO_CONFIRMACAO" };
    vi.mocked(fetch).mockResolvedValueOnce(resposta(novaDeclaracao)).mockResolvedValueOnce(resposta([novaDeclaracao]));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Confirmar pagamento" })).getByRole("button", { name: "Sim, já paguei" }));
    expect(await within(area).findByText("Pagamento aguardando confirmação")).toBeInTheDocument();
    expect(within(area).queryByRole("button", { name: "Informar pagamento" })).not.toBeInTheDocument();
  });
});

describe("US-014A - cadastro", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  beforeEach(() => { localStorage.clear(); vi.stubGlobal("fetch", vi.fn()); });

  function abrirCadastro() {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Criar minha conta" }));
  }

  function preencherCadastro(senha = "senha-segura", confirmacao = senha) {
    fireEvent.change(screen.getByLabelText("Nome completo *"), { target: { value: "Nova Pessoa" } });
    fireEvent.change(screen.getByLabelText("E-mail *"), { target: { value: "nova@example.com" } });
    fireEvent.change(screen.getByLabelText("Telefone *"), { target: { value: "(71) 99999-9999" } });
    fireEvent.change(screen.getByLabelText("Senha *"), { target: { value: senha } });
    fireEvent.change(screen.getByLabelText("Confirmar senha *"), { target: { value: confirmacao } });
  }

  it("exige telefone e apresenta a regra atual de senha", () => {
    abrirCadastro();
    expect(screen.getByRole("img", { name: "toojunto" })).toHaveAttribute("src", "/brand/toojunto-logo.svg");

    expect(screen.getByLabelText("Telefone *")).toBeRequired();
    expect(screen.getByLabelText("Senha *")).toHaveAttribute("minlength", "8");
    expect(screen.getByLabelText("Senha *")).toHaveAttribute("maxlength", "128");
    expect(screen.getByText("A senha deve ter entre 8 e 128 caracteres.")).toBeInTheDocument();
  });

  it("não envia telefone somente com espaços", () => {
    abrirCadastro();
    preencherCadastro();
    fireEvent.change(screen.getByLabelText("Telefone *"), { target: { value: "   " } });

    fireEvent.submit(screen.getByRole("button", { name: "Criar conta" }).closest("form")!);

    expect(screen.getByRole("alert")).toHaveTextContent("Informe seu telefone.");
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["curta", "a".repeat(129)])("rejeita senha fora do intervalo permitido", (senha) => {
    abrirCadastro();
    preencherCadastro(senha, senha);

    fireEvent.submit(screen.getByRole("button", { name: "Criar conta" }).closest("form")!);

    expect(screen.getByRole("alert")).toHaveTextContent("A senha deve ter entre 8 e 128 caracteres.");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("informa quando a confirmação de senha é diferente", () => {
    abrirCadastro();
    preencherCadastro("senha-segura", "senha-diferente");

    fireEvent.submit(screen.getByRole("button", { name: "Criar conta" }).closest("form")!);

    expect(screen.getByRole("alert")).toHaveTextContent("As senhas não coincidem.");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("envia o cadastro com confirmação correta sem incluir confirmar_senha", async () => {
    abrirCadastro();
    preencherCadastro();
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ id: 9, nome: "Nova Pessoa", email: "nova@example.com", telefone: "(71) 99999-9999" }, 201));

    fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Conta criada com sucesso");
    const corpo = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body));
    expect(corpo).toEqual({ nome: "Nova Pessoa", email: "nova@example.com", telefone: "(71) 99999-9999", senha: "senha-segura" });
    expect(corpo).not.toHaveProperty("confirmar_senha");
    expect(corpo).not.toHaveProperty("confirmarSenha");
  });
});

describe("US-006", () => {
  const conviteRecebido = {
    group_name: "Grupo Convidado",
    manager_name: "Carlos Lima",
    quota_value: "150.00",
    valor_premio: "750.00",
    participant_limit: 5,
    quantidade_ciclos: 5,
    available_slots: 2,
    start_date: "2026-10-01",
    compensacao_modelo: "MODELO_B",
    compensacao_taxa_anual: "0.060000",
    compensacao_total: "14.50",
    valor_cota_ultimo_ciclo: "153.63",
    total_previsto_ultimo_contemplado: "764.50",
    compensacao_somente_ultimo_ciclo: true,
  };

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.history.replaceState({}, "", "/");
  });

  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, "", "/invites/token-recebido");
    vi.stubGlobal("fetch", vi.fn());
  });

  it("abre a URL diretamente e consulta os dados públicos do convite", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(resposta(conviteRecebido));
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Você recebeu um convite!" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "toojunto" })).toHaveAttribute("src", "/brand/toojunto-logo.svg");
    expect(screen.getByRole("button", { name: "Entrar para aceitar ou recusar" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Não quero participar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Agora não" })).not.toBeInTheDocument();
    expect(screen.getByText("Grupo Convidado")).toBeInTheDocument();
    expect(screen.getByText("R$ 150,00")).toBeInTheDocument();
    expect(screen.getByText("5 / 5")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("01/10/2026")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:8000/invites/token-recebido",
      expect.anything(),
    );
  });

  it("apresenta mensagem uniforme quando o convite está indisponível", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ detail: "indisponível" }, 404));
    render(<App />);
    expect(await screen.findByText("Este convite não está mais disponível.")).toBeInTheDocument();
  });

  it("permite tentar novamente após falha ao consultar", async () => {
    vi.mocked(fetch)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(resposta(conviteRecebido));
    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível abrir o convite");

    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));

    expect(await screen.findByText("Grupo Convidado")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("entra para decidir preservando a URL e sem aceitar ou recusar automaticamente", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(resposta(conviteRecebido));
    render(<App />);
    await screen.findByText("Grupo Convidado");
    fireEvent.click(screen.getByRole("button", { name: "Entrar para aceitar ou recusar" }));
    expect(await screen.findByRole("heading", { name: "Bem-vindo ao toojunto" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/invites/token-recebido");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith("/accept") || String(url).endsWith("/reject"))).toBe(false);

    vi.mocked(fetch)
      .mockResolvedValueOnce(resposta({ access_token: "token-valido", token_type: "bearer" }))
      .mockResolvedValueOnce(resposta(usuario));
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "ana@example.com" } });
    fireEvent.change(screen.getByLabelText("Senha"), { target: { value: "senha-segura" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));

    expect(await screen.findByText("Grupo Convidado")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/invites/token-recebido");
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("button", { name: "Aceitar convite" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Não quero participar" })).toBeInTheDocument();
  });

  it("reutiliza o cadastro e preserva a URL até o Login", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(resposta(conviteRecebido));
    render(<App />);
    await screen.findByText("Grupo Convidado");
    fireEvent.click(screen.getByRole("button", { name: "Entrar para aceitar ou recusar" }));
    fireEvent.click(screen.getByRole("button", { name: "Criar minha conta" }));

    fireEvent.change(screen.getByLabelText("Nome completo *"), { target: { value: "Nova Pessoa" } });
    fireEvent.change(screen.getByLabelText("E-mail *"), { target: { value: "nova@example.com" } });
    fireEvent.change(screen.getByLabelText("Telefone *"), { target: { value: "(71) 99999-9999" } });
    fireEvent.change(screen.getByLabelText("Senha *"), { target: { value: "senha-segura" } });
    fireEvent.change(screen.getByLabelText("Confirmar senha *"), { target: { value: "senha-segura" } });
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ id: 9, nome: "Nova Pessoa", email: "nova@example.com", telefone: "(71) 99999-9999" }, 201));
    fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));

    expect(await screen.findByRole("heading", { name: "Bem-vindo ao toojunto" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Conta criada com sucesso");
    expect(window.location.pathname).toBe("/invites/token-recebido");
  });

  it("aceita com JWT e permite abrir o Grupo removendo a URL do convite", async () => {
    localStorage.setItem("toojunto_access_token", "token-valido");
    vi.mocked(fetch)
      .mockResolvedValueOnce(resposta(usuario))
      .mockResolvedValueOnce(resposta(conviteRecebido));
    render(<App />);
    await screen.findByText("Grupo Convidado");
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ group_id: 1, participant_id: 8, status: "ATIVO" }));

    expect(screen.getByRole("button", { name: "Aceitar convite" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Não quero participar" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Aceitar convite" }));

    expect(await screen.findByRole("heading", { name: "Você entrou no Grupo" })).toBeInTheDocument();
    expect(fetch).toHaveBeenLastCalledWith(
      "http://127.0.0.1:8000/invites/token-recebido/accept",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer token-valido" }),
      }),
    );

    vi.mocked(fetch).mockResolvedValueOnce(resposta(grupo({ papel: "PARTICIPANTE" })));
    fireEvent.click(screen.getByRole("button", { name: "Ver Grupo" }));
    expect(await screen.findByRole("heading", { name: "Grupo dos Amigos" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/");
  });

  it("retorna ao Login preservando o convite quando o aceite recebe 401", async () => {
    localStorage.setItem("toojunto_access_token", "token-valido");
    vi.mocked(fetch)
      .mockResolvedValueOnce(resposta(usuario))
      .mockResolvedValueOnce(resposta(conviteRecebido));
    render(<App />);
    await screen.findByText("Grupo Convidado");
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ detail: "Credenciais inválidas." }, 401));

    fireEvent.click(screen.getByRole("button", { name: "Aceitar convite" }));

    expect(await screen.findByRole("heading", { name: "Bem-vindo ao toojunto" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/invites/token-recebido");
    expect(localStorage.getItem("toojunto_access_token")).toBeNull();
  });

  it("mostra a mensagem do Backend quando o aceite recebe 409", async () => {
    localStorage.setItem("toojunto_access_token", "token-valido");
    vi.mocked(fetch)
      .mockResolvedValueOnce(resposta(usuario))
      .mockResolvedValueOnce(resposta(conviteRecebido));
    render(<App />);
    await screen.findByText("Grupo Convidado");
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ detail: "Este Grupo não possui vagas disponíveis." }, 409));

    fireEvent.click(screen.getByRole("button", { name: "Aceitar convite" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Este Grupo não possui vagas disponíveis.");
    expect(screen.getByRole("button", { name: "Aceitar convite" })).toBeEnabled();
  });

  it("torna o convite indisponível quando o aceite recebe 404", async () => {
    localStorage.setItem("toojunto_access_token", "token-valido");
    vi.mocked(fetch)
      .mockResolvedValueOnce(resposta(usuario))
      .mockResolvedValueOnce(resposta(conviteRecebido));
    render(<App />);
    await screen.findByText("Grupo Convidado");
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ detail: "Convite não encontrado." }, 404));

    fireEvent.click(screen.getByRole("button", { name: "Aceitar convite" }));

    expect(await screen.findByText("Este convite não está mais disponível.")).toBeInTheDocument();
  });

  it("permite repetir o aceite após erro genérico", async () => {
    localStorage.setItem("toojunto_access_token", "token-valido");
    vi.mocked(fetch)
      .mockResolvedValueOnce(resposta(usuario))
      .mockResolvedValueOnce(resposta(conviteRecebido));
    render(<App />);
    await screen.findByText("Grupo Convidado");
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ detail: "Falha interna" }, 500));

    fireEvent.click(screen.getByRole("button", { name: "Aceitar convite" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível entrar no Grupo. Tente novamente.");
    expect(screen.getByRole("button", { name: "Aceitar convite" })).toBeEnabled();
  });

  it("recusa explicitamente com token e JWT e remove a opção de aceite após sucesso", async () => {
    localStorage.setItem("toojunto_access_token", "token-valido");
    vi.mocked(fetch)
      .mockResolvedValueOnce(resposta(usuario))
      .mockResolvedValueOnce(resposta(conviteRecebido));
    render(<App />);
    await screen.findByText("Grupo Convidado");
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ group_id: 1, status: "RECUSADO" }));

    fireEvent.click(screen.getByRole("button", { name: "Não quero participar" }));

    expect(await screen.findByRole("heading", { name: "Você recusou este convite" })).toBeInTheDocument();
    expect(screen.getByText("Você não entrará neste grupo.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Aceitar convite" })).not.toBeInTheDocument();
    expect(fetch).toHaveBeenLastCalledWith(
      "http://127.0.0.1:8000/invites/token-recebido/reject",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer token-valido" }),
      }),
    );
  });

  it("mostra erro da API de recusa sem apresentar falso sucesso", async () => {
    localStorage.setItem("toojunto_access_token", "token-valido");
    vi.mocked(fetch)
      .mockResolvedValueOnce(resposta(usuario))
      .mockResolvedValueOnce(resposta(conviteRecebido));
    render(<App />);
    await screen.findByText("Grupo Convidado");
    vi.mocked(fetch).mockResolvedValueOnce(resposta({ detail: "Falha interna" }, 500));

    fireEvent.click(screen.getByRole("button", { name: "Não quero participar" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível recusar o convite. Tente novamente.");
    expect(screen.queryByRole("heading", { name: "Você recusou este convite" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Não quero participar" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Aceitar convite" })).toBeEnabled();
  });

  it("bloqueia novo acionamento enquanto a recusa está em processamento", async () => {
    localStorage.setItem("toojunto_access_token", "token-valido");
    vi.mocked(fetch)
      .mockResolvedValueOnce(resposta(usuario))
      .mockResolvedValueOnce(resposta(conviteRecebido));
    render(<App />);
    await screen.findByText("Grupo Convidado");
    let resolverRecusa!: (response: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => { resolverRecusa = resolve; }));

    fireEvent.click(screen.getByRole("button", { name: "Não quero participar" }));

    const botaoProcessando = await screen.findByRole("button", { name: "Registrando decisão..." });
    expect(botaoProcessando).toBeDisabled();
    fireEvent.click(botaoProcessando);
    expect(fetch).toHaveBeenCalledTimes(3);

    await act(async () => { resolverRecusa(resposta({ group_id: 1, status: "RECUSADO" })); });
    expect(await screen.findByRole("heading", { name: "Você recusou este convite" })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("ignora resposta tardia depois que a URL do convite é abandonada", async () => {
    let resolver!: (response: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => { resolver = resolve; }));
    render(<App />);
    window.history.replaceState({}, "", "/");
    fireEvent(window, new PopStateEvent("popstate"));
    expect(await screen.findByRole("heading", { name: "Bem-vindo ao toojunto" })).toBeInTheDocument();

    await act(async () => { resolver(resposta(conviteRecebido)); });

    expect(screen.queryByText("Grupo Convidado")).not.toBeInTheDocument();
  });

  it("ignora aceite antigo quando a URL muda para outro convite", async () => {
    localStorage.setItem("toojunto_access_token", "token-valido");
    vi.mocked(fetch)
      .mockResolvedValueOnce(resposta(usuario))
      .mockResolvedValueOnce(resposta(conviteRecebido));
    render(<App />);
    await screen.findByText("Grupo Convidado");

    let resolverAceite!: (response: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => {
      resolverAceite = resolve;
    }));
    fireEvent.click(screen.getByRole("button", { name: "Aceitar convite" }));

    vi.mocked(fetch).mockResolvedValueOnce(resposta({
      ...conviteRecebido,
      group_name: "Outro Grupo",
    }));
    window.history.pushState({}, "", "/invites/outro-token");
    fireEvent(window, new PopStateEvent("popstate"));
    expect(await screen.findByText("Outro Grupo")).toBeInTheDocument();

    await act(async () => {
      resolverAceite(resposta({
        group_id: 1,
        participant_id: 8,
        status: "ATIVO",
      }));
    });

    expect(screen.queryByRole("heading", { name: "Você entrou no Grupo" })).not.toBeInTheDocument();
    expect(screen.getByText("Outro Grupo")).toBeInTheDocument();
  });
});
