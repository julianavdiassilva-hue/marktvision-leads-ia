import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AuthContext } from "../auth/core";
import { withScope, type Db } from "../db";
import { AppError, forbidden, invalid, notFound } from "../errors";
import { assertCompany, assertFeature, hasFeature, isCompanyAdmin, scopeOf } from "../guards";
import { recordEvent } from "../events";
import { PERSONAL_CONV, recordAssignment, sendAndRecord, windowOpen } from "../messaging";
import { credentialsOf } from "./whatsapp";
import { PROVIDERS } from "../integrations/whatsapp/meta";
import { ProviderError } from "../integrations/whatsapp/provider";
import { generateText } from "../integrations/ai";
import { parse, requiredText, uuid } from "../validation";
import { getFile } from "../storage";
import { downloadMessageMedia, loadMediaMessage, MEDIA_TYPES, MEDIA_UNAVAILABLE, storeMessageMedia } from "./media";

export type ConvFilter = "mine" | "all" | "unassigned" | "unread" | "closed" | "dispatch";
/** Resposta de disparo ainda não direcionada a um vendedor (aba "Disparos" do administrador). */
const DISPATCH_WAITING = `(cv.origin_campaign_id is not null and cv.assigned_user_id is null)`;
export type ConversationRow = {
  id: string; contact_id: string; contact_name: string | null; organization: string | null; phone_e164: string | null;
  last_message_preview: string | null; last_message_at: string | null; unread_count: number; status: string; ai_enabled: boolean;
  handled_by: string; assigned_user_id: string | null; assigned_name: string | null; connection_name: string | null; provider: string | null;
  tags: { id: string; name: string; color: string }[];
  /** O cliente já escreveu alguma vez (usado na aba Disparos). */
  replied?: boolean;
  /** Conversa no WhatsApp de um vendedor (número ligado ao perfil dele). */
  personal?: boolean;
};

/** Vendedor: somente conversas atribuídas a ele. Admin: todas da empresa. */
const visibility = (ctx: AuthContext, alias = "cv") => ctx.role === "seller" ? `and ${alias}.assigned_user_id = '${ctx.user.id}'::uuid` : "";

async function loadConv(db: Db, ctx: AuthContext, id: string) {
  parse(uuid, id);
  const c = await db.maybeOne<{ id: string; contact_id: string; assigned_user_id: string | null; whatsapp_connection_id: string | null; ai_enabled: boolean; status: string }>(
    `select cv.id, cv.contact_id, cv.assigned_user_id, cv.whatsapp_connection_id, cv.ai_enabled, cv.status from conversations cv
      where cv.id = $1 and cv.company_id = $2 ${visibility(ctx)}`, [id, ctx.company!.id]);
  if (!c) throw notFound("Conversa não encontrada.");
  return c;
}

export async function listConversations(ctx: AuthContext, f: { filter?: ConvFilter; q?: string; connectionId?: string; sellerId?: string; repliedOnly?: boolean } = {}) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  const filter = f.filter ?? (ctx.role === "seller" ? "mine" : "all");
  const p: unknown[] = [companyId, ctx.user.id];
  const w: string[] = [];
  if (filter === "dispatch") {
    if (!isCompanyAdmin(ctx)) throw forbidden("Somente o administrador vê a aba Disparos.");
    // todas as conversas abertas pelos disparos (enviadas), quem respondeu primeiro; opcionalmente só quem respondeu
    w.push(`${DISPATCH_WAITING}`);
  } else if (filter !== "closed") w.push(`not ${DISPATCH_WAITING}`); // fora das outras abas até o administrador direcionar
  if (filter === "mine") w.push(`cv.assigned_user_id = $2`);
  if (filter === "unassigned") w.push(`cv.assigned_user_id is null`);
  if (filter === "unread") w.push(`cv.unread_count > 0`);
  w.push(filter === "closed" ? `cv.status = 'closed'` : `cv.status <> 'closed'`);
  if (f.q?.trim()) { p.push(`%${f.q.trim()}%`); const d = f.q.replace(/\D/g, ""); w.push(`(c.name ilike $${p.length} or c.organization ilike $${p.length}${d.length >= 4 ? ` or c.phone_e164 like '%${d}%'` : ""} or cv.last_message_preview ilike $${p.length})`); }
  if (f.connectionId && uuid.safeParse(f.connectionId).success) { p.push(f.connectionId); w.push(`cv.whatsapp_connection_id = $${p.length}`); }
  // administrador acompanha as conversas de um vendedor específico
  if (isCompanyAdmin(ctx) && f.sellerId && uuid.safeParse(f.sellerId).success) { p.push(f.sellerId); w.push(`cv.assigned_user_id = $${p.length}`); }
  // um cliente = uma linha: se ele fala com mais de um número da empresa, as conversas aparecem juntas.
  // A linha abre a conversa do número em que o cliente escreveu por último (é por ele que a resposta sai).
  const rows = await withScope(scopeOf(ctx), (db) => db.query<ConversationRow & { group_size: number }>(
    `select x.id, x.contact_id, x.contact_name, x.organization, x.phone_e164, x.g_preview as last_message_preview, x.g_last_at as last_message_at,
            x.g_unread::int as unread_count, x.status, x.ai_enabled, x.handled_by, x.assigned_user_id, x.assigned_name, x.connection_name, x.provider, x.tags, x.group_size::int,
            x.replied, x.personal
       from (select cv.id, cv.contact_id, c.name as contact_name, c.organization, c.phone_e164, cv.status, cv.ai_enabled, cv.handled_by, cv.assigned_user_id,
                    u.name as assigned_name, w.display_name as connection_name, w.provider, (w.owner_user_id is not null) as personal,
                    coalesce((select json_agg(json_build_object('id', t.id, 'name', t.name, 'color', t.color) order by t.name)
                                from contact_tags ct join tags t on t.id = ct.tag_id where ct.contact_id = c.id), '[]') as tags,
                    row_number() over (partition by cv.contact_id order by cv.last_inbound_at desc nulls last, cv.last_message_at desc nulls last) as rn,
                    count(*) over (partition by cv.contact_id) as group_size,
                    sum(cv.unread_count) over (partition by cv.contact_id) as g_unread,
                    max(cv.last_message_at) over (partition by cv.contact_id) as g_last_at,
                    max(cv.last_inbound_at) over (partition by cv.contact_id) is not null as replied,
                    first_value(cv.last_message_preview) over (partition by cv.contact_id order by cv.last_message_at desc nulls last) as g_preview
               from conversations cv join contacts c on c.id = cv.contact_id
               left join users u on u.id = cv.assigned_user_id left join whatsapp_connections w on w.id = cv.whatsapp_connection_id
              where cv.company_id = $1 and cv.archived_at is null ${visibility(ctx)} ${w.length ? "and " + w.join(" and ") : ""} and ($2::uuid is not null)) x
      where x.rn = 1 ${filter === "dispatch" && f.repliedOnly ? "and x.replied" : ""}
      order by ${filter === "dispatch" ? "x.replied desc, " : ""}x.g_last_at desc nulls last limit 300`, p));
  return rows.map(({ group_size, ...r }) => ({ ...r, connection_name: group_size > 1 ? `${group_size} números` : r.connection_name }));
}

/** Conversas ativas do mesmo cliente (um por número de WhatsApp) que o usuário pode ver — tratadas como uma só. */
async function contactGroup(db: Db, ctx: AuthContext, id: string, contactId: string) {
  return (await db.query<{ id: string }>(
    `select cv.id from conversations cv where cv.company_id = $1 and cv.contact_id = $2 and (cv.id = $3 or cv.archived_at is null) ${visibility(ctx)}`,
    [ctx.company!.id, contactId, id])).map((r) => r.id);
}

export type MessageRow = {
  id: string; direction: "inbound" | "outbound"; sender_type: string; sender_name: string | null; body: string | null; media_type: string | null;
  status: string; error: string | null; channel: string; created_at: string; template_name: string | null;
  /** ready = arquivo guardado; pending = ainda baixando; unavailable = o WhatsApp não entrega mais. */
  media_state: "ready" | "pending" | "unavailable" | null;
  edited_at?: string | null; deleted_at?: string | null;
  /** Pode editar (texto enviado pela empresa há menos de 15 min) / apagar para todos (até 2 dias), conexão por QR Code. */
  can_edit?: boolean; can_delete?: boolean;
  /** Número da empresa pelo qual a mensagem passou (só quando o cliente fala com mais de um número). */
  connection_name?: string | null;
};

export async function getConversation(ctx: AuthContext, id: string) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  return withScope(scopeOf(ctx), async (db) => {
    const base = await loadConv(db, ctx, id);
    const group = await contactGroup(db, ctx, id, base.contact_id);
    // abrir a conversa marca como lida
    // só o responsável (ou qualquer um, se a conversa está sem responsável) marca como lida:
    // o administrador pode acompanhar as conversas dos vendedores sem apagar as "não lidas" deles
    await db.exec(`update conversations set unread_count = 0 where id = any($1::uuid[]) and unread_count > 0 and (assigned_user_id is null or assigned_user_id = $2)`, [group, ctx.user.id]);
    const conv = await db.one<ConversationRow & { origin_campaign_id: string | null; campaign_name: string | null; campaign_number: number | null;
      next_follow_up_at: string | null; last_inbound_at: string | null; whatsapp_connection_id: string | null; notes: string | null; email: string | null;
      city: string | null; commercial_status: string; consent_status: string; window_open: boolean }>(
      `select cv.*, c.name as contact_name, c.organization, c.phone_e164, c.email::text, c.city, c.notes, c.commercial_status, c.consent_status,
              u.name as assigned_name, w.display_name as connection_name, w.provider, ca.name as campaign_name, ca.number as campaign_number,
              coalesce(cv.last_inbound_at > now() - interval '24 hours', false) as window_open, '[]'::json as tags
         from conversations cv join contacts c on c.id = cv.contact_id left join users u on u.id = cv.assigned_user_id
         left join whatsapp_connections w on w.id = cv.whatsapp_connection_id left join campaigns ca on ca.id = cv.origin_campaign_id
        where cv.id = $1`, [id]);
    const [messages, tags, opportunity, events] = await Promise.all([
      db.query<MessageRow>(
        `select * from (select m.id, m.direction, m.sender_type, u.name as sender_name, case when m.deleted_at is null then m.body end as body,
                case when m.deleted_at is null then m.media_type end as media_type, m.status, m.error, m.channel, m.created_at, m.template_name,
                m.edited_at, m.deleted_at,
                (${CHANGEABLE("m", "w")} and m.media_type is null and m.created_at > now() - interval '${EDIT_MINUTES} minutes') as can_edit,
                (${CHANGEABLE("m", "w")} and m.created_at > now() - interval '${DELETE_HOURS} hours') as can_delete,
                case when m.media_type not in ('image','video','audio','document','sticker') or m.media_type is null then null
                     when m.media_url = '${MEDIA_UNAVAILABLE}' then 'unavailable' when m.media_url is not null then 'ready' else 'pending' end as media_state,
                case when $2 then w.display_name end as connection_name
           from messages m left join users u on u.id = m.sender_user_id
           join conversations cv on cv.id = m.conversation_id left join whatsapp_connections w on w.id = cv.whatsapp_connection_id
          where m.conversation_id = any($1::uuid[]) order by m.created_at desc limit 300) x order by created_at`, [group, group.length > 1]),
      db.query<{ id: string; name: string; color: string }>(`select t.id, t.name, t.color from contact_tags ct join tags t on t.id = ct.tag_id where ct.contact_id = $1 order by t.name`, [conv.contact_id]),
      db.maybeOne<{ id: string; stage_id: string; stage: string; value: string | null; status: string }>(
        `select o.id, o.stage_id, s.name as stage, o.value::text, o.status from opportunities o join pipeline_stages s on s.id = o.stage_id
          where o.contact_id = $1 and o.company_id = $2 order by (o.status = 'open') desc, o.created_at desc limit 1`, [conv.contact_id, companyId]),
      db.query<{ id: number; type: string; created_at: string; actor: string | null; data: Record<string, unknown> }>(
        `select e.id, e.type, e.created_at, u.name as actor, e.data from domain_events e left join users u on u.id = e.actor_user_id
          where e.contact_id = $1 order by e.created_at desc limit 15`, [conv.contact_id]),
    ]);
    return { conv: { ...conv, tags }, messages, opportunity, events };
  });
}

// ---------------------------------------------------------------------
// Envio pelo vendedor (assume o atendimento: a IA para de responder)
// ---------------------------------------------------------------------
const textSchema = requiredText("a mensagem", 4096);

async function prepareSend(db: Db, ctx: AuthContext, id: string) {
  const c = await loadConv(db, ctx, id);
  if (!c.whatsapp_connection_id) throw invalid("Esta conversa não está ligada a um número de WhatsApp.");
  const info = await db.one<{ phone: string | null; consent_status: string; conn_status: string; provider: string }>(
    // sem telefone: na conexão por QR Code o WhatsApp pode identificar o cliente só pelo código interno (@lid) — a resposta vai para ele
    `select coalesce(ct.whatsapp_e164, ct.phone_e164, case when w.provider = 'evolution' and ct.wa_user_id like '%@lid' then ct.wa_user_id end) as phone, ct.consent_status, w.status as conn_status, w.provider
       from contacts ct, whatsapp_connections w where ct.id = $1 and w.id = $2`, [c.contact_id, c.whatsapp_connection_id]);
  if (!info.phone) throw invalid("O contato não possui número de WhatsApp.");
  if (info.conn_status !== "connected") throw new AppError("INTEGRATION", "O número de WhatsApp desta conversa está desconectado. Reconecte em WhatsApp Comercial.");
  if (info.provider === "meta_cloud" && !(await windowOpen(db, id)))
    throw new AppError("INTEGRATION", "Fora da janela de 24h da Meta: só é possível enviar um modelo aprovado até o cliente responder.");
  return { c, info };
}

async function afterHumanSend(db: Db, ctx: AuthContext, id: string, contactId: string) {
  await db.exec(`update conversations set handled_by = 'human', ai_enabled = false, status = 'open',
                   assigned_user_id = coalesce(assigned_user_id, $2) where id = $1`, [id, ctx.user.id]);
  await db.exec(`update contacts set commercial_status = 'in_progress' where id = $1 and commercial_status in ('new','contacted')`, [contactId]);
}

export async function sendMessage(ctx: AuthContext, id: string, rawBody: string) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  const body = parse(textSchema, rawBody);
  // a falha fica registrada no histórico (a transação confirma) e só então é informada
  const r = await withScope(scopeOf(ctx), async (db) => {
    const { c, info } = await prepareSend(db, ctx, id);
    const res = await sendAndRecord(db, { companyId, connectionId: c.whatsapp_connection_id!, contactId: c.contact_id, toE164: info.phone!, conversationId: id,
      body, senderType: "user", senderUserId: ctx.user.id });
    if (res.ok) await afterHumanSend(db, ctx, id, c.contact_id);
    return res;
  });
  if (!r.ok) throw new AppError("INTEGRATION", `Mensagem não enviada: ${r.error}`);
  return { messageId: r.messageId };
}

const MAX_FILE = 15 * 1024 * 1024;
export async function sendFile(ctx: AuthContext, id: string, file: { name: string; type: string; base64: string; caption?: string }) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  if (!file?.base64) throw invalid("Selecione um arquivo.");
  if (file.base64.length * 0.75 > MAX_FILE) throw invalid("Arquivo maior que 15 MB.");
  const kind = file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : file.type.startsWith("audio/") ? "audio" : "document";
  const out = await withScope(scopeOf(ctx), async (db) => {
    const { c, info } = await prepareSend(db, ctx, id);
    const creds = await credentialsOf(db, c.whatsapp_connection_id!);
    const provider = PROVIDERS[creds.provider];
    if (!provider.sendMedia) throw new AppError("INTEGRATION", "O envio de arquivos ainda não está disponível para este tipo de conexão.");
    const msgId = randomUUID();
    const label = file.caption?.trim() || file.name;
    await db.exec(`insert into messages (id, company_id, conversation_id, contact_id, direction, sender_type, sender_user_id, body, media_type, status)
                   values ($1,$2,$3,$4,'outbound','user',$5,$6,$7,'queued')`, [msgId, companyId, id, c.contact_id, ctx.user.id, label, kind]);
    // a cópia fica guardada para aparecer na conversa (mesmo armazenamento das mídias recebidas)
    await storeMessageMedia(db, companyId, msgId, Buffer.from(file.base64, "base64"), file.type || "application/octet-stream", ctx.user.id);
    try {
      const r = await provider.sendMedia(creds, info.phone!, { type: kind, mimetype: file.type || "application/octet-stream", base64: file.base64, fileName: file.name.slice(0, 200), caption: file.caption });
      await db.exec(`update messages set status = 'sent', provider_message_id = $2 where id = $1`, [msgId, r.providerMessageId]);
      await db.exec(`update conversations set last_message_at = now(), last_message_preview = left($2, 160) where id = $1`, [id, `📎 ${label}`]);
    } catch (e) {
      const msg = e instanceof ProviderError ? e.message : "Falha no envio.";
      await db.exec(`update messages set status = 'failed', error = $2 where id = $1`, [msgId, msg]);
      return { error: msg, messageId: msgId };
    }
    await afterHumanSend(db, ctx, id, c.contact_id);
    return { error: null, messageId: msgId };
  });
  if (out.error) throw new AppError("INTEGRATION", `Arquivo não enviado: ${out.error}`);
  return { messageId: out.messageId };
}

const MAX_AUDIO = 15 * 1024 * 1024;
/** Áudio gravado pelo vendedor na conversa: vai como mensagem de voz e a cópia fica guardada para ouvir depois. */
export async function sendAudio(ctx: AuthContext, id: string, audio: { mimetype: string; base64: string; seconds?: number }) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  if (!audio?.base64) throw invalid("Grave um áudio antes de enviar.");
  if (audio.base64.length * 0.75 > MAX_AUDIO) throw invalid("Áudio maior que 15 MB. Grave um áudio mais curto.");
  const mime = (audio.mimetype || "audio/webm").split(";")[0].trim().toLowerCase();
  if (!mime.startsWith("audio/") && mime !== "video/webm") throw invalid("Formato de áudio não reconhecido.");
  const secs = Math.max(0, Math.min(3600, Math.round(Number(audio.seconds) || 0)));
  const label = secs ? `🎤 Áudio (${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")})` : "🎤 Áudio";
  const out = await withScope(scopeOf(ctx), async (db) => {
    const { c, info } = await prepareSend(db, ctx, id);
    const creds = await credentialsOf(db, c.whatsapp_connection_id!);
    const provider = PROVIDERS[creds.provider];
    if (!provider.sendAudio) throw new AppError("INTEGRATION", "O envio de áudio ainda não está disponível para este tipo de conexão.");
    const msgId = randomUUID();
    await db.exec(`insert into messages (id, company_id, conversation_id, contact_id, direction, sender_type, sender_user_id, body, media_type, status)
                   values ($1,$2,$3,$4,'outbound','user',$5,$6,'audio','queued')`, [msgId, companyId, id, c.contact_id, ctx.user.id, label]);
    await storeMessageMedia(db, companyId, msgId, Buffer.from(audio.base64, "base64"), mime === "video/webm" ? "audio/webm" : mime, ctx.user.id);
    try {
      const r = await provider.sendAudio(creds, info.phone!, { mimetype: mime, base64: audio.base64 });
      await db.exec(`update messages set status = 'sent', provider_message_id = $2 where id = $1`, [msgId, r.providerMessageId]);
      await db.exec(`update conversations set last_message_at = now(), last_message_preview = $2 where id = $1`, [id, label]);
    } catch (e) {
      const msg = e instanceof ProviderError ? e.message : "Falha no envio.";
      await db.exec(`update messages set status = 'failed', error = $2 where id = $1`, [msgId, msg]);
      return { error: msg, messageId: msgId };
    }
    await afterHumanSend(db, ctx, id, c.contact_id);
    return { error: null, messageId: msgId };
  });
  if (out.error) throw new AppError("INTEGRATION", `Áudio não enviado: ${out.error}`);
  return { messageId: out.messageId };
}

/**
 * Arquivo de uma mídia da conversa, com as mesmas regras de acesso da conversa
 * (vendedor: só as conversas dele). Mensagens antigas sem arquivo são baixadas na hora.
 */
// ---------------------------------------------------------------------
// Editar e apagar mensagens já enviadas (somente conexão por QR Code: a API oficial da Meta não oferece)
// ---------------------------------------------------------------------
const EDIT_MINUTES = 15; // limite do próprio WhatsApp para editar
const DELETE_HOURS = 48; // limite seguro do WhatsApp para "apagar para todos"
const CHANGEABLE = (m: string, w: string) =>
  `(${m}.direction = 'outbound' and ${m}.provider_message_id is not null and ${m}.deleted_at is null
    and ${m}.status in ('sent','delivered','read') and ${w}.provider = 'evolution')`;

async function loadOwnSent(db: Db, ctx: AuthContext, messageId: string) {
  parse(uuid, messageId);
  const m = await db.maybeOne<{ id: string; conversation_id: string; contact_id: string; body: string | null; media_type: string | null; provider_message_id: string | null;
    direction: string; status: string; deleted_at: string | null; age_min: number; connection_id: string | null; provider: string | null; conn_status: string | null; phone: string | null; last: boolean }>(
    `select m.id, m.conversation_id, m.contact_id, m.body, m.media_type, m.provider_message_id, m.direction, m.status, m.deleted_at,
            extract(epoch from now() - m.created_at) / 60 as age_min, w.id as connection_id, w.provider, w.status as conn_status,
            coalesce(ct.whatsapp_e164, ct.phone_e164, ct.wa_user_id) as phone,
            not exists (select 1 from messages n where n.conversation_id = m.conversation_id and n.created_at > m.created_at) as last
       from messages m join conversations cv on cv.id = m.conversation_id join contacts ct on ct.id = m.contact_id
       left join whatsapp_connections w on w.id = cv.whatsapp_connection_id
      where m.id = $1 and m.company_id = $2 ${visibility(ctx)}`, [messageId, ctx.company!.id]);
  if (!m) throw notFound("Mensagem não encontrada.");
  if (m.deleted_at) throw invalid("Esta mensagem já foi apagada.");
  if (m.direction !== "outbound") throw invalid("Só é possível editar ou apagar mensagens enviadas pela empresa.");
  if (!m.provider_message_id || !["sent", "delivered", "read"].includes(m.status)) throw invalid("Esta mensagem não chegou a ser enviada pelo WhatsApp.");
  if (m.provider !== "evolution") throw new AppError("INTEGRATION", "A API oficial da Meta não permite editar nem apagar mensagens já enviadas. Disponível só nos números conectados por QR Code.");
  if (m.conn_status !== "connected") throw new AppError("INTEGRATION", "O número de WhatsApp desta conversa está desconectado. Reconecte em WhatsApp Comercial.");
  return m;
}

export async function editMessage(ctx: AuthContext, messageId: string, rawBody: string) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  const body = parse(textSchema, rawBody);
  await withScope(scopeOf(ctx), async (db) => {
    const m = await loadOwnSent(db, ctx, messageId);
    if (m.media_type) throw invalid("Só é possível editar mensagens de texto. Para arquivos e áudios, apague e envie de novo.");
    if (m.age_min > EDIT_MINUTES) throw invalid(`O WhatsApp só permite editar até ${EDIT_MINUTES} minutos depois do envio. Você ainda pode apagar a mensagem.`);
    if (body === m.body) return;
    const creds = await credentialsOf(db, m.connection_id!);
    try { await PROVIDERS[creds.provider].editText!(creds, m.phone!, m.provider_message_id!, body); }
    catch (e) { throw new AppError("INTEGRATION", `Mensagem não editada: ${e instanceof ProviderError ? e.message : "falha no WhatsApp."}`); }
    await db.exec(`update messages set original_body = coalesce(original_body, body), body = $2, edited_at = now() where id = $1`, [m.id, body]);
    if (m.last) await db.exec(`update conversations set last_message_preview = left($2, 160) where id = $1`, [m.conversation_id, body]);
    await recordEvent(db, ctx, companyId, "message.edited", { contactId: m.contact_id, entityType: "message", entityId: m.id }, {});
  });
  return { ok: true };
}

export async function deleteMessage(ctx: AuthContext, messageId: string) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  await withScope(scopeOf(ctx), async (db) => {
    const m = await loadOwnSent(db, ctx, messageId);
    if (m.age_min > DELETE_HOURS * 60) throw invalid("O WhatsApp só permite apagar para todos até 2 dias depois do envio.");
    const creds = await credentialsOf(db, m.connection_id!);
    try { await PROVIDERS[creds.provider].deleteMessage!(creds, m.phone!, m.provider_message_id!); }
    catch (e) { throw new AppError("INTEGRATION", `Mensagem não apagada: ${e instanceof ProviderError ? e.message : "falha no WhatsApp."}`); }
    await db.exec(`update messages set deleted_at = now(), deleted_by = $2 where id = $1`, [m.id, ctx.user.id]);
    if (m.last) await db.exec(`update conversations set last_message_preview = '🚫 Mensagem apagada' where id = $1`, [m.conversation_id]);
    await recordEvent(db, ctx, companyId, "message.deleted", { contactId: m.contact_id, entityType: "message", entityId: m.id }, {});
  });
  return { ok: true };
}

export async function getMessageMedia(ctx: AuthContext, messageId: string) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  parse(uuid, messageId);
  const r = await withScope(scopeOf(ctx), async (db) => {
    const ok = await db.maybeOne<{ id: string; media_type: string | null; body: string | null }>(
      `select m.id, m.media_type, m.body from messages m join conversations cv on cv.id = m.conversation_id
        where m.id = $1 and m.company_id = $2 ${visibility(ctx)}`, [messageId, companyId]);
    if (!ok || !ok.media_type || !MEDIA_TYPES.includes(ok.media_type)) throw notFound("Mídia não encontrada.");
    const msg = (await loadMediaMessage(db, messageId))!;
    if (!msg.media_url) {
      // erro temporário: não marca nada (a transação confirma o que já foi feito) e avisa
      try { await downloadMessageMedia(db, msg); } catch { return { file: null, retry: true, mediaType: ok.media_type, name: ok.body }; }
    }
    return { file: await getFile(db, companyId, `media/${messageId}`), retry: false, mediaType: ok.media_type, name: ok.body };
  });
  if (r.retry) throw new AppError("INTEGRATION", "Não foi possível baixar a mídia do WhatsApp agora. Tente novamente em instantes.");
  if (!r.file) throw notFound("Esta mídia não está mais disponível no WhatsApp. Veja no celular.");
  return { file: r.file, mediaType: r.mediaType, name: r.name };
}

/** Resumo para o administrador: conversas não respondidas sem vendedor e vendedores ativos. */
export async function pendingDistribution(ctx: AuthContext) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  if (!isCompanyAdmin(ctx)) return null;
  return withScope(scopeOf(ctx), (db) => db.one<{ unassigned: number; sellers: number; dispatch: number }>(
    `select (select count(*)::int from conversations cv where cv.company_id = $1 and cv.assigned_user_id is null and cv.status <> 'closed' and cv.origin_campaign_id is null
               and (select m.direction from messages m where m.conversation_id = cv.id order by m.created_at desc limit 1) = 'inbound') as unassigned,
            (select count(distinct cv.contact_id)::int from conversations cv where cv.company_id = $1 and ${DISPATCH_WAITING} and cv.status <> 'closed'
               and cv.archived_at is null and cv.last_inbound_at is not null) as dispatch,
            (select count(*)::int from company_memberships cm join users u on u.id = cm.user_id and u.is_active
              where cm.company_id = $1 and cm.is_active and cm.role = 'seller') as sellers`, [companyId]));
}

/** Distribui agora as conversas não respondidas sem vendedor (botão do administrador). */
export async function distributePendingNow(ctx: AuthContext) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  if (!isCompanyAdmin(ctx)) throw forbidden("Somente o administrador da empresa distribui conversas.");
  const { distributePending } = await import("../webhooks/whatsapp");
  return withScope(scopeOf(ctx), (db) => distributePending(db, companyId));
}

// ---------------------------------------------------------------------
// Atribuição, IA, situação, retorno e notas
// ---------------------------------------------------------------------
export async function transferConversation(ctx: AuthContext, id: string, toUserId: string | null) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  return withScope(scopeOf(ctx), async (db) => {
    const c = await loadConv(db, ctx, id);
    if (!isCompanyAdmin(ctx) && c.assigned_user_id !== ctx.user.id) throw forbidden("Só é possível transferir conversas que estão com você.");
    if (toUserId) {
      parse(uuid, toUserId);
      const ok = await db.maybeOne(`select 1 from company_memberships where company_id = $1 and user_id = $2 and is_active`, [companyId, toUserId]);
      if (!ok) throw invalid("Vendedor inválido.");
    } else if (!isCompanyAdmin(ctx)) throw forbidden("Somente o administrador pode deixar a conversa sem responsável.");
    await applyTransfer(db, ctx, companyId, { id, contact_id: c.contact_id, assigned_user_id: c.assigned_user_id }, toUserId);
  });
}

async function applyTransfer(db: Db, ctx: AuthContext, companyId: string, c: { id: string; contact_id: string; assigned_user_id: string | null }, toUserId: string | null, preview?: string | null) {
  // o cliente inteiro muda de vendedor (todos os números) — exceto as conversas no WhatsApp pessoal de um vendedor,
  // que continuam com o dono do número (a não ser que seja justamente essa a conversa transferida)
  await db.exec(`update conversations cv set assigned_user_id = $3 where cv.company_id = $1 and cv.contact_id = $2
                   and (cv.id = $4 or (cv.archived_at is null and not ${PERSONAL_CONV()}))`,
    [companyId, c.contact_id, toUserId, c.id]);
  // o contato acompanha a conversa: o novo vendedor passa a vê-lo também em Contatos e CRM
  await db.exec(`update contacts set owner_user_id = $2 where id = $1`, [c.contact_id, toUserId]);
  await db.exec(`update opportunities set owner_user_id = $2 where contact_id = $1 and status = 'open'`, [c.contact_id, toUserId]);
  await recordEvent(db, ctx, companyId, "conversation.transferred", { contactId: c.contact_id, entityType: "conversation", entityId: c.id }, { to: toUserId });
  if (toUserId && toUserId !== c.assigned_user_id) await recordAssignment(db, { companyId, conversationId: c.id, contactId: c.contact_id, userId: toUserId, reason: "transfer", by: ctx.user.id, preview });
}

const redistributeSchema = z.object({
  fromUserId: uuid,
  to: z.union([z.literal("rodizio"), uuid]),
  scope: z.enum(["pendentes", "abertas"]).default("abertas"),
});

/**
 * Administrador: passa as conversas de um vendedor para outro vendedor ou em rodízio entre os demais vendedores ativos
 * (quem tem menos conversas abertas recebe primeiro). "pendentes" = só as que aguardam resposta (última mensagem do cliente).
 */
export async function redistributeConversations(ctx: AuthContext, raw: z.input<typeof redistributeSchema>) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  if (!isCompanyAdmin(ctx)) throw forbidden("Somente o administrador da empresa redistribui conversas.");
  const i = parse(redistributeSchema, raw);
  if (i.to === i.fromUserId) throw invalid("Escolha um vendedor diferente do atual.");
  return withScope(scopeOf(ctx), async (db) => {
    const targets = (await db.query<{ user_id: string; load: number }>(
      `select cm.user_id, (select count(*)::int from conversations c where c.company_id = $1 and c.assigned_user_id = cm.user_id and c.status <> 'closed' and c.archived_at is null) as load
         from company_memberships cm join users u on u.id = cm.user_id and u.is_active
        where cm.company_id = $1 and cm.is_active and cm.user_id <> $2 and ($3::uuid is null and cm.role = 'seller' or cm.user_id = $3::uuid)
        order by 2, cm.created_at`, [companyId, i.fromUserId, i.to === "rodizio" ? null : i.to]));
    if (!targets.length) throw invalid(i.to === "rodizio" ? "Não há outros vendedores ativos para receber as conversas." : "Vendedor de destino inválido ou desativado.");
    const convs = await db.query<{ id: string; contact_id: string; assigned_user_id: string; preview: string | null }>(
      `select cv.id, cv.contact_id, cv.assigned_user_id, cv.last_message_preview as preview from conversations cv
        where cv.company_id = $1 and cv.assigned_user_id = $2 and cv.status <> 'closed' and cv.archived_at is null
          and not ${PERSONAL_CONV()} -- WhatsApp do próprio vendedor não é redistribuído
          ${i.scope === "pendentes" ? "and (select m.direction from messages m where m.conversation_id = cv.id order by m.created_at desc limit 1) = 'inbound'" : ""}
        order by cv.last_message_at desc nulls last`, [companyId, i.fromUserId]);
    // rodízio equilibrado: cada conversa vai para quem está com menos conversas abertas no momento
    const load = new Map(targets.map((t) => [t.user_id, t.load]));
    const seen = new Set<string>();
    for (const c of convs) {
      if (seen.has(c.contact_id)) continue; // o cliente já foi com a outra conversa dele
      seen.add(c.contact_id);
      const to = [...load.entries()].sort((a, b) => a[1] - b[1])[0][0];
      await applyTransfer(db, ctx, companyId, c, to, c.preview);
      load.set(to, load.get(to)! + 1);
    }
    return { moved: convs.length, targets: targets.length };
  });
}

export async function assumeConversation(ctx: AuthContext, id: string) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  return withScope(scopeOf(ctx), async (db) => {
    const c = await loadConv(db, ctx, id);
    if (c.assigned_user_id && c.assigned_user_id !== ctx.user.id && !isCompanyAdmin(ctx)) throw forbidden();
    const group = await contactGroup(db, ctx, id, c.contact_id);
    await db.exec(`update conversations set assigned_user_id = $2, handled_by = 'human', ai_enabled = false where id = any($1::uuid[])`, [group, ctx.user.id]);
    await db.exec(`update contacts set owner_user_id = coalesce(owner_user_id, $2) where id = $1`, [c.contact_id, ctx.user.id]);
    await recordEvent(db, ctx, companyId, "conversation.assumed", { contactId: c.contact_id, entityType: "conversation", entityId: id });
    if (c.assigned_user_id !== ctx.user.id) await recordAssignment(db, { companyId, conversationId: id, contactId: c.contact_id, userId: ctx.user.id, reason: "assumed", by: ctx.user.id });
  });
}

export async function setConversationAi(ctx: AuthContext, id: string, enabled: boolean) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  if (enabled && !hasFeature(ctx, "ai_chatbot")) throw forbidden("O Chatbot IA não está liberado para o seu acesso.");
  return withScope(scopeOf(ctx), async (db) => {
    const c = await loadConv(db, ctx, id);
    await db.exec(`update conversations set ai_enabled = $2, handled_by = case when $2 then 'ai' else 'human' end where id = $1`, [id, enabled]);
    await recordEvent(db, ctx, companyId, enabled ? "conversation.ai_on" : "conversation.ai_off", { contactId: c.contact_id, entityType: "conversation", entityId: id });
  });
}

export async function setConversationStatus(ctx: AuthContext, id: string, status: "open" | "closed") {
  assertCompany(ctx);
  assertFeature(ctx, "conversations");
  return withScope(scopeOf(ctx), async (db) => {
    const c = await loadConv(db, ctx, id);
    const group = await contactGroup(db, ctx, id, c.contact_id);
    await db.exec(`update conversations set status = $2, unread_count = case when $2 = 'closed' then 0 else unread_count end where id = any($1::uuid[])`, [group, status]);
  });
}

export async function setFollowUp(ctx: AuthContext, id: string, when: string | null) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  const at = when ? new Date(when) : null;
  if (when && (!at || isNaN(at.getTime()))) throw invalid("Data de retorno inválida.");
  return withScope(scopeOf(ctx), async (db) => {
    const c = await loadConv(db, ctx, id);
    await db.exec(`update conversations set next_follow_up_at = $2 where id = $1`, [id, at?.toISOString() ?? null]);
    await db.exec(`update opportunities set next_follow_up_at = $2 where contact_id = $1 and status = 'open'`, [c.contact_id, at?.toISOString() ?? null]);
    if (at) await recordEvent(db, ctx, companyId, "conversation.follow_up", { contactId: c.contact_id }, { at: at.toISOString() });
  });
}

export async function saveContactNotes(ctx: AuthContext, id: string, notes: string) {
  assertCompany(ctx);
  assertFeature(ctx, "conversations");
  const n = parse(z.string().max(5000, "Máximo de 5000 caracteres."), notes ?? "");
  return withScope(scopeOf(ctx), async (db) => {
    const c = await loadConv(db, ctx, id);
    await db.exec(`update contacts set notes = $2 where id = $1`, [c.contact_id, n || null]);
  });
}

/** Cria a negociação no CRM a partir da conversa (primeira etapa do funil padrão). */
export async function createOpportunityFromConversation(ctx: AuthContext, id: string) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "crm");
  return withScope(scopeOf(ctx), async (db) => {
    const c = await loadConv(db, ctx, id);
    const open = await db.maybeOne<{ id: string }>(`select id from opportunities where contact_id = $1 and status = 'open'`, [c.contact_id]);
    if (open) return { id: open.id, existed: true };
    const st = await db.one<{ pipeline_id: string; stage_id: string }>(
      `select p.id as pipeline_id, s.id as stage_id from pipelines p join pipeline_stages s on s.pipeline_id = p.id
        where p.company_id = $1 and p.is_default and s.kind = 'open' order by s.position limit 1`, [companyId]);
    const cv = await db.one<{ origin_campaign_id: string | null; name: string | null }>(
      `select cv.origin_campaign_id, ct.name from conversations cv join contacts ct on ct.id = cv.contact_id where cv.id = $1`, [id]);
    const oid = randomUUID();
    await db.exec(`insert into opportunities (id, company_id, contact_id, pipeline_id, stage_id, owner_user_id, campaign_id, conversation_id, title)
                   values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [oid, companyId, c.contact_id, st.pipeline_id, st.stage_id, c.assigned_user_id ?? ctx.user.id, cv.origin_campaign_id, id, cv.name ? `Negociação — ${cv.name}` : "Negociação"]);
    await recordEvent(db, ctx, companyId, "opportunity.created", { contactId: c.contact_id, campaignId: cv.origin_campaign_id, entityType: "opportunity", entityId: oid });
    return { id: oid, existed: false };
  });
}

/** Sugestão de resposta com IA (o vendedor revisa antes de enviar). */
export async function suggestReply(ctx: AuthContext, id: string) {
  assertCompany(ctx);
  assertFeature(ctx, "ai_messages");
  const data = await getConversation(ctx, id);
  const history = data.messages.slice(-20).map((m) => `${m.direction === "inbound" ? "Cliente" : "Empresa"}: ${m.body ?? `[${m.media_type}]`}`).join("\n");
  if (!history) throw invalid("Ainda não há mensagens nesta conversa.");
  return generateText(
    `Você ajuda vendedores da empresa "${ctx.company!.name}" a responder clientes no WhatsApp, em português do Brasil.
Escreva UMA resposta curta, cordial e objetiva para a última mensagem do cliente. Não invente preços, prazos, ofertas ou informações que não aparecem na conversa;
se faltar informação, faça uma pergunta ao cliente ou diga que vai verificar. Responda somente com o texto da mensagem.`,
    `Conversa:\n${history}\n\nResposta sugerida:`, { effort: "low" });
}

// ---------------------------------------------------------------------
// Respostas rápidas
// ---------------------------------------------------------------------
export async function listQuickReplies(ctx: AuthContext) {
  const companyId = assertCompany(ctx);
  return withScope(scopeOf(ctx), (db) => db.query<{ id: string; shortcut: string; body: string }>(`select id, shortcut, body from quick_replies where company_id = $1 order by shortcut`, [companyId]));
}
export async function saveQuickReply(ctx: AuthContext, raw: { shortcut: string; body: string }) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  const shortcut = parse(z.string().trim().regex(/^[a-z0-9_-]{2,30}$/i, "Atalho: 2 a 30 letras, números, - ou _ (sem espaços)."), (raw.shortcut ?? "").replace(/^\//, ""));
  const body = parse(requiredText("o texto", 2000), raw.body);
  return withScope(scopeOf(ctx), (db) => db.exec(
    `insert into quick_replies (company_id, shortcut, body) values ($1, lower($2), $3) on conflict (company_id, shortcut) do update set body = excluded.body`, [companyId, shortcut, body]));
}
export async function deleteQuickReply(ctx: AuthContext, id: string) {
  const companyId = assertCompany(ctx);
  if (!isCompanyAdmin(ctx)) throw forbidden();
  parse(uuid, id);
  return withScope(scopeOf(ctx), (db) => db.exec(`delete from quick_replies where id = $1 and company_id = $2`, [id, companyId]));
}

export async function unreadCount(ctx: AuthContext) {
  if (!ctx.company || !hasFeature(ctx, "conversations")) return 0;
  return withScope(scopeOf(ctx), async (db) => (await db.one<{ n: number }>(
    `select coalesce(sum(unread_count), 0)::int as n from conversations cv where cv.company_id = $1 and cv.status <> 'closed' ${visibility(ctx)}`, [ctx.company!.id])).n);
}
