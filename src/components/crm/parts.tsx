"use client";
import clsx from "clsx";
import { Flag } from "lucide-react";
import { HEALTH_LABEL, PRIORITY_LABEL, type Health, type Priority } from "@/lib/crm";

export const HEALTH_COLOR: Record<Health, string> = { ok: "#16A34A", due: "#EAB308", late: "#DC2626", new: "#94A3B8" };

export function initials(name: string | null | undefined) {
  return (name ?? "?").split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "?";
}

/** Avatar com iniciais (cor estável por pessoa). */
export function Avatar({ name, size = 24 }: { name: string | null | undefined; size?: number }) {
  const palette = ["#0EA5E9", "#7C3AED", "#F97316", "#16A34A", "#DB2777", "#2563EB", "#CA8A04", "#0D9488"];
  const h = [...(name ?? "")].reduce((a, c) => a + c.charCodeAt(0), 0) % palette.length;
  return (
    <span title={name ?? "Sem responsável"} aria-label={name ?? "Sem responsável"}
      className="grid shrink-0 place-items-center rounded-full font-bold text-white"
      style={{ width: size, height: size, fontSize: Math.max(9, size * 0.4), background: name ? palette[h] : "#CBD5E1" }}>
      {name ? initials(name) : "–"}
    </span>
  );
}

export function HealthDot({ health, className }: { health: Health | null; className?: string }) {
  if (!health) return null;
  return <span title={HEALTH_LABEL[health]} aria-label={HEALTH_LABEL[health]} className={clsx("inline-block h-2.5 w-2.5 shrink-0 rounded-full", className)} style={{ background: HEALTH_COLOR[health] }} />;
}

export function PriorityFlag({ priority, withLabel }: { priority: Priority; withLabel?: boolean }) {
  if (priority === "normal" && !withLabel) return null;
  const color = priority === "high" ? "#DC2626" : priority === "low" ? "#94A3B8" : "#64748B";
  return (
    <span title={`Prioridade ${PRIORITY_LABEL[priority].toLowerCase()}`} className="inline-flex items-center gap-1 text-[12px] font-semibold" style={{ color }}>
      <Flag className="h-3.5 w-3.5" fill={priority === "high" ? color : "none"} />{withLabel && PRIORITY_LABEL[priority]}
    </span>
  );
}

/** "há 5 min", "há 3 h", "há 2 d". */
export function ago(d: string | null | undefined, now = Date.now()) {
  if (!d) return "—";
  const m = Math.max(0, Math.round((now - new Date(d).getTime()) / 60000));
  if (m < 60) return `há ${m} min`;
  if (m < 1440) return `há ${Math.floor(m / 60)} h`;
  return `há ${Math.floor(m / 1440)} d`;
}
/** Duração curta: "45 min", "3 h", "2 d". */
export function dur(d: string | null | undefined, now = Date.now()) {
  if (!d) return "—";
  const m = Math.max(0, Math.round((now - new Date(d).getTime()) / 60000));
  return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} d`;
}
/** Data/hora curta do próximo atendimento: "hoje 14:30", "amanhã 09:00", "12/12 10:00". */
export function when(d: string | null | undefined, now = new Date()) {
  if (!d) return "—";
  const x = new Date(d);
  const hm = x.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const day = (a: Date) => a.toLocaleDateString("pt-BR");
  const tomorrow = new Date(now.getTime() + 86400000);
  if (day(x) === day(now)) return `hoje ${hm}`;
  if (day(x) === day(tomorrow)) return `amanhã ${hm}`;
  return `${x.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} ${hm}`;
}
export const moneyShort = (v: string | number | null | undefined) => {
  const n = Number(v ?? 0);
  if (n >= 1_000_000) return `R$ ${(n / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`;
  if (n >= 10_000) return `R$ ${(n / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`;
  return n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
};
/** valor para campos de data/hora local (input datetime-local). */
export const toLocalInput = (d: string | Date | null | undefined) => {
  if (!d) return "";
  const x = new Date(d);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(x.getHours())}:${p(x.getMinutes())}`;
};
