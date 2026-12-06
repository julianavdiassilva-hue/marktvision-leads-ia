import type { AuthContext } from "../auth/core";
import { withScope } from "../db";
import { forbidden } from "../errors";
import { assertCompany, assertFeature, isCompanyAdmin, scopeOf } from "../guards";
import { uuid } from "../validation";
import type { Period } from "./team";

export const REASON_LABEL: Record<string, string> = {
  auto: "Mensagem recebida", history: "Conversa sem resposta (ao conectar)", transfer: "Transferido", assumed: "Assumido",
};

export type AssignmentRow = {
  id: string; created_at: string; reason: string; conversation_id: string; contact_name: string | null; phone_e164: string | null;
  seller_id: string; seller_name: string; preview: string | null; status: string; answered_at: string | null;
};

/** Leads distribuídos: administrador vê todos da empresa (com filtro por vendedor); vendedor vê só os próprios. */
export async function listAssignments(ctx: AuthContext, f: Period & { sellerId?: string }) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  const seller = ctx.role === "seller" ? ctx.user.id : f.sellerId && uuid.safeParse(f.sellerId).success ? f.sellerId : null;
  return withScope(scopeOf(ctx), (db) => db.query<AssignmentRow>(
    `select la.id::text, la.created_at, la.reason, la.conversation_id, coalesce(ct.name, ct.organization) as contact_name, ct.phone_e164,
            la.user_id as seller_id, u.name as seller_name, coalesce(la.preview, cv.last_message_preview) as preview, cv.status,
            (select min(m.created_at) from messages m where m.conversation_id = la.conversation_id and m.direction = 'outbound' and m.created_at > la.created_at) as answered_at
       from lead_assignments la join contacts ct on ct.id = la.contact_id join users u on u.id = la.user_id join conversations cv on cv.id = la.conversation_id
      where la.company_id = $1 and ($2::uuid is null or la.user_id = $2) and la.created_at >= $3::date and la.created_at < ($4::date + 1)
      order by la.id desc limit 300`, [companyId, seller, f.from, f.to]));
}

export type LeadNotice = {
  id: string; created_at: string; reason: string; conversation_id: string; contact_name: string; seller_name: string; preview: string | null; mine: boolean;
};

/**
 * Avisos de leads distribuídos depois de `afterId`.
 * Vendedor: leads que chegaram para ele (não as próprias ações). Administrador: todas as distribuições da empresa.
 */
export async function noticesSince(ctx: AuthContext, afterId: number | null) {
  const companyId = assertCompany(ctx);
  if (!ctx.features.includes("conversations")) throw forbidden();
  const admin = isCompanyAdmin(ctx);
  return withScope(scopeOf(ctx), async (db) => {
    const { last } = await db.one<{ last: string | null }>(`select max(id)::text as last from lead_assignments where company_id = $1`, [companyId]);
    if (afterId == null) return { last: Number(last ?? 0), items: [] as LeadNotice[] }; // primeira consulta: só o ponto de partida
    const items = await db.query<LeadNotice>(
      `select la.id::text, la.created_at, la.reason, la.conversation_id, coalesce(ct.name, ct.organization, ct.phone_e164, 'Cliente') as contact_name,
              u.name as seller_name, coalesce(la.preview, cv.last_message_preview) as preview, la.user_id = $2 as mine
         from lead_assignments la join contacts ct on ct.id = la.contact_id join users u on u.id = la.user_id join conversations cv on cv.id = la.conversation_id
        where la.company_id = $1 and la.id > $3 and la.created_at > now() - interval '1 day'
          and (la.assigned_by is null or la.assigned_by <> $2)
          and ($4::boolean or la.user_id = $2)
        order by la.id limit 20`, [companyId, ctx.user.id, afterId, admin]);
    return { last: Number(last ?? afterId), items };
  });
}
