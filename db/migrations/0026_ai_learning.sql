-- Agente de IA que aprende com a comunicação dos vendedores.
alter table ai_settings
  add column if not exists human_style       boolean not null default true,   -- conversa natural (não robotizada)
  add column if not exists use_learning      boolean not null default true,   -- usar guia e exemplos aprendidos
  add column if not exists learned_playbook  text,                            -- guia de comunicação (gerado e editável)
  add column if not exists learning_status   text not null default 'idle' check (learning_status in ('idle','running','done','failed')),
  add column if not exists learning_error    text,
  add column if not exists learning_stats    jsonb not null default '{}'::jsonb,
  add column if not exists learned_at        timestamptz;

-- Exemplos reais: o que o cliente disse -> como o vendedor respondeu (anonimizados). Fonte: aprendizado automático ou cadastro manual.
create table ai_examples (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references companies(id) on delete cascade,
  situation        text not null check (length(situation) between 1 and 1200),
  reply            text not null check (length(reply) between 1 and 1500),
  source           text not null default 'learned' check (source in ('learned','manual')),
  outcome          text check (outcome in ('sale','opportunity','replied')),
  score            int not null default 0,
  seller_user_id   uuid references users(id) on delete set null,
  conversation_id  uuid references conversations(id) on delete set null,
  enabled          boolean not null default true,
  created_by       uuid references users(id) on delete set null,
  created_at       timestamptz not null default now(),
  tsv              tsvector generated always as (to_tsvector('portuguese', situation)) stored
);
create index ai_examples_company_idx on ai_examples (company_id, enabled, score desc);
create index ai_examples_tsv_idx on ai_examples using gin (tsv);

do $$
begin
  execute 'alter table ai_examples enable row level security';
  execute 'alter table ai_examples force row level security';
  execute 'create policy tenant_isolation on ai_examples using (app_bypass() or company_id = app_company_id()) with check (app_bypass() or company_id = app_company_id())';
  if exists (select 1 from pg_roles where rolname = 'mv_app') then
    execute 'grant select, insert, update, delete on ai_examples to mv_app';
  end if;
end $$;
