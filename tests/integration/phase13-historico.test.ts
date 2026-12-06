import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { closePool, withScope, SYSTEM } from "@/server/db";
import { createCompany } from "@/server/services/companies";
import { getConversation, listConversations } from "@/server/services/conversations";
import { processEvolutionWebhook } from "@/server/webhooks/evolution";
import type { AuthContext } from "@/server/auth/core";
import { ADMIN, loginAs } from "./helpers";

const owner = async <T>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };
let gestor: AuthContext, companyId: string;
const instance = "mv-hist-teste";
const t0 = Math.floor(Date.now() / 1000) - 10 * 86400; // conversas de 10 dias atrás
const msg = (id: string, jid: string, fromMe: boolean, text: string, dt: number, pushName?: string) =>
  ({ key: { remoteJid: jid, fromMe, id }, pushName, message: { conversation: text }, messageType: "conversation", messageTimestamp: t0 + dt });
const historico = () => processEvolutionWebhook({ event: "messages.set", instance, data: [
  msg("H1", "5591933330001@s.whatsapp.net", false, "Bom dia, qual o preço da manutenção?", 0, "Clínica Sol"),
  msg("H2", "5591933330001@s.whatsapp.net", true, "Bom dia! A partir de R$ 180.", 60, "Minha Empresa"),
  msg("H3", "5591933330001@s.whatsapp.net", false, "Pode vir quinta?", 120, "Clínica Sol"),
  msg("H4", "5591933330002@s.whatsapp.net", false, "Vocês fazem instalação?", 30, "Padaria Lua"),
  msg("H5", "120363000000000000@g.us", false, "mensagem de grupo", 40, "Grupo"),
] });

beforeAll(async () => {
  const admin = await loginAs(ADMIN.username, ADMIN.password);
  companyId = (await createCompany(admin, { name: "Histórico WhatsApp", users: [
    { name: "Gestor Hist", username: "gestor.hist", password: "gestorsenha", role: "company_admin" },
    { name: "Vend Hist", username: "v1.hist", password: "v1senha123", role: "seller" }] })).id;
  gestor = await loginAs("gestor.hist", "gestorsenha");
  await owner(async (db) => {
    await db.query("begin"); await db.query("select set_config('app.system','on',true)");
    await db.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, status, phone_number)
      values ($1,'evolution','qr','Comercial',$2,'connected','+559130009999')`, [companyId, instance]);
    await db.query("commit");
  });
});
afterAll(async () => { await closePool(); });

describe("Importação das conversas que já estavam no WhatsApp", () => {
  it("conversas recentes chegam ao conectar o número e aparecem na central", async () => {
    await historico();
    const list = await listConversations(gestor);
    expect(list.map((c) => c.contact_name).sort()).toEqual(["Clínica Sol", "Padaria Lua"]); // grupo ignorado
    const sol = list.find((c) => c.contact_name === "Clínica Sol")!;
    expect(sol.last_message_preview).toBeTruthy();
    expect(sol.unread_count).toBe(0); // histórico não gera "não lidas"
    const d = await getConversation(gestor, sol.id);
    expect(d.messages.map((m) => [m.direction, m.body])).toEqual([
      ["inbound", "Bom dia, qual o preço da manutenção?"], ["outbound", "Bom dia! A partir de R$ 180."], ["inbound", "Pode vir quinta?"]]);
    expect(new Date(d.messages[0].created_at).getTime()).toBe((t0) * 1000); // horário original preservado
  });

  it("importação repetida não duplica e não aciona IA nem distribuição", async () => {
    await historico();
    const n = await withScope(SYSTEM, (db) => db.one<{ msgs: number; jobs: number; assigned: number }>(
      `select (select count(*)::int from messages where company_id = $1) as msgs,
              (select count(*)::int from jobs where company_id = $1 and type = 'ai.reply') as jobs,
              (select count(*)::int from conversations where company_id = $1 and assigned_user_id is not null) as assigned`, [companyId]));
    expect(n).toEqual({ msgs: 4, jobs: 0, assigned: 0 });
  });

  it("quando o cliente escreve de novo, o lead é distribuído ao vendedor", async () => {
    await processEvolutionWebhook({ event: "messages.upsert", instance, data: msg("N1", "5591933330002@s.whatsapp.net", false, "Ainda tem horário?", 10 * 86400, "Padaria Lua") });
    const r = await withScope(SYSTEM, (db) => db.one<{ name: string | null }>(
      `select u.name from conversations cv join contacts ct on ct.id = cv.contact_id left join users u on u.id = cv.assigned_user_id where cv.company_id = $1 and ct.phone_e164 = '+5591933330002'`, [companyId]));
    expect(r.name).toBe("Vend Hist");
  });
});
