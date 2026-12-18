-- `delete_invoice` فقد حارسين: `20261209120000_sync_live_functions.sql` أعاد تعريفها بنسخة **أقدم**
-- من `20261203240000_delete_invoice_fix.sql` (اتولد من الداتابيز الحية، والنسخة الحية كانت أقدم)،
-- فشال:
--   ١) حارس «الفاتورة لها مرتجع ما تتمسحش» — الحذف كان بيعدي، المخزون بيتعكس كامل، والمرتجع يفضل.
--   ٢) حارس «الحذف اترفض» — لو الـRLS رفضت الحذف، الدالة كانت ترجّع نجاح بعد ما عكست المخزون.
--
-- النسخة دي هي نسخة `20261203240000` **حرفيًا** (SECURITY INVOKER، فالـRLS بتتنفّذ)، وبترجّع
-- المخزون لو الحذف نفسه ما حصلش.
--
-- آمنة تتشغّل أكتر من مرة: `CREATE OR REPLACE` بس، ومفيش كتابة على بيانات.

CREATE OR REPLACE FUNCTION public.delete_invoice(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  cid uuid := public.my_company_id();
  v_inv public.invoices;
  v_gone integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_id AND company_id = cid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice not found'; END IF;
  IF EXISTS (SELECT 1 FROM public.invoices r WHERE r.ref_invoice_id = p_id AND r.company_id = cid) THEN
    RAISE EXCEPTION 'invoice has returns - delete its returns first';
  END IF;
  IF v_inv.stock_applied THEN
    PERFORM public._reverse_invoice_stock(p_id);
  END IF;
  DELETE FROM public.invoices WHERE id = p_id AND company_id = cid;
  GET DIAGNOSTICS v_gone = ROW_COUNT;
  -- Nothing deleted means the policy refused it: undo the stock reversal above and say so.
  IF v_gone = 0 THEN
    IF v_inv.stock_applied THEN
      PERFORM public._apply_stock_back(p_id);
    END IF;
    RAISE EXCEPTION 'delete refused';
  END IF;
END;
$$;

-- `_apply_stock_back`: عكس العكس. موجودة عشان «الحذف اترفض» ترجّع المخزون زي ما كان — الدالة
-- الأصلية كانت بتتكلم عن رجوع المخزون من غير ما يكون فيه دالة بترجّعه.
CREATE OR REPLACE FUNCTION public._apply_stock_back(p_inv uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cid uuid := public.my_company_id();
  v_inv public.invoices;
  v_sign integer;
  r record;
BEGIN
  IF cid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_inv AND company_id = cid;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid invoice'; END IF;
  PERFORM set_config('app.skip_stock_sync', '1', true);
  v_sign := public.invoice_stock_sign(v_inv.invoice_type);
  FOR r IN
    SELECT product_id, sum(qty * coalesce(unit_factor, 1)) AS q
      FROM public.invoice_items
     WHERE invoice_id = p_inv AND product_id IS NOT NULL
     GROUP BY product_id
  LOOP
    UPDATE public.products SET qty = qty + v_sign * r.q WHERE id = r.product_id AND company_id = cid;
    IF v_inv.warehouse_id IS NOT NULL THEN
      PERFORM public._apply_stock(r.product_id, v_inv.warehouse_id, v_sign * r.q);
    END IF;
  END LOOP;
END;
$$;

-- حارس: الدالة لازم تفضل فيها الحارسين. لو ميجريشن جاي أعاد تعريفها بنسخة أقدم، الفحص ده بيمسكها.
DO $$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'delete_invoice';
  IF v_src IS NULL THEN RAISE EXCEPTION 'delete_invoice مش موجودة'; END IF;
  IF v_src NOT ILIKE '%has returns%' THEN RAISE EXCEPTION 'delete_invoice فقد حارس المرتجعات'; END IF;
  IF v_src NOT ILIKE '%delete refused%' THEN RAISE EXCEPTION 'delete_invoice فقد حارس الحذف المرفوض'; END IF;
END $$;
