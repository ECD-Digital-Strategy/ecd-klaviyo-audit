BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;

ALTER FUNCTION public.generated_signature_svg(text) RESET search_path;
ALTER FUNCTION public.outreach_prospects_touch() RESET search_path;

COMMIT;
