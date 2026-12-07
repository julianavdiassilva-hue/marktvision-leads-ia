/** Fuso horário da operação: dias de relatórios, indicadores e filtros de período seguem o horário local (não UTC). */
export const APP_TZ = /^[A-Za-z_]+\/[A-Za-z_\/]+$/.test(process.env.APP_TIMEZONE ?? "") ? process.env.APP_TIMEZONE! : "America/Belem";

/** Data local (AAAA-MM-DD) no fuso da operação. */
export function localDate(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: APP_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
/** Soma dias a uma data AAAA-MM-DD. */
export function addDays(day: string, n: number): string {
  const x = new Date(`${day}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10);
}
