import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requirePage } from "@/server/auth/next";
import { ruleFor } from "@/lib/route-guard";
import { MAIN_NAV, PLATFORM_NAV, type NavItem } from "@/lib/navigation";
import { isCompanyAdmin } from "@/server/guards";
import { listCompanyOptions } from "@/server/services/companies";
import { unreadCount } from "@/server/services/conversations";
import { Shell } from "@/components/shell";
import { ROLE_LABEL } from "@/lib/features";
import { activeBrand } from "@/server/services/branding";
import { BrandStyle } from "@/components/brand";
import { getAuth } from "@/server/auth/next";
import type { Metadata } from "next";

/** Título das abas com o nome exibido da empresa (quando personalizado). */
export async function generateMetadata(): Promise<Metadata> {
  const ctx = await getAuth();
  const path = (await headers()).get("x-mv-path") ?? "";
  const brand = ctx && !path.startsWith("/admin") ? await activeBrand(ctx).catch(() => null) : null;
  const name = brand?.displayName ?? (brand ? brand.companyName : null);
  return name ? { title: { default: name, template: `%s · ${name}` } } : {};
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requirePage();
  // Guarda central de rotas (redirecionamento HTTP antes de qualquer conteúdo ser enviado)
  const path = (await headers()).get("x-mv-path") ?? "";
  const rule = ruleFor(path);
  if (rule) {
    if (rule.platformOnly && !ctx.user.isPlatformAdmin) redirect("/acesso-negado");
    if (rule.needsCompany && !ctx.company) redirect(ctx.user.isPlatformAdmin ? "/admin/empresas?selecione=1" : "/login");
    if (rule.anyOf.length && !rule.anyOf.some((f) => ctx.features.includes(f))) redirect("/acesso-negado");
    if (rule.adminOnly && !isCompanyAdmin(ctx)) redirect("/acesso-negado");
  }
  // Menu gerado a partir das permissões efetivas calculadas no servidor
  const visible = (i: NavItem) =>
    (i.anyOf.length === 0 || i.anyOf.some((f) => ctx.features.includes(f))) && (!i.adminOnly || isCompanyAdmin(ctx));
  const main = ctx.company ? MAIN_NAV.filter(visible) : MAIN_NAV.filter((i) => i.href === "/ajuda" || i.href === "/configuracoes");
  const platform = ctx.user.isPlatformAdmin ? PLATFORM_NAV : [];
  // administrador geral: todas as empresas; demais: as empresas do seu login (troca sem sair)
  const companies = ctx.user.isPlatformAdmin ? await listCompanyOptions(ctx)
    : ctx.memberships.filter((m) => m.companyActive).map((m) => ({ id: m.companyId, name: m.companyName, is_active: true }));
  const unread = await unreadCount(ctx).catch(() => 0);
  // Identidade visual da empresa ativa — nunca no painel do administrador geral (/admin).
  const brand = await activeBrand(ctx).catch(() => null);
  return (
    <>
    <BrandStyle colors={brand?.colors ?? null} />
    <Shell
      main={main.map(({ href, label, icon, phase }) => ({ href, label, icon, phase, badge: href === "/conversas" && unread ? unread : undefined }))}
      platform={platform.map(({ href, label, icon }) => ({ href, label, icon }))}
      user={{ name: ctx.user.name, username: ctx.user.username, role: ROLE_LABEL[ctx.role] }}
      company={ctx.company}
      companies={companies}
      isPlatformAdmin={ctx.user.isPlatformAdmin}
      brand={brand ? { name: brand.displayName ?? brand.companyName, logoUrl: brand.logoUrl } : null}
      notices={ctx.company && (ctx.features.includes("conversations") || ctx.features.includes("crm")) ? { admin: isCompanyAdmin(ctx) } : null}
    >
      {children}
    </Shell>
    </>
  );
}
