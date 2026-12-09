import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { closePool } from "@/server/db";
import { createCompany } from "@/server/services/companies";
import { createContact } from "@/server/services/contacts";
import { campaignTransition, getCampaign, saveCampaign, whatsappOptions } from "@/server/services/campaigns";
import { distributePendingNow, listConversations, pendingDistribution, transferConversation } from "@/server/services/conversations";
import { setConnectionCampaignUse } from "@/server/services/whatsapp";
import { runWorkerOnce } from "@/server/jobs/worker";
import { processEvolutionWebhook } from "@/server/webhooks/evolution";
import { AppError } from "@/server/errors";
import type { AuthContext } from "@/server/auth/core";
import { ADMIN, loginAs } from "./helpers";

const owner = async <T>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };
const err = async (p: Promise<unknown>) => p.then(() => null, (e) => e as AppError);
let gestor: AuthContext, vend: AuthContext, companyId: string;
const conn: Record<string, string> = {};
const sends: { instance: string; number: string }[] = [];
let seq = 0;
const evo = () => vi.fn(async (url: string, init?: RequestInit) => {
  const u = new URL(url); const body = init?.body ? JSON.parse(String(init.body)) : {};
  if (u.pathname.startsWith("/message/sendText/")) { sends.push({ instance: u.pathname.split("/").pop()!, number: body.number }); return new Response(JSON.stringify({ key: { id: `ROD${++seq}` } }), { status: 200 }); }
  return new Response("{}", { status: 200 });
});
const contacts = async (prefix: string, n: number) => {
  const ids: string[] = [];
  for (let i = 1; i <= n; i++) ids.push((await createContact(gestor, { name: `${prefix} ${i}`, phone: `91 9${prefix === "Lote" ? "84" : "85"}00-00${String(i).padStart(2, "0")}` })).id);
  return ids;
};
const setStatus = (key: string, status: string) => owner((db) => db.query(`update whatsapp_connections set status = $2 where id = $1`, [conn[key], status]));

beforeAll(async () => {
  const admin = await loginAs(ADMIN.username, ADMIN.password);
  companyId = (await createCompany(admin, { name: "Rodízio Disparos", users: [
    { name: "Gestor Rod", username: "gestor.rod", password: "gestorsenha", role: "company_admin" },
    { name: "Vend Rod", username: "v1.rod", password: "v1senha123", role: "seller" }] })).id;
  gestor = await loginAs("gestor.rod", "gestorsenha");
  vend = await loginAs("v1.rod", "v1senha123");
  await owner(async (db) => {
    await db.query("begin"); await db.query("select set_config('app.system','on',true)");
    for (const [k, phone] of [["A", "+559130001001"], ["B", "+559130001002"], ["C", "+559130001003"]] as const)
      conn[k] = (await db.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, status, phone_number, settings)
        values ($1,'evolution','qr',$2,$3,'connected',$4,'{"per_minute": 30}') returning id`, [companyId, `Número ${k}`, `mv-rod-${k.toLowerCase()}`, phone])).rows[0].id;
    conn.META = (await db.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, phone_number_id, status)
      values ($1,'meta_cloud','manual','Oficial','999000111','connected') returning id`, [companyId])).rows[0].id;
    await db.query("commit");
  });
});
beforeEach(() => { vi.stubGlobal("fetch", evo()); sends.length = 0; process.env.EVOLUTION_API_URL = "http://evolution.local"; process.env.EVOLUTION_API_KEY = "k"; });
afterAll(async () => { vi.unstubAllGlobals(); await closePool(); });

describe("Disparos com vários números em rodízio e intervalo configurável", () => {
  it("valida números extras e intervalo", async () => {
    expect((await err(saveCampaign(gestor, { name: "X", whatsappConnectionId: conn.A, extraConnectionIds: [conn.META], messageBody: "Oi" })))?.message).toMatch(/QR Code/);
    expect((await err(saveCampaign(gestor, { name: "X", whatsappConnectionId: conn.A, delayMin: 50, delayMax: 10, messageBody: "Oi" })))?.code).toBe("VALIDATION");
    expect((await err(saveCampaign(gestor, { name: "X", whatsappConnectionId: conn.A, delayMin: 1, delayMax: 10, messageBody: "Oi" })))?.code).toBe("VALIDATION");
    expect((await err(saveCampaign(gestor, { name: "X", extraConnectionIds: [conn.B], messageBody: "Oi" })))?.message).toMatch(/número principal/);
    const ok = await saveCampaign(gestor, { name: "Config", whatsappConnectionId: conn.A, extraConnectionIds: [conn.B, conn.A, conn.B], delayMin: 15, delayMax: 30, messageBody: "Oi" });
    expect((await getCampaign(gestor, ok.id)).rotation).toEqual({ extraConnectionIds: [conn.B], delayMin: 15, delayMax: 30, blockSize: 5, breakEvery: 0, breakMinutes: 30 });
  });

  it("mensagens alternam entre os 3 números (A, B, C, A, B, C)", async () => {
    const ids = await contacts("Lote", 6);
    const id = (await saveCampaign(gestor, { delayMin: 3, delayMax: 3, blockSize: 1, name: "Rodízio 3", whatsappConnectionId: conn.A, extraConnectionIds: [conn.B, conn.C], messageBody: "Olá {{primeiro_nome}}!", contactIds: ids })).id;
    await campaignTransition(gestor, id, "start");
    await runWorkerOnce();
    expect(sends.map((s) => s.instance)).toEqual(["mv-rod-a", "mv-rod-b", "mv-rod-c", "mv-rod-a", "mv-rod-b", "mv-rod-c"]);
    const r = await getCampaign(gestor, id);
    expect(r.campaign).toMatchObject({ status: "completed", sent: 6 });
    expect(r.byNumber.map((n) => [n.display_name, n.sent]).sort()).toEqual([["Número A", 2], ["Número B", 2], ["Número C", 2]]);
  });

  it("rodízio em blocos: N mensagens por número e troca; continua de onde parou no lote seguinte", async () => {
    await expect(saveCampaign(gestor, { name: "X", whatsappConnectionId: conn.A, extraConnectionIds: [conn.B], blockSize: 0, messageBody: "Oi" })).rejects.toMatchObject({ code: "VALIDATION" });
    const ids = (await owner((db) => db.query(`insert into contacts (company_id, name, phone_e164) select $1, 'Bloco ' || g, '+5591987' || lpad(g::text, 6, '0') from generate_series(1,9) g returning id`, [companyId]))).rows.map((r) => r.id as string);
    // delay de 20 s → lote de 3 mensagens por rodada (o que cabe em 1 minuto)
    const id = (await saveCampaign(gestor, { name: "Blocos", whatsappConnectionId: conn.A, extraConnectionIds: [conn.B, conn.C], delayMin: 20, delayMax: 20, blockSize: 2, messageBody: "Oi", contactIds: ids })).id;
    await campaignTransition(gestor, id, "start");
    for (let i = 0; i < 3; i++) {
      await runWorkerOnce();
      await owner((db) => db.query(`update jobs set run_at = now() where type = 'campaign.dispatch' and status = 'pending'`));
    }
    expect(sends.map((s) => s.instance.slice(-1))).toEqual(["a", "a", "b", "b", "c", "c", "a", "a", "b"]);
    expect((await getCampaign(gestor, id)).campaign).toMatchObject({ status: "completed", sent: 9 });
  });

  it("pausas automáticas: a cada N mensagens descansa X minutos e continua sozinho; pausar/retomar na mão encerra o descanso", async () => {
    await expect(saveCampaign(gestor, { name: "X", whatsappConnectionId: conn.A, breakEvery: 5, messageBody: "Oi" })).rejects.toMatchObject({ code: "VALIDATION" });
    const ids = (await owner((db) => db.query(`insert into contacts (company_id, name, phone_e164) select $1, 'Pausa ' || g, '+5591983' || lpad(g::text, 6, '0') from generate_series(1,25) g returning id`, [companyId]))).rows.map((r) => r.id as string);
    // delay de 3 s → lote de até 20 mensagens; pausa a cada 10
    const id = (await saveCampaign(gestor, { name: "Pausas", whatsappConnectionId: conn.A, delayMin: 3, delayMax: 3, breakEvery: 10, breakMinutes: 30, messageBody: "Oi", contactIds: ids })).id;
    expect((await getCampaign(gestor, id)).rotation).toMatchObject({ breakEvery: 10, breakMinutes: 30 });
    await campaignTransition(gestor, id, "start");
    const job = () => owner(async (db) => (await db.query(`select status, extract(epoch from run_at - now())::int as wait from jobs where dedupe_key = $1`, [`campaign.dispatch:${id}`])).rows[0]);
    const settings = () => owner(async (db) => (await db.query(`select settings from campaigns where id = $1`, [id])).rows[0].settings);

    await runWorkerOnce();
    expect(sends.length).toBe(10);
    let g = await getCampaign(gestor, id);
    expect(g.campaign).toMatchObject({ status: "running", sent: 10, pending: 15 }); // o restante do lote voltou para a fila
    expect((await job()).wait).toBeGreaterThan(29 * 60);
    expect(new Date((await settings()).breakUntil).getTime()).toBeGreaterThan(Date.now() + 29 * 60_000);
    await runWorkerOnce(); // ainda em descanso: nada sai
    expect(sends.length).toBe(10);

    // pausar e retomar na mão: volta a enviar na hora
    await campaignTransition(gestor, id, "pause");
    expect((await settings()).breakUntil).toBeUndefined();
    await campaignTransition(gestor, id, "resume");
    expect((await job()).wait).toBeLessThanOrEqual(1);
    await runWorkerOnce();
    expect(sends.length).toBe(20);

    await owner((db) => db.query(`update jobs set run_at = now() where dedupe_key = $1 and status = 'pending'`, [`campaign.dispatch:${id}`]));
    await runWorkerOnce();
    expect(sends.length).toBe(25);
    g = await getCampaign(gestor, id);
    expect(g.campaign).toMatchObject({ status: "completed", sent: 25, pending: 0 });
    expect((await settings()).breakUntil).toBeUndefined();
  });

  it("resposta em qualquer número vai para a aba Disparos com a etiqueta, conta na campanha e o administrador direciona", async () => {
    const c = await owner((db) => db.query(`select c.campaign_id, ct.phone_e164 from campaign_contacts c join contacts ct on ct.id = c.contact_id
      join campaigns ca on ca.id = c.campaign_id where ca.name = 'Rodízio 3' order by ct.name limit 2`));
    // contato que recebeu pelo número B responde no número B
    const viaB = await owner((db) => db.query(`select ct.phone_e164 from conversations cv join contacts ct on ct.id = cv.contact_id
      where cv.whatsapp_connection_id = $1 and cv.origin_campaign_id = $2 limit 1`, [conn.B, c.rows[0].campaign_id]));
    const phone = viaB.rows[0].phone_e164.replace("+", "");
    await processEvolutionWebhook({ event: "messages.upsert", instance: "mv-rod-b", data: { key: { remoteJid: `${phone}@s.whatsapp.net`, fromMe: false, id: "RESP-B1" }, pushName: "Lote", message: { conversation: "Tenho interesse!" }, messageTimestamp: Math.floor(Date.now() / 1000) } });
    const conv = await owner((db) => db.query(`select u.name as seller, cv.unread_count from conversations cv left join users u on u.id = cv.assigned_user_id
      join contacts ct on ct.id = cv.contact_id where ct.phone_e164 = $1 and cv.whatsapp_connection_id = $2`, ["+" + phone, conn.B]));
    expect(conv.rows[0]).toEqual({ seller: null, unread_count: 1 }); // não é distribuída sozinha
    // aba Disparos (só o administrador), etiqueta automática e fora das outras abas
    const disp = await listConversations(gestor, { filter: "dispatch" });
    const row = disp.find((x) => x.phone_e164 === "+" + phone)!;
    expect(row.tags.map((t) => t.name)).toContain("LEAD BOOT DISPARO");
    // a aba mostra também os enviados que ainda não responderam; quem respondeu vem primeiro
    expect(disp.length).toBeGreaterThan(1);
    expect(disp[0]).toMatchObject({ id: row.id, replied: true });
    expect(disp.slice(1).every((x) => x.replied === false || x.replied === true)).toBe(true);
    const onlyReplied = await listConversations(gestor, { filter: "dispatch", repliedOnly: true });
    expect(onlyReplied.length).toBeGreaterThanOrEqual(1);
    expect(onlyReplied.every((x) => x.replied)).toBe(true);
    expect(onlyReplied.length).toBeLessThan(disp.length);
    expect((await listConversations(gestor, { filter: "all" })).some((x) => x.phone_e164 === "+" + phone)).toBe(false);
    expect((await pendingDistribution(gestor))).toMatchObject({ unassigned: 0 });
    expect((await pendingDistribution(gestor))!.dispatch).toBeGreaterThanOrEqual(1);
    await expect(listConversations(vend, { filter: "dispatch" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    // a rotina automática não distribui respostas de disparo
    await distributePendingNow(gestor);
    expect((await listConversations(gestor, { filter: "dispatch" })).some((x) => x.id === row.id)).toBe(true);
    // administradora direciona: sai da aba Disparos e vai para a Central do vendedor, com a etiqueta
    await transferConversation(gestor, row.id, vend.user.id);
    expect((await listConversations(gestor, { filter: "dispatch" })).some((x) => x.id === row.id)).toBe(false);
    const mine = (await listConversations(vend, { filter: "mine" })).find((x) => x.id === row.id)!;
    expect(mine.tags.map((t) => t.name)).toContain("LEAD BOOT DISPARO");
    const r = await getCampaign(gestor, c.rows[0].campaign_id);
    expect(r.campaign.replies).toBe(1);
    expect(r.byNumber.find((n) => n.display_name === "Número B")!.replies).toBe(1);
  });

  it("quem já conversa com um dos números recebe pelo mesmo número", async () => {
    const [id1, id2] = await contacts("Fiel", 2);
    // Fiel 1 já conversou com o número C antes da campanha
    await processEvolutionWebhook({ event: "messages.upsert", instance: "mv-rod-c", data: { key: { remoteJid: "5591985000001@s.whatsapp.net", fromMe: false, id: "OLD-C1" }, pushName: "Fiel 1", message: { conversation: "oi" }, messageTimestamp: Math.floor(Date.now() / 1000) } });
    const id = (await saveCampaign(gestor, { delayMin: 3, delayMax: 3, name: "Fiéis", whatsappConnectionId: conn.A, extraConnectionIds: [conn.B, conn.C], messageBody: "Oi", contactIds: [id1, id2] })).id;
    await campaignTransition(gestor, id, "start");
    await runWorkerOnce();
    expect(sends.find((s) => s.number === "5591985000001")!.instance).toBe("mv-rod-c");
  });

  it("número desconectado é pulado; a campanha continua pelos outros e só pausa se todos caírem", async () => {
    await setStatus("A", "disconnected");
    const ids = await owner((db) => db.query(`insert into contacts (company_id, name, phone_e164) select $1, 'Extra ' || g, '+5591986' || lpad(g::text, 6, '0') from generate_series(1,4) g returning id`, [companyId]));
    const id = (await saveCampaign(gestor, { delayMin: 3, delayMax: 3, blockSize: 1, name: "Sem A", whatsappConnectionId: conn.A, extraConnectionIds: [conn.B, conn.C], messageBody: "Oi", contactIds: ids.rows.map((r) => r.id) })).id;
    await campaignTransition(gestor, id, "start"); // principal desconectado, mas há outros conectados
    await runWorkerOnce();
    expect(new Set(sends.map((s) => s.instance))).toEqual(new Set(["mv-rod-b", "mv-rod-c"]));
    await setStatus("B", "disconnected"); await setStatus("C", "disconnected");
    const id2 = (await saveCampaign(gestor, { delayMin: 3, delayMax: 3, name: "Todos fora", whatsappConnectionId: conn.A, extraConnectionIds: [conn.B, conn.C], messageBody: "Oi", contactIds: [ids.rows[0].id] })).id;
    expect((await err(campaignTransition(gestor, id2, "start")))?.message).toMatch(/Nenhum dos números/);
    await setStatus("A", "connected"); await setStatus("B", "connected"); await setStatus("C", "connected");
  });

  it("número principal reservado só para atendimento não entra nos disparos", async () => {
    await setConnectionCampaignUse(gestor, conn.A, false);
    expect((await whatsappOptions(gestor)).find((c) => c.id === conn.A)?.campaigns).toBe(false);
    expect((await err(saveCampaign(gestor, { name: "Com A", whatsappConnectionId: conn.A, extraConnectionIds: [conn.B], messageBody: "Oi" })))?.message).toMatch(/reservado só para atendimento/);
    expect((await err(saveCampaign(gestor, { name: "Com A extra", whatsappConnectionId: conn.B, extraConnectionIds: [conn.A], messageBody: "Oi" })))?.message).toMatch(/reservado/);
    const ok = await saveCampaign(gestor, { name: "Só B e C", whatsappConnectionId: conn.B, extraConnectionIds: [conn.C], delayMin: 10, delayMax: 10, messageBody: "Oi" });
    expect((await getCampaign(gestor, ok.id)).rotation).toEqual({ extraConnectionIds: [conn.C], delayMin: 10, delayMax: 10, blockSize: 5, breakEvery: 0, breakMinutes: 30 });
    await setConnectionCampaignUse(gestor, conn.A, true);
  });
});
