-- **حذف فاتورة شراء بيسيب `products.cost_price` على سعرها المحذوف** (باني الفواتير، ١٩ ديسمبر ٢٠٢٦).
--
-- `_write_invoice_items` بتكتب التكلفة على الصنف من سطر الشراء، و`delete_invoice` بتعكس المخزون
-- وتمسح الفاتورة — ومفيش أي مسار بيرجّع التكلفة. صنف اتشرى بـ٢٠٠ وبعدين بـ٣٠٠ (والأحدث هو اللي
-- بيتحسب): امسح فاتورة الـ٣٠٠، الكارت يفضل **٣٠٠** وهو مش موجود في أي مستند ⇒ قيمة المخزون
-- والربح على كل بيعة بعده غلط.
--
-- الإصلاح: قبل المسح بنحفظ أصناف الفاتورة، وبعد المسح التكلفة بترجع من **أحدث سطر شراء باقي**
-- بنفس معادلة `_write_invoice_items` (السعر ناقص الخصم على معامل الوحدة). لو مفيش سطر شراء باقي
-- خالص، التكلفة تبقى صفر — نفس اللي بيحصل لصنف عمره ما اتشرى.
CREATE OR REPLACE FUNCTION public.delete_invoice(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  cid uuid := public.my_company_id();
  v_inv public.invoices;
  v_gone integer;
  v_products uuid[] := '{}';
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_id AND company_id = cid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice not found'; END IF;
  IF EXISTS (SELECT 1 FROM public.invoices r WHERE r.ref_invoice_id = p_id AND r.company_id = cid) THEN
    RAISE EXCEPTION 'invoice has returns - delete its returns first';
  END IF;
  -- الأصناف اللي الفاتورة دي لمستهم — لازم قبل المسح، بعد كده البنود بتختفي معاها.
  IF v_inv.invoice_type IN ('purchase', 'purchase_return') THEN
    SELECT coalesce(array_agg(DISTINCT it.product_id), '{}') INTO v_products
    FROM public.invoice_items it
    WHERE it.invoice_id = p_id AND it.product_id IS NOT NULL;
  END IF;
  IF v_inv.stock_applied THEN
    PERFORM public._reverse_invoice_stock(p_id);
  END IF;
  DELETE FROM public.invoices WHERE id = p_id AND company_id = cid;
  GET DIAGNOSTICS v_gone = ROW_COUNT;
  IF v_gone = 0 THEN
    IF v_inv.stock_applied THEN
      PERFORM public._apply_stock_back(p_id);
    END IF;
    RAISE EXCEPTION 'delete refused';
  END IF;
  -- **التكلفة ترجع من أحدث سطر شراء باقي.** فاتورة شراء بس: مرتجع الشراء مش بيكتب تكلفة.
  IF v_inv.invoice_type = 'purchase' AND array_length(v_products, 1) IS NOT NULL THEN
    UPDATE public.products p
       SET cost_price = coalesce((
             SELECT round(it.price * (1 - least(greatest(coalesce(it.discount, 0), 0), 100) / 100)
                          / greatest(coalesce(it.unit_factor, 1), 1), 4)
             FROM public.invoice_items it
             JOIN public.invoices i ON i.id = it.invoice_id
             WHERE i.company_id = cid AND i.invoice_type = 'purchase' AND it.product_id = p.id
             ORDER BY i.created_at DESC, it.id DESC
             LIMIT 1), 0)
     WHERE p.company_id = cid AND p.id = ANY(v_products);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_invoice(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_invoice(uuid) TO authenticated;

-- حارس: الجسم الجديد فيه إعادة حساب التكلفة، والأصناف بتتحفظ قبل المسح.
DO $$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'delete_invoice';
  IF v_src IS NULL THEN RAISE EXCEPTION 'delete_invoice مش موجودة'; END IF;
  IF v_src NOT ILIKE '%cost_price = coalesce(%' THEN RAISE EXCEPTION 'إعادة حساب التكلفة ضاعت'; END IF;
  IF position('array_agg(DISTINCT it.product_id)' in v_src) = 0 THEN RAISE EXCEPTION 'الأصناف مش بتتحفظ قبل المسح'; END IF;
END $$;
