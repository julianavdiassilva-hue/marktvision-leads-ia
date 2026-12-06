import { requireModulePage } from "@/server/auth/next";
import { hasFeature } from "@/server/guards";
import { listUsers } from "@/server/services/users";
import { listGoals, periodOf, sellerIndicators } from "@/server/services/team";
import { teamOptions } from "@/server/services/contacts";
import { PageHeader, Panel } from "@/components/ui";
import { UserCreateButton, UsersTable } from "@/components/admin/users";
import { GoalsPanel, IndicatorsTable, PeriodFilter } from "@/components/crm/team";
import { AssignmentsTable } from "@/components/crm/assignments-table";
import { listAssignments } from "@/server/services/assignments";

export const metadata = { title: "Equipe Comercial" };

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ de?: string; ate?: string; vendedor?: string }> }) {
  const ctx = await requireModulePage(["sales_team"], { adminOnly: true });
  const sp = await searchParams;
  const period = periodOf(sp);
  const [users, indicators, team, goals, leads] = await Promise.all([
    listUsers(ctx), sellerIndicators(ctx, period), teamOptions(ctx), hasFeature(ctx, "goals") ? listGoals(ctx, period) : Promise.resolve([]),
    hasFeature(ctx, "conversations") ? listAssignments(ctx, { ...period, sellerId: sp.vendedor }) : Promise.resolve(null),
  ]);
  return (
    <>
      <PageHeader title="Equipe Comercial" description={`Vendedores de ${ctx.company!.name}: desempenho, metas e acessos. Para distribuir leads, selecione contatos em Contatos e listas.`}
        actions={<UserCreateButton fixedCompanyId={ctx.company!.id} label="Novo vendedor" />} />
      <div className="mb-4"><PeriodFilter from={period.from} to={period.to} /></div>
      <Panel title="Desempenho por vendedor" description="Calculado a partir de conversas, negociações e vendas reais do período." padded={false} className="mb-6">
        <IndicatorsTable rows={indicators} />
      </Panel>
      {leads && (
        <Panel title="Leads distribuídos" padded={false} className="mb-6"
          description="Cada lead que foi para um vendedor: como chegou, a mensagem do cliente e se já foi respondido."
          actions={
            <form className="flex items-center gap-2">
              <input type="hidden" name="de" value={period.from} /><input type="hidden" name="ate" value={period.to} />
              <select name="vendedor" defaultValue={sp.vendedor ?? ""} aria-label="Vendedor" className="input py-1.5 text-[14px]">
                <option value="">Todos os vendedores</option>
                {team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <button className="btn btn-secondary btn-sm">Filtrar</button>
            </form>
          }>
          <AssignmentsTable rows={leads} />
        </Panel>
      )}
      {hasFeature(ctx, "goals") && (
        <Panel title="Metas" description="Individuais ou da equipe, com o realizado atualizado automaticamente." className="mb-6">
          <GoalsPanel goals={goals} team={team} from={period.from} to={period.to} canEdit />
        </Panel>
      )}
      <Panel title="Acessos da equipe" padded={false}><UsersTable users={users} basePath="/equipe" currentUserId={ctx.user.id} /></Panel>
    </>
  );
}
