import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AuthLayout } from "./components/AuthLayout";
import { AuthenticatedBottomNav } from "./components/AuthenticatedBottomNav";
import { NotificationNavigationProvider } from "./components/AppShell";
import { CreateGroupPage } from "./pages/CreateGroupPage";
import { EditGroupPage } from "./pages/EditGroupPage";
import { GroupCreatedPage } from "./pages/GroupCreatedPage";
import { GroupDetailsPage } from "./pages/GroupDetailsPage";
import { HomePage, type FiltroGrupos } from "./pages/HomePage";
import { HistoryPage } from "./pages/HistoryPage";
import { InvitePage } from "./pages/InvitePage";
import { LoginPage } from "./pages/LoginPage";
import { PasswordRecoveryPage, type RecoveryPath } from "./pages/PasswordRecoveryPage";
import { NotificationsPage } from "./pages/NotificationsPage";
import { PixPage } from "./pages/PixPage";
import { RegisterPage } from "./pages/RegisterPage";
import { ApiError, atualizarChavePix, buscarChavePix, buscarUsuarioAtual, cadastrarUsuario, fazerLogin } from "./services/auth";
import { atualizarGrupo, buscarGrupo, cancelarGrupo, criarGrupo, gerarOuObterConvite, listarGrupos, prepararSorteio, realizarSorteio, simularCompensacaoGrupo, type CategoriaGrupo } from "./services/groups";
import { aceitarConvite, consultarConvite, recusarConvite } from "./services/invites";
import { contarNotificacoesNaoLidas, listarNotificacoes, marcarNotificacaoComoLida } from "./services/notifications";
import type { Usuario } from "./types/auth";
import type { ConviteGrupo, Grupo, GrupoAtualizacaoDados, GrupoCriacaoDados, GrupoDetalhe, GrupoLista } from "./types/groups";
import type { AceiteConvite, ConvitePublico, RecusaConvite } from "./types/invites";
import type { NotificationItem } from "./types/notifications";

const CHAVE_TOKEN = "toojunto_access_token";
const CHAVE_GRUPO = "toojunto_selected_group_id";
type Tela = "login" | "cadastro" | "home" | "historico" | "criar-grupo" | "grupo-criado" | "detalhes" | "editar-grupo" | "convite" | "notificacoes" | "pix";
type OrigemDetalhes = "home" | "historico";

function recoveryRoute() {
  const path = window.location.pathname.replace(/\/$/, "");
  return path === "/forgot-password" || path === "/reset-password" ? path : null;
}

function extrairTokenConvite(pathname: string): string | null {
  const correspondencia = pathname.match(/^\/invites\/([^/]+)\/?$/);
  if (!correspondencia) return null;
  try { return decodeURIComponent(correspondencia[1]); }
  catch { return null; }
}

function mensagemDeErro(error: unknown) {
  return error instanceof Error ? error.message : "Não foi possível concluir esta ação.";
}

function mensagemDeErroGrupo(error: unknown) {
  if (error instanceof ApiError) {
    const detalhe = typeof error.detail === "string"
      ? error.detail
      : Array.isArray(error.detail) && typeof error.detail[0]?.msg === "string"
        ? error.detail[0].msg
        : error.message;
    if (error.status === 403) return "Você não tem permissão para gerenciar este grupo.";
    if (error.status === 404) return "Grupo não encontrado ou sem acesso.";
    if (error.status === 409 && (
      detalhe.includes("já possui um grupo ativo chamado")
      || detalhe.includes("não podem ser alteradas após")
    )) return detalhe;
    if (error.status === 422 && detalhe.includes(
      "A data de início do grupo não pode ser menor que a data de hoje."
    )) return "A data de início do grupo não pode ser menor que a data de hoje.";
    if (error.status === 409) return "Este grupo não pode mais ser alterado.";
    if (error.status === 422) return "Confira os dados do grupo e tente novamente.";
  }
  return mensagemDeErro(error);
}

export default function App() {
  const [recoveryPath, setRecoveryPath] = useState(recoveryRoute);
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [recoveryEntry, setRecoveryEntry] = useState(0);
  const capturedInitialRoute = useRef(false);
  const inRecovery = recoveryPath !== null;
  const [conviteToken, setConviteToken] = useState<string | null>(() => extrairTokenConvite(window.location.pathname));
  const conviteTokenAtual = useRef(conviteToken);
  const [tela, setTela] = useState<Tela>(() => conviteToken ? "convite" :
    /^\/cadastro\/?$/.test(window.location.pathname) ? "cadastro" : "login");
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [grupos, setGrupos] = useState<GrupoLista[]>([]);
  const [filtroGrupos, setFiltroGrupos] = useState<FiltroGrupos>("todos");
  const [grupoSelecionado, setGrupoSelecionado] = useState<GrupoDetalhe | null>(null);
  const [grupoCriado, setGrupoCriado] = useState<Grupo | null>(null);
  const [origemDetalhes, setOrigemDetalhes] = useState<OrigemDetalhes>("home");
  const [carregandoSessao, setCarregandoSessao] = useState(true);
  const [carregandoLista, setCarregandoLista] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [aviso, setAviso] = useState("");
  const [avisoGrupo, setAvisoGrupo] = useState("");
  const [erroLista, setErroLista] = useState("");
  const [convitePublico, setConvitePublico] = useState<ConvitePublico | null>(null);
  const [aceiteConvite, setAceiteConvite] = useState<AceiteConvite | null>(null);
  const [recusaConvite, setRecusaConvite] = useState<RecusaConvite | null>(null);
  const [carregandoConvite, setCarregandoConvite] = useState(Boolean(conviteToken));
  const [aceitandoConvite, setAceitandoConvite] = useState(false);
  const [erroConvite, setErroConvite] = useState("");
  const [conviteIndisponivel, setConviteIndisponivel] = useState(false);
  const [tentativaConvite, setTentativaConvite] = useState(0);
  const [quantidadeNaoLidas, setQuantidadeNaoLidas] = useState(0);
  const [notificacoes, setNotificacoes] = useState<NotificationItem[]>([]);
  const [carregandoNotificacoes, setCarregandoNotificacoes] = useState(false);
  const [lendoNotificacaoId, setLendoNotificacaoId] = useState<number | null>(null);
  const [erroNotificacoes, setErroNotificacoes] = useState("");
  const [chavePix, setChavePix] = useState<string | null>(null);
  const [carregandoPix, setCarregandoPix] = useState(false);
  const [salvandoPix, setSalvandoPix] = useState(false);
  const [erroPix, setErroPix] = useState("");
  const [sucessoPix, setSucessoPix] = useState("");

  function limparDadosSessao() {
    setUsuario(null);
    setGrupos([]);
    setFiltroGrupos("todos");
    setGrupoSelecionado(null);
    setGrupoCriado(null);
    setAvisoGrupo("");
    setErroLista("");
    setQuantidadeNaoLidas(0);
    setNotificacoes([]);
    setCarregandoNotificacoes(false);
    setLendoNotificacaoId(null);
    setErroNotificacoes("");
    setChavePix(null);
    setCarregandoPix(false);
    setSalvandoPix(false);
    setErroPix("");
    setSucessoPix("");
  }

  function encerrarSessao(mensagem: string) {
    localStorage.removeItem(CHAVE_TOKEN);
    localStorage.removeItem(CHAVE_GRUPO);
    limparDadosSessao();
    setTela("login");
    setAviso(mensagem);
  }

  useLayoutEffect(() => {
    function capture() {
      const path = recoveryRoute();
      let token = null;
      if (path === "/reset-password") {
        const fragment = window.location.hash;
        if (fragment || window.location.search) {
          window.history.replaceState(null, "", window.location.pathname);
        }
        token = /^#token=([A-Za-z0-9_-]{43})$/.exec(fragment)?.[1] ?? null;
      }
      setResetToken(token);
      setRecoveryPath(path);
      setRecoveryEntry((entry) => entry + 1);
    }
    function handleHash() {
      if (recoveryRoute() === "/reset-password" && window.location.hash) capture();
    }
    if (!capturedInitialRoute.current) {
      capturedInitialRoute.current = true;
      capture();
    }
    window.addEventListener("popstate", capture);
    window.addEventListener("hashchange", handleHash);
    function forgetOnPageHide() {
      setResetToken(null);
      setRecoveryEntry((entry) => entry + 1);
    }
    window.addEventListener("pagehide", forgetOnPageHide);
    return () => {
      window.removeEventListener("popstate", capture);
      window.removeEventListener("hashchange", handleHash);
      window.removeEventListener("pagehide", forgetOnPageHide);
    };
  }, []);

  function navigateRecovery(path: RecoveryPath) {
    if (window.location.pathname !== path) window.history.pushState(null, "", path);
    setResetToken(null);
    setRecoveryEntry((entry) => entry + 1);
    setRecoveryPath(path === "/login" ? null : path);
    if (path === "/login") {
      conviteTokenAtual.current = null;
      setConviteToken(null);
      setTela("login");
      setAviso("");
    }
  }

  function navigateAuthScreen(screen: "login" | "cadastro", replace = false) {
    if (!conviteToken) {
      const path = screen === "login" ? "/login" : "/cadastro";
      if (window.location.pathname !== path) {
        if (replace) window.history.replaceState(null, "", path);
        else window.history.pushState(null, "", path);
      }
    }
    setTela(screen);
  }

  useEffect(() => {
    if (inRecovery) { setCarregandoSessao(false); return; }
    const token = localStorage.getItem(CHAVE_TOKEN);
    if (!token) { setCarregandoSessao(false); return; }
    let ativo = true;
    async function restaurar() {
      try {
        const usuarioAtual = await buscarUsuarioAtual(token!);
        if (!ativo || localStorage.getItem(CHAVE_TOKEN) !== token) return;
        if (conviteToken) {
          setUsuario(usuarioAtual);
          setTela("convite");
          return;
        }
        const grupoId = Number(localStorage.getItem(CHAVE_GRUPO));
        if (grupoId) {
          try {
            const grupo = await buscarGrupo(grupoId, token!);
            if (!ativo || localStorage.getItem(CHAVE_TOKEN) !== token) return;
            setGrupoSelecionado(grupo);
            setTela("detalhes");
          } catch (error) {
            if (!ativo) return;
            if (error instanceof ApiError && error.status === 401) throw error;
            localStorage.removeItem(CHAVE_GRUPO);
            setAvisoGrupo(error instanceof ApiError && error.status === 404 ? "O grupo selecionado não está mais disponível." : "Não foi possível reabrir o grupo.");
            setTela("home");
          }
        } else {
          setTela("home");
        }
        setUsuario(usuarioAtual);
      } catch (error) {
        if (!ativo) return;
        if (error instanceof ApiError && error.status === 401) {
          if (conviteToken) {
            localStorage.removeItem(CHAVE_TOKEN);
            localStorage.removeItem(CHAVE_GRUPO);
            limparDadosSessao();
            setTela("convite");
          } else {
            encerrarSessao("Sua sessão terminou. Entre novamente para continuar.");
          }
        }
      } finally {
        if (ativo) setCarregandoSessao(false);
      }
    }
    restaurar();
    return () => { ativo = false; };
  }, [inRecovery]);

  useEffect(() => {
    if (!conviteToken) return;
    let ativo = true;
    setCarregandoConvite(true);
    setErroConvite("");
    setConviteIndisponivel(false);
    consultarConvite(conviteToken)
      .then((convite) => { if (ativo) setConvitePublico(convite); })
      .catch((error) => {
        if (!ativo) return;
        setConvitePublico(null);
        if (error instanceof ApiError && error.status === 404) {
          setConviteIndisponivel(true);
        } else {
          setErroConvite("Não foi possível abrir o convite. Tente novamente.");
        }
      })
      .finally(() => { if (ativo) setCarregandoConvite(false); });
    return () => { ativo = false; };
  }, [conviteToken, tentativaConvite]);

  useEffect(() => {
    function sincronizarComUrl() {
      const token = extrairTokenConvite(window.location.pathname);
      conviteTokenAtual.current = token;
      setConviteToken(token);
      setConvitePublico(null);
      setAceiteConvite(null);
      setRecusaConvite(null);
      setErroConvite("");
      setConviteIndisponivel(false);
      setAceitandoConvite(false);
      setTela(token ? "convite" : usuario ? "home" :
        /^\/cadastro\/?$/.test(window.location.pathname) ? "cadastro" : "login");
    }
    window.addEventListener("popstate", sincronizarComUrl);
    return () => window.removeEventListener("popstate", sincronizarComUrl);
  }, [usuario]);

  useEffect(() => {
    if (usuario && tela === "home") carregarGrupos("acompanhamento");
    if (usuario && tela === "historico") carregarGrupos("historico");
  }, [usuario, tela]);

  useEffect(() => {
    if (!usuario || tela === "convite") return;
    const token = localStorage.getItem(CHAVE_TOKEN);
    if (!token) return;
    let ativo = true;
    contarNotificacoesNaoLidas(token)
      .then(({ count }) => { if (ativo) setQuantidadeNaoLidas(count); })
      .catch((error) => {
        if (ativo && error instanceof ApiError && error.status === 401) {
          encerrarSessao("Sua sessão terminou. Entre novamente para continuar.");
        }
      });
    return () => { ativo = false; };
  }, [usuario]);

  async function carregarGrupos(categoria: CategoriaGrupo) {
    const token = localStorage.getItem(CHAVE_TOKEN);
    if (!token) { encerrarSessao("Entre novamente para ver seus grupos."); return; }
    setCarregandoLista(true);
    setErroLista("");
    try { setGrupos(await listarGrupos(token, categoria)); }
    catch (error) {
      if (error instanceof ApiError && error.status === 401) { encerrarSessao("Sua sessão terminou. Entre novamente para continuar."); return; }
      setErroLista(categoria === "historico" ? "Não foi possível carregar o histórico." : "Não foi possível carregar seus grupos.");
    } finally { setCarregandoLista(false); }
  }

  async function carregarNotificacoes() {
    const token = localStorage.getItem(CHAVE_TOKEN);
    if (!token) {
      encerrarSessao("Entre novamente para ver suas notificações.");
      return;
    }
    setCarregandoNotificacoes(true);
    setErroNotificacoes("");
    try {
      setNotificacoes(await listarNotificacoes(token));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        encerrarSessao("Sua sessão terminou. Entre novamente para continuar.");
        return;
      }
      setErroNotificacoes("Não foi possível carregar suas notificações.");
    } finally {
      setCarregandoNotificacoes(false);
    }
  }

  function abrirNotificacoes() {
    setTela("notificacoes");
    void carregarNotificacoes();
  }

  async function carregarChavePix() {
    const token = localStorage.getItem(CHAVE_TOKEN);
    if (!token) { encerrarSessao("Entre novamente para ver sua chave Pix."); return; }
    setCarregandoPix(true);
    setErroPix("");
    setSucessoPix("");
    try { setChavePix((await buscarChavePix(token)).chave_pix); }
    catch (error) {
      if (error instanceof ApiError && error.status === 401) { encerrarSessao("Sua sessão terminou. Entre novamente para continuar."); return; }
      setErroPix("Não foi possível carregar sua chave Pix.");
    } finally { setCarregandoPix(false); }
  }

  function abrirChavePix() {
    setTela("pix");
    void carregarChavePix();
  }

  async function salvarChavePix(novaChave: string | null) {
    const token = localStorage.getItem(CHAVE_TOKEN);
    if (!token) { encerrarSessao("Entre novamente para salvar sua chave Pix."); return; }
    const tinhaChave = Boolean(chavePix);
    setSalvandoPix(true);
    setErroPix("");
    setSucessoPix("");
    try {
      const resposta = await atualizarChavePix({ chave_pix: novaChave }, token);
      setChavePix(resposta.chave_pix);
      setSucessoPix(resposta.chave_pix === null ? "Chave Pix removida." : tinhaChave ? "Chave Pix alterada." : "Chave Pix cadastrada.");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) { encerrarSessao("Sua sessão terminou. Entre novamente para continuar."); return; }
      setErroPix("Não foi possível salvar sua chave Pix.");
    } finally { setSalvandoPix(false); }
  }

  async function navegarParaReferencia(reference: string | null) {
    if (!reference) return;
    const groupMatch = reference.match(/^\/groups\/(\d+)\/?$/);
    if (!groupMatch) return;
    if (await abrirGrupo(Number(groupMatch[1]))) {
      window.history.pushState({}, "", reference);
    }
  }

  async function selecionarNotificacao(notification: NotificationItem) {
    if (notification.status === "LIDA") {
      await navegarParaReferencia(notification.referencia_contextual);
      return;
    }
    const token = localStorage.getItem(CHAVE_TOKEN);
    if (!token) {
      encerrarSessao("Entre novamente para ver suas notificações.");
      return;
    }
    setLendoNotificacaoId(notification.id);
    setErroNotificacoes("");
    try {
      const atualizada = await marcarNotificacaoComoLida(notification.id, token);
      setNotificacoes((atuais) => atuais.map((item) => (
        item.id === atualizada.id ? atualizada : item
      )));
      setQuantidadeNaoLidas((count) => Math.max(0, count - 1));
      await navegarParaReferencia(atualizada.referencia_contextual);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        encerrarSessao("Sua sessão terminou. Entre novamente para continuar.");
        return;
      }
      setErroNotificacoes("Não foi possível marcar a notificação como lida.");
    } finally {
      setLendoNotificacaoId(null);
    }
  }

  async function entrar(email: string, senha: string) {
    setEnviando(true);
    try {
      const resposta = await fazerLogin({ email, senha });
      limparDadosSessao();
      localStorage.setItem(CHAVE_TOKEN, resposta.access_token);
      localStorage.removeItem(CHAVE_GRUPO);
      setUsuario(await buscarUsuarioAtual(resposta.access_token));
      setTela(conviteToken ? "convite" : "home");
    } catch (error) {
      localStorage.removeItem(CHAVE_TOKEN);
      if (error instanceof ApiError && error.status === 401) throw new Error("E-mail ou senha inválidos.");
      throw new Error(mensagemDeErro(error));
    } finally { setEnviando(false); }
  }

  async function cadastrar(dados: { nome: string; email: string; telefone: string; senha: string }) {
    setEnviando(true);
    try {
      await cadastrarUsuario(dados);
      setAviso("Conta criada com sucesso. Agora entre para continuar.");
      navigateAuthScreen("login", true);
    } catch (error) { throw new Error(mensagemDeErro(error)); }
    finally { setEnviando(false); }
  }

  async function cadastrarGrupo(dados: GrupoCriacaoDados) {
    const token = localStorage.getItem(CHAVE_TOKEN);
    if (!token) { encerrarSessao("Entre novamente para criar seu grupo."); return; }
    setEnviando(true);
    try {
      setGrupoCriado(await criarGrupo(dados, token));
      setTela("grupo-criado");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) { encerrarSessao("Sua sessão terminou. Entre novamente para continuar."); return; }
      throw new Error(mensagemDeErroGrupo(error));
    } finally { setEnviando(false); }
  }

  async function simularCompensacaoParaGrupo(dados: Pick<GrupoCriacaoDados, "valor_cota" | "quantidade_participantes">) {
    const token = localStorage.getItem(CHAVE_TOKEN);
    if (!token) {
      encerrarSessao("Entre novamente para simular a compensação.");
      throw new Error("Sessão encerrada.");
    }
    try {
      return await simularCompensacaoGrupo(dados, token);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        encerrarSessao("Sua sessão terminou. Entre novamente para continuar.");
      }
      throw error;
    }
  }

  async function abrirGrupo(grupoId: number) {
    const token = localStorage.getItem(CHAVE_TOKEN);
    if (!token) { encerrarSessao("Entre novamente para abrir o grupo."); return false; }
    setCarregandoLista(true);
    setErroLista("");
    try {
      const grupo = await buscarGrupo(grupoId, token);
      setOrigemDetalhes(tela === "historico" ? "historico" : "home");
      setGrupoSelecionado(grupo);
      localStorage.setItem(CHAVE_GRUPO, String(grupo.id));
      setAvisoGrupo("");
      setTela("detalhes");
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) { encerrarSessao("Sua sessão terminou. Entre novamente para continuar."); return false; }
      setErroLista(mensagemDeErroGrupo(error));
      return false;
    } finally { setCarregandoLista(false); }
  }

  async function atualizarGrupoSelecionado(dados: GrupoAtualizacaoDados) {
    if (!grupoSelecionado) return;
    const token = localStorage.getItem(CHAVE_TOKEN);
    if (!token) { encerrarSessao("Entre novamente para editar o grupo."); return; }
    setEnviando(true);
    try {
      await atualizarGrupo(grupoSelecionado.id, dados, token);
      setGrupoSelecionado(await buscarGrupo(grupoSelecionado.id, token));
      setAvisoGrupo("Grupo atualizado com sucesso.");
      setTela("detalhes");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) { encerrarSessao("Sua sessão terminou. Entre novamente para continuar."); return; }
      if (error instanceof ApiError && error.status === 409) {
        try { setGrupoSelecionado(await buscarGrupo(grupoSelecionado.id, token)); } catch { /* mantém os últimos dados visíveis */ }
      }
      throw new Error(mensagemDeErroGrupo(error));
    } finally { setEnviando(false); }
  }

  async function cancelarGrupoSelecionado() {
    if (!grupoSelecionado) return;
    const token = localStorage.getItem(CHAVE_TOKEN);
    if (!token) { encerrarSessao("Entre novamente para cancelar o grupo."); return; }
    setEnviando(true);
    try {
      const grupo = await cancelarGrupo(grupoSelecionado.id, token);
      setGrupoSelecionado({ ...grupoSelecionado, ...grupo, papel: grupoSelecionado.papel, formacao: grupoSelecionado.formacao });
      setAvisoGrupo("Grupo cancelado. Ele continua disponível para consulta.");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) { encerrarSessao("Sua sessão terminou. Entre novamente para continuar."); return; }
      if (error instanceof ApiError && error.status === 409) {
        try { setGrupoSelecionado(await buscarGrupo(grupoSelecionado.id, token)); } catch { /* mantém os últimos dados visíveis */ }
      }
      throw new Error(mensagemDeErroGrupo(error));
    } finally { setEnviando(false); }
  }

  async function prepararSorteioSelecionado() {
    if (!grupoSelecionado) return;
    const token = localStorage.getItem(CHAVE_TOKEN);
    if (!token) { encerrarSessao("Entre novamente para preparar o sorteio."); return; }
    setEnviando(true);
    let preparado = false;
    try {
      await prepararSorteio(grupoSelecionado.id, token);
      preparado = true;
      await realizarSorteio(grupoSelecionado.id, token);
      setGrupoSelecionado(await buscarGrupo(grupoSelecionado.id, token));
      setAvisoGrupo("Sorteio realizado. A ordem de recebimento está disponível.");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) { encerrarSessao("Sua sessão terminou. Entre novamente para continuar."); return; }
      if (preparado || (error instanceof ApiError && error.status === 409)) {
        try { setGrupoSelecionado(await buscarGrupo(grupoSelecionado.id, token)); } catch { /* mantém os últimos dados visíveis */ }
        throw new Error(preparado ? "O grupo foi preparado, mas o sorteio não pôde ser realizado. Tente novamente." : "O sorteio não pôde ser realizado. Confira a situação atual do grupo.");
      }
      throw new Error(mensagemDeErroGrupo(error));
    } finally { setEnviando(false); }
  }

  async function realizarSorteioSelecionado() {
    if (!grupoSelecionado) return;
    const token = localStorage.getItem(CHAVE_TOKEN);
    if (!token) { encerrarSessao("Entre novamente para realizar o sorteio."); return; }
    setEnviando(true);
    try {
      await realizarSorteio(grupoSelecionado.id, token);
      setGrupoSelecionado(await buscarGrupo(grupoSelecionado.id, token));
      setAvisoGrupo("Sorteio realizado. A ordem de recebimento está disponível.");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) { encerrarSessao("Sua sessão terminou. Entre novamente para continuar."); return; }
      if (error instanceof ApiError && error.status === 409) {
        try { setGrupoSelecionado(await buscarGrupo(grupoSelecionado.id, token)); } catch { /* mantém os últimos dados visíveis */ }
        throw new Error("O sorteio não pôde ser realizado. Confira a situação atual do grupo.");
      }
      throw new Error(mensagemDeErroGrupo(error));
    } finally { setEnviando(false); }
  }

  async function obterConviteSelecionado(): Promise<ConviteGrupo> {
    if (!grupoSelecionado) throw new Error("O Grupo não está disponível.");
    const token = localStorage.getItem(CHAVE_TOKEN);
    if (!token) {
      encerrarSessao("Entre novamente para convidar pessoas.");
      throw new Error("Sua sessão terminou.");
    }
    try {
      return await gerarOuObterConvite(grupoSelecionado.id, token);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        encerrarSessao("Sua sessão terminou. Entre novamente para continuar.");
        throw error;
      }
      if (error instanceof ApiError && error.status === 404) {
        throw new Error("Este Grupo não está disponível.");
      }
      if (error instanceof ApiError && error.status === 409) {
        throw new Error("Este Grupo não permite mais convites.");
      }
      throw new Error("Não foi possível obter o convite. Tente novamente.");
    }
  }

  async function entrarNoGrupoPeloConvite() {
    if (!conviteToken) return;
    if (!usuario) {
      setAviso("");
      setTela("login");
      return;
    }
    const jwt = localStorage.getItem(CHAVE_TOKEN);
    if (!jwt) {
      limparDadosSessao();
      setTela("login");
      return;
    }
    setAceitandoConvite(true);
    setErroConvite("");
    const tokenSolicitado = conviteToken;
    try {
      const aceite = await aceitarConvite(tokenSolicitado, jwt);
      if (conviteTokenAtual.current !== tokenSolicitado) return;
      setAceiteConvite(aceite);
    } catch (error) {
      if (conviteTokenAtual.current !== tokenSolicitado) return;
      if (error instanceof ApiError && error.status === 401) {
        localStorage.removeItem(CHAVE_TOKEN);
        localStorage.removeItem(CHAVE_GRUPO);
        limparDadosSessao();
        setTela("login");
        setAviso("Sua sessão terminou. Entre novamente para continuar.");
      } else if (error instanceof ApiError && error.status === 404) {
        setConvitePublico(null);
        setConviteIndisponivel(true);
      } else if (error instanceof ApiError && error.status === 409) {
        setErroConvite(error.message);
      } else {
        setErroConvite("Não foi possível entrar no Grupo. Tente novamente.");
      }
    } finally {
      if (conviteTokenAtual.current === tokenSolicitado) {
        setAceitandoConvite(false);
      }
    }
  }

  async function recusarParticipacaoPeloConvite() {
    if (!conviteToken || aceitandoConvite) return;
    if (!usuario) {
      setAviso("Entre para registrar que não quer participar.");
      setTela("login");
      return;
    }
    const jwt = localStorage.getItem(CHAVE_TOKEN);
    if (!jwt) {
      limparDadosSessao();
      setTela("login");
      return;
    }
    setAceitandoConvite(true);
    setErroConvite("");
    const tokenSolicitado = conviteToken;
    try {
      const recusa = await recusarConvite(tokenSolicitado, jwt);
      if (conviteTokenAtual.current !== tokenSolicitado) return;
      setRecusaConvite(recusa);
    } catch (error) {
      if (conviteTokenAtual.current !== tokenSolicitado) return;
      if (error instanceof ApiError && error.status === 401) {
        localStorage.removeItem(CHAVE_TOKEN);
        localStorage.removeItem(CHAVE_GRUPO);
        limparDadosSessao();
        setTela("login");
        setAviso("Sua sessão terminou. Entre novamente para continuar.");
      } else if (error instanceof ApiError && error.status === 404) {
        setConvitePublico(null);
        setConviteIndisponivel(true);
      } else if (error instanceof ApiError && error.status === 409) {
        setErroConvite(error.message);
      } else {
        setErroConvite("Não foi possível recusar o convite. Tente novamente.");
      }
    } finally {
      if (conviteTokenAtual.current === tokenSolicitado) setAceitandoConvite(false);
    }
  }

  function abandonarConvite() {
    window.history.replaceState({}, "", "/");
    conviteTokenAtual.current = null;
    setConviteToken(null);
    setConvitePublico(null);
    setAceiteConvite(null);
    setRecusaConvite(null);
    setErroConvite("");
    setConviteIndisponivel(false);
    setTela(usuario ? "home" : "login");
  }

  async function verGrupoAceito(grupoId: number) {
    window.history.replaceState({}, "", "/");
    conviteTokenAtual.current = null;
    setConviteToken(null);
    setConvitePublico(null);
    setAceiteConvite(null);
    setRecusaConvite(null);
    await abrirGrupo(grupoId);
  }

  function voltarParaHome() {
    localStorage.removeItem(CHAVE_GRUPO);
    setGrupoSelecionado(null);
    setGrupoCriado(null);
    setAvisoGrupo("");
    setGrupos([]);
    setCarregandoLista(true);
    setTela("home");
  }

  function abrirHistorico() {
    if (tela === "historico") {
      void carregarGrupos("historico");
      return;
    }
    setErroLista("");
    setGrupos([]);
    setCarregandoLista(true);
    setTela("historico");
  }

  function abrirMeusGrupos() {
    if (tela === "home") {
      void carregarGrupos("acompanhamento");
      return;
    }
    voltarParaHome();
  }

  function abrirCriacaoGrupo() {
    setGrupoSelecionado(null);
    setGrupoCriado(null);
    setAvisoGrupo("");
    setTela("criar-grupo");
  }

  function voltarDosDetalhes() {
    localStorage.removeItem(CHAVE_GRUPO);
    setGrupoSelecionado(null);
    setGrupoCriado(null);
    setAvisoGrupo("");
    setGrupos([]);
    setCarregandoLista(true);
    setTela(origemDetalhes);
  }

  function sair() { encerrarSessao("Você saiu da sua conta."); }

  function areaAutenticada(content: ReactNode) {
    const ativo = tela === "home" ? "grupos"
      : tela === "historico" ? "historico"
        : tela === "criar-grupo" || tela === "grupo-criado" ? "criar"
          : tela === "pix" ? "pix"
            : tela === "detalhes" || tela === "editar-grupo" ? (origemDetalhes === "historico" ? "historico" : "grupos")
              : null;
    return <NotificationNavigationProvider value={{
      unreadCount: quantidadeNaoLidas,
      onOpenNotifications: abrirNotificacoes,
      onLogout: sair,
    }}><div className="authenticated-area">{content}<AuthenticatedBottomNav ativo={ativo} onAbrirGrupos={abrirMeusGrupos} onCriarGrupo={abrirCriacaoGrupo} onAbrirHistorico={abrirHistorico} onAbrirChavePix={abrirChavePix} /></div></NotificationNavigationProvider>;
  }

  if (recoveryPath) return <AuthLayout><PasswordRecoveryPage key={recoveryEntry}
    reset={recoveryPath === "/reset-password"} token={resetToken}
    navigate={navigateRecovery} clearToken={() => setResetToken(null)}
    onSuccess={() => encerrarSessao("")} /></AuthLayout>;
  if (carregandoSessao) return <main className="loading-screen">Carregando toojunto...</main>;
  if (tela === "convite" && conviteToken) return <InvitePage convite={convitePublico} aceite={aceiteConvite} recusa={recusaConvite} carregando={carregandoConvite} processando={aceitandoConvite} erro={erroConvite} autenticado={Boolean(usuario)} indisponivel={conviteIndisponivel} onEntrar={entrarNoGrupoPeloConvite} onRecusar={recusarParticipacaoPeloConvite} onAgoraNao={abandonarConvite} onTentarNovamente={() => setTentativaConvite((tentativa) => tentativa + 1)} onVerGrupo={verGrupoAceito} />;
  if (usuario && tela === "notificacoes") return areaAutenticada(<NotificationsPage nomeUsuario={usuario.nome} notificacoes={notificacoes} carregando={carregandoNotificacoes} lendoId={lendoNotificacaoId} erro={erroNotificacoes} onVoltar={voltarParaHome} onTentarNovamente={carregarNotificacoes} onSelecionar={selecionarNotificacao} />);
  if (usuario && tela === "pix") return areaAutenticada(<PixPage nomeUsuario={usuario.nome} chavePix={chavePix} carregando={carregandoPix} salvando={salvandoPix} erro={erroPix} sucesso={sucessoPix} onVoltar={voltarParaHome} onTentarNovamente={carregarChavePix} onSalvar={salvarChavePix} />);
  if (usuario && tela === "criar-grupo") return areaAutenticada(<CreateGroupPage nomeUsuario={usuario.nome} carregando={enviando} onVoltar={voltarParaHome} onCriar={cadastrarGrupo} onSimularCompensacao={simularCompensacaoParaGrupo} />);
  if (usuario && tela === "grupo-criado" && grupoCriado) return areaAutenticada(<GroupCreatedPage nomeUsuario={usuario.nome} grupo={grupoCriado} onVoltar={voltarParaHome} onVerGrupo={() => abrirGrupo(grupoCriado.id)} />);
  if (usuario && tela === "editar-grupo" && grupoSelecionado) return areaAutenticada(<EditGroupPage nomeUsuario={usuario.nome} grupo={grupoSelecionado} carregando={enviando} onVoltar={() => setTela("detalhes")} onSalvar={atualizarGrupoSelecionado} />);
  if (usuario && tela === "detalhes" && grupoSelecionado) return areaAutenticada(<GroupDetailsPage nomeUsuario={usuario.nome} usuarioId={usuario.id} grupo={grupoSelecionado} aviso={avisoGrupo} carregando={enviando} onVoltar={voltarDosDetalhes} rotuloVoltar={origemDetalhes === "historico" ? "o Histórico" : "Meus Grupos"} onEditar={() => { setAvisoGrupo(""); setTela("editar-grupo"); }} onCancelar={cancelarGrupoSelecionado} onObterConvite={obterConviteSelecionado} onPrepararSorteio={prepararSorteioSelecionado} onRealizarSorteio={realizarSorteioSelecionado} onSessaoExpirada={() => encerrarSessao("Sua sessão terminou. Entre novamente para continuar.")} />);
  if (usuario && tela === "historico") return areaAutenticada(<HistoryPage nomeUsuario={usuario.nome} grupos={grupos} carregando={carregandoLista} erro={erroLista} onAbrirGrupo={abrirGrupo} onRecarregar={() => carregarGrupos("historico")} onVoltar={voltarParaHome} />);
  if (usuario) return areaAutenticada(<HomePage usuario={usuario} grupos={grupos} carregando={carregandoLista} erro={erroLista || avisoGrupo} filtro={filtroGrupos} onAlterarFiltro={setFiltroGrupos} onAbrirGrupo={abrirGrupo} onRecarregar={() => carregarGrupos("acompanhamento")} />);
  return <AuthLayout>{tela === "login" ? <LoginPage aviso={aviso} carregando={enviando} onEntrar={entrar} onCadastrar={() => { setAviso(""); navigateAuthScreen("cadastro"); }} onRecuperarSenha={() => navigateRecovery("/forgot-password")} onVoltarConvite={conviteToken ? () => setTela("convite") : undefined} /> : <RegisterPage carregando={enviando} onVoltar={() => navigateAuthScreen("login")} onCadastrar={cadastrar} />}</AuthLayout>;
}
