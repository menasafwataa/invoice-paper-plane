-- تاريخ الفاتورة اللي المستخدم اختاره كان بيتشال، وكل فاتورة بتتسجل بتاريخ لحظة الحفظ.
--
-- شاشة الفاتورة فيها خانة تاريخ (والمندوب بيأجّل تسجيل فواتير الأمس لليوم اللي بعده)، والشاشة
-- بتبعته مع البيانات، لكن save_invoice مكانش بيقرأه أصلاً: الصف بيتكتب بـ now(). يعني فاتورة
-- بتاريخ أمس بتتحسب في تقارير النهاردة، وزيارات اليوم، وترتيب كشف الحساب، وأعمار الديون — وأي
-- فاتورة اتكتبت أوفلاين واترفعت تاني يوم بتاخد تاريخ الرفع مش تاريخ كتابتها.
--
-- دلوقتي الدالة بتقرأ التاريخ اللي جاي مع الفاتورة. تاريخ في المستقبل (أبعد من يوم) بيترمي
-- وبيتسجل now()، عشان مايفضلش خارج كل التقارير لحد اليوم اللي فيه.
--
-- شغّل الملف مرة واحدة في محرر SQL، وآمن لو اتشغّل تاني.

CREATE OR REPLACE FUNCTION public.save_invoice(p_invoice jsonb, p_items jsonb)
RETURNS public.invoices
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_type text := p_invoice->>'invoice_type';
  v_party_id uuid := NULLIF(p_invoice->>'party_id','')::uuid;
  v_party_name text := NULLIF(btrim(coalesce(p_invoice->>'party_name','')), '');
  v_party_phone text;
  v_is_supplier boolean := v_type IN ('purchase','purchase_return');
  v_is_return boolean := v_type IN ('sale_return','purchase_return');
  v_ref uuid := NULLIF(p_invoice->>'ref_invoice_id','')::uuid;
  v_seq integer;
  v_prefix text;
  v_rep text;
  v_inv public.invoices;
  v_wh uuid;
  v_subtotal numeric; v_extras jsonb; v_extra numeric; v_discount numeric; v_total numeric; v_paid numeric;
  v_when timestamptz;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  IF v_type NOT IN ('cash_sale','credit_sale','purchase','sale_return','purchase_return') THEN
    RAISE EXCEPTION 'invalid invoice type';
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'invoice needs at least one item';
  END IF;
  IF v_is_return AND v_ref IS NULL AND NOT public.is_company_admin(cid) THEN
    RAISE EXCEPTION 'return without the original invoice needs a manager';
  END IF;
  v_wh := NULLIF(p_invoice->>'warehouse_id','')::uuid;
  IF v_wh IS NULL THEN v_wh := public._ensure_main_warehouse(cid); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id = v_wh AND company_id = cid) THEN
    RAISE EXCEPTION 'invalid warehouse';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('invoice_seq:' || cid::text));
  IF v_ref IS NOT NULL THEN
    IF NOT v_is_return OR NOT EXISTS (
      SELECT 1 FROM public.invoices o WHERE o.id = v_ref AND o.company_id = cid
        AND o.invoice_type = CASE WHEN v_type = 'sale_return' THEN 'credit_sale' ELSE 'purchase' END
        OR (o.id = v_ref AND o.company_id = cid AND v_type = 'sale_return' AND o.invoice_type = 'cash_sale')
    ) THEN
      RAISE EXCEPTION 'invalid original invoice for this return';
    END IF;
  END IF;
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
  v_seq := public._next_invoice_seq(cid);
  v_prefix := CASE v_type WHEN 'cash_sale' THEN 'CS' WHEN 'credit_sale' THEN 'CR' WHEN 'purchase' THEN 'PU' WHEN 'sale_return' THEN 'SR' ELSE 'PR' END;
  SELECT rep_code INTO v_rep FROM public.company_members WHERE company_id = cid AND user_id = uid;
  -- The day the invoice is dated. The screen lets him date one back (yesterday's sales entered
  -- today, a delivery from the morning), and it was sent with the payload and dropped here: every
  -- invoice landed on the day it was typed, so day and month reports, visits and the statement
  -- order all counted it in the wrong period, with nothing on screen saying so. A date in the
  -- future is not accepted: it would keep the invoice out of every report until that day.
  v_when := NULLIF(p_invoice->>'created_at','')::timestamptz;
  IF v_when IS NULL OR v_when > now() + interval '1 day' THEN v_when := now(); END IF;
  INSERT INTO public.invoices (user_id, company_id, created_by, warehouse_id, number, invoice_type, party_id, party_name, party_phone, subtotal, discount, total, paid_amount, notes, stock_applied, ref_invoice_id, created_at)
  VALUES (uid, cid, uid, v_wh, coalesce(v_rep || '-', '') || v_prefix || '-' || lpad(v_seq::text, greatest(5, length(v_seq::text)), '0'), v_type, v_party_id, v_party_name, v_party_phone, 0, 0, 0, 0,
          NULLIF(p_invoice->>'notes',''), true, v_ref, v_when)
  RETURNING * INTO v_inv;
  v_subtotal := public._write_invoice_items(v_inv.id, v_type, p_items, v_wh);
  v_discount := round(coalesce((p_invoice->>'discount')::numeric, 0), 2);
  IF v_discount < 0 OR v_discount > v_subtotal THEN RAISE EXCEPTION 'invalid discount'; END IF;
  v_extras := public._clean_extras(p_invoice->'extra_charges');
  SELECT coalesce(sum((x->>'amount')::numeric), 0) INTO v_extra FROM jsonb_array_elements(v_extras) x;
  v_total := round(v_subtotal - v_discount + v_extra, 2);
  v_paid := CASE WHEN v_is_return THEN 0 WHEN v_type = 'cash_sale' THEN v_total ELSE round(coalesce((p_invoice->>'paid_amount')::numeric, 0), 2) END;
  IF v_paid < 0 OR v_paid > v_total THEN RAISE EXCEPTION 'invalid paid amount'; END IF;
  UPDATE public.invoices SET extra_charges = v_extras, extra_total = v_extra, subtotal = v_subtotal, discount = v_discount, total = v_total, paid_amount = v_paid
    WHERE id = v_inv.id RETURNING * INTO v_inv;
  PERFORM public._check_return_limits(v_inv.id);
  RETURN v_inv;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.save_invoice(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_invoice(jsonb, jsonb) TO authenticated;
