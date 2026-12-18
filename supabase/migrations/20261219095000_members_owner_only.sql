-- **الأدوار والأعضاء للمالك بس** (قرار مينا، ١٨ ديسمبر ٢٠٢٦).
--
-- السياسة كانت بتسمح للمدير يغيّر الأدوار ويشيل أعضاء، والواجهة (`permissions.ts`) والمنتج
-- بيقولوا المالك بس. الواجهة هي العقد — السياسة اتشدّت للمالك.
--
-- القراءة تفضل **لكل أعضاء الشركة**: شاشة الفريق وتسوية المناديب محتاجين القايمة كاملة.
-- ومفيش سياسة فرع على الأعضاء: صف العضو هو «هو شغال في فرع إيه»، مش مستند بيتخفي عن فرع.

DROP POLICY IF EXISTS "member update" ON public.company_members;
CREATE POLICY "member update" ON public.company_members FOR UPDATE TO authenticated
  USING (
    role <> 'owner'
    AND user_id <> auth.uid()
    AND EXISTS (SELECT 1 FROM public.companies c WHERE c.id = company_members.company_id AND c.owner_id = auth.uid())
  )
  WITH CHECK (
    role IN ('manager', 'rep')
    AND user_id <> auth.uid()
    AND EXISTS (SELECT 1 FROM public.companies c WHERE c.id = company_members.company_id AND c.owner_id = auth.uid())
  );

DROP POLICY IF EXISTS "member delete" ON public.company_members;
CREATE POLICY "member delete" ON public.company_members FOR DELETE TO authenticated
  USING (
    role <> 'owner'
    AND user_id <> auth.uid()
    AND EXISTS (SELECT 1 FROM public.companies c WHERE c.id = company_members.company_id AND c.owner_id = auth.uid())
  );
