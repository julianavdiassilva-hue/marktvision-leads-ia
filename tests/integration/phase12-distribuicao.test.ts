import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { closePool, withScope, SYSTEM } from "@/server/db";
import { createCompany } from "@/server/services/companies";
import { createContact, listContacts } from "@/server/services/contacts";
import { distributePendingNow, listConversations, pendingDistribution } from "@/server/services/conversations";
import { createUser, setUserActive } from "@/server/services/users";
import { archiveConversationsOf, disconnectNumber } from "@/server/services/whatsapp";
import { ensureConversation } from "@/server/messaging";
import { processEvolutionWebhook } from "@/server/webhooks/evolution";
import type { AuthContext } from "@/server/auth/core";
import { ADMIN, loginAs } from "./helpers";

const owner = async <T>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };
let admin: AuthContext, gestor: AuthContext, v1: AuthContext, v2: AuthContext, solo: AuthContext;
let companyId: string, soloCompany: string, connId: string, soloConn: string;
const inst = "mv-dist-teste", instSolo = "mv-dist-solo";
let n = 0;
const inbound = (instance: string, phone: string, name: string, text = "Olá, quero um orçamento") =>
  processEvolutionWebhook({ event: "messages.upsert", instance, data: { key: { remoteJid: `${phone}@s.whatsapp.net`, fromMe: false, id: `DIST${++n}` }, pushName: name, message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) } });
const assigneeOf = async (phone: string, company = companyId) => withScope(SYSTEM, async (db) => (await db.one<{ assigned_user_id: string | null; owner_user_id: string | null }>(
  `select cv.assigned_user_id, ct.owner_user_id from conversations cv join contacts ct on ct.id = cv.contact_id where cv.company_id = $1 and ct.phone_e164 = $2`, [company, "+" + phone])));

beforeAll(async () => {
  admin = await loginAs(ADMIN.username, ADMIN.password);
  companyId = (await createCompany(admin, { name: "Distribuição Leads", users: [
    { name: "Gestor Dist", username: "gestor.dist", password: "gestorsenha", role: "company_admin" },
    { name: "Ana Dist", username: "v1.dist", password: "v1senha123", role: "seller" },
    { name: "Beto Dist", username: "v2.dist", password: "v2senha123", role: "seller" }] })).id;
  soloCompany = (await createCompany(admin, { name: "Sem Vendedores", users: [{ name: "Dono Solo", username: "solo.dist", password: "solosenha1", role: "company_admin" }] })).id;
  [gestor, v1, v2, solo] = await Promise.all([loginAs("gestor.dist", "gestorsenha"), loginAs("v1.dist", "v1senha123"), loginAs("v2.dist", "v2senha123"), loginAs("solo.dist", "solosenha1")]);
  await owner(async (db) => {
    await db.query("begin"); await db.query("select set_config('app.system','on',true)");
    // número SEM vendedores responsáveis marcados (caso real relatado)
    connId = (await db.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, status, phone_number)
      values ($1,'evolution','qr','Comercial',$2,'connected','+559130007777') returning id`, [companyId, inst])).rows[0].id;
    soloConn = (await db.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, status, phone_number)
      values ($1,'evolution','qr','Solo',$2,'connected','+559130008888') returning id`, [soloCompany, instSolo])).rows[0].id;
    await db.query("commit");
  });
  process.env.EVOLUTION_API_URL = "http://evolution.local"; process.env.EVOLUTION_API_KEY = "k";
});
beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 }))); });
afterAll(async () => { vi.unstubAllGlobals(); await closePool(); });

describe("Distribuição automática de leads do WhatsApp", () => {
  it("lead novo cai para um vendedor mesmo sem responsáveis no número, em rodízio", async () => {
    await inbound(inst, "5591911110001", "Cliente Um");
    await inbound(inst, "5591911110002", "Cliente Dois");
    await inbound(inst, "5591911110003", "Cliente Tres");
    const a = await Promise.all(["5591911110001", "5591911110002", "5591911110003"].map((p) => assigneeOf(p)));
    expect(a.every((x) => x.assigned_user_id)).toBe(true);
    const ids = a.map((x) => x.assigned_user_id);
    expect(new Set(ids.slice(0, 2))).toEqual(new Set([v1.user.id, v2.user.id])); // um para cada
    expect([v1.user.id, v2.user.id]).toContain(ids[2]);
    expect(a.every((x) => x.owner_user_id === x.assigned_user_id)).toBe(true); // contato passa a ser do vendedor
  });

  it("vendedor vê a conversa e o contato que recebeu; o outro não", async () => {
    const mine = (await listConversations(v1)).map((c) => c.contact_name);
    const theirs = (await listConversations(v2)).map((c) => c.contact_name);
    expect(mine.length + theirs.length).toBe(3);
    expect(mine.filter((m) => theirs.includes(m))).toEqual([]);
    expect((await listContacts(v1)).rows.map((r) => r.name).sort()).toEqual([...mine].sort());
  });

  it("contato que já tem vendedor volta para o mesmo vendedor", async () => {
    await createContact(gestor, { name: "Cliente Fiel", phone: "91 91111-0009", ownerUserId: v2.user.id });
    await inbound(inst, "5591911110009", "Cliente Fiel");
    expect((await assigneeOf("5591911110009")).assigned_user_id).toBe(v2.user.id);
  });

  it("disparo de campanha não distribui; o lead ganha vendedor quando responde", async () => {
    const c = await createContact(gestor, { name: "Lead Campanha", phone: "91 91111-0010" });
    await withScope(SYSTEM, (db) => ensureConversation(db, companyId, c.id, connId, null)); // como no disparo
    expect((await assigneeOf("5591911110010")).assigned_user_id).toBeNull();
    await inbound(inst, "5591911110010", "Lead Campanha", "Tenho interesse");
    const r = await assigneeOf("5591911110010");
    expect([v1.user.id, v2.user.id]).toContain(r.assigned_user_id);
    expect(r.owner_user_id).toBe(r.assigned_user_id);
  });

  it("empresa sem vendedores: conversa fica com o administrador (sem responsável), sem erro", async () => {
    await inbound(instSolo, "5591911110020", "Cliente Solo");
    expect((await assigneeOf("5591911110020", soloCompany)).assigned_user_id).toBeNull();
    expect((await listConversations(solo)).map((c) => c.contact_name)).toEqual(["Cliente Solo"]);
  });

  it("pendentes: aviso sem vendedores; ao cadastrar vendedor, as não respondidas são distribuídas", async () => {
    expect(await pendingDistribution(solo)).toEqual({ unassigned: 1, sellers: 0, dispatch: 0 });
    expect(await distributePendingNow(solo)).toBe(0);
    await createUser(solo, { name: "Vera Solo", username: "vera.solo", password: "verasenha1", role: "seller", companyId: soloCompany });
    expect(await distributePendingNow(solo)).toBe(1);
    const vera = await loginAs("vera.solo", "verasenha1");
    expect((await assigneeOf("5591911110020", soloCompany)).assigned_user_id).toBe(vera.user.id);
    expect(await pendingDistribution(solo)).toEqual({ unassigned: 0, sellers: 1, dispatch: 0 });
    expect((await listConversations(vera)).map((c) => c.contact_name)).toEqual(["Cliente Solo"]);
    expect(await pendingDistribution(vera)).toBeNull(); // vendedor não vê o resumo
    await expect(distributePendingNow(vera)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rodízio de verdade: vendedor com muitas conversas abertas antigas não impede o outro de receber (caso 'só Ana')", async () => {
    // Beto acumula conversas abertas nunca encerradas; antes, Ana (menos abertas) recebia TODOS os leads novos
    await owner(async (db) => {
      await db.query("begin"); await db.query("select set_config('app.system','on',true)");
      for (let i = 0; i < 6; i++) {
        const ct = (await db.query(`insert into contacts (company_id, name, phone_e164, owner_user_id) values ($1,$2,$3,$4) returning id`,
          [companyId, `Antigo ${i}`, `+55919222200${i}`, v2.user.id])).rows[0].id;
        await db.query(`insert into conversations (company_id, contact_id, whatsapp_connection_id, assigned_user_id, status) values ($1,$2,$3,$4,'open')`,
          [companyId, ct, connId, v2.user.id]);
      }
      await db.query("commit");
    });
    const phones = ["5591911110061", "5591911110062", "5591911110063", "5591911110064"];
    for (const p of phones) await inbound(inst, p, `Rodizio ${p.slice(-2)}`);
    const ids = await Promise.all(phones.map(async (p) => (await assigneeOf(p)).assigned_user_id));
    expect(ids.filter((x) => x === v1.user.id)).toHaveLength(2);
    expect(ids.filter((x) => x === v2.user.id)).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]); // alterna lead a lead
    expect(ids[2]).not.toBe(ids[3]);
  });

  it("vendedor desativado: o lead do contato dele vai para um vendedor ativo", async () => {
    await inbound(inst, "5591911110030", "Cliente Troca");
    const first = (await assigneeOf("5591911110030")).assigned_user_id!;
    await setUserActive(gestor, first, false);
    await withScope(SYSTEM, (db) => db.exec(`update conversations set status = 'closed' where company_id = $1 and contact_id = (select id from contacts where company_id = $1 and phone_e164 = '+5591911110030')`, [companyId]));
    await withScope(SYSTEM, (db) => db.exec(`delete from conversations where company_id = $1 and contact_id = (select id from contacts where company_id = $1 and phone_e164 = '+5591911110030')`, [companyId]));
    await inbound(inst, "5591911110030", "Cliente Troca", "Voltei");
    const now = await assigneeOf("5591911110030");
    expect(now.assigned_user_id).not.toBe(first);
    expect(now.owner_user_id).toBe(now.assigned_user_id);
    await setUserActive(gestor, first, true);
  });

  it("outro número conectado no lugar: conversas do número antigo saem da Central; nova mensagem traz de volta", async () => {
    const before = (await listConversations(gestor, { filter: "all" })).length;
    expect(before).toBeGreaterThan(0);
    await processEvolutionWebhook({ event: "connection.update", instance: inst, data: { state: "open", wuid: "5591999990000@s.whatsapp.net" } });
    expect(await listConversations(gestor, { filter: "all" })).toEqual([]);
    expect(await listConversations(gestor, { filter: "closed" })).toEqual([]);
    expect(await pendingDistribution(gestor)).toMatchObject({ unassigned: 0 });
    // reconexão do MESMO número não arquiva
    await inbound(inst, "5591911110040", "Cliente Novo Número", "Oi, número novo");
    await processEvolutionWebhook({ event: "connection.update", instance: inst, data: { state: "open", wuid: "5591999990000:12@s.whatsapp.net" } });
    expect((await listConversations(gestor, { filter: "all" })).map((c) => c.contact_name)).toEqual(["Cliente Novo Número"]);
    // cliente antigo que escreve para o número volta a aparecer
    await inbound(inst, "5591911110030", "Cliente Troca", "Ainda tenho interesse");
    expect((await listConversations(gestor, { filter: "all" })).map((c) => c.contact_name).sort()).toEqual(["Cliente Novo Número", "Cliente Troca"]);
    // botão do administrador
    expect(await archiveConversationsOf(gestor, connId)).toBe(2);
    expect(await listConversations(gestor, { filter: "all" })).toEqual([]);
    await expect(archiveConversationsOf(v1, connId)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("número desconectado: conversas dele saem da Central", async () => {
    await inbound(inst, "5591911110050", "Cliente Antes Desconectar");
    expect((await listConversations(gestor, { filter: "all" })).length).toBe(1);
    await disconnectNumber(gestor, connId);
    expect(await listConversations(gestor, { filter: "all" })).toEqual([]);
  });
});
