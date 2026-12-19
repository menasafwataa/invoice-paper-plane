-- جرد المخزون: الفرق كان بيتحمّل على المخزن الرئيسي دايمًا، والكمية والحركة كانوا بيتكتبوا في نداءين.
--
-- ١) `_sync_product_stock` (batch7) بيحمّل أي تغيير في `products.qty` على `_ensure_main_warehouse`.
--    الجرد مش له مخزن: `setProductQty` و`stock_count` فيهم كمية وفرق وبس. فشركة عندها رئيسي ١٠٠،
--    فرع أ ٥٠، ورفّ ب ٥٠، وجرد الشركة بقى ١٣٠: النقص ٢٠ كان بيتخصم من الرئيسي (٨٠)، وفرع أ ورفّ ب
--    زي ما هما. مدير فرع أ بيفتح يلاقي رقم مش بتاعه — والورق بيطبعه.
--
-- ٢) اعتماد الجرد كان بيكتب الكمية في نداء وحركة المخزون في نداء تاني. لو الاتصال قطع بينهم،
--    إعادة الإرسال ما بتلاقيش الحركة (`stockCountLanded`) وتطبّق الجرد تاني: الفرق بيتخصم مرتين.
--
-- الحل هنا: RPC واحد بيعمل الاتنين في معاملة واحدة — قفل على صف الصنف، تحديث الكمية بلا تحميل على
-- الرئيسي، الحركة بنفس `client_id`، وتخصيص الفرق للمخزن اللي اتعدّ فيه. ولو الجرد على مستوى الشركة
-- (أكثر من مخزن) الفرق بيروح دلو «من غير مخزن» — مخزن `kind='unplaced'` من غير فرع، وبيظهر في
-- شاشة المخزون كـ`unplaced` جنب رقم الفرع، مش مدسوس على مخزن حد.

-- ١) نوع المخزن الجديد.
ALTER TABLE public.warehouses DROP CONSTRAINT IF EXISTS warehouses_kind_check;
ALTER TABLE public.warehouses
  ADD CONSTRAINT warehouses_kind_check CHECK (kind IN ('main', 'vehicle', 'unplaced'));

-- ٢) دلو «من غير مخزن»: واحد لكل شركة، من غير فرع.
CREATE OR REPLACE FUNCTION public._ensure_unplaced_warehouse(cid uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  w uuid;
  mine uuid := public.my_company_id();
BEGIN
  IF mine IS NULL OR cid IS NULL OR cid <> mine THEN RAISE EXCEPTION 'invalid company'; END IF;
  SELECT id INTO w FROM public.warehouses WHERE company_id = cid AND kind = 'unplaced' LIMIT 1;
  IF w IS NULL THEN
    INSERT INTO public.warehouses (company_id, name, kind, branch_id)
    VALUES (cid, 'من غير مخزن', 'unplaced', NULL)
    RETURNING id INTO w;
  END IF;
  RETURN w;
END;
$$;
REVOKE ALL ON FUNCTION public._ensure_unplaced_warehouse(uuid) FROM PUBLIC, anon;

-- ٣) اعتماد جرد: الكمية والحركة في معاملة واحدة، والفرق على مخزن الجرد.
--
--    `p_base` هي الكمية اللي كانت على الشاشة وقت العدّ، فالجرد بيتطبّق **كفرق**: بيعة أو شراء عدّى
--    بعد ما اتعدّ بيفضل مكانه. و`p_client_id` بيخلي إعادة الإرسال بعد رد ضايع ترجّع نفس النتيجة
--    بدل ما تطبّق الجرد تاني.
CREATE OR REPLACE FUNCTION public.apply_stock_count(
  p_product uuid,
  p_qty numeric,
  p_base numeric,
  p_warehouse uuid,
  p_client_id uuid,
  p_reference text
) RETURNS TABLE (qty_before numeric, qty_after numeric, already boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_company uuid;
  v_now numeric;
  v_target numeric;
  v_delta numeric;
  v_w uuid;
  v_row public.stock_movements;
  v_mine uuid := public.my_company_id();
BEGIN
  IF auth.uid() IS NULL OR v_mine IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;

  -- وصل قبل كده؟ نفس الـclient_id معناه الحركة اتكتبت والرد هو اللي ضاع.
  IF p_client_id IS NOT NULL THEN
    SELECT * INTO v_row FROM public.stock_movements WHERE client_id = p_client_id LIMIT 1;
    IF FOUND THEN
      RETURN QUERY SELECT v_row.qty_before, v_row.qty_after, true;
      RETURN;
    END IF;
  END IF;

  -- القفل على صف الصنف: جردين في نفس اللحظة من جهازين بيتنفّذوا واحد ورا التاني.
  SELECT company_id, qty INTO v_company, v_now FROM public.products WHERE id = p_product FOR UPDATE;
  IF v_company IS NULL THEN RAISE EXCEPTION 'product not found'; END IF;
  IF v_company <> v_mine THEN RAISE EXCEPTION 'invalid company'; END IF;
  v_now := coalesce(v_now, 0);

  v_target := round(coalesce(p_qty, 0) + (v_now - coalesce(p_base, v_now)), 3);
  v_delta := v_target - v_now;

  IF v_delta <> 0 THEN
    -- التريجر بيحمّل أي تغيير على الرئيسي؛ إحنا بنحدد المخزن بنفسنا بعد كده.
    PERFORM set_config('app.skip_stock_sync', '1', true);
    UPDATE public.products SET qty = v_target WHERE id = p_product;
    PERFORM set_config('app.skip_stock_sync', '0', true);
    v_w := coalesce(p_warehouse, public._ensure_unplaced_warehouse(v_company));
    PERFORM public._apply_stock(p_product, v_w, v_delta);

    IF p_client_id IS NOT NULL THEN
      INSERT INTO public.stock_movements (
        client_id, company_id, product_id, warehouse_id, qty_before, qty_after, delta, kind, reference, created_by
      ) VALUES (
        p_client_id, v_company, p_product, v_w, v_now, v_target, v_delta, 'count', p_reference, auth.uid()
      );
    END IF;
  END IF;

  RETURN QUERY SELECT v_now, v_target, false;
END;
$$;
REVOKE ALL ON FUNCTION public.apply_stock_count(uuid, numeric, numeric, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_stock_count(uuid, numeric, numeric, uuid, uuid, text) TO authenticated;
