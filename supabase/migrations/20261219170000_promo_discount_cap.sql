-- عيب ١٠ في ملف الحساب المكرر: خصم العرض بيتحفظ من غير ربط بخصم السطر.
--
-- `_write_invoice_items` كانت بتسقّف `promo_discount` على قيمة السطر الخام (`v_qty * price`). سطر
-- ١٠ × ١٠٠ بلا خصم، والجهاز بعت ١٠٠٠ → السيرفر حفظ ١٠٠٠ كخصم عرض، والتقرير «منه: عروض الكميات
-- 1000» و«خصم البنود 0». السقف بقى **فرق السطر نفسه** (`gross − v_line`)، فخصم العرض ما يعدّيش
-- الخصم الحقيقي المكتوب على السطر.
--
-- الدالة معاد تعريفها بنفس جسم آخر نسخة (`20261219114000`)، والتغيير في السطرين دول بس.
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
  v_when timestamptz;
BEGIN
  -- تاريخ الفاتورة اللي بنكتب بنودها: التكلفة بتتحدّث بس لو دي أحدث فاتورة شراء للصنف.
  SELECT i.created_at INTO v_when FROM public.invoices i WHERE i.id = p_inv;
  IF uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.company_members WHERE company_id = cid AND user_id = uid) THEN
    RAISE EXCEPTION 'not a member';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = p_inv AND i.company_id = cid) THEN
    RAISE EXCEPTION 'invoice not found';
  END IF;
  -- **النوع لازم يطابق نوع الفاتورة، والمندوب على فواتيره هو بس** (مراجعة أمان، ١٨ ديسمبر ٢٠٢٦):
  -- مندوب كان يقدر ينادي الدالة على فاتورة من بتاعته بـ`p_type='purchase'` وسطر `{"qty":1000,
  -- "price":0.01}` → التكلفة ٠٫٠١ والمخزون +١٠٠٠ وإجمالي الفاتورة ما بيتغيّرش.
  IF p_type IS DISTINCT FROM (SELECT i.invoice_type FROM public.invoices i WHERE i.id = p_inv) THEN
    RAISE EXCEPTION 'invoice type mismatch' USING errcode = 'insufficient_privilege';
  END IF;
  IF (SELECT i.created_by FROM public.invoices i WHERE i.id = p_inv) IS DISTINCT FROM uid
     AND NOT public.is_company_admin(cid) THEN
    RAISE EXCEPTION 'not your invoice' USING errcode = 'insufficient_privilege';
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
      -- **سقف خصم العرض = خصم السطر الفعلي، مش قيمة السطر الخام.** كان بيسقّفه على `v_qty * v_price`،
      -- فسطر ١٠ × ١٠٠ بلا خصم والجهاز بعت ١٠٠٠ كان بيتحفظ `promo_discount = 1000`، والتقرير يقول
      -- «منه: عروض الكميات 1000» و«خصم البنود 0» — خصم مش موجود في الفاتورة (١٨ ديسمبر ٢٠٢٦).
      v_cap := round(v_qty * CASE WHEN v_price = 0 THEN coalesce(v_sale_price, 0) ELSE v_price END - v_line, 2);
      v_promo_disc := round(least(greatest(coalesce((it->>'promo_discount')::numeric, 0), 0), greatest(v_cap, 0)), 2);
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
            -- **تكلفة الكارت من أحدث فاتورة شراء بس**: تعديل فاتورة شراء قديمة (ولو ملاحظة) كان
            -- يرجّع سعر الشراء لسعرها القديم — شراء نوفمبر ١٠٠ وديسمبر ١٢٠، وبعد تعديل نوفمبر بقى
            -- ١٠٠، والربح على كل بيعة بعدها غلط (١٨ ديسمبر ٢٠٢٦).
            cost_price = CASE WHEN p_type = 'purchase' AND v_price > 0
                               AND NOT EXISTS (
                                 SELECT 1 FROM public.invoices i2
                                 JOIN public.invoice_items it2 ON it2.invoice_id = i2.id
                                 WHERE i2.company_id = cid AND i2.invoice_type = 'purchase'
                                   AND it2.product_id = v_pid AND i2.created_at > coalesce(v_when, now())
                               )
                              THEN round(v_price * (1 - v_disc / 100) / v_factor, 4) ELSE cost_price END
        WHERE id = v_pid AND company_id = cid;
      IF p_warehouse IS NOT NULL THEN
        PERFORM public._apply_stock(v_pid, p_warehouse, v_sign * v_qty * v_factor);
      END IF;
    END IF;
  END LOOP;
  RETURN v_subtotal;
END;
$$;

-- **نسخة قديمة بثلاث وسائط فضلت موجودة.** `20261201120000` عرّفت
-- `_write_invoice_items(uuid, text, jsonb)`، وكل النسخ اللي بعدها عرّفت الأربع وسائط، فالقديمة فضلت
-- كـoverload حيّ: أي نداء بثلاث وسائط بينفّذ الجسم القديم (بلا خصم العرض المربوط بالسطر وبلا تكلفة
-- وحدة الأساس)، وأي مستخدم مسجّل عنده EXECUTE عليها كان يقدر يكتب بنود فاتورة من بره الحمايات.
-- بقت تُمرَّر للأربع وسائط، وبنسحب منها التنفيذ.
CREATE OR REPLACE FUNCTION public._write_invoice_items(p_inv uuid, p_type text, p_items jsonb)
RETURNS numeric LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT public._write_invoice_items(p_inv, p_type, p_items, NULL)
$$;
REVOKE ALL ON FUNCTION public._write_invoice_items(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;

-- حارس: السقف ما يرجعش لقيمة السطر الخام في ميجريشن جاي.
DO $$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = '_write_invoice_items' AND p.pronargs = 4;
  IF v_src IS NULL THEN RAISE EXCEPTION '_write_invoice_items مش موجودة'; END IF;
  IF v_src NOT LIKE '%v_cap := round(v_qty%' THEN
    RAISE EXCEPTION 'سقف خصم العرض مش مربوط بخصم السطر';
  END IF;
  -- نسخة الثلاث وسائط ما ترجعش جسم حقيقي.
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = '_write_invoice_items' AND p.pronargs = 3;
  IF v_src IS NOT NULL AND v_src NOT LIKE '%SELECT public._write_invoice_items(%' THEN
    RAISE EXCEPTION 'نسخة الثلاث وسائط لسه بجسم قديم';
  END IF;
END $$;
