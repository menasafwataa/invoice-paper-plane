-- أكواد الانضمام: الشركة اللي اتخلقت قبل جدول company_join_codes مالهاش صف فيه، و"إنشاء أكواد جديدة"
-- كان بيعمل UPDATE على صف مش موجود — يعني مفيش أكواد ولا طريقة تطلعها. بقى بيعمل upsert، فأول ما
-- المالك يدوس الزر الصف بيتخلق والأكواد بتظهر.

DROP FUNCTION IF EXISTS public.regenerate_join_codes();

CREATE OR REPLACE FUNCTION public.regenerate_join_codes()
RETURNS TABLE (rep_code uuid, manager_code uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cid uuid := public.my_company_id();
BEGIN
  IF cid IS NULL OR NOT public.is_company_admin(cid) THEN RAISE EXCEPTION 'admins only'; END IF;
  INSERT INTO public.company_join_codes AS jc (company_id)
  VALUES (cid)
  ON CONFLICT (company_id) DO UPDATE
    SET rep_code = gen_random_uuid(), manager_code = gen_random_uuid();
  RETURN QUERY SELECT jc.rep_code, jc.manager_code FROM public.company_join_codes jc WHERE jc.company_id = cid;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.regenerate_join_codes() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.regenerate_join_codes() TO authenticated;

-- الشركة اللي مالهاش صف: يتخلق لها صف بأكواد جديدة وترجع الأكواد. بتتنادى من شاشة الشركة والفريق
-- لما الأكواد تكون ناقصة، فمش محتاج المالك يدوس حاجة.
DROP FUNCTION IF EXISTS public.ensure_join_codes();

CREATE OR REPLACE FUNCTION public.ensure_join_codes()
RETURNS TABLE (rep_code uuid, manager_code uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cid uuid := public.my_company_id();
BEGIN
  IF cid IS NULL OR NOT public.is_company_admin(cid) THEN RAISE EXCEPTION 'admins only'; END IF;
  INSERT INTO public.company_join_codes AS jc (company_id) VALUES (cid) ON CONFLICT (company_id) DO NOTHING;
  RETURN QUERY SELECT jc.rep_code, jc.manager_code FROM public.company_join_codes jc WHERE jc.company_id = cid;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.ensure_join_codes() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_join_codes() TO authenticated;
