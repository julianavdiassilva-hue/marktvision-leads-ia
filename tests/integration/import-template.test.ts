import { describe, expect, it } from "vitest";
import { IMPORT_FIELDS, suggestMapping, TEMPLATE_COLUMNS } from "@/lib/import-mapping";

describe("Modelo de planilha para importação", () => {
  it("cobre todos os campos importáveis e cada coluna é reconhecida automaticamente no campo certo", () => {
    expect(TEMPLATE_COLUMNS.map((c) => c.field).sort()).toEqual(IMPORT_FIELDS.map((f) => f.key).sort());
    const map = suggestMapping(TEMPLATE_COLUMNS.map((c) => c.header));
    TEMPLATE_COLUMNS.forEach((c, i) => expect(map[c.field], c.header).toBe(i));
  });
});
