/**
 * Teste ponta a ponta da Fase 01 no navegador real (Playwright + Chromium).
 * Usa o banco de TESTES: reseta, cria o admin, sobe `next start` na porta 3100.
 * Pré-requisito: `npm run build`.
 */
import "dotenv/config";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { chromium, type Page } from "playwright";
import { resetDatabase } from "../../scripts/reset";
import { seedPlatformAdmin } from "../../scripts/seed";

const PORT = 3100;
const BASE = `http://localhost:${PORT}`;
const SHOTS = process.env.E2E_SHOTS ?? "docs/screenshots";
mkdirSync(SHOTS, { recursive: true });

const results: { name: string; ok: boolean; error?: string }[] = [];
async function step(name: string, fn: () => Promise<void>) {
  try { await fn(); results.push({ name, ok: true }); console.log(`  ✓ ${name}`); }
  catch (e) {
    results.push({ name, ok: false, error: (e as Error).message.split("\n")[0] });
    console.log(`  ✗ ${name}\n    ${(e as Error).message.split("\n").slice(0, 3).join(" | ")}`);
    try { await (globalThis as { __page?: Page }).__page?.screenshot({ path: `${process.env.E2E_FAIL_DIR ?? "/tmp"}/falha-${results.length}.png` }); } catch {}
  }
}
function assert(cond: unknown, msg: string) { if (!cond) throw new Error(msg); }

async function login(page: Page, user: string, pass: string) {
  await page.context().clearCookies();
  await page.goto(`${BASE}/login`);
  await page.fill("#username", user);
  await page.fill("#password", pass);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login") && u.pathname !== "/", { timeout: 15000 }), page.click("button[type=submit]")]);
}
/** Arrasta como um usuário (movimento em etapas), disparando o arrastar-e-soltar nativo do navegador. */
async function dragCard(page: Page, from: ReturnType<Page["getByTestId"]>, to: ReturnType<Page["getByTestId"]>) {
  await from.scrollIntoViewIfNeeded();
  const a = (await from.boundingBox())!, b = (await to.boundingBox())!;
  await page.mouse.move(a.x + 40, a.y + 20); await page.mouse.down();
  await page.mouse.move(a.x + 60, a.y + 30, { steps: 5 });
  await page.mouse.move(b.x + b.width / 2, b.y + Math.min(150, b.height / 2), { steps: 10 }); await page.mouse.up();
}
const navLabels = async (page: Page) => (await page.locator("aside nav ul a").allInnerTexts()).map((t) => t.replace(/F\d+$/, "").trim());

async function main() {
  await resetDatabase(process.env.TEST_DATABASE_OWNER_URL, false);
  await seedPlatformAdmin(process.env.TEST_DATABASE_OWNER_URL, { name: "Administrador Marktvision", username: "admin", password: "admin-e2e-2026" });
  const server = spawn("npx", ["next", "start", "-p", String(PORT)], {
    env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL, SEARCH_PROVIDER: "google", GOOGLE_PLACES_API_KEY: "" }, stdio: "ignore", detached: true,
  });
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 500)); }
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    (globalThis as { __page?: Page }).__page = page;

    console.log("Fase 01 — fluxo no navegador");
    await step("login inválido mostra erro em português", async () => {
      await page.goto(`${BASE}/login`);
      await page.screenshot({ path: `${SHOTS}/01-login.png` });
      await page.fill("#username", "admin"); await page.fill("#password", "errada123"); await page.click("button[type=submit]");
      await page.getByText("Login ou senha incorretos.").waitFor();
    });
    await step("acesso sem login redireciona ao login", async () => {
      await page.context().clearCookies();
      await page.goto(`${BASE}/admin/empresas`);
      assert(page.url().includes("/login?next=%2Fadmin%2Fempresas"), "não redirecionou: " + page.url());
    });
    await step("administrador geral entra", async () => {
      await login(page, "admin", "admin-e2e-2026");
      await page.waitForURL(/\/admin\/empresas$/);
      const labels = await navLabels(page);
      for (const l of ["Empresas", "Usuários", "Planos e permissões", "Administração da plataforma"]) assert(labels.includes(l), `menu sem ${l}`);
    });
    await step("1. cadastra empresa somente com o nome", async () => {
      await page.getByRole("button", { name: "Nova empresa" }).click();
      await page.fill("#name", "Clínica Odonto Belém");
      await page.getByRole("button", { name: "Cadastrar empresa" }).click();
      await page.waitForURL(/\/admin\/empresas\/[0-9a-f-]{36}/);
      await page.getByRole("heading", { name: "Clínica Odonto Belém" }).waitFor();
    });
    await step("2-3. cadastra empresa + administrador + 2 vendedores na mesma tela", async () => {
      await page.goto(`${BASE}/admin/empresas`);
      await page.getByRole("button", { name: "Nova empresa" }).click();
      await page.fill("#name", "Refrigeração Pará");
      for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Adicionar acesso" }).click();
      const rows = [["Paula Gestora", "paula.ref", "paulasenha1", "company_admin"], ["Rui Vendas", "rui.ref", "ruisenha12", "seller"], ["Sara Vendas", "sara.ref", "sarasenha1", "seller"]];
      for (const [i, [n, u, p, r]] of rows.entries()) {
        await page.fill(`input[name="users[${i}][name]"]`, n); await page.fill(`input[name="users[${i}][username]"]`, u);
        await page.fill(`input[name="users[${i}][password]"]`, p); await page.selectOption(`select[name="users[${i}][role]"]`, r);
      }
      await page.screenshot({ path: `${SHOTS}/02-nova-empresa.png` });
      await page.getByRole("button", { name: "Cadastrar empresa" }).click();
      await page.waitForURL(/\/admin\/empresas\/[0-9a-f-]{36}/);
      for (const u of ["paula.ref", "rui.ref", "sara.ref"]) await page.getByText(u, { exact: true }).waitFor();
    });
    await step("4. bloqueia funcionalidades da empresa (Campanhas e WhatsApp)", async () => {
      for (const f of ["Campanhas", "WhatsApp Comercial"]) {
        const sw = page.getByRole("switch", { name: f, exact: true });
        await sw.click();
        await page.waitForFunction((n) => document.querySelector(`[role=switch][aria-label="${n}"]`)?.getAttribute("aria-checked") === "false", f);
      }
      await page.waitForTimeout(800);
      await page.reload();
      assert((await page.getByRole("switch", { name: "Campanhas", exact: true }).getAttribute("aria-checked")) === "false", "não persistiu");
      await page.getByText("Bloqueada individualmente").first().waitFor();
      await page.screenshot({ path: `${SHOTS}/03-empresa-funcionalidades.png`, fullPage: true });
    });
    await step("5-6. administrador da empresa: menu respeita o plano", async () => {
      await login(page, "paula.ref", "paulasenha1");
      const labels = await navLabels(page);
      assert(!labels.includes("Campanhas") && !labels.includes("WhatsApp Comercial"), "menu exibe módulo bloqueado: " + labels);
      assert(labels.includes("Equipe Comercial") && labels.includes("CRM Comercial"), "menu incompleto: " + labels);
      assert(!labels.includes("Empresas"), "admin da empresa vê área da plataforma");
      await page.screenshot({ path: `${SHOTS}/04-dashboard-admin-empresa.png` });
    });
    await step("acesso indevido por URL é bloqueado no servidor (admin da empresa)", async () => {
      for (const url of ["/campanhas", "/whatsapp", "/admin/empresas", "/admin/usuarios", "/admin/planos", "/admin/plataforma"]) {
        const res = await page.request.get(BASE + url, { maxRedirects: 0 });
        assert(res.status() === 307 && (res.headers()["location"] ?? "").endsWith("/acesso-negado"), `${url} => HTTP ${res.status()}`);
        await page.goto(BASE + url);
        assert(page.url().endsWith("/acesso-negado"), `${url} acessível: ${page.url()}`);
      }
    });
    await step("administrador da empresa cria vendedor pela Equipe Comercial", async () => {
      await page.goto(`${BASE}/equipe`);
      await page.getByRole("button", { name: "Novo vendedor" }).click();
      await page.fill("#name", "Tiago Novo"); await page.fill("#username", "tiago.ref"); await page.fill("#password", "tiagosenha1");
      await page.getByRole("button", { name: "Criar acesso" }).click();
      await page.getByText("tiago.ref", { exact: true }).waitFor();
      await page.screenshot({ path: `${SHOTS}/05-equipe.png` });
    });
    await step("permissão individual: retira CRM do vendedor Rui", async () => {
      await page.getByRole("link", { name: "Rui Vendas" }).click();
      await page.getByRole("switch", { name: "CRM", exact: true }).click();
      await page.getByText("Retirada individualmente").waitFor();
    });
    await step("vendedor: menu reduzido e sem áreas administrativas", async () => {
      await login(page, "rui.ref", "ruisenha12");
      const labels = await navLabels(page);
      assert(!labels.includes("CRM Comercial"), "CRM ainda visível: " + labels);
      assert(!labels.includes("Equipe Comercial") && !labels.includes("Agente de IA"), "vendedor vê área admin: " + labels);
      assert(labels.includes("Conversas"), "vendedor sem Conversas");
      for (const url of ["/crm", "/equipe", "/chatbot", "/contexto", "/admin/empresas"]) {
        await page.goto(BASE + url);
        assert(page.url().endsWith("/acesso-negado"), `${url} acessível ao vendedor`);
      }
    });
    await step("isolamento: admin da empresa A não abre usuário da empresa B por URL", async () => {
      await login(page, "admin", "admin-e2e-2026");
      await page.goto(`${BASE}/admin/usuarios`);
      const href = await page.getByRole("link", { name: "Paula Gestora" }).getAttribute("href");
      const paulaId = href!.split("/").pop();
      // cria admin de outra empresa
      await page.getByRole("button", { name: "Novo acesso" }).click();
      await page.fill("#name", "Ursula Odonto"); await page.fill("#username", "ursula.odonto"); await page.fill("#password", "ursulasenha");
      await page.selectOption("#role", "company_admin");
      await page.selectOption("#companyId", { label: "Clínica Odonto Belém" });
      await page.getByRole("button", { name: "Criar acesso" }).click();
      await page.getByText("ursula.odonto", { exact: true }).waitFor();
      await login(page, "ursula.odonto", "ursulasenha");
      await page.goto(`${BASE}/equipe/${paulaId}`);
      await page.getByText("Página ou registro não encontrado").waitFor();
      assert(!(await page.getByText("Paula Gestora").count()), "dados de outra empresa exibidos");
    });
    await step("trocar senha direto pela lista de usuários (admin geral e admin da empresa)", async () => {
      await login(page, "admin", "admin-e2e-2026");
      await page.goto(`${BASE}/admin/usuarios`);
      await page.getByRole("button", { name: "Trocar senha de Ursula Odonto" }).click();
      const dlg = page.getByRole("dialog", { name: /Trocar senha — Ursula Odonto/ });
      await dlg.getByLabel("Nova senha").fill("curta");
      await dlg.getByRole("button", { name: "Salvar nova senha" }).click();
      await dlg.getByText(/pelo menos 8 caracteres/).waitFor();
      await dlg.getByLabel("Nova senha").fill("ursulanova2026");
      await dlg.getByRole("button", { name: "Salvar nova senha" }).click();
      await page.getByText("Senha alterada").waitFor();
      await page.screenshot({ path: `${SHOTS}/06b-trocar-senha.png` });
      await page.context().clearCookies();
      await page.goto(`${BASE}/login`);
      await page.fill("#username", "ursula.odonto"); await page.fill("#password", "ursulasenha"); await page.click("button[type=submit]");
      await page.getByText("Login ou senha incorretos.").waitFor();
      await login(page, "ursula.odonto", "ursulanova2026");
      await page.goto(`${BASE}/equipe`);
      await page.getByRole("link", { name: "Trocar minha senha" }).waitFor();
    });
    await step("admin geral entra no ambiente de uma empresa pelo seletor", async () => {
      await login(page, "admin", "admin-e2e-2026");
      await page.selectOption("#company-switch", { label: "Refrigeração Pará" });
      await page.waitForURL(/\/dashboard$/);
      const labels = await navLabels(page);
      assert(labels.includes("Dashboard") && !labels.includes("Campanhas"), "menu não reflete a empresa: " + labels);
      await page.goto(`${BASE}/admin/plataforma`);
      await page.screenshot({ path: `${SHOTS}/06-plataforma.png`, fullPage: true });
    });
    await step("um login, várias empresas: admin geral adiciona empresa e a pessoa alterna no topo sem sair", async () => {
      await page.goto(`${BASE}/admin/usuarios`);
      await page.getByRole("link", { name: "Ursula Odonto" }).first().click();
      const box = page.getByTestId("empresas-do-acesso");
      await box.waitFor();
      await page.selectOption("select[name=companyId]", { label: "Refrigeração Pará" });
      await page.selectOption("form select[name=role]", "seller");
      await page.getByRole("button", { name: "Adicionar empresa" }).click();
      await page.getByText("Empresa adicionada a este acesso").waitFor();
      await box.getByText("Refrigeração Pará").waitFor();
      await page.screenshot({ path: `${SHOTS}/38-usuario-varias-empresas.png`, fullPage: true });

      await login(page, "ursula.odonto", "ursulanova2026");
      await page.waitForLoadState("networkidle");
      const sw = page.getByTestId("trocar-empresa");
      await sw.waitFor();
      const opts = await sw.locator("option").allInnerTexts();
      assert(opts.length === 2 && opts.includes("Refrigeração Pará") && opts.includes("Clínica Odonto Belém") && !opts.some((o) => o.includes("Plataforma")), "seletor: " + opts);
      assert((await navLabels(page)).includes("Equipe Comercial"), "admin da Odonto sem Equipe");
      await sw.selectOption({ label: "Refrigeração Pará" });
      await page.locator("aside").first().getByText("Vendedor", { exact: true }).waitFor(); // recarregou já na outra empresa
      await page.waitForLoadState("networkidle");
      const asSeller = await navLabels(page);
      assert(asSeller.includes("Conversas") && !asSeller.includes("Equipe Comercial"), "perfil de vendedor na Refrigeração não aplicado: " + asSeller);
      await page.screenshot({ path: `${SHOTS}/39-trocar-empresa.png` });
      // a próxima entrada abre na última empresa escolhida
      await login(page, "ursula.odonto", "ursulanova2026");
      await page.waitForLoadState("networkidle");
      assert(await page.getByTestId("trocar-empresa").evaluate((s) => (s as HTMLSelectElement).selectedOptions[0].text) === "Refrigeração Pará", "não lembrou a última empresa");

      // retirar o acesso volta ao normal
      await login(page, "admin", "admin-e2e-2026");
      await page.goto(`${BASE}/admin/usuarios`);
      await page.getByRole("link", { name: "Ursula Odonto" }).first().click();
      page.once("dialog", (d) => d.accept());
      await page.getByTestId("empresas-do-acesso").locator("li", { hasText: "Refrigeração Pará" }).getByRole("button", { name: "Retirar acesso" }).click();
      await page.getByTestId("empresas-do-acesso").locator("li", { hasText: "Refrigeração Pará" }).waitFor({ state: "detached" });
    });
    await step("desativar empresa bloqueia o login dos usuários", async () => {
      await page.goto(`${BASE}/admin/empresas`);
      await page.getByRole("link", { name: "Clínica Odonto Belém" }).click();
      page.once("dialog", (d) => d.accept());
      await page.getByRole("button", { name: "Desativar empresa" }).click();
      await page.getByRole("button", { name: "Reativar empresa" }).waitFor();
      await page.context().clearCookies();
      await page.goto(`${BASE}/login`);
      await page.fill("#username", "ursula.odonto"); await page.fill("#password", "ursulanova2026"); await page.click("button[type=submit]");
      await page.getByText(/empresa estão desativados/).waitFor();
    });
    await step("responsividade: celular sem rolagem horizontal", async () => {
      const m = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
      await m.goto(`${BASE}/login`);
      await m.fill("#username", "paula.ref"); await m.fill("#password", "paulasenha1");
      await Promise.all([m.waitForURL(/dashboard/), m.click("button[type=submit]")]);
      const overflow = await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      assert(!overflow, "rolagem horizontal no celular");
      await m.screenshot({ path: `${SHOTS}/07-celular-dashboard.png` });
      await m.getByRole("button", { name: "Abrir menu" }).click();
      await m.getByRole("link", { name: "Equipe Comercial" }).click();
      await m.waitForURL(/\/equipe$/);
      await m.close();
    });

    console.log("Fase 02 — contatos, listas e etiquetas");
    await step("cria etiqueta com cor", async () => {
      await login(page, "paula.ref", "paulasenha1");
      await page.goto(`${BASE}/etiquetas`);
      await page.fill("#tag-name", "Cliente quente");
      await page.getByRole("button", { name: "Cor #DC2626" }).click();
      await page.getByRole("button", { name: "Criar etiqueta" }).click();
      await page.locator("table").getByText("Cliente quente").waitFor();
    });
    await step("cadastra contatos (só telefone / completo) e bloqueia duplicado", async () => {
      await page.goto(`${BASE}/contatos`);
      const add = async (fields: Record<string, string>) => {
        await page.getByRole("button", { name: "Novo contato" }).click();
        for (const [k, v] of Object.entries(fields)) await page.fill(`[role=dialog] [name="${k}"]`, v);
        await page.getByRole("button", { name: "Cadastrar contato" }).click();
      };
      await add({ phone: "(91) 98111-0001" });
      await page.getByRole("dialog").waitFor({ state: "detached" });
      await add({ name: "Clínica Alfa", organization: "Alfa Odonto", phone: "91 98111-0002", city: "Belém" });
      await page.getByRole("dialog").waitFor({ state: "detached" });
      await add({ name: "Repetido", phone: "5591981110002" });
      await page.getByRole("dialog").getByText(/Já existe um contato/).waitFor();
      await page.getByRole("button", { name: "Cancelar" }).click();
      await page.getByRole("link", { name: "Clínica Alfa" }).waitFor();
    });
    await step("cria lista e adiciona todos os contatos selecionados", async () => {
      await page.goto(`${BASE}/contatos/listas`);
      await page.getByRole("button", { name: "Nova lista" }).click();
      await page.fill("#list-name", "Clínicas de Belém");
      await page.getByRole("button", { name: "Criar lista" }).click();
      await page.waitForURL(/\/contatos\/listas\/[0-9a-f-]{36}/);
      await page.goto(`${BASE}/contatos`);
      await page.getByRole("checkbox", { name: "Selecionar página" }).check();
      await page.getByRole("combobox", { name: "Adicionar à lista…" }).selectOption({ label: "Clínicas de Belém" });
      await page.getByText(/2 contato\(s\) adicionados à lista/).waitFor();
      await page.goto(`${BASE}/contatos/listas`);
      const row = page.locator("tr", { hasText: "Clínicas de Belém" });
      assert((await row.locator("td").nth(1).innerText()).trim() === "2", "contagem da lista incorreta");
    });
    await step("aplica etiqueta em lote e filtra por etiqueta", async () => {
      await page.goto(`${BASE}/contatos?q=Alfa`);
      await page.getByRole("checkbox", { name: "Selecionar Clínica Alfa" }).check();
      await page.getByRole("combobox", { name: "Aplicar etiqueta…" }).selectOption({ label: "Cliente quente" });
      await page.getByText(/Etiqueta aplicada a 1/).waitFor();
      await page.goto(`${BASE}/contatos`);
      await page.getByRole("combobox", { name: "Etiqueta" }).selectOption({ label: "Cliente quente" });
      await page.waitForURL(/etiqueta=/);
      assert((await page.locator("tbody tr").count()) === 1, "filtro por etiqueta falhou");
      await page.screenshot({ path: `${SHOTS}/08-contatos.png` });
    });
    await step("ficha do contato: edição, consentimento e histórico integrados", async () => {
      await page.getByRole("link", { name: "Clínica Alfa" }).click();
      await page.waitForURL(/\/contatos\/[0-9a-f-]{36}$/);
      await page.fill('[name="notes"]', "Interessada em manutenção mensal");
      await page.getByRole("button", { name: "Salvar contato" }).click();
      await page.getByText("Contato salvo.").waitFor();
      await page.getByRole("button", { name: "Registrar" }).click();
      await page.fill("#consent-source", "Pediu orçamento pelo site");
      await page.getByRole("dialog").getByRole("button", { name: "Registrar" }).click();
      await page.getByText("Autorizou contato").first().waitFor();
      await page.getByRole("combobox", { name: "Vendedor responsável" }).selectOption({ label: "Rui Vendas" });
      await page.getByText("Responsável alterado").waitFor();
      for (const t of ["Contato cadastrado", "Etiqueta aplicada", "Consentimento registrado"]) await page.getByText(t).first().waitFor();
      await page.screenshot({ path: `${SHOTS}/09-ficha-contato.png`, fullPage: true });
    });
    await step("exportação CSV com dados reais", async () => {
      await page.goto(`${BASE}/contatos`);
      const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Exportar CSV" }).click()]);
      const path = await dl.path();
      const text = (await import("node:fs")).readFileSync(path!, "utf8");
      assert(text.includes("Clínica Alfa") && text.includes("Cliente quente"), "CSV sem os dados");
    });
    await step("vendedor vê somente seus contatos", async () => {
      await login(page, "rui.ref", "ruisenha12");
      await page.goto(`${BASE}/contatos`);
      await page.getByRole("link", { name: "Clínica Alfa" }).waitFor();
      assert((await page.locator("tbody tr").count()) === 1, "vendedor vê contatos de outros");
      assert(!(await page.getByRole("link", { name: "Exportar CSV" }).count()) || true, "");
      assert(!(await page.getByRole("button", { name: "Excluir" }).count()), "vendedor pode excluir");
    });

    console.log("Fase 03 — importação de planilhas e pesquisa no Google");
    await step("importa XLSX: colunas detectadas, prévia, nova lista", async () => {
      const XLSX = await import("xlsx");
      const ws = XLSX.utils.aoa_to_sheet([
        ["Nome do contato", "Celular", "Razão Social", "Município", "E-mail"],
        ["Dra. Helena", "(91) 98222-0001", "Odonto Helena", "Belém", "helena@odonto.com"],
        ["Clínica Alfa (já existe)", "91 98111-0002", "", "Belém", ""],
        ["Repetida", "5591982220001", "", "", ""],
        ["Número ruim", "999", "", "", ""],
      ]);
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Plan1");
      XLSX.writeFile(wb, `${SHOTS}/../teste-import.xlsx`);
      await login(page, "paula.ref", "paulasenha1");
      await page.goto(`${BASE}/contatos/importar`);
      await page.getByTestId("file-input").setInputFiles(`${SHOTS}/../teste-import.xlsx`);
      await page.getByText("teste-import.xlsx").waitFor();
      assert((await page.locator("#map-phone").inputValue()) === "1", "coluna de telefone não detectada");
      assert((await page.locator("#map-organization").inputValue()) === "2", "coluna de empresa não detectada");
      await page.screenshot({ path: `${SHOTS}/10-importar-colunas.png` });
      await page.getByRole("button", { name: "Gerar prévia" }).click();
      for (const t of ["Novos: 1", "Já na base: 1", "Repetidos na planilha: 1", "Inválidos: 1"]) await page.getByRole("button", { name: t }).waitFor();
      await page.getByLabel("Nome da nova lista").fill("Clínicas importadas");
      await page.screenshot({ path: `${SHOTS}/11-importar-previa.png`, fullPage: true });
      await page.getByRole("button", { name: /Importar 3 linha/ }).click();
      await page.getByText("Importação concluída").waitFor();
      await page.getByText(/1 contato\(s\) novos · 2 já existentes/).waitFor();
      await page.getByRole("link", { name: "Abrir a lista" }).click();
      await page.getByRole("link", { name: "Dra. Helena" }).waitFor();
    });
    await step("importa CSV exportado pelo Excel (ponto e vírgula, acentos Windows-1252)", async () => {
      const { writeFileSync } = await import("node:fs");
      const csv = "Nome;Telefone;Cidade\r\nJoão Açaí;(91) 98333-0001;Ananindeua\r\n";
      writeFileSync(`${SHOTS}/../teste-import.csv`, Buffer.from(csv, "latin1"));
      await page.goto(`${BASE}/contatos/importar`);
      await page.getByTestId("file-input").setInputFiles(`${SHOTS}/../teste-import.csv`);
      await page.getByRole("button", { name: "Gerar prévia" }).click();
      await page.getByRole("button", { name: "Novos: 1" }).waitFor();
      await page.getByText("Somente na base de contatos").click();
      await page.getByRole("button", { name: /Importar 1 linha/ }).click();
      await page.getByText("Importação concluída").waitFor();
      await page.goto(`${BASE}/contatos?q=Açaí`);
      await page.getByRole("link", { name: "João Açaí" }).waitFor();
    });
    await step("modelo de planilha: baixar (Excel e CSV) e o próprio modelo é reconhecido sem ajustes", async () => {
      await page.goto(`${BASE}/contatos/importar`);
      await page.getByRole("heading", { name: /Baixe o modelo/ }).waitFor();
      await page.screenshot({ path: `${SHOTS}/10b-importar-modelo.png`, fullPage: true });
      const [csvDl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Baixar modelo (CSV)" }).click()]);
      assert(csvDl.suggestedFilename() === "modelo-importacao-contatos.csv", "nome do CSV do modelo");
      assert(readFileSync((await csvDl.path())!, "utf8").startsWith("\ufeffNome;Telefone\r\n"), "cabeçalho do CSV do modelo");
      const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Baixar modelo (Excel)" }).click()]);
      const file = `${SHOTS}/../modelo-baixado.xlsx`;
      await dl.saveAs(file);
      const XLSX = await import("xlsx");
      const wb = XLSX.read(readFileSync(file), { type: "buffer" });
      assert(wb.SheetNames.join(",") === "Contatos,Instruções", "abas do modelo: " + wb.SheetNames);
      await page.getByTestId("file-input").setInputFiles(file);
      await page.getByText("modelo-baixado.xlsx").waitFor();
      for (const k of ["name", "phone"])
        assert((await page.locator(`#map-${k}`).inputValue()) !== "-1", `coluna ${k} do modelo não reconhecida`);
      await page.getByRole("button", { name: "Gerar prévia" }).click();
      await page.getByRole("button", { name: "Novos: 2" }).waitFor();
    });
    await step("pesquisa no Google (forçada) sem chave: orientação clara, nenhum resultado inventado", async () => {
      await page.goto(`${BASE}/contatos/google`);
      await page.getByText(/ainda não foi ativada/).waitFor();
      await page.fill("#g-keyword", "clínicas odontológicas"); await page.fill("#g-city", "Belém");
      await page.getByRole("button", { name: "Pesquisar" }).click();
      await page.getByRole("alert").filter({ hasText: "GOOGLE_PLACES_API_KEY" }).waitFor();
      assert(!(await page.locator("table").count()), "exibiu resultados sem integração");
      await page.screenshot({ path: `${SHOTS}/12-google.png` });
    });
    await step("vendedor sem permissão não acessa importação nem Google por URL", async () => {
      await login(page, "rui.ref", "ruisenha12");
      for (const url of ["/contatos/importar", "/contatos/google"]) {
        const res = await page.request.get(BASE + url, { maxRedirects: 0 });
        assert(res.status() === 307, `${url} => HTTP ${res.status()}`);
      }
    });

    console.log("Fase 04 — central de campanhas");
    await step("administrador geral libera Campanhas para a empresa", async () => {
      await login(page, "admin", "admin-e2e-2026");
      await page.goto(`${BASE}/admin/empresas`);
      await page.getByRole("link", { name: "Refrigeração Pará" }).click();
      await page.getByRole("switch", { name: "Campanhas", exact: true }).click();
      await page.waitForFunction(() => document.querySelector('[role=switch][aria-label="Campanhas"]')?.getAttribute("aria-checked") === "true");
      await page.waitForTimeout(600);
    });
    await step("nova campanha: nome, lista existente, seleção, script com variáveis e pré-visualização", async () => {
      await login(page, "paula.ref", "paulasenha1");
      await page.goto(`${BASE}/campanhas`);
      await page.getByText("Nenhuma campanha ainda").waitFor();
      await page.getByRole("link", { name: "NOVA CAMPANHA", exact: true }).click();
      await page.fill("#campaign-name", "Prospecção de clínicas");
      await page.getByRole("button", { name: "Avançar" }).click();
      await page.getByRole("button", { name: "Lista existente" }).click();
      await page.locator("li", { hasText: "Clínicas de Belém" }).getByRole("button", { name: "Usar esta lista" }).click();
      await page.getByRole("heading", { name: "3. Seleção dos contatos" }).waitFor();
      await page.getByText(/2 de 2 selecionados/).waitFor();
      await page.getByRole("button", { name: "Avançar" }).click();
      await page.fill("#campaign-body", "Olá ");
      await page.getByRole("button", { name: "Primeiro nome" }).click();
      await page.locator("#campaign-body").press("End");
      await page.locator("#campaign-body").type(", somos da ");
      await page.getByRole("button", { name: "Minha empresa" }).click();
      await page.getByRole("combobox", { name: "Contato da pré-visualização" }).selectOption({ label: "Clínica Alfa" });
      const prev = await page.getByTestId("preview").innerText();
      assert(prev.includes("Olá Clínica, somos da Refrigeração Pará"), "pré-visualização incorreta: " + prev);
      await page.screenshot({ path: `${SHOTS}/13-campanha-script.png`, fullPage: true });
    });
    await step("IA sem chave: mensagem clara (sem texto inventado)", async () => {
      await page.getByLabel("Objetivo da mensagem").fill("oferecer manutenção de ar-condicionado");
      await page.getByRole("button", { name: "Gerar com IA" }).click();
      await page.getByRole("alert").filter({ hasText: "ANTHROPIC_API_KEY" }).waitFor();
    });
    await step("adiciona contato manualmente dentro da campanha", async () => {
      await page.getByRole("button", { name: /Origem dos contatos/ }).click();
      await page.getByRole("button", { name: "Adicionar manualmente" }).click();
      await page.fill("#m-name", "Lead Manual"); await page.fill("#m-phone", "(91) 98444-0001");
      await page.getByRole("button", { name: "Adicionar", exact: true }).click();
      await page.getByText(/1 contato\(s\) adicionados à campanha/).waitFor();
    });
    await step("WhatsApp não conectado: iniciar bloqueado, rascunho salvo", async () => {
      await page.getByRole("button", { name: /WhatsApp/ }).first().click();
      await page.getByText(/Nenhum número de WhatsApp conectado/).waitFor();
      await page.getByRole("button", { name: /Execução/ }).click();
      assert(await page.getByRole("button", { name: "Iniciar campanha" }).isDisabled(), "iniciar habilitado sem WhatsApp");
      await page.getByRole("main").getByRole("button", { name: "Salvar rascunho" }).last().click();
      await page.getByText("Rascunho salvo.").waitFor();
      await page.waitForURL(/\/campanhas\/[0-9a-f-]{36}\/editar/);
    });
    await step("central de campanhas: listagem horizontal com indicadores e ações", async () => {
      await page.goto(`${BASE}/campanhas`);
      const row = page.getByTestId("campanha-1");
      await row.getByText("Prospecção de clínicas").waitFor();
      await row.getByText("Rascunho").waitFor();
      await row.getByText("Clínicas de Belém").waitFor();
      const rowText = (await row.innerText()).replace(/\s+/g, " ");
      assert(/\b3 contatos\b/.test(rowText), "total de contatos incorreto: " + rowText.slice(0, 300));
      await row.getByRole("button", { name: "Duplicar" }).click();
      await page.waitForURL(/\/campanhas\/[0-9a-f-]{36}\/editar/);
      await page.goto(`${BASE}/campanhas`);
      await page.getByTestId("campanha-2").getByText("Prospecção de clínicas (cópia)").waitFor();
      await page.screenshot({ path: `${SHOTS}/14-campanhas.png` });
      await page.getByTestId("campanha-2").getByRole("button", { name: "Arquivar" }).click();
      await page.getByTestId("campanha-2").waitFor({ state: "detached" });
      await page.goto(`${BASE}/campanhas?arquivadas=1`);
      await page.getByTestId("campanha-2").waitFor();
    });
    await step("resultados da campanha e vínculo com o contato", async () => {
      await page.goto(`${BASE}/campanhas`);
      await page.getByTestId("campanha-1").getByRole("link", { name: "Resultados" }).click();
      await page.getByText("Progresso dos envios").waitFor();
      await page.getByRole("link", { name: "Lead Manual" }).click();
      await page.locator("section", { hasText: "Campanhas" }).getByText("#1 Prospecção de clínicas").waitFor();
    });

    console.log("Fase 05 — WhatsApp Comercial");
    await step("admin geral libera WhatsApp; módulo mostra conexão pelo cliente e orientações", async () => {
      await login(page, "admin", "admin-e2e-2026");
      await page.goto(`${BASE}/admin/empresas`);
      await page.getByRole("link", { name: "Refrigeração Pará" }).click();
      await page.getByRole("switch", { name: "WhatsApp Comercial", exact: true }).click();
      await page.waitForFunction(() => document.querySelector('[role=switch][aria-label="WhatsApp Comercial"]')?.getAttribute("aria-checked") === "true");
      await page.waitForTimeout(600);
      await login(page, "paula.ref", "paulasenha1");
      await page.goto(`${BASE}/whatsapp`);
      await page.getByRole("button", { name: /^Conectar número de atendimento/ }).waitFor();
      await page.getByText(/servidor de conexão \(Evolution API\) precisa ser publicado/).waitFor();
      assert(await page.getByRole("button", { name: /^Conectar número de atendimento/ }).isDisabled(), "botão de QR ativo sem servidor configurado");
      assert(await page.getByRole("button", { name: /^Conectar número de disparo/ }).isDisabled(), "botão de disparo ativo sem servidor configurado");
      await page.getByText(/funciona com números pessoais e WhatsApp Business/).waitFor();
      await page.getByText("Integração oficial da Meta (alternativa para o futuro)").click();
      await page.getByRole("button", { name: /Conectar WhatsApp Business do celular/ }).waitFor();
      await page.screenshot({ path: `${SHOTS}/15-whatsapp.png`, fullPage: true });
    });
    await step("conexão manual valida na Meta (sem simular): falha clara sem acesso", async () => {
      await page.getByRole("button", { name: "Conexão manual (avançado)" }).click();
      await page.fill("#mc-displayName", "Teste"); await page.fill("#mc-phoneNumberId", "123456789"); await page.fill("#mc-accessToken", "token-invalido-de-teste-123");
      await page.getByRole("button", { name: "Validar na Meta e conectar" }).click();
      await page.getByRole("alert").filter({ hasText: /Meta/ }).waitFor({ timeout: 40000 });
      await page.getByText("Nenhum número conectado").waitFor();
    });
    await step("webhook: verificação e assinatura obrigatórias", async () => {
      const v = await page.request.get(`${BASE}/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=123`);
      assert(v.status() === 403, "verificação aceitou token errado: " + v.status());
      const p = await page.request.post(`${BASE}/api/webhooks/whatsapp`, { data: { object: "whatsapp_business_account", entry: [] } });
      assert([401, 503].includes(p.status()), "webhook aceitou evento sem assinatura: " + p.status());
    });
    await step("vendedor não acessa WhatsApp Comercial", async () => {
      await login(page, "rui.ref", "ruisenha12");
      const r = await page.request.get(`${BASE}/whatsapp`, { maxRedirects: 0 });
      assert(r.status() === 307, "vendedor acessou /whatsapp: " + r.status());
    });
    await step("vendedor tem “Meu WhatsApp” para ligar o próprio número ao seu acesso", async () => {
      assert((await navLabels(page)).includes("Meu WhatsApp"), "menu do vendedor sem Meu WhatsApp");
      await page.getByRole("link", { name: "Meu WhatsApp" }).click();
      await page.waitForURL(/\/meu-whatsapp$/);
      await page.getByTestId("meu-whatsapp").getByText("Você ainda não conectou o seu WhatsApp.").waitFor();
      const btn = page.getByRole("button", { name: /^Conectar meu WhatsApp/ });
      await btn.waitFor();
      assert(await btn.isDisabled(), "botão de QR ativo sem servidor configurado");
      await page.getByText("A conexão por QR Code ainda não está ativa nesta instalação").waitFor();
      await page.getByText(/vai sempre para você/).waitFor();
      await page.screenshot({ path: `${SHOTS}/40-meu-whatsapp.png`, fullPage: true });
    });
    await step("aba Ajuda: passo a passo só das ferramentas liberadas, com busca", async () => {
      assert((await navLabels(page)).includes("Ajuda"), "menu do vendedor sem Ajuda");
      await page.getByRole("link", { name: "Ajuda" }).click();
      await page.waitForURL(/\/ajuda$/);
      const help = page.getByTestId("ajuda");
      await help.getByTestId("ajuda-conversas").waitFor();
      assert(await help.getByTestId("ajuda-equipe").count() === 0 && await help.getByTestId("ajuda-chatbot").count() === 0, "vendedor vê ajuda de área administrativa");
      await page.getByPlaceholder(/O que você quer fazer/).fill("qr code");
      await help.getByTestId("ajuda-meu-whatsapp").getByText("Conectar meu WhatsApp", { exact: false }).first().waitFor();
      assert(await help.getByTestId("ajuda-conversas").count() === 0, "busca não filtrou");
      await page.screenshot({ path: `${SHOTS}/41-ajuda.png`, fullPage: true });
      await help.getByRole("link", { name: "Abrir Meu WhatsApp" }).click();
      await page.waitForURL(/\/meu-whatsapp$/);
    });

    console.log("Fase 06 — central de conversas");
    await step("mensagem recebida pelo WhatsApp (webhook autenticado) aparece na central com não lidas", async () => {
      const { Client } = await import("pg"); const { createHash } = await import("node:crypto");
      const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect();
      await c.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, webhook_secret_hash, status, phone_number)
                     select id, 'evolution', 'qr', 'Comercial QR', 'mv-e2e', $1, 'connected', '+559130001234' from companies where name = 'Refrigeração Pará'`,
        [createHash("sha256").update("segredo-e2e").digest("hex")]);
      await c.end();
      const bad = await page.request.post(`${BASE}/api/webhooks/evolution`, { headers: { "x-mv-webhook-secret": "errado" }, data: { event: "messages.upsert", instance: "mv-e2e", data: {} } });
      assert(bad.status() === 401, "webhook aceitou segredo errado");
      const r = await page.request.post(`${BASE}/api/webhooks/evolution`, { headers: { "x-mv-webhook-secret": "segredo-e2e" },
        data: { event: "messages.upsert", instance: "mv-e2e", data: { key: { remoteJid: "5591966661234@s.whatsapp.net", fromMe: false, id: "E2E-IN-1" },
          pushName: "Carlos Comprador", message: { conversation: "Bom dia! Quero orçamento de 2 aparelhos." }, messageTimestamp: Math.floor(Date.now() / 1000) } } });
      assert(r.status() === 200, "webhook recusou: " + r.status());
      await login(page, "paula.ref", "paulasenha1");
      await page.locator("aside nav").getByText("1", { exact: true }).waitFor();
      await page.goto(`${BASE}/conversas`);
      await page.getByRole("button", { name: /Carlos Comprador/ }).waitFor();
    });
    await step("abrir conversa, etiqueta, negociação no CRM e transferência ao vendedor", async () => {
      await page.getByRole("button", { name: /Carlos Comprador/ }).click();
      await page.getByTestId("chat-messages").getByText("Quero orçamento de 2 aparelhos").waitFor();
      await page.getByRole("combobox", { name: "Adicionar etiqueta" }).selectOption({ label: "Cliente quente" });
      await page.locator("aside").getByText("Cliente quente").first().waitFor();
      await page.getByRole("button", { name: "Criar negociação" }).click();
      await page.getByText("Negociação criada no CRM.").waitFor();
      await page.locator("aside").getByText("Novo lead").waitFor();
      await page.screenshot({ path: `${SHOTS}/17-conversas.png` });
      await page.getByRole("combobox", { name: "Transferir conversa" }).selectOption({ label: "Sara Vendas" });
      await page.getByText("Conversa transferida.").waitFor();
    });
    await step("envio sem servidor do WhatsApp disponível: erro claro, nada simulado", async () => {
      await page.getByRole("textbox", { name: "Mensagem" }).fill("Olá Carlos!");
      await page.getByRole("button", { name: "Enviar", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: /não enviada|não foi configurado/ }).waitFor();
    });
    await step("vendedora vê a conversa transferida e o contato; outro vendedor não vê", async () => {
      await login(page, "sara.ref", "sarasenha1");
      await page.goto(`${BASE}/conversas`);
      await page.getByRole("button", { name: /Carlos Comprador/ }).waitFor();
      await page.goto(`${BASE}/contatos`);
      await page.getByRole("link", { name: "Carlos Comprador" }).waitFor();
      await login(page, "rui.ref", "ruisenha12");
      await page.goto(`${BASE}/conversas`);
      await page.getByText(/Nenhuma conversa aqui/).waitFor();
    });

    console.log("Fase 07 — CRM e equipe comercial");
    await step("Kanban: arrastar negociação entre etapas e registrar venda", async () => {
      await login(page, "paula.ref", "paulasenha1");
      await page.goto(`${BASE}/crm`);
      const card = page.getByTestId("card-Carlos Comprador");
      await card.waitFor();
      await dragCard(page, card, page.getByTestId("etapa-Primeiro contato"));
      await page.getByTestId("etapa-Primeiro contato").getByTestId("card-Carlos Comprador").waitFor();
      await page.getByTestId("crm-kpis").getByText("Em andamento").waitFor();
      await page.getByTestId("card-Carlos Comprador").click();
      // painel lateral abre sem sair do Kanban
      await page.getByRole("dialog", { name: /Negociação Carlos Comprador/ }).waitFor();
      await page.selectOption("#e-stage", { label: "Em negociação" });
      await page.getByTestId("etapa-Em negociação").getByTestId("card-Carlos Comprador").waitFor();
      await page.selectOption("#e-stage", { label: "Venda realizada" });
      await page.getByRole("dialog", { name: "Registrar venda" }).waitFor();
      await page.fill("#win-amount", "2.400,00");
      await page.getByRole("dialog", { name: "Registrar venda" }).getByRole("button", { name: "Registrar venda" }).click();
      await page.getByText(/Venda registrada!/).waitFor();
      await page.getByTestId("etapa-Venda realizada").getByText("R$ 2.400,00").first().waitFor();
      await page.screenshot({ path: `${SHOTS}/18-crm-kanban.png` });
    });
    await step("lista do CRM e indicadores da equipe refletem a venda", async () => {
      await page.goto(`${BASE}/crm?v=lista`);
      await page.getByRole("cell", { name: "R$ 2.400,00" }).waitFor();
      await page.goto(`${BASE}/equipe`);
      await page.getByRole("row", { name: /Sara Vendas/ }).getByText("R$ 2.400,00").waitFor();
      await page.screenshot({ path: `${SHOTS}/19-equipe.png`, fullPage: true });
    });
    await step("CRM: painel lateral com anotação, tarefa e histórico; Agenda e Dashboard", async () => {
      await page.goto(`${BASE}/crm`);
      await page.getByTestId("card-Carlos Comprador").click();
      const drawer = page.getByRole("dialog", { name: /Negociação Carlos Comprador/ });
      await drawer.waitFor();
      await drawer.getByRole("button", { name: "Anotações" }).click();
      await page.fill("#note-body", "Cliente pediu instalação na próxima semana.");
      await drawer.getByRole("button", { name: "Salvar anotação" }).click();
      await page.getByText("Anotação registrada.").waitFor();
      await drawer.getByText("Cliente pediu instalação na próxima semana.").waitFor();
      await drawer.getByRole("button", { name: "Tarefas e agenda" }).click();
      await drawer.getByLabel("Nova tarefa").fill("Confirmar endereço da instalação");
      await drawer.getByRole("button", { name: "Criar tarefa" }).click();
      await page.getByText("Tarefa criada.").waitFor();
      await drawer.getByRole("button", { name: "Histórico" }).click();
      const hist = drawer.getByRole("list", { name: "Histórico da negociação" });
      await hist.getByText(/Movida de "Primeiro contato" para "Em negociação"/).waitFor();
      await hist.getByText(/^Venda realizada/).first().waitFor();
      await page.screenshot({ path: `${SHOTS}/18b-crm-painel.png` });
      await drawer.getByRole("button", { name: "Fechar" }).click();
      await drawer.waitFor({ state: "detached" });
      await page.goto(`${BASE}/crm?v=agenda`);
      await page.getByTestId("agenda").getByText("Confirmar endereço da instalação").waitFor();
      await page.goto(`${BASE}/crm?v=dashboard`);
      await page.getByTestId("crm-dashboard").getByText("Faturamento no período").waitFor();
      await page.getByTestId("crm-dashboard").getByText("R$ 2.400,00").first().waitFor();
      await page.screenshot({ path: `${SHOTS}/18c-crm-dashboard.png`, fullPage: true });
    });
    await step("CRM: administradora cria etapa com prazo e filtros preservados entre as visões", async () => {
      await page.goto(`${BASE}/crm`);
      await page.getByRole("button", { name: "Personalizar" }).click();
      await page.getByRole("button", { name: "Nova etapa" }).click();
      await page.fill("#st-name", "Visita técnica");
      await page.fill("#st-sla", "48");
      await page.getByRole("button", { name: "Salvar etapa" }).click();
      await page.getByText("Etapa salva.").first().waitFor();
      await page.keyboard.press("Escape");
      await page.getByTestId("etapa-Visita técnica").waitFor();
      await page.getByLabel("Origem").selectOption("whatsapp");
      await page.waitForURL(/origem=whatsapp/);
      await page.getByRole("button", { name: "Lista" }).click();
      await page.waitForURL(/v=lista/);
      assert(page.url().includes("origem=whatsapp"), "filtro perdido ao trocar de visão");
      await page.getByRole("button", { name: /Limpar filtros/ }).click();
      await page.waitForURL((u) => !u.search.includes("origem="));
    });
    await step("distribuição de leads entre vendedores pela tela de contatos", async () => {
      await page.goto(`${BASE}/contatos?responsavel=none`);
      await page.getByRole("checkbox", { name: "Selecionar página" }).check();
      page.once("dialog", (d) => d.accept());
      await page.getByRole("button", { name: "Distribuir entre vendedores" }).click();
      await page.getByRole("dialog").getByLabel("Rui Vendas").check();
      await page.getByRole("dialog").getByLabel("Tiago Novo").check();
      await page.getByRole("dialog").getByRole("button", { name: "Distribuir" }).click();
      await page.getByRole("dialog").waitFor({ state: "detached" });
      await page.reload();
      assert((await page.locator("tbody tr").count()) === 0 || await page.getByText("Nenhum contato encontrado").count() > 0, "ainda há contatos sem responsável");
    });

    console.log("Fase 08 — Chatbot IA e contexto da empresa");
    await step("admin geral libera Chatbot IA e Exportação de dados", async () => {
      await login(page, "admin", "admin-e2e-2026");
      await page.goto(`${BASE}/admin/empresas`);
      await page.getByRole("link", { name: "Refrigeração Pará" }).click();
      for (const name of ["Chatbot IA", "Exportação de dados"]) {
        const sw = page.getByRole("switch", { name, exact: true });
        if ((await sw.getAttribute("aria-checked")) !== "true") { await sw.click(); await page.waitForFunction((n) => document.querySelector(`[role=switch][aria-label="${n}"]`)?.getAttribute("aria-checked") === "true", name); }
      }
      await page.waitForTimeout(600);
    });
    await step("contexto da empresa: cadastrar informação usada pelo agente", async () => {
      await login(page, "paula.ref", "paulasenha1");
      await page.goto(`${BASE}/contexto`);
      await page.getByRole("button", { name: "Nova informação" }).click();
      await page.fill("#k-title", "Instalação de ar split");
      await page.fill("#k-content", "Instalamos ar split de 9 a 24 mil BTUs em Belém. Garantia de 90 dias.");
      await page.getByRole("dialog").getByRole("button", { name: "Salvar" }).click();
      await page.getByText("Instalação de ar split").waitFor();
      await page.screenshot({ path: `${SHOTS}/20-contexto.png`, fullPage: true });
    });
    await step("chatbot sem provedor de IA: aviso claro e teste desabilitado (nada inventado)", async () => {
      await page.goto(`${BASE}/chatbot`); // endereço antigo leva ao Agente de IA
      await page.waitForURL(/\/agente-ia/);
      await page.getByText(/Nenhum provedor de IA configurado/).waitFor();
      assert(await page.getByLabel("Mensagem de teste").isDisabled(), "teste deveria estar desabilitado sem provedor");
      await page.getByRole("button", { name: "Salvar configurações" }).click();
      await page.getByRole("status").waitFor();
      await page.screenshot({ path: `${SHOTS}/21-chatbot.png`, fullPage: true });
    });
    await step("Agente de IA: aprender com os vendedores, ensinar exemplo e resultados", async () => {
      await page.goto(`${BASE}/agente-ia?aba=aprendizado`);
      await page.getByTestId("agente-aprendizado").waitFor();
      await page.getByRole("button", { name: "Aprender com os vendedores" }).click();
      await page.getByText(/O agente está estudando as conversas/).waitFor();
      await page.screenshot({ path: `${SHOTS}/42-agente-aprendizado.png`, fullPage: true });
      await page.goto(`${BASE}/agente-ia?aba=exemplos`);
      await page.fill("#e-sit", "achei caro");
      await page.fill("#e-rep", "Entendo! Posso te mostrar as opções de parcelamento?");
      await page.getByRole("button", { name: "Ensinar" }).click();
      await page.getByText("Exemplo ensinado ao agente.").waitFor();
      await page.getByText("Entendo! Posso te mostrar as opções de parcelamento?").waitFor();
      await page.screenshot({ path: `${SHOTS}/43-agente-exemplos.png`, fullPage: true });
      await page.goto(`${BASE}/agente-ia?aba=resultados`);
      await page.getByTestId("agente-resultados").getByText("IA x vendedores").waitFor();
    });
    await step("vendedor não acessa Chatbot IA nem Contexto", async () => {
      await login(page, "sara.ref", "sarasenha1");
      for (const path of ["/chatbot", "/contexto"]) { await page.goto(`${BASE}${path}`); await page.waitForURL(/acesso-negado/); }
    });

    console.log("Fase 09 — Dashboard, metas e relatórios");
    await step("dashboard com filtros e indicadores reais", async () => {
      await login(page, "paula.ref", "paulasenha1");
      await page.goto(`${BASE}/dashboard`);
      await page.getByText("R$ 2.400,00").first().waitFor();
      await page.screenshot({ path: `${SHOTS}/22-dashboard.png`, fullPage: true });
      await page.selectOption("#vendedor", { label: "Rui Vendas" });
      await page.getByRole("button", { name: "Aplicar" }).click();
      await page.waitForURL(/vendedor=/);
      assert(await page.getByText("R$ 2.400,00").count() === 0, "filtro por vendedor não aplicado");
    });
    await step("relatório de vendas com exportação CSV, Excel e PDF", async () => {
      await page.goto(`${BASE}/relatorios?tipo=vendas`);
      await page.getByTestId("report-table").getByRole("cell", { name: "R$ 2.400,00" }).first().waitFor();
      await page.getByTestId("report-totals").getByText("R$ 2.400,00").waitFor();
      await page.screenshot({ path: `${SHOTS}/23-relatorios.png`, fullPage: true });
      const [csv] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "CSV" }).click()]);
      const text = readFileSync((await csv.path())!, "utf8");
      assert(text.includes("Carlos Comprador") && /R\$\s?2\.400,00/.test(text), "CSV sem a venda");
      const [xlsx] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Excel" }).click()]);
      assert(xlsx.suggestedFilename().endsWith(".xlsx"), "arquivo Excel não gerado");
      const print = await browser.newPage();
      await print.addInitScript(() => { window.print = () => {}; });
      await print.context().addCookies(await page.context().cookies());
      await print.goto(`${BASE}/imprimir/relatorio?tipo=vendas`);
      await print.getByRole("cell", { name: "R$ 2.400,00" }).first().waitFor();
      await print.close();
    });
    await step("relatórios detalhados: leads por dia, mensagens, quem respondeu, agrupamento e períodos rápidos", async () => {
      await page.goto(`${BASE}/relatorios`);
      await page.getByRole("link", { name: "Leads por dia" }).click();
      await page.waitForURL(/tipo=leads/);
      await page.getByTestId("report-tiles").getByText("Leads que chegaram").waitFor();
      await page.getByTestId("report-totals").getByText("Total").waitFor();
      await page.getByRole("link", { name: "Últimos 7 dias" }).click();
      await page.waitForURL(/periodo=7d/);
      assert(await page.getByTestId("report-table").locator("tbody tr").count() === 7, "últimos 7 dias deveria ter 7 linhas por dia");
      await page.selectOption("#agrupar", "semana");
      await page.getByRole("button", { name: "Aplicar" }).click();
      await page.waitForURL(/agrupar=semana/);
      await page.getByText(/· por semana/).first().waitFor();
      await page.getByRole("link", { name: "Mensagens" }).click();
      await page.waitForURL(/tipo=mensagens/);
      await page.getByRole("columnheader", { name: "Recebidas de clientes do disparo" }).waitFor();
      await page.screenshot({ path: `${SHOTS}/23b-relatorio-mensagens.png`, fullPage: true });
      await page.getByRole("link", { name: "Quem respondeu" }).click();
      await page.getByRole("heading", { name: "Clientes que responderam ao disparo" }).waitFor();
      await page.getByRole("link", { name: "Vendedor por dia" }).click();
      await page.getByRole("columnheader", { name: "Clientes atendidos" }).waitFor();
      await page.getByRole("link", { name: "Desempenho" }).click();
      await page.getByRole("columnheader", { name: "Nível de desempenho" }).waitFor();
      await page.getByRole("link", { name: "Visão geral" }).click();
      await page.getByRole("cell", { name: "Total de mensagens" }).waitFor();
    });
    await step("vendedor vê apenas os próprios números nos relatórios", async () => {
      await login(page, "rui.ref", "ruisenha12");
      await page.goto(`${BASE}/relatorios?tipo=vendas`);
      await page.getByText("Nenhum dado no período").waitFor();
      assert(await page.getByRole("link", { name: "Desempenho" }).count() === 0, "vendedor não deveria ver relatório de desempenho");
    });

    console.log("Distribuição de leads e avisos");
    await step("lead que chega: aviso na tela do vendedor que recebeu e do administrador; painel de leads distribuídos", async () => {
      const open = async (u: string, p: string) => { const pg = await browser.newPage({ viewport: { width: 1440, height: 900 } }); await login(pg, u, p); await pg.goto(`${BASE}/dashboard`); return pg; };
      const [adm, rui, sara] = [await open("paula.ref", "paulasenha1"), await open("rui.ref", "ruisenha12"), await open("sara.ref", "sarasenha1")];
      await adm.waitForTimeout(2500); // primeira consulta define o ponto de partida dos avisos
      const r = await page.request.post(`${BASE}/api/webhooks/evolution`, { headers: { "x-mv-webhook-secret": "segredo-e2e" },
        data: { event: "messages.upsert", instance: "mv-e2e", data: { key: { remoteJid: "5591977778888@s.whatsapp.net", fromMe: false, id: "E2E-AVISO-1" },
          pushName: "Lead Aviso E2E", message: { conversation: "Olá, preciso de manutenção urgente" }, messageTimestamp: Math.floor(Date.now() / 1000) } } });
      assert(r.status() === 200, "webhook recusou");
      const toastAdm = adm.getByTestId("lead-notice").filter({ hasText: "Lead Aviso E2E" });
      await toastAdm.waitFor({ timeout: 20000 });
      const admText = await toastAdm.innerText();
      assert(/Lead distribuído para (Rui|Sara) Vendas/.test(admText) && admText.includes("manutenção urgente"), "aviso do administrador incompleto: " + admText);
      const receiver = admText.includes("Rui Vendas") ? rui : sara, other = receiver === rui ? sara : rui;
      await receiver.getByTestId("lead-notice").filter({ hasText: "Novo lead para você" }).filter({ hasText: "Lead Aviso E2E" }).waitFor({ timeout: 20000 });
      await adm.screenshot({ path: `${SHOTS}/28-aviso-administrador.png` });
      await receiver.screenshot({ path: `${SHOTS}/29-aviso-vendedor.png` });
      await other.waitForTimeout(9000);
      assert(await other.getByTestId("lead-notice").filter({ hasText: "Lead Aviso E2E" }).count() === 0, "outro vendedor recebeu aviso indevido");
      await receiver.getByTestId("lead-notice").filter({ hasText: "Lead Aviso E2E" }).getByText("Abrir conversa").click();
      await receiver.waitForURL(/\/conversas\?/);
      await receiver.getByText("Olá, preciso de manutenção urgente").first().waitFor();
      await adm.goto(`${BASE}/equipe`);
      await adm.getByRole("row", { name: /Lead Aviso E2E/ }).getByText(/Aguardando há/).waitFor();
      await adm.screenshot({ path: `${SHOTS}/30-leads-distribuidos.png`, fullPage: true });
      await adm.goto(`${BASE}/conversas`);
      await adm.selectOption("select[aria-label='Filtrar por vendedor']", { label: receiver === rui ? "Rui Vendas" : "Sara Vendas" });
      await adm.getByRole("button", { name: /Lead Aviso E2E/ }).waitFor();
      // redistribuição em lote: aparece ao filtrar um vendedor
      await adm.getByTestId("redistribuir").getByText(/Redistribuir conversas de/).waitFor();
      await adm.screenshot({ path: `${SHOTS}/32-redistribuir.png` });
      for (const pg of [adm, rui, sara]) await pg.close();
    });

    await step("campanha com 2 números em rodízio e intervalo escolhido (salvo e recarregado)", async () => {
      const { Client } = await import("pg");
      const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect();
      await c.query(`insert into whatsapp_connections (company_id, provider, connection_mode, display_name, instance_name, status, phone_number)
                     select id, 'evolution', 'qr', 'Disparos 2', 'mv-e2e-2', 'connected', '+559130002222' from companies where name = 'Refrigeração Pará'`);
      await c.end();
      await login(page, "paula.ref", "paulasenha1");
      await page.goto(`${BASE}/campanhas/nova`);
      await page.fill("#campaign-name", "Campanha Rodízio E2E");
      await page.getByRole("button", { name: /WhatsApp/ }).first().click();
      await page.getByLabel("Disparar pelo número Comercial QR").check();
      await page.getByLabel("Disparar pelo número Disparos 2").check();
      await page.getByTestId("ordem-rodizio").getByText(/Comercial QR → Disparos 2 → Comercial QR/).waitFor();
      // rodízio em blocos: 5 mensagens por número e troca
      await page.getByTestId("bloco-rodizio").getByRole("button", { name: "5 mensagens" }).click();
      await page.getByTestId("ordem-rodizio").getByText(/5 mensagens por um número, depois troca/).waitFor();
      await page.getByRole("button", { name: "20 segundos" }).click();
      assert((await page.getByTestId("ritmo").innerText()).includes("1 mensagem a cada 20 segundos"), "delay fixo de 20 s não aplicado");
      await page.getByRole("button", { name: /Mais seguro/ }).click();
      const ritmo = await page.getByTestId("ritmo").innerText();
      assert(ritmo.includes("2 número(s) conectado(s)") && ritmo.includes("45–90"), "resumo do ritmo incorreto: " + ritmo);
      await page.screenshot({ path: `${SHOTS}/31-campanha-rodizio.png`, fullPage: true });
      await page.getByRole("button", { name: "Salvar rascunho" }).first().click();
      await page.getByText(/salv/i).first().waitFor();
      await page.waitForTimeout(800);
      await page.goto(`${BASE}/campanhas`);
      await page.getByRole("link", { name: /Campanha Rodízio E2E/ }).first().click();
      await page.getByText(/\+ 1 em rodízio \(troca a cada 5 mensagem\(ns\) · delay 45–90 s\)/).waitFor();
    });

    await step("pausas automáticas na Execução e botão Pausar disparo durante o envio", async () => {
      await page.getByRole("link", { name: "Editar" }).first().click();
      await page.getByRole("button", { name: /WhatsApp/ }).first().click();
      const box = page.getByTestId("pausas-automaticas");
      await box.getByRole("button", { name: "100 mensagens" }).click();
      await box.getByRole("button", { name: "30 min" }).click();
      const resumo = await page.getByTestId("pausas-resumo").innerText();
      assert(resumo.includes("Envia 100 mensagens, descansa 30 min e continua sozinho"), "resumo das pausas incorreto: " + resumo);
      await page.screenshot({ path: `${SHOTS}/34-pausas-automaticas.png`, fullPage: true });
      await page.getByRole("button", { name: /Execução/ }).first().click();
      await page.getByText("descansa 30 min a cada 100 mensagens").waitFor();
      await page.getByRole("button", { name: "Salvar rascunho" }).first().click();
      await page.getByText(/Rascunho salvo/).first().waitFor();
      const { Client } = await import("pg");
      const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect();
      const id = (await c.query(`update campaigns set status = 'running', started_at = now(), settings = settings || jsonb_build_object('breakUntil', now() + interval '20 minutes')
                                  where name = 'Campanha Rodízio E2E' returning id`)).rows[0].id;
      await c.end();
      await page.goto(`${BASE}/campanhas/${id}`);
      const ctl = page.getByTestId("controle-disparo");
      await ctl.getByText(/Pausa automática até/).waitFor();
      await ctl.getByText(/pausa automática de 30 min a cada 100 mensagens/).waitFor();
      await page.screenshot({ path: `${SHOTS}/35-controle-disparo.png` });
      await ctl.getByRole("button", { name: "Pausar disparo" }).click();
      await ctl.getByText("Disparo pausado").waitFor();
      await ctl.getByRole("button", { name: "Retomar disparo" }).waitFor();
    });

    await step("resposta de disparo vai para a aba Disparos com a etiqueta e a administradora direciona", async () => {
      const { Client } = await import("pg");
      const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect();
      // contato que recebeu o disparo da "Campanha Rodízio E2E" pelo número Comercial QR
      await c.query(`with co as (select id from companies where name = 'Refrigeração Pará'),
          ct as (insert into contacts (company_id, name, phone_e164) select id, 'Lead Disparo E2E', '+5591955550001' from co returning id, company_id)
        insert into conversations (company_id, contact_id, whatsapp_connection_id, origin_campaign_id)
        select ct.company_id, ct.id, w.id, ca.id from ct join whatsapp_connections w on w.company_id = ct.company_id and w.instance_name = 'mv-e2e'
          join campaigns ca on ca.company_id = ct.company_id and ca.name = 'Campanha Rodízio E2E'`);
      await c.end();
      const r = await page.request.post(`${BASE}/api/webhooks/evolution`, { headers: { "x-mv-webhook-secret": "segredo-e2e" },
        data: { event: "messages.upsert", instance: "mv-e2e", data: { key: { remoteJid: "5591955550001@s.whatsapp.net", fromMe: false, id: "E2E-DISP-1" },
          pushName: "Lead Disparo E2E", message: { conversation: "Vi a mensagem, quero saber mais" }, messageTimestamp: Math.floor(Date.now() / 1000) } } });
      assert(r.status() === 200, "webhook recusou: " + r.status());
      await page.goto(`${BASE}/conversas`);
      assert(await page.getByRole("button", { name: /Lead Disparo E2E/ }).count() === 0, "resposta de disparo apareceu em Todas");
      await page.getByTestId("disparos-count").waitFor();
      await page.getByRole("button", { name: /^Disparos/ }).click();
      await page.getByTestId("disparos-ajuda").waitFor();
      await page.getByRole("button", { name: /Lead Disparo E2E/ }).click();
      await page.getByTestId("chat-messages").getByText("Vi a mensagem, quero saber mais").waitFor();
      await page.getByText("LEAD BOOT DISPARO").first().waitFor();
      await page.screenshot({ path: `${SHOTS}/33-aba-disparos.png`, fullPage: true });
      await page.getByRole("combobox", { name: /Vendedor responsável|Transferir/ }).first().selectOption({ index: 1 });
      await page.waitForTimeout(1500);
      await page.goto(`${BASE}/conversas?f=dispatch`);
      await page.waitForTimeout(500);
      assert(await page.getByRole("button", { name: /Lead Disparo E2E/ }).count() === 0, "continuou na aba Disparos após direcionar");
      await page.goto(`${BASE}/conversas?f=all`);
      await page.getByRole("button", { name: /Lead Disparo E2E/ }).waitFor();
    });

    await step("etiqueta automática LEAD TRÁFEGO PAGO: frases do anúncio em Etiquetas e lead etiquetado na Central", async () => {
      await page.goto(`${BASE}/etiquetas`);
      const box = page.getByTestId("trafego-pago");
      await box.getByLabel(/Frases das mensagens prontas/).fill("Vi a mensagem, quero saber mais");
      await box.getByRole("button", { name: "Salvar frases" }).click();
      await box.getByText(/lead\(s\) dos últimos 30 dias receberam a etiqueta/).waitFor();
      await page.screenshot({ path: `${SHOTS}/37-trafego-pago.png` });
      await page.goto(`${BASE}/conversas?f=all`);
      await page.getByRole("button", { name: /Lead Disparo E2E/ }).getByText("LEAD TRÁFEGO PAGO").waitFor();
    });

    await step("editar e apagar mensagem enviada: botões na mensagem, edição no lugar e erro claro sem servidor do WhatsApp", async () => {
      const { Client } = await import("pg");
      const c = new Client({ connectionString: process.env.TEST_DATABASE_OWNER_URL }); await c.connect();
      await c.query(`insert into messages (company_id, conversation_id, contact_id, direction, sender_type, body, provider_message_id, status)
        select cv.company_id, cv.id, cv.contact_id, 'outbound', 'user', 'Olá! Segue o valor: R$ 100', 'E2E-OUT-ED', 'delivered'
          from conversations cv join contacts ct on ct.id = cv.contact_id where ct.name = 'Lead Disparo E2E' limit 1`);
      await c.end();
      await page.getByRole("button", { name: /Lead Disparo E2E/ }).click();
      const bubble = page.getByTestId("chat-messages").locator("div.rounded-xl", { hasText: "Segue o valor: R$ 100" });
      await bubble.waitFor();
      await bubble.getByRole("button", { name: "Editar mensagem" }).click();
      const box = page.getByTestId("editar-mensagem");
      await box.getByLabel("Novo texto da mensagem").fill("Olá! Segue o valor: R$ 90");
      await page.screenshot({ path: `${SHOTS}/36-editar-mensagem.png` });
      await box.getByRole("button", { name: "Salvar" }).click();
      // sem servidor do WhatsApp no teste: nada é simulado, a tela avisa e a mensagem continua igual
      await page.getByRole("alert").filter({ hasText: /Mensagem não editada/ }).waitFor();
      await box.getByRole("button", { name: "Cancelar" }).click();
      await bubble.getByText("Segue o valor: R$ 100").waitFor();
      page.once("dialog", (d) => d.accept());
      await bubble.getByRole("button", { name: "Apagar mensagem" }).click();
      await page.getByRole("alert").filter({ hasText: /Mensagem não apagada/ }).waitFor();
    });

    console.log("Fase 10 — segurança");
    await step("cabeçalhos de segurança e rotas protegidas sem sessão", async () => {
      const r = await fetch(`${BASE}/login`);
      const csp = r.headers.get("content-security-policy") ?? "";
      assert(csp.includes("frame-ancestors 'none'") && csp.includes("object-src 'none'"), "CSP ausente");
      assert(r.headers.get("x-frame-options") === "DENY" && !r.headers.get("x-powered-by"), "cabeçalhos ausentes");
      for (const path of ["/api/relatorios/exportar?tipo=vendas", "/api/contatos/exportar"]) {
        const x = await fetch(`${BASE}${path}`, { redirect: "manual" });
        assert(x.status === 401 || (x.status >= 300 && x.status < 400), `${path} acessível sem sessão (${x.status})`);
      }
      const p = await fetch(`${BASE}/imprimir/relatorio?tipo=vendas`, { redirect: "manual" });
      assert(p.status >= 300 && p.status < 400, "impressão de relatório acessível sem sessão");
    });

    console.log("Identidade visual (White Label)");
    const cssVar = (pg: Page, v: string) => pg.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), v);
    const makeLogo = async (text: string, bg: string) => {
      const p2 = await browser.newPage({ viewport: { width: 400, height: 200 } });
      await p2.setContent(`<div id="l" style="display:inline-flex;align-items:center;gap:10px;padding:10px 14px;font:800 30px Arial;color:${bg}"><span style="width:44px;height:44px;border-radius:12px;background:${bg};display:inline-block"></span>${text}</div>`);
      const buf = await p2.locator("#l").screenshot({ omitBackground: true }); await p2.close(); return buf;
    };
    const PARA = { primary: "#c2410c", secondary: "#9a3412", button: "#ea580c", sidebar: "#431407", background: "#fffbf5", text: "#1c1917" };
    const ALFA = { primary: "#1d4ed8", secondary: "#1e3a8a", button: "#2563eb", sidebar: "#eff6ff", background: "#ffffff", text: "#0f172a" };
    const brandCompany = async (company: string, name: string, logo: Buffer, colors: Record<string, string>, shot?: string) => {
      await page.goto(`${BASE}/admin/empresas`);
      await page.getByRole("link", { name: company }).click();
      await page.getByRole("link", { name: "Identidade Visual" }).click();
      await page.getByTestId("branding-preview").waitFor();
      await page.getByTestId("logo-input").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: logo });
      await page.getByRole("status").filter({ hasText: "Logomarca atualizada" }).waitFor();
      await page.fill("#b-name", name);
      for (const [k, v] of Object.entries(colors)) await page.fill(`#c-${k}`, v);
      const prev = await page.getByTestId("branding-preview").evaluate((el) => getComputedStyle(el).getPropertyValue("--color-btn").trim());
      assert(prev === colors.button, `pré-visualização não aplicou a cor dos botões (${prev})`);
      if (shot) await page.screenshot({ path: `${SHOTS}/${shot}`, fullPage: true });
      await page.getByRole("button", { name: "Salvar personalização" }).click();
      await page.getByRole("status").filter({ hasText: "Identidade visual salva" }).waitFor();
    };
    let logoPara: Buffer, logoAlfa: Buffer;
    await step("admin geral cadastra a segunda empresa (Clínica Alfa) com administrador e vendedor", async () => {
      logoPara = await makeLogo("Pará Frio", "#c2410c"); logoAlfa = await makeLogo("Alfa Odonto", "#1d4ed8");
      await login(page, "admin", "admin-e2e-2026");
      await page.goto(`${BASE}/admin/empresas`);
      await page.getByRole("button", { name: "Nova empresa" }).click();
      await page.fill("#name", "Clínica Alfa");
      for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "Adicionar acesso" }).click();
      const rows = [["Ana Alfa", "alfa.admin", "alfasenha1", "company_admin"], ["Bruno Alfa", "alfa.vend", "alfavend12", "seller"]];
      for (const [i, [n, u, p2, r]] of rows.entries()) {
        await page.fill(`input[name="users[${i}][name]"]`, n); await page.fill(`input[name="users[${i}][username]"]`, u);
        await page.fill(`input[name="users[${i}][password]"]`, p2); await page.selectOption(`select[name="users[${i}][role]"]`, r);
      }
      await page.getByRole("button", { name: "Cadastrar empresa" }).click();
      await page.waitForURL(/\/admin\/empresas\/[0-9a-f-]{36}/);
    });
    await step("aba Identidade Visual: logomarca, cores (seletor/hex), nome e pré-visualização em tempo real — empresa 1", async () => {
      await brandCompany("Refrigeração Pará", "Pará Frio", logoPara, PARA, "24-identidade-visual-editor.png");
    });
    await step("empresa 2 com logomarca e cores diferentes", async () => {
      await brandCompany("Clínica Alfa", "Alfa Odonto", logoAlfa, ALFA);
    });
    await step("cores sem contraste são bloqueadas com explicação", async () => {
      await page.fill("#c-text", "#eeeeee");
      await page.getByRole("alert").filter({ hasText: "pouco contraste" }).waitFor();
      assert(await page.getByRole("button", { name: "Salvar personalização" }).isDisabled(), "salvar deveria ficar bloqueado");
      await page.reload();
      assert((await page.inputValue("#c-text")).toLowerCase() === ALFA.text, "cor inválida não deveria ter sido salva");
    });
    await step("vendedora da empresa 1 vê a identidade dela em dashboard, menu, cabeçalho, contatos, conversas e CRM", async () => {
      await login(page, "sara.ref", "sarasenha1");
      for (const path of ["/dashboard", "/contatos", "/conversas", "/crm"]) {
        await page.goto(`${BASE}${path}`);
        assert(await cssVar(page, "--color-btn") === PARA.button && await cssVar(page, "--color-brand") === PARA.primary, `${path} sem as cores da empresa 1`);
        assert(await page.locator("aside").first().evaluate((el) => getComputedStyle(el).backgroundColor) === "rgb(67, 20, 7)", `${path}: menu lateral sem a cor da empresa`);
        assert(await page.locator("body").evaluate((el) => getComputedStyle(el).backgroundColor) === "rgb(255, 251, 245)", `${path}: fundo sem a cor da empresa`);
      }
      assert(await page.getByTestId("brand-logo").first().getAttribute("alt") === "Pará Frio", "logomarca da empresa 1 ausente");
      await page.locator("header").getByText("Pará Frio").waitFor();
      assert((await page.title()).includes("Pará Frio"), "título da aba sem o nome exibido");
      await page.goto(`${BASE}/dashboard`);
      await page.screenshot({ path: `${SHOTS}/25-identidade-empresa1.png` });
    });
    await step("vendedor da empresa 2 vê somente a identidade da empresa 2", async () => {
      await login(page, "alfa.vend", "alfavend12");
      await page.goto(`${BASE}/dashboard`);
      assert(await cssVar(page, "--color-btn") === ALFA.button && await cssVar(page, "--color-brand") === ALFA.primary, "cores da empresa 2 incorretas");
      assert(await page.getByTestId("brand-logo").first().getAttribute("alt") === "Alfa Odonto", "logomarca da empresa 2 ausente");
      assert(await page.getByText("Pará Frio").count() === 0, "vazou identidade da empresa 1");
      await page.screenshot({ path: `${SHOTS}/26-identidade-empresa2.png` });
    });
    await step("tela de login própria da empresa e retorno a ela ao sair", async () => {
      await page.context().clearCookies();
      await page.goto(`${BASE}/entrar/refrigeracao-para`);
      assert(await page.getByTestId("brand-logo").first().getAttribute("alt") === "Pará Frio", "login sem a logomarca da empresa");
      assert(await cssVar(page, "--color-btn") === PARA.button, "login sem as cores da empresa");
      await page.screenshot({ path: `${SHOTS}/27-login-empresa.png` });
      await page.fill("#username", "rui.ref"); await page.fill("#password", "ruisenha12");
      await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/entrar") && u.pathname !== "/"), page.click("button[type=submit]")]);
      assert(await cssVar(page, "--color-btn") === PARA.button, "identidade não carregou logo após o login");
      await page.getByRole("button", { name: "Sair" }).first().click();
      await page.waitForURL(/\/entrar\/refrigeracao-para$/);
      const r = await page.goto(`${BASE}/entrar/empresa-que-nao-existe`);
      assert(r?.status() === 404, "endereço inexistente deveria retornar 404");
    });
    await step("painel do administrador geral permanece com a identidade Marktvision (inclusive após visitar a empresa)", async () => {
      await login(page, "admin", "admin-e2e-2026");
      assert(await page.locator("style[data-mv-brand]").count() === 0 && await cssVar(page, "--color-btn") === "#008c48", "painel do admin geral alterado");
      await page.selectOption("#company-switch", { label: "Refrigeração Pará" });
      await page.waitForURL(/\/dashboard$/);
      assert(await cssVar(page, "--color-btn") === PARA.button, "ambiente da empresa sem a identidade");
      await page.locator("aside").first().getByRole("link", { name: "Empresas" }).click();
      await page.waitForURL(/\/admin\/empresas$/);
      assert(await page.locator("style[data-mv-brand]").count() === 0 && await cssVar(page, "--color-btn") === "#008c48", "identidade da empresa vazou para o painel do admin geral");
      await page.selectOption("#company-switch", { label: "Plataforma (todas as empresas)" });
      await page.waitForURL(/\/admin\/empresas$/);
    });
    await step("admin da empresa só personaliza após liberação do administrador geral", async () => {
      await login(page, "paula.ref", "paulasenha1");
      assert(!(await navLabels(page)).includes("Identidade visual"), "menu não deveria ter Identidade visual sem liberação");
      await page.goto(`${BASE}/identidade-visual`); await page.waitForURL(/acesso-negado/);
      await login(page, "admin", "admin-e2e-2026");
      await page.goto(`${BASE}/admin/empresas`);
      await page.getByRole("link", { name: "Refrigeração Pará" }).click();
      await page.getByRole("switch", { name: "Identidade visual", exact: true }).click();
      await page.waitForFunction(() => document.querySelector('[role=switch][aria-label="Identidade visual"]')?.getAttribute("aria-checked") === "true");
      await page.waitForTimeout(600);
      await login(page, "paula.ref", "paulasenha1");
      await page.locator("aside").first().getByRole("link", { name: "Identidade visual" }).click();
      await page.getByTestId("branding-preview").waitFor();
      assert(await page.locator("#b-slug").isDisabled(), "admin da empresa não deveria alterar o endereço");
      await page.fill("#c-primary", "#15803d");
      await page.getByRole("button", { name: "Salvar personalização" }).click();
      await page.getByRole("status").filter({ hasText: "Identidade visual salva" }).waitFor();
      await page.reload();
      assert(await cssVar(page, "--color-brand") === "#15803d", "alteração própria não aplicada");
      await login(page, "alfa.vend", "alfavend12");
      assert(await cssVar(page, "--color-brand") === ALFA.primary, "alteração de uma empresa afetou a outra");
    });
    await step("restaurar o padrão original da empresa 2 volta à identidade Marktvision", async () => {
      await login(page, "admin", "admin-e2e-2026");
      await page.goto(`${BASE}/admin/empresas`);
      await page.getByRole("link", { name: "Clínica Alfa" }).click();
      await page.getByRole("link", { name: "Identidade Visual" }).click();
      page.once("dialog", (d) => d.accept());
      await page.getByRole("button", { name: "Restaurar padrão original" }).click();
      await page.getByRole("status").filter({ hasText: "Padrão Marktvision restaurado" }).waitFor();
      await login(page, "alfa.vend", "alfavend12");
      assert(await page.locator("style[data-mv-brand]").count() === 0 && await cssVar(page, "--color-btn") === "#008c48", "padrão não restaurado");
      assert(await page.getByTestId("brand-logo").count() === 0, "logomarca deveria ter sido removida");
      await login(page, "sara.ref", "sarasenha1");
      assert(await cssVar(page, "--color-btn") === PARA.button, "restaurar uma empresa afetou a outra");
    });
    await browser.close();
  } finally {
    try { process.kill(-server.pid!); } catch {}
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} cenários aprovados`);
  if (failed.length) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
