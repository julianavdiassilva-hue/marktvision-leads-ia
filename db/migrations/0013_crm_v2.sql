-- CRM Comercial v2: prioridade, produto, tempo na etapa, atividades (notas, tarefas, ligações, propostas,
-- movimentações), prazos por etapa, vários funis, filtros salvos, automações e notificações.
-- Nenhum dado existente é apagado.

-- Funis: configurações (campos exibidos nos cartões) e ordem
alter table pipelines add column if not exists settings jsonb not null default '{}'::jsonb;
alter table pipelines add column if not exists position int not null default 0;

-- Etapas: prazo máximo de atendimento na etapa (horas)
alter table pipeline_stages add column if not exists sla_hours int check (sla_hours is null or sla_hours between 1 and 8760);

-- Negociações
alter table opportunities add column if not exists priority text not null default 'normal' check (priority in ('low', 'normal', 'high'));
alter table opportunities add column if not exists product text;
alter table opportunities add column if not exists stage_entered_at timestamptz;
alter table opportunities add column if not exists last_activity_at timestamptz;
update opportunities set stage_entered_at = coalesce(stage_entered_at, won_at, lost_at, updated_at, created_at) where stage_entered_at is null;
alter table opportunities alter column stage_entered_at set default now();
alter table opportunities alter column stage_entered_at set not null;
create index if not exists opp_followup_idx on opportunities (company_id, next_follow_up_at) where status = 'open' and next_follow_up_at is not null;
create index if not exists opp_pipeline_status_idx on opportunities (company_id, pipeline_id, status);

-- Atividades da negociação / do contato (histórico, anotações, tarefas, ligações, propostas)
create table crm_activities (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references companies(id) on delete cascade,
  opportunity_id   uuid references opportunities(id) on delete cascade,
  contact_id       uuid not null references contacts(id) on delete cascade,
  user_id          uuid references users(id) on delete set null,
  type             text not null check (type in ('note', 'task', 'call', 'proposal', 'stage', 'won', 'lost', 'reopened', 'owner', 'created', 'followup')),
  title            text,
  body             text,
  amount           numeric(14,2),
  due_at           timestamptz,
  done_at          timestamptz,
  data             jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now()
);
create index crm_activities_opp_idx on crm_activities (opportunity_id, created_at desc);
create index crm_activities_tasks_idx on crm_activities (company_id, due_at) where type = 'task' and done_at is null;

-- Filtros salvos por usuário
create table crm_saved_filters (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references companies(id) on delete cascade,
  user_id     uuid not null references users(id) on delete cascade,
  name        text not null check (length(btrim(name)) between 1 and 60),
  filters     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  unique (user_id, company_id, name)
);

-- Regras de automação comercial por empresa
create table crm_settings (
  company_id  uuid primary key references companies(id) on delete cascade,
  settings    jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

-- Notificações (alertas das automações) por usuário
create table notifications (
  id          bigserial primary key,
  company_id  uuid not null references companies(id) on delete cascade,
  user_id     uuid not null references users(id) on delete cascade,
  kind        text not null,
  title       text not null,
  body        text,
  link        text,
  dedupe_key  text not null,
  read_at     timestamptz,
  created_at  timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index notifications_user_idx on notifications (user_id, id desc);

do $$
declare t text;
begin
  foreach t in array array['crm_activities', 'crm_saved_filters', 'crm_settings', 'notifications'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy tenant_isolation on %I using (app_bypass() or company_id = app_company_id()) with check (app_bypass() or company_id = app_company_id())', t);
    if exists (select 1 from pg_roles where rolname = 'mv_app') then
      execute format('grant select, insert, update, delete on %I to mv_app', t);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'mv_app') then
    execute 'grant usage, select on sequence notifications_id_seq to mv_app';
  end if;
end $$;

-- Funil padrão das NOVAS empresas: 8 etapas com cores
create or replace function create_default_pipeline() returns trigger
language plpgsql as $$
declare p uuid;
begin
  insert into pipelines (company_id, name, is_default) values (new.id, 'Funil comercial', true) returning id into p;
  insert into pipeline_stages (company_id, pipeline_id, name, position, kind, color) values
    (new.id, p, 'Novo lead',         1, 'open', '#94A3B8'),
    (new.id, p, 'Primeiro contato',  2, 'open', '#38BDF8'),
    (new.id, p, 'Em atendimento',    3, 'open', '#2563EB'),
    (new.id, p, 'Lead qualificado',  4, 'open', '#7C3AED'),
    (new.id, p, 'Proposta enviada',  5, 'open', '#F97316'),
    (new.id, p, 'Em negociação',     6, 'open', '#EAB308'),
    (new.id, p, 'Venda realizada',   7, 'won',  '#16A34A'),
    (new.id, p, 'Venda perdida',     8, 'lost', '#DC2626');
  insert into ai_settings (company_id) values (new.id);
  return new;
end $$;

-- Funis padrão JÁ existentes: novas cores e ordem, "Perdido" vira "Venda perdida".
-- A etapa antiga "Aguardando retorno" só é removida se estiver vazia (nenhuma negociação é apagada).
delete from pipeline_stages s where s.name = 'Aguardando retorno' and s.kind = 'open'
  and exists (select 1 from pipelines p where p.id = s.pipeline_id and p.is_default)
  and not exists (select 1 from opportunities o where o.stage_id = s.id);
update pipeline_stages s set name = 'Venda perdida' where s.name = 'Perdido' and s.kind = 'lost'
  and exists (select 1 from pipelines p where p.id = s.pipeline_id and p.is_default);
update pipeline_stages s set color = v.color, position = v.pos
  from (values ('Novo lead', '#94A3B8', 1), ('Primeiro contato', '#38BDF8', 2), ('Em atendimento', '#2563EB', 3), ('Lead qualificado', '#7C3AED', 4),
               ('Proposta enviada', '#F97316', 5), ('Em negociação', '#EAB308', 6), ('Aguardando retorno', '#0EA5E9', 7),
               ('Venda realizada', '#16A34A', 8), ('Venda perdida', '#DC2626', 9)) as v(name, color, pos)
 where s.name = v.name and exists (select 1 from pipelines p where p.id = s.pipeline_id and p.is_default);
