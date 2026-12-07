import { formatCell, type Report } from "@/server/services/reports";

const num = (k?: string) => k === "int" || k === "money" || k === "pct" || k === "min";

export function ReportTable({ r }: { r: Report }) {
  if (!r.rows.length) return <p className="p-6 text-center text-[15px] text-muted">Nenhum dado no período e filtros escolhidos.</p>;
  return (
    <div className="overflow-x-auto"><table className="table min-w-[720px]" data-testid="report-table">
      <thead><tr>{r.columns.map((c) => <th key={c.key} className={num(c.kind) ? "text-right" : ""}>{c.label}</th>)}</tr></thead>
      <tbody>{r.rows.map((row, i) => <tr key={i}>{r.columns.map((c) => <td key={c.key} className={num(c.kind) ? "whitespace-nowrap text-right tabular-nums" : ""}>{formatCell(row[c.key], c.kind) || "—"}</td>)}</tr>)}</tbody>
      {r.totals && (
        <tfoot><tr className="border-t-2 border-line bg-surface font-bold" data-testid="report-totals">
          {r.columns.map((c) => <td key={c.key} className={num(c.kind) ? "whitespace-nowrap text-right tabular-nums" : ""}>{formatCell(r.totals![c.key], c.kind)}</td>)}
        </tr></tfoot>
      )}
    </table></div>
  );
}

/** Números-resumo do relatório (calculados das mesmas consultas da tabela). */
export function ReportTiles({ r }: { r: Report }) {
  if (!r.tiles?.length) return null;
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="report-tiles">
      {r.tiles.map((t) => (
        <div key={t.label} className="rounded-xl border border-line bg-white p-4">
          <p className="text-[13px] font-semibold text-muted">{t.label}</p>
          <p className="mt-1 text-[22px] font-bold tabular-nums text-ink">{formatCell(t.value, t.kind) || "—"}</p>
          {t.hint && <p className="text-[12.5px] text-muted">{t.hint}</p>}
        </div>
      ))}
    </div>
  );
}
