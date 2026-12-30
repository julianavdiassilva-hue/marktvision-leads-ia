import Link from "next/link";
import clsx from "clsx";
import { requireModulePage } from "@/server/auth/next";
import { isCompanyAdmin } from "@/server/guards";
import { getAiSettings } from "@/server/services/ai-agent";
import { aiResults, getLearning } from "@/server/services/ai-learning";
import { aiConfig } from "@/server/integrations/ai";
import { Alert, PageHeader, Panel, Stat } from "@/components/ui";
import { AgentSettings, AgentTester } from "@/components/ai/agent";
import { ExamplesPanel, LearningPanel } from "@/components/ai/learning";

export const metadata = { title: "Agente de IA" };

const TABS = [
  { id: "configuracao", label: "1. Perfil do agente" },
  { id: "aprendizado", label: "2. Aprender com os vendedores" },
  { id: "exemplos", label: "3. Exemplos e ensino" },
  { id: "resultados", label: "4. Resultados" },
] as const;

const fmtMin = (v: string | null) => (v == null ? "—" : Number(v) < 1 ? "< 1 min" : Number(v) >= 60 ? `${(Number(v) / 60).toFixed(1).replace(".", ",")} h` : `${Number(v).toFixed(0)} min`);

export default async function AgentePage({ searchParams }: { searchParams: Promise<{ aba?: string }> }) {
  const ctx = await requireModulePage(["ai_chatbot"], { adminOnly: true });
  const sp = await searchParams;
  const aba = (TABS.find((t) => t.id === sp.aba)?.id ?? "configuracao") as (typeof TABS)[number]["id"];
  const p = aiConfig();
  const canEdit = isCompanyAdmin(ctx);
  return (
    <>
      <PageHeader title="Agente de IA" description="Um atendente virtual que conversa de forma natural, se adapta a cada cliente e aprende com a forma como os seus melhores vendedores atendem." />
      <nav className="mb-6 flex flex-wrap gap-2" aria-label="Seções do agente" data-testid="agente-abas">
        {TABS.map((t) => (
          <Link key={t.id} href={`/agente-ia?aba=${t.id}`} aria-current={aba === t.id ? "page" : undefined}
            className={clsx("rounded-lg border px-4 py-2 text-[15px] font-semibold", aba === t.id ? "border-brand bg-brand text-white" : "border-line bg-white text-ink hover:bg-brand-50")}>{t.label}</Link>))}
      </nav>

      {aba === "configuracao" && (
        <div className="grid gap-6 2xl:grid-cols-[1fr_420px]">
          <AgentSettings s={await getAiSettings(ctx)} provider={{ ready: p.ready, label: p.label, model: p.model }} canEdit={canEdit} />
          <div><AgentTester disabled={!p.ready} /></div>
        </div>
      )}

      {aba === "aprendizado" && <LearningPanel data={await getLearning(ctx)} aiReady={p.ready} providerLabel={p.label} />}

      {aba === "exemplos" && (
        <div className="grid gap-6 2xl:grid-cols-[1fr_420px]">
          <ExamplesPanel examples={(await getLearning(ctx)).examples} />
          <div><AgentTester disabled={!p.ready} /></div>
        </div>
      )}

      {aba === "resultados" && await (async () => {
        const r = await aiResults(ctx, 30);
        const aiRate = r.ai_conversations ? (r.ai_sales / r.ai_conversations) * 100 : null;
        const humanRate = r.human_conversations ? (r.human_sales / r.human_conversations) * 100 : null;
        const pct = (v: number | null) => (v == null ? "—" : `${v.toFixed(1).replace(".", ",")}%`);
        return (
          <div className="space-y-6" data-testid="agente-resultados">
            <Panel title="Últimos 30 dias" padded={false}>
              <div className="grid divide-y divide-line sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 [&>*]:border-line lg:[&>*:not(:first-child)]:border-l">
                <Stat label="Conversas atendidas pela IA" value={r.ai_conversations} hint={`${r.ai_messages} mensagens enviadas`} />
                <Stat label="Transferidas para vendedor" value={r.handoffs} />
                <Stat label="Leads qualificados pela IA" value={r.qualified} />
                <Stat label="Vendas com atendimento da IA" value={r.ai_sales} hint={`R$ ${Number(r.ai_sales_amount).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`} />
              </div>
            </Panel>
            <Panel title="IA x vendedores" description="Comparação real do período: conversas em que a IA participou x conversas atendidas só pelos vendedores.">
              <div className="overflow-x-auto"><table className="w-full text-[15px]">
                <thead><tr className="text-left text-muted"><th className="py-2">Indicador</th><th>Com IA</th><th>Só vendedores</th></tr></thead>
                <tbody className="divide-y divide-line">
                  <tr><td className="py-2">Tempo médio da 1ª resposta</td><td className="font-semibold">{fmtMin(r.ai_first_minutes)}</td><td className="font-semibold">{fmtMin(r.human_first_minutes)}</td></tr>
                  <tr><td className="py-2">Conversas</td><td>{r.ai_conversations}</td><td>{r.human_conversations}</td></tr>
                  <tr><td className="py-2">Vendas</td><td>{r.ai_sales}</td><td>{r.human_sales}</td></tr>
                  <tr><td className="py-2">Conversas que viraram venda</td><td className="font-semibold">{pct(aiRate)}</td><td className="font-semibold">{pct(humanRate)}</td></tr>
                </tbody>
              </table></div>
              {!r.ai_conversations && <p className="mt-3 text-[14px] text-muted">A IA ainda não atendeu conversas neste período. Ative o agente em “1. Perfil do agente”.</p>}
            </Panel>
          </div>
        );
      })()}
      {!p.ready && aba !== "configuracao" && <div className="mt-6"><Alert tone="amber">Nenhum provedor de IA configurado nesta instalação: o agente não responde e o guia de comunicação não é gerado (os exemplos são guardados mesmo assim).</Alert></div>}
    </>
  );
}
