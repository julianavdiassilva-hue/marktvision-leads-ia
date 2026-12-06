import Link from "next/link";
import { Badge } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import { REASON_LABEL, type AssignmentRow } from "@/server/services/assignments";

const minutes = (a: string, b: string | Date) => Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000));
const dur = (m: number) => (m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} d`);

/** Leads distribuídos aos vendedores, com a situação do atendimento (dados reais das conversas). */
export function AssignmentsTable({ rows, showSeller = true }: { rows: AssignmentRow[]; showSeller?: boolean }) {
  if (!rows.length) return <p className="p-6 text-center text-[15px] text-muted">Nenhum lead distribuído no período.</p>;
  const now = new Date();
  const waiting = rows.filter((r) => !r.answered_at && r.status !== "closed").length;
  return (
    <>
      <p className="border-b border-line px-5 py-3 text-[14px] text-muted">
        {rows.length} lead(s) distribuído(s) · <b className="text-ink">{rows.length - waiting}</b> respondido(s) ou encerrado(s) · <b className={waiting ? "text-warning" : "text-ink"}>{waiting}</b> aguardando resposta
      </p>
      <div className="overflow-x-auto">
        <table className="table min-w-[860px]">
          <thead><tr><th>Quando</th><th>Cliente</th>{showSeller && <th>Vendedor</th>}<th>Como chegou</th><th>Mensagem do cliente</th><th>Situação</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap text-[14px]">{fmtDateTime(r.created_at)}</td>
                <td><p className="font-semibold">{r.contact_name ?? "Cliente"}</p><p className="text-[13px] text-muted">{formatPhone(r.phone_e164)}</p></td>
                {showSeller && <td className="whitespace-nowrap">{r.seller_name}</td>}
                <td className="text-[14px]">{REASON_LABEL[r.reason] ?? r.reason}</td>
                <td className="max-w-[280px] truncate text-[14px] text-muted" title={r.preview ?? ""}>{r.preview ?? "—"}</td>
                <td className="whitespace-nowrap">
                  {r.answered_at ? <Badge tone="green">Respondido em {dur(minutes(r.created_at, r.answered_at))}</Badge>
                    : r.status === "closed" ? <Badge tone="gray">Encerrada</Badge>
                    : <Badge tone="amber">Aguardando há {dur(minutes(r.created_at, now))}</Badge>}
                </td>
                <td><Link href={`/conversas?f=all&c=${r.conversation_id}`} className="whitespace-nowrap font-semibold text-brand-dark hover:underline">Ver conversa</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
