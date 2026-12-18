-- 20261219106000_invoice_discount_kind_save.sql
-- ١٨ ديسمبر ٢٠٢٦ — طريقة الخصم بتتسجل على الفاتورة.
--
-- العمودين `discount_kind` و`discount_pct` موجودين من `20261218160000`، بس **محدش كان بيكتبهم**:
-- `save_invoice`/`update_invoice` بياخدوا `discount` (المبلغ) وخلاص. الشاشة بتكتب نسبة والسيرفر
-- بيرميها، فالفاتورة ترجع «مبلغ» واللي يعدّلها أو يشوفها بعد كده ما يعرفش إنها كانت نسبة.
--
-- الجسمين هنا **منقولين حرفيًا** من `20261211010000_paid_above_total.sql` (آخر نسخة مطبَّقة)،
-- والزيادة ثلاث حاجات بس في كل دالة:
--   ١) `v_dkind text; v_dpct numeric;` في DECLARE
--   ٢) حسابهم بعد `v_discount` (نسبة → ٠-١٠٠، وأي حاجة غير 'percent' معناها مبلغ)
--   ٣) العمودين `discount_kind`/`discount_pct` في الـUPDATE
-- مفيش سطر تاني اتغيّر.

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
  v_dkind text; v_dpct numeric;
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
  -- **طريقة الخصم بتتسجل مع الفاتورة**: العمود `discount` بيفضل المبلغ بالجنيه (هو اللي بيتطبع
  -- وبيتحسب منه الإجمالي)، والعمودين دول بيقولوا المستخدم كتبه إزاي: نسبة (١٠٪) ولا مبلغ.
  -- قبل كده الشاشة كانت بتبعتهم والسيرفر بيرميهم، فالفاتورة اللي خصمها نسبة كانت ترجع من السيرفر
  -- كأنه مبلغ، والشاشة تعرض «١٠٠ ج.م» بدل «١٠٪» (١٨ ديسمبر ٢٠٢٦).
  v_dkind := CASE WHEN lower(btrim(coalesce(p_invoice->>'discount_kind', 'amount'))) = 'percent' THEN 'percent' ELSE 'amount' END;
  v_dpct := CASE WHEN v_dkind = 'percent'
                 THEN least(greatest(round(coalesce((p_invoice->>'discount_pct')::numeric, 0), 2), 0), 100)
                 ELSE 0 END;
  v_extras := public._clean_extras(p_invoice->'extra_charges');
  SELECT coalesce(sum((x->>'amount')::numeric), 0) INTO v_extra FROM jsonb_array_elements(v_extras) x;
  v_total := round(v_subtotal - v_discount + v_extra, 2);
  v_paid := CASE WHEN v_is_return THEN 0 WHEN v_type = 'cash_sale' THEN v_total ELSE round(coalesce((p_invoice->>'paid_amount')::numeric, 0), 2) END;
  -- المدفوع أكبر من الإجمالي مسموح: الفلوس اللي اتدفعت فعلاً بتتسجل كلها، والزيادة بتخصم من
  -- رصيد الطرف (رصيد سالب = له). اللي بيترفض بس المدفوع بالسالب.
  IF v_paid < 0 THEN RAISE EXCEPTION 'invalid paid amount'; END IF;
  UPDATE public.invoices SET extra_charges = v_extras, extra_total = v_extra, subtotal = v_subtotal, discount = v_discount, total = v_total, paid_amount = v_paid,
         discount_kind = v_dkind, discount_pct = v_dpct
    WHERE id = v_inv.id RETURNING * INTO v_inv;
  PERFORM public._check_return_limits(v_inv.id);
  RETURN v_inv;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.save_invoice(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_invoice(jsonb, jsonb) TO authenticated;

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
  v_dkind text; v_dpct numeric;
  v_sign integer;
  v_inv public.invoices;
  v_prev jsonb := '{}'::jsonb;
  v_when timestamptz;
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
  -- An invoice that came from the old program (stock_applied = false) never moved stock: its
  -- quantities arrived inside products.qty with the import. Rewriting its lines would apply them
  -- for the first time and take the same quantity off the shelf a second time, silently. Apply the
  -- new lines as usual, then take the effect straight back off, so the invoice is corrected and
  -- stock is exactly what it was before the edit. delete_invoice already follows the same rule.
  IF NOT v_old.stock_applied THEN
    UPDATE public.invoices SET stock_applied = true WHERE id = p_id AND company_id = cid;
    PERFORM public._reverse_invoice_stock(p_id);
  END IF;
  v_discount := round(coalesce((p_invoice->>'discount')::numeric, 0), 2);
  IF v_discount < 0 OR v_discount > v_subtotal THEN RAISE EXCEPTION 'invalid discount'; END IF;
  -- **طريقة الخصم بتتسجل مع الفاتورة**: العمود `discount` بيفضل المبلغ بالجنيه (هو اللي بيتطبع
  -- وبيتحسب منه الإجمالي)، والعمودين دول بيقولوا المستخدم كتبه إزاي: نسبة (١٠٪) ولا مبلغ.
  -- قبل كده الشاشة كانت بتبعتهم والسيرفر بيرميهم، فالفاتورة اللي خصمها نسبة كانت ترجع من السيرفر
  -- كأنه مبلغ، والشاشة تعرض «١٠٠ ج.م» بدل «١٠٪» (١٨ ديسمبر ٢٠٢٦).
  v_dkind := CASE WHEN lower(btrim(coalesce(p_invoice->>'discount_kind', 'amount'))) = 'percent' THEN 'percent' ELSE 'amount' END;
  v_dpct := CASE WHEN v_dkind = 'percent'
                 THEN least(greatest(round(coalesce((p_invoice->>'discount_pct')::numeric, 0), 2), 0), 100)
                 ELSE 0 END;
  v_extras := public._clean_extras(p_invoice->'extra_charges');
  SELECT coalesce(sum((x->>'amount')::numeric), 0) INTO v_extra FROM jsonb_array_elements(v_extras) x;
  v_total := round(v_subtotal - v_discount + v_extra, 2);
  v_paid := CASE WHEN v_is_return THEN 0 WHEN v_old.invoice_type = 'cash_sale' THEN v_total ELSE round(coalesce((p_invoice->>'paid_amount')::numeric, 0), 2) END;
  -- المدفوع أكبر من الإجمالي مسموح: الفلوس اللي اتدفعت فعلاً بتتسجل كلها، والزيادة بتخصم من
  -- رصيد الطرف (رصيد سالب = له). اللي بيترفض بس المدفوع بالسالب.
  IF v_paid < 0 THEN RAISE EXCEPTION 'invalid paid amount'; END IF;
  -- The day the invoice carries. An edit may move it (the invoice was entered on the wrong day);
  -- a payload with no date, or a date in the future, leaves the day it already has. This was sent by
  -- the screen and ignored here, so correcting an invoice's date changed nothing anywhere.
  v_when := NULLIF(p_invoice->>'created_at','')::timestamptz;
  IF v_when IS NULL OR v_when > now() + interval '1 day' THEN v_when := v_old.created_at; END IF;
  UPDATE public.invoices
    SET party_id = v_party_id, party_name = v_party_name, party_phone = v_party_phone, created_at = v_when,
        extra_charges = v_extras, extra_total = v_extra, subtotal = v_subtotal, discount = v_discount, total = v_total, paid_amount = v_paid,
        discount_kind = v_dkind, discount_pct = v_dpct,
        notes = NULLIF(p_invoice->>'notes',''), stock_applied = v_old.stock_applied
    WHERE id = p_id AND company_id = cid RETURNING * INTO v_inv;
  PERFORM public._check_return_limits(p_id);
  RETURN v_inv;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.update_invoice(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_invoice(uuid, jsonb, jsonb) TO authenticated;
