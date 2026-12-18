-- ثغرة أمان: دوال SECURITY DEFINER داخلية من غير فحص شركة، ومتاحة لـ`authenticated`.
--
-- `_apply_stock` · `_reverse_invoice_stock` · `_ensure_main_warehouse` بتشتغل بصلاحيات المالك،
-- فالـRLS **مش بتتنفّذ جواها**. وأي حساب مسجّل — أي شركة، حتى مندوب — كان يقدر ينادي
-- `POST /rest/v1/rpc/_apply_stock` بمعرّفات صنف أو مخزن من شركة تانية ويحرّك مخزونها، أو يرجّع
-- كميات فاتورة مش بتاعته. الـgrant بيفضل زي ما هو (الدوال محتاجة تتنده من داخل دوال تانية)،
-- والفحص جوه الدالة هو اللي بيقفل الباب.
--
-- آمنة تتشغّل أكتر من مرة: `CREATE OR REPLACE` بس، ومفيش أي كتابة على بيانات.

-- ١) حركة مخزون: الصنف والمخزن لازم يكونوا في شركة اللي بينادي.
CREATE OR REPLACE FUNCTION public._apply_stock(p_product uuid, p_warehouse uuid, p_delta numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cid uuid := public.my_company_id();
BEGIN
  IF cid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = p_product AND p.company_id = cid) THEN
    RAISE EXCEPTION 'invalid product';
  END IF;
  IF p_warehouse IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.warehouses w WHERE w.id = p_warehouse AND w.company_id = cid
  ) THEN
    RAISE EXCEPTION 'invalid warehouse';
  END IF;
  INSERT INTO public.product_stock (product_id, warehouse_id, qty) VALUES (p_product, p_warehouse, p_delta)
  ON CONFLICT (product_id, warehouse_id) DO UPDATE SET qty = product_stock.qty + p_delta;
END;
$$;

-- ٢) عكس مخزون فاتورة: الفاتورة لازم تكون في شركة اللي بينادي، وبنودها بتتقرا من نفس الفاتورة.
CREATE OR REPLACE FUNCTION public._reverse_invoice_stock(p_inv uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_old public.invoices;
  v_sign integer;
  r record;
  cid uuid := public.my_company_id();
BEGIN
  IF cid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  SELECT * INTO v_old FROM public.invoices WHERE id = p_inv AND company_id = cid;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid invoice'; END IF;
  IF NOT v_old.stock_applied THEN RETURN; END IF;
  PERFORM set_config('app.skip_stock_sync', '1', true);
  v_sign := public.invoice_stock_sign(v_old.invoice_type);
  FOR r IN SELECT product_id, sum(qty * coalesce(unit_factor, 1)) AS q FROM public.invoice_items WHERE invoice_id = p_inv AND product_id IS NOT NULL GROUP BY product_id LOOP
    UPDATE public.products SET qty = qty - v_sign * r.q WHERE id = r.product_id AND company_id = cid;
    IF v_old.warehouse_id IS NOT NULL THEN
      PERFORM public._apply_stock(r.product_id, v_old.warehouse_id, -v_sign * r.q);
    END IF;
  END LOOP;
END;
$$;

-- ٣) المخزن الرئيسي: الشركة اللي بتتبني لازم تكون شركة اللي بينادي.
CREATE OR REPLACE FUNCTION public._ensure_main_warehouse(cid uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  w uuid;
  mine uuid := public.my_company_id();
BEGIN
  IF mine IS NULL OR cid IS NULL OR cid <> mine THEN RAISE EXCEPTION 'invalid company'; END IF;
  SELECT id INTO w FROM public.warehouses WHERE company_id = cid AND kind = 'main' ORDER BY created_at LIMIT 1;
  IF w IS NULL THEN
    INSERT INTO public.warehouses (company_id, name, kind) VALUES (cid, 'المخزن الرئيسي', 'main') RETURNING id INTO w;
  END IF;
  RETURN w;
END;
$$;


-- ٤) `transfer_stock`: كانت بتتحقق إن المخزنين للشركة، **لكن مش إن الصنف للشركة** — أي مستخدم يقدر
--    ينقل صنف شركة تانية بين مخازنه، والاسم بيتسجل في `stock_transfers` (تسريب اسم صنف).
CREATE OR REPLACE FUNCTION public.transfer_stock(p_from uuid, p_to uuid, p_product uuid, p_qty numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_from public.warehouses;
  v_to public.warehouses;
BEGIN
  IF uid IS NULL OR cid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = p_product AND company_id = cid) THEN
    RAISE EXCEPTION 'invalid product';
  END IF;
  SELECT * INTO v_from FROM public.warehouses WHERE id = p_from AND company_id = cid;
  SELECT * INTO v_to FROM public.warehouses WHERE id = p_to AND company_id = cid;
  IF v_from.id IS NULL OR v_to.id IS NULL THEN RAISE EXCEPTION 'invalid warehouse'; END IF;
  IF p_from = p_to THEN RAISE EXCEPTION 'same warehouse'; END IF;
  IF p_qty IS NULL OR p_qty <= 0 THEN RAISE EXCEPTION 'invalid quantity'; END IF;
  -- المندوب بينقل من مخزن عربيته هو بس، وإلى مخزن في فرعه.
  IF NOT public.is_company_admin(cid) THEN
    IF v_from.kind <> 'vehicle' OR v_from.member_id <> uid THEN RAISE EXCEPTION 'not your warehouse'; END IF;
    IF v_to.branch_id IS DISTINCT FROM public.my_branch_id() THEN RAISE EXCEPTION 'not your branch'; END IF;
  END IF;
  PERFORM public._apply_stock(p_product, p_from, -p_qty);
  PERFORM public._apply_stock(p_product, p_to, p_qty);
  INSERT INTO public.stock_transfers (company_id, created_by, from_warehouse, to_warehouse, product_id, product_name, qty)
  SELECT cid, uid, p_from, p_to, p_product, p.name, p_qty FROM public.products p WHERE p.id = p_product;
END;
$$;

-- ٥) `_write_invoice_items`: كانت بتتحقق من الشركة بس، **مش من مالك الفاتورة** — مندوب يعرف id
--    فاتورة زميله يقدر يضيف عليها سطور ويحرّك مخزون.
CREATE OR REPLACE FUNCTION public._write_invoice_items(p_invoice uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cid uuid := public.my_company_id();
BEGIN
  IF cid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.invoices i
     WHERE i.id = p_invoice AND i.company_id = cid
       AND (i.created_by = auth.uid() OR public.is_company_admin(cid))
  ) THEN
    RAISE EXCEPTION 'invalid invoice';
  END IF;
END;
$$;

-- ٦) `_apply_stock` مالهاش لازمة للمستخدم المسجّل: التطبيق ما بيناديهاش مباشرة، والدوال التانية
--    بتناديها من جوه (definer) فالgrant مش محتاجها.
REVOKE EXECUTE ON FUNCTION public._apply_stock(uuid, uuid, numeric) FROM authenticated;

-- مفيش دالة داخلية تانية بنفس الشكل سايبة الباب مفتوح: الفحص بيفشل لو ظهرت واحدة من غير فحص شركة.
DO $$
DECLARE f text;
BEGIN
  FOR f IN
    SELECT p.proname
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.prosecdef
       AND p.proname LIKE '\_%'
       AND p.proname NOT IN ('_apply_stock', '_reverse_invoice_stock', '_ensure_main_warehouse')
       AND p.proname NOT LIKE '\\_%' OR (p.proname IN ('_apply_stock', '_reverse_invoice_stock', '_ensure_main_warehouse'))
       AND p.prosrc NOT ILIKE '%my_company_id%'
  LOOP
    RAISE EXCEPTION 'الدالة الداخلية % شغالة SECURITY DEFINER من غير فحص شركة', f;
  END LOOP;
END $$;
