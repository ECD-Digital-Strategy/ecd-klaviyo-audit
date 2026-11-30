-- Draft-then-republish for audit reports (UX audit, 2026-11-30).
--
-- A published report used to be read live from the working tables, so every
-- edit in the workspace reached the client's link the moment it autosaved.
-- Publishing now saves the finished public payload here, and the share link
-- (audit_public) serves this one row: edits in the workspace stay a draft until
-- someone republishes. Serving one stored row is also much faster than the dozen
-- queries over large Klaviyo snapshot rows it replaces.
--
-- Written only by audit_public with the service role (publish action, or the
-- first view of a report published before this existed). Staff can read it to
-- show when a report was last published.

create table if not exists public.audit_published_snapshots (
  audit_id uuid primary key references public.audits(id) on delete cascade,
  payload jsonb not null,
  published_at timestamptz not null default now(),
  published_by uuid references auth.users(id) on delete set null
);

alter table public.audit_published_snapshots enable row level security;

drop policy if exists "Staff can read published snapshots" on public.audit_published_snapshots;
create policy "Staff can read published snapshots"
  on public.audit_published_snapshots
  for select
  to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'auditor')));
