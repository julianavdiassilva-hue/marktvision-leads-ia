"use client";
import clsx from "clsx";
import { useEffect, useRef, useState } from "react";
import { CalendarClock, CalendarPlus, Clock3, MessageCircle, MoreHorizontal, Pencil, Phone, Plus, StickyNote, Target } from "lucide-react";
import { SOURCE_LABEL } from "@/lib/labels";
import { formatPhone } from "@/lib/phone";
import type { CardField } from "@/lib/crm";
import type { DealRow, Stage } from "@/server/services/crm";
import { Avatar, HEALTH_COLOR, HealthDot, PriorityFlag, ago, dur, moneyShort, toLocalInput, when } from "./parts";

export type KanbanHandlers = {
  open: (id: string, tab?: string) => void;
  move: (card: DealRow, stage: Stage, beforeId: string | null) => void;
  newDeal: (stageId: string) => void;
  followUp: (id: string, at: string) => Promise<boolean>;
  stageMenu?: (stage: Stage, action: "edit" | "left" | "right" | "delete") => void;
};

/** Kanban do CRM: colunas compactas com rolagem própria e rolagem horizontal do quadro. */
export function Kanban({ stages, cards, fields, handlers, isAdmin, canWhatsapp }: {
  stages: Stage[]; cards: DealRow[]; fields: CardField[]; handlers: KanbanHandlers; isAdmin: boolean; canWhatsapp: boolean;
}) {
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const drop = (stage: Stage, beforeId: string | null) => {
    const card = cards.find((c) => c.id === drag);
    setDrag(null); setOver(null);
    if (card && !(card.stage_id === stage.id && !beforeId)) handlers.move(card, stage, beforeId);
  };
  return (
    <div className="flex h-[calc(100vh-17rem)] min-h-[520px] gap-3 overflow-x-auto pb-3" data-testid="kanban">
      {stages.map((s) => {
        const list = cards.filter((c) => c.stage_id === s.id);
        return (
          <section key={s.id} data-testid={`etapa-${s.name}`} aria-label={`Etapa ${s.name}`}
            onDragOver={(e) => { e.preventDefault(); setOver(s.id); }} onDragLeave={() => setOver((o) => (o === s.id ? null : o))} onDrop={(e) => { e.preventDefault(); drop(s, null); }}
            className={clsx("flex w-[272px] shrink-0 flex-col rounded-xl border bg-[#F6F8F7] transition", over === s.id ? "border-brand ring-2 ring-brand/20" : "border-line/70")}>
            <header className="rounded-t-xl border-t-[3px] px-3 pb-2 pt-2.5" style={{ borderTopColor: s.color }}>
              <div className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
                <h3 className="min-w-0 flex-1 truncate text-[14px] font-bold text-ink" title={s.name}>{s.name}</h3>
                <span className="rounded-full bg-white px-2 py-0.5 text-[12px] font-bold text-muted ring-1 ring-line">{s.count}</span>
                {s.kind === "open" && (
                  <button aria-label={`Adicionar negociação em ${s.name}`} title="Adicionar negociação" onClick={() => handlers.newDeal(s.id)}
                    className="rounded-md p-1 text-muted hover:bg-white hover:text-brand"><Plus className="h-4 w-4" /></button>
                )}
                {isAdmin && handlers.stageMenu && <StageMenu stage={s} onAction={(a) => handlers.stageMenu!(s, a)} />}
              </div>
              <p className="mt-0.5 flex items-center justify-between text-[12.5px] text-muted">
                <span className="font-semibold tabular-nums text-ink/80">{moneyShort(s.total)}</span>
                {s.sla_hours ? <span title="Prazo máximo de atendimento na etapa" className="inline-flex items-center gap-0.5"><Clock3 className="h-3 w-3" />{s.sla_hours} h</span> : null}
              </p>
            </header>
            <div className="flex-1 space-y-2 overflow-y-auto px-2 pb-2">
              {list.map((c) => (
                <DealCard key={c.id} c={c} fields={fields} handlers={handlers} canWhatsapp={canWhatsapp} dragging={drag === c.id}
                  onDragStart={() => setDrag(c.id)} onDropBefore={() => drop(s, c.id)} />
              ))}
              {list.length === 0 && <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[13px] text-muted">{s.kind === "open" ? "Arraste negociações para cá" : "Nenhuma no período"}</p>}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function StageMenu({ stage, onAction }: { stage: Stage; onAction: (a: "edit" | "left" | "right" | "delete") => void }) {
  const [open, setOpen] = useState(false);
  const items: [("edit" | "left" | "right" | "delete"), string][] = stage.kind === "open"
    ? [["edit", "Editar etapa (nome, cor, prazo)"], ["left", "Mover para a esquerda"], ["right", "Mover para a direita"], ["delete", "Excluir etapa"]]
    : [["edit", "Editar etapa (nome, cor)"]];
  return (
    <div className="relative">
      <button aria-label={`Configurações da etapa ${stage.name}`} onClick={() => setOpen(!open)} className="rounded-md p-1 text-muted hover:bg-white hover:text-ink"><MoreHorizontal className="h-4 w-4" /></button>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <ul className="panel absolute right-0 top-7 z-30 w-56 py-1 shadow-lg" role="menu">
            {items.map(([k, l]) => (
              <li key={k}><button role="menuitem" onClick={() => { setOpen(false); onAction(k); }}
                className={clsx("w-full px-3 py-2 text-left text-[14px] hover:bg-surface", k === "delete" ? "text-danger" : "text-ink")}>{l}</button></li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** Cartão da negociação: informações essenciais + ações rápidas. A barra colorida à esquerda indica a situação do atendimento. */
function DealCard({ c, fields, handlers, canWhatsapp, dragging, onDragStart, onDropBefore }: {
  c: DealRow; fields: CardField[]; handlers: KanbanHandlers; canWhatsapp: boolean; dragging: boolean; onDragStart: () => void; onDropBefore: () => void;
}) {
  const has = (f: CardField) => fields.includes(f);
  const [sched, setSched] = useState(false);
  const name = c.contact_name || c.organization || formatPhone(c.phone_e164);
  const phone = (c.phone_e164 ?? "").replace(/\D/g, "");
  const wa = c.conversation_id && canWhatsapp ? `/conversas?f=all&c=${c.conversation_id}` : phone ? `https://wa.me/${phone}` : null;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <article data-testid={`card-${c.contact_name ?? c.organization ?? c.id}`} draggable onDragStart={onDragStart}
      onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); onDropBefore(); }}
      onClick={() => handlers.open(c.id)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") handlers.open(c.id); }}
      className={clsx("group relative cursor-pointer rounded-lg border border-line/80 bg-white p-2.5 pl-3 shadow-[0_1px_2px_rgba(16,24,40,0.06)] transition hover:border-brand/40 hover:shadow-md",
        dragging && "opacity-40")}>
      <span className="absolute inset-y-2 left-0 w-[3px] rounded-r" style={{ background: c.health ? HEALTH_COLOR[c.health] : c.status === "won" ? "#16A34A" : c.status === "lost" ? "#DC2626" : "#CBD5E1" }} />
      <div className="flex items-start gap-1.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-bold leading-tight text-ink" title={name}>{name}</p>
          {c.organization && c.contact_name && <p className="truncate text-[12.5px] text-muted">{c.organization}</p>}
        </div>
        {has("priority") && <PriorityFlag priority={c.priority} />}
        <HealthDot health={c.health} className="mt-1" />
      </div>
      {(has("product") && c.product) || c.title ? <p className="mt-1 truncate text-[12.5px] text-ink/80" title={c.product ?? c.title ?? ""}>{c.product ?? c.title}</p> : null}
      <div className="mt-1.5 flex items-center gap-2">
        {has("value") && <span className="text-[13.5px] font-bold tabular-nums text-ink">{c.value != null ? moneyShort(c.value) : <span className="font-normal text-muted">sem valor</span>}</span>}
        {has("source") && c.source && <span className="truncate rounded bg-surface px-1.5 py-0.5 text-[11px] font-semibold text-muted">{SOURCE_LABEL[c.source] ?? c.source}</span>}
        {has("owner") && <span className="ml-auto"><Avatar name={c.owner_name} size={22} /></span>}
      </div>
      {has("phone") && c.phone_e164 && <p className="mt-1 text-[12px] tabular-nums text-muted">{formatPhone(c.phone_e164)}</p>}
      <dl className="mt-1.5 grid grid-cols-2 gap-x-2 gap-y-0.5 text-[11.5px] text-muted">
        {has("stage_time") && <div title="Tempo nesta etapa" className="flex items-center gap-1"><Target className="h-3 w-3" />{dur(c.stage_entered_at)} na etapa</div>}
        {has("last_interaction") && <div title="Última interação" className="truncate">Últ.: {c.last_interaction_at ? ago(c.last_interaction_at) : "nenhuma"}</div>}
        {has("next_follow_up") && c.next_follow_up_at && (
          <div className={clsx("col-span-2 flex items-center gap-1 font-semibold", c.health === "late" ? "text-danger" : c.health === "due" ? "text-warning" : "text-ink/70")}>
            <CalendarClock className="h-3 w-3" />Retorno {when(c.next_follow_up_at)}
          </div>
        )}
        {has("created") && <div className="col-span-2">Entrada: {new Date(c.created_at).toLocaleDateString("pt-BR")}</div>}
      </dl>
      {c.status === "open" && (
        <div className="mt-2 flex items-center gap-0.5 border-t border-line/70 pt-1.5 opacity-80 transition group-hover:opacity-100" onClick={stop}>
          {wa && <QuickBtn label="WhatsApp" href={wa} external={wa.startsWith("https://")}><MessageCircle className="h-4 w-4" /></QuickBtn>}
          {phone && <QuickBtn label="Ligar" href={`tel:+${phone}`}><Phone className="h-4 w-4" /></QuickBtn>}
          <QuickBtn label="Adicionar anotação" onClick={() => handlers.open(c.id, "notas")}><StickyNote className="h-4 w-4" /></QuickBtn>
          <QuickBtn label="Agendar retorno" onClick={() => setSched(!sched)}><CalendarPlus className="h-4 w-4" /></QuickBtn>
          <QuickBtn label="Editar negociação" onClick={() => handlers.open(c.id, "resumo")}><Pencil className="h-4 w-4" /></QuickBtn>
        </div>
      )}
      {sched && <SchedulePopover initial={c.next_follow_up_at} onClose={() => setSched(false)} onSave={async (at) => { if (await handlers.followUp(c.id, at)) setSched(false); }} />}
    </article>
  );
}

function QuickBtn({ label, children, href, external, onClick }: { label: string; children: React.ReactNode; href?: string; external?: boolean; onClick?: () => void }) {
  const cls = "grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-brand-light hover:text-brand-dark";
  return href
    ? <a href={href} title={label} aria-label={label} className={cls} target={external ? "_blank" : undefined} rel={external ? "noopener noreferrer" : undefined}>{children}</a>
    : <button type="button" title={label} aria-label={label} className={cls} onClick={onClick}>{children}</button>;
}

function SchedulePopover({ initial, onSave, onClose }: { initial: string | null; onSave: (at: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [v, setV] = useState(toLocalInput(initial ?? new Date(Date.now() + 86400000)));
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className="absolute left-2 right-2 top-full z-20 mt-1 rounded-lg border border-line bg-white p-2.5 shadow-xl" onClick={(e) => e.stopPropagation()}>
      <label className="text-[12px] font-semibold text-ink" htmlFor="quick-followup">Agendar retorno</label>
      <input ref={ref} id="quick-followup" type="datetime-local" className="input mt-1 py-1.5 text-[13px]" value={v} onChange={(e) => setV(e.target.value)} />
      <div className="mt-2 flex justify-end gap-1.5">
        <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn btn-primary btn-sm" disabled={!v} onClick={() => onSave(new Date(v).toISOString())}>Agendar</button>
      </div>
    </div>
  );
}
