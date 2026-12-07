"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Users } from "lucide-react";
import { distributePendingAction } from "@/app/actions/conversations";

/** Aviso ao administrador: conversas não respondidas sem vendedor (e botão para distribuir agora). */
export function PendingBanner({ unassigned, sellers }: { unassigned: number; sellers: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!unassigned && sellers > 0 && !msg) return null;
  return (
    <div className="mb-3 space-y-2" data-testid="pendentes">
      {sellers === 0 && (
        <p className="rounded-lg bg-warning-light px-3 py-2 text-[14.5px] font-medium text-warning">
          Nenhum vendedor ativo nesta empresa: as conversas ficam sem responsável. Ative ou cadastre vendedores em{" "}
          <Link href="/equipe" className="underline">Equipe Comercial</Link> — as conversas pendentes são distribuídas automaticamente em seguida.
        </p>
      )}
      {unassigned > 0 && sellers > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand/30 bg-brand-50 px-3 py-2">
          <span className="text-[14.5px]"><b>{unassigned}</b> conversa(s) não respondida(s) sem vendedor.</span>
          <button className="btn btn-primary btn-sm" disabled={pending}
            onClick={() => start(async () => { const r = await distributePendingAction(); setMsg(r.ok ? { ok: true, text: r.message ?? "Concluído." } : { ok: false, text: r.error }); router.refresh(); })}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Users className="h-4 w-4" />}Distribuir entre os vendedores
          </button>
        </div>
      )}
      {msg && <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-[14px] font-medium text-brand-dark" : "text-[14px] font-medium text-danger"}>{msg.text}</p>}
    </div>
  );
}
