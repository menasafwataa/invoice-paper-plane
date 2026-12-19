-- 20261219320000_update_invoice_keeps_discount_kind.sql
--
-- **عيب فلوس (١٩ ديسمبر ٢٠٢٦): نسبة الخصم بتتحول لمبلغ ثابت بعد أي تعديل.**
--
-- `20261219310100_device_scope_and_stock_guards.sql` أعاد تعريف `update_invoice` وأسقط حفظ
-- `discount_kind` و`discount_pct` اللي كانوا في التعريف الأقدم (`20261219150000_duplicate_calc_fixes`).
-- النتيجة: فاتورة خصمها ١٠٪ بتتحفظ بمبلغ ٢٠ والنسبة صفر، وبعد تعديل الكمية من ١٠ لـ٢٠ (إجمالي ٤٠٠)
-- الخصم يفضل ٢٠ → الإجمالي ٣٨٠ بدل ٣٦٠.
--
-- الميجريشن ده مش بيعدّل القديم (ممكن يكون اتنفّذ خلاص): بيعيد تعريف الدالة من التعريف الحالي
-- بالحرف (`pg_get_functiondef` من `main` 2ad7c5d) ويزوّد الحقلين بس. كل حراس `device_scope`
-- و`stock_applied` و`_reverse_invoice_stock` وتجميد التكلفة زي ما هم، من غير أي تغيير.

CREATE OR REPLACE FUNCTION public.update_invoice(p_id uuid, p_invoice jsonb, p_items jsonb)
 RETURNS invoices
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
    -- عملية مستند: العلم ده هو اللي بيسمح للمندوب بعكس مخزون فاتورته، والنداء المباشر من غيره
    -- بيترفض. بيتشال بعد النداء على طول.
    PERFORM set_config('app.document_stock', '1', true);
    PERFORM public._reverse_invoice_stock(p_id);
    PERFORM set_config('app.document_stock', '0', true);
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
    PERFORM set_config('app.document_stock', '1', true);
    PERFORM public._reverse_invoice_stock(p_id);
    PERFORM set_config('app.document_stock', '0', true);
  END IF;
  v_discount := round(coalesce((p_invoice->>'discount')::numeric, 0), 2);
  IF v_discount < 0 OR v_discount > v_subtotal THEN RAISE EXCEPTION 'invalid discount'; END IF;
  -- **طريقة الخصم بتتسجل مع الفاتورة** (١٩ ديسمبر ٢٠٢٦): العمود `discount` بيفضل المبلغ بالجنيه (هو
  -- اللي بيتطبع وبيتحسب منه الإجمالي)، والعمودين دول بيقولوا المستخدم كتبه إزاي: نسبة ولا مبلغ.
  -- التعريف ده كان بيسقطهم، ففاتورة خصمها ١٠٪ كانت بترجع «مبلغ ٢٠» والنسبة ٠ — وبعد أي تعديل
  -- للكمية الخصم بيفضل ٢٠ ثابت بدل ما يبقى ١٠٪ من الجديد (٢٠٠ ← ٤٠٠ كان بيطلع ٣٨٠ بدل ٣٦٠).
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
$function$;
