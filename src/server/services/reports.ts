import type { AuthContext } from "../auth/core";
import { withScope } from "../db";
import { forbidden, invalid } from "../errors";
import { assertCompany, assertFeature, hasFeature, isCompanyAdmin, scopeOf } from "../guards";
import { uuid } from "../validation";
import { listGoals, periodOf, sellerIndicators, type Period } from "./team";
import { SOURCE_LABEL } from "@/lib/labels";
import { APP_TZ } from "@/lib/tz";

/** Declara os 6 filtros com tipo em toda consulta (Postgres exige todos os parâmetros referenciados). */
const F = "with _f as (select $1::uuid as c, $2::date as f, $3::date as t, $4::uuid as s, $5::uuid as ca, $6::text as o) ";

export type GroupBy = "dia" | "semana" | "mes";
export const GROUP_LABEL: Record<GroupBy, string> = { dia: "Por dia", semana: "Por semana", mes: "Por mês" };
const PG_UNIT: Record<GroupBy, string> = { dia: "day", semana: "week", mes: "month" };

export type ReportMeta = { title: string; tab: string; description: string; adminOnly?: boolean; series?: boolean };
export const REPORTS: Record<string, ReportMeta> = {
  resumo: { tab: "Visão geral", title: "Visão geral do período", description: "Os principais números do período em um só lugar: leads, disparos, mensagens, atendimento e vendas." },
  leads: { tab: "Leads por dia", series: true, title: "Leads que chegaram", description: "Clientes que mandaram a primeira mensagem no período: vindos do disparo ou espontâneos (mensagem normal), distribuídos, atendidos e tempo da primeira resposta." },
  disparos: { tab: "Disparos por dia", series: true, title: "Resultados dos disparos", description: "Mensagens de campanha enviadas, entregues, lidas e respondidas por período, com negociações e vendas geradas." },
  respostas: { tab: "Quem respondeu", title: "Clientes que responderam ao disparo", description: "Lista de cada cliente da lista de disparo que respondeu: campanha, horário do envio e da resposta, vendedor e situação no CRM." },
  mensagens: { tab: "Mensagens", series: true, title: "Mensagens por período", description: "Quantidade geral de mensagens: enviadas pelo disparo, pelos vendedores e pela IA; recebidas de clientes do disparo e de conversas normais." },
  vendedores: { tab: "Vendedor por dia", series: true, title: "Atendimento por vendedor", description: "Para cada vendedor e período: leads recebidos, clientes atendidos, mensagens enviadas, tempo de resposta, negociações e vendas." },
  atendimento: { tab: "Desempenho", adminOnly: true, title: "Desempenho dos vendedores", description: "Indicadores por vendedor com nota de desempenho (0–100): 40% taxa de atendimento, 30% conversão e 30% velocidade da primeira resposta." },
  campanhas: { tab: "Campanhas", title: "Campanhas", description: "Envios, entregas, respostas, falhas, negociações e vendas por campanha." },
  prospeccao: { tab: "Prospecção", title: "Prospecção e captação de leads", description: "Leads cadastrados por origem e quanto cada origem gerou de respostas, negociações e vendas." },
  funil: { tab: "Funil do CRM", title: "Funil do CRM por etapa", description: "Negociações em aberto por etapa, valor, tempo médio parado e prazos estourados; ganhas e perdidas no período." },
  vendas: { tab: "Vendas", title: "Vendas", description: "Vendas registradas no período, com vendedor e campanha de origem." },
  perdas: { tab: "Conversão", title: "Conversão e perdas", description: "Negociações ganhas e perdidas, e os motivos de perda." },
  metas: { tab: "Metas", title: "Metas", description: "Metas do período com o realizado." },
};
export type Column = { key: string; label: string; kind?: "int" | "money" | "pct" | "text" | "date" | "datetime" | "min" };
export type Tile = { label: string; value: unknown; kind?: Column["kind"]; hint?: string };
export type Report = {
  type: string; title: string; columns: Column[]; rows: Record<string, unknown>[]; period: Period; groupBy?: GroupBy;
  totals?: Record<string, unknown> | null; tiles?: Tile[]; chart?: { title: string; kind: "int" | "money"; points: { label: string; full: string; value: number }[] } | null;
};
export type ReportFilters = Period & { sellerId?: string; campaignId?: string; source?: string; groupBy?: string };

/** Filtros a partir da URL (página, exportação e impressão usam o mesmo). */
export function reportFiltersOf(sp: Record<string, string | undefined>): ReportFilters {
  return { ...periodOf(sp), sellerId: sp.vendedor, campaignId: sp.campanha, source: sp.origem, groupBy: sp.agrupar };
}

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const WEEK = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
/** Rótulo do período agrupado, recortado ao intervalo escolhido. */
function bucketLabel(b: string, g: GroupBy, p: Period) {
  if (g === "dia") return `${dmy(b)} (${WEEK[new Date(`${b}T12:00:00Z`).getUTCDay()]})`;
  if (g === "mes") return `${MONTHS[Number(b.slice(5, 7)) - 1]}/${b.slice(0, 4)}`;
  const s = b < p.from ? p.from : b, e0 = addDays(b, 6), e = e0 > p.to ? p.to : e0;
  return `${dmy(s).slice(0, 5)} a ${dmy(e)}`;
}
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
const n = (v: unknown) => Number(v ?? 0);

/** Totais das colunas somáveis (o que não é soma — taxas, médias — é calculado à parte por cada relatório). */
function sumTotals(cols: Column[], rows: Record<string, unknown>[], first: string, extra: Record<string, unknown> = {}) {
  const t: Record<string, unknown> = { [first]: "Total" };
  for (const c of cols) if ((c.kind === "int" || c.kind === "money") && !(c.key in extra)) t[c.key] = rows.reduce((a, r) => a + n(r[c.key]), 0);
  return { ...t, ...extra };
}

export async function buildReport(ctx: AuthContext, type: string, f: ReportFilters): Promise<Report> {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "reports");
  const meta = REPORTS[type];
  if (!meta) throw invalid("Relatório inexistente.");
  if (meta.adminOnly && !isCompanyAdmin(ctx)) throw forbidden("Relatório disponível apenas para o administrador.");
  const seller = ctx.role === "seller" ? ctx.user.id : f.sellerId && uuid.safeParse(f.sellerId).success ? f.sellerId : null;
  const campaign = f.campaignId && uuid.safeParse(f.campaignId).success ? f.campaignId : null;
  const source = f.source && /^[a-z_]+$/.test(f.source) ? f.source : null;
  const g: GroupBy = f.groupBy === "semana" || f.groupBy === "mes" ? f.groupBy : "dia";
  const unit = PG_UNIT[g];
  const P = [companyId, f.from, f.to, seller, campaign, source];
  const per = (c: string) => `${c} >= $2::date and ${c} < ($3::date + 1)`;
  const bk = (c: string) => `date_trunc('${unit}', ${c})::date`;
  const buckets = `select g::date as b from generate_series(date_trunc('${unit}', $2::date::timestamp), $3::date::timestamp, interval '1 ${unit}') g`;
  const period = { from: f.from, to: f.to };
  const base = { type, title: meta.title, period, groupBy: meta.series ? g : undefined };
  const label = (rows: Record<string, unknown>[]): Record<string, unknown>[] => rows.map((r) => ({ ...r, periodo: bucketLabel(String(r.b), g, period) }));
  const chartOf = (rows: Record<string, unknown>[], key: string, title: string, kind: "int" | "money" = "int") => ({
    title, kind, points: rows.map((r) => ({ label: g === "dia" ? String(r.b).slice(8, 10) : g === "mes" ? MONTHS[Number(String(r.b).slice(5, 7)) - 1].slice(0, 3) : dmy(String(r.b)).slice(0, 5), full: String(r.periodo), value: n(r[key]) })),
  });

  if (type === "atendimento") {
    const rows = (await sellerIndicators(ctx, f)).filter((r) => !seller || r.user_id === seller).map((r) => {
      const attendance = pct(r.leads_attended, r.leads_received);
      const conversion = pct(r.won, r.won + r.lost);
      const m = r.avg_first_response_min;
      const speed = m == null ? null : m <= 5 ? 100 : m <= 15 ? 80 : m <= 60 ? 60 : m <= 240 ? 30 : 10;
      const parts = [[attendance, 0.4], [conversion, 0.3], [speed, 0.3]].filter(([v]) => v != null) as [number, number][];
      const w = parts.reduce((a, [, x]) => a + x, 0);
      const score = w ? Math.round(parts.reduce((a, [v, x]) => a + v * x, 0) / w) : null;
      const level = score == null ? "Sem dados no período" : score >= 80 ? "Excelente" : score >= 60 ? "Bom" : score >= 40 ? "Regular" : "Precisa melhorar";
      return { ...r, attendance, conversion, score, level };
    }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || n(b.sales_amount) - n(a.sales_amount));
    const columns: Column[] = [{ key: "rank", label: "Posição", kind: "int" }, { key: "name", label: "Vendedor" }, { key: "leads_received", label: "Leads recebidos", kind: "int" },
      { key: "leads_attended", label: "Atendidos", kind: "int" }, { key: "pending", label: "Pendentes", kind: "int" }, { key: "attendance", label: "Taxa de atendimento (%)", kind: "pct" },
      { key: "avg_first_response_min", label: "1ª resposta (média)", kind: "min" }, { key: "open_opportunities", label: "Negociações abertas", kind: "int" },
      { key: "sales_count", label: "Vendas", kind: "int" }, { key: "sales_amount", label: "Valor vendido", kind: "money" }, { key: "conversion", label: "Conversão (%)", kind: "pct" },
      { key: "goal_progress", label: "Meta (%)", kind: "pct" }, { key: "score", label: "Nota", kind: "int" }, { key: "level", label: "Nível de desempenho" }];
    const ranked = rows.map((r, i) => ({ ...r, rank: i + 1 }));
    const t = sumTotals(columns.filter((c) => c.key !== "rank" && c.key !== "score"), ranked, "name");
    return { ...base, columns, rows: ranked,
      totals: { ...t, attendance: pct(n(t.leads_attended), n(t.leads_received)), conversion: pct(ranked.reduce((a, r) => a + r.won, 0), ranked.reduce((a, r) => a + r.won + r.lost, 0)) },
      tiles: [{ label: "Melhor desempenho", value: ranked.find((r) => r.score != null)?.name ?? "—" }, { label: "Leads recebidos", value: t.leads_received, kind: "int" },
        { label: "Taxa de atendimento", value: pct(n(t.leads_attended), n(t.leads_received)), kind: "pct" }, { label: "Valor vendido", value: t.sales_amount, kind: "money" }] };
  }
  if (type === "metas") {
    if (!hasFeature(ctx, "goals")) throw forbidden("A funcionalidade Metas não está liberada.");
    const gl = await listGoals(ctx, f);
    return { ...base, columns: [{ key: "who", label: "Responsável" }, { key: "metric", label: "Indicador" }, { key: "period_start", label: "Início", kind: "date" }, { key: "period_end", label: "Fim", kind: "date" },
      { key: "target", label: "Meta", kind: "int" }, { key: "achieved", label: "Realizado", kind: "int" }, { key: "progress", label: "Atingido (%)", kind: "pct" }],
      rows: gl.map((x) => ({ ...x, who: x.user_name ?? "Equipe", metric: ({ sales_amount: "Valor vendido (R$)", sales_count: "Quantidade de vendas", leads_attended: "Leads atendidos", opportunities_created: "Negociações criadas" } as Record<string, string>)[x.metric] })) };
  }

  // Primeira mensagem de cada cliente (= chegada do lead) e se ele tinha recebido disparo antes.
  const LEADS = `, fi as (select m.contact_id, min(m.created_at) as at from messages m where m.company_id = $1 and m.direction = 'inbound' group by m.contact_id),
    lead as (
      select fi.contact_id, fi.at,
        exists (select 1 from campaign_contacts x where x.contact_id = fi.contact_id and x.company_id = $1 and x.sent_at is not null and x.sent_at <= fi.at) as from_campaign,
        exists (select 1 from conversations cv where cv.contact_id = fi.contact_id and cv.company_id = $1 and cv.assigned_user_id is not null) as assigned,
        (select min(o.created_at) from messages o where o.contact_id = fi.contact_id and o.company_id = $1 and o.direction = 'outbound' and o.sender_type in ('user','ai') and o.status <> 'failed' and o.created_at >= fi.at) as answered_at
      from fi join contacts c on c.id = fi.contact_id
      where fi.at >= $2::date and fi.at < ($3::date + 1)
        and ($4::uuid is null or exists (select 1 from conversations cv where cv.contact_id = fi.contact_id and cv.company_id = $1 and cv.assigned_user_id = $4))
        and ($5::uuid is null or exists (select 1 from campaign_contacts x where x.contact_id = fi.contact_id and x.campaign_id = $5 and x.sent_at <= fi.at))
        and ($6::text is null or c.source = $6))`;
  // Contatos da lista de disparo (com filtros)
  const CC = `, cc as (select x.* from campaign_contacts x join contacts c on c.id = x.contact_id
      where x.company_id = $1 and ($5::uuid is null or x.campaign_id = $5) and ($6::text is null or c.source = $6)
        and ($4::uuid is null or exists (select 1 from conversations cv where cv.contact_id = x.contact_id and cv.company_id = $1 and cv.assigned_user_id = $4)))`;
  // Mensagens com filtros e marcação "cliente do disparo"
  const MSG = `, mm as (select m.*, (m.direction = 'inbound' and exists (select 1 from campaign_contacts x where x.contact_id = m.contact_id and x.company_id = $1 and x.sent_at is not null and x.sent_at <= m.created_at)) as from_camp
      from messages m where m.company_id = $1 and ${per("m.created_at")}
        and ($5::uuid is null or m.campaign_id = $5 or (m.direction = 'inbound' and exists (select 1 from campaign_contacts x where x.contact_id = m.contact_id and x.campaign_id = $5)))
        and ($4::uuid is null or exists (select 1 from conversations cv where cv.id = m.conversation_id and cv.assigned_user_id = $4))
        and ($6::text is null or exists (select 1 from contacts c where c.id = m.contact_id and c.source = $6)))`;

  return withScope(scopeOf(ctx), async (db) => {
    if (type === "leads") {
      const rows = label(await db.query(
        `${F}${LEADS}, nc as (select ${bk("c.created_at")} as b, count(*)::int as qty from contacts c where c.company_id = $1 and ${per("c.created_at")}
              and ($4::uuid is null or c.owner_user_id = $4) and ($6::text is null or c.source = $6)
              and ($5::uuid is null or exists (select 1 from campaign_contacts x where x.contact_id = c.id and x.campaign_id = $5)) group by 1)
         select b.b::text as b, count(l.contact_id)::int as leads, count(l.contact_id) filter (where l.from_campaign)::int as from_campaign,
                count(l.contact_id) filter (where not l.from_campaign)::int as organic, count(l.contact_id) filter (where l.assigned)::int as assigned,
                count(l.contact_id) filter (where l.answered_at is not null)::int as answered, count(l.contact_id) filter (where l.answered_at is null)::int as unanswered,
                round(avg(extract(epoch from (l.answered_at - l.at)) / 60))::int as avg_first_min, coalesce(max(nc.qty), 0) as new_contacts,
                sum(extract(epoch from (l.answered_at - l.at)) / 60) as sum_min
           from (${buckets}) b left join lead l on ${bk("l.at")} = b.b left join nc on nc.b = b.b group by b.b order by b.b`, P));
      const columns: Column[] = [{ key: "periodo", label: "Período" }, { key: "leads", label: "Leads que chegaram", kind: "int" }, { key: "from_campaign", label: "Vindos do disparo", kind: "int" },
        { key: "organic", label: "Mensagem normal (espontâneos)", kind: "int" }, { key: "assigned", label: "Distribuídos a vendedor", kind: "int" }, { key: "answered", label: "Respondidos", kind: "int" },
        { key: "unanswered", label: "Sem resposta", kind: "int" }, { key: "avg_first_min", label: "1ª resposta (média)", kind: "min" }, { key: "new_contacts", label: "Contatos cadastrados", kind: "int" }];
      const answered = rows.reduce((a, r) => a + n(r.answered), 0);
      const t = sumTotals(columns, rows, "periodo", { avg_first_min: answered ? Math.round(rows.reduce((a, r) => a + n(r.sum_min), 0) / answered) : null });
      return { ...base, columns, rows, totals: t, chart: chartOf(rows, "leads", "Leads que chegaram"),
        tiles: [{ label: "Leads que chegaram", value: t.leads, kind: "int" }, { label: "Vindos do disparo", value: t.from_campaign, kind: "int" },
          { label: "Mensagem normal", value: t.organic, kind: "int" }, { label: "Sem resposta", value: t.unanswered, kind: "int" }, { label: "1ª resposta (média)", value: t.avg_first_min, kind: "min" }] };
    }

    if (type === "disparos") {
      const rows = label(await db.query(
        `${F}${CC}, ev as (
            select ${bk("sent_at")} as b, 'sent' as k, 0::numeric as amount from cc where ${per("sent_at")}
            union all select ${bk("delivered_at")}, 'delivered', 0 from cc where ${per("delivered_at")}
            union all select ${bk("read_at")}, 'read', 0 from cc where ${per("read_at")}
            union all select ${bk("replied_at")}, 'replied', 0 from cc where ${per("replied_at")}
            union all select ${bk("o.created_at")}, 'opp', 0 from opportunities o join contacts c on c.id = o.contact_id
              where o.company_id = $1 and o.campaign_id is not null and ${per("o.created_at")} and ($5::uuid is null or o.campaign_id = $5)
                and ($4::uuid is null or o.owner_user_id = $4) and ($6::text is null or c.source = $6)
            union all select ${bk("s.sold_at")}, 'sale', s.amount from sales s join contacts c on c.id = s.contact_id
              where s.company_id = $1 and s.campaign_id is not null and ${per("s.sold_at")} and ($5::uuid is null or s.campaign_id = $5)
                and ($4::uuid is null or s.seller_user_id = $4) and ($6::text is null or c.source = $6))
         select b.b::text as b, count(ev.k) filter (where ev.k = 'sent')::int as sent, count(ev.k) filter (where ev.k = 'delivered')::int as delivered,
                count(ev.k) filter (where ev.k = 'read')::int as read, count(ev.k) filter (where ev.k = 'replied')::int as replied,
                count(ev.k) filter (where ev.k = 'opp')::int as opportunities, count(ev.k) filter (where ev.k = 'sale')::int as sales_count,
                coalesce(sum(ev.amount) filter (where ev.k = 'sale'), 0) as sales_amount
           from (${buckets}) b left join ev on ev.b = b.b group by b.b order by b.b`, P)).map((r) => ({ ...r, rate: pct(n(r.replied), n(r.sent)) }));
      const columns: Column[] = [{ key: "periodo", label: "Período" }, { key: "sent", label: "Enviados", kind: "int" }, { key: "delivered", label: "Entregues", kind: "int" },
        { key: "read", label: "Lidos", kind: "int" }, { key: "replied", label: "Responderam", kind: "int" }, { key: "rate", label: "Taxa de resposta (%)", kind: "pct" },
        { key: "opportunities", label: "Negociações geradas", kind: "int" }, { key: "sales_count", label: "Vendas", kind: "int" }, { key: "sales_amount", label: "Valor vendido", kind: "money" }];
      const t = sumTotals(columns, rows, "periodo");
      t.rate = pct(n(t.replied), n(t.sent));
      return { ...base, columns, rows, totals: t, chart: chartOf(rows, "replied", "Clientes que responderam ao disparo"),
        tiles: [{ label: "Mensagens de disparo enviadas", value: t.sent, kind: "int" }, { label: "Responderam", value: t.replied, kind: "int" },
          { label: "Taxa de resposta", value: t.rate, kind: "pct", hint: "respostas ÷ envios do período" }, { label: "Vendas do disparo", value: t.sales_amount, kind: "money" }] };
    }

    if (type === "respostas") {
      const rows = await db.query(
        `${F}${CC}
         select cc.replied_at, cc.sent_at, '#' || ca.number || ' ' || ca.name as campaign, coalesce(c.name, c.organization) as contact, c.phone_e164 as phone,
                round(extract(epoch from (cc.replied_at - cc.sent_at)) / 60)::int as minutes,
                (select u.name from conversations cv join users u on u.id = cv.assigned_user_id where cv.contact_id = cc.contact_id and cv.company_id = $1 order by cv.last_message_at desc nulls last limit 1) as seller,
                (select st.name || case o.status when 'won' then ' (vendida)' when 'lost' then ' (perdida)' else '' end from opportunities o join pipeline_stages st on st.id = o.stage_id
                  where o.contact_id = cc.contact_id and o.company_id = $1 order by o.created_at desc limit 1) as crm
           from cc join campaigns ca on ca.id = cc.campaign_id join contacts c on c.id = cc.contact_id
          where ${per("cc.replied_at")} order by cc.replied_at desc limit 5000`, P);
      const columns: Column[] = [{ key: "replied_at", label: "Respondeu em", kind: "datetime" }, { key: "contact", label: "Cliente" }, { key: "phone", label: "Telefone" },
        { key: "campaign", label: "Campanha" }, { key: "sent_at", label: "Disparo enviado em", kind: "datetime" }, { key: "minutes", label: "Tempo até responder", kind: "min" },
        { key: "seller", label: "Vendedor" }, { key: "crm", label: "Etapa no CRM" }];
      const camps = new Set(rows.map((r) => r.campaign)).size;
      const withSeller = rows.filter((r) => r.seller).length;
      return { ...base, columns, rows: rows.map((r) => ({ ...r, phone: r.phone ? String(r.phone).replace(/^\+?55(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3") : null })),
        tiles: [{ label: "Clientes que responderam", value: rows.length, kind: "int" }, { label: "Campanhas", value: camps, kind: "int" },
          { label: "Com vendedor", value: withSeller, kind: "int" }, { label: "Viraram negociação", value: rows.filter((r) => r.crm).length, kind: "int" }] };
    }

    if (type === "mensagens") {
      const rows = label(await db.query(
        `${F}${MSG}, x as (select ${bk("mm.created_at")} as b, count(*)::int as total,
             count(*) filter (where direction = 'outbound' and status <> 'failed')::int as sent,
             count(*) filter (where direction = 'outbound' and sender_type = 'campaign' and status <> 'failed')::int as by_campaign,
             count(*) filter (where direction = 'outbound' and sender_type = 'user' and status <> 'failed')::int as by_user,
             count(*) filter (where direction = 'outbound' and sender_type = 'ai' and status <> 'failed')::int as by_ai,
             count(*) filter (where direction = 'outbound' and status in ('delivered','read'))::int as delivered,
             count(*) filter (where direction = 'outbound' and status = 'read')::int as read,
             count(*) filter (where direction = 'outbound' and status = 'failed')::int as failed,
             count(*) filter (where direction = 'inbound')::int as received,
             count(*) filter (where direction = 'inbound' and from_camp)::int as received_campaign,
             count(*) filter (where direction = 'inbound' and not from_camp)::int as received_normal,
             count(distinct contact_id) filter (where direction = 'inbound')::int as clients
           from mm group by 1)
         select b.b::text as b, coalesce(x.total,0) as total, coalesce(x.sent,0) as sent, coalesce(x.by_campaign,0) as by_campaign, coalesce(x.by_user,0) as by_user,
                coalesce(x.by_ai,0) as by_ai, coalesce(x.delivered,0) as delivered, coalesce(x.read,0) as read, coalesce(x.failed,0) as failed, coalesce(x.received,0) as received,
                coalesce(x.received_campaign,0) as received_campaign, coalesce(x.received_normal,0) as received_normal, coalesce(x.clients,0) as clients
           from (${buckets}) b left join x on x.b = b.b order by b.b`, P));
      const columns: Column[] = [{ key: "periodo", label: "Período" }, { key: "total", label: "Total de mensagens", kind: "int" }, { key: "sent", label: "Enviadas", kind: "int" },
        { key: "by_campaign", label: "Pelo disparo", kind: "int" }, { key: "by_user", label: "Pelos vendedores", kind: "int" }, { key: "by_ai", label: "Pela IA", kind: "int" },
        { key: "delivered", label: "Entregues", kind: "int" }, { key: "read", label: "Lidas", kind: "int" }, { key: "failed", label: "Falhas", kind: "int" },
        { key: "received", label: "Recebidas", kind: "int" }, { key: "received_campaign", label: "Recebidas de clientes do disparo", kind: "int" },
        { key: "received_normal", label: "Recebidas de conversas normais", kind: "int" }, { key: "clients", label: "Clientes que escreveram", kind: "int" }];
      const t = sumTotals(columns, rows, "periodo");
      // clientes distintos no período inteiro (não é a soma dos dias)
      const c = await db.one<{ clients: number }>(`${F}${MSG} select count(distinct contact_id) filter (where direction = 'inbound')::int as clients from mm`, P);
      t.clients = c.clients;
      return { ...base, columns, rows, totals: t, chart: chartOf(rows, "total", "Quantidade geral de mensagens"),
        tiles: [{ label: "Total de mensagens", value: t.total, kind: "int" }, { label: "Enviadas", value: t.sent, kind: "int", hint: `${n(t.by_campaign)} disparo · ${n(t.by_user)} vendedores · ${n(t.by_ai)} IA` },
          { label: "Recebidas", value: t.received, kind: "int", hint: `${n(t.received_campaign)} do disparo · ${n(t.received_normal)} normais` }, { label: "Clientes que escreveram", value: t.clients, kind: "int" }] };
    }

    if (type === "vendedores") {
      const rows = label(await db.query(
        `${F}, ev as (
            select la.user_id, ${bk("la.created_at")} as b, 'lead' as k, null::uuid as ref, 0::numeric as amount,
                   (select extract(epoch from (min(m.created_at) - la.created_at)) / 60 from messages m where m.conversation_id = la.conversation_id and m.direction = 'outbound'
                      and m.sender_type = 'user' and m.sender_user_id = la.user_id and m.created_at >= la.created_at) as minutes
              from lead_assignments la where la.company_id = $1 and ${per("la.created_at")}
            union all select m.sender_user_id, ${bk("m.created_at")}, 'msg', m.conversation_id, 0, null from messages m
              where m.company_id = $1 and m.direction = 'outbound' and m.sender_type = 'user' and m.status <> 'failed' and m.sender_user_id is not null and ${per("m.created_at")}
            union all select o.owner_user_id, ${bk("o.created_at")}, 'opp', null, 0, null from opportunities o where o.company_id = $1 and o.owner_user_id is not null and ${per("o.created_at")}
            union all select s.seller_user_id, ${bk("s.sold_at")}, 'sale', null, s.amount, null from sales s where s.company_id = $1 and s.seller_user_id is not null and ${per("s.sold_at")})
         select ev.b::text as b, u.name, count(*) filter (where k = 'lead')::int as leads, count(distinct ref) filter (where k = 'msg')::int as attended,
                count(*) filter (where k = 'msg')::int as messages, count(*) filter (where k = 'lead' and minutes is null)::int as pending,
                round(avg(minutes) filter (where k = 'lead'))::int as avg_first_min, sum(minutes) filter (where k = 'lead') as sum_min,
                count(minutes) filter (where k = 'lead')::int as answered,
                count(*) filter (where k = 'opp')::int as opportunities, count(*) filter (where k = 'sale')::int as sales_count,
                coalesce(sum(amount) filter (where k = 'sale'), 0) as sales_amount
           from ev join users u on u.id = ev.user_id
          where ($4::uuid is null or ev.user_id = $4)
          group by ev.b, u.id, u.name order by ev.b, u.name`, P));
      const columns: Column[] = [{ key: "periodo", label: "Período" }, { key: "name", label: "Vendedor" }, { key: "leads", label: "Leads recebidos", kind: "int" },
        { key: "attended", label: "Clientes atendidos", kind: "int" }, { key: "messages", label: "Mensagens enviadas", kind: "int" }, { key: "pending", label: "Leads sem resposta", kind: "int" },
        { key: "avg_first_min", label: "1ª resposta (média)", kind: "min" }, { key: "opportunities", label: "Negociações criadas", kind: "int" },
        { key: "sales_count", label: "Vendas", kind: "int" }, { key: "sales_amount", label: "Valor vendido", kind: "money" }];
      const answered = rows.reduce((a, r) => a + n(r.answered), 0);
      const t = sumTotals(columns, rows, "periodo", { avg_first_min: answered ? Math.round(rows.reduce((a, r) => a + n(r.sum_min), 0) / answered) : null });
      const sellers = new Set(rows.map((r) => r.name)).size;
      return { ...base, columns, rows, totals: t,
        tiles: [{ label: "Vendedores com atividade", value: sellers, kind: "int" }, { label: "Clientes atendidos", value: t.attended, kind: "int", hint: "soma por vendedor e período" },
          { label: "Leads sem resposta", value: t.pending, kind: "int" }, { label: "1ª resposta (média)", value: t.avg_first_min, kind: "min" }] };
    }

    if (type === "funil") {
      const rows = await db.query(
        `${F}select s.name, s.kind, s.sla_hours,
            count(o.id) filter (where o.status = 'open')::int as open, coalesce(sum(o.value) filter (where o.status = 'open'), 0) as open_value,
            round(avg(extract(epoch from (now() - o.stage_entered_at)) / 86400) filter (where o.status = 'open'), 1) as avg_days,
            count(o.id) filter (where o.status = 'open' and s.sla_hours is not null and o.stage_entered_at + make_interval(hours => s.sla_hours) < now())::int as over_sla,
            count(o.id) filter (where o.status = 'won' and ${per("o.won_at")})::int as won, coalesce(sum(o.value) filter (where o.status = 'won' and ${per("o.won_at")}), 0) as won_value,
            count(o.id) filter (where o.status = 'lost' and ${per("o.lost_at")})::int as lost
          from pipeline_stages s join pipelines p on p.id = s.pipeline_id and p.is_default
          left join opportunities o on o.stage_id = s.id and ($4::uuid is null or o.owner_user_id = $4) and ($5::uuid is null or o.campaign_id = $5)
            and ($6::text is null or exists (select 1 from contacts c where c.id = o.contact_id and c.source = $6))
         where s.company_id = $1 group by s.id, s.name, s.kind, s.sla_hours, s.position order by s.position`, P);
      const columns: Column[] = [{ key: "name", label: "Etapa" }, { key: "open", label: "Em aberto", kind: "int" }, { key: "open_value", label: "Valor em aberto", kind: "money" },
        { key: "avg_days", label: "Dias parados (média)", kind: "text" }, { key: "over_sla", label: "Acima do prazo", kind: "int" }, { key: "won", label: "Ganhas no período", kind: "int" },
        { key: "won_value", label: "Valor ganho", kind: "money" }, { key: "lost", label: "Perdidas no período", kind: "int" }];
      return { ...base, columns, rows: rows.map((r) => ({ ...r, avg_days: r.avg_days == null ? null : String(r.avg_days).replace(".", ",") })), totals: sumTotals(columns, rows, "name") };
    }

    if (type === "resumo") {
      const a = await db.one<Record<string, number | string | null>>(
        `${F}${LEADS}${CC}${MSG}
         select (select count(*)::int from lead) as leads, (select count(*)::int from lead where from_campaign) as leads_campaign,
                (select count(*)::int from lead where not from_campaign) as leads_organic, (select count(*)::int from lead where answered_at is null) as leads_unanswered,
                (select round(avg(extract(epoch from (answered_at - at)) / 60))::int from lead) as first_min,
                (select count(*)::int from cc where ${per("sent_at")}) as camp_sent, (select count(*)::int from cc where ${per("replied_at")}) as camp_replied,
                (select count(*)::int from mm) as msgs, (select count(*)::int from mm where direction = 'outbound' and status <> 'failed') as msgs_sent,
                (select count(*)::int from mm where direction = 'inbound') as msgs_received,
                (select count(distinct conversation_id)::int from mm where direction = 'outbound' and sender_type = 'user') as attended,
                (select count(*)::int from contacts c where c.company_id = $1 and ${per("c.created_at")} and ($4::uuid is null or c.owner_user_id = $4) and ($6::text is null or c.source = $6)) as contacts,
                (select count(*)::int from opportunities o where o.company_id = $1 and ${per("o.created_at")} and ($4::uuid is null or o.owner_user_id = $4) and ($5::uuid is null or o.campaign_id = $5)) as opps,
                (select count(*)::int from sales s where s.company_id = $1 and ${per("s.sold_at")} and ($4::uuid is null or s.seller_user_id = $4) and ($5::uuid is null or s.campaign_id = $5)) as sales,
                (select coalesce(sum(s.amount), 0) from sales s where s.company_id = $1 and ${per("s.sold_at")} and ($4::uuid is null or s.seller_user_id = $4) and ($5::uuid is null or s.campaign_id = $5)) as revenue,
                (select count(*)::int from opportunities o where o.company_id = $1 and o.status = 'won' and ${per("o.won_at")} and ($4::uuid is null or o.owner_user_id = $4) and ($5::uuid is null or o.campaign_id = $5)) as won,
                (select count(*)::int from opportunities o where o.company_id = $1 and o.status = 'lost' and ${per("o.lost_at")} and ($4::uuid is null or o.owner_user_id = $4) and ($5::uuid is null or o.campaign_id = $5)) as lost`, P);
      const days = Math.round((new Date(`${f.to}T12:00:00Z`).getTime() - new Date(`${f.from}T12:00:00Z`).getTime()) / 864e5) + 1;
      const items: [string, string, unknown, Column["kind"]][] = [
        ["Leads", "Leads que chegaram (primeira mensagem do cliente)", a.leads, "int"],
        ["Leads", "Média de leads por dia", Math.round((n(a.leads) / days) * 10) / 10, "text"],
        ["Leads", "Vindos do disparo", a.leads_campaign, "int"],
        ["Leads", "Mensagem normal (espontâneos)", a.leads_organic, "int"],
        ["Leads", "Leads ainda sem resposta", a.leads_unanswered, "int"],
        ["Leads", "Tempo médio da primeira resposta", a.first_min, "min"],
        ["Leads", "Contatos cadastrados", a.contacts, "int"],
        ["Disparos", "Mensagens de disparo enviadas", a.camp_sent, "int"],
        ["Disparos", "Clientes que responderam ao disparo", a.camp_replied, "int"],
        ["Disparos", "Taxa de resposta do disparo (%)", pct(n(a.camp_replied), n(a.camp_sent)), "pct"],
        ["Mensagens", "Total de mensagens", a.msgs, "int"],
        ["Mensagens", "Média de mensagens por dia", Math.round((n(a.msgs) / days) * 10) / 10, "text"],
        ["Mensagens", "Enviadas", a.msgs_sent, "int"],
        ["Mensagens", "Recebidas", a.msgs_received, "int"],
        ["Atendimento", "Conversas atendidas por vendedores", a.attended, "int"],
        ["CRM e vendas", "Negociações criadas", a.opps, "int"],
        ["CRM e vendas", "Vendas", a.sales, "int"],
        ["CRM e vendas", "Valor vendido", a.revenue, "money"],
        ["CRM e vendas", "Ticket médio", n(a.sales) ? n(a.revenue) / n(a.sales) : null, "money"],
        ["CRM e vendas", "Conversão (ganhas ÷ encerradas) (%)", pct(n(a.won), n(a.won) + n(a.lost)), "pct"],
      ];
      return { ...base, columns: [{ key: "group", label: "Área" }, { key: "indicator", label: "Indicador" }, { key: "value", label: "Valor" }],
        rows: items.map(([group, indicator, v, kind]) => ({ group, indicator, value: (kind === "text" && v != null ? String(v).replace(".", ",") : formatCell(v, kind)) || "—" })),
        tiles: [{ label: "Leads que chegaram", value: a.leads, kind: "int" }, { label: "Responderam ao disparo", value: a.camp_replied, kind: "int" },
          { label: "Total de mensagens", value: a.msgs, kind: "int" }, { label: "Valor vendido", value: a.revenue, kind: "money" }] };
    }

    if (type === "prospeccao") {
      const rows = await db.query(
        `${F}select c.source, count(*)::int as leads, count(c.phone_e164)::int as with_phone,
           count(*) filter (where exists (select 1 from messages m where m.contact_id = c.id and m.direction = 'inbound'))::int as replied,
           count(*) filter (where exists (select 1 from opportunities o where o.contact_id = c.id))::int as opportunities,
           count(*) filter (where exists (select 1 from sales s where s.contact_id = c.id))::int as customers
         from contacts c where c.company_id = $1 and ${per("c.created_at")} and ($4::uuid is null or c.owner_user_id = $4) and ($6::text is null or c.source = $6)
           and ($5::uuid is null or exists (select 1 from campaign_contacts x where x.contact_id = c.id and x.campaign_id = $5))
         group by c.source order by leads desc`, P);
      const columns: Column[] = [{ key: "source_label", label: "Origem" }, { key: "leads", label: "Leads no período", kind: "int" }, { key: "with_phone", label: "Com telefone", kind: "int" },
        { key: "replied", label: "Responderam", kind: "int" }, { key: "opportunities", label: "Viraram negociação", kind: "int" }, { key: "customers", label: "Compraram", kind: "int" }];
      return { ...base, columns, rows: rows.map((r) => ({ ...r, source_label: SOURCE_LABEL[String(r.source)] ?? r.source })), totals: rows.length > 1 ? sumTotals(columns, rows, "source_label") : null };
    }
    if (type === "campanhas") {
      const rows = await db.query(
        `${F}select '#' || ca.number || ' ' || ca.name as campaign, ca.status,
           (select count(*)::int from campaign_contacts x where x.campaign_id = ca.id) as total,
           (select count(*)::int from campaign_contacts x where x.campaign_id = ca.id and x.status in ('sent','delivered','read','replied')) as sent,
           (select count(*)::int from campaign_contacts x where x.campaign_id = ca.id and x.status in ('delivered','read','replied')) as delivered,
           (select count(*)::int from campaign_contacts x where x.campaign_id = ca.id and x.status = 'replied') as replies,
           (select count(*)::int from campaign_contacts x where x.campaign_id = ca.id and x.status = 'failed') as failed,
           (select count(*)::int from campaign_contacts x where x.campaign_id = ca.id and x.status = 'skipped') as skipped,
           (select count(*)::int from opportunities o where o.campaign_id = ca.id and ($4::uuid is null or o.owner_user_id = $4)) as converted,
           (select count(*)::int from sales s where s.campaign_id = ca.id and ($4::uuid is null or s.seller_user_id = $4)) as sales_count,
           (select coalesce(sum(amount),0) from sales s where s.campaign_id = ca.id and ($4::uuid is null or s.seller_user_id = $4)) as sales_amount
         from campaigns ca where ca.company_id = $1 and ($5::uuid is null or ca.id = $5)
           and (ca.created_at < ($3::date + 1)) and coalesce(ca.completed_at, now()) >= $2::date order by ca.number desc`, P);
      const STATUS: Record<string, string> = { draft: "Rascunho", scheduled: "Programada", running: "Em andamento", paused: "Pausada", completed: "Concluída", cancelled: "Cancelada" };
      const columns: Column[] = [{ key: "campaign", label: "Campanha" }, { key: "status_label", label: "Situação" }, { key: "total", label: "Contatos", kind: "int" }, { key: "sent", label: "Enviados", kind: "int" },
        { key: "delivered", label: "Entregues", kind: "int" }, { key: "replies", label: "Respostas", kind: "int" }, { key: "response_rate", label: "Taxa de resposta (%)", kind: "pct" },
        { key: "failed", label: "Falhas", kind: "int" }, { key: "skipped", label: "Ignorados", kind: "int" }, { key: "converted", label: "Negociações", kind: "int" },
        { key: "sales_count", label: "Vendas", kind: "int" }, { key: "sales_amount", label: "Valor", kind: "money" }];
      const out = rows.map((r) => ({ ...r, status_label: STATUS[String(r.status)], response_rate: pct(n(r.replies), n(r.sent)) }));
      const t = out.length > 1 ? sumTotals(columns, out, "campaign") : null;
      if (t) t.response_rate = pct(n(t.replies), n(t.sent));
      return { ...base, columns, rows: out, totals: t };
    }
    if (type === "vendas") {
      const rows = await db.query(
        `${F}select s.sold_at, coalesce(c.name, c.organization) as contact, u.name as seller, '#' || ca.number || ' ' || ca.name as campaign, s.amount, c.source
           from sales s join contacts c on c.id = s.contact_id left join users u on u.id = s.seller_user_id left join campaigns ca on ca.id = s.campaign_id
          where s.company_id = $1 and ${per("s.sold_at")} and ($4::uuid is null or s.seller_user_id = $4) and ($5::uuid is null or s.campaign_id = $5) and ($6::text is null or c.source = $6)
          order by s.sold_at desc`, P);
      const columns: Column[] = [{ key: "sold_at", label: "Data", kind: "date" }, { key: "contact", label: "Cliente" }, { key: "seller", label: "Vendedor" }, { key: "campaign", label: "Campanha" },
        { key: "source_label", label: "Origem" }, { key: "amount", label: "Valor", kind: "money" }];
      const total = rows.reduce((a, r) => a + n(r.amount), 0);
      return { ...base, columns, rows: rows.map((r) => ({ ...r, source_label: SOURCE_LABEL[String(r.source)] ?? r.source })),
        totals: rows.length ? { sold_at: null, contact: `Total (${rows.length} venda(s))`, amount: total } : null,
        tiles: [{ label: "Vendas", value: rows.length, kind: "int" }, { label: "Valor vendido", value: total, kind: "money" }, { label: "Ticket médio", value: rows.length ? total / rows.length : null, kind: "money" }] };
    }
    // perdas / conversão
    const rows = await db.query(
      `${F}select coalesce(o.lost_reason, '(ganhas)') as reason, o.status, count(*)::int as qty, coalesce(sum(o.value),0) as value
         from opportunities o join contacts c on c.id = o.contact_id
        where o.company_id = $1 and o.status in ('won','lost') and ${per("coalesce(o.won_at, o.lost_at)")} and ($4::uuid is null or o.owner_user_id = $4)
          and ($5::uuid is null or o.campaign_id = $5) and ($6::text is null or c.source = $6)
        group by 1, 2 order by o.status desc, qty desc`, P);
    const won = rows.filter((r) => r.status === "won").reduce((a, r) => a + Number(r.qty), 0);
    const lost = rows.filter((r) => r.status === "lost").reduce((a, r) => a + Number(r.qty), 0);
    return { ...base, title: `${meta.title} — ${won} ganha(s), ${lost} perdida(s), conversão ${won + lost ? Math.round((won / (won + lost)) * 1000) / 10 : 0}%`,
      columns: [{ key: "result", label: "Resultado" }, { key: "reason", label: "Motivo" }, { key: "qty", label: "Quantidade", kind: "int" }, { key: "value", label: "Valor", kind: "money" }],
      rows: rows.map((r) => ({ ...r, result: r.status === "won" ? "Ganha" : "Perdida", reason: r.status === "won" ? "—" : r.reason })) };
  });
}

export function formatCell(v: unknown, kind?: Column["kind"]): string {
  if (v === null || v === undefined || v === "") return "";
  if (kind === "money") return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(v));
  if (kind === "int") return new Intl.NumberFormat("pt-BR").format(Number(v));
  if (kind === "pct") return `${String(v).replace(".", ",")}%`;
  if (kind === "min") { const m = Number(v); return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${(m / 1440).toFixed(1).replace(".", ",")} dias`; }
  if (kind === "date") return new Intl.DateTimeFormat("pt-BR", { timeZone: APP_TZ }).format(new Date(String(v).length === 10 ? `${v}T12:00:00` : String(v)));
  if (kind === "datetime") return new Intl.DateTimeFormat("pt-BR", { timeZone: APP_TZ, dateStyle: "short", timeStyle: "short" }).format(new Date(String(v)));
  return String(v);
}

const allRows = (r: Report) => (r.totals ? [...r.rows, r.totals] : r.rows);

/** CSV para Excel em português (;) com proteção contra fórmulas. */
export function reportCsv(r: Report) {
  const esc = (s: string) => { let x = s; if (/^[=+\-@]/.test(x)) x = "'" + x; return /[";\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
  return "﻿" + [r.columns.map((c) => esc(c.label)).join(";"), ...allRows(r).map((row) => r.columns.map((c) => esc(formatCell(row[c.key], c.kind))).join(";"))].join("\r\n");
}

/** Planilha Excel (.xlsx) com números reais (somáveis) e cabeçalho. */
export async function reportXlsx(r: Report): Promise<Buffer> {
  const XLSX = await import("xlsx");
  const aoa: unknown[][] = [[r.title], [`Período: ${formatCell(r.period.from, "date")} a ${formatCell(r.period.to, "date")}${r.groupBy ? ` · ${GROUP_LABEL[r.groupBy].toLowerCase()}` : ""}`], [],
    r.columns.map((c) => c.label),
    ...allRows(r).map((row) => r.columns.map((c) => {
      const v = row[c.key];
      if (v === null || v === undefined) return "";
      if (c.kind === "money" || c.kind === "int" || c.kind === "pct") return Number(v);
      if (c.kind === "date" || c.kind === "datetime" || c.kind === "min") return formatCell(v, c.kind);
      const s = String(v); return /^[=+\-@]/.test(s) ? "'" + s : s;
    }))];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = r.columns.map((c) => ({ wch: Math.max(12, c.label.length + 2) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Relatório");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
