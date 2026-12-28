import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { closePool, withScope, SYSTEM } from "@/server/db";
import { createCompany } from "@/server/services/companies";
import { archiveConversationsOf, disconnectNumber, recoverConversations } from "@/server/services/whatsapp";
import { processEvolutionWebhook, recoverEvolutionMessages } from "@/server/webhooks/evolution";
import { POST as evolutionRoute } from "@/app/api/webhooks/evolution/route";
import { runWorkerOnce } from "@/server/jobs/worker";
import { createHash } from "node:crypto";
import { AppError } from "@/server/errors";
import type { AuthContext } from "@/server/auth/core";
import { ADMIN, loginAs } from "./helpers";

// Simulador local do servidor Evolution (somente teste): guarda mensagens e responde /chat/findMessages com o filtro de data.
const owner = async <T>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };
type Stored = { key: { remoteJid: string; fromMe: boolean; id: string }; pushName?: string; message: Record<string, unknown>; messageType: string; messageTimestamp: number };
const store: Stored[] = [];
const finds: Record<string, unknown>[] = [];
function evo() {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(url); const body = init?.body ? JSON.parse(String(init.body)) : null;
    const ok = (j: unknown) => new Response(JSON.stringify(j), { status: 200 });
    if (u.pathname.startsWith("/chat/findMessages/")) {
      finds.push(body);
      const ts = body?.where?.messageTimestamp;
      const gte = ts ? Math.floor(new Date(ts.gte).getTime() / 1000) : -Infinity, lte = ts ? Math.floor(new Date(ts.lte).getTime() / 1000) : Infinity;
      const all = store.filter((m) => m.messageTimestamp >= gte && m.messageTimestamp <= lte).sort((a, b) => b.messageTimestamp - a.messageTimestamp);
      const size = body.offset ?? 50, page = body.page ?? 1;
      return ok({ messages: { total: all.length, pages: Math.ceil(all.length / size), currentPage: page, records: all.slice((page - 1) * size, page * size) } });
    }
    return ok({ status: "SUCCESS" });
  });
}
let seq = 0;
const at = (hoursAgo: number) => Math.floor(Date.now() / 1000 - hoursAgo * 3600);
const keep = (phone: string, text: string, hoursAgo: number, fromMe = false, name?: string) => {
  const m: Stored = { key: { remoteJid: `${phone}@s.whatsapp.net`, fromMe, id: `REC${++seq}` }, pushName: name, message: { conversation: text }, messageType: "conversation", messageTimestamp: at(hoursAgo) };
  store.push(m); return m;
};
const expectError = async (p: Promise<unknown>, code: AppError["code"], msg?: RegExp) => {
  const e = await p.then(() => null, (err) => err); expect(e, "deveria ter falhado").toBeInstanceOf(AppError);
  expect((e as AppError).code).toBe(code); if (msg) expect((e as AppError).message).toMatch(msg);
};

let admin: AuthContext, gestor: AuthContext, vend: AuthContext;
let companyId: string, connId: string;
const inst = "mv-recupera";
const conv = (phone: string) => withScope(SYSTEM, (db) => db.maybeOne<{ id: string; assigned_user_id: string | null; unread_count: number; archived_at: string | null; status: string; archive_reason: string | null; last_message_preview: string | null }>(
  `select cv.id, cv.assigned_user_id, cv.unread_count, cv.archived_at, cv.status, cv.archive_reason, cv.last_message_preview
     from conversations cv join contacts ct on ct.id = cv.contact_id where cv.company_id = $1 and ct.phone_e164 = $2 and cv.whatsapp_connection_id = $3`, [companyId, "+" + phone, connId]));

beforeAll(async () => {
  admin = await loginAs(ADMIN.username, ADMIN.password);
  companyId = (await createCompany(admin, { name: "Recupera Conversas", users: [
    { name: "Gestor RC", username: "gestor.rc", password: "gestorsenha", role: "company_admin" },
    { name: "Vend RC", username: "vend.rc", password: "vendsenha1", role: "seller" }] })).id;
  [gestor, vend] = await Promise.all([loginAs("gestor.rc", "gestorsenha"), loginAs("vend.rc", "vendsenha1")]);
  await owner(async (db) => {
    await db.query("begin"); await db.query("select set_config('app.system','on',true)");
    connId = (await db.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, status, phone_number, last_sync_at)
      values ($1,'evolution','qr','Central',$2,'connected','+559130005555', now() - interval '2 days') returning id`, [companyId, inst])).rows[0].id;
    // chatbot ligado: mensagens recuperadas (antigas) NÃO podem disparar resposta automática
    await db.query(`insert into ai_settings (company_id, enabled, auto_reply_new) values ($1, true, true)
      on conflict (company_id) do update set enabled = true, auto_reply_new = true`, [companyId]);
    await db.query("commit");
  });
  process.env.EVOLUTION_API_URL = "http://evolution.local"; process.env.EVOLUTION_API_KEY = "k"; process.env.APP_URL = "https://app.test";
});
beforeEach(() => { vi.stubGlobal("fetch", evo()); finds.length = 0; });
afterAll(async () => { vi.unstubAllGlobals(); await closePool(); });

describe("Recuperar conversas do período fora do ar", () => {
  it("busca no servidor do WhatsApp as mensagens do período e cria as conversas como histórico (sem IA), uma vez só", async () => {
    keep("5591988880001", "Bom dia, quero saber da matrícula", 30, false, "Maria Fora do Ar");
    keep("5591988880001", "Ainda tem vaga?", 29);
    keep("5591988880002", "Oi, tudo bem?", 26, false, "João Respondido");
    keep("5591988880002", "Tudo sim! Como posso ajudar?", 25, true);
    keep("5591988880003", "Mensagem muito antiga", 24 * 20); // fora do período
    const r = await recoverEvolutionMessages(connId, new Date(Date.now() - 3 * 86_400_000));
    expect(r).toEqual({ found: 4, imported: 4 });
    // filtro de data no formato do servidor Evolution v2.3.8 (gte E lte)
    expect(finds[0]).toMatchObject({ where: { messageTimestamp: { gte: expect.any(String), lte: expect.any(String) } }, page: 1, offset: 100 });

    const maria = (await conv("5591988880001"))!;
    expect(maria.assigned_user_id).toBe(vend.user.id); // sem resposta: vai para o vendedor
    expect(maria.unread_count).toBe(2);
    expect(maria.last_message_preview).toBe("Ainda tem vaga?");
    const joao = (await conv("5591988880002"))!;
    expect(joao.assigned_user_id).toBeNull(); // já respondida: fica como está
    expect(await conv("5591988880003")).toBeNull();
    const msgs = await withScope(SYSTEM, (db) => db.query<{ channel: string; created_at: string }>(`select channel, created_at from messages where conversation_id = $1 order by created_at`, [maria.id]));
    expect(msgs.map((m) => m.channel)).toEqual(["history", "history"]);
    expect(Math.abs(new Date(msgs[0].created_at).getTime() / 1000 - at(30))).toBeLessThan(5); // horário original
    const ai = await withScope(SYSTEM, (db) => db.query(`select 1 from jobs where company_id = $1 and type = 'ai.reply'`, [companyId]));
    expect(ai).toHaveLength(0);

    expect(await recoverEvolutionMessages(connId, new Date(Date.now() - 3 * 86_400_000))).toEqual({ found: 4, imported: 0 }); // idempotente
    expect((await conv("5591988880001"))!.unread_count).toBe(2);
  });

  it("número que caiu e volta (mesmo telefone): conversas voltam para a Central como estavam e a recuperação é agendada", async () => {
    await processEvolutionWebhook({ event: "connection.update", instance: inst, data: { state: "close", statusReason: 401 } });
    let maria = (await conv("5591988880001"))!;
    expect(maria.archived_at).not.toBeNull();
    expect(maria.archive_reason).toBe("disconnect");
    await owner((db) => db.query(`update whatsapp_connections set last_sync_at = now() - interval '1 day' where id = $1`, [connId]));
    await processEvolutionWebhook({ event: "connection.update", instance: inst, data: { state: "open", wuid: "559130005555@s.whatsapp.net" } });
    maria = (await conv("5591988880001"))!;
    expect(maria.archived_at).toBeNull();
    expect(maria.status).toBe("open");
    const job = await withScope(SYSTEM, (db) => db.maybeOne<{ payload: { connectionId: string; from: string } }>(`select payload from jobs where type = 'whatsapp.recover' and dedupe_key = $1`, [`whatsapp.recover:${connId}`]));
    expect(job?.payload.connectionId).toBe(connId);
    expect(Date.now() - new Date(job!.payload.from).getTime()).toBeGreaterThan(86_400_000); // desde a última sincronização
  });

  it("botão Recuperar conversas: só administrador (ou dono do número), só conectado, traz mensagens e conversas do período", async () => {
    await expectError(recoverConversations(vend, connId, 3), "FORBIDDEN");
    await expectError(recoverConversations(gestor, connId, 30), "VALIDATION", /1 a 14/);

    // conversa arquivada antes de existir o motivo (dados antigos) com mensagens no período: volta
    await owner((db) => db.query(`update conversations set archived_at = now(), archive_reason = null, status = 'closed' where whatsapp_connection_id = $1`, [connId]));
    // arquivada manualmente pelo administrador: não volta sozinha
    keep("5591988880004", "Cliente arquivado à mão", 10, false, "Pedro Manual");
    await recoverConversations(gestor, connId, 3);
    await archiveConversationsOf(gestor, connId);
    expect((await conv("5591988880004"))!.archive_reason).toBe("manual");
    await owner((db) => db.query(`update conversations cv set archive_reason = null from contacts ct where ct.id = cv.contact_id and cv.whatsapp_connection_id = $1 and ct.phone_e164 <> '+5591988880004'`, [connId]));

    keep("5591988880005", "Mensagem nova do dia 25", 5, false, "Ana Nova");
    const r = await recoverConversations(gestor, connId, 3);
    expect(r.imported).toBe(1);
    expect(r.restored).toBeGreaterThanOrEqual(2); // Maria e João voltam
    expect((await conv("5591988880001"))!.archived_at).toBeNull();
    expect((await conv("5591988880004"))!.archived_at).not.toBeNull(); // manual continua fora
    expect((await conv("5591988880005"))!.archived_at).toBeNull();

    await disconnectNumber(gestor, connId);
    await expectError(recoverConversations(gestor, connId, 3), "VALIDATION", /Conecte o número/);
  });

  it("histórico grande ao conectar: a rota responde na hora e a fila importa em partes (inclusive mensagens enviadas pelo celular a clientes @lid)", async () => {
    await owner((db) => db.query(`update whatsapp_connections set status = 'connected', webhook_secret_hash = $2 where id = $1`, [connId, createHash("sha256").update("segredo-rc").digest("hex")]));
    const data: Record<string, unknown>[] = [];
    for (let i = 0; i < 25; i++) {
      const jid = `55919777${String(i).padStart(5, "0")}@s.whatsapp.net`;
      data.push({ key: { remoteJid: jid, fromMe: false, id: `HIST-${i}-a` }, pushName: `Cliente Hist ${i}`, message: { conversation: "Quero informações" }, messageType: "conversation", messageTimestamp: at(40) });
      data.push({ key: { remoteJid: jid, fromMe: true, id: `HIST-${i}-b` }, message: { conversation: "Claro! Como posso ajudar?" }, messageType: "conversation", messageTimestamp: at(39) });
    }
    data.push({ key: { remoteJid: "123456789012345@lid", fromMe: true, id: "HIST-LID-out" }, message: { conversation: "Enviada do celular" }, messageType: "conversation", messageTimestamp: at(38) });
    const res = await evolutionRoute(new Request("http://app/api/webhooks/evolution", { method: "POST", headers: { "x-mv-webhook-secret": "segredo-rc", "content-type": "application/json" },
      body: JSON.stringify({ event: "messages.set", instance: inst, data }) }));
    expect(res.status).toBe(200);
    const before = await withScope(SYSTEM, (db) => db.one<{ n: number }>(`select count(*)::int as n from messages where provider_message_id like 'HIST-%'`));
    expect(before.n).toBe(0); // ainda não importou: só registrou e agendou
    for (let i = 0; i < 5; i++) await runWorkerOnce(20);
    const after = await withScope(SYSTEM, (db) => db.query<{ direction: string; n: number }>(`select direction, count(*)::int as n from messages where provider_message_id like 'HIST-%' group by direction order by direction`));
    expect(after).toEqual([{ direction: "inbound", n: 25 }, { direction: "outbound", n: 26 }]);
    const ev = await withScope(SYSTEM, (db) => db.one<{ error: string | null; processed_at: string | null }>(`select error, processed_at from webhook_events where payload->>'event' = 'messages.set' order by id desc limit 1`));
    expect(ev.error).toBeNull();
    expect(ev.processed_at).not.toBeNull();
  });
});
