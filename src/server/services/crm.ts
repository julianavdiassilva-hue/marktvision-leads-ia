import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AuthContext } from "../auth/core";
import { withScope, type Db } from "../db";
import { AppError, forbidden, invalid, notFound } from "../errors";
import { assertCompany, assertFeature, isCompanyAdmin, scopeOf } from "../guards";
import { recordEvent } from "../events";
import { optionalText, parse, requiredText, uuid } from "../validation";
import { DEFAULT_AUTOMATION, DEFAULT_CARD_FIELDS, type CardField, type CrmAutomation, type CrmFilters, type Health, type Priority } from "@/lib/crm";

export const LOST_REASONS = ["Preço", "Escolheu concorrente", "Sem orçamento no momento", "Sem resposta", "Não tem interesse", "Fora do perfil", "Outro"];

export type Stage = { id: string; name: string; position: number; kind: "open" | "won" | "lost"; color: string; sla_hours: number | null; count: number; total: string };
export type DealRow = {
  id: string; stage_id: string; pipeline_id: string; title: string | null; value: string | null; status: string; priority: Priority; product: string | null;
  contact_id: string; contact_name: string | null; organization: string | null; phone_e164: string | null; source: string | null;
  owner_user_id: string | null; owner_name: string | null; campaign_id: string | null; campaign_name: string | null; conversation_id: string | null;
  next_follow_up_at: string | null; lost_reason: string | null; notes: string | null; position: number; updated_at: string; created_at: string;
  stage_entered_at: string; last_interaction_at: string | null; health: Health | null; stage_name: string; stage_color: string; stage_kind: string;
  won_at: string | null; lost_at: string | null;
};
/** Compatibilidade com o nome anterior. */
export type OppCard = DealRow;
export type Pipeline = { id: string; name: string; is_default: boolean; settings: { cardFields?: CardField[] } };

export const sellerOnly = (ctx: AuthContext, alias = "o") => (ctx.role === "seller" ? `and ${alias}.owner_user_id = '${ctx.user.id}'::uuid` : "");

// ---------------------------------------------------------------- funis
export async function listPipelinesDb(db: Db, companyId: string) {
  return db.query<Pipeline>(`select id, name, is_default, settings from pipelines where company_id = $1 order by is_default desc, position, name`, [companyId]);
}
export async function resolvePipeline(db: Db, companyId: string, pipelineId?: string | null) {
  const p = pipelineId && uuid.safeParse(pipelineId).success
    ? await db.maybeOne<Pipeline>(`select id, name, is_default, settings from pipelines where id = $1 and company_id = $2`, [pipelineId, companyId])
    : await db.maybeOne<Pipeline>(`select id, name, is_default, settings from pipelines where company_id = $1 and is_default`, [companyId]);
  if (!p) throw notFound("Funil não encontrado.");
  return p;
}

export async function crmAutomation(db: Db, companyId: string): Promise<CrmAutomation> {
  const r = await db.maybeOne<{ settings: Partial<CrmAutomation> }>(`select settings from crm_settings where company_id = $1`, [companyId]);
  return { ...DEFAULT_AUTOMATION, ...(r?.settings ?? {}) };
}

/** Registro no histórico da negociação (movimentações, anotações, tarefas...). Atualiza a "última interação". */
export async function logActivity(db: Db, a: { companyId: string; opportunityId: string | null; contactId: string; userId: string | null; type: string;
  title?: string | null; body?: string | null; amount?: number | null; dueAt?: string | null; data?: Record<string, unknown>; touch?: boolean }) {
  const id = randomUUID();
  await db.exec(`insert into crm_activities (id, company_id, opportunity_id, contact_id, user_id, type, title, body, amount, due_at, data) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [id, a.companyId, a.opportunityId, a.contactId, a.userId, a.type, a.title ?? null, a.body ?? null, a.amount ?? null, a.dueAt ?? null, a.data ?? {}]);
  if (a.opportunityId && a.touch !== false) await db.exec(`update opportunities set last_activity_at = now() where id = $1`, [a.opportunityId]);
  return id;
}

// ---------------------------------------------------------------- consulta de negociações (Kanban, Lista, indicadores)
export type DealQuery = CrmFilters & { scope?: "board" | "all" };

/**
 * SQL base das negociações do funil com a situação do atendimento:
 *  late (vermelho) = retorno vencido ou prazo da etapa estourado · due (amarelo) = retorno nas próximas 24h ou 80% do prazo
 *  new (cinza) = nenhum atendimento ainda · ok (verde) = em dia.
 */
export function dealsSql(ctx: AuthContext, companyId: string, pipelineId: string, f: DealQuery, staleDays: number) {
  const p: unknown[] = [companyId, pipelineId];
  const w: string[] = [];
  const add = (v: unknown) => { p.push(v); return `$${p.length}`; };
  if (f.q) { const like = add(`%${f.q}%`); const d = f.q.replace(/\D/g, ""); w.push(`(d.contact_name ilike ${like} or d.organization ilike ${like} or d.title ilike ${like}${d.length >= 3 ? ` or d.phone_e164 like ${add(`%${d}%`)}` : ""})`); }
  if (f.empresa) w.push(`d.organization ilike ${add(`%${f.empresa}%`)}`);
  if (f.vendedor && ctx.role !== "seller") w.push(f.vendedor === "none" ? `d.owner_user_id is null` : uuid.safeParse(f.vendedor).success ? `d.owner_user_id = ${add(f.vendedor)}` : "false");
  if (f.de && /^\d{4}-\d{2}-\d{2}$/.test(f.de)) w.push(`d.created_at >= ${add(f.de)}::date`);
  if (f.ate && /^\d{4}-\d{2}-\d{2}$/.test(f.ate)) w.push(`d.created_at < (${add(f.ate)}::date + 1)`);
  if (f.origem && /^[a-z_]+$/.test(f.origem)) w.push(`d.source = ${add(f.origem)}`);
  if (f.campanha && uuid.safeParse(f.campanha).success) w.push(`d.campaign_id = ${add(f.campanha)}`);
  if (f.produto) w.push(`d.product ilike ${add(`%${f.produto}%`)}`);
  if (f.etapa && uuid.safeParse(f.etapa).success) w.push(`d.stage_id = ${add(f.etapa)}`);
  if (f.prioridade && ["low", "normal", "high"].includes(f.prioridade)) w.push(`d.priority = ${add(f.prioridade)}`);
  if (f.atrasados) w.push(`d.health = 'late'`);
  if (f.parados) w.push(`d.status = 'open' and coalesce(d.last_interaction_at, d.stage_entered_at) < now() - make_interval(days => ${add(staleDays)}::int)`);
  // Kanban: ganhas/perdidas há mais de 30 dias saem do quadro (continuam na lista, no dashboard e nos relatórios)
  if (f.scope === "board") w.push(`(d.status = 'open' or coalesce(d.won_at, d.lost_at, d.updated_at) > now() - interval '30 days')`);
  const sql = `
    with b as (
      select o.id, o.stage_id, o.pipeline_id, o.title, o.value::text as value, o.status, o.priority, o.product, o.contact_id,
             c.name as contact_name, c.organization, c.phone_e164, c.source, o.owner_user_id, u.name as owner_name,
             o.campaign_id, ca.name as campaign_name, o.conversation_id, o.next_follow_up_at, o.lost_reason, o.notes, o.position,
             o.updated_at, o.created_at, o.stage_entered_at, o.won_at, o.lost_at,
             st.name as stage_name, st.color as stage_color, st.kind as stage_kind, st.sla_hours,
             greatest(o.last_activity_at, (select max(m.created_at) from messages m where m.company_id = o.company_id and m.contact_id = o.contact_id
                                             and m.direction = 'outbound' and m.created_at >= o.created_at)) as last_interaction_at
        from opportunities o join contacts c on c.id = o.contact_id join pipeline_stages st on st.id = o.stage_id
        left join users u on u.id = o.owner_user_id left join campaigns ca on ca.id = o.campaign_id
       where o.company_id = $1 and o.pipeline_id = $2 ${sellerOnly(ctx)}
    ), d as (
      select b.*, case
          when b.status <> 'open' then null
          when b.next_follow_up_at < now() then 'late'
          when b.sla_hours is not null and b.stage_entered_at + make_interval(hours => b.sla_hours) < now() then 'late'
          when b.last_interaction_at is null then 'new'
          when b.next_follow_up_at < now() + interval '24 hours' then 'due'
          when b.sla_hours is not null and b.stage_entered_at + make_interval(hours => b.sla_hours) * 0.8 < now() then 'due'
          else 'ok' end as health
        from b
    )
    select * from d ${w.length ? "where " + w.join(" and ") : ""}`;
  return { sql, params: p };
}

export async function getBoard(ctx: AuthContext, f: DealQuery & { ownerId?: string; status?: "open" | "all" } = {}) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "crm");
  // compatibilidade com os parâmetros antigos
  const filters: DealQuery = { ...f, vendedor: f.vendedor ?? f.ownerId, scope: f.scope ?? (f.status === "all" ? "all" : "board") };
  return withScope(scopeOf(ctx), async (db) => {
    const pipeline = await resolvePipeline(db, companyId, f.funil);
    const automation = await crmAutomation(db, companyId);
    const q = dealsSql(ctx, companyId, pipeline.id, filters, automation.staleDays);
    const cards = await db.query<DealRow>(`${q.sql} order by d.position, d.updated_at desc limit 3000`, q.params);
    const stages = (await db.query<Omit<Stage, "count" | "total">>(
      `select id, name, position, kind, color, sla_hours from pipeline_stages where pipeline_id = $1 order by position`, [pipeline.id])).map((s) => {
      const inStage = cards.filter((c) => c.stage_id === s.id);
      return { ...s, count: inStage.length, total: inStage.reduce((a, c) => a + Number(c.value ?? 0), 0).toFixed(2) } as Stage;
    });
    const pipelines = await listPipelinesDb(db, companyId);
    return { pipeline, pipelines, stages, cards, cardFields: pipeline.settings?.cardFields ?? DEFAULT_CARD_FIELDS, automation };
  });
}

// ---------------------------------------------------------------- negociações
const money = z.preprocess((v) => (v === "" || v == null ? null : typeof v === "number" ? v : Number(String(v).replace(/\./g, "").replace(",", "."))),
  z.number({ error: "Valor inválido." }).min(0, "Valor inválido.").max(1e12).nullable());
const oppSchema = z.object({
  contactId: uuid,
  title: optionalText(160),
  value: money.optional(),
  stageId: z.preprocess((v) => (v === "" ? undefined : v), uuid.optional()),
  pipelineId: z.preprocess((v) => (v === "" ? undefined : v), uuid.optional()),
  ownerUserId: z.preprocess((v) => (v === "" ? null : v), uuid.nullable().optional()),
  nextFollowUpAt: z.preprocess((v) => (v === "" ? null : v), z.string().nullable().optional()),
  notes: optionalText(5000),
  product: optionalText(120),
  priority: z.enum(["low", "normal", "high"]).optional(),
});
const toIso = (v: string | null | undefined) => {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw invalid("Data inválida.");
  return d.toISOString();
};

async function loadOpp(db: Db, ctx: AuthContext, id: string) {
  parse(uuid, id);
  const o = await db.maybeOne<{ id: string; contact_id: string; stage_id: string; status: string; owner_user_id: string | null; campaign_id: string | null;
    pipeline_id: string; value: string | null; next_follow_up_at: string | null }>(
    `select o.id, o.contact_id, o.stage_id, o.status, o.owner_user_id, o.campaign_id, o.pipeline_id, o.value::text, o.next_follow_up_at from opportunities o
      where o.id = $1 and o.company_id = $2 ${sellerOnly(ctx)}`, [id, ctx.company!.id]);
  if (!o) throw notFound("Negociação não encontrada.");
  return o;
}
export { loadOpp as loadOpportunity };

export async function createOpportunity(ctx: AuthContext, raw: z.input<typeof oppSchema>) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "crm");
  const i = parse(oppSchema, raw);
  return withScope(scopeOf(ctx), async (db) => {
    const ct = await db.maybeOne<{ owner_user_id: string | null }>(
      `select owner_user_id from contacts c where id = $1 and company_id = $2 ${ctx.role === "seller" ? `and c.owner_user_id = '${ctx.user.id}'::uuid` : ""}`, [i.contactId, companyId]);
    if (!ct) throw notFound("Contato não encontrado.");
    const pipeline = await resolvePipeline(db, companyId, i.pipelineId);
    const stage = i.stageId
      ? await db.maybeOne<{ id: string; kind: string; name: string }>(`select id, kind, name from pipeline_stages where id = $1 and pipeline_id = $2`, [i.stageId, pipeline.id])
      : await db.maybeOne<{ id: string; kind: string; name: string }>(`select id, kind, name from pipeline_stages where pipeline_id = $1 and kind = 'open' order by position limit 1`, [pipeline.id]);
    if (!stage || stage.kind !== "open") throw invalid("Escolha uma etapa em aberto para criar a negociação.");
    let owner = ctx.role === "seller" ? ctx.user.id : (i.ownerUserId ?? ct.owner_user_id ?? ctx.user.id);
    if (owner !== ctx.user.id && !(await db.maybeOne(`select 1 from company_memberships where company_id = $1 and user_id = $2 and is_active`, [companyId, owner]))) owner = ctx.user.id;
    const conv = await db.maybeOne<{ id: string; origin_campaign_id: string | null }>(
      `select id, origin_campaign_id from conversations where contact_id = $1 order by last_message_at desc nulls last limit 1`, [i.contactId]);
    const cc = await db.maybeOne<{ campaign_id: string }>(`select campaign_id from campaign_contacts where contact_id = $1 order by created_at desc limit 1`, [i.contactId]);
    const id = randomUUID();
    await db.exec(
      `insert into opportunities (id, company_id, contact_id, pipeline_id, stage_id, owner_user_id, campaign_id, conversation_id, title, value, next_follow_up_at, notes, product, priority, position)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, (select coalesce(min(position), 0) - 1 from opportunities where stage_id = $5))`,
      [id, companyId, i.contactId, pipeline.id, stage.id, owner, conv?.origin_campaign_id ?? cc?.campaign_id ?? null, conv?.id ?? null, i.title ?? null, i.value ?? null,
       toIso(i.nextFollowUpAt), i.notes ?? null, i.product ?? null, i.priority ?? "normal"]);
    await db.exec(`update contacts set commercial_status = 'negotiating', owner_user_id = coalesce(owner_user_id, $2) where id = $1 and commercial_status not in ('customer')`, [i.contactId, owner]);
    await logActivity(db, { companyId, opportunityId: id, contactId: i.contactId, userId: ctx.user.id, type: "created", title: `Negociação criada em "${stage.name}"`, touch: false });
    await recordEvent(db, ctx, companyId, "opportunity.created", { contactId: i.contactId, campaignId: conv?.origin_campaign_id ?? cc?.campaign_id ?? null, entityType: "opportunity", entityId: id });
    return { id };
  });
}

export async function updateOpportunity(ctx: AuthContext, id: string, raw: Partial<z.input<typeof oppSchema>>) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "crm");
  const i = parse(oppSchema.partial().omit({ contactId: true, stageId: true, pipelineId: true }), raw);
  return withScope(scopeOf(ctx), async (db) => {
    const o = await loadOpp(db, ctx, id);
    let owner = o.owner_user_id;
    if (i.ownerUserId !== undefined && i.ownerUserId !== o.owner_user_id) {
      if (!isCompanyAdmin(ctx)) throw forbidden("Somente o administrador transfere negociações entre vendedores.");
      if (i.ownerUserId && !(await db.maybeOne(`select 1 from company_memberships where company_id = $1 and user_id = $2 and is_active`, [companyId, i.ownerUserId]))) throw invalid("Vendedor inválido.");
      owner = i.ownerUserId ?? null;
    }
    const next = i.nextFollowUpAt === undefined ? o.next_follow_up_at : toIso(i.nextFollowUpAt);
    await db.exec(`update opportunities set title = coalesce($2, title), value = $3, next_follow_up_at = $4, notes = coalesce($5, notes), owner_user_id = $6,
                     product = coalesce($7, product), priority = coalesce($8, priority) where id = $1`,
      [id, i.title ?? null, i.value === undefined ? o.value : i.value, next, i.notes ?? null, owner, i.product ?? null, i.priority ?? null]);
    if (owner !== o.owner_user_id) {
      await db.exec(`update contacts set owner_user_id = $2 where id = $1`, [o.contact_id, owner]);
      await db.exec(`update conversations set assigned_user_id = $2 where contact_id = $1`, [o.contact_id, owner]);
      const name = owner ? (await db.maybeOne<{ name: string }>(`select name from users where id = $1`, [owner]))?.name : null;
      await logActivity(db, { companyId, opportunityId: id, contactId: o.contact_id, userId: ctx.user.id, type: "owner", title: name ? `Responsável alterado para ${name}` : "Negociação sem responsável", data: { to: owner } });
    }
    if (next && next !== o.next_follow_up_at)
      await logActivity(db, { companyId, opportunityId: id, contactId: o.contact_id, userId: ctx.user.id, type: "followup", title: "Retorno agendado", dueAt: next });
  });
}

/** Mover no quadro. Etapas de ganho/perda exigem os dados da venda/perda. */
export async function moveOpportunity(ctx: AuthContext, id: string, stageId: string, beforeId?: string | null) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "crm");
  return withScope(scopeOf(ctx), async (db) => {
    const o = await loadOpp(db, ctx, id);
    parse(uuid, stageId);
    const st = await db.maybeOne<{ id: string; kind: string; name: string }>(`select id, kind, name from pipeline_stages where id = $1 and pipeline_id = $2`, [stageId, o.pipeline_id]);
    if (!st) throw notFound("Etapa não encontrada.");
    if (st.kind === "won") throw new AppError("VALIDATION", "Para mover para a etapa de venda, registre a venda (valor).");
    if (st.kind === "lost") throw new AppError("VALIDATION", "Para mover para a etapa de perda, informe o motivo da perda.");
    // posição: antes do card indicado ou no fim da coluna
    let pos: number;
    if (beforeId && uuid.safeParse(beforeId).success) {
      const b = await db.maybeOne<{ position: number }>(`select position from opportunities where id = $1 and stage_id = $2`, [beforeId, stageId]);
      const prev = b ? await db.maybeOne<{ position: number }>(`select max(position) as position from opportunities where stage_id = $1 and position < $2`, [stageId, b.position]) : null;
      pos = b ? ((prev?.position ?? b.position - 2) + b.position) / 2 : 0;
    } else {
      pos = ((await db.one<{ p: number | null }>(`select max(position) as p from opportunities where stage_id = $1 and id <> $2`, [stageId, id])).p ?? 0) + 1;
    }
    const reopened = o.status !== "open";
    const changed = o.stage_id !== stageId || reopened;
    await db.exec(`update opportunities set stage_id = $2, position = $3, status = 'open', won_at = null, lost_at = null, lost_reason = null,
                     stage_entered_at = case when $4 then now() else stage_entered_at end where id = $1`, [id, stageId, pos, changed]);
    if (reopened) await db.exec(`delete from sales where opportunity_id = $1`, [id]);
    if (changed) {
      const from = await db.maybeOne<{ name: string }>(`select name from pipeline_stages where id = $1`, [o.stage_id]);
      await db.exec(`update contacts set commercial_status = 'negotiating' where id = $1`, [o.contact_id]);
      await logActivity(db, { companyId, opportunityId: id, contactId: o.contact_id, userId: ctx.user.id, type: reopened ? "reopened" : "stage",
        title: reopened ? `Negociação reaberta em "${st.name}"` : `Movida de "${from?.name ?? "—"}" para "${st.name}"`, data: { from: o.stage_id, to: stageId } });
      await recordEvent(db, ctx, companyId, "opportunity.stage_changed", { contactId: o.contact_id, campaignId: o.campaign_id, entityType: "opportunity", entityId: id }, { stage: st.name, reopened });
    }
  });
}

/** Venda: atualiza oportunidade, contato, vendedor e campanha de origem (dashboard e relatórios). */
export async function winOpportunity(ctx: AuthContext, id: string, raw: { amount: unknown; notes?: string }) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "crm");
  const amount = parse(z.preprocess((v) => Number(String(v ?? "").replace(/\./g, "").replace(",", ".")), z.number({ error: "Informe o valor da venda." }).positive("Informe o valor da venda.").max(1e12)), raw.amount);
  return withScope(scopeOf(ctx), async (db) => {
    const o = await loadOpp(db, ctx, id);
    if (o.status === "won") throw new AppError("CONFLICT", "Esta negociação já foi registrada como venda.");
    const won = await db.one<{ id: string }>(`select id from pipeline_stages where pipeline_id = $1 and kind = 'won' order by position limit 1`, [o.pipeline_id]);
    await db.exec(`update opportunities set status = 'won', stage_id = $2, value = $3, won_at = now(), lost_at = null, lost_reason = null, stage_entered_at = now(), next_follow_up_at = null where id = $1`, [id, won.id, amount]);
    await db.exec(`insert into sales (company_id, opportunity_id, contact_id, seller_user_id, campaign_id, amount, notes, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [companyId, id, o.contact_id, o.owner_user_id ?? ctx.user.id, o.campaign_id, amount, raw.notes?.slice(0, 2000) ?? null, ctx.user.id]);
    await db.exec(`update contacts set commercial_status = 'customer' where id = $1`, [o.contact_id]);
    await logActivity(db, { companyId, opportunityId: id, contactId: o.contact_id, userId: ctx.user.id, type: "won", title: "Venda realizada", amount, body: raw.notes?.slice(0, 2000) ?? null });
    await recordEvent(db, ctx, companyId, "opportunity.won", { contactId: o.contact_id, campaignId: o.campaign_id, entityType: "opportunity", entityId: id }, { amount });
  });
}

export async function loseOpportunity(ctx: AuthContext, id: string, reason: string) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "crm");
  const r = parse(requiredText("o motivo da perda", 300), reason);
  return withScope(scopeOf(ctx), async (db) => {
    const o = await loadOpp(db, ctx, id);
    const lost = await db.one<{ id: string }>(`select id from pipeline_stages where pipeline_id = $1 and kind = 'lost' order by position limit 1`, [o.pipeline_id]);
    await db.exec(`update opportunities set status = 'lost', stage_id = $2, lost_reason = $3, lost_at = now(), won_at = null, stage_entered_at = now(), next_follow_up_at = null where id = $1`, [id, lost.id, r]);
    await db.exec(`delete from sales where opportunity_id = $1`, [id]);
    await db.exec(`update contacts set commercial_status = 'lost' where id = $1 and not exists (select 1 from opportunities x where x.contact_id = $1 and x.status in ('open','won') and x.id <> $2)`, [o.contact_id, id]);
    await logActivity(db, { companyId, opportunityId: id, contactId: o.contact_id, userId: ctx.user.id, type: "lost", title: "Negociação perdida", body: r });
    await recordEvent(db, ctx, companyId, "opportunity.lost", { contactId: o.contact_id, campaignId: o.campaign_id, entityType: "opportunity", entityId: id }, { reason: r });
  });
}

// ---------------------------------------------------------------- personalização do funil (administrador)
const stageSchema = z.object({
  name: requiredText("o nome da etapa", 60),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Cor inválida.").default("#008C48"),
  slaHours: z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().int("Prazo inválido.").min(1, "O prazo mínimo é 1 hora.").max(8760).nullable()).optional(),
  pipelineId: z.preprocess((v) => (v === "" ? undefined : v), uuid.optional()),
});
const assertAdmin = (ctx: AuthContext, msg = "Somente o administrador personaliza o funil.") => { if (!isCompanyAdmin(ctx)) throw forbidden(msg); };

export async function saveStage(ctx: AuthContext, raw: z.input<typeof stageSchema>, id?: string) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "crm");
  assertAdmin(ctx);
  const i = parse(stageSchema, raw);
  return withScope(scopeOf(ctx), async (db) => {
    if (id) {
      parse(uuid, id);
      const n = await db.exec(`update pipeline_stages set name = $3, color = $4, sla_hours = $5 where id = $1 and company_id = $2`, [id, companyId, i.name, i.color, i.slaHours ?? null]);
      if (!n) throw notFound("Etapa não encontrada.");
      return { id };
    }
    const p = await resolvePipeline(db, companyId, i.pipelineId);
    // nova etapa entra antes das etapas de ganho/perda
    const pos = (await db.one<{ p: number }>(`select coalesce(max(position), 0) as p from pipeline_stages where pipeline_id = $1 and kind = 'open'`, [p.id])).p + 1;
    await db.exec(`update pipeline_stages set position = position + 1 where pipeline_id = $1 and position >= $2`, [p.id, pos]);
    const sid = randomUUID();
    await db.exec(`insert into pipeline_stages (id, company_id, pipeline_id, name, position, kind, color, sla_hours) values ($1,$2,$3,$4,$5,'open',$6,$7)`,
      [sid, companyId, p.id, i.name, pos, i.color, i.slaHours ?? null]);
    return { id: sid };
  });
}

export async function moveStage(ctx: AuthContext, id: string, direction: -1 | 1) {
  const companyId = assertCompany(ctx);
  assertAdmin(ctx);
  parse(uuid, id);
  return withScope(scopeOf(ctx), async (db) => {
    const st = await db.maybeOne<{ id: string; position: number; kind: string; pipeline_id: string }>(`select id, position, kind, pipeline_id from pipeline_stages where id = $1 and company_id = $2`, [id, companyId]);
    if (!st || st.kind !== "open") throw invalid("Somente etapas em aberto podem ser reordenadas.");
    const other = await db.maybeOne<{ id: string; position: number }>(
      `select id, position from pipeline_stages where pipeline_id = $1 and kind = 'open' and position ${direction < 0 ? "<" : ">"} $2 order by position ${direction < 0 ? "desc" : "asc"} limit 1`, [st.pipeline_id, st.position]);
    if (!other) return;
    await db.exec(`update pipeline_stages set position = $2 where id = $1`, [st.id, other.position]);
    await db.exec(`update pipeline_stages set position = $2 where id = $1`, [other.id, st.position]);
  });
}

/** Exclui a etapa. Se houver negociações, elas são movidas para `transferTo` (obrigatório nesse caso). */
export async function deleteStage(ctx: AuthContext, id: string, transferTo?: string | null) {
  const companyId = assertCompany(ctx);
  assertAdmin(ctx);
  parse(uuid, id);
  return withScope(scopeOf(ctx), async (db) => {
    const st = await db.maybeOne<{ kind: string; pipeline_id: string; name: string }>(`select kind, pipeline_id, name from pipeline_stages where id = $1 and company_id = $2`, [id, companyId]);
    if (!st) throw notFound("Etapa não encontrada.");
    if (st.kind !== "open") throw invalid("As etapas de venda e de perda são obrigatórias.");
    const { open } = await db.one<{ open: number }>(`select count(*)::int as open from pipeline_stages where pipeline_id = $1 and kind = 'open'`, [st.pipeline_id]);
    if (open <= 1) throw invalid("O funil precisa de pelo menos uma etapa em aberto.");
    const deals = await db.query<{ id: string; contact_id: string }>(`select id, contact_id from opportunities where stage_id = $1`, [id]);
    if (deals.length) {
      if (!transferTo) throw new AppError("CONFLICT", `Há ${deals.length} negociação(ões) nesta etapa. Escolha para qual etapa elas serão movidas.`);
      parse(uuid, transferTo);
      const to = await db.maybeOne<{ id: string; name: string }>(`select id, name from pipeline_stages where id = $1 and pipeline_id = $2 and kind = 'open' and id <> $3`, [transferTo, st.pipeline_id, id]);
      if (!to) throw invalid("Etapa de destino inválida.");
      await db.exec(`update opportunities set stage_id = $2, stage_entered_at = now() where stage_id = $1`, [id, to.id]);
      for (const d of deals) await logActivity(db, { companyId, opportunityId: d.id, contactId: d.contact_id, userId: ctx.user.id, type: "stage", title: `Etapa "${st.name}" excluída: movida para "${to.name}"`, touch: false });
    }
    await db.exec(`delete from pipeline_stages where id = $1`, [id]);
  });
}

// ---------------------------------------------------------------- vários funis
const DEFAULT_STAGES: [string, string, "open" | "won" | "lost"][] = [
  ["Novo lead", "#94A3B8", "open"], ["Primeiro contato", "#38BDF8", "open"], ["Em atendimento", "#2563EB", "open"], ["Lead qualificado", "#7C3AED", "open"],
  ["Proposta enviada", "#F97316", "open"], ["Em negociação", "#EAB308", "open"], ["Venda realizada", "#16A34A", "won"], ["Venda perdida", "#DC2626", "lost"],
];
export async function savePipeline(ctx: AuthContext, name: string, id?: string) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "crm");
  assertAdmin(ctx);
  const n = parse(requiredText("o nome do funil", 60), name);
  return withScope(scopeOf(ctx), async (db) => {
    if (id) {
      parse(uuid, id);
      if (!(await db.exec(`update pipelines set name = $3 where id = $1 and company_id = $2`, [id, companyId, n]))) throw notFound("Funil não encontrado.");
      return { id };
    }
    const pid = randomUUID();
    await db.exec(`insert into pipelines (id, company_id, name, is_default, position) values ($1,$2,$3,false,(select coalesce(max(position),0)+1 from pipelines where company_id = $2))`, [pid, companyId, n]);
    for (const [i, [sn, color, kind]] of DEFAULT_STAGES.entries())
      await db.exec(`insert into pipeline_stages (company_id, pipeline_id, name, position, kind, color) values ($1,$2,$3,$4,$5,$6)`, [companyId, pid, sn, i + 1, kind, color]);
    return { id: pid };
  });
}
export async function deletePipeline(ctx: AuthContext, id: string) {
  const companyId = assertCompany(ctx);
  assertAdmin(ctx);
  parse(uuid, id);
  return withScope(scopeOf(ctx), async (db) => {
    const p = await db.maybeOne<{ is_default: boolean }>(`select is_default from pipelines where id = $1 and company_id = $2`, [id, companyId]);
    if (!p) throw notFound("Funil não encontrado.");
    if (p.is_default) throw invalid("O funil principal não pode ser excluído.");
    const { n } = await db.one<{ n: number }>(`select count(*)::int as n from opportunities where pipeline_id = $1`, [id]);
    if (n) throw new AppError("CONFLICT", `Este funil tem ${n} negociação(ões). Mova ou exclua as negociações antes.`);
    await db.exec(`delete from pipelines where id = $1`, [id]);
  });
}
export async function setCardFields(ctx: AuthContext, pipelineId: string, fields: string[]) {
  const companyId = assertCompany(ctx);
  assertAdmin(ctx);
  parse(uuid, pipelineId);
  const valid = fields.filter((f): f is CardField => (DEFAULT_CARD_FIELDS as string[]).includes(f));
  return withScope(scopeOf(ctx), async (db) => {
    if (!(await db.exec(`update pipelines set settings = settings || jsonb_build_object('cardFields', $3::jsonb) where id = $1 and company_id = $2`, [pipelineId, companyId, JSON.stringify(valid)])))
      throw notFound("Funil não encontrado.");
  });
}
export async function setCrmAutomation(ctx: AuthContext, raw: Partial<CrmAutomation>) {
  const companyId = assertCompany(ctx);
  assertAdmin(ctx);
  const i = parse(z.object({
    newLeadMinutes: z.coerce.number().int().min(5, "Mínimo de 5 minutos.").max(10080), staleDays: z.coerce.number().int().min(1).max(90),
    followupReminderMinutes: z.coerce.number().int().min(5).max(1440),
    notifyNewLead: z.boolean(), notifyOverdue: z.boolean(), notifyStale: z.boolean(), notifySla: z.boolean(), notifyManager: z.boolean(),
  }), { ...DEFAULT_AUTOMATION, ...raw });
  return withScope(scopeOf(ctx), (db) => db.exec(
    `insert into crm_settings (company_id, settings) values ($1,$2) on conflict (company_id) do update set settings = excluded.settings, updated_at = now()`, [companyId, i]));
}

export async function contactSearch(ctx: AuthContext, q: string) {
  const companyId = assertCompany(ctx);
  return withScope(scopeOf(ctx), (db) => db.query<{ id: string; name: string | null; organization: string | null; phone_e164: string | null }>(
    `select id, name, organization, phone_e164 from contacts c where company_id = $1 ${ctx.role === "seller" ? `and c.owner_user_id = '${ctx.user.id}'::uuid` : ""}
       and ($2 = '' or name ilike '%' || $2 || '%' or organization ilike '%' || $2 || '%' or (length(regexp_replace($2, '\\D', '', 'g')) >= 3 and phone_e164 like '%' || regexp_replace($2, '\\D', '', 'g') || '%'))
      order by name nulls last limit 15`, [companyId, (q ?? "").trim().slice(0, 80)]));
}
