export interface ConvitePublico {
  group_name: string;
  manager_name: string;
  quota_value: string;
  valor_premio: string;
  participant_limit: number;
  quantidade_ciclos: number;
  available_slots: number;
  start_date: string;
  compensacao_modelo: "MODELO_B" | "SEM_COMPENSACAO" | string;
  compensacao_taxa_anual: string | null;
  compensacao_total: string;
  valor_cota_ultimo_ciclo: string;
  total_previsto_ultimo_contemplado: string;
  compensacao_somente_ultimo_ciclo: boolean;
}

export interface AceiteConvite {
  group_id: number;
  participant_id: number;
  status: string;
}

export interface RecusaConvite {
  group_id: number;
  status: "RECUSADO";
}
