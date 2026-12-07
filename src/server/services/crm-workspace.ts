import { z } from "zod";
import type { AuthContext } from "../auth/core";
import { withScope } from "../db";
import { forbidden, invalid, notFound } from "../errors";
import { assertCompany, assertFeature, hasFeature, isCompanyAdmin, scopeOf } from "../guards";
import { optionalText, parse, requiredText, uuid } from "../validation";
import { crmAutomation, dealsSql, loadOpportunity, logActivity, resolvePipeline, type DealRow } from "./crm";
import { listGoals, sellerIndicators, type Period } from "./team";
import type { CrmFilters } from "@/lib/crm";

const guard = (ctx: AuthContext) => { const companyId = assertCompany(ctx); assertFeature(ctx, "crm"); return companyId; };

// ---------------------------------------------------------------- painel de indicadores (respeita os filtros)
export type CrmKpis = {
  total: number; new_today: number; open: number; open_value: string; won: number; revenue: string; lost: number;
  conversion: number | null; unattended: number; late: number;
};
export async function crmKpis(ctx: AuthContext, f: CrmFilters): Promise<CrmKpis> {
  const companyId = guard(ctx);
  return withScope(scopeOf(ctx), async (db) => {
    const p = await resolvePipeline(db, companyId, f.funil);
    const a = await crmAutomation(db, companyId);
    const q = dealsSql(ctx, companyId, p.id, { ...f, scope: "all" }, a.staleDays);
    const r = await db.one<Omit<CrmKpis, "conversion">>(
      `select count(*)::int as total,
              count(*) filter (where created_at >= date_trunc('day', now()))::int as new_today,
              count(*) filter (where status = 'open')::int as open,
              coalesce(sum(value::numeric) filter (where status = 'open'), 0)::text as open_value,
              count(*) filter (where status = 'won')::int as won,
              coalesce(sum(value::numeric) filter (where status = 'won'), 0)::text as revenue,
              count(*) filter (where status = 'lost')::int as lost,
              count(*) filter (where health = 'new')::int as unattended,
              count(*) filter (where health = 'late')::int as late
         from (${q.sql}) x`, q.params);
    return { ...r, conversion: r.won + r.lost ? Math.round((r.won / (r.won + r.lost)) * 1000) / 10 : null };
  });
}

/** Lista completa (todas as situações), com ordenação. */
export async function crmList(ctx: AuthContext, f: CrmFilters, sort = "recentes") {
  const companyId = guard(ctx);
  const order: Record<string, string> = {
    recentes: "d.created_at desc", valor: "d.value::numeric desc nulls last", retorno: "d.next_follow_up_at asc nulls last",
    etapa: "d.stage_name, d.created_at desc", cliente: "d.contact_name asc nulls last", interacao: "d.last_interaction_at asc nulls first",
  };
  return withScope(scopeOf(ctx), async (db) => {
    const p = await resolvePipeline(db, companyId, f.funil);
    const a = await crmAutomation(db, companyId);
    const q = dealsSql(ctx, companyId, p.id, { ...f, scope: "all" }, a.staleDays);
    return db.query<DealRow>(`${q.sql} order by ${order[sort] ?? order.recentes} limit 1000`, q.params);
  });
}

// ---------------------------------------------------------------- painel lateral da negociação
export type Activity = { id: string; type: string; title: string | null; body: string | null; amount: string | null; due_at: string | null; done_at: string | null;
  created_at: string; user_name: string | null; data: Record<string, unknown> };
export async function dealDetail(ctx: AuthContext, id: string) {
  const companyId = guard(ctx);
  return withScope(scopeOf(ctx), async (db) => {
    const o = await loadOpportunity(db, ctx, id);
    const a = await crmAutomation(db, companyId);
    const q = dealsSql(ctx, companyId, o.pipeline_id, { scope: "all" }, a.staleDays);
    const deal = await db.one<DealRow>(`select * from (${q.sql}) z where z.id = $${q.params.length + 1}`, [...q.params, id]);
    const contact = await db.one<{ id: string; name: string | null; organization: string | null; phone_e164: string | null; whatsapp_e164: string | null; email: string | null;
      city: string | null; state: string | null; address: string | null; website: string | null; source: string | null; consent_status: string; notes: string | null; created_at: string }>(
      `select id, name, organization, phone_e164, whatsapp_e164, email, city, state, address, website, source, consent_status, notes, created_at from contacts where id = $1`, [o.contact_id]);
    const activities = await db.query<Activity>(
      `select a.id, a.type, a.title, a.body, a.amount::text, a.due_at, a.done_at, a.created_at, u.name as user_name, a.data
         from crm_activities a left join users u on u.id = a.user_id where a.opportunity_id = $1 order by a.created_at desc limit 300`, [id]);
    const conversations = await db.query<{ id: string; connection_name: string | null }>(
      `select cv.id, w.display_name as connection_name from conversations cv left join whatsapp_connections w on w.id = cv.whatsapp_connection_id
        where cv.company_id = $1 and cv.contact_id = $2 order by cv.last_message_at desc nulls last`, [companyId, o.contact_id]);
    const messages = conversations.length ? await db.query<{ id: string; direction: string; body: string | null; media_type: string | null; created_at: string; status: string }>(
      `select id, direction, body, media_type, created_at, status from (select * from messages where company_id = $1 and contact_id = $2 order by created_at desc limit 60) m order by created_at`,
      [companyId, o.contact_id]) : [];
    const team = isCompanyAdmin(ctx) ? await db.query<{ id: string; name: string }>(
      `select u.id, u.name from company_memberships m join users u on u.id = m.user_id where m.company_id = $1 and m.is_active and u.is_active order by u.name`, [companyId]) : [];
    const stages = await db.query<{ id: string; name: string; kind: string; color: string }>(`select id, name, kind, color from pipeline_stages where pipeline_id = $1 order by position`, [o.pipeline_id]);
    return { deal, contact, activities, conversations, messages, team, stages, canWhatsapp: hasFeature(ctx, "conversations") };
  });
}

const activitySchema = z.object({
  type: z.enum(["note", "call", "task", "proposal"]),
  title: optionalText(160),
  body: optionalText(5000),
  dueAt: z.preprocess((v) => (v === "" ? null : v), z.string().nullable().optional()),
  amount: z.preprocess((v) => (v === "" || v == null ? null : typeof v === "number" ? v : Number(String(v).replace(/\./g, "").replace(",", "."))), z.number().min(0).max(1e12).nullable().optional()),
});
/** Anotação, ligação, tarefa ou proposta comercial na negociação. */
export async function addActivity(ctx: AuthContext, opportunityId: string, raw: z.input<typeof activitySchema>) {
  const companyId = guard(ctx);
  const i = parse(activitySchema, raw);
  if (i.type === "note" && !i.body) throw invalid("Escreva a anotação.");
  if (i.type === "task" && (!i.title || !i.dueAt)) throw invalid("Informe a tarefa e a data.");
  if (i.type === "proposal" && (!i.title || i.amount == null)) throw invalid("Informe o título e o valor da proposta.");
  const due = i.dueAt ? new Date(i.dueAt) : null;
  if (due && Number.isNaN(due.getTime())) throw invalid("Data inválida.");
  return withScope(scopeOf(ctx), async (db) => {
    const o = await loadOpportunity(db, ctx, opportunityId);
    const id = await logActivity(db, { companyId, opportunityId, contactId: o.contact_id, userId: ctx.user.id, type: i.type,
      title: i.title ?? (i.type === "call" ? "Ligação registrada" : null), body: i.body ?? null, amount: i.amount ?? null, dueAt: due?.toISOString() ?? null,
      data: i.type === "proposal" ? { status: "sent" } : {} });
    // proposta com valor atualiza o valor da negociação quando ainda não informado
    if (i.type === "proposal") await db.exec(`update opportunities set value = coalesce(value, $2) where id = $1`, [opportunityId, i.amount]);
    return { id };
  });
}

export async function setTaskDone(ctx: AuthContext, activityId: string, done: boolean) {
  const companyId = guard(ctx);
  parse(uuid, activityId);
  return withScope(scopeOf(ctx), async (db) => {
    const a = await db.maybeOne<{ opportunity_id: string | null }>(`select opportunity_id from crm_activities where id = $1 and company_id = $2 and type = 'task'`, [activityId, companyId]);
    if (!a?.opportunity_id) throw notFound("Tarefa não encontrada.");
    await loadOpportunity(db, ctx, a.opportunity_id); // vendedor só altera tarefas das próprias negociações
    await db.exec(`update crm_activities set done_at = case when $2 then now() else null end where id = $1`, [activityId, done]);
    if (done) await db.exec(`update opportunities set last_activity_at = now() where id = $1`, [a.opportunity_id]);
  });
}

/** Agenda o próximo retorno (aparece no cartão, na Agenda e nas automações de lembrete/atraso). */
export async function scheduleFollowUp(ctx: AuthContext, opportunityId: string, at: string, note?: string) {
  const companyId = guard(ctx);
  const d = new Date(at);
  if (!at || Number.isNaN(d.getTime())) throw invalid("Informe a data e a hora do retorno.");
  return withScope(scopeOf(ctx), async (db) => {
    const o = await loadOpportunity(db, ctx, opportunityId);
    if (o.status !== "open") throw invalid("Negociação encerrada: reabra para agendar retorno.");
    await db.exec(`update opportunities set next_follow_up_at = $2 where id = $1`, [opportunityId, d.toISOString()]);
    await logActivity(db, { companyId, opportunityId, contactId: o.contact_id, userId: ctx.user.id, type: "followup", title: "Retorno agendado", body: note?.slice(0, 500) || null, dueAt: d.toISOString() });
  });
}

// ---------------------------------------------------------------- agenda (retornos e tarefas)
export type AgendaItem = { kind: "followup" | "task"; id: string; opportunity_id: string; at: string; title: string; contact_name: string | null;
  phone_e164: string | null; owner_name: string | null; stage_name: string; done: boolean };
export async function crmAgenda(ctx: AuthContext, f: CrmFilters, days = 14) {
  const companyId = guard(ctx);
  return withScope(scopeOf(ctx), async (db) => {
    const p = await resolvePipeline(db, companyId, f.funil);
    const a = await crmAutomation(db, companyId);
    const q = dealsSql(ctx, companyId, p.id, { ...f, scope: "all" }, a.staleDays);
    const lim = `now() + make_interval(days => ${Math.min(Math.max(days, 1), 60)})`;
    const items = await db.query<AgendaItem>(
      `with d as (${q.sql})
       select 'followup' as kind, d.id, d.id as opportunity_id, d.next_follow_up_at as at, coalesce(d.title, 'Retorno') as title, d.contact_name, d.phone_e164,
              d.owner_name, d.stage_name, false as done
         from d where d.status = 'open' and d.next_follow_up_at is not null and d.next_follow_up_at < ${lim}
       union all
       select 'task', t.id, d.id, t.due_at, t.title, d.contact_name, d.phone_e164, d.owner_name, d.stage_name, t.done_at is not null
         from crm_activities t join d on d.id = t.opportunity_id
        where t.type = 'task' and t.due_at < ${lim} and (t.done_at is null or t.done_at > now() - interval '1 day')
       order by at`, q.params);
    return items;
  });
}

// ---------------------------------------------------------------- dashboard gerencial
const periodOfFilters = (f: CrmFilters): Period => {
  const now = new Date();
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  return { from: f.de && /^\d{4}-\d{2}-\d{2}$/.test(f.de) ? f.de : first, to: f.ate && /^\d{4}-\d{2}-\d{2}$/.test(f.ate) ? f.ate : now.toISOString().slice(0, 10) };
};
export async function crmDashboard(ctx: AuthContext, f: CrmFilters) {
  const companyId = guard(ctx);
  const period = periodOfFilters(f);
  // período do dashboard vale para fechamentos (vendas/perdas); o funil mostra a situação atual
  const fNoPeriod: CrmFilters = { ...f, de: undefined, ate: undefined };
  const data = await withScope(scopeOf(ctx), async (db) => {
    const p = await resolvePipeline(db, companyId, f.funil);
    const a = await crmAutomation(db, companyId);
    const q = dealsSql(ctx, companyId, p.id, { ...fNoPeriod, scope: "all" }, a.staleDays);
    const P = q.params.length;
    const params = [...q.params, period.from, period.to];
    const from = `$${P + 1}::date`, to = `($${P + 2}::date + 1)`;
    const closedIn = (col: string) => `${col} >= ${from} and ${col} < ${to}`;
    const funnel = await db.query<{ id: string; name: string; color: string; kind: string; count: number; value: string }>(
      `with d as (${q.sql})
       select s.id, s.name, s.color, s.kind, count(d.id)::int as count, coalesce(sum(d.value::numeric), 0)::text as value
         from pipeline_stages s left join d on d.stage_id = s.id and (d.status = 'open' or ${closedIn("coalesce(d.won_at, d.lost_at)")})
        where s.pipeline_id = $2 group by s.id, s.name, s.color, s.kind, s.position order by s.position`, params);
    const daily = await db.query<{ day: string; count: number; value: string }>(
      `with d as (${q.sql})
       select g::date::text as day, count(d.id)::int as count, coalesce(sum(d.value::numeric), 0)::text as value
         from generate_series(${from}, ${to} - 1, interval '1 day') g left join d on d.status = 'won' and d.won_at >= g and d.won_at < g + interval '1 day'
        group by g order by g`, params);
    const monthly = await db.query<{ month: string; count: number; value: string }>(
      `with d as (${q.sql})
       select to_char(g, 'YYYY-MM') as month, count(d.id)::int as count, coalesce(sum(d.value::numeric), 0)::text as value
         from generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') g
         left join d on d.status = 'won' and d.won_at >= g and d.won_at < g + interval '1 month'
        group by g order by g`, q.params);
    const byCampaign = await db.query<{ name: string; deals: number; won: number; value: string }>(
      `with d as (${q.sql})
       select coalesce(d.campaign_name, 'Sem campanha') as name, count(*)::int as deals, count(*) filter (where d.status = 'won' and ${closedIn("d.won_at")})::int as won,
              coalesce(sum(d.value::numeric) filter (where d.status = 'won' and ${closedIn("d.won_at")}), 0)::text as value
         from d group by 1 order by coalesce(sum(d.value::numeric) filter (where d.status = 'won' and ${closedIn("d.won_at")}), 0) desc, count(*) desc limit 12`, params);
    const bySource = await db.query<{ source: string | null; deals: number; won: number; lost: number }>(
      `with d as (${q.sql})
       select d.source, count(*)::int as deals, count(*) filter (where d.status = 'won')::int as won, count(*) filter (where d.status = 'lost')::int as lost
         from d group by d.source order by deals desc`, q.params);
    const losses = await db.query<{ reason: string; count: number; value: string }>(
      `with d as (${q.sql})
       select coalesce(d.lost_reason, 'Sem motivo') as reason, count(*)::int as count, coalesce(sum(d.value::numeric), 0)::text as value
         from d where d.status = 'lost' and ${closedIn("d.lost_at")} group by 1 order by count desc limit 10`, params);
    const close = await db.one<{ days: string | null; won: number; lost: number; revenue: string }>(
      `with d as (${q.sql})
       select round(avg(extract(epoch from (d.won_at - d.created_at)) / 86400) filter (where d.status = 'won' and ${closedIn("d.won_at")}), 1)::text as days,
              count(*) filter (where d.status = 'won' and ${closedIn("d.won_at")})::int as won,
              count(*) filter (where d.status = 'lost' and ${closedIn("d.lost_at")})::int as lost,
              coalesce(sum(d.value::numeric) filter (where d.status = 'won' and ${closedIn("d.won_at")}), 0)::text as revenue
         from d`, params);
    // previsão: valor em aberto ponderado pela posição da etapa (etapas mais avançadas pesam mais)
    const forecast = await db.one<{ weighted: string; open_value: string }>(
      `with d as (${q.sql}), s as (select id, row_number() over (order by position) as n, count(*) over () as total from pipeline_stages where pipeline_id = $2 and kind = 'open')
       select coalesce(sum(d.value::numeric * s.n / (s.total + 1)), 0)::text as weighted, coalesce(sum(d.value::numeric), 0)::text as open_value
         from d join s on s.id = d.stage_id where d.status = 'open'`, q.params);
    const bottlenecks = await db.query<{ name: string; color: string; open: number; avg_days: string | null; over_sla: number; sla_hours: number | null }>(
      `with d as (${q.sql})
       select s.name, s.color, count(d.id)::int as open, round(avg(extract(epoch from (now() - d.stage_entered_at)) / 86400), 1)::text as avg_days,
              count(d.id) filter (where s.sla_hours is not null and d.stage_entered_at + make_interval(hours => s.sla_hours) < now())::int as over_sla, s.sla_hours
         from pipeline_stages s left join d on d.stage_id = s.id and d.status = 'open'
        where s.pipeline_id = $2 and s.kind = 'open' group by s.id, s.name, s.color, s.position, s.sla_hours order by s.position`, q.params);
    return { pipeline: p, funnel, daily, monthly, byCampaign, bySource, losses, close, forecast, bottlenecks };
  });
  const [sellers, goals] = isCompanyAdmin(ctx) || ctx.role === "seller"
    ? await Promise.all([
        hasFeature(ctx, "sales_team") || ctx.role !== "seller" ? sellerIndicators(ctx, period).catch(() => []) : Promise.resolve([]),
        hasFeature(ctx, "goals") ? listGoals(ctx, period).catch(() => []) : Promise.resolve([]),
      ])
    : [[], []];
  const ranking = [...sellers].filter((s) => ctx.role !== "seller" || s.user_id === ctx.user.id)
    .sort((a, b) => Number(b.sales_amount) - Number(a.sales_amount) || b.sales_count - a.sales_count);
  return { ...data, period, sellers: ranking, goals };
}

// ---------------------------------------------------------------- filtros salvos (por usuário)
export async function listSavedFilters(ctx: AuthContext) {
  const companyId = guard(ctx);
  return withScope(scopeOf(ctx), (db) => db.query<{ id: string; name: string; filters: CrmFilters }>(
    `select id, name, filters from crm_saved_filters where company_id = $1 and user_id = $2 order by name`, [companyId, ctx.user.id]));
}
export async function saveFilter(ctx: AuthContext, name: string, filters: CrmFilters) {
  const companyId = guard(ctx);
  const n = parse(requiredText("o nome do filtro", 60), name);
  const clean = Object.fromEntries(Object.entries(filters ?? {}).filter(([, v]) => typeof v === "string" && v.length <= 120));
  return withScope(scopeOf(ctx), (db) => db.exec(
    `insert into crm_saved_filters (company_id, user_id, name, filters) values ($1,$2,$3,$4)
     on conflict (user_id, company_id, name) do update set filters = excluded.filters`, [companyId, ctx.user.id, n, clean]));
}
export async function deleteFilter(ctx: AuthContext, id: string) {
  const companyId = guard(ctx);
  parse(uuid, id);
  return withScope(scopeOf(ctx), async (db) => {
    if (!(await db.exec(`delete from crm_saved_filters where id = $1 and company_id = $2 and user_id = $3`, [id, companyId, ctx.user.id]))) throw notFound("Filtro não encontrado.");
  });
}

/** Opções dos filtros (vendedores, campanhas, etapas, produtos já usados). */
export async function crmFilterOptions(ctx: AuthContext, pipelineId: string) {
  const companyId = guard(ctx);
  return withScope(scopeOf(ctx), async (db) => ({
    sellers: ctx.role === "seller" ? [] : await db.query<{ id: string; name: string }>(
      `select u.id, u.name from company_memberships m join users u on u.id = m.user_id where m.company_id = $1 and m.is_active and u.is_active order by u.name`, [companyId]),
    campaigns: await db.query<{ id: string; name: string }>(`select id, '#' || number || ' ' || name as name from campaigns where company_id = $1 and not is_archived order by number desc limit 100`, [companyId]),
    stages: await db.query<{ id: string; name: string }>(`select id, name from pipeline_stages where pipeline_id = $1 and company_id = $2 order by position`, [pipelineId, companyId]),
    products: (await db.query<{ product: string }>(`select distinct product from opportunities where company_id = $1 and product is not null order by product limit 100`, [companyId])).map((r) => r.product),
  }));
}

export const ensureSellerCanSee = (ctx: AuthContext) => { if (!ctx.company) throw forbidden(); };
