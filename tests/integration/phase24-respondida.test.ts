import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { closePool, withScope, SYSTEM } from "@/server/db";
import { createCompany } from "@/server/services/companies";
import { listConversations, sendMessage } from "@/server/services/conversations";
import { processEvolutionWebhook } from "@/server/webhooks/evolution";
import type { AuthContext } from "@/server/auth/core";
import { ADMIN, loginAs } from "./helpers";

const owner = async <T>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };
let gestor: AuthContext, luana: AuthContext;
let companyId: string;
const inst = "mv-respondida";
let n = 0;
const PHONE = "5591966660001";
const msg = (fromMe: boolean, text: string) => processEvolutionWebhook({ event: "messages.upsert", instance: inst,
  data: { key: { remoteJid: `${PHONE}@s.whatsapp.net`, fromMe, id: `RESP${++n}` }, pushName: "Greice", message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) } });
const unread = async () => (await withScope(SYSTEM, (db) => db.one<{ u: number; id: string }>(
  `select cv.unread_count as u, cv.id from conversations cv join contacts c on c.id = cv.contact_id where cv.company_id = $1 and c.phone_e164 = $2`, [companyId, "+" + PHONE])));

beforeAll(async () => {
  const admin = await loginAs(ADMIN.username, ADMIN.password);
  companyId = (await createCompany(admin, { name: "Respondida Lida", users: [
    { name: "Gestor Resp", username: "gestor.resp", password: "gestorsenha", role: "company_admin" },
    { name: "Luana Resp", username: "luana.resp", password: "luanasenha1", role: "seller" }] })).id;
  [gestor, luana] = await Promise.all([loginAs("gestor.resp", "gestorsenha"), loginAs("luana.resp", "luanasenha1")]);
  await owner(async (db) => {
    await db.query("begin"); await db.query("select set_config('app.system','on',true)");
    await db.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, status, phone_number)
      values ($1,'evolution','qr','Central',$2,'connected','+559130009999')`, [companyId, inst]);
    await db.query("commit");
  });
  process.env.EVOLUTION_API_URL = "http://evolution.local"; process.env.EVOLUTION_API_KEY = "k";
});
beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ key: { id: `SENT${++n}` } }), { status: 200 }))); });
afterAll(async () => { vi.unstubAllGlobals(); await closePool(); });

describe("Respondeu = lida (sem a bolinha verde)", () => {
  it("resposta pela tela de Conversas zera as não lidas, mesmo sem abrir pelo responsável", async () => {
    await msg(false, "Mas sou professora de séries iniciais");
    await msg(false, "Tem desconto?");
    const c = await unread();
    expect(c.u).toBe(2);
    await sendMessage(luana, c.id, "Tem sim! Vou te explicar.");
    expect((await unread()).u).toBe(0);
    const row = (await listConversations(gestor)).find((r) => r.id === c.id)!;
    expect(row.unread_count).toBe(0); // o administrador também vê como respondida
  });

  it("resposta pelo celular (WhatsApp no aparelho) também zera", async () => {
    await msg(false, "Então não daria tempo pra hj.");
    expect((await unread()).u).toBe(1);
    await msg(true, "Sem problema, amanhã então!");
    expect((await unread()).u).toBe(0);
  });

  it("mensagem automática do sistema ou envio que falhou não contam como resposta", async () => {
    await msg(false, "Olá, bom dia!");
    const c = await unread();
    expect(c.u).toBe(1);
    await withScope(SYSTEM, (db) => db.exec(`insert into messages (company_id, conversation_id, contact_id, direction, sender_type, body, status)
      select company_id, id, contact_id, 'outbound', 'system', 'Aviso automático', 'sent' from conversations where id = $1`, [c.id]));
    expect((await unread()).u).toBe(1);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: "falhou" }), { status: 500 })));
    await expect(sendMessage(luana, c.id, "Oi!")).rejects.toBeTruthy();
    expect((await unread()).u).toBe(1);
  });
});
