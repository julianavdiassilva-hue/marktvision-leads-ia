import { requirePage } from "@/server/auth/next";
import { isCompanyAdmin } from "@/server/guards";
import { visibleGuides } from "@/lib/help";
import { PageHeader } from "@/components/ui";
import { HelpCenter } from "@/components/help/help-center";

export const metadata = { title: "Ajuda" };

export default async function HelpPage() {
  const ctx = await requirePage();
  // Sem empresa ativa (administrador geral) só há o guia geral; com empresa, os guias seguem as permissões do menu.
  const guides = visibleGuides(ctx.company ? ctx.features : [], ctx.company ? isCompanyAdmin(ctx) : false);
  return (
    <>
      <PageHeader title="Ajuda" description="Passo a passo de cada ferramenta da plataforma. Aparecem aqui somente as ferramentas liberadas para o seu acesso." />
      <HelpCenter guides={guides} />
    </>
  );
}
