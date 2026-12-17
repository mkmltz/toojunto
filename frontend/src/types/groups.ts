export interface GrupoCriacaoDados {
  nome: string;
  valor_cota: string;
  quantidade_participantes: number;
  quantidade_ciclos: number;
  data_inicio: string;
}

export interface GrupoFormularioDados {
  nome: string;
  valor_cota: string;
  quantidade_participantes: number;
  data_inicio: string;
}

export type GrupoAtualizacaoDados = GrupoFormularioDados;
export type PapelGrupo = "GESTOR" | "PARTICIPANTE";

export interface Grupo {
  id: number;
  nome: string;
  gestor_id: number;
  valor_cota: string;
  valor_premio: string;
  quantidade_participantes: number;
  quantidade_ciclos: number;
  compensacao_modelo?: "MODELO_B" | "SEM_COMPENSACAO" | string;
  compensacao_taxa_anual?: string | null;
  compensacao_total?: string;
  valor_previsto_pagador_ultimo_ciclo?: string;
  total_previsto_ultimo_contemplado?: string;
  total_efetivamente_transferido_ultimo_ciclo?: string;
  valor_cota_ultimo_ciclo?: string;
  compensacao_somente_ultimo_ciclo?: boolean;
  data_inicio: string;
  status: "RASCUNHO" | string;
  created_at: string;
}

export interface SimulacaoCompensacao {
  valor_cota: string;
  quantidade_participantes: number;
  quantidade_ciclos: number;
  compensacao_modelo: "MODELO_B";
  compensacao_taxa_anual: string;
  compensacao_total: string;
  valor_cota_ultimo_ciclo: string;
  valor_previsto_pagador_ultimo_ciclo: string;
  valor_premio: string;
  total_previsto_ultimo_contemplado: string;
  total_efetivamente_transferido_ultimo_ciclo: string;
  compensacao_somente_ultimo_ciclo: boolean;
}

export interface GrupoComPapel extends Grupo {
  papel: PapelGrupo;
  gestor_nome: string;
}

export interface GrupoLista extends GrupoComPapel {
  vagas_disponiveis: number;
  ciclo_atual?: number | null;
  data_prevista_recebimento?: string | null;
  situacao_recebimento?: SituacaoCiclo | null;
  valor_obrigacao_atual?: string | null;
  prazo_obrigacao_atual?: string | null;
  dias_ate_prazo_obrigacao_atual?: number | null;
  alerta_prazo_obrigacao_atual?: boolean | null;
  situacao_obrigacao_atual?: SituacaoObrigacao | null;
  status_registro_obrigacao_atual?: string | null;
}

export interface IntegranteGrupo {
  nome: string;
  papel: PapelGrupo;
}

export interface FormacaoGrupo {
  quantidade_atual: number;
  limite: number;
  vagas_disponiveis: number;
  participantes: IntegranteGrupo[];
}

export interface GrupoDetalhe extends GrupoComPapel {
  formacao: FormacaoGrupo;
  ordem_recebimento?: {
    posicao: number;
    nome: string;
    papel: PapelGrupo;
    data_prevista: string;
  }[];
}

export type SituacaoCiclo = "ATUAL" | "PROXIMO" | "CONCLUIDO";

export interface ProgressoGrupo {
  ciclo_atual: number;
  total_ciclos: number;
  contemplado_ciclo_atual: string;
  data_prevista_ciclo_atual: string;
  grupo_concluido?: boolean;
  ciclos: {
    numero_ciclo: number;
    nome: string;
    papel: PapelGrupo;
    data_prevista: string;
    situacao: SituacaoCiclo;
  }[];
}

export type SituacaoObrigacao = "PENDENTE" | "AGUARDANDO_CONFIRMACAO" | "ATRASADO" | "CONFIRMADO" | "REJEITADO";

export interface ObrigacaoPagamento {
  grupo_id: number;
  numero_ciclo: number;
  pagador_id: number;
  pagador_usuario_id: number;
  pagamento_id?: number | null;
  pode_avaliar?: boolean;
  pagador_nome: string;
  recebedor_id: number;
  recebedor_nome: string;
  chave_pix_recebedor: string | null;
  valor: string;
  data_prevista: string;
  prazo_pagamento: string;
  dias_ate_data_prevista: number;
  dias_ate_prazo: number;
  alerta_prazo: boolean;
  situacao: SituacaoObrigacao;
  status_registro: string | null;
  declarado_em: string | null;
}

export interface ConviteGrupo {
  id: number;
  group_id: number;
  token: string;
  invite_path: string;
  created_at: string;
}
