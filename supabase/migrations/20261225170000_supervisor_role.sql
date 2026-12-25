-- ============================================================================
-- 170000 — دور «المشرف» في القاعدة
-- ============================================================================
-- **متطبّقش.** الملف ده مكتوب وجاهز، ومستني السيرفر يرجع (٥٣٠).
--
-- المشكلة: الكود بقى فيه أربعة أدوار (`owner · manager · supervisor · rep`) من `c3870d2`،
-- والقيد في القاعدة لسه `role IN ('owner','manager','rep')` (20261201140000_company_roles.sql:16).
-- يعني أول ما السيرفر يرجع، أي عضو بدور `supervisor` هيترفض عند الكتابة — والمشرف اللي اتعمل
-- محليًا مش هيلاقي له صف.
--
-- ومعه: تعيين مناديب المشرف. الكود بيحفظه على الجهاز (`supervisor-reps-v1`) لأن السيرفر مش موجود؛
-- الجدول هنا هو اللي هياخده لما يرجع. **الافتراضي مافيش صفوف — يعني مفيش مناديب، مش الكل.**

BEGIN;

-- ١) القيد يقبل المشرف
ALTER TABLE public.company_members
  DROP CONSTRAINT IF EXISTS company_members_role_check;

ALTER TABLE public.company_members
  ADD CONSTRAINT company_members_role_check
  CHECK (role IN ('owner', 'manager', 'supervisor', 'rep'));

-- ٢) مناديب المشرف
CREATE TABLE IF NOT EXISTS public.supervisor_reps (
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  supervisor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  rep_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, supervisor_id, rep_id)
);

ALTER TABLE public.supervisor_reps ENABLE ROW LEVEL SECURITY;

-- المالك والمدير بيقروا كل التعيينات في شركتهم.
DROP POLICY IF EXISTS supervisor_reps_admin_read ON public.supervisor_reps;
CREATE POLICY supervisor_reps_admin_read ON public.supervisor_reps
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.company_members m
      WHERE m.company_id = supervisor_reps.company_id
        AND m.user_id = auth.uid()
        AND m.role IN ('owner', 'manager')
    )
  );

-- المشرف بيقرا تعييناته هو بس.
DROP POLICY IF EXISTS supervisor_reps_own_read ON public.supervisor_reps;
CREATE POLICY supervisor_reps_own_read ON public.supervisor_reps
  FOR SELECT USING (supervisor_id = auth.uid());

-- المالك بيضيف ويشيل.
DROP POLICY IF EXISTS supervisor_reps_admin_write ON public.supervisor_reps;
CREATE POLICY supervisor_reps_admin_write ON public.supervisor_reps
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.company_members m
      WHERE m.company_id = supervisor_reps.company_id
        AND m.user_id = auth.uid()
        AND m.role = 'owner'
    )
  );

-- ٣) دالة: مناديب المشرف الحالي (فاضية لو مفيش تعيين — مش الكل)
CREATE OR REPLACE FUNCTION public.my_supervised_reps()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT rep_id FROM public.supervisor_reps WHERE supervisor_id = auth.uid();
$$;

COMMIT;
