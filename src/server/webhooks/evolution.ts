/**
 * Webhooks da Evolution API (conexão por QR Code). Cada sessão tem segredo próprio
 * (cabeçalho x-mv-webhook-secret, guardado só como hash). Os eventos são convertidos
 * para o mesmo formato tratado pela integração oficial — mesma lógica de negócio.
 */
import { timingSafeEqual } from "node:crypto";
import { withScope, SYSTEM, type Db } from "../db";
import { hashSecret } from "../services/whatsapp";
import { archiveConnectionConversations, restoreDisconnectedConversations } from "../messaging";
import { enrichPeer } from "../integrations/whatsapp/lid";
import { distributePending, handleEchoes, handleHistory, handleMessages, type Conn } from "./whatsapp";

type EvoKey = { remoteJid?: string; remoteJidAlt?: string; fromMe?: boolean; id?: string; participant?: string };
type EvoMessage = { key?: EvoKey; pushName?: string; message?: Record<string, unknown>; messageType?: string; messageTimestamp?: number; contextInfo?: Record<string, unknown> | null };
export type EvoPayload = { event?: string; instance?: string; data?: unknown };

const STATUS: Record<string, string> = { SERVER_ACK: "sent", DELIVERY_ACK: "delivered", READ: "read", PLAYED: "read", ERROR: "failed" };

/**
 * Mensagem que veio de um anúncio do Facebook/Instagram (clique para o WhatsApp): o WhatsApp anexa os dados do
 * anúncio (externalAdReply / conversionSource). Devolve no formato `referral` da API oficial.
 */
export function adReferral(m: EvoMessage): { source_type: string; headline?: string; source_url?: string; source_id?: string } | null {
  const msg = (m.message ?? {}) as Record<string, { contextInfo?: Record<string, unknown> } | unknown>;
  const ctxs = [m.contextInfo, ...Object.values(msg).map((v) => (v && typeof v === "object" ? (v as { contextInfo?: Record<string, unknown> }).contextInfo : null))]
    .filter((c): c is Record<string, unknown> => !!c && typeof c === "object");
  for (const c of ctxs) {
    const ad = c.externalAdReply as { title?: string; sourceUrl?: string; sourceId?: string; sourceType?: string } | undefined;
    const conv = `${c.conversionSource ?? ""} ${c.entryPointConversionSource ?? ""} ${c.entryPointConversionApp ?? ""}`.toLowerCase();
    if ((ad && (ad.sourceType === "ad" || ad.sourceId || /fb\.me|facebook|instagram/i.test(ad.sourceUrl ?? ""))) || /(^|[^a-z])(fb_ads|ctwa_ad|ads?)([^a-z]|$)/.test(conv))
      return { source_type: "ad", headline: ad?.title, source_url: ad?.sourceUrl, source_id: ad?.sourceId };
  }
  return null;
}

/** Envelopes do WhatsApp que só embrulham a mensagem de verdade (temporária, visualização única, álbum, documento com legenda…). */
const WRAPPERS = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2", "viewOnceMessageV2Extension", "documentWithCaptionMessage",
  "deviceSentMessage", "associatedChildMessage", "groupMentionedMessage", "botInvokeMessage", "futureProofMessage", "lottieStickerMessage"];
/** Partes técnicas que acompanham as mensagens e não têm nada para mostrar. */
const META_KEYS = new Set(["messageContextInfo", "senderKeyDistributionMessage"]);
/**
 * Avisos internos do WhatsApp que NÃO são mensagens do cliente: edição/agendamento criptografados (secretEncryptedMessage),
 * voto em enquete, reação criptografada, resposta a evento, fixar/manter mensagem, cabeçalho de álbum (as fotos chegam separadas).
 */
const SILENT_KEYS = new Set(["secretEncryptedMessage", "encReactionMessage", "pollUpdateMessage", "encEventResponseMessage", "encCommentMessage",
  "keepInChatMessage", "pinInChatMessage", "albumMessage", "messageHistoryBundle", "placeholderMessage"]);

/** Tira os envelopes e devolve o conteúdo da mensagem (até 5 níveis: ex.: temporária → visualização única → imagem). */
export function unwrapMessage(message: Record<string, unknown> | undefined | null): Record<string, unknown> {
  let msg = (message ?? {}) as Record<string, unknown>;
  for (let i = 0; i < 5; i++) {
    const w = WRAPPERS.find((k) => (msg[k] as { message?: unknown } | undefined)?.message);
    if (!w) break;
    msg = (msg[w] as { message: Record<string, unknown> }).message;
  }
  return msg;
}

/** Aviso interno sem conteúdo para o atendimento (não vira mensagem na conversa). */
export function isSilentMessage(m: EvoMessage): boolean {
  const keys = Object.keys(unwrapMessage(m.message)).filter((k) => !META_KEYS.has(k));
  if (keys.length) return keys.every((k) => SILENT_KEYS.has(k));
  return SILENT_KEYS.has(m.messageType ?? "") || META_KEYS.has(m.messageType ?? "");
}

/** Converte a mensagem do WhatsApp (Baileys) para o formato comum (tipo + conteúdo). */
export function toCommon(m: EvoMessage): { type: string; [k: string]: unknown } {
  const msg = unwrapMessage(m.message) as Record<string, Record<string, unknown> | string | undefined>;
  if (typeof msg.conversation === "string") return { type: "text", text: { body: msg.conversation } };
  const ext = msg.extendedTextMessage as { text?: string } | undefined;
  if (ext?.text) return { type: "text", text: { body: ext.text } };
  const media: [string, string][] = [["imageMessage", "image"], ["videoMessage", "video"], ["documentMessage", "document"], ["audioMessage", "audio"], ["stickerMessage", "sticker"]];
  for (const [k, t] of media) if (msg[k]) {
    const v = msg[k] as { caption?: string; fileName?: string; mimetype?: string; jpegThumbnail?: unknown; contextInfo?: unknown };
    // guarda só o necessário para baixar o arquivo depois (chave da mídia, endereço, tipo) — sem miniatura nem contexto
    const { jpegThumbnail: _t, contextInfo: _c, ...part } = v; void _t; void _c;
    return { type: t, [t]: { caption: v.caption, filename: v.fileName, mime_type: v.mimetype }, media_ref: { raw: { key: m.key, message: { [k]: part } } } };
  }
  // mensagens com botões/listas enviadas por empresas e anúncios: mostra o texto
  const inter = msg.interactiveMessage as { header?: { title?: string }; body?: { text?: string }; footer?: { text?: string } } | undefined;
  const interText = [inter?.header?.title, inter?.body?.text, inter?.footer?.text].filter((x) => typeof x === "string" && x.trim()).join("\n");
  if (interText) return { type: "text", text: { body: interText } };
  const tpl = msg.templateMessage as { hydratedTemplate?: { hydratedContentText?: string }; hydratedFourRowTemplate?: { hydratedContentText?: string } } | undefined;
  const tplText = tpl?.hydratedTemplate?.hydratedContentText ?? tpl?.hydratedFourRowTemplate?.hydratedContentText;
  if (tplText) return { type: "text", text: { body: tplText } };
  const btn = (msg.buttonsResponseMessage as { selectedDisplayText?: string } | undefined) ?? (msg.templateButtonReplyMessage as { selectedDisplayText?: string } | undefined);
  if (btn?.selectedDisplayText) return { type: "button", button: { text: btn.selectedDisplayText } };
  const list = msg.listResponseMessage as { title?: string } | undefined;
  if (list?.title) return { type: "interactive", interactive: { list_reply: { title: list.title } } };
  if (msg.locationMessage) { const l = msg.locationMessage as { name?: string; address?: string }; return { type: "location", location: { name: l.name, address: l.address } }; }
  if (msg.contactMessage || msg.contactsArrayMessage) return { type: "contacts", contacts: {} };
  if (msg.reactionMessage) return { type: "reaction", reaction: { emoji: (msg.reactionMessage as { text?: string }).text } };
  // tipo que o sistema ainda não mostra: guarda o nome técnico (diagnóstico) e mostra um aviso legível
  const raw = Object.keys(msg).find((k) => !META_KEYS.has(k)) ?? m.messageType ?? "desconhecido";
  return { type: "unsupported", unsupported: { kind: raw } };
}

/** Telefone (dígitos) e identificador alternativo do contato. Ignora grupos, status e canais. */
export function peerOf(key: EvoKey): { phone: string | null; userId: string | null } | null {
  const jid = key.remoteJid ?? "";
  if (/@g\.us$|@broadcast$|@newsletter$/.test(jid)) return null;
  const alt = key.remoteJidAlt ?? "";
  const pick = (j: string) => (j.endsWith("@s.whatsapp.net") ? j.split("@")[0].split(":")[0] : null);
  const phone = pick(jid) ?? pick(alt);
  const userId = jid.endsWith("@lid") ? jid : alt.endsWith("@lid") ? alt : null;
  if (!phone && !userId) return null;
  return { phone, userId };
}

async function connByInstance(db: Db, instance: string) {
  return db.maybeOne<Conn & { webhook_secret_hash: string | null; status: string; last_sync_at: string | null }>(
    `select id, company_id, phone_number, connection_mode, webhook_secret_hash, status, last_sync_at from whatsapp_connections where provider = 'evolution' and instance_name = $1`, [instance]);
}

/** "unknown" = sessão que não existe mais no sistema (antiga/excluída): o aviso é descartado sem erro. */
export async function authenticateEvolution(instance: string | undefined, secret: string | null): Promise<boolean | "unknown"> {
  if (!instance || !secret) return false;
  const c = await withScope(SYSTEM, (db) => connByInstance(db, instance));
  if (!c) return "unknown";
  if (!c.webhook_secret_hash) return false;
  const a = Buffer.from(hashSecret(secret), "hex"), b = Buffer.from(c.webhook_secret_hash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Motivos (código do WhatsApp) que impedem conectar um número; `null` = fechamento normal (ex.: 515 reinício após a leitura). */
export function pairingFailure(code?: number): string | null {
  switch (code) {
    case 401: return "O WhatsApp recusou a conexão deste aparelho (código 401). No celular, abra Aparelhos conectados, remova aparelhos antigos e tente de novo.";
    case 403: return "O WhatsApp bloqueou este número (código 403). Abra o WhatsApp no celular: se aparecer aviso de conta banida ou restrita, é preciso resolver lá antes de conectar.";
    case 405: case 406: return "O WhatsApp recusou a conexão vinda do servidor (código " + code + "). Isso costuma ser bloqueio temporário de número novo ou de muitas tentativas: aguarde algumas horas e tente de novo.";
    case 411: return "Este celular não está com o WhatsApp atualizado para Aparelhos conectados (código 411). Atualize o WhatsApp pela loja de aplicativos e tente de novo.";
    case 440: return "Este número foi conectado em outro lugar ao mesmo tempo (código 440). Desconecte os outros aparelhos e gere um novo QR Code.";
    case 500: return "A sessão ficou corrompida (código 500). Feche esta janela e gere um novo QR Code.";
    default: return null;
  }
}

/**
 * Mensagem editada ou apagada (pelo cliente ou pelo celular da empresa): o WhatsApp manda um aviso
 * que aponta para a mensagem original. Atualiza a original em vez de criar uma mensagem nova.
 */
export async function applyEditOrRevoke(db: Db, companyId: string, m: EvoMessage): Promise<boolean> {
  const msg = (m.message ?? {}) as Record<string, unknown>;
  const edited = msg.editedMessage as { message?: { protocolMessage?: unknown } } | undefined;
  const proto = (msg.protocolMessage ?? edited?.message?.protocolMessage) as
    { type?: number | string; key?: { id?: string }; editedMessage?: { conversation?: string; extendedTextMessage?: { text?: string }; imageMessage?: { caption?: string }; videoMessage?: { caption?: string } } } | undefined;
  if (!proto) return false;
  const target = proto.key?.id;
  const type = String(proto.type ?? "");
  if (!target) return true; // outros avisos internos do WhatsApp: nada a mostrar
  if (type === "0" || type === "REVOKE") {
    await db.exec(`update messages set deleted_at = coalesce(deleted_at, now()) where company_id = $1 and provider_message_id = $2`, [companyId, target]);
    return true;
  }
  if (type === "14" || type === "MESSAGE_EDIT") {
    const e = proto.editedMessage ?? {};
    const text = e.conversation ?? e.extendedTextMessage?.text ?? e.imageMessage?.caption ?? e.videoMessage?.caption;
    if (typeof text === "string" && text.trim())
      await db.exec(`update messages set original_body = coalesce(original_body, body), body = $3, edited_at = now()
                      where company_id = $1 and provider_message_id = $2 and deleted_at is null and body is distinct from $3`, [companyId, target, text]);
    return true;
  }
  return true;
}

/**
 * Importa mensagens como histórico (horário original, sem IA nem avisos), agrupadas por cliente.
 * Usado pelas conversas recentes que o WhatsApp manda ao conectar e pela recuperação do período fora do ar.
 * Mensagens já gravadas são ignoradas (id do WhatsApp). Devolve quantas mensagens novas entraram.
 */
async function importAsHistory(db: Db, conn: Conn, list: EvoMessage[], opts: { recovery?: boolean } = {}) {
  // um aviso por vez por empresa: duas mensagens do mesmo cliente chegando juntas não criam dois cadastros
  await db.exec(`select pg_advisory_xact_lock(hashtext($1))`, [`contatos:${conn.company_id}`]);
  const biz = (conn.phone_number ?? "").replace(/\D/g, "");
  const threads = new Map<string, { context: { wa_id?: string; user_id?: string; username?: string }; messages: Record<string, unknown>[] }>();
  for (const m of [...list].sort((a, b) => Number(a.messageTimestamp ?? 0) - Number(b.messageTimestamp ?? 0))) {
    if (!m?.key?.id || !m.messageTimestamp) continue;
    if (opts.recovery && await applyEditOrRevoke(db, conn.company_id, m)) continue; // edição/apagada: aplica na mensagem original
    if (isSilentMessage(m)) continue; // aviso interno do WhatsApp (edição criptografada, enquete, álbum…)
    const p0 = peerOf(m.key); if (!p0) continue;
    const peer = await enrichPeer(p0);
    const k = peer.phone ?? peer.userId!;
    const t = threads.get(k) ?? { context: { wa_id: peer.phone ?? undefined, user_id: peer.userId ?? undefined }, messages: [] };
    if (!m.key.fromMe && m.pushName && !t.context.username) t.context.username = m.pushName;
    const common = { ...toCommon(m), id: m.key.id, timestamp: String(m.messageTimestamp) };
    t.messages.push(m.key.fromMe ? { ...common, outbound: true, from: biz, to: peer.phone ?? undefined }
                                 : { ...common, outbound: false, from: peer.phone ?? undefined, from_user_id: peer.userId ?? undefined });
    threads.set(k, t);
  }
  if (!threads.size) return 0;
  return handleHistory(db, conn, { history: [{ threads: [...threads.values()].map((t) => ({ id: t.context.wa_id, ...t })) }] },
    { distributeUnanswered: true, recovery: opts.recovery });
}

/**
 * Histórico enviado pelo WhatsApp ao conectar (messages.set): pode ter milhares de mensagens. A rota responde na hora
 * e a fila importa em partes (um cliente por vez, cada um na sua transação) — sem estourar o tempo de espera do
 * servidor Evolution (30 s), que reenviaria o mesmo lote várias vezes, nem segurar as mensagens novas que chegam.
 */
export async function processHistoryEvent(eventId: number) {
  const ev = await withScope(SYSTEM, (db) => db.maybeOne<{ payload: EvoPayload }>(`select payload from webhook_events where id = $1`, [eventId]));
  if (!ev?.payload.instance) return { imported: 0 };
  const p = ev.payload;
  const conn = await withScope(SYSTEM, (db) => connByInstance(db, p.instance!));
  if (!conn) return { imported: 0 };
  const list = (Array.isArray(p.data) ? p.data : ((p.data as { messages?: unknown[] })?.messages ?? [])) as EvoMessage[];
  const byPeer = new Map<string, EvoMessage[]>();
  for (const m of list) { const k = m?.key?.remoteJid; if (!k) continue; byPeer.set(k, [...(byPeer.get(k) ?? []), m]); }
  let imported = 0;
  const groups = [...byPeer.values()];
  for (let i = 0; i < groups.length; i += 10) {
    const part = groups.slice(i, i + 10).flat();
    // telefone do número pode ter chegado depois do histórico (conexão nova): lê de novo a cada parte
    imported += await withScope(SYSTEM, async (db) => importAsHistory(db, (await connByInstance(db, p.instance!)) ?? conn, part));
  }
  await withScope(SYSTEM, (db) => db.exec(`update whatsapp_connections set onboarding = onboarding || jsonb_build_object('history_imported_at', now()::text, 'history_messages', $2::int) where id = $1`, [conn.id, imported]));
  return { imported };
}

/** Agenda a busca das mensagens do período em que o número ficou sem comunicação com a plataforma. */
async function enqueueRecovery(db: Db, conn: Conn, since: Date) {
  const from = new Date(Math.max(since.getTime() - 10 * 60_000, Date.now() - RECOVERY_MAX_DAYS * 86_400_000));
  await db.exec(`insert into jobs (company_id, type, payload, dedupe_key, run_at) values ($1, 'whatsapp.recover', $2, $3, now() + interval '20 seconds') on conflict do nothing`,
    [conn.company_id, { connectionId: conn.id, from: from.toISOString() }, `whatsapp.recover:${conn.id}`]);
}

export const RECOVERY_MAX_DAYS = 14;
const RECOVERY_PAGE = 100;
const RECOVERY_MAX_PAGES = 60; // até 6.000 mensagens por recuperação

/**
 * Recupera as mensagens que o servidor do WhatsApp (Evolution) recebeu/guardou num período e que não chegaram
 * à plataforma (ex.: plataforma fora do ar). Entram como histórico — sem resposta automática da IA — e conversas
 * sem resposta vão para os vendedores. Idempotente: pode rodar várias vezes.
 */
export async function recoverEvolutionMessages(connectionId: string, from: Date, to: Date = new Date()) {
  const conn = await withScope(SYSTEM, (db) => db.maybeOne<Conn & { instance_name: string | null; provider: string }>(
    `select id, company_id, phone_number, connection_mode, instance_name, provider from whatsapp_connections where id = $1`, [connectionId]));
  if (!conn || conn.provider !== "evolution" || !conn.instance_name) return { found: 0, imported: 0 };
  const { evolutionApi } = await import("../integrations/whatsapp/evolution");
  const list: EvoMessage[] = [];
  for (let page = 1; page <= RECOVERY_MAX_PAGES; page++) {
    const r = await evolutionApi.messagesBetween(conn.instance_name, from, to, page, RECOVERY_PAGE);
    list.push(...(r.records as EvoMessage[]));
    if (page >= r.pages || r.records.length < RECOVERY_PAGE) break;
  }
  const imported = await withScope(SYSTEM, async (db) => {
    const n = await importAsHistory(db, conn, list, { recovery: true });
    await db.exec(`update whatsapp_connections set last_sync_at = greatest(coalesce(last_sync_at, $2), $2) where id = $1`, [conn.id, to.toISOString()]);
    return n;
  });
  return { found: list.length, imported };
}

export async function processEvolutionWebhook(p: EvoPayload) {
  if (!p.instance) return { handled: 0 };
  return withScope(SYSTEM, async (db) => {
    const conn = await connByInstance(db, p.instance!);
    if (!conn) return { handled: 0 };
    const ev = (p.event ?? "").toLowerCase().replace(/_/g, ".");
    if (ev === "connection.update") {
      const d = (p.data ?? {}) as { state?: string; statusReason?: number; wuid?: string; profileName?: string };
      if (d.state === "open") {
        const phone = d.wuid ? "+" + d.wuid.split("@")[0].split(":")[0] : null;
        // outro número conectado no lugar: as conversas do número antigo saem da Central (ficam no histórico)
        if (phone && conn.phone_number && conn.phone_number.replace(/\D/g, "") !== phone.replace(/\D/g, "")) {
          await archiveConnectionConversations(db, conn.id, "replaced");
          await db.exec(`update whatsapp_connections set connected_at = now() where id = $1`, [conn.id]);
        } else {
          // o MESMO número voltou: conversas que saíram da Central pela queda voltam como estavam
          await restoreDisconnectedConversations(db, conn.id);
          // e as mensagens do período em que ficou fora (guardadas pelo servidor do WhatsApp) são buscadas pela fila
          if (conn.last_sync_at && Date.now() - new Date(conn.last_sync_at).getTime() > 5 * 60_000) await enqueueRecovery(db, conn, new Date(conn.last_sync_at));
        }
        await db.exec(`update whatsapp_connections set status = 'connected', connected_at = coalesce(connected_at, now()), last_sync_at = now(), last_error = null,
                          phone_number = coalesce($2, phone_number) where id = $1`, [conn.id, phone]);
        await distributePending(db, conn.company_id, conn.id); // conversas não respondidas que já estavam no sistema
      } else if (d.state === "close" && conn.status === "pending") {
        // conectando pelo QR: registra o motivo da recusa para mostrar na tela (a sessão continua aguardando)
        const why = pairingFailure(d.statusReason);
        if (why) await db.exec(`update whatsapp_connections set last_error = $2 where id = $1 and status = 'pending'`, [conn.id, why]);
      } else if (d.state === "close") {
        const loggedOut = d.statusReason === 401;
        if (loggedOut) await archiveConnectionConversations(db, conn.id, "disconnect"); // desconectado no celular: conversas saem da Central
        await db.exec(`update whatsapp_connections set status = $2, last_error = $3 where id = $1 and status <> 'pending'`,
          [conn.id, loggedOut ? "disconnected" : "error", loggedOut ? "O WhatsApp foi desconectado no celular (Aparelhos conectados). Gere um novo QR Code para reconectar." : "Conexão com o WhatsApp interrompida. O servidor tenta reconectar automaticamente."]);
      }
      return { handled: 1 };
    }
    if (ev === "messages.upsert") {
      // um aviso por vez por empresa: duas mensagens do mesmo cliente chegando juntas não criam dois cadastros
      await db.exec(`select pg_advisory_xact_lock(hashtext($1))`, [`contatos:${conn.company_id}`]);
      const list = (Array.isArray(p.data) ? p.data : [p.data]) as EvoMessage[];
      let n = 0;
      for (const m of list) {
        if (!m?.key?.id) continue;
        if (await applyEditOrRevoke(db, conn.company_id, m)) { n++; continue; }
        if (isSilentMessage(m)) { n++; continue; } // aviso interno do WhatsApp: não vira mensagem na conversa
        const p0 = peerOf(m.key); if (!p0) continue;
        const peer = await enrichPeer(p0); // código @lid → telefone real (quando o WhatsApp informou à sessão)
        const ref = m.key.fromMe ? null : adReferral(m);
        const common = { ...toCommon(m), id: m.key.id, timestamp: m.messageTimestamp ? String(m.messageTimestamp) : undefined, ...(ref ? { referral: ref } : {}) };
        if (m.key.fromMe) {
          // enviada pelo próprio celular (ou eco do envio da plataforma — ignorado pelo id repetido)
          await handleEchoes(db, conn, { message_echoes: [{ ...common, from: (conn.phone_number ?? "").replace(/\D/g, ""), to: peer.phone ?? undefined, to_user_id: peer.userId ?? undefined }] });
        } else {
          await handleMessages(db, conn, {
            contacts: [{ wa_id: peer.phone ?? undefined, user_id: peer.userId ?? undefined, profile: { name: m.pushName } }],
            messages: [{ ...common, from: peer.phone ?? undefined, from_user_id: peer.userId ?? undefined }],
          });
        }
        n++;
      }
      await db.exec(`update whatsapp_connections set last_sync_at = now() where id = $1`, [conn.id]);
      return { handled: n };
    }
    if (ev === "messages.set") {
      // Conversas recentes enviadas pelo WhatsApp ao conectar o número: importadas como histórico
      // (horário original, sem IA). Conversas SEM RESPOSTA (última mensagem do cliente) já vão para os vendedores, em rodízio.
      const list = (Array.isArray(p.data) ? p.data : ((p.data as { messages?: unknown[] })?.messages ?? [])) as EvoMessage[];
      await importAsHistory(db, conn, list);
      return { handled: list.length };
    }
    if (ev === "messages.update") {
      const list = (Array.isArray(p.data) ? p.data : [p.data]) as { keyId?: string; status?: string; fromMe?: boolean }[];
      const statuses = list.filter((u) => u?.keyId && u.fromMe !== false && STATUS[u.status ?? ""]).map((u) => ({ id: u.keyId!, status: STATUS[u.status!] }));
      if (statuses.length) await handleMessages(db, conn, { statuses });
      return { handled: statuses.length };
    }
    return { handled: 0 }; // qrcode.updated: o QR é obtido pela tela de conexão
  });
}
