-- ============================================================================
-- أربع عيوب أمان/أرقام (قايمة الـ١١٦: ٣٣ · ٧٢ · ١١٥ · ١١٦) — ١٩ ديسمبر ٢٠٢٦
--
-- الملف ده بيعيد تعريف الدوال المتأثرة بالنسخة الصح كاملة (CREATE OR REPLACE، من غير أي مسح
-- ولا كتابة على بيانات)، عشان الداتابيز الحية تاخد التصحيح حتى لو ميجريشن قديم ما اتشغّلش.
--
--  ٣٣) شركة السيرفر كانت واحدة للحساب: `my_company_id()` بتقرا صف واحد لليوزر، فجهازين على نفس
--      الحساب بيتخانقوا على نفس الصف. جهاز بيقرا شركة (اللي في الـlocalStorage بتاعه) والتاني
--      بيغيّر الصف، فكتابة الجهاز الأول تروح شركة تانية. الحل: النطاق بقى **لكل جهاز**، والجهاز
--      بيقوله في هيدر `x-device-id`، و`my_company_id()` بتقرا صف الجهاز الأول وبعدين صف الحساب.
--  ٧٢) `_apply_stock` و`_reverse_invoice_stock` كانوا بيتأكدوا من الشركة بس: أي مندوب يقدر ينادي
--      `_reverse_invoice_stock` على فاتورة من بتاعته من غير ما يمسحها، فينزل المخزون والفاتورة
--      تفضل. وكمان العكس ما كانش محمي بقفل صف: نداءين في نفس اللحظة بيخصموا مرتين.
--  ١١٥) حدّ المرتجع كان بيتقارن بوحدة السطر مش بالوحدة الأساسية (كرتونة × معاملها)، فمرتجع صح
--      بيترفض، ومرتجع أكبر من المبيع بيعدي.
--  ١١٦) المرتجعات السابقة كانت بتتعدّ لليوزر اللي بينادي بس (الدالة SECURITY INVOKER والـRLS
--      بتخفي فواتير المندوبين التانيين)، فمندوبين في نفس الشركة يرجّعوا الكمية كاملة كل واحد.
-- ============================================================================

-- ============================================================================
-- ١) نطاق الشركة لكل جهاز (عيب ٣٣)
-- ============================================================================

-- صف لكل (حساب، جهاز). صف الحساب في `user_scope` بيفضل موجود زي ما هو: بيبقى الافتراضي لجهاز
-- جديد ما اختارش بعد، فالتليفون الجديد بيفتح على الشركة اللي الحساب شغال فيها.
CREATE TABLE IF NOT EXISTS public.user_device_scope (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  device_id text NOT NULL CHECK (length(device_id) BETWEEN 4 AND 80),
  company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.branches(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, device_id)
);

ALTER TABLE public.user_device_scope ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_device_scope own" ON public.user_device_scope;
CREATE POLICY "user_device_scope own" ON public.user_device_scope FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_device_scope TO authenticated;
GRANT ALL ON public.user_device_scope TO service_role;

-- الجهاز بيعرّف نفسه في هيدر الطلب. غيابه (تطبيق قديم، أو استعلام من غير هيدر) مش خطأ: بنرجع
-- لصف الحساب زي الأول. الهيدر نص من العميل، فمينفعش يبقى ثقة: الصف بيتقارن بعضوية نشطة في
-- `my_company_id()`، وأسوأ حاجة يعملها صاحب الحساب إنه يغيّر شركة **حسابه هو**.
CREATE OR REPLACE FUNCTION public.my_device_id()
RETURNS text LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  h text;
BEGIN
  h := current_setting('request.headers', true);
  IF h IS NULL OR btrim(h) = '' THEN RETURN NULL; END IF;
  RETURN nullif(btrim(coalesce((h::jsonb) ->> 'x-device-id', '')), '');
EXCEPTION WHEN others THEN
  -- هيدر مش JSON، أو صيغة مش متوقعة: مفيش جهاز، ونرجع لصف الحساب.
  RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.my_device_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_device_id() TO authenticated;

-- الشركة: صف الجهاز (لو فيه ولو العضوية لسه نشطة) ثم صف الحساب ثم أول عضوية نشطة.
-- `is_active` بتاعة قفل الحساب (١٩ ديسمبر) زي ما هي: الحساب المقفول بيرجع NULL وكل RLS بتقع.
CREATE OR REPLACE FUNCTION public.my_company_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    (SELECT s.company_id
       FROM public.user_device_scope s
       JOIN public.company_members m
         ON m.company_id = s.company_id AND m.user_id = auth.uid() AND coalesce(m.is_active, true)
      WHERE s.user_id = auth.uid() AND s.device_id = public.my_device_id()),
    (SELECT s.company_id
       FROM public.user_scope s
       JOIN public.company_members m
         ON m.company_id = s.company_id AND m.user_id = auth.uid() AND coalesce(m.is_active, true)
      WHERE s.user_id = auth.uid()),
    (SELECT m.company_id FROM public.company_members m
      WHERE m.user_id = auth.uid() AND coalesce(m.is_active, true)
      ORDER BY m.created_at, m.company_id LIMIT 1)
  )
$$;
REVOKE EXECUTE ON FUNCTION public.my_company_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_company_id() TO authenticated;

-- الدور بقى دور اللي في **الشركة اللي شغال فيها**، مش دور أول عضوية في الجدول: حساب مالك في
-- شركة ومندوب في تانية كان ممكن ياخد صلاحية المالك وهو شغال في التانية.
CREATE OR REPLACE FUNCTION public.my_role()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.role FROM public.company_members m
   WHERE m.user_id = auth.uid()
     AND coalesce(m.is_active, true)
     AND m.company_id = public.my_company_id()
   LIMIT 1
$$;
REVOKE EXECUTE ON FUNCTION public.my_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_role() TO authenticated;

-- الفرع: المندوب على فرعه هو (زي ما هو)، غير كده فرع الجهاز ثم فرع الحساب ثم الرئيسي.
CREATE OR REPLACE FUNCTION public.my_branch_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    (SELECT b.id FROM public.company_members m
       JOIN public.branches b ON b.id = m.branch_id AND b.company_id = m.company_id
      WHERE m.user_id = auth.uid() AND m.company_id = public.my_company_id() AND m.role = 'rep'),
    (SELECT b.id FROM public.user_device_scope s
       JOIN public.branches b ON b.id = s.branch_id AND b.company_id = s.company_id
      WHERE s.user_id = auth.uid() AND s.device_id = public.my_device_id()
        AND s.company_id = public.my_company_id()),
    (SELECT b.id FROM public.user_scope s
       JOIN public.branches b ON b.id = s.branch_id AND b.company_id = s.company_id
      WHERE s.user_id = auth.uid() AND s.company_id = public.my_company_id()),
    (SELECT b.id FROM public.branches b WHERE b.company_id = public.my_company_id() AND b.is_default LIMIT 1),
    (SELECT b.id FROM public.branches b WHERE b.company_id = public.my_company_id() ORDER BY b.created_at, b.id LIMIT 1)
  )
$$;
REVOKE EXECUTE ON FUNCTION public.my_branch_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_branch_id() TO authenticated;

-- `can()`: نفس صلاحيات الشركة اللي شغال فيها الجهاز.
CREATE OR REPLACE FUNCTION public.can(p_key text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_role text;
  v_allowed boolean;
  v_company uuid := public.my_company_id();
BEGIN
  SELECT m.role INTO v_role
    FROM public.company_members m
   WHERE m.user_id = auth.uid() AND coalesce(m.is_active, true) AND m.company_id = v_company
   LIMIT 1;
  IF v_role IS NULL THEN RETURN false; END IF;
  IF v_role = 'owner' THEN RETURN true; END IF;
  IF v_company IS NULL THEN RETURN false; END IF;
  SELECT up.allowed INTO v_allowed
  FROM public.user_permissions up
  WHERE up.company_id = v_company AND up.user_id = auth.uid() AND up.permission_key = p_key;
  IF FOUND THEN RETURN v_allowed; END IF;
  SELECT rp.allowed INTO v_allowed
  FROM public.role_permissions rp
  WHERE rp.company_id = v_company AND rp.role = v_role AND rp.permission_key = p_key;
  IF FOUND THEN RETURN v_allowed; END IF;
  RETURN public.permission_default(v_role, p_key);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.can(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can(text) TO authenticated;

-- التبديل بيكتب صف الجهاز (لو الطلب جاي من جهاز) وصف الحساب مع بعض. صف الحساب بيفضل الافتراضي
-- لجهاز جديد، وصف الجهاز هو اللي بيحكم على الجهاز اللي اختار.
CREATE OR REPLACE FUNCTION public.set_active_scope(p_company uuid, p_branch uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  v_branch uuid;
  v_device text := public.my_device_id();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.company_members m
     WHERE m.user_id = uid AND m.company_id = p_company AND coalesce(m.is_active, true)
  ) THEN
    RAISE EXCEPTION 'not a member of this company';
  END IF;
  IF p_branch IS NOT NULL THEN
    SELECT b.id INTO v_branch FROM public.branches b WHERE b.id = p_branch AND b.company_id = p_company;
    IF v_branch IS NULL THEN RAISE EXCEPTION 'branch is not in this company'; END IF;
  ELSE
    SELECT b.id INTO v_branch FROM public.branches b WHERE b.company_id = p_company AND b.is_default LIMIT 1;
  END IF;
  IF v_device IS NOT NULL THEN
    INSERT INTO public.user_device_scope (user_id, device_id, company_id, branch_id, updated_at)
    VALUES (uid, v_device, p_company, v_branch, now())
    ON CONFLICT (user_id, device_id) DO UPDATE
      SET company_id = excluded.company_id, branch_id = excluded.branch_id, updated_at = now();
  END IF;
  INSERT INTO public.user_scope (user_id, company_id, branch_id, updated_at)
  VALUES (uid, p_company, v_branch, now())
  ON CONFLICT (user_id) DO UPDATE
    SET company_id = excluded.company_id, branch_id = excluded.branch_id, updated_at = now();
  RETURN jsonb_build_object('company_id', p_company, 'branch_id', v_branch);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.set_active_scope(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_active_scope(uuid, uuid) TO authenticated;

-- شركة جديدة: الجهاز اللي عملها بيتنقل عليها فورًا، وإلا صف الجهاز القديم يفضل يودّي كتاباته
-- للشركة القديمة والعميل شايف الجديدة.
CREATE OR REPLACE FUNCTION public.create_company(p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  v_name text := NULLIF(btrim(coalesce(p_name, '')), '');
  v_device text := public.my_device_id();
  cid uuid;
  bid uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF v_name IS NULL THEN RAISE EXCEPTION 'company needs a name'; END IF;

  INSERT INTO public.companies (owner_id, name) VALUES (uid, v_name) RETURNING id INTO cid;
  INSERT INTO public.company_members (company_id, user_id, role) VALUES (cid, uid, 'owner');
  INSERT INTO public.company_join_codes (company_id) VALUES (cid) ON CONFLICT (company_id) DO NOTHING;
  SELECT b.id INTO bid FROM public.branches b WHERE b.company_id = cid AND b.is_default;
  INSERT INTO public.company_settings (company_id, store_name) VALUES (cid, v_name)
    ON CONFLICT (company_id) DO NOTHING;
  IF v_device IS NOT NULL THEN
    INSERT INTO public.user_device_scope (user_id, device_id, company_id, branch_id, updated_at)
    VALUES (uid, v_device, cid, bid, now())
    ON CONFLICT (user_id, device_id) DO UPDATE
      SET company_id = excluded.company_id, branch_id = excluded.branch_id, updated_at = now();
  END IF;
  INSERT INTO public.user_scope (user_id, company_id, branch_id, updated_at)
  VALUES (uid, cid, bid, now())
  ON CONFLICT (user_id) DO UPDATE
    SET company_id = excluded.company_id, branch_id = excluded.branch_id, updated_at = now();
  RETURN jsonb_build_object('company_id', cid, 'branch_id', bid, 'name', v_name);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.create_company(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_company(text) TO authenticated;

-- ============================================================================
-- ٢) المخزون: الشركة + الدور + قفل الصف (عيب ٧٢)
-- ============================================================================

-- حركة مخزون داخلية: الصنف والمخزن لازم يكونوا في شركة اللي بينادي. الدالة مش متاحة للمستخدم
-- المسجّل خالص (النداءات بتيجي من دوال definer جواها)، فالـgrant مش محتاجها.
CREATE OR REPLACE FUNCTION public._apply_stock(p_product uuid, p_warehouse uuid, p_delta numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cid uuid := public.my_company_id();
BEGIN
  IF cid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF p_delta IS NULL OR p_delta = 0 THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = p_product AND p.company_id = cid) THEN
    RAISE EXCEPTION 'invalid product';
  END IF;
  IF p_warehouse IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.warehouses w WHERE w.id = p_warehouse AND w.company_id = cid
  ) THEN
    RAISE EXCEPTION 'invalid warehouse';
  END IF;
  INSERT INTO public.product_stock (product_id, warehouse_id, qty) VALUES (p_product, p_warehouse, p_delta)
  ON CONFLICT (product_id, warehouse_id) DO UPDATE SET qty = product_stock.qty + p_delta;
END;
$$;
REVOKE EXECUTE ON FUNCTION public._apply_stock(uuid, uuid, numeric) FROM PUBLIC, anon, authenticated;

-- عكس مخزون فاتورة:
--   • الفاتورة لازم تكون في شركة اللي بينادي، والقفل عليها يمنع نداءين متزامنين.
--   • العلم `stock_applied` بيتصفّر في نفس المعاملة، فالنداء التاني بيخرج من غير ما يخصم تاني.
--   • مش أي حد: مالك/مدير، أو صاحب الفاتورة **من جوه عملية مستند** (مسح/تعديل) بترفع علم
--     `app.document_stock`. نداء مباشر من مندوب على فاتورة من بتاعته بيترفض.
CREATE OR REPLACE FUNCTION public._reverse_invoice_stock(p_inv uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_old public.invoices;
  v_sign integer;
  r record;
  cid uuid := public.my_company_id();
  uid uuid := auth.uid();
  v_document boolean := coalesce(current_setting('app.document_stock', true), '') = '1';
BEGIN
  IF uid IS NULL OR cid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  SELECT * INTO v_old FROM public.invoices WHERE id = p_inv AND company_id = cid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid invoice'; END IF;
  IF NOT public.is_company_admin(cid)
     AND (v_old.created_by IS DISTINCT FROM uid OR NOT v_document) THEN
    RAISE EXCEPTION 'not allowed to reverse stock' USING errcode = 'insufficient_privilege';
  END IF;
  IF NOT v_old.stock_applied THEN RETURN; END IF;
  PERFORM set_config('app.skip_stock_sync', '1', true);
  v_sign := public.invoice_stock_sign(v_old.invoice_type);
  FOR r IN
    SELECT product_id, sum(qty * coalesce(unit_factor, 1)) AS q
      FROM public.invoice_items
     WHERE invoice_id = p_inv AND product_id IS NOT NULL
     GROUP BY product_id
  LOOP
    UPDATE public.products SET qty = qty - v_sign * r.q WHERE id = r.product_id AND company_id = cid;
    IF v_old.warehouse_id IS NOT NULL THEN
      PERFORM public._apply_stock(r.product_id, v_old.warehouse_id, -v_sign * r.q);
    END IF;
  END LOOP;
  UPDATE public.invoices SET stock_applied = false WHERE id = p_inv;
END;
$$;
REVOKE EXECUTE ON FUNCTION public._reverse_invoice_stock(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._reverse_invoice_stock(uuid) TO authenticated;

-- المسح: نفس جسم `20261218200000` بالحرف، وزاد سطر واحد بيرفع علم عملية المستند قبل العكس.
CREATE OR REPLACE FUNCTION public.delete_invoice(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  cid uuid := public.my_company_id();
  v_inv public.invoices;
  v_gone integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_id AND company_id = cid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice not found'; END IF;
  IF EXISTS (SELECT 1 FROM public.invoices r WHERE r.ref_invoice_id = p_id AND r.company_id = cid) THEN
    RAISE EXCEPTION 'invoice has returns - delete its returns first';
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
END;
$$;
REVOKE EXECUTE ON FUNCTION public.delete_invoice(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_invoice(uuid) TO authenticated;

-- التعديل: نفس جسم `20261211010000` بالحرف، وزاد العلم حوالين نداءات العكس (زي المسح).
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
        notes = NULLIF(p_invoice->>'notes',''), stock_applied = v_old.stock_applied
    WHERE id = p_id AND company_id = cid RETURNING * INTO v_inv;
  PERFORM public._check_return_limits(p_id);
  RETURN v_inv;
END;
$$;

-- ============================================================================
-- ٣) حدّ المرتجع: بالوحدة الأساسية وللشركة كلها (عيوب ١١٥ و١١٦)
-- ============================================================================

-- المقارنة بالوحدة الأساسية (كرتونة × معاملها) على الطرفين، والمرتجعات السابقة بتتعدّ من كل
-- الشركة مش من فواتير اللي بينادي بس. الدالة DEFINER عشان الـRLS ما تقصّش المجموع على مندوب
-- واحد، والفلتر بالشركة مكتوب جواها صريح.
CREATE OR REPLACE FUNCTION public._check_return_limits(p_inv uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cid uuid := public.my_company_id();
  v_ref uuid;
  v_type text;
  r record;
BEGIN
  IF cid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  SELECT ref_invoice_id, invoice_type INTO v_ref, v_type
    FROM public.invoices WHERE id = p_inv AND company_id = cid;
  IF v_ref IS NULL THEN RETURN; END IF;
  FOR r IN
    SELECT it.product_id, it.product_name,
      (SELECT coalesce(sum(o.qty * greatest(coalesce(o.unit_factor, 1), 1)), 0)
         FROM public.invoice_items o
        WHERE o.invoice_id = v_ref AND o.company_id = cid AND o.product_id = it.product_id) AS sold,
      (SELECT coalesce(sum(y.qty * greatest(coalesce(y.unit_factor, 1), 1)), 0)
         FROM public.invoice_items y
        WHERE y.invoice_id = p_inv AND y.company_id = cid AND y.product_id = it.product_id) AS mine,
      (SELECT coalesce(sum(x.qty * greatest(coalesce(x.unit_factor, 1), 1)), 0)
         FROM public.invoice_items x
         JOIN public.invoices xi ON xi.id = x.invoice_id
        WHERE xi.ref_invoice_id = v_ref AND xi.company_id = cid
          AND xi.id <> p_inv
          AND x.product_id = it.product_id) AS others
    FROM public.invoice_items it
   WHERE it.invoice_id = p_inv AND it.company_id = cid AND it.product_id IS NOT NULL
   GROUP BY it.product_id, it.product_name
  LOOP
    IF r.others + r.mine > r.sold + 0.0001 THEN
      RAISE EXCEPTION 'المرتجع أكتر من الكمية اللي في الفاتورة الأصلية (المتاح %)',
        round(greatest(r.sold - r.others, 0), 3)
        USING errcode = 'check_violation';
    END IF;
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM public.invoice_items it
     WHERE it.invoice_id = p_inv AND it.company_id = cid
       AND (it.product_id IS NULL OR NOT EXISTS (
         SELECT 1 FROM public.invoice_items o
          WHERE o.invoice_id = v_ref AND o.company_id = cid AND o.product_id = it.product_id))
  ) THEN
    RAISE EXCEPTION 'return contains a product that is not on the original invoice';
  END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public._check_return_limits(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._check_return_limits(uuid) TO authenticated;

-- نفس القاعدة على بند المرتجع وقت الإدخال: DEFINER عشان تعدّ مرتجعات كل المندوبين، والوحدات
-- أساسية على الطرفين.
CREATE OR REPLACE FUNCTION public.guard_return_quantity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_type text;
  v_ref uuid;
  cid uuid;
  v_orig numeric := 0;
  v_done numeric := 0;
  v_new numeric := 0;
BEGIN
  SELECT i.invoice_type, i.ref_invoice_id, i.company_id INTO v_type, v_ref, cid
  FROM public.invoices i WHERE i.id = NEW.invoice_id;
  IF v_type IS NULL OR v_type NOT IN ('sale_return', 'purchase_return') OR v_ref IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.product_id IS NULL THEN RETURN NEW; END IF;
  v_new := coalesce(NEW.qty, 0) * greatest(coalesce(NEW.unit_factor, 1), 1);
  IF v_new <= 0 THEN RETURN NEW; END IF;
  SELECT coalesce(sum(coalesce(oi.qty, 0) * greatest(coalesce(oi.unit_factor, 1), 1)), 0) INTO v_orig
  FROM public.invoice_items oi
  WHERE oi.invoice_id = v_ref AND oi.product_id = NEW.product_id;
  IF v_orig <= 0 THEN RETURN NEW; END IF;
  SELECT coalesce(sum(coalesce(ri.qty, 0) * greatest(coalesce(ri.unit_factor, 1), 1)), 0) INTO v_done
  FROM public.invoice_items ri
  JOIN public.invoices r ON r.id = ri.invoice_id
  WHERE r.company_id = cid AND r.ref_invoice_id = v_ref AND r.invoice_type = v_type
    AND ri.product_id = NEW.product_id AND r.id <> NEW.invoice_id;
  IF v_done + v_new > v_orig + 0.0001 THEN
    RAISE EXCEPTION 'المرتجع أكتر من الكمية اللي في الفاتورة الأصلية (المتاح %)',
      round(greatest(v_orig - v_done, 0), 3) USING errcode = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_return_quantity ON public.invoice_items;
CREATE TRIGGER guard_return_quantity BEFORE INSERT ON public.invoice_items
  FOR EACH ROW EXECUTE FUNCTION public.guard_return_quantity();

-- ============================================================================
-- ٤) فحص بعد التنفيذ: الدوال اتعرّفت بالشكل الصح، والمستخدم المسجّل ما يقدرش ينادي المخزون.
--    تحذير مش استثناء (زي `20261218190000`): الفحص تقرير، والإصلاح فوق.
-- ============================================================================
DO $$
DECLARE
  v_src text;
  v_ok boolean;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'my_company_id';
  IF v_src IS NULL OR v_src NOT ILIKE '%user_device_scope%' THEN
    RAISE WARNING 'my_company_id لسه مش بتقرا نطاق الجهاز';
  END IF;

  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = '_reverse_invoice_stock';
  IF v_src IS NULL OR v_src NOT ILIKE '%FOR UPDATE%' OR v_src NOT ILIKE '%stock_applied = false%' THEN
    RAISE WARNING '_reverse_invoice_stock من غير قفل أو من غير تصفير العلم';
  END IF;

  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = '_check_return_limits';
  IF v_src IS NULL OR v_src NOT ILIKE '%unit_factor%' THEN
    RAISE WARNING '_check_return_limits لسه بتقارن بوحدة السطر';
  END IF;

  SELECT has_function_privilege('authenticated', 'public._apply_stock(uuid, uuid, numeric)', 'EXECUTE') INTO v_ok;
  IF v_ok THEN RAISE WARNING '_apply_stock لسه متاحة للمستخدم المسجّل'; END IF;
END $$;
