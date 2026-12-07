"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlarmClock, Bell, BellRing, X } from "lucide-react";
import clsx from "clsx";

type LeadNotice = { id: string; reason: string; conversation_id: string; contact_name: string; seller_name: string; preview: string | null; mine: boolean };
type Alert = { id: string; kind: string; title: string; body: string | null; link: string | null; created_at: string; read_at: string | null };
type Toast = { key: string; title: string; name?: string; body: string | null; href: string; alert?: boolean };
const POLL_MS = 8000;
const SHOW_MS = 30000;

/** Sonzinho curto (dois tons) gerado no navegador — sem arquivo de áudio. */
function useChime() {
  const ctxRef = useRef<AudioContext | null>(null);
  useEffect(() => {
    // navegadores só liberam som depois de um clique/tecla na página
    const unlock = () => {
      try { ctxRef.current ??= new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)(); void ctxRef.current.resume(); } catch { /* sem som */ }
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => { window.removeEventListener("pointerdown", unlock); window.removeEventListener("keydown", unlock); };
  }, []);
  return useCallback(() => {
    const ac = ctxRef.current;
    if (!ac || ac.state !== "running") return;
    [[880, 0], [1320, 0.16]].forEach(([freq, at]) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = "sine"; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, ac.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.18, ac.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + at + 0.28);
      o.connect(g).connect(ac.destination); o.start(ac.currentTime + at); o.stop(ac.currentTime + at + 0.3);
    });
  }, []);
}

/**
 * Avisos em tempo real: leads distribuídos (vendedor ao receber; administrador a cada distribuição, com som)
 * e alertas das automações do CRM (retorno atrasado, lead sem atendimento, negociação parada, gargalos).
 */
export function LeadNotifier({ admin, onUnread }: { admin: boolean; onUnread?: (n: number) => void }) {
  const router = useRouter();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const cursor = useRef<number | null>(null);
  const alertCursor = useRef<number | null>(null);
  const chime = useChime();
  const unreadCb = useRef(onUnread);
  unreadCb.current = onUnread;

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const push = (items: Toast[]) => {
      setToasts((cur) => [...items, ...cur].slice(0, 5));
      for (const t of items) setTimeout(() => setToasts((cur) => cur.filter((x) => x.key !== t.key)), SHOW_MS);
    };
    const tick = async () => {
      try {
        const q = new URLSearchParams();
        if (cursor.current != null) q.set("apos", String(cursor.current));
        if (alertCursor.current != null) q.set("alertas_apos", String(alertCursor.current));
        const r = await fetch(`/api/notificacoes?${q}`, { cache: "no-store" });
        if (r.ok && alive) {
          const data = (await r.json()) as { last: number; items: LeadNotice[]; alerts: { last: number; unread: number; items: Alert[] } };
          const fresh: Toast[] = [];
          if (cursor.current != null) for (const n of [...data.items].reverse())
            fresh.push({ key: `l${n.id}`, title: n.mine ? "Novo lead para você" : `Lead distribuído para ${n.seller_name}`, name: n.contact_name, body: n.preview, href: `/conversas?f=all&c=${n.conversation_id}` });
          if (alertCursor.current != null) for (const a of [...data.alerts.items].reverse())
            fresh.push({ key: `a${a.id}`, title: a.title, body: a.body, href: a.link ?? "/crm", alert: true });
          if (fresh.length) { push(fresh); if (admin || fresh.some((t) => t.alert)) chime(); }
          cursor.current = Math.max(cursor.current ?? 0, data.last ?? 0, ...data.items.map((n) => Number(n.id)));
          alertCursor.current = Math.max(alertCursor.current ?? 0, data.alerts?.last ?? 0);
          unreadCb.current?.(data.alerts?.unread ?? 0);
        }
      } catch { /* sem conexão: tenta de novo */ }
      if (alive) timer = setTimeout(tick, document.hidden ? POLL_MS * 2 : POLL_MS);
    };
    void tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [admin, chime]);

  if (!toasts.length) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 flex w-[340px] max-w-[calc(100vw-2rem)] flex-col gap-2" role="status" aria-live="polite">
      {toasts.map((n) => {
        const Icon = n.alert ? AlarmClock : BellRing;
        return (
          <div key={n.key} data-testid={n.alert ? "crm-alert" : "lead-notice"} className={clsx("panel flex gap-3 border-l-4 p-3.5 shadow-lg", n.alert ? "border-l-warning" : "border-l-brand")}>
            <Icon className={clsx("mt-0.5 h-5 w-5 shrink-0", n.alert ? "text-warning" : "text-brand")} />
            <button className="min-w-0 flex-1 text-left" onClick={() => { setToasts((c) => c.filter((x) => x.key !== n.key)); router.push(n.href); }}>
              <p className={clsx("text-[13px] font-semibold", n.alert ? "text-warning" : "text-brand-dark")}>{n.title}</p>
              {n.name && <p className="truncate text-[15px] font-bold text-ink">{n.name}</p>}
              {n.body && <p className="line-clamp-2 text-[14px] text-muted">{n.body}</p>}
              <p className="mt-1 text-[12.5px] font-semibold text-brand-dark">{n.alert ? "Abrir negociação →" : "Abrir conversa →"}</p>
            </button>
            <button aria-label="Fechar aviso" className="self-start rounded p-1 text-muted hover:text-ink" onClick={() => setToasts((c) => c.filter((x) => x.key !== n.key))}><X className="h-4 w-4" /></button>
          </div>
        );
      })}
    </div>
  );
}

/** Sino de alertas do cabeçalho: lista dos alertas do CRM com "marcar como lido". */
export function NotificationBell({ unread }: { unread: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Alert[] | null>(null);
  const [count, setCount] = useState(unread);
  useEffect(() => setCount(unread), [unread]);
  const load = async () => {
    const r = await fetch("/api/notificacoes?central=1", { cache: "no-store" }).catch(() => null);
    if (r?.ok) { const d = (await r.json()) as { items: Alert[]; unread: number }; setItems(d.items); setCount(d.unread); }
  };
  const read = async (body: { id?: string; todos?: boolean }) => {
    await fetch("/api/notificacoes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    void load();
  };
  return (
    <div className="relative">
      <button aria-label={`Alertas${count ? ` (${count} não lidos)` : ""}`} onClick={() => { setOpen(!open); if (!open) void load(); }}
        className="relative rounded-lg p-2 text-muted hover:bg-surface hover:text-ink">
        <Bell className="h-5 w-5" />
        {count > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-[11px] font-bold text-white">{count > 99 ? "99+" : count}</span>}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="panel absolute right-0 top-11 z-40 w-[380px] max-w-[calc(100vw-2rem)] shadow-xl" role="dialog" aria-label="Alertas">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <p className="text-[15px] font-bold">Alertas</p>
              {count > 0 && <button className="text-[13px] font-semibold text-brand-dark hover:underline" onClick={() => read({ todos: true })}>Marcar todos como lidos</button>}
            </div>
            <ul className="max-h-[420px] overflow-y-auto">
              {items === null && <li className="p-4 text-center text-[14px] text-muted">Carregando…</li>}
              {items?.length === 0 && <li className="p-6 text-center text-[14px] text-muted">Nenhum alerta. As automações do CRM avisam aqui sobre retornos, leads sem atendimento e negociações paradas.</li>}
              {items?.map((a) => (
                <li key={a.id}>
                  <button onClick={() => { setOpen(false); void read({ id: a.id }); router.push(a.link ?? "/crm"); }}
                    className={clsx("flex w-full gap-3 border-b border-line/70 px-4 py-3 text-left hover:bg-surface", !a.read_at && "bg-brand-50")}>
                    <span className={clsx("mt-1.5 h-2 w-2 shrink-0 rounded-full", a.read_at ? "bg-line" : "bg-brand")} />
                    <span className="min-w-0"><span className="block text-[14px] font-semibold text-ink">{a.title}</span>
                      {a.body && <span className="block text-[13px] text-muted">{a.body}</span>}
                      <span className="block text-[12px] text-muted">{new Date(a.created_at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
