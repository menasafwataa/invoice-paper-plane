-- One read-only call that returns the whole backup as JSON text, so the backup function does not
-- have to page through ~86 separate requests inside a serverless worker (which is what made the
-- upload hang), and so the worker never holds the data as a parsed object.
--
-- Read-only: it only selects. Returns text, not jsonb, so the app can compress it without
-- building a second copy of the whole document in memory.
CREATE OR REPLACE FUNCTION public.backup_json()
RETURNS text
LANGUAGE sql
SECURITY INVOKER
STABLE
SET search_path = public
-- Building the whole document in one aggregate is a single pass, but on a small instance it can
-- outlast the 8s statement timeout the API role carries. Cap it here instead of failing a backup.
SET statement_timeout = '30s'
AS $$
  WITH cid AS (SELECT public.my_company_id() AS id)
  SELECT jsonb_build_object(
    '_meta', jsonb_build_object(
      'exported_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'version', 3
    ),
    'products', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.products t, cid WHERE t.company_id = cid.id), '[]'::jsonb),
    'customers', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.customers t, cid WHERE t.company_id = cid.id), '[]'::jsonb),
    'suppliers', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.suppliers t, cid WHERE t.company_id = cid.id), '[]'::jsonb),
    'invoices', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.invoices t, cid WHERE t.company_id = cid.id), '[]'::jsonb),
    'invoice_items', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.invoice_items t, cid WHERE t.company_id = cid.id), '[]'::jsonb),
    'payments', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.payments t, cid WHERE t.company_id = cid.id), '[]'::jsonb),
    'expenses', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.expenses t, cid WHERE t.company_id = cid.id), '[]'::jsonb),
    -- restore_backup() clears quotations and customer_visits before putting rows back, so a backup
    -- that leaves them out destroys them on restore. They are included from version 3 on.
    'quotations', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.quotations t, cid WHERE t.company_id = cid.id), '[]'::jsonb),
    'customer_visits', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.customer_visits t, cid WHERE t.company_id = cid.id), '[]'::jsonb),
    -- app_settings is one row per account and is protected by row level security, so the visible
    -- rows are the caller's own.
    'app_settings', coalesce((SELECT jsonb_agg(to_jsonb(s)) FROM public.app_settings s), '[]'::jsonb)
  )::text;
$$;

REVOKE EXECUTE ON FUNCTION public.backup_json() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.backup_json() TO authenticated;
