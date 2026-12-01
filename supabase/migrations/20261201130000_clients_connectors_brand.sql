-- A client's ECD Connectors brand (Emil, 2026-12-01). Existing clients' Klaviyo and Shopify access now comes from
-- ECD Connectors as short-lived tokens (supabase/functions/_shared/client-credentials.ts), so their credentials live
-- in one place. This column names the brand they come from: ECD Connectors' brand id (a uuid there, held as text here
-- because it is that service's id, not a key into this database).
--
-- Filled automatically, once, for a client that is not an outreach prospect: the one ECD Connectors brand whose website
-- has the same host as clients.website_url (never by name; two brands on one host is no match). Staff can pick,
-- change or clear it on the client page. Null means the client keeps today's stored credentials (pasted Klaviyo key,
-- Shopify token or app), which is how prospects and companies ECD Connectors doesn't hold stay.
--
-- Unique: one brand is one client, as one Klaviyo account and one Shopify store already are. No backfill: links are
-- made as clients are opened or audited.

alter table public.clients
  add column if not exists connectors_brand_id text;

create unique index if not exists clients_connectors_brand_id_key
  on public.clients (connectors_brand_id)
  where connectors_brand_id is not null;

comment on column public.clients.connectors_brand_id is
  'ECD Connectors brand id the client''s Klaviyo and Shopify tokens come from; null keeps the stored credentials.';
