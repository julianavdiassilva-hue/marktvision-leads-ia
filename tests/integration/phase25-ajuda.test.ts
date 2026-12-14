import { describe, expect, it } from "vitest";
import { HELP_GUIDES, visibleGuides } from "@/lib/help";
import { MAIN_NAV } from "@/lib/navigation";
import { ruleFor } from "@/lib/route-guard";
import { SELLER_DEFAULT_FEATURES, FEATURE_KEYS } from "@/lib/features";

describe("Fase 25 — Ajuda (passo a passo de cada ferramenta)", () => {
  it("aba Ajuda está no menu para todos e não exige empresa", () => {
    const item = MAIN_NAV.find((i) => i.href === "/ajuda");
    expect(item?.anyOf).toEqual([]);
    expect(ruleFor("/ajuda")).toBeUndefined();
  });

  it("cada ferramenta do menu tem um passo a passo com as mesmas regras de acesso", () => {
    for (const nav of MAIN_NAV.filter((i) => !["/ajuda", "/configuracoes"].includes(i.href))) {
      const g = HELP_GUIDES.find((x) => x.href === nav.href);
      expect(g, `sem guia para ${nav.href}`).toBeTruthy();
      expect(!!g!.adminOnly).toBe(!!nav.adminOnly);
      for (const f of g!.anyOf) expect(nav.anyOf).toContain(f);
      expect(g!.steps.length).toBeGreaterThan(1);
    }
    expect(new Set(HELP_GUIDES.map((g) => g.id)).size).toBe(HELP_GUIDES.length);
  });

  it("vendedor só vê a ajuda das ferramentas liberadas (sem áreas administrativas)", () => {
    const ids = visibleGuides(SELLER_DEFAULT_FEATURES, false).map((g) => g.id);
    expect(ids).toContain("conversas");
    expect(ids).toContain("meu-whatsapp");
    for (const adm of ["chatbot", "contexto", "equipe", "identidade", "whatsapp", "campanhas"]) expect(ids).not.toContain(adm);
    const all = visibleGuides(FEATURE_KEYS, true).map((g) => g.id);
    expect(all).toHaveLength(HELP_GUIDES.length);
    expect(visibleGuides([], false).map((g) => g.id)).toEqual(["primeiros-passos"]);
  });
});
