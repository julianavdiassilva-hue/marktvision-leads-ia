/**
 * Processamento dos webhooks do WhatsApp (Meta). Roda em modo sistema e descobre a empresa
 * pelo phone_number_id do número conectado — nunca por dado vindo do cliente.
 * Idempotente: mensagens repetidas (mesmo id da Meta) são ignoradas.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { randomUUID } from "node:crypto";
import { withScope, SYSTEM, type Db } from "../db";
import { recordEvent } from "../events";
import { applyAutoTag, ensureConversation, PAID_TRAFFIC_TAG, PERSONAL_CONV, paidTrafficOf, recordAssignment, resolveAssignee, tagDispatchLead } from "../messaging";
import { normalizePhone } from "@/lib/phone";
import { enqueueMediaDownload, MEDIA_TYPES } from "../services/media";
import type { MediaRef } from "../integrations/whatsapp/provider";
import { phoneForLid, realName } from "../integrations/whatsapp/lid";
import { mergeContacts } from "../contacts-merge";

export const OPT_OUT_WORDS = ["SAIR", "PARAR", "STOP", "CANCELAR", "DESCADASTRAR", "NAO QUERO", "NÃO QUERO"];

export function validSignature(rawBody: string, header: string | null, secret: string | undefined) {
  if (!secret || !header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const got = header.slice(7);
  if (got.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(got, "hex"), Buffer.from(expected, "hex"));
}

export type Conn = { id: string; company_id: string; phone_number: string | null; connection_mode: string };
type WaMessage = { from?: string; from_user_id?: string; to?: string; to_user_id?: string; id: string; timestamp?: string; type: string; [k: string]: unknown };

/** Texto legível de qualquer tipo de mensagem. */
export function messageText(m: WaMessage): { body: string | null; mediaType: string | null } {
  const t = m.type;
  const part = (m[t] ?? {}) as Record<string, unknown>;
  if (t === "text") return { body: String(part.body ?? ""), mediaType: null };
  if (t === "button") return { body: String(part.text ?? ""), mediaType: null };
  if (t === "interactive") {
    const r = (part.button_reply ?? part.list_reply ?? {}) as { title?: string };
    return { body: r.title ?? "[resposta interativa]", mediaType: null };
  }
  if (["image", "video", "document", "audio", "sticker"].includes(t))
    return { body: (part.caption as string) ?? (part.filename as string) ?? null, mediaType: t };
  if (t === "location") return { body: `[localização] ${part.name ?? ""} ${part.address ?? ""}`.trim(), mediaType: "location" };
  if (t === "contacts") return { body: "[contato compartilhado]", mediaType: "contacts" };
  if (t === "reaction") return { body: `[reação] ${part.emoji ?? ""}`, mediaType: "reaction" };
  if (t === "unsupported") return { body: "[mensagem não suportada — veja no aplicativo do WhatsApp]", mediaType: typeof part.kind === "string" ? `unsupported:${part.kind}`.slice(0, 80) : null };
  return { body: `[${t}]`, mediaType: t };
}

/**
 * Localiza ou cria o contato pelo telefone e/ou identificador do WhatsApp (BSUID / código @lid).
 * Se o mesmo cliente já tinha dois cadastros (um só com o código, outro com o telefone), eles são juntados.
 */
async function resolveContact(db: Db, companyId: string, p: { phone?: string | null; userId?: string | null; name?: string | null }) {
  const phone = p.phone ? normalizePhone("+" + p.phone.replace(/\D/g, "")) : null;
  const name = realName(p.name);
  type Row = { id: string; wa_user_id: string | null; name: string | null; phone_e164: string | null; whatsapp_e164: string | null };
  const byUser = p.userId ? await db.maybeOne<Row>(`select id, wa_user_id, name, phone_e164, whatsapp_e164 from contacts where company_id = $1 and wa_user_id = $2`, [companyId, p.userId]) : null;
  const byPhone = phone ? await db.maybeOne<Row>(
    `select id, wa_user_id, name, phone_e164, whatsapp_e164 from contacts where company_id = $1 and (phone_e164 = $2 or whatsapp_e164 = $2)
      order by (phone_e164 = $2) desc limit 1`, [companyId, phone]) : null;
  let found = byUser ?? byPhone;
  if (byUser && byPhone && byUser.id !== byPhone.id && !byPhone.wa_user_id) {
    // mesmo cliente com dois cadastros: o do código vai para o do telefone
    await mergeContacts(db, companyId, byUser.id, byPhone.id);
    found = { ...byPhone, wa_user_id: p.userId ?? null };
  }
  if (found) {
    if (p.userId && !found.wa_user_id) await db.exec(`update contacts set wa_user_id = $2 where id = $1 and not exists (select 1 from contacts where company_id = $3 and wa_user_id = $2)`, [found.id, p.userId, companyId]);
    if (phone && !found.phone_e164 && !found.whatsapp_e164 && !byPhone) await db.exec(`update contacts set phone_e164 = $2 where id = $1`, [found.id, phone]);
    if (name && (!realName(found.name) || found.name === "Contato WhatsApp")) await db.exec(`update contacts set name = $2 where id = $1`, [found.id, name]);
    return { id: found.id, created: false };
  }
  const id = randomUUID();
  await db.exec(
    `insert into contacts (id, company_id, name, phone_e164, wa_user_id, source, source_detail) values ($1,$2,$3,$4,$5,'whatsapp',$6)`,
    [id, companyId, name || (phone ? null : "Contato WhatsApp"), phone, p.userId ?? null, { first_contact: "whatsapp" }]);
  await recordEvent(db, null, companyId, "contact.created", { contactId: id }, { source: "whatsapp" });
  return { id, created: true };
}

/** Contatos que só têm o código @lid: busca o telefone na sessão do WhatsApp e completa (ou junta com o cadastro do telefone). */
export async function resolveLidContacts(db: Db, limit = 500) {
  const rows = await db.query<{ id: string; company_id: string; wa_user_id: string }>(
    `select id, company_id, wa_user_id from contacts where wa_user_id like '%@lid' and phone_e164 is null and whatsapp_e164 is null order by updated_at desc limit $1`, [limit]);
  let fixed = 0;
  for (const r of rows) {
    const phone = await phoneForLid(r.wa_user_id);
    if (!phone) continue;
    await resolveContact(db, r.company_id, { phone, userId: r.wa_user_id });
    fixed++;
  }
  return fixed;
}

async function insertMessage(db: Db, a: { companyId: string; conversationId: string; contactId: string; direction: "inbound" | "outbound";
  senderType: "contact" | "user"; m: WaMessage; channel: "api" | "business_app" | "history"; status: string }) {
  const { body, mediaType } = messageText(a.m);
  // tempo real: horário de chegada (ms, preserva a ordem); histórico/atrasadas: horário original do WhatsApp
  const orig = a.m.timestamp ? new Date(Number(a.m.timestamp) * 1000) : null;
  const ts = a.channel === "history" && orig ? orig : orig && Date.now() - orig.getTime() > 5 * 60_000 ? orig : new Date();
  const r = await db.query<{ id: string }>(
    `insert into messages (company_id, conversation_id, contact_id, direction, sender_type, body, media_type, provider_message_id, status, channel, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict (company_id, provider_message_id) where provider_message_id is not null do nothing returning id`,
    [a.companyId, a.conversationId, a.contactId, a.direction, a.senderType, body, mediaType, a.m.id, a.status, a.channel, ts.toISOString()]);
  // mídia: o arquivo é baixado pela fila (Evolution: mensagem original; Meta: id da mídia)
  if (r.length && mediaType && MEDIA_TYPES.includes(mediaType)) {
    const part = (a.m[a.m.type] ?? {}) as { id?: string };
    const ref: MediaRef = (a.m.media_ref as MediaRef | undefined) ?? (part.id ? { id: part.id } : { providerMessageId: a.m.id });
    await enqueueMediaDownload(db, a.companyId, r[0].id, ref);
  }
  return { inserted: r.length > 0, body, at: ts };
}

const RANK: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3 };

const known = async (db: Db, companyId: string, providerMessageId: string | undefined) => !!providerMessageId &&
  !!(await db.maybeOne(`select 1 from messages where company_id = $1 and provider_message_id = $2`, [companyId, providerMessageId]));

export async function handleMessages(db: Db, conn: Conn, value: Record<string, unknown>) {
  let phrases: string[] | null = null; // frases do anúncio (carregadas só se chegar mensagem nova)
  const contacts = (value.contacts ?? []) as { wa_id?: string; user_id?: string; profile?: { name?: string; username?: string } }[];
  for (const m of (value.messages ?? []) as WaMessage[]) {
    if (await known(db, conn.company_id, m.id)) continue; // aviso repetido do WhatsApp
    const prof = contacts.find((c) => (m.from_user_id && c.user_id === m.from_user_id) || (m.from && c.wa_id === m.from));
    const contact = await resolveContact(db, conn.company_id, { phone: m.from ?? prof?.wa_id, userId: m.from_user_id ?? prof?.user_id, name: prof?.profile?.name ?? prof?.profile?.username });
    const convId = await ensureConversation(db, conn.company_id, contact.id, conn.id, null, true); // lead que chega: sempre ganha vendedor
    const ins = await insertMessage(db, { companyId: conn.company_id, conversationId: convId, contactId: contact.id, direction: "inbound", senderType: "contact", m, channel: "api", status: "received" });
    if (!ins.inserted) continue; // repetido
    await db.exec(`update conversations set last_inbound_at = $2, last_message_at = $2, last_message_preview = left($3, 160),
                     unread_count = unread_count + 1, status = 'open', archived_at = null, archive_reason = null, pre_archive_status = null where id = $1`, [convId, ins.at.toISOString(), ins.body ?? "[mídia]"]);
    // vínculo com a campanha que gerou a resposta
    const cc = await db.maybeOne<{ id: string; campaign_id: string }>(
      `select cc.id, cc.campaign_id from campaign_contacts cc join campaigns c on c.id = cc.campaign_id
        where cc.contact_id = $1 and cc.status in ('sent','delivered','read','replied')
          and (c.whatsapp_connection_id = $2 or c.settings->'extraConnectionIds' @> to_jsonb($2::text)) -- número principal ou do rodízio
        order by cc.sent_at desc nulls last limit 1`, [contact.id, conn.id]);
    if (cc) {
      await db.exec(`update campaign_contacts set status = 'replied', replied_at = coalesce(replied_at, now()) where id = $1`, [cc.id]);
      await db.exec(`update conversations set origin_campaign_id = coalesce(origin_campaign_id, $2) where id = $1`, [convId, cc.campaign_id]);
    }
    // respondeu a um disparo: etiqueta "LEAD BOOT DISPARO" (fica no contato e aparece na Central)
    if (cc || (await db.maybeOne(`select 1 from conversations where id = $1 and origin_campaign_id is not null`, [convId]))) await tagDispatchLead(db, conn.company_id, contact.id);
    // veio de anúncio (tráfego pago): etiqueta "LEAD TRÁFEGO PAGO"
    phrases ??= (await db.one<{ p: string[] | null }>(`select lead_rules->'paidTrafficPhrases' as p from companies where id = $1`, [conn.company_id])).p ?? [];
    const paid = paidTrafficOf(m, ins.body ?? null, phrases);
    if (paid) {
      await applyAutoTag(db, conn.company_id, contact.id, PAID_TRAFFIC_TAG);
      await recordEvent(db, null, conn.company_id, "contact.paid_traffic", { contactId: contact.id }, { via: paid.via, headline: paid.headline ?? null, conversation_id: convId });
    }
    await db.exec(`update contacts set commercial_status = 'in_progress' where id = $1 and commercial_status in ('new','contacted')`, [contact.id]);
    await recordEvent(db, null, conn.company_id, "contact.replied", { contactId: contact.id, campaignId: cc?.campaign_id ?? null }, { conversation_id: convId });
    // descadastramento solicitado pelo contato
    const norm = (ins.body ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toUpperCase();
    if (OPT_OUT_WORDS.some((w) => norm === w.normalize("NFD").replace(/[̀-ͯ]/g, ""))) {
      await db.exec(`update contacts set consent_status = 'opted_out', opted_out_at = now(), consent_source = 'Pediu pelo WhatsApp' where id = $1`, [contact.id]);
      await db.exec(`update campaign_contacts set status = 'skipped', error = 'Contato descadastrado (opt-out)' where contact_id = $1 and status = 'pending'`, [contact.id]);
      await recordEvent(db, null, conn.company_id, "contact.consent", { contactId: contact.id }, { consent: "opted_out", source: "whatsapp" });
      await db.exec(`insert into jobs (company_id, type, payload) values ($1,'whatsapp.send_text',$2)`,
        [conn.company_id, { conversationId: convId, body: "Pronto! Você não receberá mais mensagens nossas. Se mudar de ideia, é só nos chamar.", senderType: "system" }]);
    } else {
      // Chatbot IA: liga automaticamente conforme o modo da campanha de origem ou a regra de novos contatos
      // WhatsApp do vendedor: o chatbot nunca liga sozinho (o próprio vendedor atende; pode ligar manualmente na conversa)
      const conv = await db.one<{ ai_enabled: boolean; handled_by: string; response_mode: string | null; auto_new: boolean }>(
        `select cv.ai_enabled, cv.handled_by, ca.response_mode, coalesce(s.auto_reply_new and s.enabled, false) and not ${PERSONAL_CONV()} as auto_new
           from conversations cv left join campaigns ca on ca.id = cv.origin_campaign_id left join ai_settings s on s.company_id = cv.company_id where cv.id = $1`, [convId]);
      let aiOn = conv.ai_enabled;
      if (!aiOn && conv.handled_by === "none" && ((conv.response_mode && conv.response_mode !== "human") || (!conv.response_mode && conv.auto_new))) {
        await db.exec(`update conversations set ai_enabled = true, handled_by = 'ai' where id = $1`, [convId]);
        aiOn = true;
      }
      if (aiOn) await db.exec(`insert into jobs (company_id, type, payload, run_at, dedupe_key) values ($1,'ai.reply',$2, now() + interval '5 seconds', $3) on conflict do nothing`,
        [conn.company_id, { conversationId: convId }, `ai.reply:${convId}`]);
    }
  }
  for (const s of (value.statuses ?? []) as { id: string; status: string; errors?: { code?: number; title?: string; message?: string }[] }[]) {
    const msg = await db.maybeOne<{ id: string; status: string }>(`select id, status from messages where company_id = $1 and provider_message_id = $2`, [conn.company_id, s.id]);
    if (!msg) continue;
    if (s.status === "failed") {
      if ((RANK[msg.status] ?? 0) >= 2) continue;
      const err = s.errors?.[0]; const text = `${err?.title ?? "Falha na entrega"}${err?.code ? ` (código ${err.code})` : ""}`;
      await db.exec(`update messages set status = 'failed', error = $2 where id = $1`, [msg.id, text]);
      await db.exec(`update campaign_contacts set status = 'failed', error = $2 where message_id = $1 and status in ('sent','sending')`, [msg.id, text]);
      continue;
    }
    if (!(s.status in RANK) || (RANK[s.status] ?? 0) <= (RANK[msg.status] ?? -1)) continue;
    await db.exec(`update messages set status = $2 where id = $1`, [msg.id, s.status]);
    if (s.status === "delivered") await db.exec(`update campaign_contacts set status = 'delivered', delivered_at = now() where message_id = $1 and status = 'sent'`, [msg.id]);
    if (s.status === "read") await db.exec(`update campaign_contacts set status = 'read', read_at = now(), delivered_at = coalesce(delivered_at, now()) where message_id = $1 and status in ('sent','delivered')`, [msg.id]);
  }
}

/** Mensagens enviadas pelo app WhatsApp Business no celular (coexistência). */
export async function handleEchoes(db: Db, conn: Conn, value: Record<string, unknown>) {
  for (const m of (value.message_echoes ?? []) as WaMessage[]) {
    // eco de mensagem enviada pela própria plataforma: já está na conversa certa — não cria contato/conversa de novo
    if (await known(db, conn.company_id, m.id)) continue;
    const contact = await resolveContact(db, conn.company_id, { phone: m.to, userId: m.to_user_id });
    const convId = await ensureConversation(db, conn.company_id, contact.id, conn.id);
    const ins = await insertMessage(db, { companyId: conn.company_id, conversationId: convId, contactId: contact.id, direction: "outbound", senderType: "user", m, channel: "business_app", status: "sent" });
    if (ins.inserted) await db.exec(`update conversations set last_message_at = greatest(coalesce(last_message_at, $2), $2), last_message_preview = left($3, 160) where id = $1`, [convId, ins.at.toISOString(), ins.body ?? "[mídia]"]);
  }
}

/** Histórico de até 6 meses compartilhado pelo cliente na coexistência. */
export async function handleHistory(db: Db, conn: Conn, value: Record<string, unknown>, opts: { distributeUnanswered?: boolean; recovery?: boolean } = {}) {
  let imported = 0;
  const bizDigits = (conn.phone_number ?? "").replace(/\D/g, "");
  for (const h of (value.history ?? []) as { metadata?: { progress?: number }; threads?: { id?: string; context?: { wa_id?: string; user_id?: string; username?: string }; messages?: WaMessage[] }[]; errors?: { code?: number }[] }[]) {
    if (h.errors?.some((e) => e.code === 2593109)) {
      await db.exec(`update whatsapp_connections set onboarding = onboarding || '{"history_shared": false}' where id = $1`, [conn.id]); continue;
    }
    for (const t of h.threads ?? []) {
      const contact = await resolveContact(db, conn.company_id, { phone: t.context?.wa_id ?? t.id, userId: t.context?.user_id, name: t.context?.username });
      const convId = await ensureConversation(db, conn.company_id, contact.id, conn.id);
      let last: Date | null = null; let lastBody: string | null = null; let newInbound = 0;
      for (const m of t.messages ?? []) {
        // QR Code: o sentido vem marcado (fromMe) — vale mesmo quando o telefone do número ainda não é conhecido
        const outbound = typeof m.outbound === "boolean" ? m.outbound : !m.from_user_id && !!m.from && m.from.replace(/\D/g, "") === bizDigits || (!!m.to && !m.from_user_id);
        const ins = await insertMessage(db, { companyId: conn.company_id, conversationId: convId, contactId: contact.id, direction: outbound ? "outbound" : "inbound",
          senderType: outbound ? "user" : "contact", m, channel: "history", status: outbound ? "sent" : "received" });
        if (ins.inserted) { imported++; if (!outbound) newInbound++; }
        if (ins.inserted && (!last || ins.at > last)) { last = ins.at; lastBody = ins.body ?? "[mídia]"; }
      }
      if (last && opts.recovery) {
        // recuperação do período fora do ar: a conversa volta para a Central com a última mensagem e as não lidas pendentes
        await db.exec(`update conversations cv set
             last_message_preview = case when cv.last_message_at is null or $2 >= cv.last_message_at then left($3, 160) else cv.last_message_preview end,
             last_message_at = greatest(coalesce(cv.last_message_at, $2), $2),
             last_inbound_at = greatest(cv.last_inbound_at, (select max(m.created_at) from messages m where m.conversation_id = cv.id and m.direction = 'inbound')),
             archived_at = null, archive_reason = null, pre_archive_status = null,
             status = case when $4 > 0 then 'open' else coalesce(cv.pre_archive_status, cv.status) end,
             unread_count = case when cv.assigned_user_id is null then cv.unread_count else greatest(cv.unread_count,
               (select count(*)::int from messages m where m.conversation_id = cv.id and m.direction = 'inbound'
                  and m.created_at > coalesce((select max(o.created_at) from messages o where o.conversation_id = cv.id and o.direction = 'outbound'), '-infinity'::timestamptz))) end
           where cv.id = $1`, [convId, last.toISOString(), lastBody, newInbound]);
      } else if (last) await db.exec(`update conversations set last_message_at = greatest(coalesce(last_message_at, $2), $2),
                                 last_message_preview = coalesce(last_message_preview, left($3, 160)) where id = $1`, [convId, last.toISOString(), lastBody]);
      if (opts.distributeUnanswered) await distributeIfUnanswered(db, conn.company_id, convId, contact.id, conn.id);
    }
    if (h.metadata?.progress != null)
      await db.exec(`update whatsapp_connections set onboarding = onboarding || jsonb_build_object('history_shared', true, 'history_progress', $2::int) where id = $1`, [conn.id, h.metadata.progress]);
  }
  return imported;
}

/**
 * Conversa importada cuja ÚLTIMA mensagem é do cliente (ninguém respondeu): vai para um vendedor
 * (rodízio) com as mensagens pendentes como "não lidas". Conversas já respondidas ficam como estão.
 */
export async function distributeIfUnanswered(db: Db, companyId: string, convId: string, contactId: string, connectionId: string) {
  const c = await db.maybeOne<{ assigned_user_id: string | null; status: string; origin_campaign_id: string | null; last_dir: string | null; last_at: string | null; last_body: string | null; pending: number }>(
    `select cv.assigned_user_id, cv.status, cv.origin_campaign_id,
            (select m.direction from messages m where m.conversation_id = cv.id order by m.created_at desc limit 1) as last_dir,
            (select m.created_at from messages m where m.conversation_id = cv.id and m.direction = 'inbound' order by m.created_at desc limit 1) as last_at,
            (select coalesce(m.body, '[mídia]') from messages m where m.conversation_id = cv.id and m.direction = 'inbound' order by m.created_at desc limit 1) as last_body,
            (select count(*)::int from messages m where m.conversation_id = cv.id and m.direction = 'inbound'
                and m.created_at > coalesce((select max(o.created_at) from messages o where o.conversation_id = cv.id and o.direction = 'outbound'), '-infinity'::timestamptz)) as pending
       from conversations cv where cv.id = $1`, [convId]);
  if (!c || c.last_dir !== "inbound" || c.assigned_user_id || c.status === "closed") return;
  if (c.origin_campaign_id) return; // resposta de disparo: o administrador direciona pela aba "Disparos"
  const userId = await resolveAssignee(db, companyId, contactId, connectionId, true);
  if (!userId) return;
  await db.exec(`update conversations set assigned_user_id = $2, unread_count = greatest(unread_count, $3), last_inbound_at = coalesce(last_inbound_at, $4) where id = $1`,
    [convId, userId, c.pending, c.last_at]);
  await recordAssignment(db, { companyId, conversationId: convId, contactId, userId, reason: "history", preview: c.last_body });
}

/** Contatos do app WhatsApp Business (coexistência). */
async function handleStateSync(db: Db, conn: Conn, value: Record<string, unknown>) {
  for (const s of (value.state_sync ?? []) as { type: string; action?: string; contact?: { full_name?: string; first_name?: string; phone_number?: string; user_id?: string } }[]) {
    if (s.type !== "contact" || !s.contact || s.action === "remove") continue;
    await resolveContact(db, conn.company_id, { phone: s.contact.phone_number, userId: s.contact.user_id, name: s.contact.full_name || s.contact.first_name });
  }
}

/** Desconexão/reconexão feita pelo cliente no próprio app ou pela Meta. */
async function handleAccountUpdate(db: Db, wabaId: string, value: { event?: string }) {
  const conns = await db.query<{ id: string }>(`select id from whatsapp_connections where business_account_id = $1`, [wabaId]);
  for (const c of conns) {
    if (value.event === "PARTNER_REMOVED" || value.event === "ACCOUNT_OFFBOARDED")
      await db.exec(`update whatsapp_connections set status = 'disconnected', last_error = $2 where id = $1`, [c.id, "O número foi desconectado pelo próprio WhatsApp Business. Clique em Reconectar."]);
    if (value.event === "ACCOUNT_RECONNECTED")
      await db.exec(`update whatsapp_connections set status = 'connected', last_error = null where id = $1`, [c.id]);
  }
}

export async function processWhatsAppWebhook(payload: { object?: string; entry?: { id: string; changes?: { field: string; value: Record<string, unknown> }[] }[] }) {
  if (payload?.object !== "whatsapp_business_account") return { handled: 0 };
  let handled = 0;
  for (const entry of payload.entry ?? []) {
    for (const ch of entry.changes ?? []) {
      await withScope(SYSTEM, async (db) => {
        if (ch.field === "account_update") { await handleAccountUpdate(db, entry.id, ch.value as { event?: string }); handled++; return; }
        const pid = (ch.value?.metadata as { phone_number_id?: string } | undefined)?.phone_number_id;
        if (!pid) return;
        const conn = await db.maybeOne<Conn>(`select id, company_id, phone_number, connection_mode from whatsapp_connections where phone_number_id = $1`, [pid]);
        if (!conn) return; // número não conectado na plataforma: ignorado
        if (ch.field === "messages") await handleMessages(db, conn, ch.value);
        else if (ch.field === "smb_message_echoes") await handleEchoes(db, conn, ch.value);
        else if (ch.field === "history") await handleHistory(db, conn, ch.value);
        else if (ch.field === "smb_app_state_sync") await handleStateSync(db, conn, ch.value);
        else return;
        await db.exec(`update whatsapp_connections set last_sync_at = now() where id = $1`, [conn.id]);
        handled++;
      });
    }
  }
  return { handled };
}

/**
 * Conversas abertas SEM RESPONSÁVEL cuja última mensagem é do cliente (não respondidas):
 * distribuídas entre os vendedores ativos. Usado ao conectar o número, a cada 5 minutos e pelo botão do administrador.
 */
export async function distributePending(db: Db, companyId: string, connectionId?: string | null) {
  const rows = await db.query<{ id: string; contact_id: string; whatsapp_connection_id: string }>(
    `select cv.id, cv.contact_id, cv.whatsapp_connection_id from conversations cv
      where cv.company_id = $1 and cv.assigned_user_id is null and cv.status <> 'closed' and cv.whatsapp_connection_id is not null
        and cv.origin_campaign_id is null -- respostas de disparo: o administrador direciona
        and ($2::uuid is null or cv.whatsapp_connection_id = $2)
        and (select m.direction from messages m where m.conversation_id = cv.id order by m.created_at desc limit 1) = 'inbound'
      order by cv.last_message_at asc nulls last limit 500`, [companyId, connectionId ?? null]);
  let n = 0;
  for (const r of rows) {
    await distributeIfUnanswered(db, companyId, r.id, r.contact_id, r.whatsapp_connection_id);
    if (await db.maybeOne(`select 1 from conversations where id = $1 and assigned_user_id is not null`, [r.id])) n++;
  }
  return n;
}
