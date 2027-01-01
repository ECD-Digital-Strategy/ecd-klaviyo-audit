create role anon;
create role authenticated;
create role service_role;
create role supabase_auth_admin;

alter default privileges in schema public
  grant execute on functions to anon, authenticated, service_role;

create schema auth;
create table auth.users (id uuid primary key, email text);
grant usage on schema auth to supabase_auth_admin;
grant insert on auth.users to supabase_auth_admin;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

create table public.profiles (
  id uuid primary key,
  role text,
  app_access jsonb,
  name text,
  email text,
  signature_image text
);
alter table public.profiles enable row level security;

create table public.documents (
  id int primary key, title text, content text, recipient_name text,
  recipient_email text, signed_at timestamptz
);
create table public.document_signatures (document_id int, signer_role text);
create table public.proposals (
  id int primary key, title text, content_blocks jsonb, discount_type text,
  discount_value numeric, discount_applies_to text, discount_label text,
  include_contracts boolean, contract_overrides jsonb, contracts_snapshot jsonb
);
create table public.proposal_signatures (proposal_id int, role text);
grant select, update on public.documents, public.proposals to authenticated;

\ir ../migrations/20260825120000_restrict_sign_in_domain.sql
\ir ../migrations/20261110140000_proposals_freeze_after_client_signature.sql

create trigger trg_documents_signed_immutable before update on public.documents
  for each row execute function public.documents_block_signed_mutation();

\ir ../migrations/20260326120000_fix_profiles_rls_recursion.sql
\ir ../migrations/20260823080000_enforce_app_access_rls.sql
\ir ../migrations/20261028140000_staff_signers.sql
\ir ../migrations/20261102240000_invoice_sending.sql

create table public.fixture_audit_messages (id integer);
create table public.fixture_xero_connection (id integer);
alter table public.fixture_audit_messages enable row level security;
alter table public.fixture_xero_connection enable row level security;
grant select on public.fixture_audit_messages, public.fixture_xero_connection to anon, authenticated;
create policy app_access on public.fixture_audit_messages for select to public
  using (public.has_app_access('audits'));
create policy admin_only on public.fixture_xero_connection for select to public
  using (public.is_admin());

insert into public.fixture_audit_messages values (1);
insert into public.fixture_xero_connection values (1);
insert into auth.users values
  ('00000000-0000-0000-0000-000000000001', 'audit-admin@ecdigitalstrategy.com'),
  ('00000000-0000-0000-0000-000000000002', 'audit-member@ecdigitalstrategy.com');
insert into public.profiles values
  ('00000000-0000-0000-0000-000000000001', 'admin', '{}', 'Admin', 'audit-admin@ecdigitalstrategy.com', null),
  ('00000000-0000-0000-0000-000000000002', 'auditor', '{"audits":false}', 'Member', 'audit-member@ecdigitalstrategy.com', null);
insert into public.mailbox_connections (user_id, email, refresh_token_ciphertext, refresh_token_iv)
  values ('00000000-0000-0000-0000-000000000001', 'mailbox@example.test', 'fixture', 'fixture');
insert into public.documents (id, title) values (1, 'signed'), (2, 'draft');
insert into public.document_signatures values (1, 'recipient');
insert into public.proposals (id, title) values (1, 'signed'), (2, 'draft');
insert into public.proposal_signatures values (1, 'client');

create function public.crm_proposal_feed(text) returns jsonb language sql security definer as $$
  select case when $1 = 'fixture-key' then '"feed"'::jsonb end
$$;
create function public.crm_proposal_scope(text, uuid) returns jsonb language sql security definer as $$
  select case when $1 = 'fixture-key' then '"scope"'::jsonb end
$$;
create function public.hub_proposals(text, text[], text[], text, uuid, integer, text[], boolean, integer)
returns jsonb language sql security definer as $$
  select case when $1 = 'fixture-key' then '"hub"'::jsonb end
$$;
revoke execute on function
  public.crm_proposal_feed(text),
  public.crm_proposal_scope(text, uuid),
  public.hub_proposals(text, text[], text[], text, uuid, integer, text[], boolean, integer)
  from public;

create table fixture_baseline as
select oid, proname, prorettype = 'trigger'::regtype as closes,
       pg_get_functiondef(oid) as definition, proacl
from pg_proc
where pronamespace = 'public'::regnamespace and prosecdef;

create function check_fixture_acl(locked boolean) returns integer language plpgsql as $$
declare
  target record;
  caller text;
  effective boolean;
  expected_grant boolean;
  warnings integer := 0;
begin
  if (select count(*) from fixture_baseline) <> 10 then
    raise exception 'fixture should have 10 routines';
  end if;
  for target in select * from fixture_baseline loop
    if pg_get_functiondef(target.oid) is distinct from target.definition then
      raise exception '% definition changed', target.proname;
    end if;
    foreach caller in array array['public', 'anon', 'authenticated', 'service_role'] loop
      effective := has_function_privilege(caller, target.oid, 'execute');
      expected_grant := case caller
        when 'public' then target.proname = 'has_app_access' or (target.closes and not locked)
        when 'anon' then (target.closes and not locked) or
          (not target.closes and target.proname not in ('invoice_senders', 'staff_signers'))
        when 'authenticated' then not target.closes or not locked
        else true
      end;
      if effective is distinct from expected_grant then
        raise exception '% execute for %: expected %', target.proname, caller, expected_grant;
      end if;
      if effective and caller in ('anon', 'authenticated') then
        warnings := warnings + 1;
      end if;
    end loop;
    if exists (
      with expected as (
        select a.* from aclexplode(target.proacl) a
        where not (locked and target.closes and a.grantee in (0, 'anon'::regrole, 'authenticated'::regrole))
      ), actual as (
        select a.* from pg_proc p cross join lateral aclexplode(p.proacl) a
        where p.oid = target.oid
      )
      (select * from expected except select * from actual)
      union all
      (select * from actual except select * from expected)
    ) then
      raise exception '% direct ACL differs from the expected fixture grants', target.proname;
    end if;
  end loop;
  return warnings;
end
$$;
