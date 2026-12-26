"use client";
import clsx from "clsx";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ChevronDown, CircleHelp, Loader2, Stethoscope, XCircle } from "lucide-react";
import { Badge } from "@/components/ui";
import { archiveConversationsAction, diagnosticsAction, recoverConversationsAction, disconnectAction, manualConnectAction, setCampaignUseAction, setMembersAction, setRateAction, syncTemplatesAction, testConnectionAction } from "@/app/actions/whatsapp";
import { fmtDateTime, fmtInt } from "@/lib/format";
import type { ConnectionRow, DiagnosticItem } from "@/server/services/whatsapp";
import { QrConnect } from "./qr-connect";
import type { ActionResult } from "@/server/action";

const STATUS: Record<string, [string, "green" | "red" | "amber" | "gray"]> = {
  connected: ["Conectado", "green"], disconnected: ["Desconectado", "gray"], error: ["Com erro", "red"], pending: ["Pendente", "amber"],
};
const MODE: Record<string, string> = { coexistence: "Oficial Meta — coexistência", cloud_api: "Oficial Meta — somente API", manual: "Oficial Meta — manual", qr: "QR Code (WhatsApp Web)" };

export function ConnectionsList({ rows, team, members, canManage }: {
  rows: ConnectionRow[]; team: { id: string; name: string }[]; members: { connection_id: string; user_id: string }[]; canManage: boolean;
}) {
  return <div className="space-y-4">{rows.map((c) => <ConnectionCard key={c.id} c={c} team={team} memberIds={members.filter((m) => m.connection_id === c.id).map((m) => m.user_id)} canManage={canManage} />)}</div>;
}

function ConnectionCard({ c, team, memberIds, canManage }: { c: ConnectionRow; team: { id: string; name: string }[]; memberIds: string[]; canManage: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sel, setSel] = useState(new Set(memberIds));
  const [rate, setRate] = useState(String(c.settings?.per_minute ?? 20));
  const [days, setDays] = useState("3");
  const run = (fn: () => Promise<ActionResult>, confirm?: string) => {
    if (confirm && !window.confirm(confirm)) return;
    setMsg(null);
    start(async () => { const r = await fn(); setMsg(r.ok ? { ok: true, text: r.message ?? "Concluído." } : { ok: false, text: r.error }); if (r.ok) router.refresh(); });
  };
  const [label, tone] = STATUS[c.status] ?? STATUS.pending;
  const ob = c.onboarding as { sync_deadline?: string; history_shared?: boolean; history_progress?: number; contacts_sync_requested_at?: string };
  return (
    <section className="panel p-5" data-testid={`conexao-${c.id}`}>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5"><h3 className="text-[19px] font-bold">{c.display_name}</h3><Badge tone={tone}>{label}</Badge><Badge tone="gray">{MODE[c.connection_mode] ?? c.connection_mode}</Badge>
            {c.owner_user_id ? <Badge tone="blue">WhatsApp do vendedor: {c.owner_name ?? "—"}</Badge>
              : c.settings?.campaigns === false ? <Badge tone="amber">Só atendimento</Badge> : <Badge tone="green">Faz disparos</Badge>}</div>
          <p className="mt-1 text-[16px] font-semibold tabular-nums">{c.phone_number ?? "Número não informado"}</p>
          <p className="mt-1 text-[14px] text-muted">
            Conectado em {fmtDateTime(c.connected_at)} · última sincronização {fmtDateTime(c.last_sync_at)}
            {c.quality_rating && ` · qualidade ${c.quality_rating}`}{c.provider !== "evolution" && ` · ${fmtInt(c.templates)} modelo(s)`} · {fmtInt(c.messages_month)} mensagem(ns) enviadas no mês
          </p>
          {c.connection_mode === "coexistence" && (
            <p className="mt-1 text-[14px] text-muted">Sincronização do app: contatos {ob.contacts_sync_requested_at ? "solicitados" : "aguardando"} · histórico {ob.history_shared === false ? "não compartilhado pelo cliente" : ob.history_progress != null ? `${ob.history_progress}%` : "aguardando"}</p>
          )}
          {c.last_error && <p className="mt-2 rounded-lg bg-danger-light px-3 py-2 text-[14px] font-medium text-danger">{c.last_error}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {pending && <Loader2 className="h-5 w-5 animate-spin self-center text-brand" />}
          {c.status !== "disconnected" && <button className="btn btn-secondary btn-sm" disabled={pending} onClick={() => run(() => testConnectionAction(c.id))}>Testar conexão</button>}
          {c.provider !== "evolution" && c.status !== "disconnected" && <button className="btn btn-secondary btn-sm" disabled={pending} onClick={() => run(() => syncTemplatesAction(c.id))}>Sincronizar modelos</button>}
          {canManage && c.status !== "disconnected" && <button className="btn btn-danger btn-sm" disabled={pending} onClick={() => run(() => disconnectAction(c.id), "Desconectar este número? As conversas dele saem da Central de Conversas (o histórico continua salvo) e as campanhas não poderão usá-lo até reconectar.")}>Desconectar</button>}
          {canManage && <button className="btn btn-secondary btn-sm" disabled={pending} onClick={() => run(() => archiveConversationsAction(c.id),
            "Arquivar as conversas atuais deste número? Elas saem da Central de Conversas (o histórico continua salvo no contato e nos relatórios). Se o cliente mandar nova mensagem para este número, a conversa volta.")}>Arquivar conversas antigas</button>}
          {canManage && c.status === "disconnected" && <button className="btn btn-danger btn-sm" disabled={pending} onClick={() => run(() => disconnectAction(c.id, true), "Excluir esta conexão? As conversas deste número saem da Central (o histórico continua salvo no contato e nos relatórios).")}>Excluir</button>}
        </div>
      </div>
      {canManage && c.provider === "evolution" && c.status === "connected" && (
        <div className="mt-3 flex flex-wrap items-center gap-2.5 rounded-lg bg-brand-50 px-3 py-2.5" data-testid="recuperar-conversas">
          <span className="text-[14px] text-ink">Sistema ficou fora do ar? Traga as mensagens que o WhatsApp recebeu nesse período:</span>
          <label className="sr-only" htmlFor={`dias-${c.id}`}>Período</label>
          <select id={`dias-${c.id}`} className="input w-auto py-1.5 text-[14px]" value={days} onChange={(e) => setDays(e.target.value)} disabled={pending}>
            {[1, 2, 3, 7, 14].map((d) => <option key={d} value={d}>{d === 1 ? "Último dia" : `Últimos ${d} dias`}</option>)}
          </select>
          <button className="btn btn-primary btn-sm" disabled={pending} onClick={() => run(() => recoverConversationsAction(c.id, Number(days)))}>Recuperar conversas</button>
        </div>
      )}
      {c.owner_user_id && c.status !== "connected" && <p className="mt-3 text-[14px] text-muted">Quem reconecta é o próprio vendedor, em “Meu WhatsApp”, com o celular dele.</p>}
      {c.provider === "evolution" && c.status !== "connected" && canManage && !c.owner_user_id && (
        <div className="mt-3 flex items-center gap-3"><QrConnect ready reuse={{ id: c.id, name: c.display_name }} label="Gerar novo QR Code" /><span className="text-[14px] text-muted">O histórico de conversas é mantido.</span></div>
      )}
      {c.provider !== "evolution" && c.status === "disconnected" && <p className="mt-3 text-[14px] text-muted">Para reconectar, use a integração oficial com o mesmo número: a conexão é retomada com o histórico preservado.</p>}
      {msg && <p role={msg.ok ? "status" : "alert"} className={clsx("mt-3 text-[14.5px] font-medium", msg.ok ? "text-brand-dark" : "text-danger")}>{msg.text}</p>}
      {canManage && c.owner_user_id && (
        <p className="mt-4 border-t border-line pt-4 text-[14px] text-muted">Tudo que chega neste número vai sempre para {c.owner_name ?? "o vendedor"}. Não entra no rodízio da central, não faz disparos e o chatbot não responde sozinho.</p>
      )}
      {canManage && !c.owner_user_id && (
        <div className="mt-4 grid gap-4 border-t border-line pt-4 lg:grid-cols-[1fr_260px]">
          <div>
            <p className="label">Vendedores responsáveis por este número</p>
            <p className="mb-2 text-[13px] text-muted">Novas conversas de contatos sem responsável são distribuídas entre eles em rodízio (um lead para cada, na vez).</p>
            <div className="flex flex-wrap gap-2">
              {team.map((t) => (
                <label key={t.id} className={clsx("flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-[14.5px]", sel.has(t.id) ? "border-brand bg-brand-50 font-semibold" : "border-line")}>
                  <input type="checkbox" className="h-4 w-4 accent-brand" checked={sel.has(t.id)} onChange={(e) => { const s = new Set(sel); if (e.target.checked) s.add(t.id); else s.delete(t.id); setSel(s); }} />{t.name}
                </label>
              ))}
            </div>
            <button className="btn btn-secondary btn-sm mt-2" disabled={pending} onClick={() => run(() => setMembersAction(c.id, [...sel]))}>Salvar vendedores</button>
          </div>
          <div>
            <p className="label">Uso nas campanhas</p>
            <label className="mb-3 flex cursor-pointer items-start gap-2 text-[14.5px]">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand" checked={c.settings?.campaigns !== false} disabled={pending}
                aria-label={`Usar ${c.display_name} nos disparos`} onChange={(e) => run(() => setCampaignUseAction(c.id, e.target.checked))} />
              <span>Usar este número nos disparos<span className="block text-[13px] text-muted">Desmarque no número principal (oficial) para ele só atender e nunca disparar.</span></span>
            </label>
            {c.provider === "evolution" ? (
              // QR Code: o tempo entre mensagens e o rodízio são escolhidos em cada campanha (etapa "WhatsApp")
              <p className="text-[13px] text-muted">O tempo entre as mensagens (delay) e quantas mensagens cada número envia antes de trocar são definidos em cada campanha, na etapa “WhatsApp”.</p>
            ) : <>
              <label className="label" htmlFor={`rate-${c.id}`}>Ritmo de envio das campanhas</label>
              <div className="flex gap-2"><input id={`rate-${c.id}`} className="input" inputMode="numeric" value={rate} onChange={(e) => setRate(e.target.value)} /><span className="self-center text-[14px] text-muted">/min</span></div>
              <button className="btn btn-secondary btn-sm mt-2" disabled={pending} onClick={() => run(() => setRateAction(c.id, Number(rate)))}>Salvar ritmo</button>
            </>}
          </div>
        </div>
      )}
    </section>
  );
}

/** Alternativa avançada: credenciais geradas manualmente no painel da Meta (ex.: testes, parceiros). */
export function ManualConnect() {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ displayName: "", phoneNumberId: "", businessAccountId: "", accessToken: "", perMinute: "20" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div className="mt-6">
      <button type="button" onClick={() => setOpen(!open)} className="inline-flex items-center gap-1.5 text-[15px] font-semibold text-muted hover:text-ink">
        <ChevronDown className={clsx("h-4 w-4 transition", open && "rotate-180")} />Conexão manual (avançado)
      </button>
      {open && (
        <form className="panel mt-3 grid gap-3 p-5 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setMsg(null); start(async () => { const r = await manualConnectAction(f); setMsg(r.ok ? { ok: true, text: r.message! } : { ok: false, text: r.error }); if (r.ok) router.refresh(); }); }}>
          <p className="text-[14px] text-muted sm:col-span-2">Use somente se já tiver um número configurado na Meta com token permanente. O caminho recomendado é o botão “Conectar WhatsApp”.</p>
          {([["displayName", "Nome da conexão"], ["phoneNumberId", "ID do número (Phone number ID)"], ["businessAccountId", "ID da conta (WABA)"], ["accessToken", "Token de acesso permanente"]] as const).map(([k, l]) => (
            <div key={k}><label className="label" htmlFor={`mc-${k}`}>{l}</label><input id={`mc-${k}`} className="input" type={k === "accessToken" ? "password" : "text"} autoComplete="off" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></div>
          ))}
          <div className="flex items-end sm:col-span-2"><button className="btn btn-primary" disabled={pending}>{pending && <Loader2 className="h-4 w-4 animate-spin" />}Validar na Meta e conectar</button></div>
          {msg && <p role={msg.ok ? "status" : "alert"} className={clsx("text-[14.5px] font-medium sm:col-span-2", msg.ok ? "text-brand-dark" : "text-danger")}>{msg.text}</p>}
        </form>
      )}
    </div>
  );
}

/** Diagnóstico da conexão por QR Code: mostra o que está impedindo de conectar (sem alterar nada). */
export function ConnectionDiagnostics() {
  const [items, setItems] = useState<DiagnosticItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const check = () => start(async () => {
    setError(null);
    const r = await diagnosticsAction();
    if (!r.ok) { setItems(null); setError(r.error); } else setItems(r.data as DiagnosticItem[]);
  });
  return (
    <section className="panel mt-6 p-5" data-testid="diagnostico">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[17px] font-bold">Diagnóstico da conexão</h3>
          <p className="text-[14px] text-muted">Não está conectando? Verifique aqui o servidor de conexão, o limite de números e a situação real de cada número.</p>
        </div>
        <button className="btn btn-secondary btn-sm" disabled={pending} onClick={check}>{pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Stethoscope className="h-4 w-4" />}Verificar agora</button>
      </div>
      {error && <p role="alert" className="mt-3 text-[14.5px] font-medium text-danger">{error}</p>}
      {items && (
        <ul className="mt-4 space-y-2">
          {items.map((it, i) => (
            <li key={i} className="flex items-start gap-2.5 rounded-lg border border-line px-3 py-2">
              {it.ok === true ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-brand" /> : it.ok === false ? <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-danger" /> : <CircleHelp className="mt-0.5 h-5 w-5 shrink-0 text-muted" />}
              <span><b className="text-[14.5px]">{it.label}</b><span className="block text-[13.5px] text-muted">{it.detail}</span></span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
