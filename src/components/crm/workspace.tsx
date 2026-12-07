"use client";
import clsx from "clsx";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import {
  AlertTriangle, BarChart3, Bookmark, CalendarDays, ChevronDown, Clock3, DollarSign, Filter, Handshake, KanbanSquare, List, Loader2, Percent, Plus,
  Search, Settings2, Sparkles, Trash2, TrendingUp, Trophy, UserX, Users, X, XCircle,
} from "lucide-react";
import { Modal } from "@/components/forms";
import {
  createOppAction, deleteFilterAction, followUpAction, loseOppAction, moveOppAction, moveStageAction, saveFilterAction, searchContactsAction, winOppAction,
} from "@/app/actions/crm";
import { SOURCE_LABEL } from "@/lib/labels";
import { formatPhone } from "@/lib/phone";
import { fmtInt, fmtMoney } from "@/lib/format";
import { activeFilterCount, filtersQuery, PRIORITY_LABEL, type CardField, type CrmAutomation, type CrmFilters, type Priority } from "@/lib/crm";
import type { DealRow, Pipeline, Stage } from "@/server/services/crm";
import type { AgendaItem, CrmKpis, crmDashboard, crmFilterOptions } from "@/server/services/crm-workspace";
import { Kanban, type KanbanHandlers } from "./kanban";
import { DealDrawer, type Detail } from "./deal-drawer";
import { AgendaView, DashboardView, ListView } from "./views";
import { SettingsModal, StageDeleteModal, StageEditModal } from "./settings";
import { moneyShort } from "./parts";

export type View = "kanban" | "lista" | "agenda" | "dashboard";
type Res = { ok: boolean; error?: string; message?: string };
type Mini = { id: string; contact_name: string | null; value: string | null };

export type WorkspaceProps = {
  view: View; filters: CrmFilters; sort: string; dealTab?: string;
  pipeline: Pipeline; pipelines: Pipeline[]; stages: Stage[]; cards: DealRow[]; cardFields: CardField[]; automation: CrmAutomation;
  kpis: CrmKpis; list: DealRow[] | null; agenda: AgendaItem[] | null; dashboard: Awaited<ReturnType<typeof crmDashboard>> | null;
  options: Awaited<ReturnType<typeof crmFilterOptions>>; saved: { id: string; name: string; filters: CrmFilters }[];
  detail: Detail | null; isAdmin: boolean; isSeller: boolean; canWhatsapp: boolean; lostReasons: string[];
};

export function CrmWorkspace(p: WorkspaceProps) {
  const router = useRouter();
  const path = usePathname();
  const [nav, startNav] = useTransition();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [cards, setCards] = useState(p.cards);
  useEffect(() => setCards(p.cards), [p.cards]);
  const [win, setWin] = useState<Mini | null>(null);
  const [lose, setLose] = useState<Mini | null>(null);
  const [creating, setCreating] = useState<string | null>(null); // id da etapa ("" = primeira)
  const [settings, setSettings] = useState(false);
  const [editStage, setEditStage] = useState<Stage | null>(null);
  const [delStage, setDelStage] = useState<Stage | null>(null);
  useEffect(() => { if (!msg?.ok) return; const t = setTimeout(() => setMsg(null), 5000); return () => clearTimeout(t); }, [msg]);

  const href = (f: CrmFilters, extra: Record<string, string | undefined> = {}) => {
    const q = filtersQuery(f, { v: p.view === "kanban" ? undefined : p.view, ordem: p.view === "lista" && p.sort !== "recentes" ? p.sort : undefined, ...extra });
    return q ? `${path}?${q}` : path;
  };
  const go = (url: string) => startNav(() => router.push(url, { scroll: false }));
  const setFilters = (f: CrmFilters) => go(href(f));
  const openDeal = (id: string, tab?: string) => go(href(p.filters, { deal: id, aba: tab && tab !== "resumo" ? tab : undefined }));
  const closeDeal = () => go(href(p.filters));
  const refresh = (text?: string) => { if (text) setMsg({ ok: true, text }); router.refresh(); };
  const done = (r: Res) => { if (!r.ok) setMsg({ ok: false, text: r.error ?? "Não foi possível concluir." }); else refresh(r.message); };

  const handlers: KanbanHandlers = {
    open: openDeal,
    move: (card, stage, beforeId) => {
      if (stage.kind === "won") return setWin(card);
      if (stage.kind === "lost") return setLose(card);
      setCards((cs) => cs.map((c) => (c.id === card.id ? { ...c, stage_id: stage.id, stage_entered_at: c.stage_id === stage.id ? c.stage_entered_at : new Date().toISOString() } : c)));
      start(async () => { const r = await moveOppAction(card.id, stage.id, beforeId); if (!r.ok) setCards(p.cards); done(r); });
    },
    newDeal: (stageId) => setCreating(stageId),
    followUp: async (id, at) => { const r = await followUpAction(id, at); done(r); return r.ok; },
    stageMenu: (stage, a) => {
      if (a === "edit") return setEditStage(stage);
      if (a === "delete") return setDelStage(stage);
      start(async () => done(await moveStageAction(stage.id, a === "left" ? -1 : 1)));
    },
  };
  // contagens/valores das colunas com a movimentação otimista
  const stages = useMemo(() => p.stages.map((s) => {
    const inStage = cards.filter((c) => c.stage_id === s.id);
    return { ...s, count: inStage.length, total: inStage.reduce((a, c) => a + Number(c.value ?? 0), 0).toFixed(2) };
  }), [p.stages, cards]);

  const VIEWS: [View, string, typeof List][] = [["kanban", "Kanban", KanbanSquare], ["lista", "Lista", List], ["agenda", "Agenda", CalendarDays], ["dashboard", "Dashboard", BarChart3]];
  return (
    <div>
      {/* cabeçalho */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="min-w-0">
          <h1 className="text-[24px] font-bold leading-tight text-ink">CRM Comercial</h1>
          <p className="text-[14px] text-muted">Funil de vendas, atendimento e resultados da equipe em um só lugar.</p>
        </div>
        {p.pipelines.length > 1 && (
          <select aria-label="Funil" className="input w-auto py-2 font-semibold" value={p.pipeline.id} onChange={(e) => setFilters({ ...p.filters, funil: e.target.value, etapa: undefined })}>
            {p.pipelines.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        )}
        {(nav || pending) && <Loader2 className="h-5 w-5 animate-spin text-brand" aria-label="Carregando" />}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <nav className="flex gap-0.5 rounded-lg bg-surface p-1 ring-1 ring-line" aria-label="Formas de visualizar">
            {VIEWS.map(([k, l, Icon]) => (
              <button key={k} aria-current={p.view === k ? "page" : undefined} onClick={() => go(filtersQuery(p.filters, { v: k === "kanban" ? undefined : k }) ? `${path}?${filtersQuery(p.filters, { v: k === "kanban" ? undefined : k })}` : path)}
                className={clsx("flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[14px] font-semibold", p.view === k ? "bg-white text-brand-dark shadow-sm" : "text-muted hover:text-ink")}>
                <Icon className="h-4 w-4" />{l}
              </button>
            ))}
          </nav>
          {p.isAdmin && <button className="btn btn-secondary" onClick={() => setSettings(true)}><Settings2 className="h-4 w-4" />Personalizar</button>}
          <button className="btn btn-primary" onClick={() => setCreating("")}><Plus className="h-5 w-5" />Nova negociação</button>
        </div>
      </div>

      <KpiStrip k={p.kpis} onLate={() => setFilters({ ...p.filters, atrasados: "1" })} />
      <FilterBar p={p} setFilters={setFilters} onMsg={setMsg} />

      {msg && <div role={msg.ok ? "status" : "alert"} className={clsx("mb-3 flex items-center gap-2 rounded-lg border px-4 py-2.5 text-[15px] font-medium", msg.ok ? "border-brand/25 bg-brand-light text-brand-dark" : "border-danger/25 bg-danger-light text-danger")}>
        <span className="flex-1">{msg.text}</span><button aria-label="Fechar aviso" onClick={() => setMsg(null)}><X className="h-4 w-4" /></button></div>}

      {p.view === "kanban" && (
        cards.length === 0 && activeFilterCount(p.filters) > 0
          ? <div className="panel p-10 text-center"><p className="text-[16px] font-semibold">Nenhuma negociação com esses filtros.</p><button className="btn btn-secondary mt-3" onClick={() => setFilters({ funil: p.filters.funil })}>Limpar filtros</button></div>
          : <Kanban stages={stages} cards={cards} fields={p.cardFields} handlers={handlers} isAdmin={p.isAdmin} canWhatsapp={p.canWhatsapp} />
      )}
      {p.view === "lista" && p.list && <ListView rows={p.list} sort={p.sort} isSeller={p.isSeller} open={openDeal} sortHref={(s) => `${path}?${filtersQuery(p.filters, { v: "lista", ordem: s === "recentes" ? undefined : s })}`} />}
      {p.view === "agenda" && p.agenda && <AgendaView items={p.agenda} open={openDeal} onChanged={() => router.refresh()} />}
      {p.view === "dashboard" && p.dashboard && <DashboardView d={p.dashboard} isAdmin={p.isAdmin} />}

      {p.detail && (
        <DealDrawer key={p.detail.deal.id} d={p.detail} tab={p.dealTab} isAdmin={p.isAdmin} onClose={closeDeal}
          onWin={() => setWin(p.detail!.deal)} onLose={() => setLose(p.detail!.deal)} onChanged={(m) => refresh(m)} />
      )}
      <WinModal card={win} onClose={() => setWin(null)} onDone={(r) => { setWin(null); done(r); }} />
      <LoseModal card={lose} reasons={p.lostReasons} onClose={() => setLose(null)} onDone={(r) => { setLose(null); done(r); }} />
      {creating !== null && <CreateModal stages={p.stages.filter((s) => s.kind === "open")} stageId={creating} pipelineId={p.pipeline.id} team={p.options.sellers} isAdmin={p.isAdmin}
        products={p.options.products} onClose={() => setCreating(null)} onDone={(r, id) => { setCreating(null); done(r); if (r.ok && id) openDeal(id); }} />}
      {p.isAdmin && <>
        <SettingsModal open={settings} onClose={() => setSettings(false)} pipeline={p.pipeline} pipelines={p.pipelines} stages={p.stages} cardFields={p.cardFields} automation={p.automation}
          onDone={(m, goPipe) => { if (goPipe !== undefined) { setSettings(false); setFilters({ ...p.filters, funil: goPipe || undefined, etapa: undefined }); if (m) setMsg({ ok: true, text: m }); } else refresh(m); }} />
        <StageEditModal key={editStage?.id ?? "x"} stage={editStage} pipelineId={p.pipeline.id} onClose={() => setEditStage(null)} onDone={refresh} />
        <StageDeleteModal key={delStage?.id ?? "y"} stage={delStage} stages={p.stages} onClose={() => setDelStage(null)} onDone={refresh} />
      </>}
    </div>
  );
}

// ---------------------------------------------------------------- indicadores
function KpiStrip({ k, onLate }: { k: CrmKpis; onLate: () => void }) {
  const items: { label: string; value: string; icon: typeof Users; tone?: string; onClick?: () => void; hint?: string }[] = [
    { label: "Total de leads", value: fmtInt(k.total), icon: Users },
    { label: "Novos hoje", value: fmtInt(k.new_today), icon: Sparkles },
    { label: "Em andamento", value: fmtInt(k.open), icon: Handshake },
    { label: "Valor em negociação", value: moneyShort(k.open_value), icon: DollarSign, hint: fmtMoney(k.open_value) },
    { label: "Vendas", value: fmtInt(k.won), icon: Trophy },
    { label: "Faturamento", value: moneyShort(k.revenue), icon: TrendingUp, hint: fmtMoney(k.revenue) },
    { label: "Conversão", value: k.conversion == null ? "—" : `${String(k.conversion).replace(".", ",")}%`, icon: Percent, hint: `${k.won} ganhas de ${k.won + k.lost} encerradas` },
    { label: "Sem atendimento", value: fmtInt(k.unattended), icon: UserX, tone: k.unattended ? "text-[#64748B]" : undefined, hint: "Leads em aberto ainda sem nenhuma interação" },
    { label: "Atrasados", value: fmtInt(k.late), icon: AlertTriangle, tone: k.late ? "text-danger" : undefined, onClick: k.late ? onLate : undefined, hint: "Retorno vencido ou prazo da etapa estourado — clique para filtrar" },
  ];
  return (
    <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 2xl:grid-cols-9" data-testid="crm-kpis">
      {items.map((i) => {
        const Body = (
          <>
            <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-muted"><i.icon className="h-3.5 w-3.5" />{i.label}</p>
            <p className={clsx("mt-0.5 text-[20px] font-bold tabular-nums leading-tight text-ink", i.tone)}>{i.value}</p>
          </>
        );
        const cls = "rounded-xl border border-line bg-white px-3 py-2.5 text-left shadow-[0_1px_2px_rgba(16,24,40,0.05)]";
        return i.onClick
          ? <button key={i.label} title={i.hint} onClick={i.onClick} className={clsx(cls, "hover:border-danger/40")}>{Body}</button>
          : <div key={i.label} title={i.hint} className={cls}>{Body}</div>;
      })}
    </div>
  );
}

// ---------------------------------------------------------------- filtros
function FilterBar({ p, setFilters, onMsg }: { p: WorkspaceProps; setFilters: (f: CrmFilters) => void; onMsg: (m: { ok: boolean; text: string }) => void }) {
  const f = p.filters;
  const [q, setQ] = useState(f.q ?? "");
  useEffect(() => setQ(f.q ?? ""), [f.q]);
  const [more, setMore] = useState(() => !!(f.empresa || f.produto || f.de || f.ate || f.campanha || f.prioridade));
  const [savedOpen, setSavedOpen] = useState(false);
  const [pending, start] = useTransition();
  const set = (k: keyof CrmFilters, v: string) => setFilters({ ...f, [k]: v || undefined });
  const count = activeFilterCount(f);
  const sel = "input w-auto py-1.5 text-[14px]";
  return (
    <div className="mb-3 rounded-xl border border-line bg-white p-2.5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <div className="flex flex-wrap items-center gap-2">
        <form className="relative" onSubmit={(e) => { e.preventDefault(); set("q", q.trim()); }}>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input aria-label="Buscar por nome ou telefone" className="input w-64 py-1.5 pl-8 text-[14px]" placeholder="Buscar nome, empresa ou telefone" value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => q.trim() !== (f.q ?? "") && set("q", q.trim())} />
        </form>
        {!p.isSeller && (
          <select aria-label="Vendedor" className={sel} value={f.vendedor ?? ""} onChange={(e) => set("vendedor", e.target.value)}>
            <option value="">Todos os vendedores</option><option value="none">Sem responsável</option>
            {p.options.sellers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
        <select aria-label="Etapa" className={sel} value={f.etapa ?? ""} onChange={(e) => set("etapa", e.target.value)}>
          <option value="">Todas as etapas</option>{p.options.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select aria-label="Origem" className={sel} value={f.origem ?? ""} onChange={(e) => set("origem", e.target.value)}>
          <option value="">Todas as origens</option>{Object.entries(SOURCE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <label className={clsx("flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[14px] font-medium", f.atrasados ? "border-danger/40 bg-danger-light text-danger" : "border-line text-ink")}>
          <input type="checkbox" className="h-4 w-4 accent-[#DC2626]" checked={!!f.atrasados} onChange={(e) => set("atrasados", e.target.checked ? "1" : "")} />Atrasados
        </label>
        <label className={clsx("flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[14px] font-medium", f.parados ? "border-warning/40 bg-warning-light text-warning" : "border-line text-ink")}>
          <input type="checkbox" className="h-4 w-4 accent-brand" checked={!!f.parados} onChange={(e) => set("parados", e.target.checked ? "1" : "")} /><Clock3 className="h-3.5 w-3.5" />Sem movimentação
        </label>
        <button className="btn btn-ghost btn-sm" onClick={() => setMore(!more)} aria-expanded={more}><Filter className="h-4 w-4" />Mais filtros<ChevronDown className={clsx("h-4 w-4 transition", more && "rotate-180")} /></button>
        <div className="ml-auto flex items-center gap-1.5">
          {count > 0 && <button className="btn btn-ghost btn-sm" onClick={() => { setQ(""); setFilters({ funil: f.funil }); }}><XCircle className="h-4 w-4" />Limpar filtros ({count})</button>}
          <div className="relative">
            <button className="btn btn-secondary btn-sm" onClick={() => setSavedOpen(!savedOpen)} aria-expanded={savedOpen}><Bookmark className="h-4 w-4" />Filtros salvos{p.saved.length ? ` (${p.saved.length})` : ""}</button>
            {savedOpen && (<>
              <div className="fixed inset-0 z-20" onClick={() => setSavedOpen(false)} />
              <div className="panel absolute right-0 top-9 z-30 w-72 p-2 shadow-xl">
                {p.saved.length === 0 && <p className="px-2 py-2 text-[13.5px] text-muted">Nenhum filtro salvo ainda.</p>}
                <ul>{p.saved.map((s) => (
                  <li key={s.id} className="flex items-center gap-1">
                    <button className="flex-1 truncate rounded-md px-2 py-1.5 text-left text-[14.5px] hover:bg-surface" onClick={() => { setSavedOpen(false); setFilters({ ...s.filters, funil: s.filters.funil ?? f.funil }); }}>{s.name}</button>
                    <button aria-label={`Excluir filtro ${s.name}`} disabled={pending} className="rounded p-1.5 text-muted hover:text-danger" onClick={() => start(async () => { await deleteFilterAction(s.id); setFilters({ ...f }); })}><Trash2 className="h-3.5 w-3.5" /></button>
                  </li>))}
                </ul>
                <button className="btn btn-primary btn-sm mt-2 w-full" disabled={count === 0 || pending} title={count === 0 ? "Aplique algum filtro para salvar" : undefined}
                  onClick={() => { const n = prompt("Nome do filtro (ex.: Atrasados da equipe):"); if (n?.trim()) start(async () => { const r = await saveFilterAction(n.trim(), f); onMsg(r.ok ? { ok: true, text: r.message ?? "Filtro salvo." } : { ok: false, text: r.error ?? "Erro" }); if (r.ok) { setSavedOpen(false); setFilters({ ...f }); } }); }}>
                  Salvar filtros atuais</button>
              </div>
            </>)}
          </div>
        </div>
      </div>
      {more && (
        <div className="mt-2 flex flex-wrap items-end gap-2 border-t border-line pt-2">
          <TextFilter label="Empresa do cliente" value={f.empresa} onApply={(v) => set("empresa", v)} />
          <TextFilter label="Produto" value={f.produto} onApply={(v) => set("produto", v)} list={p.options.products} />
          <div><label className="block text-[12px] font-semibold text-muted" htmlFor="f-camp">Campanha</label>
            <select id="f-camp" className={sel} value={f.campanha ?? ""} onChange={(e) => set("campanha", e.target.value)}>
              <option value="">Todas</option>{p.options.campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></div>
          <div><label className="block text-[12px] font-semibold text-muted" htmlFor="f-prio">Prioridade</label>
            <select id="f-prio" className={sel} value={f.prioridade ?? ""} onChange={(e) => set("prioridade", e.target.value)}>
              <option value="">Todas</option>{(["high", "normal", "low"] as Priority[]).map((x) => <option key={x} value={x}>{PRIORITY_LABEL[x]}</option>)}
            </select></div>
          <div><label className="block text-[12px] font-semibold text-muted" htmlFor="f-de">Entrada de</label><input id="f-de" type="date" className={sel} value={f.de ?? ""} onChange={(e) => set("de", e.target.value)} /></div>
          <div><label className="block text-[12px] font-semibold text-muted" htmlFor="f-ate">até</label><input id="f-ate" type="date" className={sel} value={f.ate ?? ""} onChange={(e) => set("ate", e.target.value)} /></div>
        </div>
      )}
    </div>
  );
}

function TextFilter({ label, value, onApply, list }: { label: string; value?: string; onApply: (v: string) => void; list?: string[] }) {
  const [v, setV] = useState(value ?? "");
  useEffect(() => setV(value ?? ""), [value]);
  const id = `f-${label.replace(/\W/g, "")}`;
  return (
    <form onSubmit={(e) => { e.preventDefault(); onApply(v.trim()); }}>
      <label className="block text-[12px] font-semibold text-muted" htmlFor={id}>{label}</label>
      <input id={id} className="input w-44 py-1.5 text-[14px]" value={v} list={list ? `${id}-l` : undefined} onChange={(e) => setV(e.target.value)} onBlur={() => v.trim() !== (value ?? "") && onApply(v.trim())} />
      {list && <datalist id={`${id}-l`}>{list.map((x) => <option key={x} value={x} />)}</datalist>}
    </form>
  );
}

// ---------------------------------------------------------------- venda / perda / nova negociação
function WinModal({ card, onClose, onDone }: { card: Mini | null; onClose: () => void; onDone: (r: Res) => void }) {
  const [amount, setAmount] = useState(""); const [notes, setNotes] = useState(""); const [err, setErr] = useState<string | null>(null); const [pending, start] = useTransition();
  return (
    <Modal open={!!card} onClose={onClose} title="Registrar venda" description={card ? `${card.contact_name ?? ""} — a venda atualiza o dashboard, o vendedor e a campanha de origem.` : ""}>
      <label className="label" htmlFor="win-amount">Valor da venda (R$)</label>
      <input id="win-amount" className="input text-[17px]" inputMode="decimal" placeholder={card?.value ? String(card.value).replace(".", ",") : "0,00"} value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
      <label className="label mt-3" htmlFor="win-notes">Observações <span className="font-normal text-muted">(opcional)</span></label>
      <textarea id="win-notes" className="input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      {err && <p role="alert" className="mt-2 text-[14px] font-medium text-danger">{err}</p>}
      <div className="mt-5 flex justify-end gap-2"><button className="btn btn-secondary" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={pending} onClick={() => start(async () => { const r = await winOppAction(card!.id, amount || String(card!.value ?? ""), notes); if (!r.ok) setErr(r.error); else { setAmount(""); setNotes(""); setErr(null); onDone(r); } })}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trophy className="h-4 w-4" />}Registrar venda</button></div>
    </Modal>
  );
}

function LoseModal({ card, reasons, onClose, onDone }: { card: Mini | null; reasons: string[]; onClose: () => void; onDone: (r: Res) => void }) {
  const [reason, setReason] = useState(""); const [other, setOther] = useState(""); const [err, setErr] = useState<string | null>(null); const [pending, start] = useTransition();
  return (
    <Modal open={!!card} onClose={onClose} title="Venda perdida" description="O motivo é obrigatório e alimenta o dashboard de perdas.">
      <div className="grid gap-2 sm:grid-cols-2">{reasons.map((r) => (
        <label key={r} className={clsx("flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-[15px]", reason === r ? "border-brand bg-brand-50" : "border-line")}>
          <input type="radio" className="accent-brand" checked={reason === r} onChange={() => setReason(r)} />{r}</label>))}</div>
      {reason === "Outro" && <input className="input mt-3" placeholder="Descreva o motivo" value={other} onChange={(e) => setOther(e.target.value)} aria-label="Outro motivo" />}
      {err && <p role="alert" className="mt-2 text-[14px] font-medium text-danger">{err}</p>}
      <div className="mt-5 flex justify-end gap-2"><button className="btn btn-secondary" onClick={onClose}>Cancelar</button>
        <button className="btn btn-danger" disabled={pending || !reason || (reason === "Outro" && !other.trim())} onClick={() => start(async () => { const r = await loseOppAction(card!.id, reason === "Outro" ? other : reason); if (!r.ok) setErr(r.error); else { setReason(""); setOther(""); setErr(null); onDone(r); } })}>
          <XCircle className="h-4 w-4" />Registrar perda</button></div>
    </Modal>
  );
}

type Found = { id: string; name: string | null; organization: string | null; phone_e164: string | null };
function CreateModal({ stages, stageId, pipelineId, team, isAdmin, products, onClose, onDone }: {
  stages: Stage[]; stageId: string; pipelineId: string; team: { id: string; name: string }[]; isAdmin: boolean; products: string[]; onClose: () => void; onDone: (r: Res, id?: string) => void;
}) {
  const [q, setQ] = useState(""); const [results, setResults] = useState<Found[] | null>(null);
  const [contact, setContact] = useState<Found | null>(null);
  const [f, setF] = useState({ title: "", value: "", product: "", priority: "normal" as Priority, stageId: stageId || stages[0]?.id || "", ownerUserId: "" });
  const [err, setErr] = useState<string | null>(null); const [pending, start] = useTransition();
  const search = () => start(async () => { const r = await searchContactsAction(q); setResults(r.ok ? (r.data as Found[]) : []); });
  return (
    <Modal open onClose={onClose} title="Nova negociação" description="A negociação é ligada a um contato da base central (sem duplicar cadastros).">
      {!contact ? (<>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); search(); }}>
          <input className="input" autoFocus aria-label="Buscar contato" placeholder="Nome, empresa ou telefone" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn btn-secondary" disabled={pending}>{pending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Buscar"}</button>
        </form>
        <ul className="mt-3 max-h-64 divide-y divide-line overflow-y-auto rounded-lg border border-line">
          {(results ?? []).map((c) => <li key={c.id}><button className="w-full px-3 py-2 text-left hover:bg-brand-50" onClick={() => setContact(c)}><b>{c.name || c.organization}</b> <span className="text-muted">{formatPhone(c.phone_e164)}</span></button></li>)}
          {results?.length === 0 && <li className="px-3 py-3 text-[14px] text-muted">Nenhum contato encontrado. Para um contato novo, cadastre em Contatos e listas.</li>}
          {results === null && <li className="px-3 py-3 text-[14px] text-muted">Busque o cliente pelo nome, empresa ou telefone.</li>}
        </ul>
      </>) : (<>
        <p className="mb-3 text-[15px]">Cliente: <b>{contact.name || contact.organization}</b> <button className="text-brand-dark underline" onClick={() => setContact(null)}>trocar</button></p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2"><label className="label" htmlFor="n-title">Título</label><input id="n-title" className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Ex.: Instalação de ar-condicionado" /></div>
          <div><label className="label" htmlFor="n-product">Produto ou serviço</label><input id="n-product" className="input" list="n-product-l" value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })} />
            <datalist id="n-product-l">{products.map((x) => <option key={x} value={x} />)}</datalist></div>
          <div><label className="label" htmlFor="n-value">Valor (R$)</label><input id="n-value" className="input" inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} placeholder="0,00" /></div>
          <div><label className="label" htmlFor="n-stage">Etapa</label><select id="n-stage" className="input" value={f.stageId} onChange={(e) => setF({ ...f, stageId: e.target.value })}>
            {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
          <div><label className="label" htmlFor="n-priority">Prioridade</label><select id="n-priority" className="input" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as Priority })}>
            {(["high", "normal", "low"] as Priority[]).map((x) => <option key={x} value={x}>{PRIORITY_LABEL[x]}</option>)}</select></div>
          {isAdmin && <div className="sm:col-span-2"><label className="label" htmlFor="n-owner">Vendedor</label><select id="n-owner" className="input" value={f.ownerUserId} onChange={(e) => setF({ ...f, ownerUserId: e.target.value })}>
            <option value="">Responsável atual do contato</option>{team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>}
        </div>
        {err && <p role="alert" className="mt-2 text-[14px] font-medium text-danger">{err}</p>}
        <div className="mt-5 flex justify-end gap-2"><button className="btn btn-secondary" onClick={onClose}>Cancelar</button>
          <button className="btn btn-primary" disabled={pending} onClick={() => start(async () => {
            const r = await createOppAction({ contactId: contact.id, ...f, pipelineId });
            if (!r.ok) setErr(r.error); else onDone(r, (r.data as { id?: string } | undefined)?.id);
          })}>{pending && <Loader2 className="h-4 w-4 animate-spin" />}Criar negociação</button></div>
      </>)}
    </Modal>
  );
}
