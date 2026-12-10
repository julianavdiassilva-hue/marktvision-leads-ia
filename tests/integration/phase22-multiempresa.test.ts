import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closePool } from "@/server/db";
import { resolveSession, switchCompany, type AuthContext } from "@/server/auth/core";
import { createCompany } from "@/server/services/companies";
import { createContact, listContacts } from "@/server/services/contacts";
import { createUser, linkUserCompany, listUserCompanies, resetPassword, unlinkUserCompany, updateUser } from "@/server/services/users";
import { ADMIN, loginAs, tokenOf } from "./helpers";

let admin: AuthContext, adminA: AuthContext;
let a: string, b: string, c: string, multiId: string;
const PASS = "multisenha1";

beforeAll(async () => {
  admin = await loginAs(ADMIN.username, ADMIN.password);
  a = (await createCompany(admin, { name: "Multi Alfa", users: [{ name: "Admin Alfa", username: "admin.alfa.multi", password: "alfasenha1", role: "company_admin" }] })).id;
  b = (await createCompany(admin, { name: "Multi Beta" })).id;
  c = (await createCompany(admin, { name: "Multi Gama" })).id;
  multiId = (await createUser(admin, { name: "Dono Três Empresas", username: "dono.multi", password: PASS, role: "company_admin", companyId: a })).id;
  adminA = await loginAs("admin.alfa.multi", "alfasenha1");
});
afterAll(async () => { await closePool(); });

describe("Um login, várias empresas", () => {
  it("administrador geral adiciona outras empresas ao mesmo login (sem criar outro usuário)", async () => {
    expect(await linkUserCompany(admin, multiId, { companyId: b, role: "company_admin" })).toEqual({ added: true });
    expect(await linkUserCompany(admin, multiId, { companyId: c, role: "seller" })).toEqual({ added: true });
    const rows = await listUserCompanies(admin, multiId);
    expect(rows.filter((r) => r.is_active).map((r) => [r.company_name, r.role]).sort()).toEqual([
      ["Multi Alfa", "company_admin"], ["Multi Beta", "company_admin"], ["Multi Gama", "seller"]]);
    // trocar o perfil numa empresa
    expect(await linkUserCompany(admin, multiId, { companyId: c, role: "company_admin" })).toEqual({ added: false });
    // login repetido orienta a usar "Adicionar empresa"
    await expect(createUser(admin, { name: "X", username: "dono.multi", password: PASS, role: "seller", companyId: b }))
      .rejects.toMatchObject({ message: expect.stringContaining("Adicionar empresa") });
  });

  it("somente o administrador geral vincula ou retira empresas", async () => {
    await expect(linkUserCompany(adminA, multiId, { companyId: a, role: "seller" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(unlinkUserCompany(adminA, multiId, b)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(listUserCompanies(adminA, multiId)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("entra uma vez e troca de empresa sem sair; os dados de cada empresa ficam separados", async () => {
    const me = await loginAs("dono.multi", PASS);
    expect(me.memberships.map((m) => m.companyName).sort()).toEqual(["Multi Alfa", "Multi Beta", "Multi Gama"]);
    expect(me.company?.name).toBe("Multi Alfa");
    await createContact(me, { name: "Cliente da Alfa", phone: "91 97777-0001" });

    await switchCompany(me, b);
    const inB = (await resolveSession(tokenOf(me)))!;
    expect(inB.company?.name).toBe("Multi Beta");
    expect(inB.role).toBe("company_admin");
    expect((await listContacts(inB)).rows.map((r) => r.name)).toEqual([]); // nada da Alfa aparece na Beta
    await createContact(inB, { name: "Cliente da Beta", phone: "91 97777-0002" });

    await switchCompany(inB, a);
    const back = (await resolveSession(tokenOf(me)))!;
    expect((await listContacts(back)).rows.map((r) => r.name)).toEqual(["Cliente da Alfa"]);

    // empresa que não é dele: recusado
    const other = (await createCompany(admin, { name: "Multi Fora" })).id;
    await expect(switchCompany(back, other)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("próximo login abre na última empresa escolhida", async () => {
    const me = await loginAs("dono.multi", PASS);
    await switchCompany(me, c);
    const again = await loginAs("dono.multi", PASS);
    expect(again.company?.name).toBe("Multi Gama");
  });

  it("administrador de UMA empresa não altera login nem senha de quem tem acesso a outras empresas", async () => {
    await expect(resetPassword(adminA, multiId, "outrasenha9")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(updateUser(adminA, multiId, { name: "Dono Três Empresas", username: "roubado.multi" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    // perfil dentro da própria empresa continua podendo ser ajustado pelo admin dela
    await updateUser(adminA, multiId, { name: "Dono Três Empresas", username: "dono.multi", role: "seller" });
    expect((await listUserCompanies(admin, multiId)).find((r) => r.company_id === a)?.role).toBe("seller");
    // a Marktvision pode
    await resetPassword(admin, multiId, PASS);
  });

  it("retirar acesso a uma empresa: some da lista e a sessão passa para outra empresa dele; a última não pode ser retirada", async () => {
    const me = await loginAs("dono.multi", PASS);
    await switchCompany(me, b);
    await unlinkUserCompany(admin, multiId, b);
    const now = (await resolveSession(tokenOf(me)))!;
    expect(now).not.toBeNull();
    expect(now.company?.name).not.toBe("Multi Beta");
    expect(now.memberships.map((m) => m.companyName)).not.toContain("Multi Beta");
    await expect(switchCompany(now, b)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await unlinkUserCompany(admin, multiId, c);
    await expect(unlinkUserCompany(admin, multiId, a)).rejects.toMatchObject({ message: expect.stringContaining("única empresa") });
    // reativar devolve o acesso
    expect(await linkUserCompany(admin, multiId, { companyId: b, role: "company_admin" })).toEqual({ added: true });
  });
});
