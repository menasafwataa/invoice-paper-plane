-- Account-deletion support (Google Play requires an in-app way to delete account data).
-- Wipes every row owned by the signed-in user. Removing the login itself needs the
-- backend admin API; see docs/PLAY_STORE_CHECKLIST.md.
CREATE OR REPLACE FUNCTION public.delete_my_data()
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('invoice_seq:' || uid::text));
  DELETE FROM invoice_items WHERE user_id = uid;
  DELETE FROM invoices WHERE user_id = uid;
  DELETE FROM payments WHERE user_id = uid;
  DELETE FROM expenses WHERE user_id = uid;
  DELETE FROM products WHERE user_id = uid;
  DELETE FROM customers WHERE user_id = uid;
  DELETE FROM suppliers WHERE user_id = uid;
  -- settings row is kept (users cannot delete it); personal fields are cleared
  UPDATE app_settings SET phone = NULL, address = NULL, invoice_footer = NULL, rep_name = NULL, rep_phone = NULL, app_pin_hash = NULL WHERE user_id = uid;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.delete_my_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_my_data() TO authenticated;
