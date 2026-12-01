-- Proposal lines get room for their catalog link (Emil, 2026-12-01). Zak's plan ("Line item matching: review for
-- Emil") links every proposal line to the Chronos template that holds its hours, through one catalog in the Hub built
-- on capacity.offers. Until that catalog is ready these stay empty; template_slug keeps linking a line to the
-- proposal tool's own catalog (revenue_opportunity_templates) as before, and the proposal assistant now fills it.
--
--   catalog_item_key     the Hub catalog item (a capacity.offers key, e.g. 'web_hours') once Zak's catalog exists
--   template_version_id  the Chronos template version the line was priced on (capacity.template_versions.id), so
--                        later template changes never move signed or open deals
--   option_key           the template option, e.g. a paid-ads ad-spend band
--   custom_reason        why a line matches no catalog item (written by the assistant or Xiomara); null on catalog lines
--
-- No backfill: the 89 existing signed and open lines are matched by Zak in the Hub, not written into signed proposals
-- (they are locked by proposal_line_items_block_signed_mutation, which also locks these columns once signed).

alter table public.proposal_line_items
  add column if not exists catalog_item_key text,
  add column if not exists template_version_id uuid,
  add column if not exists option_key text,
  add column if not exists custom_reason text;

comment on column public.proposal_line_items.catalog_item_key is 'Hub catalog item (capacity.offers.offer_key) this line sells; null until the Hub catalog exists or for a custom line.';
comment on column public.proposal_line_items.template_version_id is 'Chronos template version (capacity.template_versions.id) the line was priced on.';
comment on column public.proposal_line_items.option_key is 'Template option the line sells, e.g. a paid-ads ad-spend band.';
comment on column public.proposal_line_items.custom_reason is 'Why the line matches no catalog item; null on catalog lines.';
