-- **التسجيل الجديد والاستيراد من الشيت واقفين تمامًا — إصلاح فوري** (مراجعة ١/١٠٠، ١٨ ديسمبر ٢٠٢٦).
--
-- ١) `_ensure_main_warehouse` (ميجريشن 20261218190000) بقى بيشترط `cid = my_company_id()`، ووقت
--    إنشاء الشركة المستخدم لسه مش عضو → `my_company_id()` = null → `invalid company` →
--    `insert into auth.users` كله بيرجع. يعني أي حد بينزّل البرنامج بيوقف عند أول خطوة.
-- ٢) `ensure_my_company()` (نسخة 20261208090000) بتستخدم `on conflict (owner_id)` و`on conflict
--    (user_id)`، والقيود دي اتشالت في 20261206040000 → `there is no unique or exclusion constraint
--    matching the ON CONFLICT specification`، فمسار الإنقاذ التاني واقع برضه.
-- ٣) `import_num` (20261209120000) اتعمل لها `REVOKE ... FROM PUBLIC, anon` من غير
--    `GRANT ... TO authenticated`، فكل صف في الاستيراد بيرجع 42501 والملف كله بيترفض.
--
-- الملف آمن يتشغّل أكتر من مرة: `CREATE OR REPLACE` و`GRANT` بس.

-- ١) المخزن الرئيسي: الشركة اللي بتتعمل دلوقتي مالهاش أعضاء لسه.
--
-- الفحص القديم كان بيمنع كل حاجة مش في شركة اللي بينادي. دلوقتي بنقبل كمان:
--   • صاحب الشركة نفسه (`companies.owner_id = auth.uid()`) — مسار إنشاء الشركة والتسجيل.
--   • (اتشال) شركة مالهاش أعضاء — كان بيفتح الشركة لأي حساب مسجّل معاه الـuuid.
-- أي حساب تاني بيتنده على شركة مش بتاعته بيتوقف زي الأول بالحرف.
CREATE OR REPLACE FUNCTION public._ensure_main_warehouse(cid uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  w uuid;
  mine uuid := public.my_company_id();
  v_owner uuid;
BEGIN
  IF cid IS NULL THEN RAISE EXCEPTION 'invalid company'; END IF;
  -- **صاحب الشركة بس**، مش «شركة مالهاش أعضاء»: الفرع ده كان ثغرة — أي حساب مسجّل معاه uuid شركة
  -- فاضية كان يقدر يكتب جواها (اتجربت وعدّت، ١٨ ديسمبر ٢٠٢٦). مسار التسجيل مش محتاجه:
  -- `handle_new_user_settings` بيكتب `companies.owner_id = NEW.id` و`auth.uid()` هو نفس المستخدم.
  IF mine IS DISTINCT FROM cid THEN
    SELECT c.owner_id INTO v_owner FROM public.companies c WHERE c.id = cid;
    IF v_owner IS NULL OR v_owner IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'invalid company';
    END IF;
  END IF;
  SELECT id INTO w FROM public.warehouses WHERE company_id = cid AND kind = 'main' ORDER BY created_at LIMIT 1;
  IF w IS NULL THEN
    INSERT INTO public.warehouses (company_id, name, kind) VALUES (cid, 'المخزن الرئيسي', 'main') RETURNING id INTO w;
  END IF;
  RETURN w;
END;
$$;
REVOKE EXECUTE ON FUNCTION public._ensure_main_warehouse(uuid) FROM PUBLIC, anon;

-- ٢) `ensure_my_company()` من غير `ON CONFLICT`: مفيش قيد يطابقه بعد 20261206040000، والقراءة
--    الأول بعدين الكتابة بتعمل نفس الشغل من غير ما تعتمد على قيد ممكن يتشال.
CREATE OR REPLACE FUNCTION public.ensure_my_company()
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid;
  cid uuid;
BEGIN
  BEGIN
    uid := auth.uid();
  EXCEPTION WHEN OTHERS THEN
    uid := NULL;
  END;
  IF uid IS NULL THEN
    RAISE EXCEPTION 'no session' USING errcode = '42501';
  END IF;
  -- **سباق**: قفل على المستخدم نفسه، لأن الدالة بقت تقرا بعدين تكتب (مفيش `ON CONFLICT` يمسك
  -- التكرار). `data.ts` و`backup.ts` بينادوها مع بعض، فنداءين متوازيين كانوا ممكن يعملوا شركتين
  -- لنفس المستخدم. القفل بيمشي مع الـtransaction وبيتحل لوحده.
  -- (مش unique على `owner_id`: الشركة الواحدة بتسمح بأكتر من شركة للمالك، وده قرار متعمّد في
  -- `20261206040000` — القيد كان هيرجّع القرار ده لورا.)
  PERFORM pg_advisory_xact_lock(hashtext('ensure_my_company:' || uid::text));

  SELECT m.company_id INTO cid FROM public.company_members m
   WHERE m.user_id = uid ORDER BY m.created_at, m.company_id LIMIT 1;
  IF cid IS NULL THEN
    SELECT c.id INTO cid FROM public.companies c WHERE c.owner_id = uid ORDER BY c.created_at, c.id LIMIT 1;
  END IF;
  IF cid IS NULL THEN
    INSERT INTO public.companies (owner_id) VALUES (uid) RETURNING id INTO cid;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.company_members m WHERE m.company_id = cid AND m.user_id = uid) THEN
    INSERT INTO public.company_members (company_id, user_id, role) VALUES (cid, uid, 'owner');
  END IF;
  INSERT INTO public.company_join_codes (company_id) VALUES (cid)
    ON CONFLICT (company_id) DO NOTHING;
  INSERT INTO public.app_settings (user_id, company_id)
    SELECT uid, cid WHERE NOT EXISTS (SELECT 1 FROM public.app_settings s WHERE s.user_id = uid);
  -- `ON CONFLICT DO NOTHING`: شركة عندها فرع بالاسم ده (مش افتراضي) كانت بتصطدم بـ
  -- `branches_name_key` والنادي كله يفشل.
  INSERT INTO public.branches (company_id, name, is_default)
    SELECT cid, 'الفرع الرئيسي', true
     WHERE NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.company_id = cid AND b.is_default)
    ON CONFLICT DO NOTHING;
  RETURN cid;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.ensure_my_company() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_my_company() TO authenticated;

-- ٣) `import_num` للسكرول المسجّل: من غير الـgrant ده كل صف بيرجع «permission denied for function
--    import_num» والملف كله بيترفض.
GRANT EXECUTE ON FUNCTION public.import_num(jsonb, text) TO authenticated;

-- ٤) **`transfer_stock` رجّعت شرط الفرع**: نسخة 20261218190000 سابت فحص «الوجهة في نفس فرع
--    المندوب» اللي كان في `20261209100000_branch_scope.sql:162`. الدالة SECURITY DEFINER، فمندوب
--    معاه id مخزن فرع تاني (من تحويل قديم أو لينك) كان يقدر ينقل مخزون ليه — الـRLS بتخفي المخازن
--    من الشاشة بس، مش من الدالة (مراجعة ١، ١٨ ديسمبر ٢٠٢٦).
CREATE OR REPLACE FUNCTION public.transfer_stock(p_from uuid, p_to uuid, p_product uuid, p_qty numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_have numeric;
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
  IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = p_product AND company_id = cid) THEN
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
  PERFORM public._apply_stock(p_product, p_from, -p_qty);
  PERFORM public._apply_stock(p_product, p_to, p_qty);
  SELECT name INTO v_name FROM public.products WHERE id = p_product;
  INSERT INTO public.stock_transfers (company_id, created_by, from_warehouse, to_warehouse, product_id, product_name, qty, branch_id)
  VALUES (cid, uid, p_from, p_to, p_product, v_name, p_qty, v_from_branch);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.transfer_stock(uuid, uuid, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_stock(uuid, uuid, uuid, numeric) TO authenticated;
