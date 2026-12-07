import type { AuthContext } from "../auth/core";
import { withScope, SYSTEM, type Db } from "../db";
import { assertCompany, scopeOf } from "../guards";
import { crmAutomation } from "./crm";

/** Cria uma notificação (sem repetir: cada alerta tem uma chave única por usuário). */
export async function notify(db: Db, n: { companyId: string; userId: string; kind: string; title: string; body?: string | null; link?: string | null; key: string }) {
  return db.exec(`insert into notifications (company_id, user_id, kind, title, body, link, dedupe_key) values ($1,$2,$3,$4,$5,$6,$7)
                  on conflict (user_id, dedupe_key) do nothing`, [n.companyId, n.userId, n.kind, n.title.slice(0, 200), n.body?.slice(0, 500) ?? null, n.link ?? null, n.key]);
}

type OpenDeal = { id: string; company_id: string; owner_user_id: string | null; name: string; stage_id: string; stage_name: string; sla_hours: number | null;
  created_at: string; stage_entered_at: string; next_follow_up_at: string | null; last_interaction_at: string | null };

const link = (id: string) => `/crm?deal=${id}`;
const ep = (d: string | null) => (d ? Math.floor(new Date(d).getTime() / 1000) : 0);
const hhmm = (d: string) => new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", timeZone: "America/Belem" }).format(new Date(d));

/**
 * Regras automáticas do CRM (executadas pela fila a cada 5 minutos, para todas as empresas).
 * Avisa o vendedor responsável (ou os administradores, se não houver) e o gestor sobre gargalos.
 */
export async function runCrmAutomations(now = new Date()) {
  let created = 0;
  await withScope(SYSTEM, async (db) => {
    const companies = await db.query<{ company_id: string }>(`select distinct company_id from opportunities where status = 'open'`);
    for (const { company_id: companyId } of companies) {
      const cfg = await crmAutomation(db, companyId);
      const admins = (await db.query<{ user_id: string }>(
        `select m.user_id from company_memberships m join users u on u.id = m.user_id where m.company_id = $1 and m.role = 'company_admin' and m.is_active and u.is_active`, [companyId])).map((r) => r.user_id);
      const to = (d: OpenDeal) => (d.owner_user_id ? [d.owner_user_id] : admins);
      const deals = await db.query<OpenDeal>(
        `select o.id, o.company_id, o.owner_user_id, coalesce(c.name, c.organization, c.phone_e164, 'Cliente') as name, o.stage_id, st.name as stage_name, st.sla_hours,
                o.created_at, o.stage_entered_at, o.next_follow_up_at,
                greatest(o.last_activity_at, (select max(m.created_at) from messages m where m.company_id = o.company_id and m.contact_id = o.contact_id
                                                and m.direction = 'outbound' and m.created_at >= o.created_at)) as last_interaction_at
           from opportunities o join contacts c on c.id = o.contact_id join pipeline_stages st on st.id = o.stage_id
          where o.company_id = $1 and o.status = 'open'`, [companyId]);
      const t = now.getTime();
      let unattended = 0;
      const lateByStage = new Map<string, { name: string; n: number }>();
      for (const d of deals) {
        const notStarted = !d.last_interaction_at;
        const ageMin = (t - new Date(d.created_at).getTime()) / 60000;
        if (notStarted && ageMin >= cfg.newLeadMinutes) {
          unattended++;
          if (cfg.notifyNewLead) for (const u of to(d))
            created += await notify(db, { companyId, userId: u, kind: "new_lead", title: `Lead sem atendimento: ${d.name}`, body: `Entrou no CRM há ${Math.round(ageMin)} min e ainda não foi atendido.`, link: link(d.id), key: `newlead:${d.id}` });
        }
        let late = false;
        if (d.next_follow_up_at) {
          const due = new Date(d.next_follow_up_at).getTime();
          if (due < t) {
            late = true;
            if (cfg.notifyOverdue) for (const u of to(d))
              created += await notify(db, { companyId, userId: u, kind: "overdue", title: `Retorno atrasado: ${d.name}`, body: `O retorno estava agendado para ${hhmm(d.next_follow_up_at)}.`, link: link(d.id), key: `overdue:${d.id}:${ep(d.next_follow_up_at)}` });
          } else if (due - t <= cfg.followupReminderMinutes * 60000 && cfg.notifyOverdue) {
            for (const u of to(d))
              created += await notify(db, { companyId, userId: u, kind: "reminder", title: `Lembrete de retorno: ${d.name}`, body: `Retorno agendado para ${hhmm(d.next_follow_up_at)}.`, link: link(d.id), key: `remind:${d.id}:${ep(d.next_follow_up_at)}` });
          }
        }
        if (d.sla_hours && new Date(d.stage_entered_at).getTime() + d.sla_hours * 3600000 < t) {
          late = true;
          if (cfg.notifySla) for (const u of to(d))
            created += await notify(db, { companyId, userId: u, kind: "sla", title: `Prazo da etapa estourado: ${d.name}`, body: `Está em "${d.stage_name}" há mais de ${d.sla_hours} h.`, link: link(d.id), key: `sla:${d.id}:${d.stage_id}:${ep(d.stage_entered_at)}` });
        }
        const lastMove = Math.max(ep(d.last_interaction_at), ep(d.stage_entered_at)) * 1000;
        if (cfg.notifyStale && t - lastMove > cfg.staleDays * 86400000) for (const u of to(d))
          created += await notify(db, { companyId, userId: u, kind: "stale", title: `Negociação parada: ${d.name}`, body: `Sem movimentação há mais de ${cfg.staleDays} dia(s) em "${d.stage_name}".`, link: link(d.id), key: `stale:${d.id}:${lastMove}` });
        if (late) { const s = lateByStage.get(d.stage_id) ?? { name: d.stage_name, n: 0 }; s.n++; lateByStage.set(d.stage_id, s); }
      }
      // tarefas vencidas
      if (cfg.notifyOverdue) {
        const tasks = await db.query<{ id: string; title: string; opportunity_id: string; owner_user_id: string | null; name: string }>(
          `select a.id, a.title, a.opportunity_id, o.owner_user_id, coalesce(c.name, c.organization, 'Cliente') as name
             from crm_activities a join opportunities o on o.id = a.opportunity_id join contacts c on c.id = o.contact_id
            where a.company_id = $1 and a.type = 'task' and a.done_at is null and a.due_at < $2 and o.status = 'open'`, [companyId, now.toISOString()]);
        for (const k of tasks) for (const u of (k.owner_user_id ? [k.owner_user_id] : admins))
          created += await notify(db, { companyId, userId: u, kind: "task", title: `Tarefa atrasada: ${k.title}`, body: `Negociação: ${k.name}.`, link: link(k.opportunity_id), key: `task:${k.id}` });
      }
      // gestor: gargalos (uma vez por dia por etapa)
      if (cfg.notifyManager) {
        const day = now.toISOString().slice(0, 10);
        for (const [stageId, s] of lateByStage) if (s.n >= 3) for (const u of admins)
          created += await notify(db, { companyId, userId: u, kind: "bottleneck", title: `Gargalo em "${s.name}"`, body: `${s.n} negociações atrasadas nesta etapa.`, link: `/crm?etapa=${stageId}&atrasados=1`, key: `bottleneck:${stageId}:${day}` });
        if (unattended >= 3) for (const u of admins)
          created += await notify(db, { companyId, userId: u, kind: "bottleneck", title: `${unattended} leads sem atendimento`, body: "Distribua ou cobre o primeiro contato da equipe.", link: `/crm?v=lista&ordem=interacao`, key: `unattended:${day}` });
      }
    }
  });
  return { created };
}

// ---------------------------------------------------------------- central de alertas do usuário
export type Notice = { id: string; kind: string; title: string; body: string | null; link: string | null; created_at: string; read_at: string | null };
export async function myNotifications(ctx: AuthContext, afterId?: number | null) {
  const companyId = assertCompany(ctx);
  return withScope(scopeOf(ctx), async (db) => {
    const items = afterId != null
      ? await db.query<Notice>(`select id::text, kind, title, body, link, created_at, read_at from notifications where company_id = $1 and user_id = $2 and id > $3 order by id limit 20`, [companyId, ctx.user.id, afterId])
      : await db.query<Notice>(`select id::text, kind, title, body, link, created_at, read_at from notifications where company_id = $1 and user_id = $2 order by id desc limit 30`, [companyId, ctx.user.id]);
    const { unread, last } = await db.one<{ unread: number; last: string | null }>(
      `select count(*) filter (where read_at is null)::int as unread, max(id)::text as last from notifications where company_id = $1 and user_id = $2`, [companyId, ctx.user.id]);
    return { items, unread, last: Number(last ?? 0) };
  });
}
export async function markNotificationsRead(ctx: AuthContext, id?: string | null) {
  const companyId = assertCompany(ctx);
  return withScope(scopeOf(ctx), (db) => db.exec(
    `update notifications set read_at = now() where company_id = $1 and user_id = $2 and read_at is null ${id && /^\d+$/.test(id) ? `and id = ${Number(id)}` : ""}`, [companyId, ctx.user.id]));
}
