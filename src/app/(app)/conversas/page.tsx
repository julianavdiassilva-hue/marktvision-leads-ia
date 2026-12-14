import { requireModulePage } from "@/server/auth/next";
import { hasFeature, isCompanyAdmin } from "@/server/guards";
import { getConversation, listConversations, listQuickReplies, pendingDistribution, type ConvFilter } from "@/server/services/conversations";
import { PendingBanner } from "@/components/conversations/pending-banner";
import { RedistributePanel } from "@/components/conversations/redistribute";
import { teamOptions } from "@/server/services/contacts";
import { listTags } from "@/server/services/tags";
import { Inbox } from "@/components/conversations/inbox";
import { AutoRefresh } from "@/components/auto-refresh";

export const metadata = { title: "Conversas" };

export default async function ConversationsPage({ searchParams }: { searchParams: Promise<{ c?: string; f?: string; q?: string; v?: string; r?: string }> }) {
  const ctx = await requireModulePage(["conversations"]);
  const sp = await searchParams;
  const allowed: ConvFilter[] = ctx.role === "seller" ? ["mine", "unread", "closed"] : ["mine", "all", "dispatch", "unassigned", "unread", "closed"];
  const filter = (allowed.includes(sp.f as ConvFilter) ? sp.f : ctx.role === "seller" ? "mine" : "all") as ConvFilter;
  // abre (e marca como lida) ANTES de montar a lista: senão a lista sai com a bolinha de não lida da conversa aberta
  const detail = sp.c ? await getConversation(ctx, sp.c).catch(() => null) : null;
  const [list, team, tags, quickReplies] = await Promise.all([listConversations(ctx, { filter, q: sp.q, sellerId: sp.v, repliedOnly: sp.r === "1" }), teamOptions(ctx), listTags(ctx), listQuickReplies(ctx)]);
  const pend = await pendingDistribution(ctx);
  return (
    <>
      <AutoRefresh seconds={5} />
      {pend && <PendingBanner unassigned={pend.unassigned} sellers={pend.sellers} />}
      {isCompanyAdmin(ctx) && sp.v && team.some((t) => t.id === sp.v) && <RedistributePanel from={team.find((t) => t.id === sp.v)!} team={team} />}
      <Inbox list={list} detail={detail} filter={filter} team={team} tags={tags} quickReplies={quickReplies} dispatchCount={pend?.dispatch ?? 0}
        perms={{ isAdmin: isCompanyAdmin(ctx), isSeller: ctx.role === "seller", canAi: hasFeature(ctx, "ai_chatbot"), canAiMessages: hasFeature(ctx, "ai_messages"),
          canCrm: hasFeature(ctx, "crm"), canTags: hasFeature(ctx, "tags") }} />
    </>
  );
}
