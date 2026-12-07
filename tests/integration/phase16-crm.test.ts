import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { closePool } from "@/server/db";
import { createCompany } from "@/server/services/companies";
import { createContact } from "@/server/services/contacts";
import {
  createOpportunity, deletePipeline, deleteStage, getBoard, loseOpportunity, moveOpportunity, saveStage, savePipeline, setCardFields,
  setCrmAutomation, updateOpportunity, winOpportunity,
} from "@/server/services/crm";
import {
  addActivity, crmAgenda, crmDashboard, crmFilterOptions, crmKpis, crmList, dealDetail, deleteFilter, listSavedFilters, saveFilter,
  scheduleFollowUp, setTaskDone,
} from "@/server/services/crm-workspace";
import { markNotificationsRead, myNotifications, runCrmAutomations } from "@/server/services/crm-automations";
import { AppError } from "@/server/errors";
import type { AuthContext } from "@/server/auth/core";
import { ADMIN, loginAs } from "./helpers";

const owner = async <T>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };
const err = async (p: Promise<unknown>) => p.then(() => null, (e) => e as AppError);
let gestor: AuthContext, v1: AuthContext, v2: AuthContext, outro: AuthContext;
const ids: Record<string, string> = {};

beforeAll(async () => {
  const admin = await loginAs(ADMIN.username, ADMIN.password);
  await createCompany(admin, { name: "CRM v2", users: [
    { name: "Gestora CRM", username: "gestor.crm2", password: "gestorsenha", role: "company_admin" },
    { name: "Ana CRM", username: "v1.crm2", password: "v1senha123", role: "seller" },
    { name: "Beto CRM", username: "v2.crm2", password: "v2senha123", role: "seller" }] });
  await createCompany(admin, { name: "Outra CRM v2", users: [{ name: "Outro", username: "outro.crm2", password: "outrosenha", role: "company_admin" }] });
  [gestor, v1, v2, outro] = await Promise.all([loginAs("gestor.crm2", "gestorsenha"), loginAs("v1.crm2", "v1senha123"), loginAs("v2.crm2", "v2senha123"), loginAs("outro.crm2", "outrosenha")]);
  for (const [k, name, org, phone, ownerCtx] of [["a", "Clínica Alfa", "Alfa Ltda", "91 98111-0001", v1], ["b", "Padaria Beta", "Beta ME", "91 98111-0002", v2], ["c", "Oficina Gama", "Gama SA", "91 98111-0003", v1]] as const)
    ids[k] = (await createContact(gestor, { name, organization: org, phone, ownerUserId: ownerCtx.user.id })).id;
});
afterAll(async () => { await closePool(); });

describe("CRM Comercial v2", () => {
  it("novas empresas recebem o funil com 8 etapas coloridas", async () => {
    const b = await getBoard(gestor);
    expect(b.stages.map((s) => s.name)).toEqual(["Novo lead", "Primeiro contato", "Em atendimento", "Lead qualificado", "Proposta enviada", "Em negociação", "Venda realizada", "Venda perdida"]);
    expect(b.stages[0].color).toBe("#94A3B8");
    expect(b.cardFields.length).toBeGreaterThan(5);
  });

  it("cria negociações com produto e prioridade; histórico registra a criação", async () => {
    ids.oa = (await createOpportunity(v1, { contactId: ids.a, title: "Manutenção", value: "1.200,00", product: "Manutenção preventiva", priority: "high" })).id;
    ids.ob = (await createOpportunity(gestor, { contactId: ids.b, value: "800", product: "Instalação", ownerUserId: v2.user.id })).id;
    ids.oc = (await createOpportunity(v1, { contactId: ids.c, value: "300", product: "Instalação" })).id;
    const d = await dealDetail(v1, ids.oa);
    expect(d.deal).toMatchObject({ product: "Manutenção preventiva", priority: "high", value: "1200.00", health: "new", owner_name: "Ana CRM" });
    expect(d.activities.map((a) => a.type)).toEqual(["created"]);
    expect((await err(dealDetail(v2, ids.oa)))?.code).toBe("NOT_FOUND"); // vendedor não vê negociação de outro
  });

  it("filtros: busca, vendedor, produto, prioridade, empresa e etapa; vendedor só vê as próprias", async () => {
    expect((await getBoard(gestor, { produto: "instala" })).cards.map((c) => c.id).sort()).toEqual([ids.ob, ids.oc].sort());
    expect((await getBoard(gestor, { prioridade: "high" })).cards.map((c) => c.id)).toEqual([ids.oa]);
    expect((await getBoard(gestor, { vendedor: v2.user.id })).cards.map((c) => c.id)).toEqual([ids.ob]);
    expect((await getBoard(gestor, { empresa: "gama" })).cards.map((c) => c.id)).toEqual([ids.oc]);
    expect((await getBoard(gestor, { q: "98111-0002" })).cards.map((c) => c.id)).toEqual([ids.ob]);
    expect((await getBoard(v1, { vendedor: v2.user.id })).cards.map((c) => c.id).sort()).toEqual([ids.oa, ids.oc].sort()); // filtro de vendedor ignorado para vendedor
    expect((await getBoard(outro)).cards).toEqual([]);
  });

  it("movimentação registra histórico e zera o tempo na etapa; atividades atualizam a situação do atendimento", async () => {
    const st = (await getBoard(v1)).stages;
    await moveOpportunity(v1, ids.oa, st[1].id);
    await addActivity(v1, ids.oa, { type: "note", body: "Cliente pediu orçamento por e-mail." });
    await addActivity(v1, ids.oa, { type: "call", body: "Ligação de 5 minutos" });
    const d = await dealDetail(v1, ids.oa);
    expect(d.activities.map((a) => a.type)).toEqual(["call", "note", "stage", "created"]);
    expect(d.activities.find((a) => a.type === "stage")!.title).toBe('Movida de "Novo lead" para "Primeiro contato"');
    expect(d.deal.health).toBe("ok");
    expect(new Date(d.deal.stage_entered_at).getTime()).toBeGreaterThan(Date.now() - 60000);
  });

  it("retorno agendado: amarelo perto do vencimento, vermelho quando atrasa; aparece na Agenda", async () => {
    await scheduleFollowUp(v1, ids.oa, new Date(Date.now() + 3 * 3600e3).toISOString(), "Ligar para confirmar");
    expect((await dealDetail(v1, ids.oa)).deal.health).toBe("due");
    await owner((db) => db.query(`update opportunities set next_follow_up_at = now() - interval '2 hours' where id = $1`, [ids.oa]));
    expect((await dealDetail(v1, ids.oa)).deal.health).toBe("late");
    expect((await getBoard(gestor, { atrasados: "1" })).cards.map((c) => c.id)).toEqual([ids.oa]);
    const ag = await crmAgenda(v1, {});
    expect(ag.some((x) => x.kind === "followup" && x.opportunity_id === ids.oa)).toBe(true);
  });

  it("tarefas e propostas comerciais; tarefa concluída", async () => {
    const t = await addActivity(v1, ids.oc, { type: "task", title: "Enviar catálogo", dueAt: new Date(Date.now() + 86400e3).toISOString() });
    await addActivity(v1, ids.oc, { type: "proposal", title: "Proposta 001", amount: "450,00", body: "Instalação de 2 aparelhos" });
    expect((await err(addActivity(v1, ids.oc, { type: "proposal", title: "Sem valor" })))?.code).toBe("VALIDATION");
    expect((await crmAgenda(v1, {})).find((x) => x.id === t.id)).toMatchObject({ kind: "task", done: false });
    await setTaskDone(v1, t.id, true);
    expect((await crmAgenda(v1, {})).find((x) => x.id === t.id)?.done).toBe(true);
    expect((await err(setTaskDone(v2, t.id, false)))?.code).toBe("NOT_FOUND");
  });

  it("prazo máximo da etapa deixa a negociação atrasada (vermelho)", async () => {
    const st = (await getBoard(gestor)).stages[0];
    await saveStage(gestor, { name: st.name, color: st.color, slaHours: 1 }, st.id);
    await owner((db) => db.query(`update opportunities set stage_entered_at = now() - interval '2 hours', last_activity_at = now() where id = $1`, [ids.ob]));
    expect((await dealDetail(gestor, ids.ob)).deal.health).toBe("late");
    expect((await err(saveStage(v1, { name: "X", slaHours: 2 }, st.id)))?.code).toBe("FORBIDDEN");
  });

  it("indicadores do painel respeitam os filtros", async () => {
    await winOpportunity(v1, ids.oc, { amount: "500" });
    await loseOpportunity(v2, ids.ob, "Preço");
    const k = await crmKpis(gestor, {});
    expect(k).toMatchObject({ total: 3, open: 1, won: 1, lost: 1, revenue: "500.00", conversion: 50, new_today: 3 });
    expect((await crmKpis(gestor, { vendedor: v2.user.id }))).toMatchObject({ total: 1, lost: 1, won: 0 });
    expect((await crmKpis(v2, {})).total).toBe(1);
    const d = await dealDetail(v1, ids.oc);
    expect(d.activities[0]).toMatchObject({ type: "won", amount: "500.00" });
  });

  it("lista com ordenação e situação; dashboard gerencial com dados reais", async () => {
    const l = await crmList(gestor, {}, "valor");
    expect(l.map((x) => x.id)).toEqual([ids.oa, ids.ob, ids.oc]);
    const dash = await crmDashboard(gestor, {});
    expect(dash.funnel.find((s) => s.name === "Venda realizada")!.count).toBe(1);
    expect(dash.losses).toEqual([{ reason: "Preço", count: 1, value: "800.00" }]);
    expect(dash.close).toMatchObject({ won: 1, lost: 1, revenue: "500.00" });
    expect(Number(dash.forecast.open_value)).toBe(1200);
    expect(Number(dash.forecast.weighted)).toBeGreaterThan(0);
    expect(dash.sellers.map((s) => s.name)).toContain("Ana CRM");
    expect(dash.daily.length).toBeGreaterThan(0);
    expect(dash.monthly).toHaveLength(12);
    expect(dash.bottlenecks.length).toBe(6);
    const sellerDash = await crmDashboard(v1, {});
    expect(sellerDash.funnel.reduce((a, s) => a + s.count, 0)).toBe(2); // só as próprias
  });

  it("excluir etapa com negociações exige destino e move as negociações", async () => {
    const st = (await getBoard(gestor)).stages;
    const extra = await saveStage(gestor, { name: "Visita técnica", color: "#0EA5E9", slaHours: 48 });
    await moveOpportunity(v1, ids.oa, extra.id);
    expect((await err(deleteStage(gestor, extra.id)))?.message).toMatch(/Escolha para qual etapa/);
    await deleteStage(gestor, extra.id, st[2].id);
    expect((await dealDetail(v1, ids.oa)).deal.stage_name).toBe("Em atendimento");
  });

  it("vários funis, campos do cartão e regras de automação (administrador)", async () => {
    const p = await savePipeline(gestor, "Pós-venda");
    const b = await getBoard(gestor, { funil: p.id });
    expect(b.pipeline.name).toBe("Pós-venda"); expect(b.stages).toHaveLength(8); expect(b.pipelines.map((x) => x.name)).toEqual(["Funil comercial", "Pós-venda"]);
    await setCardFields(gestor, p.id, ["phone", "value", "inexistente"]);
    expect((await getBoard(gestor, { funil: p.id })).cardFields).toEqual(["phone", "value"]);
    const o = await createOpportunity(gestor, { contactId: ids.a, pipelineId: p.id, value: "100" });
    expect((await err(deletePipeline(gestor, p.id)))?.code).toBe("CONFLICT");
    await owner((db) => db.query(`delete from opportunities where id = $1`, [o.id]));
    await deletePipeline(gestor, p.id);
    expect((await err(savePipeline(v1, "Meu funil")))?.code).toBe("FORBIDDEN");
    await setCrmAutomation(gestor, { newLeadMinutes: 15, staleDays: 3 });
    expect((await getBoard(gestor)).automation).toMatchObject({ newLeadMinutes: 15, staleDays: 3, notifyManager: true });
    expect((await err(setCrmAutomation(v1, { staleDays: 9 })))?.code).toBe("FORBIDDEN");
  });

  it("negociações paradas, filtros salvos por usuário e opções de filtro", async () => {
    await owner((db) => db.query(`update opportunities set last_activity_at = now() - interval '10 days', stage_entered_at = now() - interval '10 days' where id = $1`, [ids.oa]));
    await owner((db) => db.query(`delete from messages where contact_id = $1`, [ids.a]));
    expect((await getBoard(gestor, { parados: "1" })).cards.map((c) => c.id)).toEqual([ids.oa]);
    await saveFilter(v1, "Minhas atrasadas", { atrasados: "1", prioridade: "high" });
    const mine = await listSavedFilters(v1);
    expect(mine.map((x) => x.name)).toEqual(["Minhas atrasadas"]);
    expect(await listSavedFilters(v2)).toEqual([]);
    await deleteFilter(v1, mine[0].id);
    const opts = await crmFilterOptions(gestor, (await getBoard(gestor)).pipeline.id);
    expect(opts.products.sort()).toEqual(["Instalação", "Manutenção preventiva"]);
    expect(opts.sellers.map((s) => s.name)).toContain("Beto CRM");
    expect((await crmFilterOptions(v1, (await getBoard(v1)).pipeline.id)).sellers).toEqual([]);
  });

  it("automações: lead sem atendimento, retorno atrasado, negociação parada, prazo da etapa e gargalo para o gestor, sem repetir", async () => {
    // três negociações novas, antigas e sem atendimento, do vendedor v1
    const extra: string[] = [];
    for (const n of [4, 5, 6]) {
      const c = (await createContact(gestor, { name: `Lead Auto ${n}`, phone: `91 98111-000${n}`, ownerUserId: v1.user.id })).id;
      extra.push((await createOpportunity(v1, { contactId: c, value: "100" })).id);
    }
    const st0 = (await getBoard(gestor)).stages[0];
    await owner((db) => db.query(`update opportunities set created_at = now() - interval '3 hours', stage_entered_at = now() - interval '3 hours', last_activity_at = null where id = any($1)`, [extra]));
    await owner((db) => db.query(`update opportunities set next_follow_up_at = now() - interval '1 hour' where id = $1`, [extra[0]]));
    const r1 = await runCrmAutomations();
    expect(r1.created).toBeGreaterThan(0);
    const mine = await myNotifications(v1);
    const kinds = (id: string) => mine.items.filter((n) => n.link === `/crm?deal=${id}`).map((n) => n.kind).sort();
    expect(kinds(extra[0])).toEqual(["new_lead", "overdue", "sla"]);       // prazo de 1 h da 1ª etapa (configurado acima)
    expect(kinds(ids.oa)).toEqual(["overdue", "stale"]);                    // retorno vencido + parada há 10 dias (testes anteriores)
    expect((await myNotifications(v2)).items.some((n) => extra.some((id) => n.link === `/crm?deal=${id}`))).toBe(false); // outro vendedor não recebe
    expect(mine.items.some((n) => n.title === "Negociação parada: Lead Auto 4")).toBe(false); // 3 h < 3 dias
    const g = await myNotifications(gestor);
    expect(g.items.some((n) => n.kind === "bottleneck" && n.title === `Gargalo em "${st0.name}"`)).toBe(true);
    expect(g.items.some((n) => n.title === "3 leads sem atendimento" || /leads sem atendimento/.test(n.title))).toBe(true);
    expect((await myNotifications(outro)).items).toEqual([]);
    const r2 = await runCrmAutomations();
    expect(r2.created).toBe(0); // nada repetido
    expect(mine.unread).toBeGreaterThan(0);
    await markNotificationsRead(v1);
    expect((await myNotifications(v1)).unread).toBe(0);
    expect((await myNotifications(v1, mine.last)).items).toEqual([]);
  });

  it("alterar responsável registra no histórico; vendedor não altera", async () => {
    await updateOpportunity(gestor, ids.oa, { ownerUserId: v2.user.id });
    expect((await dealDetail(v2, ids.oa)).activities[0]).toMatchObject({ type: "owner", title: "Responsável alterado para Beto CRM" });
    expect((await err(updateOpportunity(v2, ids.oa, { ownerUserId: v1.user.id })))?.code).toBe("FORBIDDEN");
  });
});
