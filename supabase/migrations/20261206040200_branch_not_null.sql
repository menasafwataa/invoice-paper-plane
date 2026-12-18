-- Phase 1, step 3: NOT NULL on branch_id, once the backfill reports nothing remaining.
-- A table that still has a row with no branch (a legacy row with no company) is left nullable
-- instead of failing: nothing in the app needs the constraint, it is a guard.
DO $$
DECLARE
  t text;
  v_any boolean;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'invoices', 'invoice_items', 'payments', 'expenses', 'cheques', 'quotations',
    'customer_visits', 'stock_transfers', 'rep_advances', 'warehouses', 'product_stock'
  ] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE branch_id IS NULL)', t) INTO v_any;
    IF NOT v_any THEN
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN branch_id SET NOT NULL', t);
    END IF;
  END LOOP;
END;
$$;
