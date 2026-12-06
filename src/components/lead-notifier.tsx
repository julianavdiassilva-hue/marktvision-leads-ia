"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BellRing, X } from "lucide-react";

type Notice = { id: string; reason: string; conversation_id: string; contact_name: string; seller_name: string; preview: string | null; mine: boolean };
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
 * Avisos de leads: vendedor recebe a caixa quando um lead chega para ele;
 * administrador recebe a cada distribuição (com som). Dados reais de /api/notificacoes.
 */
export function LeadNotifier({ admin }: { admin: boolean }) {
  const router = useRouter();
  const [items, setItems] = useState<Notice[]>([]);
  const cursor = useRef<number | null>(null);
  const chime = useChime();

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const q = cursor.current == null ? "" : `?apos=${cursor.current}`;
        const r = await fetch(`/api/notificacoes${q}`, { cache: "no-store" });
        if (r.ok) {
          const data = (await r.json()) as { last: number; items: Notice[] };
          if (alive && cursor.current != null && data.items.length) {
            setItems((cur) => [...data.items.reverse(), ...cur].slice(0, 5));
            if (admin) chime();
            for (const n of data.items) setTimeout(() => setItems((cur) => cur.filter((x) => x.id !== n.id)), SHOW_MS);
          }
          if (data.items.length) cursor.current = Math.max(...data.items.map((n) => Number(n.id)));
          else if (typeof data.last === "number") cursor.current = Math.max(cursor.current ?? 0, data.last);
        }
      } catch { /* sem conexão: tenta de novo */ }
      if (alive) timer = setTimeout(tick, document.hidden ? POLL_MS * 2 : POLL_MS);
    };
    void tick();
    return () => { alive = false; clearTimeout(timer); };
  }, [admin, chime]);

  if (!items.length) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 flex w-[340px] max-w-[calc(100vw-2rem)] flex-col gap-2" role="status" aria-live="polite">
      {items.map((n) => {
        const title = n.mine ? "Novo lead para você" : `Lead distribuído para ${n.seller_name}`;
        return (
          <div key={n.id} data-testid="lead-notice" className="panel flex gap-3 border-l-4 border-l-brand p-3.5 shadow-lg">
            <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-brand" />
            <button className="min-w-0 flex-1 text-left" onClick={() => { setItems((c) => c.filter((x) => x.id !== n.id)); router.push(`/conversas?f=all&c=${n.conversation_id}`); }}>
              <p className="text-[13px] font-semibold text-brand-dark">{title}</p>
              <p className="truncate text-[15px] font-bold text-ink">{n.contact_name}</p>
              {n.preview && <p className="line-clamp-2 text-[14px] text-muted">{n.preview}</p>}
              <p className="mt-1 text-[12.5px] font-semibold text-brand-dark">Abrir conversa →</p>
            </button>
            <button aria-label="Fechar aviso" className="self-start rounded p-1 text-muted hover:text-ink" onClick={() => setItems((c) => c.filter((x) => x.id !== n.id))}><X className="h-4 w-4" /></button>
          </div>
        );
      })}
    </div>
  );
}
