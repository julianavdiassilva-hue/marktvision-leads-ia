"use client";
import clsx from "clsx";
import Link from "next/link";
import { useTransition } from "react";
import { AlertTriangle, ArrowDownUp, CalendarCheck2, CalendarClock, CheckCircle2, Circle, Clock3, Loader2, Phone } from "lucide-react";
import { taskDoneAction } from "@/app/actions/crm";
import { ColumnChart, HBarChart } from "@/components/charts/charts";
import { Empty, Panel } from "@/components/ui";
import { IndicatorsTable, Progress } from "@/components/crm/team";
import { SOURCE_LABEL } from "@/lib/labels";
import { formatPhone } from "@/lib/phone";
import { fmtDate, fmtDateTime, fmtInt, fmtMoney } from "@/lib/format";
import { HEALTH_LABEL, PRIORITY_LABEL } from "@/lib/crm";
import type { DealRow } from "@/server/services/crm";
import type { AgendaItem, crmDashboard } from "@/server/services/crm-workspace";
import { Avatar, HealthDot, ago, dur } from "./parts";

// ---------------------------------------------------------------- Lista
const SORTS: [string, string][] = [["recentes", "Mais recentes"], ["valor", "Maior valor"], ["retorno", "Próximo retorno"], ["interacao", "Sem interação há mais tempo"], ["etapa", "Etapa"], ["cliente", "Cliente (A–Z)"]];

export function ListView({ rows, sort, sortHref, open, isSeller }: { rows: DealRow[]; sort: string; sortHref: (s: string) => string; open: (id: string) => void; isSeller: boolean }) {
  return (
    <div className="panel overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 text-[14px]">
        <ArrowDownUp className="h-4 w-4 text-muted" /><span className="text-muted">Ordenar por:</span>
        {SORTS.map(([k, l]) => <Link key={k} href={sortHref(k)} scroll={false} className={clsx("rounded-md px-2 py-1 font-semibold", sort === k ? "bg-brand-light text-brand-dark" : "text-muted hover:text-ink")}>{l}</Link>)}
        <span className="ml-auto text-muted">{fmtInt(rows.length)} negociação(ões)</span>
      </div>
      {rows.length === 0 ? <Empty title="Nenhuma negociação encontrada" description="Ajuste os filtros ou crie uma nova negociação." /> : (
        <div className="overflow-x-auto">
          <table className="table min-w-[1100px]">
            <thead><tr><th>Cliente</th><th>Etapa</th><th className="text-right">Valor</th><th>Produto</th>{!isSeller && <th>Vendedor</th>}<th>Origem</th><th>Situação</th><th>Próximo retorno</th><th>Última interação</th><th>Entrada</th></tr></thead>
            <tbody>{rows.map((c) => (
              <tr key={c.id} className="cursor-pointer hover:bg-brand-50" onClick={() => open(c.id)} data-testid={`linha-${c.contact_name ?? c.id}`}>
                <td><p className="font-semibold">{c.contact_name || c.organization || formatPhone(c.phone_e164)}</p><p className="text-[13px] text-muted">{c.title ?? formatPhone(c.phone_e164)}</p></td>
                <td><span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[14px]"><span className="h-2.5 w-2.5 rounded-full" style={{ background: c.stage_color }} />{c.stage_name}</span>
                  {c.status === "lost" && c.lost_reason && <p className="text-[12.5px] text-danger">{c.lost_reason}</p>}</td>
                <td className="text-right font-semibold tabular-nums">{c.value ? fmtMoney(c.value) : "—"}</td>
                <td className="max-w-[180px] truncate text-[14px]">{c.product ?? "—"}</td>
                {!isSeller && <td><span className="inline-flex items-center gap-1.5 text-[14px]"><Avatar name={c.owner_name} size={22} />{c.owner_name ?? "Sem responsável"}</span></td>}
                <td className="text-[14px]">{c.source ? SOURCE_LABEL[c.source] ?? c.source : "—"}{c.campaign_name && <p className="text-[12.5px] text-muted">{c.campaign_name}</p>}</td>
                <td className="text-[13.5px]">{c.health ? <span className="inline-flex items-center gap-1.5"><HealthDot health={c.health} />{HEALTH_LABEL[c.health]}</span> : c.status === "won" ? <span className="font-semibold text-brand-dark">Venda realizada</span> : <span className="text-danger">Perdida</span>}
                  {c.priority !== "normal" && <p className="text-[12px] text-muted">Prioridade {PRIORITY_LABEL[c.priority].toLowerCase()}</p>}</td>
                <td className={clsx("whitespace-nowrap text-[14px]", c.health === "late" && c.next_follow_up_at && "font-semibold text-danger")}>{c.next_follow_up_at && c.status === "open" ? fmtDateTime(c.next_follow_up_at) : "—"}</td>
                <td className="whitespace-nowrap text-[14px] text-muted">{c.last_interaction_at ? ago(c.last_interaction_at) : "nenhuma"}</td>
                <td className="whitespace-nowrap text-[14px] text-muted">{fmtDate(c.created_at)}<p className="text-[12px]">{dur(c.stage_entered_at)} na etapa</p></td>
              </tr>))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Agenda
export function AgendaView({ items, open, onChanged }: { items: AgendaItem[]; open: (id: string, tab?: string) => void; onChanged: () => void }) {
  const [pending, start] = useTransition();
  const now = new Date();
  const today = now.toLocaleDateString("pt-BR");
  const groups: { key: string; title: string; tone: string; items: AgendaItem[] }[] = [
    { key: "late", title: "Atrasados", tone: "text-danger", items: [] },
    { key: "today", title: "Hoje", tone: "text-brand-dark", items: [] },
  ];
  const byDay = new Map<string, AgendaItem[]>();
  for (const i of items) {
    const d = new Date(i.at);
    if (!i.done && d < now) groups[0].items.push(i);
    else if (d.toLocaleDateString("pt-BR") === today) groups[1].items.push(i);
    else if (d > now) { const k = d.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" }); byDay.set(k, [...(byDay.get(k) ?? []), i]); }
  }
  for (const [k, v] of byDay) groups.push({ key: k, title: k.charAt(0).toUpperCase() + k.slice(1), tone: "text-ink", items: v });
  if (!items.length) return <div className="panel"><Empty title="Nenhum retorno ou tarefa nos próximos 14 dias" description="Agende retornos pelos cartões do Kanban ou no painel da negociação." /></div>;
  return (
    <div className="grid gap-4 lg:grid-cols-2" data-testid="agenda">
      {groups.filter((g) => g.items.length).map((g) => (
        <Panel key={g.key} title={<span className={clsx("inline-flex items-center gap-2", g.tone)}>{g.key === "late" ? <AlertTriangle className="h-4 w-4" /> : <CalendarClock className="h-4 w-4" />}{g.title} <span className="text-[13px] font-normal text-muted">({g.items.length})</span></span>} padded={false}>
          <ul className="divide-y divide-line">
            {g.items.map((i) => (
              <li key={`${i.kind}-${i.id}`} className="flex items-center gap-3 px-4 py-2.5">
                {i.kind === "task" ? (
                  <button aria-label={i.done ? `Reabrir tarefa ${i.title}` : `Concluir tarefa ${i.title}`} disabled={pending} onClick={() => start(async () => { await taskDoneAction(i.id, !i.done); onChanged(); })} className="text-brand">
                    {i.done ? <CheckCircle2 className="h-5 w-5" /> : <Circle className="h-5 w-5 text-muted hover:text-brand" />}
                  </button>
                ) : <CalendarCheck2 className="h-5 w-5 text-brand" aria-hidden />}
                <button className="min-w-0 flex-1 text-left" onClick={() => open(i.opportunity_id, i.kind === "task" ? "tarefas" : "resumo")}>
                  <p className={clsx("truncate text-[14.5px] font-semibold", i.done && "text-muted line-through")}>{i.contact_name ?? "Cliente"} · <span className="font-normal">{i.kind === "task" ? i.title : "Retorno agendado"}</span></p>
                  <p className="truncate text-[12.5px] text-muted">{i.stage_name}{i.owner_name ? ` · ${i.owner_name}` : ""}{i.phone_e164 ? ` · ${formatPhone(i.phone_e164)}` : ""}</p>
                </button>
                <span className={clsx("inline-flex items-center gap-1 whitespace-nowrap text-[13px] tabular-nums", g.key === "late" ? "font-semibold text-danger" : "text-muted")}><Clock3 className="h-3.5 w-3.5" />
                  {g.key === "today" ? new Date(i.at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : g.key === "late" ? fmtDateTime(i.at) : new Date(i.at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>
                {i.phone_e164 && <a href={`tel:${i.phone_e164}`} aria-label="Ligar" className="rounded-md p-1.5 text-muted hover:bg-brand-light hover:text-brand-dark"><Phone className="h-4 w-4" /></a>}
              </li>
            ))}
          </ul>
        </Panel>
      ))}
      {pending && <Loader2 className="h-5 w-5 animate-spin text-brand" />}
    </div>
  );
}

// ---------------------------------------------------------------- Dashboard
type Dash = Awaited<ReturnType<typeof crmDashboard>>;
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export function DashboardView({ d, isAdmin }: { d: Dash; isAdmin: boolean }) {
  const openFunnel = d.funnel.filter((s) => s.kind === "open");
  const first = openFunnel[0]?.count ?? 0;
  const closedTotal = d.close.won + d.close.lost;
  return (
    <div className="space-y-4" data-testid="crm-dashboard">
      <p className="text-[14px] text-muted">Vendas e perdas de {fmtDate(d.period.from)} a {fmtDate(d.period.to)} (use o filtro de período para mudar). O funil mostra a situação atual das negociações em aberto.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Faturamento no período" value={fmtMoney(d.close.revenue)} hint={`${fmtInt(d.close.won)} venda(s)`} />
        <Tile label="Taxa de conversão" value={closedTotal ? `${Math.round((d.close.won / closedTotal) * 1000) / 10}%`.replace(".", ",") : "—"} hint={`${fmtInt(d.close.won)} ganhas · ${fmtInt(d.close.lost)} perdidas`} />
        <Tile label="Tempo médio de fechamento" value={d.close.days != null ? `${String(d.close.days).replace(".", ",")} dias` : "—"} hint="da entrada até a venda" />
        <Tile label="Previsão de faturamento" value={fmtMoney(d.forecast.weighted)} hint={`ponderada pela etapa · ${fmtMoney(d.forecast.open_value)} em aberto`} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Funil de vendas" description="Negociações em aberto por etapa (valor em negociação ao lado).">
          {openFunnel.length ? <HBarChart data={openFunnel.map((s) => ({ label: s.name, value: s.count, note: `${fmtMoney(s.value)}${first ? ` · ${Math.round((s.count / first) * 100)}%` : ""}` }))} /> : <p className="text-muted">Sem etapas.</p>}
        </Panel>
        <Panel title="Gargalos por etapa" description="Tempo médio parado e negociações acima do prazo da etapa.">
          <table className="table">
            <thead><tr><th>Etapa</th><th className="text-right">Em aberto</th><th className="text-right">Tempo médio</th><th className="text-right">Acima do prazo</th></tr></thead>
            <tbody>{d.bottlenecks.map((b) => (
              <tr key={b.name}>
                <td><span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: b.color }} />{b.name}</span></td>
                <td className="text-right tabular-nums">{fmtInt(b.open)}</td>
                <td className="text-right tabular-nums">{b.avg_days != null ? `${String(b.avg_days).replace(".", ",")} d` : "—"}</td>
                <td className={clsx("text-right tabular-nums", b.over_sla > 0 && "font-semibold text-danger")}>{b.sla_hours ? fmtInt(b.over_sla) : <span className="text-[12.5px] text-muted">sem prazo</span>}</td>
              </tr>))}
            </tbody>
          </table>
        </Panel>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Vendas por dia"><ColumnChart title="Valor vendido" kind="money" data={d.daily.map((x) => ({ label: x.day.slice(8, 10), full: fmtDate(x.day), value: Number(x.value) }))} /></Panel>
        <Panel title="Vendas por mês (últimos 12 meses)"><ColumnChart title="Valor vendido" kind="money" data={d.monthly.map((x) => ({ label: MONTHS[Number(x.month.slice(5)) - 1], full: `${MONTHS[Number(x.month.slice(5)) - 1]}/${x.month.slice(0, 4)}`, value: Number(x.value) }))} /></Panel>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Resultado por campanha">
          {d.byCampaign.length ? (
            <table className="table"><thead><tr><th>Campanha</th><th className="text-right">Negociações</th><th className="text-right">Vendas</th><th className="text-right">Valor vendido</th></tr></thead>
              <tbody>{d.byCampaign.map((c) => <tr key={c.name}><td>{c.name}</td><td className="text-right tabular-nums">{fmtInt(c.deals)}</td><td className="text-right tabular-nums">{fmtInt(c.won)}</td><td className="text-right font-semibold tabular-nums">{fmtMoney(c.value)}</td></tr>)}</tbody></table>
          ) : <p className="text-muted">Sem negociações.</p>}
        </Panel>
        <Panel title="Conversão por origem do lead">
          {d.bySource.length ? (
            <table className="table"><thead><tr><th>Origem</th><th className="text-right">Negociações</th><th className="text-right">Ganhas</th><th className="text-right">Conversão</th></tr></thead>
              <tbody>{d.bySource.map((s) => <tr key={s.source ?? "x"}><td>{s.source ? SOURCE_LABEL[s.source] ?? s.source : "Não informada"}</td><td className="text-right tabular-nums">{fmtInt(s.deals)}</td><td className="text-right tabular-nums">{fmtInt(s.won)}</td>
                <td className="text-right tabular-nums">{s.won + s.lost ? `${Math.round((s.won / (s.won + s.lost)) * 100)}%` : "—"}</td></tr>)}</tbody></table>
          ) : <p className="text-muted">Sem negociações.</p>}
        </Panel>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Motivos de perda (período)">
          {d.losses.length ? <HBarChart data={d.losses.map((l) => ({ label: l.reason, value: l.count, note: fmtMoney(l.value) }))} /> : <p className="text-muted">Nenhuma perda no período.</p>}
        </Panel>
        <Panel title="Metas x realizado">
          {d.goals.length ? (
            <ul className="divide-y divide-line">{d.goals.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center gap-3 py-2.5">
                <p className="min-w-[160px] flex-1 text-[14.5px] font-semibold">{g.user_name ?? "Equipe"}<span className="block text-[12.5px] font-normal text-muted">{({ sales_amount: "Valor vendido", sales_count: "Quantidade de vendas", leads_attended: "Leads atendidos", opportunities_created: "Negociações criadas" } as Record<string, string>)[g.metric]}</span></p>
                <p className="text-[14px] tabular-nums">{g.metric === "sales_amount" ? `${fmtMoney(g.achieved)} de ${fmtMoney(g.target)}` : `${fmtInt(Number(g.achieved))} de ${fmtInt(Number(g.target))}`}</p>
                <Progress value={g.progress} />
              </li>))}
            </ul>
          ) : <p className="text-[14.5px] text-muted">Nenhuma meta cadastrada para o período. {isAdmin && <Link className="font-semibold text-brand-dark underline" href="/equipe">Cadastrar metas em Equipe</Link>}</p>}
        </Panel>
      </div>
      {isAdmin && (
        <Panel title="Desempenho e ranking dos vendedores" description="Leads recebidos, atendidos e pendentes, vendas, conversão e tempo médio da primeira resposta no período." padded={false}>
          {d.sellers.length ? <IndicatorsTable rows={d.sellers} /> : <p className="p-5 text-muted">Indicadores da equipe indisponíveis (módulo Equipe de vendas não liberado ou sem vendedores).</p>}
        </Panel>
      )}
    </div>
  );
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-line bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.05)]">
      <p className="text-[13px] font-semibold text-muted">{label}</p>
      <p className="mt-1 text-[22px] font-bold tabular-nums text-ink">{value}</p>
      {hint && <p className="text-[12.5px] text-muted">{hint}</p>}
    </div>
  );
}
