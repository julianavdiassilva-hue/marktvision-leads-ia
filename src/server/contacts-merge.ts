/**
 * Junta dois cadastros do MESMO cliente (ex.: um criado pelo código @lid do WhatsApp e outro pelo telefone).
 * Tudo do cadastro `fromId` (conversas, mensagens, etiquetas, listas, campanhas, oportunidades, vendas, histórico)
 * passa para `intoId`, que fica com o telefone e o código. Deve rodar dentro de uma transação (withScope).
 */
import type { Db } from "./db";
import { realName } from "./integrations/whatsapp/lid";

export async function mergeContacts(db: Db, companyId: string, fromId: string, intoId: string) {
  if (fromId === intoId) return intoId;
  const from = await db.maybeOne<{ id: string; name: string | null; wa_user_id: string | null; owner_user_id: string | null; notes: string | null; commercial_status: string }>(
    `select id, name, wa_user_id, owner_user_id, notes, commercial_status from contacts where id = $1 and company_id = $2`, [fromId, companyId]);
  if (!from) return intoId;

  // conversas: no mesmo número de WhatsApp vira UMA conversa (mensagens juntas); nos demais, só troca o contato
  const convs = await db.query<{ id: string; whatsapp_connection_id: string | null; assigned_user_id: string | null; archived_at: string | null; unread_count: number }>(
    `select id, whatsapp_connection_id, assigned_user_id, archived_at, unread_count from conversations where contact_id = $1`, [fromId]);
  for (const cv of convs) {
    const twin = await db.maybeOne<{ id: string }>(
      `select id from conversations where company_id = $1 and contact_id = $2 and whatsapp_connection_id is not distinct from $3`, [companyId, intoId, cv.whatsapp_connection_id]);
    if (!twin) { await db.exec(`update conversations set contact_id = $2 where id = $1`, [cv.id, intoId]); continue; }
    await db.exec(`update messages set conversation_id = $2, contact_id = $3 where conversation_id = $1`, [cv.id, twin.id, intoId]);
    await db.exec(`update opportunities set conversation_id = $2 where conversation_id = $1`, [cv.id, twin.id]);
    await db.exec(`update lead_assignments set conversation_id = $2 where conversation_id = $1`, [cv.id, twin.id]);
    await db.exec(
      `update conversations t set assigned_user_id = coalesce(t.assigned_user_id, $2),
              archived_at = case when t.archived_at is null or $3::timestamptz is null then null else greatest(t.archived_at, $3::timestamptz) end,
              unread_count = t.unread_count + $4,
              last_message_at = m.last_at, last_message_preview = coalesce(m.preview, t.last_message_preview)
         from (select max(created_at) as last_at, (array_agg(left(coalesce(body, ''), 160) order by created_at desc))[1] as preview
                 from messages where conversation_id = $1) m
        where t.id = $1`, [twin.id, cv.assigned_user_id, cv.archived_at, cv.unread_count]);
    await db.exec(`delete from conversations where id = $1`, [cv.id]);
  }

  for (const t of ["messages", "opportunities", "sales", "domain_events", "lead_assignments", "crm_activities"])
    await db.exec(`update ${t} set contact_id = $2 where contact_id = $1`, [fromId, intoId]);
  await db.exec(`insert into contact_tags (company_id, contact_id, tag_id, source, applied_by) select company_id, $2, tag_id, source, applied_by from contact_tags where contact_id = $1 on conflict do nothing`, [fromId, intoId]);
  await db.exec(`insert into contact_list_members (company_id, list_id, contact_id) select company_id, list_id, $2 from contact_list_members where contact_id = $1 on conflict do nothing`, [fromId, intoId]);
  // campanha: se o cliente estava nos dois cadastros da mesma campanha, fica o registro já existente
  await db.exec(`update campaign_contacts cc set contact_id = $2 where contact_id = $1
                   and not exists (select 1 from campaign_contacts x where x.campaign_id = cc.campaign_id and x.contact_id = $2)`, [fromId, intoId]);

  const into = await db.one<{ name: string | null }>(`select name from contacts where id = $1`, [intoId]);
  const keepName = !realName(into.name) && realName(from.name) && from.name !== "Contato WhatsApp" ? from.name : null;
  await db.exec(`delete from contacts where id = $1`, [fromId]); // libera o código @lid (índice único)
  await db.exec(
    `update contacts set wa_user_id = coalesce(wa_user_id, $2), name = coalesce($3, name), owner_user_id = coalesce(owner_user_id, $4),
            notes = case when $5::text is null then notes when notes is null then $5 else notes || E'\n' || $5 end
      where id = $1`, [intoId, from.wa_user_id, keepName, from.owner_user_id, from.notes]);
  return intoId;
}
