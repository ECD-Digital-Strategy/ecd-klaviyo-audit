-- Clients whose Klaviyo / Shopify now live in ECD Connectors no longer keep a stored copy (Emil, 2026-12-07).
-- BedStu, leafjoy and Offroad Alliance: Klaviyo private key. Pipeliner's Cloud: Shopify admin token and its
-- shopify_connections row. Grill Rescue, HigherDose, Simple & Dainty and every other client are untouched.
--
-- Each client is first linked to its ECD Connectors brand (the link the app would otherwise make by website on the
-- first read), so its reads go through ECD Connectors (_shared/client-credentials.ts) and never need the stored value.
-- Only unlinked clients are linked; an existing link is left alone.

update public.clients set connectors_brand_id = 'd53b7303-89ab-4e85-ac4f-3edfce9579b3'
  where id = 'dc265d62-5332-43cb-9f67-0650fb103641' and connectors_brand_id is null;   -- BedStu
update public.clients set connectors_brand_id = 'f4103ab1-61fd-4b85-a575-554f951e1784'
  where id = '09a872bd-4c9e-456d-ad22-2f3eea2bcfc1' and connectors_brand_id is null;   -- leafjoy
update public.clients set connectors_brand_id = '9850f7cd-d1fe-4ffd-83e2-f0ce138f5da5'
  where id = '25f80084-569b-4ea7-a647-5723d282f537' and connectors_brand_id is null;   -- Offroad Alliance
update public.clients set connectors_brand_id = '8f80a73c-f360-4b5c-873a-50f429702e71'
  where id = '481c2bad-3d0e-44f4-a48d-07e9089bfd19' and connectors_brand_id is null;   -- Pipeliner's Cloud

update public.client_secrets
   set klaviyo_private_key_ciphertext = null,
       klaviyo_private_key_iv = null,
       updated_at = now()
 where client_id in (
   'dc265d62-5332-43cb-9f67-0650fb103641',  -- BedStu
   '09a872bd-4c9e-456d-ad22-2f3eea2bcfc1',  -- leafjoy
   '25f80084-569b-4ea7-a647-5723d282f537'   -- Offroad Alliance
 );

update public.client_secrets
   set shopify_admin_token_ciphertext = null,
       shopify_admin_token_iv = null,
       updated_at = now()
 where client_id = '481c2bad-3d0e-44f4-a48d-07e9089bfd19';  -- Pipeliner's Cloud

delete from public.shopify_connections
 where client_id = '481c2bad-3d0e-44f4-a48d-07e9089bfd19';  -- Pipeliner's Cloud
