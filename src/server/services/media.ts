/**
 * Mídias das conversas (imagem, áudio, vídeo, documento, figurinha).
 * O arquivo é baixado do WhatsApp (Evolution ou Meta) logo que a mensagem chega — pela fila — e guardado
 * em `company_files` (chave media/<id da mensagem>), protegido pelo RLS da empresa e incluído nos backups.
 * `messages.media_url` guarda a chave do arquivo, ou "indisponivel" quando o WhatsApp não entrega mais a mídia.
 */
import { withScope, SYSTEM, type Db } from "../db";
import { putFile } from "../storage";
import { credentialsOf } from "./whatsapp";
import { PROVIDERS } from "../integrations/whatsapp/meta";
import { ProviderError, type MediaRef } from "../integrations/whatsapp/provider";

export const MEDIA_TYPES = ["image", "video", "audio", "document", "sticker"];
export const MEDIA_UNAVAILABLE = "indisponivel";
export const mediaKey = (messageId: string) => `media/${messageId}`;

/** Agenda o download da mídia de uma mensagem recém-registrada. */
export async function enqueueMediaDownload(db: Db, companyId: string, messageId: string, ref: MediaRef) {
  await db.exec(`insert into jobs (company_id, type, payload, dedupe_key, max_attempts) values ($1,'whatsapp.media',$2,$3,4) on conflict do nothing`,
    [companyId, { messageId, ref }, `media:${messageId}`]);
}

/** Guarda o arquivo da mensagem (envio pela plataforma ou download do WhatsApp). */
export async function storeMessageMedia(db: Db, companyId: string, messageId: string, data: Buffer, mime: string, userId?: string | null) {
  const key = mediaKey(messageId);
  await putFile(db, companyId, key, data, mime || "application/octet-stream", userId);
  await db.exec(`update messages set media_url = $2 where id = $1`, [messageId, key]);
}

type MediaMsg = { id: string; company_id: string; provider_message_id: string | null; media_url: string | null; connection_id: string | null };

const loadMsg = (db: Db, messageId: string) => db.maybeOne<MediaMsg>(
  `select m.id, m.company_id, m.provider_message_id, m.media_url, cv.whatsapp_connection_id as connection_id
     from messages m join conversations cv on cv.id = m.conversation_id where m.id = $1`, [messageId]);

/**
 * Baixa do WhatsApp e guarda. `db` pode ser do escopo do usuário (RLS) ou do sistema.
 * Erro definitivo (mídia expirada/apagada) marca a mensagem como indisponível; erro temporário é relançado.
 */
export async function downloadMessageMedia(db: Db, msg: MediaMsg, ref?: MediaRef | null) {
  if (!msg.connection_id) { await db.exec(`update messages set media_url = $2 where id = $1`, [msg.id, MEDIA_UNAVAILABLE]); return false; }
  const creds = await credentialsOf(db, msg.connection_id);
  const provider = PROVIDERS[creds.provider];
  try {
    if (!provider?.downloadMedia) throw new ProviderError("Este tipo de conexão não permite baixar mídias.", false);
    if (!ref?.id && !ref?.raw && !msg.provider_message_id) throw new ProviderError("Mensagem sem identificação no WhatsApp.", false);
    const f = await provider.downloadMedia(creds, ref?.id || ref?.raw ? ref : { providerMessageId: msg.provider_message_id! });
    await storeMessageMedia(db, msg.company_id, msg.id, f.data, f.mimetype);
    return true;
  } catch (e) {
    if (e instanceof ProviderError && !e.retryable) { await db.exec(`update messages set media_url = $2 where id = $1`, [msg.id, MEDIA_UNAVAILABLE]); return false; }
    throw e;
  }
}

/** Tarefa da fila: baixa a mídia logo após a chegada (antes que o link do WhatsApp expire). */
export async function mediaJob(payload: { messageId?: string; ref?: MediaRef }, lastAttempt: boolean) {
  if (!payload.messageId) return;
  await withScope(SYSTEM, async (db) => {
    const msg = await loadMsg(db, payload.messageId!);
    if (!msg || msg.media_url) return; // já guardada (ou indisponível)
    try { await downloadMessageMedia(db, msg, payload.ref); }
    catch (e) {
      if (lastAttempt) { await db.exec(`update messages set media_url = $2 where id = $1 and media_url is null`, [msg.id, MEDIA_UNAVAILABLE]); return; }
      throw e;
    }
  });
}

export { loadMsg as loadMediaMessage };
