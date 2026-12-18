-- Phase 1, step 2: give every existing row the main branch of its own company, in chunks.
-- Defines the function only. Run it as many times as it takes until "remaining" is 0:
--   SELECT public.backfill_branch_ids(30000);
-- Each call is its own short transaction and fills at most that many rows, so a timeout loses at
-- most one chunk and the next call carries on. Safe to run again at any time.
--
-- While a chunk runs, the activity-log and stock-total triggers of the table being filled are
-- switched off inside the same transaction (they would write one activity row per invoice and
-- recompute stock for a change that is neither). The switch holds a lock on that table until the
-- chunk commits, so nothing else can write to it meanwhile, and a failed chunk rolls it all back.
CREATE OR REPLACE FUNCTION public.backfill_branch_ids(p_budget integer DEFAULT 30000)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t text;
  v_left integer := greatest(p_budget, 1);
  v_done integer;
  v_trg text[];
  g text;
  v_out jsonb := '{}'::jsonb;
  v_rem bigint;
  v_total bigint := 0;
BEGIN
  -- warehouses first: product_stock takes its branch from its warehouse.
  FOREACH t IN ARRAY ARRAY[
    'warehouses', 'product_stock', 'invoices', 'invoice_items', 'payments', 'expenses', 'cheques',
    'quotations', 'customer_visits', 'stock_transfers', 'rep_advances'
  ] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXIT WHEN v_left <= 0;

    v_trg := ARRAY(
      SELECT tg.tgname FROM pg_trigger tg
       WHERE tg.tgrelid = ('public.' || t)::regclass AND NOT tg.tgisinternal AND tg.tgenabled <> 'D'
         AND (tg.tgname LIKE 'log\_%' OR tg.tgname IN ('stock_total_follows_warehouses', 'notify_invoice', 'sync_product_stock')));
    FOREACH g IN ARRAY v_trg LOOP
      EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER %I', t, g);
    END LOOP;

    IF t = 'product_stock' THEN
      EXECUTE format('WITH c AS (SELECT ps.ctid AS id, w.branch_id AS b FROM public.product_stock ps JOIN public.warehouses w ON w.id = ps.warehouse_id
                       WHERE ps.branch_id IS NULL AND w.branch_id IS NOT NULL LIMIT %s)
                      UPDATE public.product_stock x SET branch_id = c.b FROM c WHERE x.ctid = c.id', v_left);
    ELSE
      EXECUTE format('WITH c AS (SELECT x.ctid AS id, b.id AS b FROM public.%I x JOIN public.branches b ON b.company_id = x.company_id AND b.is_default
                       WHERE x.branch_id IS NULL LIMIT %s)
                      UPDATE public.%I x SET branch_id = c.b FROM c WHERE x.ctid = c.id', t, v_left, t);
    END IF;
    GET DIAGNOSTICS v_done = ROW_COUNT;
    v_left := v_left - v_done;

    FOREACH g IN ARRAY v_trg LOOP
      EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER %I', t, g);
    END LOOP;
  END LOOP;

  FOREACH t IN ARRAY ARRAY[
    'warehouses', 'product_stock', 'invoices', 'invoice_items', 'payments', 'expenses', 'cheques',
    'quotations', 'customer_visits', 'stock_transfers', 'rep_advances'
  ] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('SELECT count(*) FROM public.%I WHERE branch_id IS NULL', t) INTO v_rem;
    v_out := v_out || jsonb_build_object(t, v_rem);
    v_total := v_total + v_rem;
  END LOOP;
  RETURN jsonb_build_object('remaining_total', v_total, 'remaining', v_out);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.backfill_branch_ids(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.backfill_branch_ids(integer) TO service_role;
