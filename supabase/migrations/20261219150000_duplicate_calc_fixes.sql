-- عيوب الحساب المكرر (ملف `mandoub-duplicate-calc-defects-d45b1c93.md`) — الأول والاتنين في سطر.
--
-- عيب ١: `fill_missing_line_costs` بياخد تكلفة سطر الشراء (للكرتونة) ويضربها في معامل سطر البيع،
--        فربح كل سطر قديم/مستورد يطلع غلط بمعامل الوحدة (١٢×). الإصلاح: قسمة على معامل سطر الشراء
--        الأول، زي `_write_invoice_items`.
-- عيب ٢: تعديل فاتورة نقدي بيضيّع رصيد العميل: الجهاز بيمسك المدفوع الزيادة، و`update_invoice`
--        بيثبّت المدفوع على الإجمالي الجديد. الإصلاح: `greatest(الإجمالي الجديد, المدفوع المُرسل)`.
--
-- الدالتين معاد تعريفهم هنا بنفس الجسم اللي في آخر نسخة (آخر تعريف هو اللي بيشتغل).

CREATE OR REPLACE FUNCTION public.fill_missing_line_costs(p_company uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  cid uuid := coalesce(p_company, public.my_company_id());
  every_company boolean := false;
  n integer := 0;
  m integer := 0;
BEGIN
  IF cid IS NULL THEN
    IF auth.uid() IS NULL THEN every_company := true; ELSE RETURN 0; END IF;
  END IF;

  -- **تكلفة وحدة أساس، مش تكلفة وحدة السطر.** تكلفة سطر الشراء للكرتونة (١٢٠٠ × ١٢ = ١٠٨٠ للسطر)،
  -- وضربها في معامل سطر البيع كان بيدي ١٠٨٠ × ١٢ = ١٢٩٦٠ بدل ١٠٨٠ — ربح كل سطر قديم أو مستورد
  -- بيطلع غلط بمعامل الوحدة (١٨ ديسمبر ٢٠٢٦). القسمة على معامل سطر الشراء الأول، وبعدها الضرب في
  -- معامل سطر البيع، هو نفس اللي بيعمله `_write_invoice_items`.
  WITH last_cost AS (
    SELECT DISTINCT ON (pi.company_id, pc.product_id)
           pi.company_id, pc.product_id,
           coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) / greatest(coalesce(pc.unit_factor, 1), 1) AS cost
    FROM public.invoice_items pc
    JOIN public.invoices pi ON pi.id = pc.invoice_id
    WHERE pi.invoice_type = 'purchase'
      AND pc.product_id IS NOT NULL
      AND coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
      AND (every_company OR pi.company_id = cid)
    ORDER BY pi.company_id, pc.product_id, pi.created_at DESC, pc.id DESC
  )
  UPDATE public.invoice_items ii
  SET unit_cost = round(lc.cost * greatest(coalesce(ii.unit_factor, 1), 1), 4)
  FROM public.invoices si, last_cost lc
  WHERE si.id = ii.invoice_id
    AND si.invoice_type IN ('cash_sale', 'credit_sale')
    AND coalesce(ii.unit_cost, 0) = 0
    AND ii.product_id = lc.product_id
    AND si.company_id IS NOT DISTINCT FROM lc.company_id;
  GET DIAGNOSTICS n = ROW_COUNT;

  UPDATE public.invoice_items ii
  SET unit_cost = round(p.cost_price * greatest(coalesce(ii.unit_factor, 1), 1), 4)
  FROM public.invoices si, public.products p
  WHERE si.id = ii.invoice_id
    AND si.invoice_type IN ('cash_sale', 'credit_sale')
    AND coalesce(ii.unit_cost, 0) = 0
    AND ii.product_id = p.id
    AND coalesce(p.cost_price, 0) > 0
    AND (every_company OR si.company_id = cid);
  GET DIAGNOSTICS m = ROW_COUNT;

  RETURN n + m;
END;
$function$;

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
  -- **الزيادة المدفوعة على إجمالي نقدي ما تختفيش في التعديل.** الجهاز بيمسك المدفوع الزيادة فوق
  -- الإجمالي الجديد (`paidAmountOnSave` في `invoice-edit-save.ts`)، والدالة كانت بتثبّت المدفوع على
  -- الإجمالي الجديد: بيع نقدي ١٠٠٠ مدفوع ١٠٠٠، اتعدّل لـ٨٠٠ → الجهاز ١٠٠٠ (رصيد العميل −٢٠٠) والسيرفر
  -- ٨٠٠ (الرصيد ما اتحركش). القاعدة بقت واحدة في الاتنين: الأكبر بين الإجمالي الجديد والمدفوع المُرسل.
  v_paid := CASE
    WHEN v_is_return THEN 0
    WHEN v_old.invoice_type = 'cash_sale' THEN greatest(v_total, round(coalesce((p_invoice->>'paid_amount')::numeric, 0), 2))
    ELSE round(coalesce((p_invoice->>'paid_amount')::numeric, 0), 2)
  END;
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
