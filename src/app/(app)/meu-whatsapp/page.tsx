import Link from "next/link";
import { requireModulePage } from "@/server/auth/next";
import { myWhatsapp } from "@/server/services/whatsapp";
import { Alert, Badge, PageHeader, Panel, Stat } from "@/components/ui";
import { QrConnect } from "@/components/whatsapp/qr-connect";
import { MyWhatsappDisconnect } from "@/components/whatsapp/my-whatsapp";
import { fmtDateTime } from "@/lib/format";

export const metadata = { title: "Meu WhatsApp" };

export default async function MyWhatsappPage() {
  const ctx = await requireModulePage(["conversations"]);
  const me = await myWhatsapp(ctx);
  const c = me.connection;
  const connected = c?.status === "connected";
  return (
    <>
      <PageHeader title="Meu WhatsApp" description="Ligue o seu WhatsApp corporativo ao seu acesso. Quem escrever para o seu número aparece nas suas Conversas, junto com os leads da central — e só para você." />
      {!me.ready && <div className="mb-6"><Alert tone="amber">A conexão por QR Code ainda não está ativa nesta instalação. Fale com o administrador da empresa.</Alert></div>}
      <Panel title="Seu número" className="mb-6">
        <div data-testid="meu-whatsapp" className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            {c ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[18px] font-bold">{c.phone_number ?? c.display_name}</p>
                  {connected ? <Badge tone="green">Conectado</Badge> : c.status === "pending" ? <Badge tone="amber">Aguardando leitura do QR Code</Badge> : <Badge tone="red">Desconectado</Badge>}
                </div>
                <p className="mt-1 text-[15px] text-muted">
                  {connected && c.connected_at ? <>Conectado desde {fmtDateTime(c.connected_at)}.</> : "Leia o QR Code de novo com o celular para voltar a receber as conversas."}
                </p>
                {!connected && c.last_error && <p className="mt-2 text-[14.5px] font-medium text-danger">{c.last_error}</p>}
              </>
            ) : (
              <p className="text-[15px] text-muted">Você ainda não conectou o seu WhatsApp.</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {c ? (
              <>
                {!connected && <QrConnect ready={me.ready} purpose="personal" reuse={{ id: c.id, name: c.display_name }} label="Reconectar meu WhatsApp" />}
                {c.status !== "pending" && connected && <MyWhatsappDisconnect id={c.id} />}
              </>
            ) : null}
          </div>
        </div>
        {!c && (
          <div className="mt-4 max-w-xl">
            <QrConnect ready={me.ready} purpose="personal" label="Conectar meu WhatsApp" defaultName={`WhatsApp de ${ctx.user.name}`}
              description="Escaneie o QR Code com o celular do seu WhatsApp corporativo (pessoal ou Business). Você continua usando o WhatsApp normalmente no celular." />
          </div>
        )}
      </Panel>
      {c && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2">
          <Stat label="Conversas abertas no seu WhatsApp" value={me.open} />
          <Stat label="Clientes novos neste mês" value={me.month} />
        </div>
      )}
      <Panel title="Como funciona">
        <ul className="list-disc space-y-1.5 pl-5 text-[15px]">
          <li>Tudo que chegar no seu número vai <b>sempre para você</b> — não entra no rodízio da central, mesmo que o cliente já tenha sido atendido por outro vendedor.</li>
          <li>Você responde pela tela de <Link href="/conversas" className="font-semibold text-brand-dark hover:underline">Conversas</Link> ou pelo celular: as duas formas ficam registradas no cliente, no CRM e nos relatórios.</li>
          <li>O chatbot de IA não responde sozinho no seu número e ele não é usado para disparos de campanhas.</li>
          <li>O administrador da empresa acompanha as conversas para apoio e relatórios.</li>
        </ul>
      </Panel>
    </>
  );
}
