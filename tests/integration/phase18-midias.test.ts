import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { closePool, SYSTEM, withScope } from "@/server/db";
import { createCompany } from "@/server/services/companies";
import { getConversation, getMessageMedia, listConversations, sendAudio, sendFile, sendMessage } from "@/server/services/conversations";
import { mediaJob } from "@/server/services/media";
import { processEvolutionWebhook } from "@/server/webhooks/evolution";
import type { AuthContext } from "@/server/auth/core";
import { ADMIN, loginAs } from "./helpers";

const owner = async <T>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };
let gestor: AuthContext, vend: AuthContext, outro: AuthContext;
const instance = "mv-midias-teste";
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
const OGG = Buffer.from("OggS-audio-de-teste");
let n = 0;
const upsert = (message: Record<string, unknown>, phone = "5591933330001") =>
  processEvolutionWebhook({ event: "messages.upsert", instance, data: { key: { remoteJid: `${phone}@s.whatsapp.net`, fromMe: false, id: `MD${++n}` }, pushName: "Cliente Mídia", message, messageTimestamp: Math.floor(Date.now() / 1000) } });
const jobs = () => withScope(SYSTEM, (db) => db.query<{ id: number; payload: { messageId: string; ref: { raw?: { key: { id: string }; message: Record<string, Record<string, unknown>> } } } }>(
  `select id, payload from jobs where type = 'whatsapp.media' and status = 'pending' order by id`));
/** Servidor Evolution de teste: devolve o arquivo pedido (ou nada, para mídia expirada). */
const evolution = (files: Record<string, { data: Buffer; mimetype: string } | null>) => vi.fn(async (url: string, init?: RequestInit) => {
  if (String(url).includes("/chat/getBase64FromMediaMessage/")) {
    const body = JSON.parse(String(init?.body)) as { message: { key: { id: string } } };
    const f = files[body.message.key.id];
    return new Response(JSON.stringify(f ? { base64: f.data.toString("base64"), mimetype: f.mimetype } : {}), { status: 200 });
  }
  return new Response(JSON.stringify({ key: { id: `OUT${Date.now()}` } }), { status: 200 });
});

beforeAll(async () => {
  const admin = await loginAs(ADMIN.username, ADMIN.password);
  const companyId = (await createCompany(admin, { name: "Mídias F18", users: [
    { name: "Gestora Mídias", username: "gestor.md", password: "gestorsenha", role: "company_admin" },
    { name: "Vendedor Mídias", username: "vend.md", password: "vendsenha1", role: "seller" }] })).id;
  await createCompany(admin, { name: "Outra Mídias", users: [{ name: "Outro Md", username: "outro.md", password: "outrosenha", role: "company_admin" }] });
  [gestor, vend, outro] = await Promise.all([loginAs("gestor.md", "gestorsenha"), loginAs("vend.md", "vendsenha1"), loginAs("outro.md", "outrosenha")]);
  await owner(async (db) => {
    await db.query("begin"); await db.query("select set_config('app.system','on',true)");
    await db.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, status, phone_number)
      values ($1,'evolution','qr','Comercial',$2,'connected','+559130006666')`, [companyId, instance]);
    await db.query("commit");
  });
  process.env.EVOLUTION_API_URL = "http://evolution.local"; process.env.EVOLUTION_API_KEY = "k";
});
afterAll(async () => { vi.unstubAllGlobals(); await closePool(); });

describe("Mídias das conversas (imagem, áudio, vídeo, documento)", () => {
  it("imagem e áudio recebidos: download pela fila, guardados e exibidos só para quem vê a conversa", async () => {
    await upsert({ imageMessage: { caption: "Foto do produto", mimetype: "image/jpeg", url: "https://mmg.whatsapp.net/x", mediaKey: "abc", jpegThumbnail: "AAAA", contextInfo: { x: 1 } } });
    await upsert({ audioMessage: { mimetype: "audio/ogg; codecs=opus", url: "https://mmg.whatsapp.net/y", mediaKey: "def", ptt: true } });
    const pend = await jobs();
    expect(pend).toHaveLength(2);
    // guarda só o necessário para baixar (sem miniatura nem contexto)
    expect(pend[0].payload.ref.raw?.message.imageMessage).toMatchObject({ mediaKey: "abc", url: "https://mmg.whatsapp.net/x" });
    expect(pend[0].payload.ref.raw?.message.imageMessage.jpegThumbnail).toBeUndefined();
    expect(pend[0].payload.ref.raw?.message.imageMessage.contextInfo).toBeUndefined();

    const conv = (await listConversations(gestor, { filter: "all" }))[0];
    let d = await getConversation(gestor, conv.id);
    expect(d.messages.map((m) => m.media_state)).toEqual(["pending", "pending"]);

    vi.stubGlobal("fetch", evolution({ MD1: { data: PNG, mimetype: "image/png" }, MD2: { data: OGG, mimetype: "audio/ogg; codecs=opus" } }));
    for (const j of pend) await mediaJob(j.payload, false);
    d = await getConversation(gestor, conv.id);
    expect(d.messages.map((m) => m.media_state)).toEqual(["ready", "ready"]);
    const img = await getMessageMedia(gestor, d.messages[0].id);
    expect(img.file.mime_type).toBe("image/png");
    expect(Buffer.compare(img.file.content, PNG)).toBe(0);
    expect((await getMessageMedia(gestor, d.messages[1].id)).file.mime_type).toBe("audio/ogg");

    // outra empresa e vendedor sem a conversa não acessam
    await expect(getMessageMedia(outro, d.messages[0].id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    if (conv.assigned_user_id !== vend.user.id) await expect(getMessageMedia(vend, d.messages[0].id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("mídia expirada fica 'indisponível'; mensagem antiga sem arquivo é baixada na hora", async () => {
    await upsert({ videoMessage: { mimetype: "video/mp4", url: "https://mmg.whatsapp.net/z", mediaKey: "ghi" } }, "5591933330002");
    vi.stubGlobal("fetch", evolution({}));
    const j = (await jobs()).at(-1)!;
    await mediaJob(j.payload, false);
    const conv = (await listConversations(gestor, { filter: "all" })).find((c) => c.phone_e164 === "+5591933330002")!;
    const d = await getConversation(gestor, conv.id);
    expect(d.messages[0].media_state).toBe("unavailable");
    await expect(getMessageMedia(gestor, d.messages[0].id)).rejects.toMatchObject({ code: "NOT_FOUND" });

    // documento cujo download na fila ainda não ocorreu: abrir a mídia baixa na hora (pelo id guardado no servidor Evolution)
    await upsert({ documentMessage: { fileName: "orcamento.pdf", mimetype: "application/pdf", url: "https://mmg.whatsapp.net/w", mediaKey: "jkl" } }, "5591933330002");
    vi.stubGlobal("fetch", evolution({ MD4: { data: Buffer.from("%PDF-1.4 teste"), mimetype: "application/pdf" } }));
    const doc = (await getConversation(gestor, conv.id)).messages.find((m) => m.media_type === "document")!;
    expect(doc.media_state).toBe("pending");
    const f = await getMessageMedia(gestor, doc.id);
    expect(f.name).toBe("orcamento.pdf");
    expect(f.file.content.toString()).toContain("%PDF");
    expect((await getConversation(gestor, conv.id)).messages.find((m) => m.id === doc.id)?.media_state).toBe("ready");
  });

  it("cliente identificado só pelo código interno do WhatsApp (@lid): a resposta vai para esse código", async () => {
    await processEvolutionWebhook({ event: "messages.upsert", instance, data: { key: { remoteJid: "99278252990646@lid", fromMe: false, id: `MD${++n}` },
      pushName: "Cliente Lid", message: { conversation: "Tenho interesse no curso" }, messageTimestamp: Math.floor(Date.now() / 1000) } });
    const conv = (await listConversations(gestor, { filter: "all" })).find((c) => c.contact_name === "Cliente Lid")!;
    expect(conv.phone_e164).toBeNull();
    const f = evolution({});
    vi.stubGlobal("fetch", f);
    await sendMessage(gestor, conv.id, "Olá! Sou a consultora Ana. Em que posso ajudar?");
    const call = f.mock.calls.find(([u]) => String(u).includes("/message/sendText/"))!;
    expect(JSON.parse(String(call[1]?.body))).toMatchObject({ number: "99278252990646@lid", text: "Olá! Sou a consultora Ana. Em que posso ajudar?" });
  });

  it("arquivo enviado pela plataforma fica guardado e aparece na conversa", async () => {
    vi.stubGlobal("fetch", evolution({}));
    const conv = (await listConversations(gestor, { filter: "all" })).find((c) => c.phone_e164 === "+5591933330001")!;
    const r = await sendFile(gestor, conv.id, { name: "foto.png", type: "image/png", base64: PNG.toString("base64") });
    const m = (await getConversation(gestor, conv.id)).messages.find((x) => x.id === r.messageId)!;
    expect(m).toMatchObject({ media_type: "image", media_state: "ready" });
    expect(Buffer.compare((await getMessageMedia(gestor, r.messageId)).file.content, PNG)).toBe(0);
  });

  it("áudio gravado na conversa: vai como mensagem de voz e fica guardado para ouvir", async () => {
    const f = evolution({});
    vi.stubGlobal("fetch", f);
    const conv = (await listConversations(gestor, { filter: "all" })).find((c) => c.phone_e164 === "+5591933330001")!;
    const WEBM = Buffer.from("webm-audio-gravado");
    const r = await sendAudio(gestor, conv.id, { mimetype: "audio/webm;codecs=opus", base64: WEBM.toString("base64"), seconds: 75 });
    const call = f.mock.calls.find(([u]) => String(u).includes(`/message/sendWhatsAppAudio/${instance}`))!;
    expect(JSON.parse(String(call[1]?.body))).toMatchObject({ number: "5591933330001", audio: WEBM.toString("base64"), encoding: true });
    const m = (await getConversation(gestor, conv.id)).messages.find((x) => x.id === r.messageId)!;
    expect(m).toMatchObject({ media_type: "audio", media_state: "ready", status: "sent", body: "🎤 Áudio (1:15)" });
    const file = await getMessageMedia(gestor, r.messageId);
    expect(file.file.mime_type).toBe("audio/webm");
    expect(Buffer.compare(file.file.content, WEBM)).toBe(0);
    // validações
    await expect(sendAudio(gestor, conv.id, { mimetype: "audio/webm", base64: "" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(sendAudio(gestor, conv.id, { mimetype: "application/x-msdownload", base64: "AAAA" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(sendAudio(outro, conv.id, { mimetype: "audio/webm", base64: "AAAA" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
