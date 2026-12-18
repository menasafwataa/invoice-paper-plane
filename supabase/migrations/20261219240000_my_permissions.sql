-- **قايمة صلاحيات المستخدم الحالي في نداء واحد** — عشان الجهاز يعرف إيه اللي ينزّل أوفلاين من غير
-- ما يسأل عشرين مرة، ويقدر يقرر وهو مقطوع عن الشبكة بالقيمة اللي نزّلها آخر مرة.
CREATE OR REPLACE FUNCTION public.my_permissions()
RETURNS TABLE (permission_key text, allowed boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT k.key, public.can(k.key) FROM public.permission_keys() k
$$;
REVOKE EXECUTE ON FUNCTION public.my_permissions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_permissions() TO authenticated;

-- حارس: القايمة ما تبقاش أوسع من `can()`.
DO $$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'my_permissions';
  IF v_src IS NULL OR position('can(' in v_src) = 0 THEN
    RAISE EXCEPTION 'my_permissions مش بتقرا من can()';
  END IF;
END $$;
