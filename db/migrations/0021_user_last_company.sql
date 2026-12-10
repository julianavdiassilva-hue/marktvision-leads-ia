-- Usuário com acesso a várias empresas: lembra a última empresa escolhida para abrir nela no próximo login.
alter table users add column if not exists last_company_id uuid references companies(id) on delete set null;

-- Quantas empresas ATIVAS o login tem além da informada. Atravessa o isolamento (RLS) só para devolver um
-- número — nunca quais empresas —, para o administrador de uma empresa não alterar login/senha de quem
-- também acessa outras empresas.
create or replace function user_other_companies(p_user uuid, p_company uuid) returns int
  language sql stable security definer set search_path = public as $$
  select count(*)::int from company_memberships
   where user_id = p_user and is_active and company_id is distinct from p_company
$$;
revoke all on function user_other_companies(uuid, uuid) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'mv_app') then
    execute 'grant execute on function user_other_companies(uuid, uuid) to mv_app';
  end if;
end $$;
