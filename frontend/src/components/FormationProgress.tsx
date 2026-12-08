interface FormationProgressProps {
  quantidadeAtual: number;
  limite: number;
  vagasDisponiveis: number;
  mostrarVagasVisuais: boolean;
}

const limitar = (valor: number, minimo: number, maximo: number) => Math.min(Math.max(Number.isFinite(valor) ? valor : minimo, minimo), maximo);

function mensagemVagas(vagas: number) {
  if (vagas === 0) return "Grupo completo!";
  if (vagas === 1) return "Falta apenas 1 participante.";
  if (vagas === 2) return "Faltam apenas 2 participantes.";
  return `Faltam ${vagas} participantes.`;
}

export function FormationProgress({ quantidadeAtual, limite, vagasDisponiveis, mostrarVagasVisuais }: FormationProgressProps) {
  const limiteSeguro = Math.max(1, Number.isFinite(limite) ? Math.trunc(limite) : 1);
  const quantidadeSegura = limitar(Math.trunc(quantidadeAtual), 0, limiteSeguro);
  const vagasSeguras = limitar(Math.trunc(vagasDisponiveis), 0, limiteSeguro);
  const completa = vagasSeguras === 0;

  return <section className={`formation-progress${completa ? " formation-progress-complete" : ""}`} aria-label="Formação do grupo">
    <div className="formation-progress-heading"><strong>Formação do grupo</strong><span>{quantidadeSegura} de {limiteSeguro}</span></div>
    <progress value={quantidadeSegura} max={limiteSeguro} aria-label={`Formação do grupo: ${quantidadeSegura} de ${limiteSeguro} participantes`}>{quantidadeSegura} de {limiteSeguro} participantes</progress>
    {mostrarVagasVisuais && <div className="formation-slots" aria-hidden="true">
      {Array.from({ length: limiteSeguro }, (_, indice) => <span className={indice < quantidadeSegura ? "occupied" : "available"} key={indice} />)}
    </div>}
    <p className="formation-progress-message">{mensagemVagas(vagasSeguras)}</p>
  </section>;
}
