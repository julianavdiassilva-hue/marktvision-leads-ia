-- Registro de cada distribuição de lead para um vendedor (painel do administrador e avisos em tempo real).
create table lead_assignments (
  id               bigserial primary key,
  company_id       uuid not null references companies(id) on delete cascade,
  conversation_id  uuid not null references conversations(id) on delete cascade,
  contact_id       uuid not null references contacts(id) on delete cascade,
  user_id          uuid not null references users(id) on delete cascade,
  reason           text not null check (reason in ('auto', 'history', 'transfer', 'assumed')),
  assigned_by      uuid references users(id) on delete set null,   -- null = automático
  preview          text,
  created_at       timestamptz not null default now()
);
create index lead_assignments_company_idx on lead_assignments (company_id, id desc);
create index lead_assignments_user_idx on lead_assignments (user_id, id desc);

alter table lead_assignments enable row level security;
alter table lead_assignments force row level security;
create policy tenant_isolation on lead_assignments
  using (app_bypass() or company_id = app_company_id()) with check (app_bypass() or company_id = app_company_id());
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'mv_app') then
    execute 'grant select, insert, update, delete on lead_assignments to mv_app';
    execute 'grant usage, select on sequence lead_assignments_id_seq to mv_app';
  end if;
end $$;
