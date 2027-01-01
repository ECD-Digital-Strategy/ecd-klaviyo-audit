-- Remove client EXECUTE from the three trigger-only Advisor findings.
begin;

do $migration$
declare
  undo constant boolean := false;
  names constant text[] := array[
    'documents_block_signed_mutation',
    'enforce_sign_in_domain',
    'proposals_block_signed_content_mutation'
  ];
  restricted_acl constant aclitem[] := array['postgres=X/postgres', 'service_role=X/postgres']::aclitem[];
  original_acl constant aclitem[] := restricted_acl ||
    array['=X/postgres', 'anon=X/postgres', 'authenticated=X/postgres']::aclitem[];
  name text;
  signature text;
  routine oid;
  actual aclitem[];
  expected aclitem[];
  phase integer;
  restricted boolean;
begin
  if current_user <> 'postgres' then
    raise exception 'run as postgres, not %', current_user;
  end if;
  perform pg_catalog.set_config('search_path', '', true);

  for phase in 1..3 loop
    restricted := case when phase = 3 then not undo else undo end;
    foreach name in array names loop
      signature := format('public.%I()', name);
      if phase = 2 then
        if undo then
          execute format('grant execute on function %s to public, anon, authenticated', signature);
        else
          execute format('revoke execute on function %s from public, anon, authenticated', signature);
        end if;
        continue;
      end if;

      select p.oid, p.proacl into routine, actual
      from pg_catalog.pg_proc p
      where p.oid = pg_catalog.to_regprocedure(signature)
        and p.proowner = 'postgres'::regrole and p.prokind = 'f' and p.prosecdef
        and p.prorettype = 'trigger'::regtype and not p.proretset;

      if routine is null then
        raise exception '% missing or does not match the expected SECURITY DEFINER trigger routine', signature;
      end if;

      expected := case when restricted then restricted_acl else original_acl end;
      if (actual @> expected and expected @> actual
          and cardinality(actual) = cardinality(expected)) is distinct from true then
        raise exception '% does not match expected direct EXECUTE ACL (phase %, actual %, expected %)',
          signature, phase, actual, expected;
      end if;

      if pg_catalog.has_function_privilege('public', routine, 'EXECUTE') is distinct from (not restricted)
         or pg_catalog.has_function_privilege('anon', routine, 'EXECUTE') is distinct from (not restricted)
         or pg_catalog.has_function_privilege('authenticated', routine, 'EXECUTE') is distinct from (not restricted)
         or not pg_catalog.has_function_privilege('service_role', routine, 'EXECUTE') then
        raise exception '% does not match expected effective EXECUTE (phase %)', signature, phase;
      end if;
    end loop;
  end loop;
end
$migration$;

commit;
