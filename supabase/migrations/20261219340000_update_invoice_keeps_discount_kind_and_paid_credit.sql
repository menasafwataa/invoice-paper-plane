-- 20261219340000_update_invoice_keeps_discount_kind_and_paid_credit.sql
--
-- **عيبين فلوس في `update_invoice` (١٩ ديسمبر ٢٠٢٦)، في ميجريشن واحد:**
--
-- ١) **نسبة الخصم بتتحول لمبلغ ثابت بعد أي تعديل.** `20261219310100` أعاد تعريف الدالة وأسقط حفظ
--    `discount_kind` و`discount_pct`. فاتورة ١٠٪ (بنود ٢٠٠، خصم ٢٠) بعد تعديل الكمية لـ٤٠٠ كانت
--    تطلع ٣٨٠ بدل ٣٦٠.
-- ٢) **رصيد العميل الدائن بيضيع في تعديل فاتورة نقدي.** `v_paid` كان بيتثبّت على `v_total`، ففاتورة
--    نقدي ١٠٠ اتدفعت كاملة واتعدّلت لـ٨٠ كانت تحفظ مدفوع ٨٠ — والـ٢٠ اللي على حساب العميل تختفي.
--    التعريف الأقدم (`20261219150000`) كان بياخد الأكبر بين الإجمالي والمدفوع.
--
-- التعريف هنا هو تعريف `20261219310100` بالحرف + الإصلاحين. كل الحراس زي ما هم:
-- `app.document_stock` · `_reverse_invoice_stock` · تجميد `unit_cost` · `stock_applied` ·
-- `pg_advisory_xact_lock` · `_check_return_limits` · `_clean_extras` · قاعدة `v_when`.
--
-- `update_invoice_v2` بتنادي `update_invoice` مباشرة، فالإصلاحين بيوصلوها من غير ما تتغيّر.

-- ROLLBACK: أعِد تعريف `update_invoice` من `20261219310100_device_scope_and_stock_guards.sql` كما هو
-- (يعني نرجع العيبين — النسبة بتتحول لمبلغ، والرصيد الدائن بيضيع — فالرجوع هنا بيتطلب كود قديم
-- كمان، مش ميجريشن لوحده).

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
  -- **طريقة الخصم بتتسجل مع الفاتورة** (١٩ ديسمبر ٢٠٢٦): `discount` بيفضل المبلغ، والنوع والنسبة
  -- بيقولوا المستخدم كتبه إزاي. التعريف ده كان بيسقطهم، فخصم ١٠٪ كان يرجع «مبلغ ٢٠» والنسبة صفر،
  -- وبعد أي تعديل كمية الخصم يفضل ٢٠ ثابت (٤٠٠ كان بيطلع ٣٨٠ بدل ٣٦٠).
  v_dkind := CASE WHEN lower(btrim(coalesce(p_invoice->>'discount_kind', 'amount'))) = 'percent' THEN 'percent' ELSE 'amount' END;
  v_dpct := CASE WHEN v_dkind = 'percent'
                 THEN least(greatest(round(coalesce((p_invoice->>'discount_pct')::numeric, 0), 2), 0), 100)
                 ELSE 0 END;
  v_extras := public._clean_extras(p_invoice->'extra_charges');
  SELECT coalesce(sum((x->>'amount')::numeric), 0) INTO v_extra FROM jsonb_array_elements(v_extras) x;
  v_total := round(v_subtotal - v_discount + v_extra, 2);
  -- **المدفوع الزيادة على فاتورة نقدي ما يختفيش في التعديل** (١٩ ديسمبر ٢٠٢٦): الشاشة بتبعت المدفوع
  -- اللي اتحصّل فعلًا (١٠٠ على إجمالي ١٠٠)، والتعديل بيقلّل الإجمالي لـ٨٠ — التعريف ده كان بيحفظ
  -- `v_total` (٨٠) فالـ٢٠ اللي على حساب العميل تضيع. القاعدة (زي التعريف الأقدم): الأكبر بين
  -- الإجمالي الجديد والمدفوع المُرسل. الفرق بيفضل رصيد للعميل، والفلوس اللي اتدفعت بتتسجل كلها.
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
