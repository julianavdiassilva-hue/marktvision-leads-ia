import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { closePool, SYSTEM, withScope } from "@/server/db";
import { createCompany } from "@/server/services/companies";
import { getConversation, listConversations } from "@/server/services/conversations";
import { isSilentMessage, processEvolutionWebhook, toCommon, unwrapMessage } from "@/server/webhooks/evolution";
import type { AuthContext } from "@/server/auth/core";
import { ADMIN, loginAs } from "./helpers";

const owner = async <T>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };
let gestor: AuthContext;
const instance = "mv-avisos-internos";
let n = 0;
const upsert = (message: Record<string, unknown>, messageType?: string) =>
  processEvolutionWebhook({ event: "messages.upsert", instance, data: { key: { remoteJid: "5591944440001@s.whatsapp.net", fromMe: false, id: `AI${++n}` }, pushName: "Cliente Print", message, messageType, messageTimestamp: Math.floor(Date.now() / 1000) } });
const IMG = { mimetype: "image/jpeg", url: "https://mmg.whatsapp.net/p", mediaKey: "k1", caption: "print do boleto" };

beforeAll(async () => {
  const admin = await loginAs(ADMIN.username, ADMIN.password);
  const companyId = (await createCompany(admin, { name: "Avisos F27", users: [{ name: "Gestora Avisos", username: "gestor.f27", password: "gestorsenha", role: "company_admin" }] })).id;
  gestor = await loginAs("gestor.f27", "gestorsenha");
  await owner(async (db) => {
    await db.query("begin"); await db.query("select set_config('app.system','on',true)");
    await db.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, status, phone_number)
      values ($1,'evolution','qr','Atendimento',$2,'connected','+559130007777')`, [companyId, instance]);
    await db.query("commit");
  });
});
afterAll(async () => { await closePool(); });

describe("Avisos internos do WhatsApp e imagens embrulhadas", () => {
  it("tira os envelopes (temporária, visualização única, álbum, documento com legenda)", () => {
    expect(unwrapMessage({ ephemeralMessage: { message: { viewOnceMessageV2: { message: { imageMessage: IMG } } } } })).toHaveProperty("imageMessage");
    expect(toCommon({ message: { associatedChildMessage: { message: { imageMessage: IMG } } } }).type).toBe("image");
    expect(toCommon({ message: { documentWithCaptionMessage: { message: { documentMessage: { fileName: "a.pdf", mimetype: "application/pdf" } } } } }).type).toBe("document");
    expect(isSilentMessage({ message: { secretEncryptedMessage: { secretEncType: 2 }, messageContextInfo: {} } })).toBe(true);
    expect(isSilentMessage({ message: { albumMessage: { expectedImageCount: 3 } } })).toBe(true);
    expect(isSilentMessage({ message: { imageMessage: IMG, messageContextInfo: {} } })).toBe(false);
    expect(toCommon({ message: { pollCreationMessageV3: { name: "x" } } })).toMatchObject({ type: "unsupported", unsupported: { kind: "pollCreationMessageV3" } });
  });

  it("aviso criptografado não vira mensagem; imagem embrulhada aparece como imagem e é baixada", async () => {
    await upsert({ secretEncryptedMessage: { secretEncType: 2, encPayload: "x", encIv: "y" }, messageContextInfo: {} }, "secretEncryptedMessage");
    await upsert({ albumMessage: { expectedImageCount: 2 } }, "albumMessage");
    await upsert({ ephemeralMessage: { message: { imageMessage: IMG } } }, "ephemeralMessage");
    await upsert({ pollCreationMessageV3: { name: "Enquete" } }, "pollCreationMessageV3");
    const conv = (await listConversations(gestor, { filter: "all" }))[0];
    const d = await getConversation(gestor, conv.id);
    expect(d.messages.map((m) => m.media_type)).toEqual(["image", "unsupported:pollCreationMessageV3"]);
    expect(d.messages[0].body).toBe("print do boleto");
    expect(d.messages[0].media_state).toBe("pending");
    expect(d.messages[1].body).toContain("mensagem não suportada");
    expect(d.messages.some((m) => (m.body ?? "").includes("secretEncrypted"))).toBe(false);
    const job = await withScope(SYSTEM, (db) => db.maybeOne<{ payload: { ref: { raw?: { message: Record<string, unknown> } } } }>(
      `select payload from jobs where type = 'whatsapp.media' order by id desc limit 1`));
    expect(job?.payload.ref.raw?.message).toHaveProperty("imageMessage");
  });
});
