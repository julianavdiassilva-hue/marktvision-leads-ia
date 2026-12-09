import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { closePool, SYSTEM, withScope } from "@/server/db";
import { createCompany } from "@/server/services/companies";
import { getConversation, listConversations, setConversationStatus, transferConversation } from "@/server/services/conversations";
import { processEvolutionWebhook } from "@/server/webhooks/evolution";
import { resolveLidContacts } from "@/server/webhooks/whatsapp";
import type { AuthContext } from "@/server/auth/core";
import { ADMIN, loginAs } from "./helpers";

const owner = async <T>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };
let gestor: AuthContext, vendA: AuthContext;
const instance = "mv-lid-teste";
const instance2 = "mv-lid-disparo";
const now = () => Math.floor(Date.now() / 1000);
let sessionDir = "";
const contacts = () => withScope(SYSTEM, (db) => db.query<{ id: string; name: string | null; phone_e164: string | null; wa_user_id: string | null }>(
  `select c.id, c.name, c.phone_e164, c.wa_user_id from contacts c join companies co on co.id = c.company_id where co.name = 'Código WhatsApp F19' order by c.created_at`));

beforeAll(async () => {
  const admin = await loginAs(ADMIN.username, ADMIN.password);
  const companyId = (await createCompany(admin, { name: "Código WhatsApp F19", users: [
    { name: "Gestora Lid", username: "gestor.lid", password: "gestorsenha", role: "company_admin" },
    { name: "Vendedora A", username: "vend.a.lid", password: "vendasenha", role: "seller" }] })).id;
  gestor = await loginAs("gestor.lid", "gestorsenha");
  vendA = await loginAs("vend.a.lid", "vendasenha");
  await owner(async (db) => {
    await db.query("begin"); await db.query("select set_config('app.system','on',true)");
    await db.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, status, phone_number)
      values ($1,'evolution','qr','Atendimento',$2,'connected','+559130007777')`, [companyId, instance]);
    await db.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, status, phone_number, settings)
      values ($1,'evolution','qr','Disparo 2',$2,'connected','+559130008888','{"campaigns":true}')`, [companyId, instance2]);
    await db.query("commit");
  });
  // pasta das sessões do servidor Evolution (Baileys guarda código ↔ número nestes arquivos)
  const root = mkdtempSync(path.join(tmpdir(), "evo-sessions-"));
  sessionDir = path.join(root, "instancia-1");
  mkdirSync(sessionDir);
  process.env.EVOLUTION_SESSIONS_DIR = root;
});
afterAll(async () => { delete process.env.EVOLUTION_SESSIONS_DIR; await closePool(); });

describe("Cliente identificado pelo código do WhatsApp (@lid)", () => {
  it("histórico com código vira contato sem nome numérico; quando o número é conhecido, os dois cadastros viram um só", async () => {
    // histórico ao conectar: só o código, e o "nome" é o próprio código
    await processEvolutionWebhook({ event: "messages.set", instance, data: [
      { key: { remoteJid: "111338940547244@lid", fromMe: false, id: "H1" }, pushName: "111338940547244", message: { conversation: "boa tarde. vocês tem o curso de enfermagem?" }, messageTimestamp: now() - 3600 }] });
    // mensagem ao vivo do mesmo cliente: o servidor Evolution já troca o código pelo telefone
    await processEvolutionWebhook({ event: "messages.upsert", instance, data: { key: { remoteJid: "5591977776666@s.whatsapp.net", fromMe: false, id: "L1" },
      pushName: "Maria Souza", message: { conversation: "Ainda tenho interesse" }, messageTimestamp: now() } });
    let cs = await contacts();
    expect(cs).toHaveLength(2);
    expect(cs[0]).toMatchObject({ name: "Contato WhatsApp", phone_e164: null, wa_user_id: "111338940547244@lid" }); // nunca o código como nome

    // a sessão do WhatsApp aprendeu a correspondência: a rotina completa o telefone e junta os cadastros
    writeFileSync(path.join(sessionDir, "lid-mapping-111338940547244_reverse.json"), JSON.stringify("5591977776666"));
    writeFileSync(path.join(sessionDir, "lid-mapping-5591977776666.json"), JSON.stringify("111338940547244"));
    expect(await withScope(SYSTEM, (db) => resolveLidContacts(db))).toBe(1);
    cs = await contacts();
    expect(cs).toHaveLength(1);
    expect(cs[0]).toMatchObject({ name: "Maria Souza", phone_e164: "+5591977776666", wa_user_id: "111338940547244@lid" });
    const conv = (await listConversations(gestor, { filter: "all" })).filter((c) => c.contact_id === cs[0].id);
    expect(conv).toHaveLength(1);
    const d = await getConversation(gestor, conv[0].id);
    expect(d.messages.map((m) => m.body)).toEqual(["boa tarde. vocês tem o curso de enfermagem?", "Ainda tenho interesse"]);
  });

  it("mensagem nova só com o código já chega com o telefone real", async () => {
    writeFileSync(path.join(sessionDir, "lid-mapping-222444666888000_reverse.json"), JSON.stringify("5591966665555"));
    await processEvolutionWebhook({ event: "messages.upsert", instance, data: { key: { remoteJid: "222444666888000@lid", fromMe: false, id: "L2" },
      pushName: "João", message: { conversation: "Oi" }, messageTimestamp: now() } });
    const c = (await contacts()).find((x) => x.wa_user_id === "222444666888000@lid")!;
    expect(c).toMatchObject({ name: "João", phone_e164: "+5591966665555" });
  });

  it("sem a correspondência, o contato continua só com o código (a resposta vai para ele)", async () => {
    await processEvolutionWebhook({ event: "messages.upsert", instance, data: { key: { remoteJid: "333555777999111@lid", fromMe: false, id: "L3" },
      pushName: "Ana", message: { conversation: "Olá" }, messageTimestamp: now() } });
    expect((await contacts()).find((x) => x.wa_user_id === "333555777999111@lid")).toMatchObject({ name: "Ana", phone_e164: null });
  });

  it("cliente responde pelo código depois de receber pelo telefone: a resposta entra na MESMA conversa", async () => {
    // conversa começou pelo telefone (mensagem do cliente com o número)
    await processEvolutionWebhook({ event: "messages.upsert", instance, data: { key: { remoteJid: "5591955554444@s.whatsapp.net", fromMe: false, id: "R1" },
      pushName: "Rodriguez", message: { conversation: "Quando começa a turma?" }, messageTimestamp: now() } });
    // eco da resposta do vendedor chega pelo código (sem o número)
    writeFileSync(path.join(sessionDir, "lid-mapping-200781902905420_reverse.json"), JSON.stringify("5591955554444"));
    writeFileSync(path.join(sessionDir, "lid-mapping-5591955554444.json"), JSON.stringify("200781902905420"));
    await processEvolutionWebhook({ event: "messages.upsert", instance, data: { key: { remoteJid: "200781902905420@lid", fromMe: true, id: "R2" },
      message: { conversation: "Por meio de dezembro" }, messageTimestamp: now() } });
    // cliente responde pelo código
    await processEvolutionWebhook({ event: "messages.upsert", instance, data: { key: { remoteJid: "200781902905420@lid", fromMe: false, id: "R3" },
      pushName: "Rodriguez", message: { conversation: "Certo, obrigado" }, messageTimestamp: now() } });
    // aviso repetido não duplica
    await processEvolutionWebhook({ event: "messages.upsert", instance, data: { key: { remoteJid: "200781902905420@lid", fromMe: false, id: "R3" },
      pushName: "Rodriguez", message: { conversation: "Certo, obrigado" }, messageTimestamp: now() } });
    const convs = (await listConversations(gestor, { filter: "all" })).filter((c) => c.contact_name === "Rodriguez");
    expect(convs).toHaveLength(1);
    const d = await getConversation(gestor, convs[0].id);
    expect(d.messages.map((m) => m.body)).toEqual(["Quando começa a turma?", "Por meio de dezembro", "Certo, obrigado"]);
  });

  it("cliente que escreve para dois números da empresa aparece como UMA conversa", async () => {
    const msg = (inst: string, id: string, text: string) => processEvolutionWebhook({ event: "messages.upsert", instance: inst,
      data: { key: { remoteJid: "5591944443333@s.whatsapp.net", fromMe: false, id }, pushName: "Vihhh", message: { conversation: text }, messageTimestamp: now() } });
    await msg(instance2, "V1", "Ola");
    await msg(instance, "V2", "Bom dia");
    const rows = (await listConversations(gestor, { filter: "all" })).filter((c) => c.contact_name === "Vihhh");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ unread_count: 2, last_message_preview: "Bom dia", connection_name: "2 números" });
    const d = await getConversation(gestor, rows[0].id);
    expect(d.conv.connection_name).toBe("Atendimento"); // a resposta sai pelo número em que o cliente escreveu por último
    expect(d.messages.map((m) => [m.body, m.connection_name])).toEqual([["Ola", "Disparo 2"], ["Bom dia", "Atendimento"]]);
    // transferir/encerrar vale para o cliente inteiro
    await transferConversation(gestor, rows[0].id, vendA.user.id);
    const mine = (await listConversations(vendA, { filter: "mine" })).filter((c) => c.contact_name === "Vihhh");
    expect(mine).toHaveLength(1);
    expect((await getConversation(vendA, mine[0].id)).messages).toHaveLength(2);
    await setConversationStatus(vendA, mine[0].id, "closed");
    expect((await listConversations(gestor, { filter: "all" })).filter((c) => c.contact_name === "Vihhh")).toHaveLength(0);
  });
});
