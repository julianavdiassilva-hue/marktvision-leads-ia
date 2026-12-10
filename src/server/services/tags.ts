import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AuthContext } from "../auth/core";
import { withScope } from "../db";
import { forbidden, invalid, notFound } from "../errors";
import { applyAutoTag, normPhrase, PAID_TRAFFIC_TAG, paidTrafficOf } from "../messaging";
import { assertCompany, assertFeature, isCompanyAdmin, scopeOf } from "../guards";
import { parse, requiredText, uuid } from "../validation";

const tagSchema = z.object({
  name: requiredText("o nome da etiqueta", 60),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Cor inválida."),
});
export const TAG_COLORS = ["#008C48", "#0E7490", "#2563EB", "#7C3AED", "#C026D3", "#DC2626", "#EA580C", "#CA8A04", "#4B5563", "#0F766E"];

export type TagRow = { id: string; name: string; color: string; contacts: number };

export async function listTags(ctx: AuthContext) {
  const companyId = assertCompany(ctx);
  return withScope(scopeOf(ctx), (db) => db.query<TagRow>(
    `select t.id, t.name, t.color, (select count(*)::int from contact_tags ct where ct.tag_id = t.id) as contacts
       from tags t where t.company_id = $1 order by t.name`, [companyId]));
}

export async function createTag(ctx: AuthContext, raw: z.input<typeof tagSchema>) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "tags");
  const i = parse(tagSchema, raw);
  return withScope(scopeOf(ctx), async (db) => {
    const id = randomUUID();
    await db.exec(`insert into tags (id, company_id, name, color) values ($1,$2,$3,$4)`, [id, companyId, i.name, i.color.toUpperCase()]);
    return { id };
  });
}

export async function updateTag(ctx: AuthContext, tagId: string, raw: z.input<typeof tagSchema>) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "tags");
  if (!isCompanyAdmin(ctx)) throw forbidden("Somente o administrador da empresa edita etiquetas.");
  parse(uuid, tagId);
  const i = parse(tagSchema, raw);
  return withScope(scopeOf(ctx), async (db) => {
    const n = await db.exec(`update tags set name=$3, color=$4 where id=$1 and company_id=$2`, [tagId, companyId, i.name, i.color.toUpperCase()]);
    if (!n) throw notFound("Etiqueta não encontrada.");
  });
}

export async function deleteTag(ctx: AuthContext, tagId: string) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "tags");
  if (!isCompanyAdmin(ctx)) throw forbidden("Somente o administrador da empresa exclui etiquetas.");
  parse(uuid, tagId);
  return withScope(scopeOf(ctx), async (db) => {
    const n = await db.exec(`delete from tags where id=$1 and company_id=$2`, [tagId, companyId]);
    if (!n) throw notFound("Etiqueta não encontrada.");
  });
}

// ---------------------------------------------------------------------
// Etiqueta automática "LEAD TRÁFEGO PAGO"
// ---------------------------------------------------------------------
const phrasesSchema = z.array(z.string().trim().max(300, "Cada frase pode ter até 300 caracteres.")).max(30, "Cadastre no máximo 30 frases.");

export async function getPaidTrafficRules(ctx: AuthContext) {
  const companyId = assertCompany(ctx);
  return withScope(scopeOf(ctx), async (db) => {
    const r = await db.one<{ p: string[] | null; tagged: number }>(
      `select lead_rules->'paidTrafficPhrases' as p,
              (select count(*)::int from contact_tags ct join tags t on t.id = ct.tag_id where t.company_id = $1 and lower(t.name) = lower($2)) as tagged
         from companies where id = $1`, [companyId, PAID_TRAFFIC_TAG.name]);
    return { phrases: r.p ?? [], tagged: r.tagged };
  });
}

/** Salva as frases prontas dos anúncios e etiqueta quem já chegou com elas nos últimos 30 dias. */
export async function savePaidTrafficPhrases(ctx: AuthContext, raw: string[]) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "tags");
  if (!isCompanyAdmin(ctx)) throw forbidden("Somente o administrador da empresa configura as etiquetas automáticas.");
  const list = parse(phrasesSchema, raw).filter(Boolean);
  const short = list.find((p) => normPhrase(p).length < 6);
  if (short) throw invalid(`A frase "${short}" é curta demais: use um trecho maior da mensagem do anúncio (ex.: "gostaria de saber mais sobre os cursos").`);
  const phrases = [...new Set(list)];
  // companies só é gravável pelo bypass (mesmo padrão dos dados cadastrais): system=on só para a própria linha, id vindo da sessão
  await withScope({ ...scopeOf(ctx), system: true }, (db) =>
    db.exec(`update companies set lead_rules = jsonb_set(lead_rules, '{paidTrafficPhrases}', $2::jsonb) where id = $1`, [companyId, JSON.stringify(phrases)]));
  if (!phrases.length) return { applied: 0 };
  return withScope(scopeOf(ctx), async (db) => {
    const rows = await db.query<{ contact_id: string; body: string }>(
      `select distinct on (m.contact_id, m.body) m.contact_id, m.body from messages m
        where m.company_id = $1 and m.direction = 'inbound' and m.body is not null and m.created_at > now() - interval '30 days' limit 50000`, [companyId]);
    const ids = [...new Set(rows.filter((r) => paidTrafficOf({}, r.body, phrases)).map((r) => r.contact_id))];
    const applied = await applyAutoTag(db, companyId, ids, PAID_TRAFFIC_TAG);
    return { applied };
  });
}
