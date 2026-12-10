import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { closePool } from "@/server/db";
import { createCompany } from "@/server/services/companies";
import { getConversation, listConversations } from "@/server/services/conversations";
import { getPaidTrafficRules, savePaidTrafficPhrases } from "@/server/services/tags";
import { adReferral, processEvolutionWebhook } from "@/server/webhooks/evolution";
import type { AuthContext } from "@/server/auth/core";
import { ADMIN, loginAs } from "./helpers";

const owner = async <T>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };
let gestor: AuthContext, vend: AuthContext, outro: AuthContext;
const instance = "mv-trafego-teste";
let n = 0;
const receive = (phone: string, message: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  processEvolutionWebhook({ event: "messages.upsert", instance, data: { key: { remoteJid: `${phone}@s.whatsapp.net`, fromMe: false, id: `TP${++n}` }, pushName: `Lead ${phone.slice(-4)}`, message, messageTimestamp: Math.floor(Date.now() / 1000), ...extra } });
const tagsOf = async (phone: string) => (await owner((db) => db.query(`select t.name from contact_tags ct join tags t on t.id = ct.tag_id join contacts c on c.id = ct.contact_id where c.phone_e164 = $1`, ["+" + phone]))).rows.map((r) => r.name);

beforeAll(async () => {
  const admin = await loginAs(ADMIN.username, ADMIN.password);
  const companyId = (await createCompany(admin, { name: "Tráfego F21", users: [
    { name: "Gestora Tp", username: "gestor.tp", password: "gestorsenha", role: "company_admin" },
    { name: "Vend Tp", username: "vend.tp", password: "vendsenha1", role: "seller" }] })).id;
  await createCompany(admin, { name: "Outra Tp", users: [{ name: "Outro Tp", username: "outro.tp", password: "outrosenha", role: "company_admin" }] });
  [gestor, vend, outro] = await Promise.all([loginAs("gestor.tp", "gestorsenha"), loginAs("vend.tp", "vendsenha1"), loginAs("outro.tp", "outrosenha")]);
  await owner(async (db) => {
    await db.query("begin"); await db.query("select set_config('app.system','on',true)");
    await db.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, status, phone_number)
      values ($1,'evolution','qr','Comercial',$2,'connected','+559130008888')`, [companyId, instance]);
    await db.query("commit");
  });
});
afterAll(async () => { await closePool(); });

describe("Etiqueta automática LEAD TRÁFEGO PAGO", () => {
  it("lead de anúncio do Facebook/Instagram (clique para o WhatsApp) recebe a etiqueta sozinho", async () => {
    await receive("5591955001001", { extendedTextMessage: { text: "Oi, vi o anúncio", contextInfo: { externalAdReply: { title: "Vestibular 2027", sourceType: "ad", sourceId: "120210", sourceUrl: "https://fb.me/abc" } } } });
    expect(await tagsOf("5591955001001")).toEqual(["LEAD TRÁFEGO PAGO"]);
    // formato do servidor Evolution com contextInfo no nível da mensagem e só a origem da conversão
    expect(adReferral({ contextInfo: { conversionSource: "FB_Ads", entryPointConversionSource: "ctwa_ad" } })).toMatchObject({ source_type: "ad" });
    await receive("5591955001002", { conversation: "Bom dia" }, { contextInfo: { entryPointConversionSource: "ctwa_ad" } });
    expect(await tagsOf("5591955001002")).toEqual(["LEAD TRÁFEGO PAGO"]);
    // evento no histórico do contato, com o título do anúncio
    const ev = await owner((db) => db.query(`select data from domain_events where type = 'contact.paid_traffic' order by id limit 1`));
    expect(ev.rows[0].data).toMatchObject({ via: "ad", headline: "Vestibular 2027" });
  });

  it("mensagem comum (sem anúncio nem frase) não recebe a etiqueta; mensagem com botões mostra o texto", async () => {
    await receive("5591955001003", { conversation: "Olá, gostaria de saber mais sobre os cursos disponíveis." });
    expect(await tagsOf("5591955001003")).toEqual([]);
    await receive("5591955001004", { interactiveMessage: { header: { title: "Promoção" }, body: { text: "Matrículas abertas" } } });
    const conv = (await listConversations(gestor, { filter: "all" })).find((c) => c.phone_e164 === "+5591955001004")!;
    expect((await getConversation(gestor, conv.id)).messages[0].body).toBe("Promoção\nMatrículas abertas");
  });

  it("frases da mensagem pronta do anúncio: só o administrador cadastra; ao salvar, etiqueta quem chegou nos últimos 30 dias", async () => {
    await expect(savePaidTrafficPhrases(vend, ["gostaria de saber mais"])).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(savePaidTrafficPhrases(gestor, ["oi"])).rejects.toMatchObject({ code: "VALIDATION" });
    const r = await savePaidTrafficPhrases(gestor, ["GOSTARIA de saber mais sobre os CURSOS disponiveis"]); // sem acento e em maiúsculas: mesma frase
    expect(r.applied).toBe(1);
    expect(await tagsOf("5591955001003")).toEqual(["LEAD TRÁFEGO PAGO"]);
    expect(await getPaidTrafficRules(gestor)).toMatchObject({ phrases: ["GOSTARIA de saber mais sobre os CURSOS disponiveis"], tagged: 3 });
    // novos leads com a frase já chegam etiquetados
    await receive("5591955001005", { conversation: "Olá! Gostaria de saber mais sobre os cursos disponíveis 😊" });
    expect(await tagsOf("5591955001005")).toEqual(["LEAD TRÁFEGO PAGO"]);
    // outra empresa não tem as frases nem a etiqueta
    expect(await getPaidTrafficRules(outro)).toEqual({ phrases: [], tagged: 0 });
  });
});
