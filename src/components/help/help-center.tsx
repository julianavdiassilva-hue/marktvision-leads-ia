"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import type { HelpGuide } from "@/lib/help";
import { Empty } from "@/components/ui";

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function HelpCenter({ guides }: { guides: HelpGuide[] }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(guides[0]?.id ?? null);
  const shown = useMemo(() => {
    const t = norm(q.trim());
    if (!t) return guides;
    return guides.filter((g) => norm([g.title, g.summary, ...g.steps, ...(g.tips ?? [])].join(" ")).includes(t));
  }, [q, guides]);

  return (
    <div className="space-y-4" data-testid="ajuda">
      <label className="relative block max-w-xl">
        <span className="sr-only">Buscar na ajuda</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="O que você quer fazer? Ex.: importar planilha, conectar WhatsApp"
          className="input pl-9"
        />
      </label>

      {shown.length === 0 ? (
        <Empty title="Nenhum passo a passo encontrado" description="Tente outra palavra, por exemplo: contato, campanha, conversa, CRM." />
      ) : (
        <ul className="space-y-3">
          {shown.map((g) => {
            const isOpen = open === g.id || q.trim() !== "";
            return (
              <li key={g.id} className="rounded-xl border border-line bg-white" data-testid={`ajuda-${g.id}`}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpen(open === g.id ? null : g.id)}
                  className="flex w-full items-start justify-between gap-3 px-5 py-4 text-left"
                >
                  <span>
                    <span className="block text-base font-semibold text-ink">{g.title}</span>
                    <span className="mt-0.5 block text-[15px] text-muted">{g.summary}</span>
                  </span>
                  <ChevronDown className={`mt-1 h-5 w-5 shrink-0 text-muted transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden />
                </button>
                {isOpen && (
                  <div className="border-t border-line px-5 pb-5 pt-4">
                    <ol className="space-y-2.5">
                      {g.steps.map((s, i) => (
                        <li key={i} className="flex gap-3 text-[15px] text-ink">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand text-xs font-semibold text-white">{i + 1}</span>
                          <span className="pt-0.5">{s}</span>
                        </li>
                      ))}
                    </ol>
                    {g.tips && g.tips.length > 0 && (
                      <div className="mt-4 rounded-lg bg-brand-50 px-4 py-3 text-[15px] text-ink">
                        <p className="font-semibold">Dicas</p>
                        <ul className="mt-1 list-disc space-y-1 pl-5">{g.tips.map((t, i) => <li key={i}>{t}</li>)}</ul>
                      </div>
                    )}
                    {g.href && <Link href={g.href} className="btn btn-primary mt-4">
                      Abrir {g.title}
                    </Link>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
