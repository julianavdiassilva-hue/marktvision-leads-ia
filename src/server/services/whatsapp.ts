import { createHash, randomBytes, randomUUID } from "node:crypto";
import { evolutionConfig } from "../integrations/whatsapp/evolution";
import { z } from "zod";
import type { AuthContext } from "../auth/core";
import { withScope, SYSTEM, type Db } from "../db";
import { AppError, invalid, notFound } from "../errors";
import { assertCompany, assertCompanyAdmin, assertFeature, scopeOf } from "../guards";
import { audit } from "../audit";
import { companyLimits } from "../permissions";
import { decrypt, encrypt } from "../crypto";
import { PROVIDERS } from "../integrations/whatsapp/meta";
import { ProviderError, type ProviderCredentials } from "../integrations/whatsapp/provider";
import { parse, requiredText, uuid } from "../validation";
import { archiveConnectionConversations } from "../messaging";

const connectSchema = z.object({
  displayName: requiredText("o nome da conexão", 80),
  phoneNumberId: z.string().trim().regex(/^\d{6,30}$/, "ID do número inválido (somente dígitos, copiado do painel da Meta)."),
  businessAccountId: z.preprocess((v) => (v === "" ? undefined : v), z.string().trim().regex(/^\d{6,30}$/, "ID da conta (WABA) inválido.").optional()),
  accessToken: z.string().trim().min(20, "Cole o token de acesso permanente gerado na Meta."),
  perMinute: z.coerce.number().int().min(1).max(200).default(20),
});
export type ConnectInput = z.input<typeof connectSchema>;

export type ConnectionRow = {
  id: string; display_name: string; phone_number: string | null; phone_number_id: string | null; business_account_id: string | null;
  status: string; connected_at: string | null; last_sync_at: string | null; last_error: string | null; quality_rating: string | null;
  settings: { per_minute?: number; campaigns?: boolean }; templates: number; messages_month: number; provider: string;
  connection_mode: string; onboarding: Record<string, unknown>;
  /** WhatsApp de um vendedor (ligado ao perfil dele). */
  owner_user_id: string | null; owner_name: string | null;
};

const providerError = (e: unknown) => (e instanceof ProviderError ? new AppError("INTEGRATION", e.message) : e);

export async function listConnections(ctx: AuthContext) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "whatsapp");
  return withScope(scopeOf(ctx), (db) => db.query<ConnectionRow>(
    `select w.id, w.display_name, w.phone_number, w.phone_number_id, w.business_account_id, w.status, w.connected_at, w.last_sync_at,
            w.last_error, w.quality_rating, w.settings, w.provider, w.connection_mode, w.onboarding,
            w.owner_user_id, (select u.name from users u where u.id = w.owner_user_id) as owner_name,
            (select count(*)::int from whatsapp_templates t where t.connection_id = w.id) as templates,
            (select count(*)::int from messages m join conversations cv on cv.id = m.conversation_id
              where cv.whatsapp_connection_id = w.id and m.direction = 'outbound' and m.created_at >= date_trunc('month', now())) as messages_month
       from whatsapp_connections w where w.company_id = $1 order by (w.owner_user_id is not null), w.created_at`, [companyId]));
}

/** Credenciais descriptografadas — uso exclusivo do servidor (envio e webhooks). */
export async function credentialsOf(db: Db, connectionId: string): Promise<ProviderCredentials & { provider: string }> {
  const w = await db.one<{ provider: string; phone_number_id: string; business_account_id: string | null; credentials_encrypted: string | null; instance_name: string | null }>(
    `select provider, phone_number_id, business_account_id, credentials_encrypted, instance_name from whatsapp_connections where id = $1`, [connectionId]);
  // Evolution: a sessão é identificada pela instância; a chave é única da plataforma (servidor)
  if (w.provider === "evolution") return { provider: "evolution", phoneNumberId: w.instance_name!, businessAccountId: null, accessToken: "" };
  if (!w.credentials_encrypted) throw new ProviderError("Conexão sem token de acesso. Reconecte o número.", false);
  return { provider: w.provider, phoneNumberId: w.phone_number_id, businessAccountId: w.business_account_id, accessToken: decrypt(w.credentials_encrypted) };
}

/** Conecta um número: valida as credenciais NA META antes de salvar como conectado. */
export async function connectNumber(ctx: AuthContext, raw: ConnectInput, existingId?: string) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "whatsapp");
  assertCompanyAdmin(ctx);
  const i = parse(connectSchema, raw);
  const creds = { phoneNumberId: i.phoneNumberId, businessAccountId: i.businessAccountId ?? null, accessToken: i.accessToken };
  const provider = PROVIDERS.meta_cloud;
  let info;
  try { info = await provider.verify(creds); } catch (e) { throw providerError(e); }
  let subscribeWarning: string | null = null;
  try { await provider.subscribeApp(creds); } catch (e) { subscribeWarning = e instanceof Error ? e.message : "falha ao inscrever o app"; }
  return withScope(scopeOf(ctx), async (db) => {
    if (!existingId) {
      const limits = await companyLimits(db, companyId);
      const { n } = await db.one<{ n: number }>(`select count(*)::int as n from whatsapp_connections where company_id = $1`, [companyId]);
      if (limits.max_whatsapp_connections != null && n >= limits.max_whatsapp_connections)
        throw new AppError("LIMIT", `Limite de ${limits.max_whatsapp_connections} número(s) de WhatsApp do plano atingido.`);
    }
    // o mesmo número não pode estar ligado a duas empresas
    const other = await withScope({ system: true }, (sys) => sys.maybeOne<{ id: string }>(
      `select id from whatsapp_connections where phone_number_id = $1 and id is distinct from $2`, [i.phoneNumberId, existingId ?? null]));
    if (other) throw new AppError("CONFLICT", "Este número já está conectado na plataforma (nesta ou em outra empresa).");
    const id = existingId ?? randomUUID();
    const values = [id, companyId, i.displayName, info.displayPhone || null, i.phoneNumberId, i.businessAccountId ?? null, encrypt(i.accessToken),
      info.qualityRating, { per_minute: i.perMinute }, ctx.user.id];
    if (existingId) {
      const n = await db.exec(`update whatsapp_connections set display_name=$3, phone_number=$4, phone_number_id=$5, business_account_id=$6,
          credentials_encrypted=$7, quality_rating=$8, settings=$9, status='connected', connected_at=now(), last_sync_at=now(), last_error=null
         where id=$1 and company_id=$2 and $10::uuid is not null`, values);
      if (!n) throw notFound("Conexão não encontrada.");
    } else {
      await db.exec(`insert into whatsapp_connections (id, company_id, display_name, phone_number, phone_number_id, business_account_id,
          credentials_encrypted, quality_rating, settings, created_by, provider, status, connected_at, last_sync_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'meta_cloud','connected',now(),now())`, values);
    }
    await audit(db, ctx, "whatsapp.connect", { type: "whatsapp_connection", id }, { phone: info.displayPhone });
    return { id, displayPhone: info.displayPhone, verifiedName: info.verifiedName, subscribeWarning };
  });
}

/** Pode mexer no número: administrador (WhatsApp Comercial) ou o próprio vendedor dono do número. */
async function loadManageable(db: Db, ctx: AuthContext, companyId: string, id: string) {
  parse(uuid, id);
  const w = await db.maybeOne<{ id: string; status: string; owner_user_id: string | null }>(
    `select id, status, owner_user_id from whatsapp_connections where id = $1 and company_id = $2`, [id, companyId]);
  if (!w) throw notFound("Conexão não encontrada.");
  if (w.owner_user_id && w.owner_user_id === ctx.user.id) return w;
  assertFeature(ctx, "whatsapp");
  assertCompanyAdmin(ctx);
  return w;
}

async function loadOwn(db: Db, companyId: string, id: string) {
  parse(uuid, id);
  const w = await db.maybeOne<{ id: string; status: string }>(`select id, status from whatsapp_connections where id=$1 and company_id=$2`, [id, companyId]);
  if (!w) throw notFound("Conexão não encontrada.");
  return w;
}

/** Testa a conexão na Meta e atualiza status/última sincronização. */
export async function testConnection(ctx: AuthContext, id: string) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "whatsapp");
  return withScope(scopeOf(ctx), async (db) => {
    await loadOwn(db, companyId, id);
    try {
      const creds = await credentialsOf(db, id);
      const info = await PROVIDERS[creds.provider].verify(creds);
      await db.exec(`update whatsapp_connections set status='connected', last_sync_at=now(), last_error=null, quality_rating=$2, phone_number=coalesce($3, phone_number) where id=$1`,
        [id, info.qualityRating, info.displayPhone || null]);
      return { ok: true, message: `Conexão ativa: ${info.displayPhone}${info.verifiedName ? ` (${info.verifiedName})` : ""}.` };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Falha ao testar.";
      await db.exec(`update whatsapp_connections set status='error', last_sync_at=now(), last_error=$2 where id=$1`, [id, msg]);
      return { ok: false, message: msg };
    }
  });
}

export async function syncTemplates(ctx: AuthContext, id: string) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "whatsapp");
  return withScope(scopeOf(ctx), async (db) => {
    await loadOwn(db, companyId, id);
    let list;
    try { const creds = await credentialsOf(db, id); list = await PROVIDERS[creds.provider].listTemplates(creds); } catch (e) { throw providerError(e); }
    await db.exec(`delete from whatsapp_templates where connection_id = $1 and not (name || '|' || language = any($2::text[]))`, [id, list.map((t) => `${t.name}|${t.language}`)]);
    for (const t of list) {
      await db.exec(`insert into whatsapp_templates (company_id, connection_id, name, language, category, status, components, synced_at)
                     values ($1,$2,$3,$4,$5,$6,$7,now())
                     on conflict (connection_id, name, language) do update set category=excluded.category, status=excluded.status, components=excluded.components, synced_at=now()`,
        [companyId, id, t.name, t.language, t.category, t.status, JSON.stringify(t.components)]);
    }
    await db.exec(`update whatsapp_connections set last_sync_at = now() where id = $1`, [id]);
    return { total: list.length, approved: list.filter((t) => t.status === "APPROVED").length };
  });
}

export async function disconnectNumber(ctx: AuthContext, id: string, remove = false) {
  const companyId = assertCompany(ctx);
  return withScope(scopeOf(ctx), async (db) => {
    await loadManageable(db, ctx, companyId, id);
    const running = await db.maybeOne<{ n: number }>(`select count(*)::int as n from campaigns where whatsapp_connection_id = $1 and status in ('running','scheduled')`, [id]);
    if (running && running.n > 0) throw new AppError("CONFLICT", "Há campanhas em andamento ou programadas com este número. Pause-as antes de desconectar.");
    const ev = await db.maybeOne<{ provider: string; instance_name: string | null }>(`select provider, instance_name from whatsapp_connections where id = $1`, [id]);
    if (ev?.provider === "evolution" && ev.instance_name) {
      const { evolutionApi } = await import("../integrations/whatsapp/evolution");
      try { if (remove) await evolutionApi.remove(ev.instance_name); else await evolutionApi.logout(ev.instance_name); }
      catch (e) { if (!(e instanceof ProviderError && e.code === 404)) throw providerError(e); }
    }
    if (remove) {
      await archiveConnectionConversations(db, id, "removed"); // conversas do número excluído saem da Central
      await db.exec(`delete from whatsapp_connections where id = $1`, [id]);
    }
    else {
      await db.exec(`update whatsapp_connections set status='disconnected', credentials_encrypted=null, last_error=null where id = $1`, [id]);
      await archiveConnectionConversations(db, id, "disconnect"); // número desconectado: conversas saem da Central (histórico mantido)
    }
    await audit(db, ctx, remove ? "whatsapp.delete" : "whatsapp.disconnect", { type: "whatsapp_connection", id });
  });
}

export async function updateConnectionSettings(ctx: AuthContext, id: string, perMinute: number) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "whatsapp");
  assertCompanyAdmin(ctx);
  const pm = parse(z.coerce.number().int().min(1, "Mínimo 1 por minuto.").max(200, "Máximo 200 por minuto."), perMinute);
  return withScope(scopeOf(ctx), async (db) => {
    await loadOwn(db, companyId, id);
    await db.exec(`update whatsapp_connections set settings = settings || $2 where id = $1`, [id, { per_minute: pm }]);
  });
}

/** Define se o número faz disparos de campanhas ou fica reservado só para atendimento (evita bloqueio do número principal). */
export async function setConnectionCampaignUse(ctx: AuthContext, id: string, enabled: boolean) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "whatsapp");
  assertCompanyAdmin(ctx);
  return withScope(scopeOf(ctx), async (db) => {
    await loadOwn(db, companyId, id);
    if (enabled && await db.maybeOne(`select 1 from whatsapp_connections where id = $1 and owner_user_id is not null`, [id]))
      throw invalid("Este é o WhatsApp de um vendedor: ele não faz disparos de campanhas.");
    await db.exec(`update whatsapp_connections set settings = settings || $2 where id = $1`, [id, { campaigns: !!enabled }]);
  });
}

/**
 * Botão "Recuperar conversas": busca no servidor do WhatsApp (Evolution) as mensagens dos últimos dias que não
 * chegaram à plataforma (ex.: sistema fora do ar) e traz de volta à Central as conversas deste número que tiveram
 * mensagens no período e saíram dela por queda/desconexão. Administrador ou o vendedor dono do número.
 */
export async function recoverConversations(ctx: AuthContext, id: string, days: number) {
  const companyId = assertCompany(ctx);
  const { RECOVERY_MAX_DAYS, recoverEvolutionMessages } = await import("../webhooks/evolution");
  const d = parse(z.coerce.number().int().min(1, "Escolha de 1 a 14 dias.").max(RECOVERY_MAX_DAYS, "Escolha de 1 a 14 dias."), days);
  const w = await withScope(scopeOf(ctx), async (db) => {
    await loadManageable(db, ctx, companyId, id);
    return db.one<{ provider: string; status: string }>(`select provider, status from whatsapp_connections where id = $1`, [id]);
  });
  if (w.provider !== "evolution") throw invalid("A recuperação está disponível para números conectados por QR Code.");
  if (w.status !== "connected") throw invalid("Conecte o número (QR Code) antes de recuperar as conversas.");
  const from = new Date(Date.now() - d * 86_400_000);
  let r: { found: number; imported: number };
  try { r = await recoverEvolutionMessages(id, from); } catch (e) { throw providerError(e); }
  return withScope(scopeOf(ctx), async (db) => {
    // conversas do período que saíram da Central por queda/desconexão (ou antes de existir o motivo) voltam como estavam
    const restored = await db.exec(`update conversations cv set archived_at = null, archive_reason = null,
                                       status = coalesce(cv.pre_archive_status, cv.status), pre_archive_status = null
                                     where cv.company_id = $1 and cv.whatsapp_connection_id = $2 and cv.archived_at is not null
                                       and (cv.archive_reason is null or cv.archive_reason = 'disconnect')
                                       and exists (select 1 from messages m where m.conversation_id = cv.id and m.created_at >= $3)`, [companyId, id, from.toISOString()]);
    await audit(db, ctx, "whatsapp.recover", { type: "whatsapp_connection", id }, { days: d, found: r.found, imported: r.imported, restored });
    return { found: r.found, imported: r.imported, restored };
  });
}

/** Botão do administrador: tira da Central as conversas atuais deste número (ex.: eram do número antigo). */
export async function archiveConversationsOf(ctx: AuthContext, id: string) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "whatsapp");
  assertCompanyAdmin(ctx);
  return withScope(scopeOf(ctx), async (db) => {
    await loadOwn(db, companyId, id);
    const n = await archiveConnectionConversations(db, id, "manual");
    await audit(db, ctx, "whatsapp.archive_conversations", { type: "whatsapp_connection", id }, { count: n });
    return n;
  });
}

export type TemplateRow = { id: string; connection_id: string; name: string; language: string; category: string | null; status: string; body: string; params: number };

/** Modelos aprovados com o texto do corpo e a quantidade de parâmetros {{n}}. */
export async function listTemplates(ctx: AuthContext, onlyApproved = true) {
  const companyId = assertCompany(ctx);
  return withScope(scopeOf(ctx), async (db) => (await db.query<{ id: string; connection_id: string; name: string; language: string; category: string | null; status: string; components: { type: string; text?: string }[] }>(
    `select id, connection_id, name, language, category, status, components from whatsapp_templates
      where company_id = $1 and ($2 = false or status = 'APPROVED') order by name`, [companyId, onlyApproved])).map((t) => {
    const body = t.components.find((c) => c.type === "BODY")?.text ?? "";
    const params = new Set([...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1])).size;
    return { id: t.id, connection_id: t.connection_id, name: t.name, language: t.language, category: t.category, status: t.status, body, params } satisfies TemplateRow;
  }));
}

export function webhookInfo() {
  const base = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || "").replace(/\/$/, "");
  return {
    url: base ? `${base}/api/webhooks/whatsapp` : null,
    verifyTokenConfigured: !!process.env.META_WEBHOOK_VERIFY_TOKEN,
    appSecretConfigured: !!process.env.META_APP_SECRET,
    encryptionConfigured: !!process.env.ENCRYPTION_KEY,
  };
}

// ---------------------------------------------------------------------
// Conexão pelo próprio cliente — Embedded Signup (oficial Meta)
// ---------------------------------------------------------------------
/** Dados públicos para abrir o fluxo no navegador (App ID e Config ID não são segredos). */
export function embeddedSignupConfig() {
  const appId = process.env.META_APP_ID || null;
  const configId = process.env.META_EMBEDDED_SIGNUP_CONFIG_ID || null;
  return {
    appId, configId, graphVersion: process.env.META_GRAPH_API_VERSION || "v27.0",
    ready: !!(appId && configId && process.env.META_APP_SECRET && process.env.ENCRYPTION_KEY),
    webhookReady: !!(process.env.META_APP_SECRET && process.env.META_WEBHOOK_VERIFY_TOKEN),
  };
}

const signupSchema = z.object({
  code: z.string().min(10, "Código de conexão ausente. Refaça a conexão."),
  event: z.enum(["FINISH", "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"]),
  wabaId: z.string().regex(/^\d{1,30}$/, "Conta do WhatsApp (WABA) não informada pela Meta."),
  phoneNumberId: z.string().regex(/^\d{1,30}$/).optional().nullable(),
  businessId: z.string().regex(/^\d{1,30}$/).optional().nullable(),
  displayName: z.string().trim().max(80).optional(),
});
export type SignupInput = z.input<typeof signupSchema>;

/** Conclui o onboarding com o token próprio da empresa cliente (nunca um token compartilhado). */
export async function completeEmbeddedSignup(ctx: AuthContext, raw: SignupInput) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "whatsapp");
  assertCompanyAdmin(ctx);
  const i = parse(signupSchema, raw);
  const { metaOnboarding } = await import("../integrations/whatsapp/meta");
  const coexistence = i.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING";
  try {
    const token = await metaOnboarding.exchangeCode(i.code);
    let phoneNumberId = i.phoneNumberId ?? null;
    let displayPhone = "";
    let verifiedName: string | null = null;
    if (!phoneNumberId) {
      const nums = await metaOnboarding.listPhoneNumbers(token, i.wabaId);
      const pick = nums.find((n) => n.isOnBizApp) ?? nums[0];
      if (!pick) throw new ProviderError("Nenhum número foi encontrado na conta conectada.", false);
      phoneNumberId = pick.id; displayPhone = pick.displayPhone; verifiedName = pick.verifiedName;
    }
    const creds = { phoneNumberId, businessAccountId: i.wabaId, accessToken: token };
    await PROVIDERS.meta_cloud.subscribeApp(creds);
    let pinEnc: string | null = null;
    if (!coexistence) {
      const pin = String(Math.floor(100000 + Math.random() * 900000));
      await metaOnboarding.registerNumber(creds, pin);
      pinEnc = encrypt(pin);
    }
    const info = await PROVIDERS.meta_cloud.verify(creds);
    displayPhone = info.displayPhone || displayPhone; verifiedName = info.verifiedName ?? verifiedName;

    return await withScope(scopeOf(ctx), async (db) => {
      const existing = await withScope({ system: true }, (sys) => sys.maybeOne<{ id: string; company_id: string }>(
        `select id, company_id from whatsapp_connections where phone_number_id = $1`, [phoneNumberId]));
      if (existing && existing.company_id !== companyId) throw new AppError("CONFLICT", "Este número já está conectado a outra empresa na plataforma.");
      if (!existing) {
        const limits = await companyLimits(db, companyId);
        const { n } = await db.one<{ n: number }>(`select count(*)::int as n from whatsapp_connections where company_id = $1`, [companyId]);
        if (limits.max_whatsapp_connections != null && n >= limits.max_whatsapp_connections)
          throw new AppError("LIMIT", `Limite de ${limits.max_whatsapp_connections} número(s) de WhatsApp do plano atingido.`);
      }
      const id = existing?.id ?? randomUUID();
      const mode = coexistence ? "coexistence" : "cloud_api";
      const name = i.displayName || verifiedName || displayPhone || "WhatsApp";
      const onboarding = coexistence ? { coexistence: true, onboarded_at: new Date().toISOString(), sync_deadline: new Date(Date.now() + 24 * 3600_000).toISOString() } : {};
      await db.exec(
        `insert into whatsapp_connections (id, company_id, provider, connection_mode, display_name, phone_number, phone_number_id, business_account_id, business_id,
            credentials_encrypted, register_pin_encrypted, quality_rating, settings, onboarding, status, connected_at, last_sync_at, created_by)
         values ($1,$2,'meta_cloud',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'connected',now(),now(),$14)
         on conflict (id) do update set connection_mode=excluded.connection_mode, phone_number=excluded.phone_number, business_account_id=excluded.business_account_id,
            business_id=excluded.business_id, credentials_encrypted=excluded.credentials_encrypted, register_pin_encrypted=coalesce(excluded.register_pin_encrypted, whatsapp_connections.register_pin_encrypted),
            quality_rating=excluded.quality_rating, onboarding=whatsapp_connections.onboarding || excluded.onboarding, status='connected', connected_at=now(), last_error=null`,
        [id, companyId, mode, name, displayPhone || null, phoneNumberId, i.wabaId, i.businessId ?? null, encrypt(token), pinEnc, info.qualityRating,
         { per_minute: coexistence ? 60 : 20 }, onboarding, ctx.user.id]);
      if (coexistence) {
        // a Meta exige sincronizar contatos e histórico em até 24h após o onboarding
        await db.exec(`insert into jobs (company_id, type, payload, dedupe_key) values ($1,'whatsapp.coexistence_sync',$2,$3) on conflict do nothing`,
          [companyId, { connectionId: id }, `coexistence_sync:${id}`]);
      }
      await audit(db, ctx, existing ? "whatsapp.reconnect" : "whatsapp.connect", { type: "whatsapp_connection", id }, { mode, phone: displayPhone });
      return { id, mode, displayPhone, verifiedName, reconnected: !!existing };
    });
  } catch (e) { throw providerError(e); }
}

// ---------------------------------------------------------------------
// Vendedores responsáveis por número
// ---------------------------------------------------------------------
export async function connectionMembers(ctx: AuthContext) {
  const companyId = assertCompany(ctx);
  return withScope(scopeOf(ctx), (db) => db.query<{ connection_id: string; user_id: string; name: string }>(
    `select m.connection_id, m.user_id, u.name from whatsapp_connection_members m join users u on u.id = m.user_id where m.company_id = $1 order by u.name`, [companyId]));
}

export async function setConnectionMembers(ctx: AuthContext, connectionId: string, userIds: string[]) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "whatsapp");
  assertCompanyAdmin(ctx);
  const ids = parse(z.array(uuid).max(500), userIds);
  return withScope(scopeOf(ctx), async (db) => {
    await loadOwn(db, companyId, connectionId);
    if (await db.maybeOne(`select 1 from whatsapp_connections where id = $1 and owner_user_id is not null`, [connectionId]))
      throw invalid("Este é o WhatsApp de um vendedor: tudo que chega nele vai sempre para o dono do número.");
    const valid = (await db.query<{ user_id: string }>(`select user_id from company_memberships where company_id = $1 and is_active and user_id = any($2::uuid[])`, [companyId, ids])).map((r) => r.user_id);
    await db.exec(`delete from whatsapp_connection_members where connection_id = $1 and not (user_id = any($2::uuid[]))`, [connectionId, valid]);
    await db.exec(`insert into whatsapp_connection_members (company_id, connection_id, user_id) select $1, $2, unnest($3::uuid[]) on conflict do nothing`, [companyId, connectionId, valid]);
    await audit(db, ctx, "whatsapp.members", { type: "whatsapp_connection", id: connectionId }, { users: valid.length });
    return { count: valid.length };
  });
}

// ---------------------------------------------------------------------
// Conexão por QR Code — Evolution API (não oficial; um servidor para todas as empresas)
// ---------------------------------------------------------------------

export function qrConfig() {
  return { ready: evolutionConfig().ready && !!(process.env.EVOLUTION_WEBHOOK_BASE || appBaseUrl()) };
}
const appBaseUrl = () => (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || "").replace(/\/$/, "");
export const hashSecret = (s: string) => createHash("sha256").update(s).digest("hex");

export type DiagnosticItem = { label: string; ok: boolean | null; detail: string };

/**
 * Diagnóstico da conexão por QR Code (mostrado ao administrador): servidor de conexão, endereço de retorno,
 * limite do plano e situação real de cada número no servidor. Não altera nada.
 */
export async function connectionDiagnostics(ctx: AuthContext): Promise<DiagnosticItem[]> {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "whatsapp");
  assertCompanyAdmin(ctx);
  const { evolutionApi, evolutionConfig } = await import("../integrations/whatsapp/evolution");
  const out: DiagnosticItem[] = [];
  const cfg = evolutionConfig();
  const base = (process.env.EVOLUTION_WEBHOOK_BASE || appBaseUrl()).replace(/\/$/, "");
  out.push({ label: "Configuração do servidor de conexão", ok: cfg.ready && !!base,
    detail: cfg.ready ? (base ? `Configurado. Retorno das mensagens em ${base}/api/webhooks/evolution` : "APP_URL não definida: o WhatsApp não saberia para onde enviar as mensagens.") : "EVOLUTION_API_URL / EVOLUTION_API_KEY não definidas." });
  let serverOk = false;
  if (cfg.ready) {
    try { const i = await evolutionApi.info(); serverOk = true; out.push({ label: "Servidor de conexão (Evolution) respondendo", ok: true, detail: `Versão ${i.version ?? "desconhecida"}.` }); }
    catch (e) { out.push({ label: "Servidor de conexão (Evolution) respondendo", ok: false, detail: `${e instanceof Error ? e.message : String(e)} No servidor, rode: ./servidor.sh status` }); }
  }
  const { rows, limit } = await withScope(scopeOf(ctx), async (db) => ({
    rows: await db.query<{ id: string; display_name: string; instance_name: string | null; status: string; last_error: string | null; last_sync_at: string | null; provider: string }>(
      `select id, display_name, instance_name, status, last_error, last_sync_at, provider from whatsapp_connections where company_id = $1 order by created_at`, [companyId]),
    limit: (await companyLimits(db, companyId)).max_whatsapp_connections,
  }));
  out.push({ label: "Limite de números do plano", ok: limit == null || rows.length < limit,
    detail: limit == null ? `Sem limite (${rows.length} em uso).` : `${rows.length} de ${limit} em uso.${rows.length >= limit ? " Limite atingido: novos números não podem ser conectados — aumente em Empresas → limites." : ""}` });
  const STATE: Record<string, string> = { open: "conectado no servidor", close: "desconectado no servidor (precisa ler o QR de novo)", connecting: "aguardando leitura do QR Code" };
  for (const r of rows.filter((x) => x.provider === "evolution")) {
    let detail = `No sistema: ${r.status === "connected" ? "conectado" : r.status === "pending" ? "aguardando QR" : "desconectado"}`;
    let ok: boolean | null = r.status === "connected";
    if (serverOk && r.instance_name) {
      try { const st = await evolutionApi.state(r.instance_name); detail += ` · ${STATE[st] ?? `servidor: ${st}`}`; ok = st === "open"; }
      catch (e) { detail += ` · ${e instanceof Error ? e.message : "sem resposta do servidor"}`; ok = false; }
    }
    if (r.last_sync_at) detail += ` · última atividade ${new Date(r.last_sync_at).toLocaleString("pt-BR", { timeZone: process.env.APP_TIMEZONE || "America/Belem" })}`;
    if (r.last_error) detail += ` · último erro: ${r.last_error}`;
    out.push({ label: `Número "${r.display_name}"`, ok, detail });
  }
  return out;
}

/** Passo 1: cria a sessão da empresa e devolve o QR Code. */
/**
 * Passo 1 (QR Code). `purpose`: "attendance" = número principal, só atende (nunca dispara);
 * "dispatch" = chip de disparo (usado no rodízio das campanhas). Sem indicação: atende e dispara.
 */
export async function startQrConnection(ctx: AuthContext, displayName: string, reuseId?: string, purpose?: "attendance" | "dispatch" | "personal") {
  const companyId = assertCompany(ctx);
  // "personal" = WhatsApp do vendedor: o próprio usuário conecta o número dele (ligado ao seu perfil)
  const personal = purpose === "personal";
  if (personal) {
    assertFeature(ctx, "conversations");
    if (ctx.user.isPlatformAdmin && !ctx.memberships.some((m) => m.companyId === companyId))
      throw invalid("O administrador geral não tem WhatsApp próprio na empresa. Entre com o login do vendedor.");
    const mine = await withScope(scopeOf(ctx), (db) => db.maybeOne<{ id: string }>(
      `select id from whatsapp_connections where company_id = $1 and owner_user_id = $2`, [companyId, ctx.user.id]));
    reuseId = mine?.id; // cada pessoa tem um único WhatsApp próprio: reconectar reaproveita
  } else {
    assertFeature(ctx, "whatsapp");
    assertCompanyAdmin(ctx);
  }
  const name = personal ? `WhatsApp de ${ctx.user.name}`.slice(0, 80) : parse(requiredText("o nome da conexão", 80), displayName || "WhatsApp");
  const { evolutionApi } = await import("../integrations/whatsapp/evolution");
  // na instalação local os webhooks usam a rede interna do Docker (EVOLUTION_WEBHOOK_BASE)
  const base = (process.env.EVOLUTION_WEBHOOK_BASE || appBaseUrl()).replace(/\/$/, "");
  if (!base) throw new AppError("INTEGRATION", "APP_URL não configurada: o servidor do WhatsApp não saberia para onde enviar as mensagens.");
  const secret = randomBytes(24).toString("hex");
  // 1) grava a conexão e CONFIRMA antes de criar a sessão: os primeiros avisos do servidor de conexão chegam
  //    em milissegundos e precisam encontrar a sessão e o segredo já salvos (senão são recusados com 401)
  const { id, instance, oldInstance } = await withScope(scopeOf(ctx), async (db) => {
    let id = reuseId;
    let oldInstance: string | null = null;
    if (id) {
      if (personal) await loadManageable(db, ctx, companyId, id); else await loadOwn(db, companyId, id);
      oldInstance = (await db.one<{ instance_name: string | null }>(`select instance_name from whatsapp_connections where id = $1`, [id])).instance_name;
    } else {
      const limits = await companyLimits(db, companyId);
      const { n } = await db.one<{ n: number }>(`select count(*)::int as n from whatsapp_connections where company_id = $1`, [companyId]);
      if (limits.max_whatsapp_connections != null && n >= limits.max_whatsapp_connections)
        throw new AppError("LIMIT", `Limite de ${limits.max_whatsapp_connections} número(s) de WhatsApp do plano atingido.${personal ? " Fale com o administrador da empresa." : ""}`);
      id = randomUUID();
    }
    const instance = `mv-${id.slice(0, 8)}-${randomBytes(3).toString("hex")}`;
    await db.exec(
      `insert into whatsapp_connections (id, company_id, provider, connection_mode, display_name, instance_name, webhook_secret_hash, status, settings, created_by, owner_user_id)
       values ($1,$2,'evolution','qr',$3,$4,$5,'pending',$6,$7,$8)
       on conflict (id) do update set display_name = excluded.display_name, instance_name = excluded.instance_name,
         webhook_secret_hash = excluded.webhook_secret_hash, status = 'pending', last_error = null`,
      [id, companyId, name, instance, hashSecret(secret), { per_minute: 10, campaigns: purpose !== "attendance" && !personal }, ctx.user.id, personal ? ctx.user.id : null]);
    await audit(db, ctx, "whatsapp.qr_start", { type: "whatsapp_connection", id }, { instance });
    return { id: id!, instance, oldInstance };
  });
  // 2) cria a sessão no servidor de conexão
  let qr;
  try { qr = await evolutionApi.createInstance(instance, `${base}/api/webhooks/evolution`, secret); }
  catch (e) {
    const err = providerError(e);
    await withScope(scopeOf(ctx), (db) => reuseId
      ? db.exec(`update whatsapp_connections set status = 'error', last_error = $2 where id = $1`, [id, err instanceof Error ? err.message : "Falha ao criar a sessão."])
      : db.exec(`delete from whatsapp_connections where id = $1 and status = 'pending'`, [id])); // tentativa nova que falhou não ocupa o limite
    throw err;
  }
  // 3) reconexão: apaga a sessão antiga no servidor (senão ela continua ativa e enviando avisos recusados)
  if (oldInstance && oldInstance !== instance) void evolutionApi.remove(oldInstance).catch(() => {}); // sem esperar: a tela já segue para o QR
  return { id, qr };
}

/** Encerra uma sessão de QR Code que não foi lida (janela fechada): apaga a sessão no servidor de conexão. */
export async function cancelQrConnection(ctx: AuthContext, id: string) {
  const companyId = assertCompany(ctx);
  const w = await withScope(scopeOf(ctx), async (db) => {
    await loadManageable(db, ctx, companyId, id);
    return db.one<{ status: string; instance_name: string | null; connected_at: string | null }>(`select status, instance_name, connected_at from whatsapp_connections where id = $1`, [id]);
  });
  if (w.status !== "pending") return; // já conectou: nada a cancelar
  await dropPendingSession(id, w.instance_name, !!w.connected_at);
}

/** Sessão pendente abandonada: apaga no servidor; conexão nova é removida, reconexão volta a "desconectado". */
async function dropPendingSession(id: string, instance: string | null, wasConnectedBefore: boolean) {
  const { evolutionApi } = await import("../integrations/whatsapp/evolution");
  if (instance) await evolutionApi.remove(instance).catch(() => {});
  await withScope(SYSTEM, (db) => wasConnectedBefore
    ? db.exec(`update whatsapp_connections set status = 'disconnected', instance_name = null where id = $1 and status = 'pending'`, [id])
    : db.exec(`delete from whatsapp_connections where id = $1 and status = 'pending'`, [id]));
}

/** Limpeza periódica: QR Codes gerados há mais de 15 minutos e nunca lidos. */
export async function cleanupAbandonedQr() {
  const rows = await withScope(SYSTEM, (db) => db.query<{ id: string; instance_name: string | null; connected_at: string | null }>(
    `select id, instance_name, connected_at from whatsapp_connections where provider = 'evolution' and status = 'pending' and updated_at < now() - interval '15 minutes'`));
  for (const r of rows) await dropPendingSession(r.id, r.instance_name, !!r.connected_at);
  return rows.length;
}

/** Passo 2 (repetido a cada ~15s): situação da conexão e QR atualizado; opcionalmente código de pareamento. */
export async function pollQrConnection(ctx: AuthContext, id: string, phoneForPairing?: string) {
  const companyId = assertCompany(ctx);
  const { evolutionApi } = await import("../integrations/whatsapp/evolution");
  return withScope(scopeOf(ctx), async (db) => {
    await loadManageable(db, ctx, companyId, id);
    const w = await db.one<{ instance_name: string; status: string; phone_number: string | null; last_error: string | null }>(`select instance_name, status, phone_number, last_error from whatsapp_connections where id = $1`, [id]);
    try {
      const st = await evolutionApi.state(w.instance_name);
      if (st === "open") {
        await db.exec(`update whatsapp_connections set status = 'connected', connected_at = coalesce(connected_at, now()), last_sync_at = now(), last_error = null where id = $1`, [id]);
        return { connected: true, phone: w.phone_number, qr: null };
      }
      const qr = await evolutionApi.connect(w.instance_name, phoneForPairing);
      return { connected: false, phone: null, qr, problem: w.status === "pending" ? w.last_error : null };
    } catch (e) { throw providerError(e); }
  });
}

// ---------------------------------------------------------------------
// WhatsApp do vendedor ("Meu WhatsApp")
// ---------------------------------------------------------------------
export type MyWhatsapp = {
  connection: { id: string; display_name: string; phone_number: string | null; status: string; connected_at: string | null; last_error: string | null } | null;
  ready: boolean; open: number; month: number;
};

/** O número próprio do usuário logado na empresa ativa (ou null) e números do atendimento dele por esse WhatsApp. */
export async function myWhatsapp(ctx: AuthContext): Promise<MyWhatsapp> {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "conversations");
  return withScope(scopeOf(ctx), async (db) => {
    const connection = await db.maybeOne<NonNullable<MyWhatsapp["connection"]>>(
      `select id, display_name, phone_number, status, connected_at, last_error from whatsapp_connections where company_id = $1 and owner_user_id = $2`, [companyId, ctx.user.id]);
    const stats = connection ? await db.one<{ open: number; month: number }>(
      `select (select count(*)::int from conversations where whatsapp_connection_id = $1 and status <> 'closed' and archived_at is null) as open,
              (select count(*)::int from conversations where whatsapp_connection_id = $1 and created_at >= date_trunc('month', now())) as month`, [connection.id])
      : { open: 0, month: 0 };
    return { connection, ready: qrConfig().ready, ...stats };
  });
}
