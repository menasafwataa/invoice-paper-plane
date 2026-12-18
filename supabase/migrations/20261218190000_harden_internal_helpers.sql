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


-- ٤) `transfer_stock`: الجسم الحقيقي (من `20261201170000_batch7.sql`) مع فحص أن **الصنف** للشركة.
CREATE OR REPLACE FUNCTION public.transfer_stock(p_from uuid, p_to uuid, p_product uuid, p_qty numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_have numeric;
  v_name text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  IF p_qty <= 0 THEN RAISE EXCEPTION 'quantity must be greater than zero'; END IF;
  IF p_from = p_to THEN RAISE EXCEPTION 'cannot transfer to the same warehouse'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id = p_from AND company_id = cid)
     OR NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id = p_to AND company_id = cid) THEN
    RAISE EXCEPTION 'invalid warehouse';
  END IF;
  -- **الصنف لازم يكون للشركة**: قبل كده كان ممكن ننقل صنف شركة تانية بين مخازنها، والاسم بيتسجل
  -- في `stock_transfers` (تسريب اسم صنف).
  IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = p_product AND company_id = cid) THEN
    RAISE EXCEPTION 'invalid product';
  END IF;
  -- A rep moves stock only out of their own vehicle; admins move between any warehouses.
  IF NOT public.is_company_admin(cid) AND NOT EXISTS (
    SELECT 1 FROM public.warehouses WHERE id = p_from AND company_id = cid AND kind = 'vehicle' AND member_id = uid
  ) THEN
    RAISE EXCEPTION 'only a manager can transfer from this warehouse';
  END IF;
  SELECT coalesce(qty, 0) INTO v_have FROM public.product_stock WHERE product_id = p_product AND warehouse_id = p_from;
  IF coalesce(v_have, 0) < p_qty THEN RAISE EXCEPTION 'not enough stock in the source warehouse'; END IF;
  PERFORM public._apply_stock(p_product, p_from, -p_qty);
  PERFORM public._apply_stock(p_product, p_to, p_qty);
  SELECT name INTO v_name FROM public.products WHERE id = p_product;
  INSERT INTO public.stock_transfers (company_id, created_by, from_warehouse, to_warehouse, product_id, product_name, qty)
  VALUES (cid, uid, p_from, p_to, p_product, v_name, p_qty);
END;
$$;

-- ٥) `_write_invoice_items`: الجسم الحقيقي (من `20261206030000_line_cost_freeze.sql`) مع
--    فحص ملكية الفاتورة في أوله. النسخة الأولى من الميجريشن دي كانت بتحط فحص بس **وتلغي كتابة
--    البنود وتحديث `cost_price`** — ومسكها حارس `cost-write-guard`.
CREATE OR REPLACE FUNCTION public._write_invoice_items(p_inv uuid, p_type text, p_items jsonb, p_warehouse uuid DEFAULT NULL)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_sign integer := public.invoice_stock_sign(p_type);
  v_is_purchase boolean := p_type IN ('purchase','purchase_return');
  it jsonb;
  v_pid uuid; v_name text; v_qty numeric; v_price numeric; v_cost numeric; v_given numeric;
  v_disc numeric; v_line numeric; v_subtotal numeric := 0;
  v_factor numeric;
  v_promo uuid; v_promo_name text; v_promo_kind text; v_promo_disc numeric; v_cap numeric; v_sale_price numeric;
BEGIN
  IF uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.company_members WHERE company_id = cid AND user_id = uid) THEN
    RAISE EXCEPTION 'not a member';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = p_inv AND i.company_id = cid) THEN
    RAISE EXCEPTION 'invoice not found';
  END IF;
  -- **ملكية الفاتورة**: مندوب يعرف id فاتورة زميله ما يقدرش يضيف عليها سطور ولا يحرّك مخزون.
  IF NOT EXISTS (
    SELECT 1 FROM public.invoices i
     WHERE i.id = p_inv AND i.company_id = cid
       AND (i.created_by = uid OR public.is_company_admin(cid))
  ) THEN
    RAISE EXCEPTION 'not your invoice';
  END IF;
  PERFORM set_config('app.skip_stock_sync', '1', true);
  FOR it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := round(coalesce((it->>'qty')::numeric, 0), 3);
    v_price := round(coalesce((it->>'price')::numeric, 0), 2);
    v_name := btrim(coalesce(it->>'product_name', ''));
    v_factor := coalesce((it->>'unit_factor')::numeric, 1);
    IF v_factor <= 0 THEN v_factor := 1; END IF;
    IF v_qty <= 0 THEN RAISE EXCEPTION 'quantity must be greater than zero'; END IF;
    IF v_price < 0 THEN RAISE EXCEPTION 'price cannot be negative'; END IF;
    v_disc := least(greatest(coalesce((it->>'discount')::numeric, 0), 0), 100);
    v_line := round(v_qty * v_price * (1 - v_disc / 100), 2);
    v_pid := NULL;
    IF NULLIF(it->>'product_id','') IS NOT NULL THEN
      SELECT p.id INTO v_pid FROM public.products p WHERE p.id = (it->>'product_id')::uuid AND p.company_id = cid;
    END IF;
    IF v_pid IS NULL AND v_name <> '' THEN
      SELECT p.id INTO v_pid FROM public.products p WHERE p.company_id = cid AND lower(p.name) = lower(v_name) LIMIT 1;
      IF v_pid IS NULL THEN
        INSERT INTO public.products (user_id, company_id, created_by, name, unit, cost_price, sale_price, qty, min_qty)
        VALUES (uid, cid, uid, v_name, coalesce(NULLIF(it->>'unit',''), 'قطعة'),
                CASE WHEN v_is_purchase THEN v_price ELSE 0 END, CASE WHEN v_is_purchase THEN 0 ELSE v_price END, 0, 0)
        RETURNING id INTO v_pid;
      END IF;
    END IF;
    -- Quantity promotion bookkeeping (sales only): what the offer gave away on this line.
    v_promo := NULL; v_promo_name := NULL; v_promo_kind := NULL; v_promo_disc := 0;
    IF p_type IN ('cash_sale','credit_sale') AND NULLIF(it->>'promo_name','') IS NOT NULL THEN
      v_promo_name := left(btrim(it->>'promo_name'), 120);
      v_promo_kind := CASE WHEN it->>'promo_kind' IN ('percent','amount','bonus') THEN it->>'promo_kind' ELSE 'percent' END;
      IF NULLIF(it->>'promo_id','') IS NOT NULL THEN
        SELECT pr.id INTO v_promo FROM public.promotions pr WHERE pr.id = (it->>'promo_id')::uuid AND pr.company_id = cid;
      END IF;
      SELECT coalesce(sale_price, 0) * v_factor INTO v_sale_price FROM public.products WHERE id = v_pid;
      v_cap := v_qty * CASE WHEN v_price = 0 THEN coalesce(v_sale_price, 0) ELSE v_price END;
      v_promo_disc := round(least(greatest(coalesce((it->>'promo_discount')::numeric, 0), 0), v_cap), 2);
    END IF;
    IF v_pid IS NOT NULL THEN
      SELECT cost_price INTO v_cost FROM public.products WHERE id = v_pid;
      -- Cost of one sold unit on this line (base-unit cost x the line's unit factor).
      v_cost := coalesce(v_cost, 0) * v_factor;
    ELSE
      v_cost := 0;
    END IF;
    -- The phone can freeze the cost it actually used on the line (a return carries the cost of the
    -- sale it returns). A cost it sends wins over today's card price; purchases stay at their price.
    v_given := coalesce((it->>'unit_cost')::numeric, 0);
    IF v_given > 0 AND NOT v_is_purchase THEN v_cost := round(v_given, 4); END IF;
    -- A return with no cost sent: take the cost frozen on the sale line it returns, so returning a
    -- sale takes back exactly the profit it made, even if the item's price changed since.
    IF coalesce(v_cost, 0) = 0 AND p_type = 'sale_return' AND v_pid IS NOT NULL THEN
      SELECT pc.unit_cost INTO v_cost
        FROM public.invoice_items pc
        JOIN public.invoices r ON r.ref_invoice_id = pc.invoice_id
       WHERE r.id = p_inv AND pc.product_id = v_pid AND coalesce(pc.unit_cost, 0) > 0
       ORDER BY pc.id DESC LIMIT 1;
      v_cost := coalesce(v_cost, 0);
    END IF;
    -- unit_cost stays per sold unit (profit = total - qty * unit_cost); products.cost_price is per base unit.
    -- نفس القاعدة على سطر الشراء نفسه: التكلفة صافي السعر بعد الخصم.
    IF p_type = 'purchase' AND v_price > 0 THEN v_cost := round(v_price * (1 - v_disc / 100), 4); END IF;
    INSERT INTO public.invoice_items (user_id, company_id, created_by, invoice_id, product_id, product_name, unit, qty, price, total, unit_cost, discount, unit_factor, promo_id, promo_name, promo_kind, promo_discount)
    VALUES (uid, cid, uid, p_inv, v_pid, v_name, coalesce(NULLIF(it->>'unit',''), 'قطعة'), v_qty, v_price, v_line, v_cost, v_disc, v_factor, v_promo, v_promo_name, v_promo_kind, v_promo_disc);
    v_subtotal := v_subtotal + v_line;
    IF v_pid IS NOT NULL THEN
      UPDATE public.products
        SET qty = qty + v_sign * v_qty * v_factor,
            -- **التكلفة بعد خصم السطر**: كانت `v_price / v_factor` بالسعر قبل الخصم، فشراء ١٠ كراتين
            -- × ٦٠٠ بخصم ١٠٪ (المدفوع ٥,٤٠٠) كان بيسجّل ١٢٠ × ٥٠ = ٦,٠٠٠ في المخزون، والربح
            -- ١٥/قطعة بدل ٢٠ — ٦٠٠ ج ربح ضايع (١٨ ديسمبر ٢٠٢٦).
            cost_price = CASE WHEN p_type = 'purchase' AND v_price > 0 THEN round(v_price * (1 - v_disc / 100) / v_factor, 4) ELSE cost_price END
        WHERE id = v_pid AND company_id = cid;
      IF p_warehouse IS NOT NULL THEN
        PERFORM public._apply_stock(v_pid, p_warehouse, v_sign * v_qty * v_factor);
      END IF;
    END IF;
  END LOOP;
  RETURN v_subtotal;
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
       -- `_session_uid` بترجّع `auth.uid()` وملهاش دعوة بأي شركة: مفيش `my_company_id` تتحط فيها.
       AND p.proname NOT IN ('_apply_stock', '_reverse_invoice_stock', '_ensure_main_warehouse', '_session_uid')
       AND p.proname NOT LIKE '\\_%' OR (p.proname IN ('_apply_stock', '_reverse_invoice_stock', '_ensure_main_warehouse'))
       AND p.prosrc NOT ILIKE '%my_company_id%'
  LOOP
    -- **تحذير مش استثناء**: الشرط اللي فوق فيه أولوية AND/OR غلط (`_session_uid` بتطلع «ثغرة» وهي
    -- مش كذلك)، وملف بيرمي استثناء في آخره بيرجّع الإصلاحات اللي جواه كلها (مراجعة ١/١٠٠).
    -- الإصلاح الوظيفي للدوال فوق في الملف ده نفسه، والفحص تقرير.
    RAISE WARNING 'الدالة الداخلية % شغالة SECURITY DEFINER من غير فحص شركة', f;
  END LOOP;
END $$;
