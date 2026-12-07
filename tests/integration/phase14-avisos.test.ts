import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { closePool } from "@/server/db";
import { createCompany } from "@/server/services/companies";
import { assumeConversation, getConversation, listConversations, redistributeConversations, sendMessage, transferConversation } from "@/server/services/conversations";
import { listAssignments, noticesSince } from "@/server/services/assignments";
import { processEvolutionWebhook } from "@/server/webhooks/evolution";
import type { AuthContext } from "@/server/auth/core";
import { ADMIN, loginAs } from "./helpers";

const owner = async <T>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };
let gestor: AuthContext, v1: AuthContext, v2: AuthContext, outro: AuthContext;
const instance = "mv-avisos-teste";
const period = { from: new Date(Date.now() - 86400000).toISOString().slice(0, 10), to: new Date(Date.now() + 86400000).toISOString().slice(0, 10) };
let n = 0;
const inbound = (phone: string, name: string, text: string) =>
  processEvolutionWebhook({ event: "messages.upsert", instance, data: { key: { remoteJid: `${phone}@s.whatsapp.net`, fromMe: false, id: `AV${++n}` }, pushName: name, message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) } });

beforeAll(async () => {
  const admin = await loginAs(ADMIN.username, ADMIN.password);
  const companyId = (await createCompany(admin, { name: "Avisos de Leads", users: [
    { name: "Gestora Avisos", username: "gestor.av", password: "gestorsenha", role: "company_admin" },
    { name: "Ana Avisos", username: "v1.av", password: "v1senha123", role: "seller" },
    { name: "Beto Avisos", username: "v2.av", password: "v2senha123", role: "seller" }] })).id;
  await createCompany(admin, { name: "Outra Avisos", users: [{ name: "Outro Av", username: "outro.av", password: "outrosenha", role: "company_admin" }] });
  [gestor, v1, v2, outro] = await Promise.all([loginAs("gestor.av", "gestorsenha"), loginAs("v1.av", "v1senha123"), loginAs("v2.av", "v2senha123"), loginAs("outro.av", "outrosenha")]);
  await owner(async (db) => {
    await db.query("begin"); await db.query("select set_config('app.system','on',true)");
    await db.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, status, phone_number)
      values ($1,'evolution','qr','Comercial',$2,'connected','+559130005555')`, [companyId, instance]);
    await db.query("commit");
  });
  process.env.EVOLUTION_API_URL = "http://evolution.local"; process.env.EVOLUTION_API_KEY = "k";
});
beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ key: { id: `OUT${Date.now()}` } }), { status: 200 }))); });
afterAll(async () => { vi.unstubAllGlobals(); await closePool(); });

describe("Avisos de leads e painel do administrador", () => {
  const c0: Record<string, number> = {};
  it("primeira consulta só marca o ponto de partida (não mostra avisos antigos)", async () => {
    for (const [k, ctx] of Object.entries({ gestor, v1, v2 })) {
      const r = await noticesSince(ctx, null);
      expect(r.items).toEqual([]);
      c0[k] = r.last;
    }
  });

  it("vendedor recebe aviso do lead que chegou para ele; o administrador recebe todas as distribuições", async () => {
    await inbound("5591922220001", "Cliente Aviso Um", "Quero um orçamento de instalação");
    await inbound("5591922220002", "Cliente Aviso Dois", "Vocês atendem hoje?");
    const [g, a, b] = await Promise.all([noticesSince(gestor, c0.gestor), noticesSince(v1, c0.v1), noticesSince(v2, c0.v2)]);
    expect(g.items.map((x) => x.contact_name).sort()).toEqual(["Cliente Aviso Dois", "Cliente Aviso Um"]);
    expect(g.items.every((x) => !x.mine && ["Ana Avisos", "Beto Avisos"].includes(x.seller_name))).toBe(true);
    expect(a.items).toHaveLength(1); expect(b.items).toHaveLength(1);
    expect(a.items[0]).toMatchObject({ mine: true, seller_name: "Ana Avisos" });
    expect([a.items[0].preview, b.items[0].preview].sort()).toEqual(["Quero um orçamento de instalação", "Vocês atendem hoje?"]);
    expect((await noticesSince(v1, a.last)).items).toEqual([]); // não repete
    expect((await noticesSince(outro, 0)).items).toEqual([]);    // outra empresa nada vê
  });

  it("transferência avisa o novo vendedor; assumir não avisa a si mesmo", async () => {
    const conv = (await listConversations(v1))[0];
    const before = (await noticesSince(v2, 0)).last;
    await transferConversation(v1, conv.id, v2.user.id);
    const t = await noticesSince(v2, before);
    expect(t.items).toHaveLength(1); expect(t.items[0]).toMatchObject({ reason: "transfer", mine: true });
    await assumeConversation(gestor, conv.id);
    expect((await noticesSince(gestor, t.last)).items).toEqual([]);
  });

  it("administrador filtra conversas por vendedor sem apagar as não lidas dele", async () => {
    const mineB = await listConversations(gestor, { filter: "all", sellerId: v2.user.id });
    expect(mineB.every((c) => c.assigned_name === "Beto Avisos")).toBe(true);
    const conv = mineB[0];
    expect(conv.unread_count).toBeGreaterThan(0);
    await getConversation(gestor, conv.id);
    expect((await listConversations(gestor, { filter: "all", sellerId: v2.user.id })).find((c) => c.id === conv.id)!.unread_count).toBe(conv.unread_count);
    await getConversation(v2, conv.id); // o vendedor responsável abre: zera
    expect((await listConversations(v2)).find((c) => c.id === conv.id)!.unread_count).toBe(0);
  });

  it("lista de leads distribuídos mostra respondido/aguardando; vendedor vê só os seus", async () => {
    const conv = (await listConversations(v2)).find((c) => c.assigned_name === "Beto Avisos")!;
    await sendMessage(v2, conv.id, "Olá! Atendemos sim.");
    const all = await listAssignments(gestor, period);
    expect(all.length).toBeGreaterThanOrEqual(3);
    expect(all.some((r) => r.conversation_id === conv.id && r.answered_at)).toBe(true);
    expect(all.some((r) => !r.answered_at)).toBe(true);
    expect((await listAssignments(gestor, { ...period, sellerId: v1.user.id })).every((r) => r.seller_name === "Ana Avisos")).toBe(true);
    expect((await listAssignments(v1, { ...period, sellerId: v2.user.id })).every((r) => r.seller_name === "Ana Avisos")).toBe(true);
  });

  it("administrador redistribui as conversas de um vendedor (para outro ou em rodízio)", async () => {
    await inbound("5591922220011", "Lote Um", "Quero saber o preço");
    await inbound("5591922220012", "Lote Dois", "Tem vaga?");
    for (const c of (await listConversations(gestor, { filter: "all" })).filter((x) => x.contact_name?.startsWith("Lote")))
      if (c.assigned_user_id !== v1.user.id) await transferConversation(gestor, c.id, v1.user.id);
    const mineBefore = (await listConversations(v1)).length;
    await expect(redistributeConversations(v1, { fromUserId: v1.user.id, to: "rodizio" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(redistributeConversations(gestor, { fromUserId: v1.user.id, to: v1.user.id })).rejects.toMatchObject({ code: "VALIDATION" });
    // só as aguardando resposta: as respondidas ficam com a Ana
    const answered = (await listConversations(v1)).find((c) => c.contact_name === "Lote Um")!;
    await sendMessage(v1, answered.id, "Olá! Já te respondo.");
    const r1 = await redistributeConversations(gestor, { fromUserId: v1.user.id, to: "rodizio", scope: "pendentes" });
    expect(r1.moved).toBe(mineBefore - 1);
    expect((await listConversations(v1)).map((c) => c.contact_name)).toEqual(["Lote Um"]);
    expect((await listConversations(v2)).some((c) => c.contact_name === "Lote Dois")).toBe(true);
    // todas para um vendedor específico; contato acompanha
    const r2 = await redistributeConversations(gestor, { fromUserId: v2.user.id, to: v1.user.id });
    expect(r2.moved).toBeGreaterThan(0);
    expect(await listConversations(v2)).toEqual([]);
    const lote2 = (await listConversations(v1)).find((c) => c.contact_name === "Lote Dois")!;
    expect((await getConversation(v1, lote2.id)).conv.assigned_user_id).toBe(v1.user.id);
  });
});
