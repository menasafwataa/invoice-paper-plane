-- 20261219330000_delete_invoice_restores_cost_again.sql
--
-- **نفس نمط عيب `update_invoice` بالظبط، في دالة تانية (١٩ ديسمبر ٢٠٢٦).**
--
-- `20261219280000_delete_restores_cost.sql` زوّد في `delete_invoice` إرجاع سعر تكلفة الأصناف لأحدث
-- سطر شراء باقي بعد مسح فاتورة شراء. بعدها `20261219310100_device_scope_and_stock_guards.sql`
-- أعاد تعريف نفس الدالة **من غير** الكتلة دي — فالتكلفة بقت تفضل على آخر سعر لفاتورة اتمسحت.
--
-- الميجريشن ده بيعيد تعريف الدالة من التعريف الحالي بالحرف (بحراس `device_scope` و`_apply_stock_back`
-- وفحص المرتجعات) ويرجّع كتلة التكلفة بس. مفيش أي حاجة تانية اتغيّرت.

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
    PERFORM set_config('app.document_stock', '1', true);
    PERFORM public._reverse_invoice_stock(p_id);
    PERFORM set_config('app.document_stock', '0', true);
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
  -- **التكلفة ترجع من أحدث سطر شراء باقي** (كانت في `20261219280000` وضاعت في
  -- `20261219310100` اللي أعاد تعريف الدالة من غيرها). فاتورة شراء بس: مرتجع الشراء مش بيكتب تكلفة.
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
