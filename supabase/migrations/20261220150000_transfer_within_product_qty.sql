-- التحويل بيتحقق من الكمية الحقيقية للصنف، مش من صف المخزن لوحده.
--
-- الجرد بيتحفظ على مستوى الشركة (`products.qty`)، وصفوف `product_stock` بتفضل على أرقامها القديمة.
-- فبعد جرد ١٠٠ → ٩٠ وصفوف ٥٨ + ٤٢، كان التحويل بيقارن بـ٥٨ (صف المخزن) فيعدّي ٥٠، والمخازن تبقى
-- ٨ + ٩٢ = ١٠٠ والحقيقة ٩٠ — يعني مندوب ياخد بضاعة مش موجودة (٢٠ ديسمبر ٢٠٢٦).
--
-- القاعدة: الكمية اللي تخرج من مخزن ما تزيدش عن الحقيقة ناقص اللي محجوز في باقي المخازن.
-- نفس الرقم اللي الشاشة بتحسبه (`transferAvailable` في `src/lib/warehouse-stock.ts`)، والقاعدة
-- بتحرس المسار اللي مش بيعدّي على الشاشة (الطابور اللي بيتبعت لوحده).
CREATE OR REPLACE FUNCTION public.transfer_stock(p_from uuid, p_to uuid, p_product uuid, p_qty numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_have numeric;
  v_truth numeric;
  v_others numeric;
  v_name text;
  v_from_branch uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  IF p_qty <= 0 THEN RAISE EXCEPTION 'quantity must be greater than zero'; END IF;
  IF p_from = p_to THEN RAISE EXCEPTION 'cannot transfer to the same warehouse'; END IF;
  SELECT w.branch_id INTO v_from_branch FROM public.warehouses w WHERE w.id = p_from AND w.company_id = cid;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id = p_to AND company_id = cid) THEN
    RAISE EXCEPTION 'invalid warehouse';
  END IF;
  SELECT qty INTO v_truth FROM public.products WHERE id = p_product AND company_id = cid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid product';
  END IF;
  IF NOT public.is_company_admin(cid) THEN
    IF NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id = p_from AND company_id = cid AND kind = 'vehicle' AND member_id = uid) THEN
      RAISE EXCEPTION 'only a manager can transfer from this warehouse';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id = p_to AND company_id = cid AND branch_id IS NOT DISTINCT FROM v_from_branch) THEN
      RAISE EXCEPTION 'only a manager can transfer to another branch';
    END IF;
  END IF;
  SELECT coalesce(qty, 0) INTO v_have FROM public.product_stock WHERE product_id = p_product AND warehouse_id = p_from;
  IF coalesce(v_have, 0) < p_qty THEN RAISE EXCEPTION 'not enough stock in the source warehouse'; END IF;
  -- **الكمية الحقيقية**: اللي في المخزن، بس في حدود ما تسمح به الحقيقة بعد باقي المخازن.
  SELECT coalesce(sum(qty), 0) INTO v_others
    FROM public.product_stock
   WHERE product_id = p_product AND warehouse_id <> p_from;
  IF p_qty > greatest(coalesce(v_truth, 0) - v_others, 0) THEN
    RAISE EXCEPTION 'transfer exceeds the real product quantity';
  END IF;
  PERFORM public._apply_stock(p_product, p_from, -p_qty);
  PERFORM public._apply_stock(p_product, p_to, p_qty);
  SELECT name INTO v_name FROM public.products WHERE id = p_product;
  INSERT INTO public.stock_transfers (company_id, created_by, from_warehouse, to_warehouse, product_id, product_name, qty, branch_id)
  VALUES (cid, uid, p_from, p_to, p_product, v_name, p_qty, v_from_branch);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.transfer_stock(uuid, uuid, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_stock(uuid, uuid, uuid, numeric) TO authenticated;
