import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { closePool, withScope, SYSTEM } from "@/server/db";
import { createCompany } from "@/server/services/companies";
import { listConversations, redistributeConversations, transferConversation } from "@/server/services/conversations";
import {
  cancelQrConnection, disconnectNumber, listConnections, myWhatsapp, pollQrConnection, setConnectionCampaignUse, setConnectionMembers, startQrConnection,
} from "@/server/services/whatsapp";
import { whatsappOptions } from "@/server/services/campaigns";
import { processEvolutionWebhook } from "@/server/webhooks/evolution";
import type { AuthContext } from "@/server/auth/core";
import { ADMIN, loginAs } from "./helpers";

const owner = async <T>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };
let admin: AuthContext, gestor: AuthContext, ana: AuthContext, beto: AuthContext;
let companyId: string, central: string, anaConn: string;
const instCentral = "mv-vend-central", instAna = "mv-vend-ana";
let n = 0;
const inbound = (instance: string, phone: string, name: string, text = "Olá, tenho interesse") =>
  processEvolutionWebhook({ event: "messages.upsert", instance, data: { key: { remoteJid: `${phone}@s.whatsapp.net`, fromMe: false, id: `VEND${++n}` }, pushName: name, message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) } });
const conv = (phone: string, conn: string) => withScope(SYSTEM, (db) => db.one<{ id: string; assigned_user_id: string | null; ai_enabled: boolean; owner_user_id: string | null }>(
  `select cv.id, cv.assigned_user_id, cv.ai_enabled, ct.owner_user_id from conversations cv join contacts ct on ct.id = cv.contact_id
    where cv.company_id = $1 and ct.phone_e164 = $2 and cv.whatsapp_connection_id = $3`, [companyId, "+" + phone, conn]));

function evo() {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(url); const body = init?.body ? JSON.parse(String(init.body)) : null;
    const ok = (j: unknown) => new Response(JSON.stringify(j), { status: 200 });
    if (u.pathname === "/instance/create") return ok({ instance: { instanceName: body.instanceName }, qrcode: { base64: "data:image/png;base64,QR", code: "1@x" } });
    if (u.pathname.startsWith("/instance/connectionState/")) return ok({ instance: { state: "close" } });
    if (u.pathname.startsWith("/instance/connect/")) return ok({ base64: "data:image/png;base64,QR2", code: "2@x" });
    return ok({ status: "SUCCESS" });
  });
}

beforeAll(async () => {
  admin = await loginAs(ADMIN.username, ADMIN.password);
  companyId = (await createCompany(admin, { name: "WhatsApp do Vendedor", users: [
    { name: "Gestor WV", username: "gestor.wv", password: "gestorsenha", role: "company_admin" },
    { name: "Ana WV", username: "ana.wv", password: "anasenha12", role: "seller" },
    { name: "Beto WV", username: "beto.wv", password: "betosenha1", role: "seller" }] })).id;
  [gestor, ana, beto] = await Promise.all([loginAs("gestor.wv", "gestorsenha"), loginAs("ana.wv", "anasenha12"), loginAs("beto.wv", "betosenha1")]);
  await owner(async (db) => {
    await db.query("begin"); await db.query("select set_config('app.system','on',true)");
    central = (await db.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, status, phone_number)
      values ($1,'evolution','qr','Central',$2,'connected','+559130001111') returning id`, [companyId, instCentral])).rows[0].id;
    anaConn = (await db.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, status, phone_number, owner_user_id, settings)
      values ($1,'evolution','qr','WhatsApp de Ana WV',$2,'connected','+559130002222',$3,'{"campaigns":false}') returning id`, [companyId, instAna, ana.user.id])).rows[0].id;
    // chatbot ligado para novos contatos (deve valer na central, nunca no WhatsApp do vendedor)
    await db.query(`insert into ai_settings (company_id, enabled, auto_reply_new) values ($1, true, true)
      on conflict (company_id) do update set enabled = true, auto_reply_new = true`, [companyId]);
    await db.query("commit");
  });
  process.env.EVOLUTION_API_URL = "http://evolution.local"; process.env.EVOLUTION_API_KEY = "k"; process.env.APP_URL = "https://app.test";
});
beforeEach(() => { vi.stubGlobal("fetch", evo()); });
afterAll(async () => { vi.unstubAllGlobals(); await closePool(); });

describe("WhatsApp do vendedor", () => {
  it("lead que escreve no WhatsApp da Ana vai sempre para a Ana (sem chatbot) e não entra no rodízio", async () => {
    await inbound(instAna, "5591955550001", "Cliente da Ana");
    const c = await conv("5591955550001", anaConn);
    expect(c.assigned_user_id).toBe(ana.user.id);
    expect(c.owner_user_id).toBe(ana.user.id);
    expect(c.ai_enabled).toBe(false);
    const la = await withScope(SYSTEM, (db) => db.one<{ reason: string }>(`select reason from lead_assignments where conversation_id = $1`, [c.id]));
    expect(la.reason).toBe("personal");
    // na central o chatbot continua ligando sozinho
    await inbound(instCentral, "5591955550002", "Cliente Central");
    expect((await conv("5591955550002", central)).ai_enabled).toBe(true);
  });

  it("cliente que já é do Beto (central) e escreve no WhatsApp da Ana: a conversa do número dela é da Ana", async () => {
    await inbound(instCentral, "5591955550003", "Cliente Compartilhado");
    const viaCentral = await conv("5591955550003", central);
    await withScope(SYSTEM, (db) => db.exec(`update conversations set assigned_user_id = $2 where id = $1`, [viaCentral.id, beto.user.id]));
    await withScope(SYSTEM, (db) => db.exec(`update contacts set owner_user_id = $2 where company_id = $1 and phone_e164 = '+5591955550003'`, [companyId, beto.user.id]));
    await inbound(instAna, "5591955550003", "Cliente Compartilhado", "Oi Ana, é sobre outro assunto");
    const viaAna = await conv("5591955550003", anaConn);
    expect(viaAna.assigned_user_id).toBe(ana.user.id);
    expect(viaAna.owner_user_id).toBe(beto.user.id); // o contato continua do Beto
    expect((await conv("5591955550003", central)).assigned_user_id).toBe(beto.user.id);
    // cada um vê só a sua conversa
    const anaList = await listConversations(ana);
    expect(anaList.map((r) => r.id)).toContain(viaAna.id);
    expect(anaList.find((r) => r.id === viaAna.id)?.personal).toBe(true);
    expect((await listConversations(beto)).map((r) => r.id)).not.toContain(viaAna.id);
  });

  it("transferir o cliente na central ou redistribuir as conversas da Ana não leva as do WhatsApp dela", async () => {
    const viaCentral = await conv("5591955550003", central);
    await transferConversation(gestor, viaCentral.id, gestor.user.id);
    expect((await conv("5591955550003", anaConn)).assigned_user_id).toBe(ana.user.id);
    await redistributeConversations(gestor, { fromUserId: ana.user.id, to: beto.user.id, scope: "abertas" });
    expect((await conv("5591955550001", anaConn)).assigned_user_id).toBe(ana.user.id);
    expect((await conv("5591955550003", anaConn)).assigned_user_id).toBe(ana.user.id);
  });

  it("fica fora das campanhas e dos vendedores do número", async () => {
    expect((await whatsappOptions(gestor)).map((o) => o.id)).not.toContain(anaConn);
    await expect(setConnectionCampaignUse(gestor, anaConn, true)).rejects.toMatchObject({ message: expect.stringContaining("não faz disparos") });
    await expect(setConnectionMembers(gestor, anaConn, [beto.user.id])).rejects.toMatchObject({ message: expect.stringContaining("dono do número") });
    const row = (await listConnections(gestor)).find((r) => r.id === anaConn)!;
    expect(row.owner_name).toBe("Ana WV");
  });

  it("o vendedor conecta o próprio WhatsApp; outro vendedor não mexe nele", async () => {
    // Beto conecta o dele (vira o WhatsApp do Beto, fora dos disparos)
    const r = await startQrConnection(beto, "qualquer nome", undefined, "personal");
    const mine = await myWhatsapp(beto);
    expect(mine.connection?.id).toBe(r.id);
    expect(mine.connection?.display_name).toBe("WhatsApp de Beto WV");
    const saved = await withScope(SYSTEM, (db) => db.one<{ owner_user_id: string; settings: { campaigns?: boolean } }>(`select owner_user_id, settings from whatsapp_connections where id = $1`, [r.id]));
    expect(saved.owner_user_id).toBe(beto.user.id);
    expect(saved.settings.campaigns).toBe(false);
    // gerar de novo reaproveita o mesmo número (um WhatsApp próprio por pessoa)
    expect((await startQrConnection(beto, "", undefined, "personal")).id).toBe(r.id);
    await expect(pollQrConnection(beto, r.id)).resolves.toMatchObject({ connected: false });
    // Ana não consegue mexer no WhatsApp do Beto
    await expect(pollQrConnection(ana, r.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(cancelQrConnection(ana, r.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(disconnectNumber(ana, r.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    // vendedor não conecta números da empresa (central/disparo)
    await expect(startQrConnection(ana, "Central 2", undefined, "dispatch")).rejects.toMatchObject({ code: "FORBIDDEN" });
    // a Ana vê o dela; desconecta o próprio
    expect((await myWhatsapp(ana)).connection?.id).toBe(anaConn);
    await disconnectNumber(ana, anaConn);
    expect((await myWhatsapp(ana)).connection?.status).toBe("disconnected");
  });
});
