-- **قفل حساب مستخدم وفتحه من شاشة الصلاحيات** (قرار مينا، ١٩ ديسمبر ٢٠٢٦).
--
-- المقفول: ما يقدرش يدخل، و`can()` ترجّع `false` لكل حاجة، ومفيش تنزيل بيانات على جهازه.
-- **قفل بس، مفيش مسح**: كل صفوفه مكانها، وأول ما يفتحه يرجع شغال زي ما كان.
--
-- الجلسة المفتوحة بالفعل بتقع في أول طلب: `my_company_id()` و`my_role()` بيرجّعوا `NULL` للحساب
-- المقفول، وكل سياسة في البرنامج مربوطة بواحد منهم — فالقراءة والكتابة بيتقفلوا مع بعض، مش بعد
-- ما يقفل البرنامج.

ALTER TABLE public.company_members ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

-- الحساب المقفول ما بيدخلش: الشركة والدور بيبقوا NULL، وكل RLS بتقع.
CREATE OR REPLACE FUNCTION public.my_company_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT company_id FROM public.company_members
   WHERE user_id = auth.uid() AND coalesce(is_active, true) LIMIT 1
$$;
CREATE OR REPLACE FUNCTION public.my_role()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT role FROM public.company_members
   WHERE user_id = auth.uid() AND coalesce(is_active, true) LIMIT 1
$$;

-- و`can()` تقول `false` صريحة، عشان أي شاشة بتسأل الصلاحية تعرف تقول «مش متاح» بدل ما تحاول.
CREATE OR REPLACE FUNCTION public.can(p_key text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_role text;
  v_allowed boolean;
  v_company uuid;
  v_active boolean;
BEGIN
  SELECT coalesce(m.is_active, true), m.role, m.company_id INTO v_active, v_role, v_company
  FROM public.company_members m WHERE m.user_id = auth.uid() LIMIT 1;
  IF v_role IS NULL OR NOT v_active THEN RETURN false; END IF;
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

-- **المالك بس اللي بيقفل ويفتح، ومش نفسه.** القفل ده في القاعدة، مش في الشاشة: تعديل صف العضوية
-- بقى بصلاحية المالك، والحارس بيمنع أي محاولة تقفل حساب المالك أو ترفع دور حد بنفسه.
CREATE OR REPLACE FUNCTION public.guard_member_active()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    IF OLD.role = 'owner' THEN RAISE EXCEPTION 'حساب المالك ما يتقفلش'; END IF;
    IF public.my_role() <> 'owner' THEN RAISE EXCEPTION 'المالك بس يقفل ويفتح الحسابات'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_member_active ON public.company_members;
CREATE TRIGGER guard_member_active BEFORE UPDATE OF is_active ON public.company_members
  FOR EACH ROW EXECUTE FUNCTION public.guard_member_active();

-- حارس: القفل بيمنع القراءة فعلًا، مش بيعدّي.
DO $$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'my_company_id' AND p.pronargs = 0;
  IF v_src IS NULL OR position('is_active' in v_src) = 0 THEN
    RAISE EXCEPTION 'my_company_id مش بتسأل عن is_active — الحساب المقفول هيفضل يقرا';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'can' AND p.pronargs = 1;
  IF v_src IS NULL OR position('is_active' in v_src) = 0 THEN
    RAISE EXCEPTION 'can() مش بتسأل عن is_active';
  END IF;
END $$;
