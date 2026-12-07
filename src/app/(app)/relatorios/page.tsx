import clsx from "clsx";
import Link from "next/link";
import { Download, FileSpreadsheet, Printer } from "lucide-react";
import { requireModulePage } from "@/server/auth/next";
import { hasFeature, isCompanyAdmin } from "@/server/guards";
import { buildReport, GROUP_LABEL, REPORTS, reportFiltersOf, type GroupBy } from "@/server/services/reports";
import { dashboardData } from "@/server/services/dashboard";
import { PageHeader, Panel } from "@/components/ui";
import { ReportTable, ReportTiles } from "@/components/reports/report-table";
import { ColumnChart } from "@/components/charts/charts";
import { AutoRefresh } from "@/components/auto-refresh";
import { SOURCE_LABEL } from "@/lib/labels";
import { fmtDate } from "@/lib/format";

export const metadata = { title: "Relatórios" };

const PRESETS: [string, string][] = [["hoje", "Hoje"], ["ontem", "Ontem"], ["7d", "Últimos 7 dias"], ["semana", "Esta semana"], ["30d", "Últimos 30 dias"],
  ["mes", "Este mês"], ["mes_passado", "Mês passado"], ["ano", "Este ano"]];

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireModulePage(["reports"]);
  const sp = await searchParams;
  const types = Object.entries(REPORTS).filter(([k, m]) => (!m.adminOnly || isCompanyAdmin(ctx)) && (k !== "metas" || hasFeature(ctx, "goals")));
  const type = types.some(([k]) => k === sp.tipo) ? sp.tipo! : types[0][0];
  const meta = REPORTS[type];
  const filters = reportFiltersOf(sp);
  const period = { from: filters.from, to: filters.to };
  const [r, opts] = await Promise.all([buildReport(ctx, type, filters), dashboardData(ctx, period).then((d) => d.options).catch(() => [])]);
  // parâmetros preservados ao trocar de relatório (período sempre como datas explícitas, exceto atalho escolhido)
  const keep = { de: period.from, ate: period.to, periodo: sp.periodo, vendedor: sp.vendedor, campanha: sp.campanha, origem: sp.origem, agrupar: sp.agrupar };
  const q = (extra: Record<string, string | undefined>) => new URLSearchParams(Object.entries({ ...keep, tipo: type, ...extra }).filter(([, v]) => v) as [string, string][]).toString();
  const qs = q({});
  const canExport = hasFeature(ctx, "data_export");
  return (
    <>
      <AutoRefresh seconds={60} />
      <PageHeader title="Relatórios" description="Todos os números vêm exclusivamente dos registros do sistema e são atualizados automaticamente (horário de Brasília/Belém)." />
      <nav className="mb-4 flex flex-wrap gap-1.5" aria-label="Tipos de relatório">
        {types.map(([k, m]) => <Link key={k} href={`?${q({ tipo: k })}`} aria-current={k === type ? "page" : undefined}
          className={clsx("rounded-lg px-3 py-1.5 text-[14px] font-semibold", k === type ? "bg-brand text-white" : "bg-surface text-ink hover:bg-brand-light")}>{m.tab}</Link>)}
      </nav>

      <div className="mb-3 flex flex-wrap items-center gap-1.5" aria-label="Período rápido">
        <span className="mr-1 text-[13.5px] font-semibold text-muted">Período:</span>
        {PRESETS.map(([k, l]) => <Link key={k} href={`?${q({ periodo: k, de: undefined, ate: undefined })}`}
          className={clsx("rounded-full border px-3 py-1 text-[13.5px] font-semibold", sp.periodo === k ? "border-brand bg-brand-light text-brand-dark" : "border-line text-ink hover:border-brand/40")}>{l}</Link>)}
      </div>
      <form className="mb-5 flex flex-wrap items-end gap-2.5">
        <input type="hidden" name="tipo" value={type} />
        <div><label className="label text-[13px]" htmlFor="de">De</label><input id="de" name="de" type="date" defaultValue={period.from} className="input py-2" /></div>
        <div><label className="label text-[13px]" htmlFor="ate">Até</label><input id="ate" name="ate" type="date" defaultValue={period.to} className="input py-2" /></div>
        {meta.series && <div><label className="label text-[13px]" htmlFor="agrupar">Agrupar</label><select id="agrupar" name="agrupar" defaultValue={sp.agrupar ?? "dia"} className="input py-2">
          {(Object.keys(GROUP_LABEL) as GroupBy[]).map((g) => <option key={g} value={g}>{GROUP_LABEL[g]}</option>)}</select></div>}
        <div><label className="label text-[13px]" htmlFor="campanha">Campanha</label><select id="campanha" name="campanha" defaultValue={sp.campanha ?? ""} className="input py-2">
          <option value="">Todas</option>{opts.filter((o) => o.kind === "campaign").map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></div>
        {ctx.role !== "seller" && <div><label className="label text-[13px]" htmlFor="vendedor">Vendedor</label><select id="vendedor" name="vendedor" defaultValue={sp.vendedor ?? ""} className="input py-2">
          <option value="">Todos</option>{opts.filter((o) => o.kind === "seller").map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></div>}
        <div><label className="label text-[13px]" htmlFor="origem">Origem</label><select id="origem" name="origem" defaultValue={sp.origem ?? ""} className="input py-2">
          <option value="">Todas</option>{Object.entries(SOURCE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <button className="btn btn-primary">Aplicar</button>
      </form>

      <p className="mb-3 text-[14px] text-muted">De <b className="text-ink">{fmtDate(period.from + "T12:00:00")}</b> a <b className="text-ink">{fmtDate(period.to + "T12:00:00")}</b>{r.groupBy ? ` · ${GROUP_LABEL[r.groupBy].toLowerCase()}` : ""}</p>
      <ReportTiles r={r} />
      {r.chart && r.chart.points.length > 1 && (
        <div className="panel mb-4 p-5"><div style={{ maxWidth: Math.max(420, r.chart.points.length * 44) }}><ColumnChart title={r.chart.title} kind={r.chart.kind} data={r.chart.points} /></div></div>
      )}
      <Panel title={r.title} description={meta.description} padded={false}
        actions={canExport ? <div className="flex flex-wrap gap-2">
          <a className="btn btn-secondary btn-sm" href={`/api/relatorios/exportar?${qs}&formato=csv`}><Download className="h-4 w-4" />CSV</a>
          <a className="btn btn-secondary btn-sm" href={`/api/relatorios/exportar?${qs}&formato=xlsx`}><FileSpreadsheet className="h-4 w-4" />Excel</a>
          <a className="btn btn-secondary btn-sm" href={`/imprimir/relatorio?${qs}`} target="_blank"><Printer className="h-4 w-4" />PDF</a>
        </div> : <span className="text-[13px] text-muted">Exportação não liberada no seu acesso</span>}>
        <ReportTable r={r} />
      </Panel>
    </>
  );
}
