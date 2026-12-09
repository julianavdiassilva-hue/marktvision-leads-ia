import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { closePool } from "@/server/db";
import { createCompany } from "@/server/services/companies";
import { deleteMessage, editMessage, getConversation, listConversations, sendMessage } from "@/server/services/conversations";
import { processEvolutionWebhook } from "@/server/webhooks/evolution";
import type { AuthContext } from "@/server/auth/core";
import { ADMIN, loginAs } from "./helpers";

const owner = async <T>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };
let gestor: AuthContext, outro: AuthContext, companyId: string;
const instance = "mv-editar-teste";
type Call = { method: string; path: string; body: Record<string, unknown> | null };
const calls: Call[] = [];
let seq = 0;
/** Servidor Evolution de teste: registra as chamadas; o "findMessages" devolve o endereço guardado da mensagem. */
const evolution = () => vi.fn(async (url: string, init?: RequestInit) => {
  const u = new URL(url); const body = init?.body ? JSON.parse(String(init.body)) : null;
  calls.push({ method: init?.method ?? "GET", path: u.pathname, body });
  const ok = (j: unknown) => new Response(JSON.stringify(j), { status: 200 });
  if (u.pathname.startsWith("/message/sendText/")) return ok({ key: { id: `ED${++seq}`, remoteJid: "77001122@lid", fromMe: true } });
  if (u.pathname.startsWith("/chat/findMessages/")) return ok({ messages: { total: 1, records: [{ key: { id: body.where.key.id, remoteJid: "77001122@lid", fromMe: true } }] } });
  if (u.pathname.startsWith("/chat/updateMessage/")) return ok({ key: { id: "PROTO" } });
  if (u.pathname.startsWith("/chat/deleteMessageForEveryone/")) return ok({ key: { id: "PROTO" } });
  return new Response("{}", { status: 404 });
});
const upsert = (data: Record<string, unknown>) => processEvolutionWebhook({ event: "messages.upsert", instance, data });
const msgs = async (convId: string) => (await getConversation(gestor, convId)).messages;

beforeAll(async () => {
  const admin = await loginAs(ADMIN.username, ADMIN.password);
  companyId = (await createCompany(admin, { name: "Editar F20", users: [{ name: "Gestora Ed", username: "gestor.ed", password: "gestorsenha", role: "company_admin" }] })).id;
  await createCompany(admin, { name: "Outra Ed", users: [{ name: "Outro Ed", username: "outro.ed", password: "outrosenha", role: "company_admin" }] });
  [gestor, outro] = await Promise.all([loginAs("gestor.ed", "gestorsenha"), loginAs("outro.ed", "outrosenha")]);
  await owner(async (db) => {
    await db.query("begin"); await db.query("select set_config('app.system','on',true)");
    await db.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, status, phone_number)
      values ($1,'evolution','qr','Comercial',$2,'connected','+559130007777')`, [companyId, instance]);
    await db.query("commit");
  });
  process.env.EVOLUTION_API_URL = "http://evolution.local"; process.env.EVOLUTION_API_KEY = "k";
});
beforeEach(() => { vi.stubGlobal("fetch", evolution()); calls.length = 0; });
afterAll(async () => { vi.unstubAllGlobals(); await closePool(); });

describe("Editar e apagar mensagens enviadas", () => {
  let convId: string;

  it("edita no WhatsApp do cliente usando o endereço guardado pelo servidor; marca 'editada' e guarda o original", async () => {
    await upsert({ key: { remoteJid: "5591944440001@s.whatsapp.net", fromMe: false, id: "IN-ED-1" }, pushName: "Cliente Edita", message: { conversation: "Oi, qual o preço?" }, messageTimestamp: Math.floor(Date.now() / 1000) });
    convId = (await listConversations(gestor, { filter: "all" }))[0].id;
    await sendMessage(gestor, convId, "O valor é R$ 100");
    let out = (await msgs(convId)).find((m) => m.direction === "outbound")!;
    expect(out).toMatchObject({ can_edit: true, can_delete: true });
    expect((await msgs(convId)).find((m) => m.direction === "inbound")).toMatchObject({ can_edit: false, can_delete: false });

    await editMessage(gestor, out.id, "O valor é R$ 90");
    const upd = calls.find((c) => c.path === `/chat/updateMessage/${instance}`)!;
    expect(upd.body).toEqual({ number: "77001122@lid", key: { id: "ED1", remoteJid: "77001122@lid", fromMe: true }, text: "O valor é R$ 90" });
    out = (await msgs(convId)).find((m) => m.id === out.id)!;
    expect(out.body).toBe("O valor é R$ 90");
    expect(out.edited_at).not.toBeNull();
    const row = await owner((db) => db.query(`select original_body from messages where id = $1`, [out.id]));
    expect(row.rows[0].original_body).toBe("O valor é R$ 100");
    expect((await listConversations(gestor, { filter: "all" }))[0].last_message_preview).toBe("O valor é R$ 90");
  });

  it("regras: recebida não edita; mais de 15 min não edita (mas apaga); outra empresa não vê", async () => {
    const inbound = (await msgs(convId)).find((m) => m.direction === "inbound")!;
    await expect(editMessage(gestor, inbound.id, "x")).rejects.toMatchObject({ code: "VALIDATION" });
    const out = (await msgs(convId)).find((m) => m.direction === "outbound")!;
    await expect(editMessage(outro, out.id, "x")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await owner((db) => db.query(`update messages set created_at = now() - interval '20 minutes' where id = $1`, [out.id]));
    expect((await msgs(convId)).find((m) => m.id === out.id)).toMatchObject({ can_edit: false, can_delete: true });
    await expect(editMessage(gestor, out.id, "Novo")).rejects.toThrow(/15 minutos/);
    expect(calls.some((c) => c.path.startsWith("/chat/updateMessage/"))).toBe(false);
  });

  it("apaga para todos: some do WhatsApp do cliente e aparece como 'Mensagem apagada' (texto guardado no histórico)", async () => {
    const out = (await msgs(convId)).find((m) => m.direction === "outbound")!;
    await deleteMessage(gestor, out.id);
    const del = calls.find((c) => c.path === `/chat/deleteMessageForEveryone/${instance}`)!;
    expect(del.method).toBe("DELETE");
    expect(del.body).toEqual({ id: "ED1", remoteJid: "77001122@lid", fromMe: true });
    const after = (await msgs(convId)).find((m) => m.id === out.id)!;
    expect(after).toMatchObject({ body: null, can_edit: false, can_delete: false });
    expect(after.deleted_at).not.toBeNull();
    expect((await owner((db) => db.query(`select body from messages where id = $1`, [out.id]))).rows[0].body).toBe("O valor é R$ 90");
    await expect(deleteMessage(gestor, out.id)).rejects.toThrow(/já foi apagada/);
    // mais de 2 dias: o WhatsApp não aceita apagar para todos
    await sendMessage(gestor, convId, "Mensagem antiga");
    const old = (await msgs(convId)).find((m) => m.body === "Mensagem antiga")!;
    await owner((db) => db.query(`update messages set created_at = now() - interval '3 days' where id = $1`, [old.id]));
    await expect(deleteMessage(gestor, old.id)).rejects.toThrow(/2 dias/);
  });

  it("cliente edita ou apaga a mensagem dele: a Central atualiza a original (não cria mensagem nova)", async () => {
    await upsert({ key: { remoteJid: "5591944440001@s.whatsapp.net", fromMe: false, id: "IN-ED-2" }, message: { conversation: "Quero 3 unidades" }, messageTimestamp: Math.floor(Date.now() / 1000) });
    const before = (await msgs(convId)).length;
    await upsert({ key: { remoteJid: "5591944440001@s.whatsapp.net", fromMe: false, id: "IN-ED-3" }, messageTimestamp: Math.floor(Date.now() / 1000),
      message: { protocolMessage: { type: "MESSAGE_EDIT", key: { id: "IN-ED-2" }, editedMessage: { conversation: "Quero 5 unidades" } } } });
    let list = await msgs(convId);
    expect(list.length).toBe(before);
    expect(list.find((m) => m.body === "Quero 5 unidades")?.edited_at).not.toBeNull();
    await upsert({ key: { remoteJid: "5591944440001@s.whatsapp.net", fromMe: false, id: "IN-ED-4" }, messageTimestamp: Math.floor(Date.now() / 1000),
      message: { protocolMessage: { type: 0, key: { id: "IN-ED-1" } } } });
    list = await msgs(convId);
    expect(list.length).toBe(before);
    expect(list.filter((m) => m.deleted_at && m.direction === "inbound")).toHaveLength(1);
  });

  it("API oficial da Meta: não permite editar/apagar (mensagem clara)", async () => {
    const m = (await msgs(convId)).find((x) => x.body === "Mensagem antiga")!;
    await owner((db) => db.query(`update messages set created_at = now() where id = $1`, [m.id]));
    await owner((db) => db.query(`update whatsapp_connections set provider = 'meta_cloud' where instance_name = $1`, [instance]));
    expect((await msgs(convId)).find((x) => x.id === m.id)).toMatchObject({ can_edit: false, can_delete: false });
    await expect(deleteMessage(gestor, m.id)).rejects.toThrow(/API oficial da Meta não permite/);
    await owner((db) => db.query(`update whatsapp_connections set provider = 'evolution' where instance_name = $1`, [instance]));
  });
});
