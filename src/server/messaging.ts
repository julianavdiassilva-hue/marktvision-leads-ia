/**
 * Núcleo de mensagens: conversa única por (empresa, contato, conexão),
 * registro de mensagens e envio pelo provedor. Usado por campanhas, webhooks,
 * Central de Conversas (Fase 06) e Chatbot (Fase 08).
 */
import { randomUUID } from "node:crypto";
import type { Db } from "./db";
import { credentialsOf } from "./services/whatsapp";
import { PROVIDERS } from "./integrations/whatsapp/meta";
import { ProviderError } from "./integrations/whatsapp/provider";

export const WINDOW_HOURS = 24;

/**
 * Escolhe o vendedor para um lead novo, sem deixar ninguém sem atendimento:
 *  1) vendedores responsáveis pelo número de WhatsApp (se a empresa definiu);
 *  2) senão, qualquer vendedor ativo da empresa.
 * Rodízio: o próximo lead vai para quem está há mais tempo sem receber lead automático (nunca recebeu = primeiro).
 */
export async function pickSeller(db: Db, companyId: string, connectionId: string, anySeller = true): Promise<string | null> {
  // rodízio de verdade: o próximo lead vai para quem está há mais tempo sem receber um lead automático
  // (não pela quantidade de conversas abertas — conversas antigas nunca encerradas faziam um só vendedor receber tudo)
  const order = `order by (select max(la.created_at) from lead_assignments la where la.company_id = $1 and la.user_id = cm.user_id and la.reason = 'auto') asc nulls first,
                          cm.created_at, cm.user_id
                 limit 1`;
  const byNumber = await db.maybeOne<{ user_id: string }>(
    `select cm.user_id from whatsapp_connection_members m
       join company_memberships cm on cm.user_id = m.user_id and cm.company_id = m.company_id and cm.is_active
       join users u on u.id = cm.user_id and u.is_active
      where m.company_id = $1 and m.connection_id = $2 ${order}`, [companyId, connectionId]);
  if (byNumber || !anySeller) return byNumber?.user_id ?? null;
  const fromTeam = await db.maybeOne<{ user_id: string }>(
    `select cm.user_id from company_memberships cm join users u on u.id = cm.user_id and u.is_active
      where cm.company_id = $1 and cm.is_active and cm.role = 'seller' and $2::uuid is not null ${order}`, [companyId, connectionId]);
  return fromTeam?.user_id ?? null;
}

export type AssignReason = "auto" | "history" | "transfer" | "assumed" | "personal";
/** Registra a distribuição (painel do administrador e avisos ao vendedor/administrador). */
export async function recordAssignment(db: Db, a: { companyId: string; conversationId: string; contactId: string; userId: string; reason: AssignReason; by?: string | null; preview?: string | null }) {
  await db.exec(`insert into lead_assignments (company_id, conversation_id, contact_id, user_id, reason, assigned_by, preview) values ($1,$2,$3,$4,$5,$6,left($7, 300))`,
    [a.companyId, a.conversationId, a.contactId, a.userId, a.reason, a.by ?? null, a.preview ?? null]);
}

/** Dono do número quando é o WhatsApp de um vendedor (e ele continua ativo na empresa). */
export async function personalOwnerOf(db: Db, companyId: string, connectionId: string | null) {
  if (!connectionId) return null;
  const r = await db.maybeOne<{ owner_user_id: string }>(
    `select w.owner_user_id from whatsapp_connections w
       join company_memberships cm on cm.user_id = w.owner_user_id and cm.company_id = w.company_id and cm.is_active
       join users u on u.id = w.owner_user_id and u.is_active
      where w.id = $1 and w.company_id = $2`, [connectionId, companyId]);
  return r?.owner_user_id ?? null;
}

/** SQL: a conversa é do WhatsApp de um vendedor (alias da conversa = cv). */
export const PERSONAL_CONV = (alias = "cv") =>
  `exists (select 1 from whatsapp_connections pw where pw.id = ${alias}.whatsapp_connection_id and pw.owner_user_id is not null)`;

/**
 * Responsável pelo lead: no WhatsApp de um vendedor, SEMPRE o dono do número; senão o vendedor do contato;
 * senão, distribuição automática. O contato passa a ser do vendedor (no número pessoal, só se ainda não tiver vendedor).
 */
export async function resolveAssignee(db: Db, companyId: string, contactId: string, connectionId: string, distribute: boolean) {
  const personal = await personalOwnerOf(db, companyId, connectionId);
  if (personal) {
    await db.exec(`update contacts ct set owner_user_id = $3 where ct.id = $1 and ct.company_id = $2 and (ct.owner_user_id is null or not exists (
                     select 1 from company_memberships cm join users u on u.id = cm.user_id and u.is_active
                      where cm.company_id = ct.company_id and cm.user_id = ct.owner_user_id and cm.is_active))`, [contactId, companyId, personal]);
    return personal;
  }
  // o vendedor dono do contato só vale se continua ativo na empresa (desativado: o lead é redistribuído)
  const c = await db.maybeOne<{ owner_user_id: string | null; owner_active: boolean }>(
    `select ct.owner_user_id, exists (select 1 from company_memberships cm join users u on u.id = cm.user_id and u.is_active
                                       where cm.company_id = ct.company_id and cm.user_id = ct.owner_user_id and cm.is_active) as owner_active
       from contacts ct where ct.id = $1 and ct.company_id = $2`, [contactId, companyId]);
  const owner = c?.owner_active ? c.owner_user_id : null;
  const userId = owner ?? (await pickSeller(db, companyId, connectionId, distribute));
  if (userId && c && userId !== c.owner_user_id) await db.exec(`update contacts set owner_user_id = $3 where id = $1 and company_id = $2`, [contactId, companyId, userId]);
  return userId;
}

/**
 * Conversa do contato no número. `distribute` (mensagem RECEBIDA do cliente): o lead sempre ganha um vendedor,
 * inclusive por rodízio entre todos os vendedores. Em disparos de campanha (distribute=false) só o vendedor
 * do contato ou do número é usado — o lead é distribuído quando o contato responder.
 */
export async function ensureConversation(db: Db, companyId: string, contactId: string, connectionId: string, originCampaignId?: string | null, distribute = false) {
  const existing = await db.maybeOne<{ id: string; origin_campaign_id: string | null; assigned_user_id: string | null; status: string }>(
    `select id, origin_campaign_id, assigned_user_id, status from conversations where company_id = $1 and contact_id = $2 and whatsapp_connection_id = $3`, [companyId, contactId, connectionId]);
  if (existing) {
    if (!existing.origin_campaign_id && originCampaignId) await db.exec(`update conversations set origin_campaign_id = $2 where id = $1`, [existing.id, originCampaignId]);
    // conversa que ficou sem responsável (ex.: antes de existirem vendedores) recebe um na próxima mensagem.
    // Exceção: conversa de DISPARO — a resposta fica na aba "Disparos" e o administrador direciona.
    if (distribute && !existing.assigned_user_id && existing.status !== "closed" && !existing.origin_campaign_id && !originCampaignId) {
      const userId = await resolveAssignee(db, companyId, contactId, connectionId, true);
      if (userId && await db.exec(`update conversations set assigned_user_id = $2 where id = $1 and assigned_user_id is null`, [existing.id, userId]))
        await recordAssignment(db, { companyId, conversationId: existing.id, contactId, userId, reason: (await personalOwnerOf(db, companyId, connectionId)) ? "personal" : "auto" });
    }
    return existing.id;
  }
  const id = randomUUID();
  // conversa aberta por disparo nasce sem vendedor: quem responder vai para a aba "Disparos" (o administrador direciona)
  const userId = originCampaignId ? null : await resolveAssignee(db, companyId, contactId, connectionId, distribute);
  const created = await db.exec(
    `insert into conversations (id, company_id, contact_id, whatsapp_connection_id, assigned_user_id, origin_campaign_id)
     values ($1,$2,$3,$4,$5,$6) on conflict do nothing`, [id, companyId, contactId, connectionId, userId, originCampaignId ?? null]);
  if (created && userId && distribute) await recordAssignment(db, { companyId, conversationId: id, contactId, userId, reason: (await personalOwnerOf(db, companyId, connectionId)) ? "personal" : "auto" });
  return (await db.one<{ id: string }>(`select id from conversations where company_id = $1 and contact_id = $2 and whatsapp_connection_id = $3`, [companyId, contactId, connectionId])).id;
}

export const DISPATCH_TAG = { name: "LEAD BOOT DISPARO", color: "#E8590C" };

export const PAID_TRAFFIC_TAG = { name: "LEAD TRÁFEGO PAGO", color: "#2563EB" };

/** Aplica uma etiqueta automática ao contato (a etiqueta é criada na empresa na primeira vez). */
export async function applyAutoTag(db: Db, companyId: string, contactIds: string | string[], tag: { name: string; color: string }) {
  const ids = Array.isArray(contactIds) ? contactIds : [contactIds];
  if (!ids.length) return 0;
  await db.exec(`insert into tags (company_id, name, color) values ($1, $2, $3) on conflict (company_id, lower(name)) do nothing`, [companyId, tag.name, tag.color]);
  const t = await db.one<{ id: string }>(`select id from tags where company_id = $1 and lower(name) = lower($2)`, [companyId, tag.name]);
  return db.exec(`insert into contact_tags (company_id, contact_id, tag_id, source) select $1, unnest($2::uuid[]), $3, 'rule' on conflict do nothing`, [companyId, ids, t.id]);
}

/** Etiqueta automática de quem respondeu a um disparo de base (criada na empresa na primeira vez). */
export async function tagDispatchLead(db: Db, companyId: string, contactId: string) {
  await applyAutoTag(db, companyId, contactId, DISPATCH_TAG);
}

/** Texto comparável: sem acentos, minúsculo, sem pontuação e espaços repetidos. */
export const normPhrase = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/**
 * O lead veio de anúncio pago? (1) o WhatsApp marcou a mensagem como vinda de anúncio do Facebook/Instagram
 * (clique para o WhatsApp — `referral` na API oficial); ou (2) a mensagem contém uma das frases prontas do anúncio
 * cadastradas pela empresa.
 */
export function paidTrafficOf(m: { referral?: unknown; [k: string]: unknown }, body: string | null, phrases: string[]): { via: "ad" | "phrase"; headline?: string | null } | null {
  const ref = m.referral as { source_type?: string; headline?: string; source_url?: string } | undefined;
  if (ref && (ref.source_type === "ad" || ref.source_type === "post" || ref.source_url)) return { via: "ad", headline: ref.headline ?? null };
  const b = normPhrase(body ?? "");
  if (b && phrases.some((p) => { const n = normPhrase(p); return n.length >= 6 && b.includes(n); })) return { via: "phrase" };
  return null;
}

/** A janela de atendimento de 24h está aberta? (última mensagem do contato há menos de 24h) */
export async function windowOpen(db: Db, conversationId: string) {
  const r = await db.maybeOne<{ open: boolean }>(
    `select coalesce(last_inbound_at > now() - interval '${WINDOW_HOURS} hours', false) as open from conversations where id = $1`, [conversationId]);
  return !!r?.open;
}

type SendArgs = {
  companyId: string; connectionId: string; contactId: string; toE164: string; conversationId: string;
  body: string; template?: { name: string; language: string; params: string[] } | null;
  senderType: "campaign" | "user" | "ai" | "system"; senderUserId?: string | null; campaignId?: string | null;
};

/**
 * Envia e registra. A mensagem é gravada ANTES como "queued" e atualizada após a resposta
 * do provedor, para que nenhum envio fique sem histórico.
 */
export async function sendAndRecord(db: Db, a: SendArgs) {
  const messageId = randomUUID();
  await db.exec(
    `insert into messages (id, company_id, conversation_id, contact_id, direction, sender_type, sender_user_id, campaign_id, body, status, template_name)
     values ($1,$2,$3,$4,'outbound',$5,$6,$7,$8,'queued',$9)`,
    [messageId, a.companyId, a.conversationId, a.contactId, a.senderType, a.senderUserId ?? null, a.campaignId ?? null, a.body, a.template?.name ?? null]);
  try {
    const creds = await credentialsOf(db, a.connectionId);
    const p = PROVIDERS[creds.provider];
    const r = a.template ? await p.sendTemplate(creds, a.toE164, a.template.name, a.template.language, a.template.params) : await p.sendText(creds, a.toE164, a.body);
    await db.exec(`update messages set status='sent', provider_message_id=$2 where id=$1`, [messageId, r.providerMessageId]);
    await db.exec(`update conversations set last_message_at = now(), last_message_preview = left($2, 160) where id = $1`, [a.conversationId, a.body]);
    await db.exec(`insert into usage_counters (company_id, metric, period, value) values ($1,'messages_sent',date_trunc('month', now())::date,1)
                   on conflict (company_id, metric, period) do update set value = usage_counters.value + 1`, [a.companyId]);
    return { ok: true as const, messageId };
  } catch (e) {
    const pe = e instanceof ProviderError ? e : new ProviderError(e instanceof Error ? e.message : "Falha no envio.", false);
    await db.exec(`update messages set status='failed', error=$2 where id=$1`, [messageId, pe.message]);
    return { ok: false as const, messageId, error: pe.message, retryable: pe.retryable };
  }
}

/**
 * Arquiva as conversas de um número (saem da Central; o histórico fica no contato e nos relatórios).
 * Usado quando outro número é conectado no lugar, ao excluir/desconectar o número e pelo botão do administrador.
 * Se o cliente mandar nova mensagem para o número, a conversa volta. Guarda o motivo e o estado anterior:
 * arquivadas por queda ('disconnect') voltam quando o mesmo número reconecta (`restoreDisconnectedConversations`).
 */
export type ArchiveReason = "disconnect" | "manual" | "replaced" | "removed";
export async function archiveConnectionConversations(db: Db, connectionId: string, reason: ArchiveReason) {
  return db.exec(`update conversations set archived_at = now(), archive_reason = $2, pre_archive_status = status, status = 'closed', unread_count = 0
                   where whatsapp_connection_id = $1 and archived_at is null`, [connectionId, reason]);
}

/** O mesmo número voltou a conectar: conversas que saíram da Central pela queda voltam como estavam. */
export async function restoreDisconnectedConversations(db: Db, connectionId: string) {
  return db.exec(`update conversations set archived_at = null, archive_reason = null, status = coalesce(pre_archive_status, status), pre_archive_status = null
                   where whatsapp_connection_id = $1 and archived_at is not null and archive_reason = 'disconnect'`, [connectionId]);
}
