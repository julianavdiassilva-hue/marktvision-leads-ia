"use client";
import clsx from "clsx";
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import {
  ArrowRightLeft, CalendarClock, CheckCircle2, Circle, ExternalLink, FileText, History, Loader2, Mail, MapPin, MessageCircle, Phone, PhoneCall,
  Plus, Save, StickyNote, Trophy, UserRound, X, XCircle,
} from "lucide-react";
import { addActivityAction, followUpAction, moveOppAction, taskDoneAction, updateOppAction } from "@/app/actions/crm";
import { SOURCE_LABEL } from "@/lib/labels";
import { formatPhone } from "@/lib/phone";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { HEALTH_LABEL, PRIORITY_LABEL, type Priority } from "@/lib/crm";
import type { dealDetail } from "@/server/services/crm-workspace";
import { Avatar, HealthDot, ago, dur, toLocalInput } from "./parts";

export type Detail = Awaited<ReturnType<typeof dealDetail>>;
type Res = { ok: boolean; error?: string; message?: string };
const TABS = [["resumo", "Resumo"], ["historico", "Histórico"], ["whatsapp", "WhatsApp"], ["notas", "Anotações"], ["tarefas", "Tarefas e agenda"], ["propostas", "Propostas"]] as const;
const ICON: Record<string, typeof Circle> = { note: StickyNote, call: PhoneCall, task: CheckCircle2, proposal: FileText, stage: ArrowRightLeft, won: Trophy, lost: XCircle,
  reopened: ArrowRightLeft, owner: UserRound, created: Plus, followup: CalendarClock };

/** Painel lateral direito da negociação (abre sem sair do Kanban). */
export function DealDrawer({ d, tab: initialTab, isAdmin, onClose, onWin, onLose, onChanged }: {
  d: Detail; tab?: string; isAdmin: boolean; onClose: () => void; onWin: () => void; onLose: () => void; onChanged: (msg?: string) => void;
}) {
  const [tab, setTab] = useState<string>(initialTab && TABS.some(([k]) => k === initialTab) ? initialTab : "resumo");
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const run = (fn: () => Promise<Res>) => start(async () => { const r = await fn(); if (!r.ok) setErr(r.error ?? "Não foi possível concluir."); else { setErr(null); onChanged(r.message); } });
  const deal = d.deal, c = d.contact;
  const open = deal.status === "open";
  return (
    <>
      <div className="fixed inset-0 z-40 bg-ink/20" onClick={onClose} aria-hidden />
      <aside role="dialog" aria-label={`Negociação ${c.name ?? ""}`} className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[600px] flex-col bg-white shadow-2xl">
        <header className="border-b border-line px-5 pb-3 pt-4">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[12.5px] font-semibold uppercase tracking-wide text-muted">Negociação</p>
              <h2 className="truncate text-[21px] font-bold text-ink">{c.name || c.organization || formatPhone(c.phone_e164)}</h2>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px] text-muted">
                <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: deal.stage_color }} />{deal.stage_name}</span>
                <span className="font-bold text-ink">{deal.value != null ? fmtMoney(deal.value) : "sem valor"}</span>
                {deal.health && <span className="inline-flex items-center gap-1.5"><HealthDot health={deal.health} />{HEALTH_LABEL[deal.health]}</span>}
                {deal.status === "won" && deal.stage_kind !== "won" && <span className="font-semibold text-brand-dark">Venda realizada</span>}
                {deal.status === "lost" && <span className="font-semibold text-danger">Perdida: {deal.lost_reason}</span>}
              </p>
            </div>
            {pending && <Loader2 className="mt-2 h-5 w-5 animate-spin text-brand" />}
            <button aria-label="Fechar" onClick={onClose} className="rounded-lg p-2 text-muted hover:bg-surface hover:text-ink"><X className="h-5 w-5" /></button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="e-stage">Etapa</label>
            <select id="e-stage" className="input w-auto py-1.5 text-[14px]" value={deal.stage_id} disabled={pending}
              onChange={(e) => {
                const st = d.stages.find((s) => s.id === e.target.value);
                if (!st) return;
                if (st.kind === "won") return onWin();
                if (st.kind === "lost") return onLose();
                run(() => moveOppAction(deal.id, st.id));
              }}>
              {d.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            {open && <button className="btn btn-sm border border-brand/30 bg-brand-light text-brand-dark" onClick={onWin}><Trophy className="h-4 w-4" />Venda realizada</button>}
            {open && <button className="btn btn-danger btn-sm" onClick={onLose}><XCircle className="h-4 w-4" />Venda perdida</button>}
          </div>
          {err && <p role="alert" className="mt-2 rounded-lg bg-danger-light px-3 py-2 text-[13.5px] font-medium text-danger">{err}</p>}
        </header>
        <nav className="flex gap-1 overflow-x-auto border-b border-line px-3" aria-label="Seções da negociação">
          {TABS.map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} aria-current={tab === k ? "page" : undefined}
              className={clsx("-mb-px whitespace-nowrap border-b-2 px-3 py-2.5 text-[14px] font-semibold", tab === k ? "border-brand text-brand-dark" : "border-transparent text-muted hover:text-ink")}>
              {l}{k === "whatsapp" && d.messages.length ? <span className="ml-1 text-[12px] text-muted">({d.messages.length})</span> : null}
            </button>
          ))}
        </nav>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {tab === "resumo" && <Summary d={d} isAdmin={isAdmin} pending={pending} run={run} />}
          {tab === "historico" && <Timeline items={d.activities} />}
          {tab === "whatsapp" && <Chat d={d} />}
          {tab === "notas" && <Notes d={d} pending={pending} run={run} />}
          {tab === "tarefas" && <Tasks d={d} pending={pending} run={run} />}
          {tab === "propostas" && <Proposals d={d} pending={pending} run={run} />}
        </div>
      </aside>
    </>
  );
}

function Summary({ d, isAdmin, pending, run }: { d: Detail; isAdmin: boolean; pending: boolean; run: (fn: () => Promise<Res>) => void }) {
  const deal = d.deal, c = d.contact;
  const [f, setF] = useState({ title: deal.title ?? "", value: deal.value ? String(deal.value).replace(".", ",") : "", product: deal.product ?? "",
    priority: deal.priority, owner: deal.owner_user_id ?? "", next: toLocalInput(deal.next_follow_up_at) });
  const phone = (c.whatsapp_e164 ?? c.phone_e164 ?? "").replace(/\D/g, "");
  return (
    <div className="space-y-5">
      <section>
        <h3 className="mb-2 text-[13px] font-bold uppercase tracking-wide text-muted">Cliente</h3>
        <div className="grid gap-x-4 gap-y-2 rounded-xl border border-line p-3.5 text-[14px] sm:grid-cols-2">
          <Info label="Nome" value={c.name} /><Info label="Empresa" value={c.organization} />
          <Info label="Telefone" value={formatPhone(c.phone_e164)} icon={<Phone className="h-3.5 w-3.5" />} />
          <Info label="E-mail" value={c.email} icon={<Mail className="h-3.5 w-3.5" />} />
          <Info label="Cidade" value={[c.city, c.state].filter(Boolean).join(" / ") || null} icon={<MapPin className="h-3.5 w-3.5" />} />
          <Info label="Origem" value={c.source ? SOURCE_LABEL[c.source] ?? c.source : null} />
          <Info label="Campanha" value={deal.campaign_name} /><Info label="No CRM desde" value={new Date(deal.created_at).toLocaleDateString("pt-BR")} />
          <Info label="Tempo na etapa" value={dur(deal.stage_entered_at)} /><Info label="Última interação" value={deal.last_interaction_at ? ago(deal.last_interaction_at) : "nenhuma"} />
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {phone && <a className="btn btn-secondary btn-sm" href={`tel:+${phone}`}><Phone className="h-4 w-4" />Ligar</a>}
          {d.conversations[0] && d.canWhatsapp
            ? <Link className="btn btn-secondary btn-sm" href={`/conversas?f=all&c=${d.conversations[0].id}`}><MessageCircle className="h-4 w-4" />Abrir conversa</Link>
            : phone ? <a className="btn btn-secondary btn-sm" href={`https://wa.me/${phone}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="h-4 w-4" />WhatsApp<ExternalLink className="h-3.5 w-3.5" /></a> : null}
          <Link className="btn btn-ghost btn-sm" href={`/contatos/${c.id}`}>Ficha completa do contato</Link>
        </div>
      </section>
      <section>
        <h3 className="mb-2 text-[13px] font-bold uppercase tracking-wide text-muted">Negociação</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><label className="label" htmlFor="d-title">Título</label><input id="d-title" className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Ex.: Instalação de 3 aparelhos" /></div>
          <div><label className="label" htmlFor="d-product">Produto ou serviço</label><input id="d-product" className="input" value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })} /></div>
          <div><label className="label" htmlFor="d-value">Valor (R$)</label><input id="d-value" className="input" inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} placeholder="0,00" /></div>
          <div><label className="label" htmlFor="d-priority">Prioridade</label>
            <select id="d-priority" className="input" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as Priority })}>
              {(["high", "normal", "low"] as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
            </select></div>
          <div><label className="label" htmlFor="d-next">Próximo atendimento</label><input id="d-next" type="datetime-local" className="input" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} /></div>
          <div className="sm:col-span-2"><label className="label" htmlFor="d-owner">Vendedor responsável</label>
            {isAdmin ? (
              <select id="d-owner" className="input" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })}>
                <option value="">Sem responsável</option>{d.team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            ) : <p className="flex items-center gap-2 text-[15px]"><Avatar name={deal.owner_name} />{deal.owner_name ?? "Sem responsável"}</p>}
          </div>
        </div>
        <div className="mt-3 flex justify-end">
          <button className="btn btn-primary" disabled={pending} onClick={() => run(() => updateOppAction(deal.id, {
            title: f.title, value: f.value, product: f.product, priority: f.priority, nextFollowUpAt: f.next ? new Date(f.next).toISOString() : "",
            ...(isAdmin ? { ownerUserId: f.owner || null } : {}),
          }))}><Save className="h-4 w-4" />Salvar negociação</button>
        </div>
      </section>
    </div>
  );
}

function Info({ label, value, icon }: { label: string; value: string | null | undefined; icon?: React.ReactNode }) {
  return <div className="min-w-0"><p className="text-[12px] font-semibold text-muted">{label}</p><p className="flex items-center gap-1.5 truncate text-ink">{icon}{value || "—"}</p></div>;
}

function Timeline({ items }: { items: Detail["activities"] }) {
  if (!items.length) return <p className="text-[14px] text-muted">Nenhuma movimentação ainda.</p>;
  return (
    <ol className="relative space-y-4 border-l border-line pl-5" aria-label="Histórico da negociação">
      {items.map((a) => {
        const Icon = ICON[a.type] ?? History;
        return (
          <li key={a.id} className="relative">
            <span className="absolute -left-[29px] grid h-6 w-6 place-items-center rounded-full bg-white ring-1 ring-line"><Icon className="h-3.5 w-3.5 text-brand" /></span>
            <p className="text-[14px] font-semibold text-ink">{a.title ?? labelOf(a.type)}{a.amount ? ` · ${fmtMoney(a.amount)}` : ""}</p>
            {a.body && <p className="whitespace-pre-wrap text-[14px] text-ink/80">{a.body}</p>}
            {a.due_at && <p className="text-[13px] text-muted">Para {fmtDateTime(a.due_at)}</p>}
            <p className="text-[12.5px] text-muted">{a.user_name ?? "Sistema"} · {fmtDateTime(a.created_at)}</p>
          </li>
        );
      })}
    </ol>
  );
}
const labelOf = (t: string) => ({ note: "Anotação", call: "Ligação", task: "Tarefa", proposal: "Proposta", followup: "Retorno agendado" } as Record<string, string>)[t] ?? t;

function Chat({ d }: { d: Detail }) {
  if (!d.canWhatsapp) return <p className="text-[14px] text-muted">A Central de Conversas não está liberada no seu acesso.</p>;
  if (!d.messages.length) return <p className="text-[14px] text-muted">Nenhuma conversa de WhatsApp com este cliente ainda. As mensagens aparecem aqui automaticamente quando houver um número conectado em WhatsApp Comercial.</p>;
  return (
    <div>
      <div className="space-y-2">
        {d.messages.map((m) => (
          <div key={m.id} className={clsx("max-w-[85%] rounded-xl px-3 py-2 text-[14px]", m.direction === "outbound" ? "ml-auto bg-brand-light" : "bg-surface")}>
            <p className="whitespace-pre-wrap">{m.body ?? `[${m.media_type ?? "mídia"}]`}</p>
            <p className="mt-0.5 text-right text-[11.5px] text-muted">{fmtDateTime(m.created_at)}</p>
          </div>
        ))}
      </div>
      {d.conversations[0] && <Link className="btn btn-secondary btn-sm mt-4" href={`/conversas?f=all&c=${d.conversations[0].id}`}><MessageCircle className="h-4 w-4" />Responder na Central de Conversas</Link>}
    </div>
  );
}

function Notes({ d, pending, run }: { d: Detail; pending: boolean; run: (fn: () => Promise<Res>) => void }) {
  const [body, setBody] = useState("");
  const notes = d.activities.filter((a) => a.type === "note" || a.type === "call");
  return (
    <div>
      <label className="label" htmlFor="note-body">Anotação interna</label>
      <textarea id="note-body" className="input" rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Registre o que foi conversado, objeções, próximos passos…" />
      <div className="mt-2 flex justify-end gap-2">
        <button className="btn btn-secondary btn-sm" disabled={pending} onClick={() => run(async () => { const r = await addActivityAction(d.deal.id, { type: "call", body: body || undefined }); if (r.ok) setBody(""); return r; })}><PhoneCall className="h-4 w-4" />Registrar ligação</button>
        <button className="btn btn-primary btn-sm" disabled={pending || !body.trim()} onClick={() => run(async () => { const r = await addActivityAction(d.deal.id, { type: "note", body }); if (r.ok) setBody(""); return r; })}><StickyNote className="h-4 w-4" />Salvar anotação</button>
      </div>
      <div className="mt-5"><Timeline items={notes} /></div>
    </div>
  );
}

function Tasks({ d, pending, run }: { d: Detail; pending: boolean; run: (fn: () => Promise<Res>) => void }) {
  const [t, setT] = useState({ title: "", due: toLocalInput(new Date(Date.now() + 86400000)) });
  const [next, setNext] = useState(toLocalInput(d.deal.next_follow_up_at ?? new Date(Date.now() + 86400000)));
  const tasks = d.activities.filter((a) => a.type === "task");
  return (
    <div className="space-y-6">
      {d.deal.status === "open" && (
        <section className="rounded-xl border border-line p-3.5">
          <h3 className="text-[15px] font-bold">Próximo retorno</h3>
          <p className="text-[13px] text-muted">Aparece no cartão, na Agenda e gera lembrete e alerta de atraso.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <input aria-label="Data do próximo retorno" type="datetime-local" className="input w-auto py-2" value={next} onChange={(e) => setNext(e.target.value)} />
            <button className="btn btn-primary btn-sm" disabled={pending || !next} onClick={() => run(() => followUpAction(d.deal.id, new Date(next).toISOString()))}><CalendarClock className="h-4 w-4" />Agendar retorno</button>
          </div>
        </section>
      )}
      <section>
        <h3 className="text-[15px] font-bold">Tarefas</h3>
        <div className="mt-2 flex flex-wrap gap-2">
          <input aria-label="Nova tarefa" className="input min-w-[200px] flex-1 py-2" value={t.title} onChange={(e) => setT({ ...t, title: e.target.value })} placeholder="Ex.: Enviar catálogo por e-mail" />
          <input aria-label="Prazo da tarefa" type="datetime-local" className="input w-auto py-2" value={t.due} onChange={(e) => setT({ ...t, due: e.target.value })} />
          <button className="btn btn-primary btn-sm" disabled={pending || !t.title.trim() || !t.due} onClick={() => run(async () => {
            const r = await addActivityAction(d.deal.id, { type: "task", title: t.title, dueAt: new Date(t.due).toISOString() }); if (r.ok) setT({ ...t, title: "" }); return r;
          })}><Plus className="h-4 w-4" />Criar tarefa</button>
        </div>
        <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
          {tasks.length === 0 && <li className="p-4 text-center text-[14px] text-muted">Nenhuma tarefa.</li>}
          {tasks.map((a) => {
            const late = !a.done_at && a.due_at && new Date(a.due_at) < new Date();
            return (
              <li key={a.id} className="flex items-center gap-3 px-3 py-2.5">
                <input type="checkbox" className="h-4 w-4 accent-brand" checked={!!a.done_at} aria-label={`Concluir ${a.title}`} disabled={pending}
                  onChange={(e) => run(() => taskDoneAction(a.id, e.target.checked))} />
                <span className="min-w-0 flex-1"><span className={clsx("block text-[14.5px]", a.done_at && "text-muted line-through")}>{a.title}</span>
                  <span className={clsx("text-[12.5px]", late ? "font-semibold text-danger" : "text-muted")}>{a.due_at ? fmtDateTime(a.due_at) : ""}{late ? " · atrasada" : ""}</span></span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

function Proposals({ d, pending, run }: { d: Detail; pending: boolean; run: (fn: () => Promise<Res>) => void }) {
  const [p, setP] = useState({ title: "", amount: "", body: "" });
  const list = d.activities.filter((a) => a.type === "proposal");
  return (
    <div>
      <div className="grid gap-2 sm:grid-cols-3">
        <input aria-label="Título da proposta" className="input py-2 sm:col-span-2" value={p.title} onChange={(e) => setP({ ...p, title: e.target.value })} placeholder="Ex.: Proposta 001 — Instalação" />
        <input aria-label="Valor da proposta" className="input py-2" inputMode="decimal" value={p.amount} onChange={(e) => setP({ ...p, amount: e.target.value })} placeholder="Valor (R$)" />
        <textarea aria-label="Descrição da proposta" className="input sm:col-span-3" rows={2} value={p.body} onChange={(e) => setP({ ...p, body: e.target.value })} placeholder="Itens, condições de pagamento, validade…" />
      </div>
      <div className="mt-2 flex justify-end">
        <button className="btn btn-primary btn-sm" disabled={pending || !p.title.trim() || !p.amount} onClick={() => run(async () => {
          const r = await addActivityAction(d.deal.id, { type: "proposal", title: p.title, amount: p.amount, body: p.body || undefined }); if (r.ok) setP({ title: "", amount: "", body: "" }); return r;
        })}><FileText className="h-4 w-4" />Registrar proposta</button>
      </div>
      <ul className="mt-4 space-y-2">
        {list.length === 0 && <li className="text-[14px] text-muted">Nenhuma proposta registrada.</li>}
        {list.map((a) => (
          <li key={a.id} className="rounded-xl border border-line p-3">
            <p className="flex items-center justify-between gap-2 text-[14.5px] font-semibold"><span>{a.title}</span><span className="tabular-nums">{a.amount ? fmtMoney(a.amount) : ""}</span></p>
            {a.body && <p className="whitespace-pre-wrap text-[13.5px] text-muted">{a.body}</p>}
            <p className="text-[12px] text-muted">{a.user_name} · {fmtDateTime(a.created_at)}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
