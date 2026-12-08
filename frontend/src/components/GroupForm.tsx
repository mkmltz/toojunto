import { FormEvent, useEffect, useState } from "react";
import type { GrupoFormularioDados, SimulacaoCompensacao } from "../types/groups";

interface GroupFormProps {
  carregando: boolean;
  dadosIniciais?: GrupoFormularioDados;
  textoBotao: string;
  textoCarregando: string;
  onEnviar: (dados: GrupoFormularioDados) => Promise<void>;
  onSimularCompensacao?: (dados: Pick<GrupoFormularioDados, "valor_cota" | "quantidade_participantes">) => Promise<SimulacaoCompensacao>;
}

const DADOS_INICIAIS: GrupoFormularioDados = { nome: "", valor_cota: "", quantidade_participantes: 2, data_inicio: "" };
const MAXIMO_PARTICIPANTES = 12;
const MAXIMO_VALOR_COTA = 1000;
const hoje = new Date();
const DATA_MINIMA = [hoje.getFullYear(), String(hoje.getMonth() + 1).padStart(2, "0"), String(hoje.getDate()).padStart(2, "0")].join("-");
const formatarValor = (valor: string) => Number(valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function GroupForm({ carregando, dadosIniciais = DADOS_INICIAIS, textoBotao, textoCarregando, onEnviar, onSimularCompensacao }: GroupFormProps) {
  const [dados, setDados] = useState<GrupoFormularioDados>(dadosIniciais);
  const [erro, setErro] = useState("");
  const [simulacao, setSimulacao] = useState<SimulacaoCompensacao | null>(null);
  const [carregandoSimulacao, setCarregandoSimulacao] = useState(false);
  const [erroSimulacao, setErroSimulacao] = useState("");
  const valorPremio = Number(dados.valor_cota) * dados.quantidade_participantes;
  const valorPremioFormatado = Number.isFinite(valorPremio) ? valorPremio.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "R$ 0,00";

  useEffect(() => {
    if (!onSimularCompensacao) return;
    const valor = Number(dados.valor_cota);
    if (!Number.isFinite(valor) || valor <= 0 || valor > MAXIMO_VALOR_COTA || dados.quantidade_participantes < 2 || dados.quantidade_participantes > MAXIMO_PARTICIPANTES) {
      setSimulacao(null);
      setErroSimulacao("");
      setCarregandoSimulacao(false);
      return;
    }
    let descartada = false;
    setSimulacao(null);
    setCarregandoSimulacao(true);
    setErroSimulacao("");
    const temporizador = window.setTimeout(async () => {
      try {
        const resposta = await onSimularCompensacao({ valor_cota: dados.valor_cota, quantidade_participantes: dados.quantidade_participantes });
        if (!descartada) setSimulacao(resposta);
      } catch {
        if (!descartada) {
          setSimulacao(null);
          setErroSimulacao("Não foi possível calcular a previsão agora. Tente novamente.");
        }
      } finally {
        if (!descartada) setCarregandoSimulacao(false);
      }
    }, 300);
    return () => { descartada = true; window.clearTimeout(temporizador); };
  }, [dados.quantidade_participantes, dados.valor_cota, onSimularCompensacao]);

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    setErro("");
    if (dados.quantidade_participantes > MAXIMO_PARTICIPANTES) { setErro("Máximo de 12 participantes."); return; }
    if (Number(dados.valor_cota) > MAXIMO_VALOR_COTA) { setErro("O valor da cota deve ser de no máximo R$ 1.000,00."); return; }
    try { await onEnviar({ ...dados, nome: dados.nome.trim() }); }
    catch (error) { setErro(error instanceof Error ? error.message : "Não foi possível salvar o grupo."); }
  }

  const ultimoCiclo = simulacao?.quantidade_ciclos ?? dados.quantidade_participantes;
  const ciclosAnteriores = ultimoCiclo - 1;
  return <form className="card" onSubmit={enviar}>
    {erro && <p className="alert error" role="alert">{erro}</p>}
    <label htmlFor="grupo-nome">Nome do grupo *</label><input id="grupo-nome" value={dados.nome} onChange={(evento) => setDados({ ...dados, nome: evento.target.value })} placeholder="Ex.: Grupo dos Amigos" required minLength={2} maxLength={120} />
    <label htmlFor="grupo-valor">Valor por ciclo (R$) *</label><input id="grupo-valor" type="number" inputMode="decimal" value={dados.valor_cota} onChange={(evento) => setDados({ ...dados, valor_cota: evento.target.value })} placeholder="200,00" required min="0.01" max={MAXIMO_VALOR_COTA} step="0.01" aria-describedby="grupo-valor-ajuda" />
    <p id="grupo-valor-ajuda" className="field-help">Valor máximo da cota: R$ 1.000,00.</p>
    <label htmlFor="grupo-participantes">Quantidade de participantes *</label><input id="grupo-participantes" type="number" inputMode="numeric" value={dados.quantidade_participantes} onChange={(evento) => setDados({ ...dados, quantidade_participantes: Number(evento.target.value) })} onInvalid={() => { if (dados.quantidade_participantes > MAXIMO_PARTICIPANTES) setErro("Máximo de 12 participantes."); }} required min="2" max={MAXIMO_PARTICIPANTES} step="1" aria-describedby="grupo-participantes-ajuda" />
    <p id="grupo-participantes-ajuda" className="field-help">Você já conta como uma pessoa do grupo. Máximo de 12 participantes.</p>
    <label htmlFor="grupo-ciclos">Quantidade de ciclos</label><input id="grupo-ciclos" className="calculated-input" type="number" value={dados.quantidade_participantes} readOnly aria-describedby="grupo-ciclos-ajuda" />
    <p id="grupo-ciclos-ajuda" className="field-help">Calculada automaticamente pelo número de participantes.</p>
    {!onSimularCompensacao && <div className="calculated-value"><span>Valor do prêmio</span><output aria-live="polite">{valorPremioFormatado}</output></div>}
    {onSimularCompensacao && carregandoSimulacao && <p className="field-help" role="status">Calculando previsão do último ciclo...</p>}
    {onSimularCompensacao && erroSimulacao && <p className="alert error" role="alert">{erroSimulacao}</p>}
    {onSimularCompensacao && simulacao && <section className="compensation-summary compensation-simulation" aria-labelledby="titulo-simulacao-compensacao"><h2 id="titulo-simulacao-compensacao">Como ficam as cotas e os prêmios</h2><p>Durante os {ciclosAnteriores} primeiros ciclos, a cota permanece em {formatarValor(simulacao.valor_cota)}. Somente no {ultimoCiclo}º ciclo será aplicada a compensação de 6% ao ano pela espera do último contemplado.</p><dl><div><dt>Cota por ciclo (1 a {ciclosAnteriores})</dt><dd>{formatarValor(simulacao.valor_cota)}</dd></div><div><dt>Cota do ciclo {ultimoCiclo}</dt><dd>{formatarValor(simulacao.valor_cota_ultimo_ciclo)}</dd></div><div><dt>Valor do prêmio (1 a {ciclosAnteriores})</dt><dd>{formatarValor(simulacao.valor_premio)}</dd></div><div><dt>Valor do prêmio no ciclo {ultimoCiclo}</dt><dd>{formatarValor(simulacao.total_previsto_ultimo_contemplado)}</dd></div></dl><p className="field-help">Em todos os ciclos, quem recebe o prêmio não precisa pagar sua própria cota. No último ciclo, o prêmio terá um valor adicional como compensação pela espera.</p></section>}
    <label htmlFor="grupo-data">Data de início *</label><input id="grupo-data" type="date" value={dados.data_inicio} onChange={(evento) => setDados({ ...dados, data_inicio: evento.target.value })} required min={DATA_MINIMA} />
    <button className="btn btn-primary" type="submit" disabled={carregando}>{carregando ? textoCarregando : textoBotao}</button>
  </form>;
}
