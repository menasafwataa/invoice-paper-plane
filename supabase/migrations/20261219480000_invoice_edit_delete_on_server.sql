-- 20261219480000_invoice_edit_delete_on_server.sql
--
-- **P0 صلاحيات: «تعديل وحذف الفواتير» مقفولة في الشاشة ومفتوحة في القاعدة** (١٩ ديسمبر ٢٠٢٦).
--
-- `can('invoice_edit_delete')` بتتحقق في التطبيق بس. `update_invoice_v2` و`delete_invoice` و
-- `update_invoice` كلهم `SECURITY INVOKER`، والوصول بيتحدد بسياسة RLS على `invoices` — والسياسة
-- بتسمح لصاحب الفاتورة (`created_by = auth.uid()`) من غير ما تسأل عن الصلاحية. النتيجة: مندوب
-- الصلاحية مقفولة عليه عدّل فاتورته من ٩٥ لـ١٥٠ وحذفها، والصف اختفى.
--
-- الإصلاح على تلات طبقات، عشان ما يبقاش فيه باب واحد:
--   ١) `update_invoice` و`update_invoice_v2` و`delete_invoice`: فحص صريح في أول الدالة، رفض بـ
--      exception واضح (`42501`) — مش صفر صفوف ولا تجاهل.
--   ٢) سياسة `UPDATE` على `invoices`: بتشترط `can('invoice_edit_delete')` كمان.
--   ٣) سياسة `DELETE` على `invoices`: نفس الشرط.
-- المالك `can()` عنده `true` دايماً، فمفيش أي تغيير في شغله.
--
-- ROLLBACK (بالترتيب العكسي: 500000 ثم 490000 ثم ده):
--   أعِد تعريف الدوال التلاتة من `20261219340000` و`20261219300000` و`20261219330000` كما هي،
--   وأعِد السياسات: `company invoices update` زي نصها في `20261219250000_purchase_needs_suppliers.sql`،
--   و`company invoices delete` زي نصها في `20261201140000_company_roles.sql:191`.
--
-- خطوات تحقق بعد التطبيق (على PG):
--   ١) مندوب `invoice_edit_delete = false`: `select update_invoice_v2(...)` → 42501.
--   ٢) نفس المندوب: `select delete_invoice('<id>')` → 42501، والفاتورة لسه موجودة.
--   ٣) نفس المندوب: `update invoices set total = 150 where id = ...` → صفر صفوف (RLS).
--   ٤) مالك: نفس النداءات → بتنجح زي الأول.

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

  -- **الصلاحية على القاعدة، مش في الشاشة بس** (١٩ ديسمبر ٢٠٢٦): «تعديل وحذف الفواتير» كانت مقفولة
  -- في `can()` وحدها، والدالة دي ما بتسألش عنها خالص — فمندوب الصلاحية مقفولة عليه عدّل فاتورته
  -- وحذفها فعلًا. الرفض بـexception واضح، مش تجاهل صامت.
  IF NOT public.can('invoice_edit_delete') THEN
    RAISE EXCEPTION 'الصلاحية مقفولة: تعديل وحذف الفواتير' USING ERRCODE = '42501';
  END IF;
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

create or replace function public.update_invoice_v2(p_id uuid, p_invoice jsonb, p_items jsonb, p_expected timestamptz)
returns public.invoices
language plpgsql security invoker set search_path = public as $$
declare
  cid uuid := public.my_company_id();
  v_now timestamptz;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if cid is null then raise exception 'no company'; end if;

  -- **الصلاحية على القاعدة، مش في الشاشة بس** (١٩ ديسمبر ٢٠٢٦): «تعديل وحذف الفواتير» كانت مقفولة
  -- في `can()` وحدها، والدالة دي ما بتسألش عنها خالص — فمندوب الصلاحية مقفولة عليه عدّل فاتورته
  -- وحذفها فعلًا. الرفض بـexception واضح، مش تجاهل صامت.
  IF NOT public.can('invoice_edit_delete') THEN
    RAISE EXCEPTION 'الصلاحية مقفولة: تعديل وحذف الفواتير' USING ERRCODE = '42501';
  END IF;
  select updated_at into v_now from public.invoices where id = p_id and company_id = cid;
  if not found then raise exception 'invoice not found'; end if;
  if p_expected is not null and v_now is not null and v_now > p_expected + interval '1 millisecond' then
    raise exception 'الفاتورة دي اتعدلت على جهاز تاني بعد ما فتحتها. افتحها من جديد وشوف آخر نسخة قبل ما تعدل.'
      using errcode = 'serialization_failure';
  end if;
  return public.update_invoice(p_id, p_invoice, p_items);
end $$;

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

  -- **الصلاحية على القاعدة، مش في الشاشة بس** (١٩ ديسمبر ٢٠٢٦): «تعديل وحذف الفواتير» كانت مقفولة
  -- في `can()` وحدها، والدالة دي ما بتسألش عنها خالص — فمندوب الصلاحية مقفولة عليه عدّل فاتورته
  -- وحذفها فعلًا. الرفض بـexception واضح، مش تجاهل صامت.
  IF NOT public.can('invoice_edit_delete') THEN
    RAISE EXCEPTION 'الصلاحية مقفولة: تعديل وحذف الفواتير' USING ERRCODE = '42501';
  END IF;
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

-- ---- الطبقة التانية والتالتة: السياسات نفسها ----
DROP POLICY IF EXISTS "company invoices update" ON public.invoices;
CREATE POLICY "company invoices update" ON public.invoices FOR UPDATE TO authenticated
  USING (
    company_id = public.my_company_id()
    AND (public.is_company_admin(company_id) OR created_by = auth.uid())
    AND (invoice_type NOT IN ('purchase', 'purchase_return') OR public.can('suppliers'))
    AND public.can('invoice_edit_delete')
  )
  WITH CHECK (
    company_id = public.my_company_id()
    AND (public.is_company_admin(company_id) OR created_by = auth.uid())
    AND (invoice_type NOT IN ('purchase', 'purchase_return') OR public.can('suppliers'))
    AND public.can('invoice_edit_delete')
  );

-- **الحذف زي التعديل بالحرف** (قرار مينا، ١٩ ديسمبر ٢٠٢٦): الصلاحية اسمها «تعديل وحذف الفواتير»،
-- والمالك لما يفتحها بيفتح الحاجتين. سياسة الحذف كانت بتشترط `is_company_admin` كمان، فمندوب
-- مفتوح المفتاح كان يقدر يعدّل فاتورته وما يقدرش يمسحها — صلاحية بتقول حاجة وبتعمل حاجة تانية.
DROP POLICY IF EXISTS "company invoices delete" ON public.invoices;
CREATE POLICY "company invoices delete" ON public.invoices FOR DELETE TO authenticated
  USING (
    company_id = public.my_company_id()
    AND (public.is_company_admin(company_id) OR created_by = auth.uid())
    AND public.can('invoice_edit_delete')
  );
