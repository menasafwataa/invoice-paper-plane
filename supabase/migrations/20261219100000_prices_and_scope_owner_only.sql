-- **قوايم الأسعار و`user_scope`** (مراجعة أمان، ١٨ ديسمبر ٢٠٢٦).

-- ١) قوايم الأسعار: أي عضو كان بيعدّل ويحذف أسعار الشركة كلها — مندوب يمسح أسعار ٤٠ صنف بنداء
--    واحد، والفواتير ترجع لسعر الصنف الأساسي. الواجهة مالهاش بوابة دور أصلاً، والقاعدة كانت أوسع.
DROP POLICY IF EXISTS "company price lists insert" ON public.price_lists;
CREATE POLICY "company price lists insert" ON public.price_lists FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND public.is_company_admin(company_id));
DROP POLICY IF EXISTS "company price lists update" ON public.price_lists;
CREATE POLICY "company price lists update" ON public.price_lists FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id() AND public.is_company_admin(company_id))
  WITH CHECK (company_id = public.my_company_id() AND public.is_company_admin(company_id));
DROP POLICY IF EXISTS "company price lists delete" ON public.price_lists;
CREATE POLICY "company price lists delete" ON public.price_lists FOR DELETE TO authenticated
  USING (company_id = public.my_company_id() AND public.is_company_admin(company_id));

-- أسعار القايمة: نفس الحكم. القراءة لكل الشركة (المندوب بيسعّر منها) والكتابة للمالك/المدير.
DO $$
DECLARE p record;
BEGIN
  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'price_list_prices' LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.price_list_prices', p.policyname);
  END LOOP;
END $$;
CREATE POLICY "price list prices select" ON public.price_list_prices FOR SELECT TO authenticated
  USING (company_id = public.my_company_id());
CREATE POLICY "price list prices write" ON public.price_list_prices FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND public.is_company_admin(company_id));
CREATE POLICY "price list prices update" ON public.price_list_prices FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id() AND public.is_company_admin(company_id))
  WITH CHECK (company_id = public.my_company_id() AND public.is_company_admin(company_id));
CREATE POLICY "price list prices delete" ON public.price_list_prices FOR DELETE TO authenticated
  USING (company_id = public.my_company_id() AND public.is_company_admin(company_id));

-- ٢) `user_scope`: الصف بيتختم بفرع `my_branch_id()` من غير ما يتقارن بالشركة — فرع شركة تانية
--    بيخلي المستخدم يختفي من شاشات فرعه ويقفل حذف الفرع عند الشركة التانية للأبد.
DROP POLICY IF EXISTS "user_scope own" ON public.user_scope;
CREATE POLICY "user_scope own" ON public.user_scope FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (
    user_id = auth.uid()
    AND (company_id IS NULL OR company_id = public.my_company_id())
    AND (branch_id IS NULL OR EXISTS (
      SELECT 1 FROM public.branches b WHERE b.id = user_scope.branch_id AND b.company_id = public.my_company_id()
    ))
  );
