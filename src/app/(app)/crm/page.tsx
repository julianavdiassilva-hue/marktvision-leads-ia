import { requireModulePage } from "@/server/auth/next";
import { hasFeature, isCompanyAdmin } from "@/server/guards";
import { getBoard, LOST_REASONS } from "@/server/services/crm";
import { crmAgenda, crmDashboard, crmFilterOptions, crmKpis, crmList, dealDetail, listSavedFilters } from "@/server/services/crm-workspace";
import { CrmWorkspace, type View } from "@/components/crm/workspace";
import { AutoRefresh } from "@/components/auto-refresh";
import { pickFilters } from "@/lib/crm";
import { AppError } from "@/server/errors";

export const metadata = { title: "CRM Comercial" };

const VIEWS: View[] = ["kanban", "lista", "agenda", "dashboard"];

export default async function CrmPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireModulePage(["crm"]);
  const sp = await searchParams;
  const one = (k: string) => { const v = sp[k]; return Array.isArray(v) ? v[0] : v; };
  const view = (VIEWS.includes(one("v") as View) ? one("v") : "kanban") as View;
  const filters = pickFilters(sp);
  const sort = one("ordem") ?? "recentes";
  const dealId = one("deal");

  const board = await getBoard(ctx, { ...filters, scope: "board" });
  const f = { ...filters, funil: board.pipeline.id };
  const [kpis, list, agenda, dashboard, options, saved, detail] = await Promise.all([
    crmKpis(ctx, f),
    view === "lista" ? crmList(ctx, f, sort) : null,
    view === "agenda" ? crmAgenda(ctx, f) : null,
    view === "dashboard" ? crmDashboard(ctx, f) : null,
    crmFilterOptions(ctx, board.pipeline.id),
    listSavedFilters(ctx),
    // negociação inexistente ou de outro vendedor: o painel simplesmente não abre
    dealId ? dealDetail(ctx, dealId).catch((e) => { if (e instanceof AppError) return null; throw e; }) : null,
  ]);

  return (
    <>
      <AutoRefresh seconds={30} />
      <CrmWorkspace
        view={view} filters={filters} sort={sort} dealTab={one("aba")}
        pipeline={board.pipeline} pipelines={board.pipelines} stages={board.stages} cards={board.cards} cardFields={board.cardFields} automation={board.automation}
        kpis={kpis} list={list} agenda={agenda} dashboard={dashboard} options={options} saved={saved} detail={detail}
        isAdmin={isCompanyAdmin(ctx)} isSeller={ctx.role === "seller"} canWhatsapp={hasFeature(ctx, "conversations")} lostReasons={LOST_REASONS}
      />
    </>
  );
}
