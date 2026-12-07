import { requireModulePage } from "@/server/auth/next";
import { isCompanyAdmin } from "@/server/guards";
import { connectionMembers, embeddedSignupConfig, listConnections, qrConfig, webhookInfo } from "@/server/services/whatsapp";
import { companyLimits } from "@/server/permissions";
import { withScope } from "@/server/db";
import { scopeOf } from "@/server/guards";
import { evolutionConfig } from "@/server/integrations/whatsapp/evolution";
import { QrConnect } from "@/components/whatsapp/qr-connect";
import { teamOptions } from "@/server/services/contacts";
import { Alert, Empty, PageHeader, Panel } from "@/components/ui";
import { ConnectWhatsAppButtons } from "@/components/whatsapp/connect-button";
import { ConnectionDiagnostics, ConnectionsList, ManualConnect } from "@/components/whatsapp/connections";

export const metadata = { title: "WhatsApp Comercial" };

export default async function WhatsAppPage() {
  const ctx = await requireModulePage(["whatsapp"], { adminOnly: true });
  const [rows, team, members] = await Promise.all([listConnections(ctx), teamOptions(ctx), connectionMembers(ctx)]);
  const cfg = embeddedSignupConfig();
  const hook = webhookInfo();
  const qr = qrConfig();
  const limit = (await withScope(scopeOf(ctx), (db) => companyLimits(db, ctx.company!.id))).max_whatsapp_connections;
  const dispatchCount = rows.filter((r) => r.provider === "evolution" && r.settings?.campaigns !== false && r.connection_mode === "qr").length;
  const full = limit != null && rows.length >= limit;
  return (
    <>
      <PageHeader title="WhatsApp Comercial" description="Conecte os números da sua empresa. Cada número fica disponível automaticamente em campanhas, conversas, chatbot, CRM e relatórios." />
      <Panel title="Conectar WhatsApp" description="Cada número é conectado escaneando um QR Code com o celular dele (menos de um minuto). Conecte o número de atendimento e, separadamente, os números que vão fazer os disparos." className="mb-6">
        {!qr.ready && (
          <div className="mb-4"><Alert tone="amber">
            A conexão por QR Code ainda não está ativa nesta instalação: o servidor de conexão (Evolution API) precisa ser publicado e configurado (EVOLUTION_API_URL, EVOLUTION_API_KEY e APP_URL).
            {ctx.user.isPlatformAdmin && " Veja o passo a passo em INTEGRATIONS.md."}
          </Alert></div>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <p className="mb-2 text-[15px] font-bold">1. Número principal (atendimento)</p>
            <QrConnect ready={qr.ready && !full} purpose="attendance" label="Conectar número de atendimento" defaultName="WhatsApp Atendimento"
              description="O número oficial da empresa: recebe e responde os clientes. Não faz disparos — fica protegido contra bloqueio." />
          </div>
          <div>
            <p className="mb-2 text-[15px] font-bold">2. Números de disparo <span className="font-normal text-muted">({dispatchCount} conectado{dispatchCount === 1 ? "" : "s"})</span></p>
            <QrConnect ready={qr.ready && !full} purpose="dispatch" label="Conectar número de disparo" defaultName={`Disparo ${dispatchCount + 1}`}
              description="Chips usados para enviar as campanhas em rodízio (uma mensagem por número, alternando). Conecte um de cada vez — recomendado 3." />
          </div>
        </div>
        {full && <p className="mt-3 text-[14px] font-medium text-warning">Limite de {limit} número(s) de WhatsApp do plano atingido.{ctx.user.isPlatformAdmin ? " Aumente em Empresas → limites." : " Peça ao administrador da plataforma para aumentar."}</p>}
        {limit != null && !full && <p className="mt-3 text-[13.5px] text-muted">Seu plano permite até {limit} número(s) de WhatsApp ({rows.length} em uso).</p>}
        <p className="mt-3 text-[13.5px] text-muted">
          Conexão não oficial (WhatsApp Web): funciona com números pessoais e WhatsApp Business. Para reduzir o risco de bloqueio do número pelo WhatsApp, os envios de campanhas são espaçados automaticamente — envie apenas para contatos que autorizaram receber mensagens.
        </p>
        <details className="mt-5 rounded-xl border border-line p-4">
          <summary className="cursor-pointer text-[15px] font-semibold text-muted">Integração oficial da Meta (alternativa para o futuro)</summary>
          <div className="mt-4">
            {!cfg.ready && <div className="mb-4"><Alert tone="amber">Requer o cadastro da Marktvision como Provedor de Tecnologia na Meta (META_APP_ID, META_APP_SECRET e META_EMBEDDED_SIGNUP_CONFIG_ID).</Alert></div>}
            <ConnectWhatsAppButtons appId={cfg.appId} configId={cfg.configId} graphVersion={cfg.graphVersion} ready={cfg.ready} />
            {isCompanyAdmin(ctx) && <ManualConnect />}
          </div>
        </details>
      </Panel>
      <h2 className="mb-3 text-[19px] font-bold">Números conectados</h2>
      {rows.length === 0 ? <div className="panel"><Empty title="Nenhum número conectado" description="Use “Conectar WhatsApp” acima. Depois de conectado, o número aparece automaticamente nas campanhas e na central de conversas." /></div>
        : <ConnectionsList rows={rows} team={team} members={members} canManage={isCompanyAdmin(ctx)} />}
      {isCompanyAdmin(ctx) && qr.ready && <ConnectionDiagnostics />}
      {ctx.user.isPlatformAdmin && (
        <Panel title="Configuração técnica da plataforma (visível só ao administrador geral)" className="mt-6">
          <ul className="space-y-1.5 text-[14.5px]">
            <li>URL do webhook: <code className="rounded bg-surface px-1.5">{hook.url ?? "defina APP_URL"}</code></li>
            <li>Token de verificação do webhook: {hook.verifyTokenConfigured ? "configurado" : "pendente (META_WEBHOOK_VERIFY_TOKEN)"}</li>
            <li>Segredo do app (assinatura dos webhooks): {hook.appSecretConfigured ? "configurado" : "pendente (META_APP_SECRET)"}</li>
            <li>Embedded Signup: {cfg.ready ? "pronto" : "pendente (META_APP_ID, META_EMBEDDED_SIGNUP_CONFIG_ID)"}</li>
            <li>Criptografia das credenciais: {hook.encryptionConfigured ? "configurada" : "pendente (ENCRYPTION_KEY)"}</li>
            <li>Servidor de QR Code (Evolution API): {evolutionConfig().ready ? `configurado (${evolutionConfig().url})` : "pendente (EVOLUTION_API_URL / EVOLUTION_API_KEY)"}</li>
            <li>Webhook da conexão por QR Code: {hook.url ? hook.url.replace("/whatsapp", "/evolution") : "defina APP_URL"}</li>
          </ul>
        </Panel>
      )}
    </>
  );
}
