-- تعديل تاريخ الفاتورة بعد الحفظ.
-- الدالة update_invoice مكانتش بتكتب created_at خالص، فالتاريخ كان ثابت بعد أول حفظ.
-- ده بيضيف سطر واحد: التاريخ اللي جاي من الشاشة، ولو مفيش، اليوم الأصلي بتاع الفاتورة.
-- بيشتغل أكتر من مرة من غير مشاكل (CREATE OR REPLACE).

CREATE OR REPLACE FUNCTION public.update_invoice(p_id uuid, p_invoice jsonb, p_items jsonb)
RETURNS public.invoices
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_old public.invoices;
  v_party_id uuid := NULLIF(p_invoice->>'party_id','')::uuid;
  v_party_name text := NULLIF(btrim(coalesce(p_invoice->>'party_name','')), '');
  v_party_phone text;
  v_is_supplier boolean;
  v_is_return boolean;
  v_subtotal numeric; v_extras jsonb; v_extra numeric; v_discount numeric; v_total numeric; v_paid numeric;
  v_sign integer;
  v_inv public.invoices;
  v_created_at timestamptz;
  v_prev jsonb := '{}'::jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('invoice_seq:' || cid::text));
  SELECT * INTO v_old FROM public.invoices WHERE id = p_id AND company_id = cid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice not found'; END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'invoice needs at least one item';
  END IF;
  IF EXISTS (SELECT 1 FROM public.invoices WHERE ref_invoice_id = p_id AND company_id = cid) THEN
    RAISE EXCEPTION 'invoice has returns and cannot be edited';
  END IF;
  -- The cost frozen on each line of this invoice, before its lines are rewritten.
  SELECT coalesce(jsonb_object_agg(pc.product_id::text, pc.unit_cost), '{}'::jsonb) INTO v_prev
    FROM public.invoice_items pc
   WHERE pc.invoice_id = p_id AND pc.company_id = cid
     AND pc.product_id IS NOT NULL AND coalesce(pc.unit_cost, 0) > 0;
  IF v_prev <> '{}'::jsonb THEN
    SELECT jsonb_agg(
             CASE WHEN coalesce((x->>'unit_cost')::numeric, 0) > 0 THEN x
                  WHEN v_prev ? (x->>'product_id')
                    THEN x || jsonb_build_object('unit_cost', (v_prev->>(x->>'product_id'))::numeric)
                  ELSE x END)
      INTO p_items FROM jsonb_array_elements(p_items) x;
  END IF;
  v_is_supplier := v_old.invoice_type IN ('purchase','purchase_return');
  v_is_return := v_old.invoice_type IN ('sale_return','purchase_return');
  IF v_old.stock_applied THEN
    PERFORM public._reverse_invoice_stock(p_id);
  END IF;
  DELETE FROM public.invoice_items WHERE invoice_id = p_id AND company_id = cid;
  IF v_party_id IS NOT NULL THEN
    IF v_is_supplier THEN
      SELECT id, phone INTO v_party_id, v_party_phone FROM public.suppliers WHERE id = v_party_id AND company_id = cid;
    ELSE
      SELECT id, phone INTO v_party_id, v_party_phone FROM public.customers WHERE id = v_party_id AND company_id = cid;
    END IF;
  END IF;
  IF v_party_id IS NULL AND v_party_name IS NOT NULL THEN
    IF v_is_supplier THEN
      SELECT id, phone INTO v_party_id, v_party_phone FROM public.suppliers WHERE company_id = cid AND lower(name) = lower(v_party_name) LIMIT 1;
      IF v_party_id IS NULL THEN
        INSERT INTO public.suppliers (user_id, company_id, created_by, name) VALUES (uid, cid, uid, v_party_name) RETURNING id INTO v_party_id;
      END IF;
    ELSE
      SELECT id, phone INTO v_party_id, v_party_phone FROM public.customers WHERE company_id = cid AND lower(name) = lower(v_party_name) LIMIT 1;
      IF v_party_id IS NULL THEN
        INSERT INTO public.customers (user_id, company_id, created_by, name) VALUES (uid, cid, uid, v_party_name) RETURNING id INTO v_party_id;
      END IF;
    END IF;
  END IF;
  v_subtotal := public._write_invoice_items(p_id, v_old.invoice_type, p_items, v_old.warehouse_id);
  v_discount := round(coalesce((p_invoice->>'discount')::numeric, 0), 2);
  IF v_discount < 0 OR v_discount > v_subtotal THEN RAISE EXCEPTION 'invalid discount'; END IF;
  v_extras := public._clean_extras(p_invoice->'extra_charges');
  SELECT coalesce(sum((x->>'amount')::numeric), 0) INTO v_extra FROM jsonb_array_elements(v_extras) x;
  v_total := round(v_subtotal - v_discount + v_extra, 2);
  v_paid := CASE WHEN v_is_return THEN 0 WHEN v_old.invoice_type = 'cash_sale' THEN v_total ELSE round(coalesce((p_invoice->>'paid_amount')::numeric, 0), 2) END;
  IF v_paid < 0 OR v_paid > v_total THEN RAISE EXCEPTION 'invalid paid amount'; END IF;
  -- The day on the invoice. An edit may move it; an edit that does not send one keeps the day it has.
  v_created_at := coalesce(NULLIF(p_invoice->>'created_at','')::timestamptz, v_old.created_at);
  UPDATE public.invoices
    SET party_id = v_party_id, party_name = v_party_name, party_phone = v_party_phone,
        extra_charges = v_extras, extra_total = v_extra, subtotal = v_subtotal, discount = v_discount, total = v_total, paid_amount = v_paid,
        notes = NULLIF(p_invoice->>'notes',''), stock_applied = true, created_at = v_created_at
    WHERE id = p_id AND company_id = cid RETURNING * INTO v_inv;
  PERFORM public._check_return_limits(p_id);
  RETURN v_inv;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_invoice(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_invoice(uuid, jsonb, jsonb) TO authenticated;
