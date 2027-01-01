# Klaviyo Audit and Proposal SECURITY DEFINER EXECUTE lockdown

The read-only Advisor inventory found **18** warnings across **10** signatures.
The [full evidence matrix](definer-function-execute-matrix.csv) records the
original ACL and caller or dependency for each signature.

| Disposition | Signatures | Caller or dependency | Warnings closed | Warnings kept |
| --- | --- | --- | ---: | ---: |
| Close client EXECUTE | `documents_block_signed_mutation()`, `enforce_sign_in_domain()`, `proposals_block_signed_content_mutation()` | Existing triggers on `documents`, `auth.users` and `proposals` continue to fire; PostgreSQL does not require the initiating role to hold EXECUTE on their trigger functions. | 6 | 0 |
| Keep existing RLS grants | `has_app_access(text)`, `is_admin()` | Live `TO PUBLIC` RLS on tables with anon privileges, including web-audit messages and Xero configuration, as well as authenticated policies. | 0 | 4 |
| Keep existing keyed RPC grants | `crm_proposal_feed(text)`, `crm_proposal_scope(text, uuid)`, `hub_proposals(text, text[], text[], text, uuid, integer, text[], boolean, integer)` | Revenue Desk's proposal pull and breakdown scope, and Promo Calendar's proposal read, use an anon API key and an integration-specific RPC key. No grants are widened. | 0 | 6 |
| Keep authenticated RPCs | `invoice_senders()`, `staff_signers()` | Signed-in callers in `src/lib/invoice-sending.ts` and `src/lib/staff-signers.ts`; neither RPC grants EXECUTE to PUBLIC or anon. | 0 | 2 |
| **Total** | **10** | | **6** | **12** |

Only the three trigger ACLs change. Both directions require `postgres`, check
the exact original or locked ACL and effective access before changing anything,
and verify their result before committing. The existing service-role grants,
function definitions, triggers, policies and default privileges are unchanged.

Run `bash supabase/tests/20270101120000_lockdown_definer_function_execute.test.sh` for the
network-isolated PostgreSQL 17 test. It uses synthetic roles and data, the
existing trigger and RLS helper SQL, and synthetic keyed integrations with the
recorded signatures and grants. It does not contact Supabase.

The [forward migration](../../supabase/migrations/20270101120000_lockdown_definer_function_execute.sql)
is held for approved cutover. Do not apply it to a hosted database during review.
The [undo migration](../../supabase/migrations_undo/20270101120000_lockdown_definer_function_execute_undo.sql)
restores the recorded client grants if an approved rollback is needed.
