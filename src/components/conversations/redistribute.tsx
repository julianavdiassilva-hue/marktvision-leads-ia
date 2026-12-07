"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Shuffle } from "lucide-react";
import { redistributeAction } from "@/app/actions/conversations";

/** Administrador: passa as conversas do vendedor filtrado para outro vendedor ou em rodízio entre os demais. */
export function RedistributePanel({ from, team }: { from: { id: string; name: string }; team: { id: string; name: string; role: string }[] }) {
  const router = useRouter();
  const [to, setTo] = useState("rodizio");
  const [scope, setScope] = useState<"pendentes" | "abertas">("abertas");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const others = team.filter((t) => t.id !== from.id);
  const run = () => {
    const dest = to === "rodizio" ? "em rodízio entre os outros vendedores" : `para ${others.find((t) => t.id === to)?.name}`;
    if (!window.confirm(`Passar ${scope === "pendentes" ? "as conversas aguardando resposta" : "todas as conversas abertas"} de ${from.name} ${dest}? Os contatos e negociações abertas acompanham a conversa.`)) return;
    setMsg(null);
    start(async () => {
      const r = await redistributeAction(from.id, to, scope);
      setMsg(r.ok ? { ok: true, text: r.message ?? "Concluído." } : { ok: false, text: r.error });
      router.refresh();
    });
  };
  return (
    <div className="mb-3 rounded-lg border border-line bg-white px-3 py-2.5" data-testid="redistribuir">
      <div className="flex flex-wrap items-end gap-2.5">
        <p className="w-full text-[14.5px] font-bold sm:w-auto sm:pb-2">Redistribuir conversas de {from.name}</p>
        <div><label className="label text-[13px]" htmlFor="redist-scope">Quais</label>
          <select id="redist-scope" className="input py-2" value={scope} onChange={(e) => setScope(e.target.value as "pendentes" | "abertas")}>
            <option value="abertas">Todas as abertas</option><option value="pendentes">Só as aguardando resposta</option>
          </select></div>
        <div><label className="label text-[13px]" htmlFor="redist-to">Para</label>
          <select id="redist-to" className="input py-2" value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="rodizio">Rodízio entre os outros vendedores</option>
            {others.map((t) => <option key={t.id} value={t.id}>{t.name}{t.role === "seller" ? "" : " (administrador)"}</option>)}
          </select></div>
        <button className="btn btn-primary btn-sm mb-0.5" disabled={pending} onClick={run}>{pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Shuffle className="h-4 w-4" />}Redistribuir</button>
      </div>
      {msg && <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "mt-2 text-[14px] font-medium text-brand-dark" : "mt-2 text-[14px] font-medium text-danger"}>{msg.text}</p>}
    </div>
  );
}
