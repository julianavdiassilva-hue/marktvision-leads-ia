-- Índices para os relatórios detalhados (respostas dos disparos por dia, distribuições por vendedor e dia).
create index if not exists cc_company_sent on campaign_contacts (company_id, sent_at) where sent_at is not null;
create index if not exists cc_company_replied on campaign_contacts (company_id, replied_at) where replied_at is not null;
create index if not exists lead_assignments_company_created on lead_assignments (company_id, created_at);
create index if not exists messages_company_dir_created on messages (company_id, direction, created_at);
