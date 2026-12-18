-- 20261219113000_create_branch_in_named_company.sql
-- ١٨ ديسمبر ٢٠٢٦ — «فرع جديد» على كارت شركة **مش شغالة** كان بيتعمل في الشركة الشغالة.
--
-- `create_branch` بتاخد الشركة من `my_company_id()` (الشركة النشطة على الجهاز)، والشاشة بتناديها
-- ومعاها معرّف الشركة اللي الكارت بتاعها — والمعرّف كان بيتوه. حساب فيه شركتين أ و ب والشغالة أ:
-- «فرع جديد» في كارت ب ⇒ الفرع اتعمل في **أ**، وشركة ب فضلت فرع واحد، والشاشة قالت «اتضاف».
--
-- النسخة دي بتاخد `p_company_id` اختياريًا: لو جاي، لازم يكون **من شركات المستخدم** (عضوية
-- فعلية)، وإلا الشركة النشطة زي الأول. الصلاحية بتتأكد على الشركة اللي هيتكتب فيها مش على النشطة.
CREATE OR REPLACE FUNCTION public.create_branch(
  p_name text,
  p_phone text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_company_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := coalesce(p_company_id, public.my_company_id());
  v_name text := NULLIF(btrim(coalesce(p_name, '')), '');
  bid uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  -- الشركة المطلوبة لازم يكون المستخدم عضو فيها.
  IF p_company_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.company_members m WHERE m.company_id = cid AND m.user_id = uid) THEN
    RAISE EXCEPTION 'not a member of this company';
  END IF;
  IF NOT public.is_company_admin(cid) THEN RAISE EXCEPTION 'only the owner or a manager can add a branch'; END IF;
  IF v_name IS NULL THEN RAISE EXCEPTION 'branch needs a name'; END IF;
  IF EXISTS (SELECT 1 FROM public.branches b WHERE b.company_id = cid AND lower(b.name) = lower(v_name)) THEN
    RAISE EXCEPTION 'a branch with this name already exists';
  END IF;

  INSERT INTO public.branches (company_id, name, phone, address, is_default)
  VALUES (cid, v_name, NULLIF(btrim(coalesce(p_phone, '')), ''), NULLIF(btrim(coalesce(p_address, '')), ''), false)
  RETURNING id INTO bid;

  RETURN jsonb_build_object('branch_id', bid, 'company_id', cid, 'name', v_name);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_branch(text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_branch(text, text, text, uuid) TO authenticated;
