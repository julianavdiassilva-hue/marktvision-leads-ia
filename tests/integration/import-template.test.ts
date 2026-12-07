import { describe, expect, it } from "vitest";
import { IMPORT_FIELDS, suggestMapping, TEMPLATE_COLUMNS } from "@/lib/import-mapping";

describe("Modelo de planilha para importação", () => {
  it("tem só Nome e Telefone, reconhecidos automaticamente, com telefone só em dígitos", () => {
    expect(TEMPLATE_COLUMNS.map((c) => c.header)).toEqual(["Nome", "Telefone"]);
    expect(IMPORT_FIELDS.some((f) => f.key === "phone")).toBe(true);
    for (const e of TEMPLATE_COLUMNS[1].example) expect(e).toMatch(/^\d{11}$/);
    const map = suggestMapping(TEMPLATE_COLUMNS.map((c) => c.header));
    TEMPLATE_COLUMNS.forEach((c, i) => expect(map[c.field], c.header).toBe(i));
  });
});
