import { useEffect, useRef, useState } from "react";
import { AppShell } from "../components/AppShell";
import { FormationProgress } from "../components/FormationProgress";
import { ApiError } from "../services/auth";
import { avaliarPagamento, buscarObrigacoesPagamento, buscarProgressoGrupo, informarPagamento } from "../services/groups";
import type { ConviteGrupo, GrupoDetalhe, ObrigacaoPagamento, ProgressoGrupo, SituacaoCiclo, SituacaoObrigacao } from "../types/groups";
import { formatPersonName } from "../utils/formatPersonName";

const formatarValor = (valor: string) => Number(valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const formatarData = (data: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC" }).format(new Date(`${data}T00:00:00Z`));
const rotuloSituacao: Record<SituacaoCiclo, string> = { ATUAL: "Em andamento", PROXIMO: "Próximo", CONCLUIDO: "Concluído" };
const rotuloPagamento: Record<SituacaoObrigacao, string> = { PENDENTE: "Pendente", AGUARDANDO_CONFIRMACAO: "Aguardando confirmação", ATRASADO: "Atrasado", CONFIRMADO: "Confirmado", REJEITADO: "Rejeitado" };
type AcaoPagamento = { tipo: "informar" | "confirmar" | "rejeitar"; pagadorId: number };
type FeedbackPix = { pagadorId: number; tipo: "sucesso" | "erro" };

function mensagemPrazo(obrigacao: ObrigacaoPagamento) {
  const dias = obrigacao.dias_ate_data_prevista;
  const recebedor = formatPersonName(obrigacao.recebedor_nome);
  if (dias > 0) return `Faltam ${dias} ${dias === 1 ? "dia" : "dias"} para o pagamento a ${recebedor}.`;
  if (dias === 0) return `Pagamento a ${recebedor} previsto para hoje.`;
  return `Pagamento a ${recebedor} em atraso há ${Math.abs(dias)} ${dias === -1 ? "dia" : "dias"}.`;
}

function ValorCotaUltimoCiclo({ grupo }: { grupo: GrupoDetalhe }) {
  if (grupo.compensacao_modelo !== "MODELO_B") return null;
  return <div><dt>Valor da cota no último ciclo</dt><dd>{formatarValor(grupo.valor_cota_ultimo_ciclo ?? grupo.valor_cota)}</dd></div>;
}

function ValorPremioUltimoCiclo({ grupo }: { grupo: GrupoDetalhe }) {
  if (grupo.compensacao_modelo !== "MODELO_B") return null;
  return <div><dt>Valor do prêmio no último ciclo</dt><dd>{formatarValor(grupo.total_previsto_ultimo_contemplado ?? grupo.valor_premio)}</dd></div>;
}

function RegrasDoGrupo({ grupo }: { grupo: GrupoDetalhe }) {
  const [abertas, setAbertas] = useState(false);
  const comCompensacao = grupo.compensacao_modelo === "MODELO_B";
  return <div className="info-disclosure group-rules">
    <button type="button" aria-expanded={abertas} aria-controls="regras-grupo" onClick={() => setAbertas((valor) => !valor)}>Regras do grupo</button>
    <div id="regras-grupo" hidden={!abertas}>
      <dl className="group-rules-list">
        <div><dt>Participação</dt><dd>Cada participante recebe uma vez durante a duração do grupo.</dd></div>
        <div><dt>Sorteio</dt><dd>O gestor recebe primeiro. As demais posições são sorteadas e a ordem é definitiva.</dd></div>
        <div><dt>Pagamento das cotas</dt><dd>Quem recebe no ciclo não precisa pagar sua própria cota.</dd></div>
        <div><dt>Prazo de pagamento</dt><dd>O prazo informado para pagamento é cinco dias antes da data prevista do ciclo.</dd></div>
        {comCompensacao && <div><dt>Compensação financeira</dt><dd>O último contemplado recebe um valor adicional como compensação pela espera, pago pelos demais participantes somente no último ciclo.</dd></div>}
        <div><dt>Transferências via Pix</dt><dd>Os pagamentos são realizados diretamente entre os participantes. O toojunto não guarda o dinheiro.</dd></div>
        <div><dt>Pagamentos pendentes</dt><dd>O ciclo somente avança quando todos os pagamentos obrigatórios forem confirmados. O toojunto não garante esses pagamentos.</dd></div>
      </dl>
    </div>
  </div>;
}

interface GroupDetailsPageProps {
  nomeUsuario: string;
  usuarioId: number;
  grupo: GrupoDetalhe;
  aviso: string;
  carregando: boolean;
  onVoltar: () => void;
  rotuloVoltar?: string;
  onEditar: () => void;
  onCancelar: () => Promise<void>;
  onObterConvite: () => Promise<ConviteGrupo>;
  onPrepararSorteio: () => Promise<void>;
  onRealizarSorteio: () => Promise<void>;
  onSessaoExpirada: () => void;
}

export function GroupDetailsPage({ nomeUsuario, usuarioId, grupo, aviso, carregando, onVoltar, rotuloVoltar = "Meus Grupos", onEditar, onCancelar, onObterConvite, onPrepararSorteio, onRealizarSorteio, onSessaoExpirada }: GroupDetailsPageProps) {
  const [confirmando, setConfirmando] = useState(false);
  const [confirmandoSorteio, setConfirmandoSorteio] = useState(false);
  const [executandoSorteio, setExecutandoSorteio] = useState(false);
  const executandoSorteioRef = useRef(false);
  const botaoPrepararSorteio = useRef<HTMLButtonElement | null>(null);
  const botaoCancelarSorteio = useRef<HTMLButtonElement | null>(null);
  const botaoRealizarSorteio = useRef<HTMLButtonElement | null>(null);
  const [erro, setErro] = useState("");
  const [convite, setConvite] = useState<ConviteGrupo | null>(null);
  const [carregandoConvite, setCarregandoConvite] = useState(false);
  const [feedbackConvite, setFeedbackConvite] = useState("");
  const [progresso, setProgresso] = useState<ProgressoGrupo | null>(null);
  const [carregandoProgresso, setCarregandoProgresso] = useState(false);
  const [erroProgresso, setErroProgresso] = useState("");
  const [obrigacoes, setObrigacoes] = useState<ObrigacaoPagamento[] | null>(null);
  const [carregandoObrigacoes, setCarregandoObrigacoes] = useState(false);
  const [erroObrigacoes, setErroObrigacoes] = useState("");
  const [acaoPagamento, setAcaoPagamento] = useState<AcaoPagamento | null>(null);
  const [enviandoPagamento, setEnviandoPagamento] = useState(false);
  const [feedbackPix, setFeedbackPix] = useState<FeedbackPix | null>(null);
  const [resumoAberto, setResumoAberto] = useState(false);
  const [participantesAbertos, setParticipantesAbertos] = useState(false);
  const envioPagamentoEmAndamento = useRef(false);
  const botaoInformarPagamento = useRef<HTMLButtonElement | null>(null);
  const botaoCancelarPagamento = useRef<HTMLButtonElement | null>(null);
  const botaoConfirmarPagamento = useRef<HTMLButtonElement | null>(null);
  const tituloPagamentos = useRef<HTMLHeadingElement | null>(null);
  const modalPagamentoAberta = useRef(false);
  useEffect(() => {
    if (!confirmandoSorteio) return;
    botaoCancelarSorteio.current?.focus();
    const overflowAnterior = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function controlarTeclado(evento: KeyboardEvent) {
      if (evento.key === "Escape" && !executandoSorteioRef.current) {
        evento.preventDefault();
        setConfirmandoSorteio(false);
      }
      if (evento.key !== "Tab") return;
      const cancelar = botaoCancelarSorteio.current;
      const realizar = botaoRealizarSorteio.current;
      if (!cancelar || !realizar || cancelar.disabled || realizar.disabled) {
        evento.preventDefault();
        return;
      }
      if (evento.shiftKey && document.activeElement === cancelar) {
        evento.preventDefault();
        realizar.focus();
      } else if (!evento.shiftKey && document.activeElement === realizar) {
        evento.preventDefault();
        cancelar.focus();
      }
    }
    document.addEventListener("keydown", controlarTeclado);
    return () => {
      document.body.style.overflow = overflowAnterior;
      document.removeEventListener("keydown", controlarTeclado);
      if (botaoPrepararSorteio.current?.isConnected) botaoPrepararSorteio.current.focus();
    };
  }, [confirmandoSorteio]);
  useEffect(() => {
    setProgresso(null);
    setErroProgresso("");
    if (grupo.status !== "ATIVO" && grupo.status !== "ENCERRADO") return;
    const token = localStorage.getItem("toojunto_access_token");
    if (!token) { onSessaoExpirada(); return; }
    let ativo = true;
    setCarregandoProgresso(true);
    buscarProgressoGrupo(grupo.id, token)
      .then((dados) => { if (ativo) setProgresso(dados); })
      .catch((error) => {
        if (!ativo) return;
        if (error instanceof ApiError && error.status === 401) {
          onSessaoExpirada();
          return;
        }
        setErroProgresso("Não foi possível carregar o progresso do grupo.");
      })
      .finally(() => { if (ativo) setCarregandoProgresso(false); });
    return () => { ativo = false; };
  }, [grupo.id, grupo.status]);
  useEffect(() => {
    setObrigacoes(null);
    setErroObrigacoes("");
    if ((grupo.status !== "ATIVO" && grupo.status !== "ENCERRADO") || !progresso) return;
    const token = localStorage.getItem("toojunto_access_token");
    if (!token) { onSessaoExpirada(); return; }
    let ativo = true;
    setCarregandoObrigacoes(true);
    buscarObrigacoesPagamento(grupo.id, progresso.ciclo_atual, token)
      .then((dados) => { if (ativo) setObrigacoes(dados); })
      .catch((error) => {
        if (!ativo) return;
        if (error instanceof ApiError && error.status === 401) {
          onSessaoExpirada();
          return;
        }
        setErroObrigacoes("Não foi possível carregar os pagamentos do ciclo.");
      })
      .finally(() => { if (ativo) setCarregandoObrigacoes(false); });
    return () => { ativo = false; };
  }, [grupo.id, grupo.status, progresso]);
  const grupoConcluido = Boolean(progresso?.grupo_concluido || grupo.status === "ENCERRADO");
  const obrigacaoSelecionada = obrigacoes?.find((item) => item.pagador_id === acaoPagamento?.pagadorId);
  useEffect(() => {
    if (acaoPagamento === null) {
      if (modalPagamentoAberta.current) {
        const destino = botaoInformarPagamento.current?.isConnected
          ? botaoInformarPagamento.current : tituloPagamentos.current;
        destino?.focus();
      }
      modalPagamentoAberta.current = false;
      return;
    }
    modalPagamentoAberta.current = true;
    botaoCancelarPagamento.current?.focus();
    const overflowAnterior = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function controlarTeclado(evento: KeyboardEvent) {
      if (evento.key === "Escape" && !envioPagamentoEmAndamento.current) {
        evento.preventDefault();
        setAcaoPagamento(null);
      }
      if (evento.key !== "Tab") return;
      const cancelar = botaoCancelarPagamento.current;
      const confirmar = botaoConfirmarPagamento.current;
      if (!cancelar || !confirmar || confirmar.disabled) {
        evento.preventDefault();
        return;
      }
      if (evento.shiftKey && document.activeElement === confirmar) {
        evento.preventDefault();
        cancelar.focus();
      } else if (!evento.shiftKey && document.activeElement === cancelar) {
        evento.preventDefault();
        confirmar.focus();
      }
    }
    document.addEventListener("keydown", controlarTeclado);
    return () => {
      document.body.style.overflow = overflowAnterior;
      document.removeEventListener("keydown", controlarTeclado);
    };
  }, [acaoPagamento]);

  async function executarAcaoPagamento() {
    if (!progresso || !obrigacaoSelecionada || !acaoPagamento || envioPagamentoEmAndamento.current) return;
    const token = localStorage.getItem("toojunto_access_token");
    if (!token) { onSessaoExpirada(); return; }
    envioPagamentoEmAndamento.current = true;
    setEnviandoPagamento(true);
    setFeedbackPix(null);
    setErroObrigacoes("");
    try {
      const atualizado = acaoPagamento.tipo === "informar"
        ? await informarPagamento(grupo.id, progresso.ciclo_atual, token)
        : await avaliarPagamento(grupo.id, progresso.ciclo_atual, obrigacaoSelecionada.pagamento_id!, acaoPagamento.tipo === "confirmar" ? "confirm" : "reject", token);
      setObrigacoes((atuais) => atuais?.map((item) => item.pagador_id === atualizado.pagador_id ? atualizado : item) ?? null);
      setAcaoPagamento(null);
      try {
        if (acaoPagamento.tipo === "informar") {
          setObrigacoes(await buscarObrigacoesPagamento(grupo.id, progresso.ciclo_atual, token));
        } else {
          setProgresso(await buscarProgressoGrupo(grupo.id, token));
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          onSessaoExpirada();
          return;
        }
        setErroObrigacoes("Ação registrada. Não foi possível atualizar a lista.");
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        onSessaoExpirada();
        return;
      }
      setErroObrigacoes(acaoPagamento.tipo === "informar"
        ? "Não foi possível informar o pagamento. Confira a situação e tente novamente."
        : "Não foi possível avaliar o pagamento. Tente novamente.");
    } finally {
      envioPagamentoEmAndamento.current = false;
      setEnviandoPagamento(false);
    }
  }

  async function copiarChavePix(pagadorId: number, chavePix: string) {
    setFeedbackPix(null);
    try {
      await navigator.clipboard.writeText(chavePix);
      setFeedbackPix({ pagadorId, tipo: "sucesso" });
    } catch {
      setFeedbackPix({ pagadorId, tipo: "erro" });
    }
  }
  const podeGerenciar = grupo.papel === "GESTOR" && grupo.status === "RASCUNHO";
  const regrasImutaveis = grupo.formacao.participantes.some(
    (participante) => participante.papel === "PARTICIPANTE",
  );
  const podeEditar = podeGerenciar && !regrasImutaveis;
  const temCiclos = grupo.status === "ATIVO" || grupo.status === "ENCERRADO";
  const podePreparar = podeGerenciar && grupo.formacao.vagas_disponiveis === 0;
  const podeRealizarSorteio = grupo.papel === "GESTOR" && grupo.status === "SORTEIO";
  useEffect(() => { if (!podePreparar) setConfirmandoSorteio(false); }, [podePreparar]);
  const linkConvite = convite ? new URL(convite.invite_path, window.location.origin).toString() : "";
  const mensagemConvite = `Você foi convidado por ${formatPersonName(nomeUsuario)} para participar de uma caixinha digital no grupo ${grupo.nome} — toojunto.\n\nAcesse o convite:\n${linkConvite}`;
  const mensagemVagas = grupo.formacao.vagas_disponiveis === 0
    ? "Grupo completo."
    : grupo.formacao.vagas_disponiveis === 1
      ? "Falta 1 pessoa para completar o Grupo."
      : `Faltam ${grupo.formacao.vagas_disponiveis} pessoas para completar o Grupo.`;
  const pagamentosConfirmados = obrigacoes?.filter((item) => item.situacao === "CONFIRMADO").length ?? 0;

  async function confirmarCancelamento() {
    setErro("");
    try { await onCancelar(); setConfirmando(false); }
    catch (error) { setErro(error instanceof Error ? error.message : "Não foi possível cancelar o grupo."); }
  }

  async function obterConvite() {
    setErro("");
    setFeedbackConvite("");
    setCarregandoConvite(true);
    try { setConvite(await onObterConvite()); }
    catch (error) { setErro(error instanceof Error ? error.message : "Não foi possível obter o convite. Tente novamente."); }
    finally { setCarregandoConvite(false); }
  }

  async function confirmarPreparacao() {
    if (executandoSorteioRef.current) return;
    executandoSorteioRef.current = true;
    setExecutandoSorteio(true);
    setErro("");
    try { await onPrepararSorteio(); setConfirmandoSorteio(false); }
    catch (error) { setErro(error instanceof Error ? error.message : "Não foi possível realizar o sorteio."); }
    finally { executandoSorteioRef.current = false; setExecutandoSorteio(false); }
  }

  async function confirmarRealizacao() {
    if (executandoSorteioRef.current) return;
    executandoSorteioRef.current = true;
    setExecutandoSorteio(true);
    setErro("");
    try { await onRealizarSorteio(); }
    catch (error) { setErro(error instanceof Error ? error.message : "Não foi possível realizar o sorteio."); }
    finally { executandoSorteioRef.current = false; setExecutandoSorteio(false); }
  }

  async function copiarLink() {
    try {
      await navigator.clipboard.writeText(linkConvite);
      setFeedbackConvite("Link copiado com sucesso.");
      setErro("");
    } catch {
      setFeedbackConvite("");
      setErro("Não foi possível copiar o link. Tente novamente.");
    }
  }

  async function compartilharConvite() {
    if (!navigator.share) { await copiarLink(); return; }
    try {
      await navigator.share({
        title: `Convite para o Grupo ${grupo.nome}`,
        text: mensagemConvite,
        url: linkConvite,
      });
      setFeedbackConvite("Convite compartilhado.");
      setErro("");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setFeedbackConvite("");
      setErro("Não foi possível compartilhar o convite. Você pode copiar o link.");
    }
  }

  return <AppShell nome={nomeUsuario}>
    <button className="back" type="button" onClick={onVoltar}>← Voltar para {rotuloVoltar}</button>
    <section className="screen-title"><div><span className={`badge ${grupoConcluido ? "group-situation complete" : grupo.status === "ATIVO" ? "group-situation drawn" : grupo.status === "CANCELADO" ? "danger" : ""}`}>{grupoConcluido ? "Grupo concluído" : grupo.status === "ATIVO" ? "Em andamento" : grupo.status === "SORTEIO" ? "Pronto para sorteio" : grupo.status}</span><h1 className="details-title">{grupo.nome}</h1><p className="subtitle">Gestor: {formatPersonName(grupo.gestor_nome)}<br /><span>Seu papel: {grupo.papel === "GESTOR" ? "Gestor" : "Participante"}</span></p></div></section>
    {aviso && <p className="alert success" role="status">{aviso}</p>}
    {erro && (!confirmandoSorteio || !podePreparar) && <p className="alert error" role="alert">{erro}</p>}
    {grupo.status === "SORTEIO" && <p className="alert success" role="status">Formação encerrada. O grupo está pronto para o sorteio.</p>}
    {podeRealizarSorteio && <section className="card"><h2>Grupo pronto para sorteio</h2><button className="btn btn-primary" type="button" disabled={executandoSorteio || carregando} onClick={confirmarRealizacao}>{executandoSorteio ? "Sorteando..." : "Realizar sorteio"}</button></section>}
    {grupoConcluido && <p className="alert success" role="status"><b>Grupo concluído.</b> Todos os ciclos e pagamentos deste Grupo foram concluídos.</p>}
    {temCiclos && carregandoProgresso && <p role="status">Carregando progresso do grupo...</p>}
    {temCiclos && erroProgresso && <p className="alert error" role="alert">{erroProgresso}</p>}
    {temCiclos && progresso && <><section className="card current-cycle" aria-labelledby="titulo-ciclo-atual"><h2 id="titulo-ciclo-atual">{grupoConcluido ? "Último ciclo" : "Ciclo atual"}</h2><div className="cycle-current"><strong>Ciclo {progresso.ciclo_atual} de {progresso.total_ciclos}</strong><p>Contemplado: <b>{formatPersonName(progresso.contemplado_ciclo_atual)}</b></p><p>Data prevista: <b>{formatarData(progresso.data_prevista_ciclo_atual)}</b></p>{obrigacoes && <p className="payment-progress"><b>{pagamentosConfirmados} de {obrigacoes.length}</b> pagamentos confirmados</p>}</div>{carregandoObrigacoes && <p role="status">Carregando pagamentos do ciclo...</p>}{erroObrigacoes && !obrigacaoSelecionada && <p className="alert error" role="alert">{erroObrigacoes}</p>}{obrigacoes && <section className="payments-section" aria-labelledby="titulo-pagamentos"><h3 id="titulo-pagamentos" ref={tituloPagamentos} tabIndex={-1}>{grupoConcluido ? "Pagamentos do último ciclo" : "Pagamentos do ciclo atual"}</h3><ul className="payments-list">{obrigacoes.map((item) => {
      const propria = item.pagador_usuario_id === usuarioId;
      const podeInformar = !grupoConcluido && propria && (item.status_registro === null || item.status_registro === "REJEITADO") && (item.situacao === "PENDENTE" || item.situacao === "ATRASADO" || item.situacao === "REJEITADO");
      const podeAvaliar = !grupoConcluido && item.pode_avaliar === true && item.pagamento_id != null && item.status_registro === "AGUARDANDO_CONFIRMACAO";
      return <li key={item.pagador_id} className={`payment-item payment-${item.situacao.toLowerCase()} ${item.alerta_prazo ? "payment-alert" : ""}`}><div className="payment-heading"><strong>{formatPersonName(item.pagador_nome)}{propria ? " (você)" : ""}</strong><span className="payment-state">{rotuloPagamento[item.situacao]}</span></div><p>{formatarValor(item.valor)} para {formatPersonName(item.recebedor_nome)}</p><p>Prazo para pagar: {formatarData(item.prazo_pagamento)}</p><p>Data prevista do ciclo: {formatarData(item.data_prevista)}</p>{item.situacao !== "AGUARDANDO_CONFIRMACAO" && item.situacao !== "CONFIRMADO" && <p className="payment-deadline">{mensagemPrazo(item)}</p>}{podeInformar && <div className="payment-pix"><span>Chave Pix de {formatPersonName(item.recebedor_nome)}</span>{item.chave_pix_recebedor ? <><strong>{item.chave_pix_recebedor}</strong><button className="btn btn-secondary" type="button" onClick={() => copiarChavePix(item.pagador_id, item.chave_pix_recebedor!)}>Copiar chave Pix</button>{feedbackPix?.pagadorId === item.pagador_id && feedbackPix.tipo === "sucesso" && <p className="payment-pix-feedback success" role="status">Chave Pix copiada.</p>}{feedbackPix?.pagadorId === item.pagador_id && feedbackPix.tipo === "erro" && <p className="payment-pix-feedback error" role="alert">Não foi possível copiar. Copie a chave manualmente.</p>}</> : <span className="payment-pix-empty">Chave Pix não informada.</span>}</div>}{podeInformar && <button className="btn btn-primary" type="button" onClick={(evento) => { botaoInformarPagamento.current = evento.currentTarget; setErroObrigacoes(""); setAcaoPagamento({ tipo: "informar", pagadorId: item.pagador_id }); }}>Informar pagamento</button>}{podeAvaliar && <div className="payment-actions"><button className="btn btn-primary" type="button" onClick={(evento) => { botaoInformarPagamento.current = evento.currentTarget; setErroObrigacoes(""); setAcaoPagamento({ tipo: "confirmar", pagadorId: item.pagador_id }); }}>Confirmar</button><button className="btn btn-secondary" type="button" onClick={(evento) => { botaoInformarPagamento.current = evento.currentTarget; setErroObrigacoes(""); setAcaoPagamento({ tipo: "rejeitar", pagadorId: item.pagador_id }); }}>Rejeitar</button></div>}</li>;
    })}</ul></section>}</section><section className="card upcoming-cycles" aria-labelledby="titulo-proximos"><h2 id="titulo-proximos">Próximos recebimentos</h2><ol className="cycle-list">{progresso.ciclos.map((ciclo) => <li key={ciclo.numero_ciclo} className={`cycle-item cycle-${ciclo.situacao.toLowerCase()}`}><div><strong>{ciclo.numero_ciclo}º ciclo</strong><span className="cycle-status">{rotuloSituacao[ciclo.situacao]}</span></div><p><b>{formatPersonName(ciclo.nome)}</b> · {ciclo.papel === "GESTOR" ? "Gestor" : "Participante"}</p><p>Data prevista: {formatarData(ciclo.data_prevista)}</p></li>)}</ol></section></>}
    {obrigacaoSelecionada && acaoPagamento && <div className="payment-modal-backdrop"><section className="payment-modal card" role="dialog" aria-modal="true" aria-labelledby="titulo-confirmar-pagamento" aria-describedby="descricao-confirmar-pagamento"><h2 id="titulo-confirmar-pagamento">{acaoPagamento.tipo === "informar" ? "Confirmar pagamento" : acaoPagamento.tipo === "confirmar" ? "Confirmar recebimento?" : "Rejeitar pagamento?"}</h2><p id="descricao-confirmar-pagamento">{acaoPagamento.tipo === "informar" ? `Você está informando que pagou ${formatarValor(obrigacaoSelecionada.valor)} para ${formatPersonName(obrigacaoSelecionada.recebedor_nome)}.` : acaoPagamento.tipo === "confirmar" ? `Você confirma que recebeu o pagamento de ${formatPersonName(obrigacaoSelecionada.pagador_nome)} no valor de ${formatarValor(obrigacaoSelecionada.valor)}?` : `Você está informando que ainda não recebeu o pagamento de ${formatPersonName(obrigacaoSelecionada.pagador_nome)}.`}</p>{acaoPagamento.tipo === "informar" && <p>O pagamento ficará aguardando a confirmação de {formatPersonName(obrigacaoSelecionada.recebedor_nome)}.</p>}{acaoPagamento.tipo === "rejeitar" && <p>O participante poderá informar o pagamento novamente.</p>}{erroObrigacoes && <p className="alert error" role="alert">{erroObrigacoes}</p>}<button className="btn btn-primary" ref={botaoConfirmarPagamento} type="button" disabled={enviandoPagamento} onClick={executarAcaoPagamento}>{enviandoPagamento ? "Enviando..." : acaoPagamento.tipo === "informar" ? "Sim, já paguei" : acaoPagamento.tipo === "confirmar" ? "Sim, recebi" : "Rejeitar pagamento"}</button><button className="btn btn-secondary" ref={botaoCancelarPagamento} type="button" disabled={enviandoPagamento} onClick={() => setAcaoPagamento(null)}>Cancelar</button></section></div>}
    {temCiclos && <section className="card group-info" aria-labelledby="titulo-informacoes"><h2 id="titulo-informacoes">Informações do grupo</h2><div className="info-disclosure"><button type="button" aria-expanded={resumoAberto} aria-controls="resumo-grupo" onClick={() => setResumoAberto((aberto) => !aberto)}>Resumo do grupo</button><div id="resumo-grupo" hidden={!resumoAberto} className="group-summary"><dl><div><dt>Valor por ciclo</dt><dd>{formatarValor(grupo.valor_cota)}</dd></div><ValorCotaUltimoCiclo grupo={grupo} /><div><dt>Valor do prêmio</dt><dd>{formatarValor(grupo.valor_premio)}</dd></div><ValorPremioUltimoCiclo grupo={grupo} /><div><dt>Participantes</dt><dd>{grupo.quantidade_participantes}</dd></div><div><dt>Ciclos</dt><dd>{grupo.quantidade_ciclos}</dd></div><div><dt>Data de início</dt><dd>{formatarData(grupo.data_inicio)}</dd></div></dl></div></div><RegrasDoGrupo grupo={grupo} /><div className="info-disclosure"><button type="button" aria-expanded={participantesAbertos} aria-controls="participantes-grupo" onClick={() => setParticipantesAbertos((participantes) => !participantes)}>Participantes ({grupo.formacao.quantidade_atual})</button><div id="participantes-grupo" hidden={!participantesAbertos} className="group-members"><ul>{grupo.formacao.participantes.map((participante, indice) => <li key={`${participante.nome}-${indice}`}><span>{formatPersonName(participante.nome)}</span><small className={participante.papel === "GESTOR" ? "manager-role" : ""}>{participante.papel === "GESTOR" ? "Gestor" : "Participante"}</small></li>)}</ul><p className="formation-status">{mensagemVagas}</p></div></div></section>}
    {!temCiclos && <><section className="card group-summary" aria-label="Detalhes do grupo"><dl><div><dt>Valor por ciclo</dt><dd>{formatarValor(grupo.valor_cota)}</dd></div><ValorCotaUltimoCiclo grupo={grupo} /><div><dt>Valor do prêmio</dt><dd>{formatarValor(grupo.valor_premio)}</dd></div><ValorPremioUltimoCiclo grupo={grupo} /><div><dt>Participantes</dt><dd>{grupo.quantidade_participantes}</dd></div><div><dt>Ciclos</dt><dd>{grupo.quantidade_ciclos}</dd></div><div><dt>Data de início</dt><dd>{formatarData(grupo.data_inicio)}</dd></div></dl></section>
    <section className="card group-info" aria-label="Regras de funcionamento"><RegrasDoGrupo grupo={grupo} /></section>
    <section className="card group-members" aria-labelledby="titulo-participantes">
      <div className="group-members-heading"><h2 id="titulo-participantes">Participantes</h2><strong>{grupo.formacao.quantidade_atual} de {grupo.formacao.limite} pessoas</strong></div>
      {grupo.status === "RASCUNHO" && <FormationProgress quantidadeAtual={grupo.formacao.quantidade_atual} limite={grupo.formacao.limite} vagasDisponiveis={grupo.formacao.vagas_disponiveis} mostrarVagasVisuais />}
      <ul>{grupo.formacao.participantes.map((participante, indice) => <li key={`${participante.nome}-${indice}`}><span>{formatPersonName(participante.nome)}</span><small className={participante.papel === "GESTOR" ? "manager-role" : ""}>{participante.papel === "GESTOR" ? "Gestor" : "Participante"}</small></li>)}</ul>
      {grupo.status !== "RASCUNHO" && <p className="formation-status">{mensagemVagas}</p>}
    </section></>}
    {podeGerenciar && !podePreparar && !convite && <section className="card invite-action"><h2>Convide pessoas para o Grupo</h2><p>Compartilhe este convite com quem você deseja trazer para o grupo.</p><button className="btn btn-primary" type="button" disabled={carregandoConvite} onClick={obterConvite}>{carregandoConvite ? "Preparando convite..." : "Convidar pessoas"}</button></section>}
    {podeGerenciar && !podePreparar && convite && <section className="card invite-card"><h2>Convide pessoas para o Grupo</h2><p>Compartilhe este convite com quem você deseja trazer para o grupo.</p><div className="invite-link" aria-label="Link do convite">{linkConvite}</div>{feedbackConvite && <p className="alert success" role="status">{feedbackConvite}</p>}<button className="btn btn-primary" type="button" onClick={compartilharConvite}>Compartilhar convite</button><button className="btn btn-secondary" type="button" onClick={copiarLink}>Copiar link</button></section>}
    {podePreparar && <section className="card"><h2>Seu grupo está completo</h2><button className="btn btn-primary" ref={botaoPrepararSorteio} type="button" onClick={() => setConfirmandoSorteio(true)}>Preparar sorteio</button></section>}
    {podePreparar && confirmandoSorteio && <div className="payment-modal-backdrop"><section className="payment-modal card" role="dialog" aria-modal="true" aria-labelledby="titulo-preparacao"><h2 id="titulo-preparacao">Preparar sorteio</h2><p>O grupo está completo. Ao realizar o sorteio, será definida a ordem em que cada participante receberá.</p>{erro && <p className="alert error" role="alert">{erro}</p>}<button className="btn btn-secondary" ref={botaoCancelarSorteio} type="button" disabled={executandoSorteio} onClick={() => setConfirmandoSorteio(false)}>Cancelar</button><button className="btn btn-primary" ref={botaoRealizarSorteio} type="button" disabled={executandoSorteio} onClick={confirmarPreparacao}>{executandoSorteio ? "Sorteando..." : "Realizar sorteio"}</button></section></div>}
    {podeGerenciar && !confirmando && <section className="card"><h2>Gerenciar grupo</h2>{podeEditar ? <button className="btn btn-secondary" type="button" onClick={onEditar}>Editar grupo</button> : <p className="field-help edit-locked">As regras deste grupo não podem mais ser alteradas porque um participante já aceitou o convite.</p>}<button className="btn btn-danger" type="button" onClick={() => setConfirmando(true)}>Cancelar grupo</button></section>}
    {podeGerenciar && confirmando && <section className="card confirmation" role="dialog" aria-labelledby="titulo-cancelamento"><h2 id="titulo-cancelamento">Cancelar este grupo?</h2><p>O grupo será cancelado, mas não será excluído. Depois disso, não será possível editar ou cancelar novamente.</p><button className="btn btn-danger-solid" type="button" disabled={carregando} onClick={confirmarCancelamento}>{carregando ? "Cancelando..." : "Sim, cancelar grupo"}</button><button className="btn btn-secondary" type="button" disabled={carregando} onClick={() => setConfirmando(false)}>Voltar</button></section>}
  </AppShell>;
}
