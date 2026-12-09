-- One-off backup of revenue_opportunity_templates (2026-11-30). No code reads it; it was readable and writable
-- with the public key because RLS was off (Supabase advisor rls_disabled_in_public, 2026-12-06). Service role only now.
alter table public.revenue_opportunity_templates_backup_20261130 enable row level security;
revoke all on public.revenue_opportunity_templates_backup_20261130 from anon, authenticated;
