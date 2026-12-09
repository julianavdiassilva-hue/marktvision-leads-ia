/**
 * Ritmo dos disparos por QR Code (vários números em rodízio).
 * - Delay: tempo de espera entre uma mensagem e a próxima (qualquer número). Com 10 s, sai 1 mensagem a cada 10 s.
 * - Rodízio em blocos: envia `blockSize` mensagens pelo 1º número, troca para o 2º, envia mais `blockSize`, e assim por diante.
 */
export const DEFAULT_DELAY = { min: 20, max: 40 };
export const DELAY_LIMITS = { min: 3, max: 600 };
export const MAX_ROTATION_NUMBERS = 5; // principal + até 4 extras

export const DELAY_PRESETS = [
  { key: "seguro", label: "Mais seguro", min: 45, max: 90, hint: "Para números novos ou listas frias" },
  { key: "moderado", label: "Moderado", min: 20, max: 40, hint: "Recomendado para a maioria dos casos" },
  { key: "rapido", label: "Rápido", min: 8, max: 15, hint: "Só para números antigos e contatos que conhecem a empresa" },
] as const;

export const DEFAULT_BLOCK = 5;
export const BLOCK_LIMITS = { min: 1, max: 50 };
export const BLOCK_CHIPS = [1, 3, 5, 10, 20];

export type DispatchSettings = { extraConnectionIds: string[]; delayMin: number; delayMax: number; blockSize: number };

/** Lê as configurações gravadas na campanha (com padrões seguros). */
export function dispatchSettings(settings: Record<string, unknown> | null | undefined): DispatchSettings {
  const s = settings ?? {};
  const ids = Array.isArray(s.extraConnectionIds) ? (s.extraConnectionIds as unknown[]).filter((x): x is string => typeof x === "string") : [];
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const delayMin = Math.min(Math.max(num(s.delayMin, DEFAULT_DELAY.min), DELAY_LIMITS.min), DELAY_LIMITS.max);
  const delayMax = Math.min(Math.max(num(s.delayMax, DEFAULT_DELAY.max), delayMin), DELAY_LIMITS.max);
  const blockSize = Math.min(Math.max(Math.round(num(s.blockSize, DEFAULT_BLOCK)), BLOCK_LIMITS.min), BLOCK_LIMITS.max);
  return { extraConnectionIds: ids, delayMin, delayMax, blockSize };
}

/** Mensagens por hora no total (aproximado, pela média do delay). O número de chips não muda o total: muda quem envia. */
export const perHour = (min: number, max: number) => Math.round(3600 / ((min + max) / 2));

/**
 * Próximo número do rodízio em blocos. `state` = número em uso e quantas mensagens ele já enviou no bloco.
 * Se o número saiu da campanha (desconectado), segue para o próximo da lista.
 */
export function nextInRotation(connIds: string[], state: { conn?: string; n?: number } | null | undefined, blockSize: number) {
  const i = state?.conn ? connIds.indexOf(state.conn) : -1;
  if (i >= 0 && (state?.n ?? 0) < blockSize) return { conn: connIds[i], n: (state?.n ?? 0) + 1 };
  const next = connIds[(i + 1) % connIds.length]; // i = -1 → primeiro da lista
  return { conn: next, n: 1 };
}
