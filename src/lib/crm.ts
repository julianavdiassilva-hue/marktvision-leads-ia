/** Definições do CRM compartilhadas entre servidor e tela (sem acesso ao banco). */

export type Priority = "low" | "normal" | "high";
export const PRIORITY_LABEL: Record<Priority, string> = { high: "Alta", normal: "Normal", low: "Baixa" };

/** Situação do atendimento no cartão. */
export type Health = "late" | "due" | "new" | "ok";
export const HEALTH_LABEL: Record<Health, string> = {
  ok: "Atendimento em dia", due: "Retorno próximo do vencimento", late: "Atendimento atrasado", new: "Atendimento não iniciado",
};

/** Campos que podem aparecer nos cartões (configurável por funil). */
export const CARD_FIELDS = [
  { key: "phone", label: "Telefone" }, { key: "product", label: "Produto ou serviço" }, { key: "value", label: "Valor" },
  { key: "source", label: "Origem do lead" }, { key: "owner", label: "Vendedor responsável" }, { key: "created", label: "Data de entrada" },
  { key: "stage_time", label: "Tempo na etapa" }, { key: "last_interaction", label: "Última interação" },
  { key: "next_follow_up", label: "Próximo atendimento" }, { key: "priority", label: "Prioridade" },
] as const;
export type CardField = (typeof CARD_FIELDS)[number]["key"];
export const DEFAULT_CARD_FIELDS: CardField[] = CARD_FIELDS.map((f) => f.key);

/** Regras de automação comercial (por empresa). */
export type CrmAutomation = {
  newLeadMinutes: number; staleDays: number; followupReminderMinutes: number;
  notifyNewLead: boolean; notifyOverdue: boolean; notifyStale: boolean; notifySla: boolean; notifyManager: boolean;
};
export const DEFAULT_AUTOMATION: CrmAutomation = {
  newLeadMinutes: 30, staleDays: 5, followupReminderMinutes: 60,
  notifyNewLead: true, notifyOverdue: true, notifyStale: true, notifySla: true, notifyManager: true,
};

/** Filtros do CRM (mesmos nomes na URL, preservados entre Kanban, Lista, Agenda e Dashboard). */
export type CrmFilters = {
  funil?: string; q?: string; empresa?: string; vendedor?: string; de?: string; ate?: string; origem?: string;
  campanha?: string; produto?: string; etapa?: string; prioridade?: string; atrasados?: string; parados?: string;
};
export const FILTER_KEYS: (keyof CrmFilters)[] = ["funil", "q", "empresa", "vendedor", "de", "ate", "origem", "campanha", "produto", "etapa", "prioridade", "atrasados", "parados"];

export function pickFilters(sp: Record<string, string | string[] | undefined>): CrmFilters {
  const f: CrmFilters = {};
  for (const k of FILTER_KEYS) { const v = sp[k]; const s = Array.isArray(v) ? v[0] : v; if (s && s.trim()) f[k] = s.trim().slice(0, 120); }
  return f;
}
export const filtersQuery = (f: CrmFilters, extra: Record<string, string | undefined> = {}) => {
  const p = new URLSearchParams();
  for (const k of FILTER_KEYS) if (f[k]) p.set(k, f[k]!);
  for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
  return p.toString();
};
export const activeFilterCount = (f: CrmFilters) => FILTER_KEYS.filter((k) => k !== "funil" && f[k]).length;
