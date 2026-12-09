/**
 * Contrato dos provedores de WhatsApp. A plataforma usa somente esta interface;
 * novos provedores autorizados são adicionados implementando-a (ver INTEGRATIONS.md).
 */
export type ProviderCredentials = { phoneNumberId: string; businessAccountId: string | null; accessToken: string };
export type SendResult = { providerMessageId: string };
export type TemplateInfo = { name: string; language: string; category: string | null; status: string; components: unknown[] };

export class ProviderError extends Error {
  constructor(message: string, public retryable: boolean, public code?: string | number) { super(message); }
}

/** Recursos de onboarding pelo próprio cliente (Embedded Signup / Coexistência). */
export interface OnboardingCapable {
  exchangeCode(code: string): Promise<string>;
  listPhoneNumbers(token: string, wabaId: string): Promise<{ id: string; displayPhone: string; verifiedName: string | null; isOnBizApp: boolean }[]>;
  registerNumber(c: ProviderCredentials, pin: string): Promise<void>;
  requestSync(c: ProviderCredentials, type: "smb_app_state_sync" | "history"): Promise<string | null>;
}

export interface WhatsAppProvider {
  verify(c: ProviderCredentials): Promise<{ displayPhone: string; verifiedName: string | null; qualityRating: string | null }>;
  subscribeApp(c: ProviderCredentials): Promise<void>;
  listTemplates(c: ProviderCredentials): Promise<TemplateInfo[]>;
  sendText(c: ProviderCredentials, toE164: string, body: string): Promise<SendResult>;
  sendTemplate(c: ProviderCredentials, toE164: string, name: string, language: string, params: string[]): Promise<SendResult>;
  /** Arquivos/imagens (opcional por provedor). */
  sendMedia?(c: ProviderCredentials, toE164: string, m: { type: "image" | "document" | "video" | "audio"; mimetype: string; base64: string; fileName: string; caption?: string }): Promise<SendResult>;
  /** Baixa o arquivo de uma mídia recebida/enviada (imagem, áudio, vídeo, documento, figurinha). */
  /** Áudio gravado na plataforma, enviado como mensagem de voz (o servidor converte para o formato do WhatsApp). */
  sendAudio?(c: ProviderCredentials, toE164: string, a: { mimetype: string; base64: string }): Promise<SendResult>;
  downloadMedia?(c: ProviderCredentials, ref: MediaRef): Promise<DownloadedMedia>;
  /** Edita o texto de uma mensagem já enviada (o WhatsApp aceita até 15 minutos após o envio). */
  editText?(c: ProviderCredentials, toE164: string, providerMessageId: string, body: string): Promise<void>;
  /** Apaga para todos uma mensagem já enviada. */
  deleteMessage?(c: ProviderCredentials, toE164: string, providerMessageId: string): Promise<void>;
}

/** Referência para baixar a mídia: id da mídia (Meta) ou a mensagem original (Evolution/Baileys). */
export type MediaRef = { id?: string; providerMessageId?: string; raw?: unknown };
export type DownloadedMedia = { data: Buffer; mimetype: string; fileName?: string | null };
export const MAX_MEDIA_BYTES = 32 * 1024 * 1024;
