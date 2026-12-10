import { requireModulePage } from "@/server/auth/next";
import { isCompanyAdmin } from "@/server/guards";
import { getPaidTrafficRules, listTags, TAG_COLORS } from "@/server/services/tags";
import { PaidTrafficRules } from "@/components/contacts/paid-traffic";
import { PageHeader } from "@/components/ui";
import { TagsManager } from "@/components/contacts/tags";

export const metadata = { title: "Etiquetas" };

export default async function TagsPage() {
  const ctx = await requireModulePage(["tags"]);
  const [tags, paid] = await Promise.all([listTags(ctx), getPaidTrafficRules(ctx)]);
  return (
    <>
      <PageHeader title="Etiquetas" description="Etiquetas ficam no contato central: aplicadas em contatos, conversas ou CRM, aparecem em todos os módulos." />
      <PaidTrafficRules phrases={paid.phrases} tagged={paid.tagged} canEdit={isCompanyAdmin(ctx)} />
      <TagsManager tags={tags} colors={TAG_COLORS} canEdit={isCompanyAdmin(ctx)} />
    </>
  );
}
