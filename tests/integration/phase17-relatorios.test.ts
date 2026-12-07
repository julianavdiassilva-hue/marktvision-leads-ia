import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closePool, SYSTEM, withScope } from "@/server/db";
import { createCompany } from "@/server/services/companies";
import { createContact } from "@/server/services/contacts";
import { saveCampaign } from "@/server/services/campaigns";
import { periodOf } from "@/server/services/team";
import { buildReport, reportCsv } from "@/server/services/reports";
import { localDate } from "@/lib/tz";
import type { AuthContext } from "@/server/auth/core";
import { ADMIN, loginAs } from "./helpers";

let gestor: AuthContext, ana: AuthContext, outro: AuthContext;
const P = periodOf({ periodo: "7d" });
const tot = (r: { totals?: Record<string, unknown> | null }) => r.totals as Record<string, number>;

beforeAll(async () => {
  const admin = await loginAs(ADMIN.username, ADMIN.password);
  await createCompany(admin, { name: "Relatórios F17", users: [
    { name: "Gestor F17", username: "gestor.f17", password: "gestorsenha", role: "company_admin" },
    { name: "Ana F17", username: "ana.f17", password: "anasenha12", role: "seller" },
    { name: "Beto F17", username: "beto.f17", password: "betosenha1", role: "seller" }] });
  await createCompany(admin, { name: "Outra F17", users: [{ name: "Outro F17", username: "outro.f17", password: "outrosenha", role: "company_admin" }] });
  [gestor, ana, outro] = await Promise.all([loginAs("gestor.f17", "gestorsenha"), loginAs("ana.f17", "anasenha12"), loginAs("outro.f17", "outrosenha")]);
  const beto = await loginAs("beto.f17", "betosenha1");
  const c1 = await createContact(gestor, { name: "Disparo Sem Resposta", phone: "91 98200-0001" });
  const c2 = await createContact(gestor, { name: "Disparo Respondeu", phone: "91 98200-0002" });
  const c3 = await createContact(gestor, { name: "Espontâneo Hoje", phone: "91 98200-0003" });
  const c4 = await createContact(gestor, { name: "Espontâneo Ontem", phone: "91 98200-0004" });
  const camp = await saveCampaign(gestor, { name: "Campanha F17", contactIds: [c1.id, c2.id] });
  const cid = gestor.company!.id;
  await withScope(SYSTEM, async (db) => {
    const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString();
    await db.exec(`update campaign_contacts set status = 'delivered', sent_at = $2, delivered_at = $2 where campaign_id = $1`, [camp.id, ago(120)]);
    await db.exec(`update campaign_contacts set status = 'replied', replied_at = $3 where campaign_id = $1 and contact_id = $2`, [camp.id, c2.id, ago(60)]);
    const conv = async (contact: string, user: string) => (await db.one<{ id: string }>(
      `insert into conversations (company_id, contact_id, assigned_user_id) values ($1,$2,$3) returning id`, [cid, contact, user])).id;
    const cv1 = await conv(c1.id, ana.user.id), cv2 = await conv(c2.id, ana.user.id), cv3 = await conv(c3.id, beto.user.id), cv4 = await conv(c4.id, ana.user.id);
    const msg = (cv: string, contact: string, dir: string, sender: string, at: string, extra: { user?: string; campaign?: string } = {}) => db.exec(
      `insert into messages (company_id, conversation_id, contact_id, direction, sender_type, sender_user_id, campaign_id, body, status, created_at)
       values ($1,$2,$3,$4,$5,$6,$7,'x',$8,$9)`, [cid, cv, contact, dir, sender, extra.user ?? null, extra.campaign ?? null, dir === "inbound" ? "received" : "delivered", at]);
    await msg(cv1, c1.id, "outbound", "campaign", ago(120), { campaign: camp.id });
    await msg(cv2, c2.id, "outbound", "campaign", ago(120), { campaign: camp.id });
    await msg(cv2, c2.id, "inbound", "contact", ago(60));
    await msg(cv2, c2.id, "outbound", "user", ago(50), { user: ana.user.id });
    await msg(cv3, c3.id, "inbound", "contact", ago(30));
    await msg(cv4, c4.id, "inbound", "contact", ago(1440));
    await msg(cv4, c4.id, "outbound", "ai", ago(1430));
    const assign = (cv: string, contact: string, user: string, at: string) => db.exec(
      `insert into lead_assignments (company_id, conversation_id, contact_id, user_id, reason, created_at) values ($1,$2,$3,$4,'auto',$5)`, [cid, cv, contact, user, at]);
    await assign(cv2, c2.id, ana.user.id, ago(60));
    await assign(cv3, c3.id, beto.user.id, ago(30));
    await assign(cv4, c4.id, ana.user.id, ago(1440));
  });
});
afterAll(async () => { await closePool(); });

describe("Relatórios detalhados", () => {
  it("período rápido usa o horário local", () => {
    expect(periodOf({ periodo: "hoje" })).toEqual({ from: localDate(), to: localDate() });
    const mp = periodOf({ periodo: "mes_passado" });
    expect(mp.from.endsWith("-01")).toBe(true);
    expect(mp.to < localDate().slice(0, 8) + "01").toBe(true);
    expect(periodOf({ de: "2026-03-10", ate: "2026-03-01" })).toEqual({ from: "2026-03-01", to: "2026-03-10" });
  });

  it("leads que chegaram: do disparo x mensagem normal, respondidos e tempo da 1ª resposta", async () => {
    const r = await buildReport(gestor, "leads", P);
    expect(r.rows).toHaveLength(7);
    expect(tot(r)).toMatchObject({ leads: 3, from_campaign: 1, organic: 2, answered: 2, unanswered: 1, avg_first_min: 10 });
    expect(r.chart?.points).toHaveLength(7);
    const m = await buildReport(gestor, "leads", { ...P, groupBy: "mes" });
    expect(tot(m).leads).toBe(3);
    expect(String(m.rows[0].periodo)).toMatch(/\/\d{4}$/);
    // vendedora vê só os próprios leads
    expect(tot(await buildReport(ana, "leads", P)).leads).toBe(2);
  });

  it("disparos: enviados, entregues, responderam e taxa de resposta", async () => {
    const r = await buildReport(gestor, "disparos", { ...P, groupBy: "semana" });
    expect(tot(r)).toMatchObject({ sent: 2, delivered: 2, replied: 1, rate: 50 });
    const list = await buildReport(gestor, "respostas", P);
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).toMatchObject({ contact: "Disparo Respondeu", seller: "Ana F17", minutes: 60, campaign: expect.stringContaining("Campanha F17") });
  });

  it("mensagens: total geral, por disparo/vendedor/IA e recebidas do disparo x normais", async () => {
    const r = await buildReport(gestor, "mensagens", P);
    expect(tot(r)).toMatchObject({ total: 7, sent: 4, by_campaign: 2, by_user: 1, by_ai: 1, received: 3, received_campaign: 1, received_normal: 2, clients: 3 });
    expect(reportCsv(r)).toContain("Total;7;4;2;1;1");
  });

  it("vendedor por dia e desempenho com nível", async () => {
    const r = await buildReport(gestor, "vendedores", P);
    const ana2 = r.rows.filter((x) => x.name === "Ana F17");
    expect(ana2.reduce((a, x) => a + Number(x.leads), 0)).toBe(2);
    expect(ana2.reduce((a, x) => a + Number(x.attended), 0)).toBe(1);
    expect(ana2.reduce((a, x) => a + Number(x.pending), 0)).toBe(1);
    expect(r.rows.filter((x) => x.name === "Beto F17").reduce((a, x) => a + Number(x.pending), 0)).toBe(1);
    expect((await buildReport(ana, "vendedores", P)).rows.every((x) => x.name === "Ana F17")).toBe(true);
    const d = await buildReport(gestor, "atendimento", P);
    expect(d.columns.map((c) => c.key)).toEqual(expect.arrayContaining(["score", "level", "attendance"]));
    expect(d.rows.every((x) => typeof x.level === "string")).toBe(true);
  });

  it("visão geral, funil e isolamento entre empresas", async () => {
    const r = await buildReport(gestor, "resumo", P);
    expect(r.rows.find((x) => x.indicator === "Clientes que responderam ao disparo")?.value).toBe("1");
    expect(r.rows.find((x) => x.indicator === "Total de mensagens")?.value).toBe("7");
    expect((await buildReport(gestor, "funil", P)).rows.length).toBe(8);
    expect(tot(await buildReport(outro, "leads", P)).leads).toBe(0);
    expect(tot(await buildReport(outro, "mensagens", P)).total).toBe(0);
    expect((await buildReport(outro, "respostas", P)).rows).toHaveLength(0);
  });
});
