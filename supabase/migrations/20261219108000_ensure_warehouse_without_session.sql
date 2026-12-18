-- 20261219108000_ensure_warehouse_without_session.sql
-- ١٨ ديسمبر ٢٠٢٦ — **التسجيل الجديد كان بيقع بالكامل** عند إنشاء المخزن الرئيسي.
--
-- `_ensure_main_warehouse` بتحرس على `public.my_company_id()` و`auth.uid()`، ودول **بيقرأوا هوية
-- الجلسة**. وتريجر إنشاء الحساب (`handle_new_user_settings`) بيشتغل على `insert` في `auth.users`
-- **من غير هوية جلسة** — فـ`auth.uid()` بيرجع `null`، والشركة اللي لسه اتولدت (مالكها `NEW.id`
-- ولسه مفيش أعضاء) بتترفض بـ«invalid company»، والتريجر الفاشل بيوقف الإدخال كله:
-- **صفر مستخدمين اتسجلوا** (اتأكد على PGlite: ١ مطلوب ← ٠ اتحفظوا، قبل ١١٣ وبعد ١٢٣).
--
-- الحراسة الأصلية سليمة وبتفضل: أي حد **مش صاحب الشركة** ما بيدخلهاش. اللي بيتغيّر بس: لما مفيش
-- هوية جلسة خالص (سياق التريجر)، الشركة بتتقبل **لو لسه مالهاش أعضاء** — يعني اللحظة اللي بتتولد
-- فيها بس. شركة ليها أعضاء ومفيش هوية = ترفض زي الأول.
CREATE OR REPLACE FUNCTION public._ensure_main_warehouse(cid uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  w uuid;
  mine uuid := public.my_company_id();
  v_owner uuid;
BEGIN
  IF cid IS NULL THEN RAISE EXCEPTION 'invalid company'; END IF;
  IF mine IS DISTINCT FROM cid THEN
    SELECT c.owner_id INTO v_owner FROM public.companies c WHERE c.id = cid;
    IF auth.uid() IS NULL THEN
      -- سياق التريجر: مفيش جلسة. الشركة الجديدة بس (مالكها متسجّل ولسه مفيش أعضاء) بتتقبل.
      IF v_owner IS NOT NULL AND EXISTS (SELECT 1 FROM public.company_members m WHERE m.company_id = cid) THEN
        RAISE EXCEPTION 'invalid company';
      END IF;
    ELSIF v_owner IS NULL OR v_owner IS DISTINCT FROM auth.uid() THEN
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
