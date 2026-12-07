/**
 * Ritmo dos disparos por QR Code (vários números em rodízio).
 * O intervalo vale POR NÚMERO: com 3 números e intervalo de 30 s, sai uma mensagem a cada ~10 s
 * no total, mas cada número envia no máximo uma a cada 30 s.
 */
export const DEFAULT_DELAY = { min: 20, max: 40 };
export const DELAY_LIMITS = { min: 3, max: 600 };
export const MAX_ROTATION_NUMBERS = 5; // principal + até 4 extras

export const DELAY_PRESETS = [
  { key: "seguro", label: "Mais seguro", min: 45, max: 90, hint: "Para números novos ou listas frias" },
  { key: "moderado", label: "Moderado", min: 20, max: 40, hint: "Recomendado para a maioria dos casos" },
  { key: "rapido", label: "Rápido", min: 8, max: 15, hint: "Só para números antigos e contatos que conhecem a empresa" },
] as const;

export type DispatchSettings = { extraConnectionIds: string[]; delayMin: number; delayMax: number };

/** Lê as configurações gravadas na campanha (com padrões seguros). */
export function dispatchSettings(settings: Record<string, unknown> | null | undefined): DispatchSettings {
  const s = settings ?? {};
  const ids = Array.isArray(s.extraConnectionIds) ? (s.extraConnectionIds as unknown[]).filter((x): x is string => typeof x === "string") : [];
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const delayMin = Math.min(Math.max(num(s.delayMin, DEFAULT_DELAY.min), DELAY_LIMITS.min), DELAY_LIMITS.max);
  const delayMax = Math.min(Math.max(num(s.delayMax, DEFAULT_DELAY.max), delayMin), DELAY_LIMITS.max);
  return { extraConnectionIds: ids, delayMin, delayMax };
}

/** Mensagens por hora no total com N números (aproximado, pela média do intervalo). */
export const perHour = (numbers: number, min: number, max: number) => Math.round((3600 / ((min + max) / 2)) * Math.max(1, numbers));
