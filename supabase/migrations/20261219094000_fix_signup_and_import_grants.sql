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
--   • شركة لسه مالهاش أعضاء خالص — أول لحظة في التسجيل، قبل ما صف العضوية يتكتب.
-- أي حساب تاني بيتنده على شركة مش بتاعته بيتوقف زي الأول بالحرف.
CREATE OR REPLACE FUNCTION public._ensure_main_warehouse(cid uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  w uuid;
  mine uuid := public.my_company_id();
  v_owner uuid;
  v_members integer;
BEGIN
  IF cid IS NULL THEN RAISE EXCEPTION 'invalid company'; END IF;
  IF mine IS DISTINCT FROM cid THEN
    SELECT c.owner_id INTO v_owner FROM public.companies c WHERE c.id = cid;
    IF v_owner IS NULL THEN RAISE EXCEPTION 'invalid company'; END IF;
    IF v_owner IS DISTINCT FROM auth.uid() THEN
      SELECT count(*) INTO v_members FROM public.company_members m WHERE m.company_id = cid;
      IF v_members > 0 THEN RAISE EXCEPTION 'invalid company'; END IF;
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
  INSERT INTO public.branches (company_id, name, is_default)
    SELECT cid, 'الفرع الرئيسي', true
     WHERE NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.company_id = cid AND b.is_default);
  RETURN cid;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.ensure_my_company() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_my_company() TO authenticated;

-- ٣) `import_num` للسكرول المسجّل: من غير الـgrant ده كل صف بيرجع «permission denied for function
--    import_num» والملف كله بيترفض.
GRANT EXECUTE ON FUNCTION public.import_num(jsonb, text) TO authenticated;
