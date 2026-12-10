-- WhatsApp do vendedor: número corporativo ligado ao perfil de UMA pessoa.
-- Tudo que entra nele vai sempre para o dono; não entra no rodízio, nos disparos nem no chatbot automático.
alter table whatsapp_connections add column if not exists owner_user_id uuid references users(id) on delete set null;
create unique index if not exists wa_owner_uq on whatsapp_connections (company_id, owner_user_id) where owner_user_id is not null;

-- motivo de distribuição "personal" (lead do WhatsApp do próprio vendedor: não conta no rodízio da central)
alter table lead_assignments drop constraint if exists lead_assignments_reason_check;
alter table lead_assignments add constraint lead_assignments_reason_check check (reason in ('auto', 'history', 'transfer', 'assumed', 'personal'));
