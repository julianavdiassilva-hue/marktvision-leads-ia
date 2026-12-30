import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { closePool } from "@/server/db";
import { createCompany } from "@/server/services/companies";
import { saveAiSettings, testAgent } from "@/server/services/ai-agent";
import { addExample, aiResults, anonymize, getLearning, saveLearningPrefs, startLearning, updateExample } from "@/server/services/ai-learning";
import { processEvolutionWebhook } from "@/server/webhooks/evolution";
import { runWorkerOnce } from "@/server/jobs/worker";
import type { AuthContext } from "@/server/auth/core";
import { ADMIN, loginAs } from "./helpers";

// provedor de IA e Evolution simulados SOMENTE no teste
const aiCalls: { system: string; messages: { role: string; content: string }[] }[] = [];
let nextAi: unknown = { reply: "Oi!", qualified: false, handoff: false };
const sent: { path: string; body: Record<string, unknown> }[] = [];
let seq = 0;
const fake = () => vi.fn(async (url: string, init?: RequestInit) => {
  const u = new URL(url); const body = init?.body ? JSON.parse(String(init.body)) : {};
  if (u.pathname.endsWith("/chat/completions")) {
    aiCalls.push({ system: body.messages[0].content, messages: body.messages.slice(1) });
    return new Response(JSON.stringify({ choices: [{ message: { content: typeof nextAi === "string" ? nextAi : JSON.stringify(nextAi) } }] }), { status: 200 });
  }
  sent.push({ path: u.pathname, body });
  return new Response(JSON.stringify({ key: { id: `F28-OUT${++seq}` } }), { status: 200 });
});
const owner = async <T>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };

let gestor: AuthContext, vend: AuthContext, outro: AuthContext; let companyId: string;
const instance = "mv-f28-ia";
let n = 0;
const inbound = (text: string, phone = "5591955550001", name = "Maria Souza") =>
  processEvolutionWebhook({ event: "messages.upsert", instance, data: { key: { remoteJid: `${phone}@s.whatsapp.net`, fromMe: false, id: `F28IN${++n}` }, pushName: name, message: { conversation: text } } });

beforeAll(async () => {
  const admin = await loginAs(ADMIN.username, ADMIN.password);
  companyId = (await createCompany(admin, { name: "Escola F28", users: [
    { name: "Gestora F28", username: "gestor.f28", password: "gestorsenha", role: "company_admin" },
    { name: "Kelly Vendas", username: "vend.f28", password: "vendsenha1", role: "seller" }] })).id;
  await createCompany(admin, { name: "Outra F28", users: [{ name: "Outro", username: "outro.f28", password: "outrosenha", role: "company_admin" }] });
  [gestor, vend, outro] = await Promise.all([loginAs("gestor.f28", "gestorsenha"), loginAs("vend.f28", "vendsenha1"), loginAs("outro.f28", "outrosenha")]);
  await owner(async (db) => {
    await db.query("begin"); await db.query("select set_config('app.system','on',true)");
    await db.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, status, phone_number) values ($1,'evolution','qr','Atendimento',$2,'connected','+559130008888')`, [companyId, instance]);
    await db.query("commit");
  });
  process.env.EVOLUTION_API_URL = "http://evolution.local"; process.env.EVOLUTION_API_KEY = "k";
  vi.stubGlobal("fetch", fake());
  // conversa real: cliente pergunta, vendedora responde, cliente volta e compra
  await inbound("Boa tarde, quanto custa a matrícula do 6º ano? meu cel 91 98888-7777");
  await owner(async (db) => {
    await db.query("begin"); await db.query("select set_config('app.system','on',true)");
    const c = (await db.query(`select cv.id, cv.contact_id from conversations cv where cv.company_id = $1 limit 1`, [companyId])).rows[0];
    await db.query(`insert into messages (company_id, conversation_id, contact_id, direction, sender_type, sender_user_id, body, status, created_at)
                    values ($1,$2,$3,'outbound','user',$4,'Oi Maria! Tudo bem? Aqui é a Kelly 😊 Temos condição especial este mês, posso te explicar rapidinho?','read', now() + interval '1 minute')`,
      [companyId, c.id, c.contact_id, vend.user.id]);
    await db.query(`insert into messages (company_id, conversation_id, contact_id, direction, sender_type, body, status, created_at)
                    values ($1,$2,$3,'inbound','contact','pode sim, me explica','received', now() + interval '2 minutes')`, [companyId, c.id, c.contact_id]);
    await db.query(`insert into messages (company_id, conversation_id, contact_id, direction, sender_type, sender_user_id, body, status, created_at)
                    values ($1,$2,$3,'outbound','user',$4,'Perfeito! Escreve pra mim kelly@escola.com.br se preferir. A matrícula sai em 3x sem juros e você garante a vaga hoje.','read', now() + interval '3 minutes')`,
      [companyId, c.id, c.contact_id, vend.user.id]);
    await db.query(`insert into messages (company_id, conversation_id, contact_id, direction, sender_type, body, status, created_at)
                    values ($1,$2,$3,'inbound','contact','fechado!','received', now() + interval '4 minutes')`, [companyId, c.id, c.contact_id]);
    await db.query(`insert into sales (company_id, contact_id, seller_user_id, amount) values ($1,$2,$3,1500)`, [companyId, c.contact_id, vend.user.id]);
    await db.query("commit");
  });
});
beforeEach(() => {
  vi.stubGlobal("fetch", fake()); aiCalls.length = 0; sent.length = 0;
  delete process.env.ANTHROPIC_API_KEY; process.env.AI_PROVIDER = "openai_compat"; process.env.AI_BASE_URL = "http://ia.local/v1"; process.env.AI_MODEL = "modelo-teste";
});
afterAll(async () => { vi.unstubAllGlobals(); delete process.env.AI_PROVIDER; delete process.env.AI_BASE_URL; delete process.env.AI_MODEL; await closePool(); });

describe("Agente de IA que aprende com os vendedores", () => {
  it("anonimiza telefones, e-mails, documentos e nomes", () => {
    const t = anonymize("Oi Maria, sou a Kelly. Meu cel 91 98888-7777, e-mail kelly@x.com, CPF 123.456.789-00", { client: ["Maria Souza"], seller: ["Kelly Vendas"] });
    expect(t).toBe("Oi [cliente], sou a [vendedor]. Meu cel [telefone], e-mail [e-mail], CPF [documento]");
  });

  it("estuda as conversas: guarda exemplos sem dados pessoais (venda pesa mais) e escreve o guia", async () => {
    await expect(startLearning(vend, { days: 90 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    nextAi = "JEITO DE FALAR\nInformal e próximo, mensagens curtas.";
    await startLearning(gestor, { days: 90 });
    await expect(startLearning(gestor, { days: 90 })).rejects.toMatchObject({ code: "VALIDATION" });
    await runWorkerOnce();
    const l = await getLearning(gestor);
    expect(l.learning_status).toBe("done");
    expect(l.learned_playbook).toContain("JEITO DE FALAR");
    expect(l.learning_stats).toMatchObject({ saved: 2, sales: 2, sellers: 1, playbook: "ok" });
    const all = l.examples.map((e) => `${e.situation} ${e.reply}`).join(" ");
    expect(all).not.toMatch(/98888|kelly@|Maria|Kelly/);
    expect(all).toContain("[cliente]");
    expect(l.examples[0]).toMatchObject({ source: "learned", outcome: "sale", seller_name: "Kelly Vendas" });
    // o que vai para a IA escrever o guia também está sem dados pessoais
    expect(aiCalls[0].messages[0].content).toContain("(VENDA)");
    expect(aiCalls[0].messages[0].content).not.toMatch(/98888|kelly@|Maria/);
    // outra empresa não vê nada
    expect((await getLearning(outro)).examples).toHaveLength(0);
  });

  it("no atendimento usa estilo natural, guia, exemplos parecidos e o contexto; pode mandar duas mensagens", async () => {
    await addExample(gestor, { situation: "achei caro", reply: "Entendo! Posso te mostrar o parcelamento?" });
    nextAi = { reply: "Oi! Tudo bem?", reply_parts: ["Oi! Tudo bem? 😊", "Me conta pra qual série é a matrícula?"], qualified: false, handoff: false };
    const d = await testAgent(gestor, [{ role: "user", content: "quanto custa a matrícula? achei caro no ano passado" }]);
    expect(d.reply_parts).toEqual(["Oi! Tudo bem? 😊", "Me conta pra qual série é a matrícula?"]);
    const sys = aiCalls[0].system;
    expect(sys).toContain("JEITO DE CONVERSAR");
    expect(sys).toContain("GUIA DE COMUNICAÇÃO DA EQUIPE");
    expect(sys).toContain("Posso te mostrar o parcelamento?");
    expect(sys).toMatch(/NÃO copie valores/);
    expect(sys).toMatch(/seja honesto/);

    // desligar o modo natural e o aprendizado: volta ao comportamento anterior
    await saveLearningPrefs(gestor, { playbook: "Guia editado", humanStyle: false, useLearning: false });
    aiCalls.length = 0;
    const d2 = await testAgent(gestor, [{ role: "user", content: "oi" }]);
    expect(d2.reply).toBe("Oi! Tudo bem?");
    expect(aiCalls[0].system).not.toContain("JEITO DE CONVERSAR");
    expect(aiCalls[0].system).not.toContain("GUIA DE COMUNICAÇÃO");
    await saveLearningPrefs(gestor, { playbook: "Guia editado", humanStyle: true, useLearning: true });
  });

  it("no WhatsApp envia as duas mensagens e informa o contexto do cliente", async () => {
    await saveAiSettings(gestor, { enabled: true, agentName: "Lia", autoReplyNew: true, hoursEnabled: false } as never);
    nextAi = { reply: "x", reply_parts: ["Boa tarde, João!", "Pra qual série você procura?"], qualified: false, handoff: false };
    await inbound("oi, vi o anúncio de vocês", "5591955550002", "João Pedro");
    await owner((db) => db.query(`update jobs set run_at = now() where type = 'ai.reply' and status = 'pending'`));
    await runWorkerOnce();
    const texts = sent.filter((s) => s.path.includes("/message/sendText/")).map((s) => s.body.text);
    expect(texts).toEqual(["Boa tarde, João!", "Pra qual série você procura?"]);
    expect(aiCalls[0].system).toContain("Primeiro nome: João");
    expect(aiCalls[0].system).toContain("Primeiro contato com a empresa.");
  }, 20_000);

  it("exemplos: desligar, excluir; resultados com números reais", async () => {
    const ex = (await getLearning(gestor)).examples.find((e) => e.source === "manual")!;
    await updateExample(gestor, ex.id, "disable");
    expect((await getLearning(gestor)).examples.find((e) => e.id === ex.id)!.enabled).toBe(false);
    await expect(updateExample(outro, ex.id, "delete")).rejects.toBeTruthy();
    await updateExample(gestor, ex.id, "delete");
    expect((await getLearning(gestor)).examples.some((e) => e.id === ex.id)).toBe(false);
    const r = await aiResults(gestor, 30);
    expect(r.ai_conversations).toBe(1);
    expect(r.ai_messages).toBe(2);
    expect(r.human_conversations).toBe(1);
    expect(r.human_sales).toBe(1);
    await expect(aiResults(vend, 30)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
