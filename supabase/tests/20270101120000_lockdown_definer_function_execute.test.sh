#!/usr/bin/env bash
set -euo pipefail

repo="$(cd -- "$(dirname -- "$0")/../.." && pwd)"
name=20270101120000_lockdown_definer_function_execute
forward="/work/supabase/migrations/$name.sql"
undo="/work/supabase/migrations_undo/$name"_undo.sql
container="$(timeout 120 docker run -d --rm --network none \
  --mount "type=bind,source=$repo,target=/work,readonly" \
  -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17)"
trap 'timeout 20 docker rm -f "$container" >/dev/null' EXIT

pg() {
  timeout 30 docker exec -i "$container" psql -XqAt -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"
}

expect_failure() {
  local expected="$1" output
  shift
  if output="$(pg "$@" 2>&1)" || [[ "$output" != *"$expected"* ]]; then
    printf 'Expected rejection containing %s, got:\n%s\n' "$expected" "$output" >&2
    return 1
  fi
}

for ((i = 0; i < 60; i++)); do
  if timeout 2 docker exec "$container" pg_isready -q -h 127.0.0.1 -U postgres; then
    break
  fi
  sleep 1
done
version="$(pg -c 'show server_version')"
[[ "$version" == 17.* ]]
printf 'PostgreSQL %s\n' "$version"

pg -f "/work/supabase/tests/$name"_fixture.sql
[[ "$(pg -c 'select check_fixture_acl(false)')" == 18 ]]
expect_failure 'run as postgres, not authenticated' -c 'set role authenticated' -f "$forward"
printf 'PASS: baseline has 18 warning pairs; postgres executor guard rejects authenticated\n'

pg -c 'revoke execute on function public.proposals_block_signed_content_mutation() from anon'
expect_failure 'public.proposals_block_signed_content_mutation() does not match expected direct EXECUTE ACL' -f "$forward"
pg -c 'grant execute on function public.proposals_block_signed_content_mutation() to anon'
[[ "$(pg -c 'select check_fixture_acl(false)')" == 18 ]]

pg -c 'grant service_role to authenticated'
expect_failure 'does not match expected effective EXECUTE (phase 3)' -f "$forward"
pg -c 'revoke service_role from authenticated'
[[ "$(pg -c 'select check_fixture_acl(false)')" == 18 ]]
printf 'PASS: direct ACL drift is rejected and inherited EXECUTE rolls back the forward changes\n'

pg -f "$forward"
[[ "$(pg -c 'select check_fixture_acl(true)')" == 12 ]]
printf 'PASS: forward closes 6 trigger warning pairs and preserves all 12 kept pairs and service-role grants\n'

expect_failure 'Document has been signed; its content and recipient are immutable' -c \
  "set role authenticated; update public.documents set title = 'changed' where id = 1"
expect_failure 'Proposal has client signatures; its content, pricing and contracts are immutable' -c \
  "set role authenticated; update public.proposals set title = 'changed' where id = 1"
expect_failure 'Accounts are limited to ECD Digital Strategy addresses' -c \
  "set role supabase_auth_admin; insert into auth.users values ('00000000-0000-0000-0000-000000000003', 'outside@example.test')"
expect_failure 'permission denied for function staff_signers' -c \
  'set role anon; select * from public.staff_signers()'
expect_failure 'permission denied for function invoice_senders' -c \
  'set role anon; select * from public.invoice_senders()'

pg <<'SQL'
set role supabase_auth_admin;
insert into auth.users values ('00000000-0000-0000-0000-000000000003', 'fixture@ecdigitalstrategy.com');
reset role;

set role anon;
do $$begin
  if exists (select from public.fixture_audit_messages)
     or exists (select from public.fixture_xero_connection) then
    raise exception 'anon bypassed RLS';
  end if;
  if public.crm_proposal_feed('fixture-key') is distinct from '"feed"'::jsonb
     or public.crm_proposal_scope('fixture-key', null) is distinct from '"scope"'::jsonb
     or public.hub_proposals('fixture-key', null, null, null, null, 1, null, false, 0)
       is distinct from '"hub"'::jsonb then
    raise exception 'keyed anon caller lost access';
  end if;
  if public.crm_proposal_feed('wrong-key') is not null
     or public.crm_proposal_scope('wrong-key', null) is not null
     or public.hub_proposals('wrong-key', null, null, null, null, 1, null, false, 0) is not null then
    raise exception 'bad integration key was accepted';
  end if;
end$$;
reset role;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$begin
  if (select count(*) from public.fixture_audit_messages) <> 1
     or (select count(*) from public.fixture_xero_connection) <> 1 then
    raise exception 'the admin lost its RLS access';
  end if;
  if (select count(*) from public.staff_signers()) <> 2
     or (select email from public.invoice_senders()) is distinct from 'mailbox@example.test' then
    raise exception 'signed-in RPC access changed';
  end if;
  update public.documents set title = 'edited draft' where id = 2;
  if not found then raise exception 'draft document update failed'; end if;
  update public.proposals set title = 'edited draft' where id = 2;
  if not found then raise exception 'draft proposal update failed'; end if;
end$$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$begin
  if exists (select from public.fixture_audit_messages)
     or exists (select from public.fixture_xero_connection) then
    raise exception 'restricted member bypassed RLS';
  end if;
end$$;
reset role;

set role service_role;
do $$begin
  if public.crm_proposal_feed('fixture-key') is distinct from '"feed"'::jsonb then
    raise exception 'service_role lost its EXECUTE grant';
  end if;
end$$;
SQL
printf 'PASS: all three triggers still enforce their rules; RLS, keyed anon RPCs and signed-in RPCs still work\n'

pg -c 'grant execute on function public.proposals_block_signed_content_mutation() to anon'
expect_failure 'public.proposals_block_signed_content_mutation() does not match expected direct EXECUTE ACL' -f "$undo"
pg -c 'revoke execute on function public.proposals_block_signed_content_mutation() from anon'
[[ "$(pg -c 'select check_fixture_acl(true)')" == 12 ]]
printf 'PASS: undo rejects late ACL drift atomically\n'

pg -f "$undo"
[[ "$(pg -c 'select check_fixture_acl(false)')" == 18 ]]
printf 'PASS: undo restores the original 18 warning pairs and direct grants without changing definitions\n'
