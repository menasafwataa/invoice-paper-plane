-- 20261219500000_invoices_other_reps_policy.sql
--
-- **P0 صلاحيات: مفتاح «فواتير المناديب التانيين» مالوش أي أثر على القاعدة** (١٩ ديسمبر ٢٠٢٦).
--
-- سياسة القراءة على `invoices` كانت `is_company_admin(company_id) OR created_by = auth.uid()` —
-- يعني المالك لو فتح المفتاح للمندوب، المندوب لسه شايف فواتيره هو بس (١ من ٢)، والقاعدة ما
-- بتسألش عن `can('other_reps_invoices')` خالص. التبديل في شاشة الصلاحيات كان بيلوّن بس.
--
-- الإصلاح: `... OR public.can('other_reps_invoices')`. المالك `can()` عنده `true` دايماً، والمندوب
-- المقفولة عليه الصلاحية لسه شايف فواتيره هو بس — زي ما كان.
--
-- ROLLBACK:
--   DROP POLICY IF EXISTS "company invoices select" ON public.invoices;
--   CREATE POLICY "company invoices select" ON public.invoices FOR SELECT TO authenticated
--     USING (company_id = public.my_company_id()
--            AND (CASE WHEN invoice_type IN ('purchase','purchase_return') THEN public.can('suppliers')
--                      ELSE public.is_company_admin(company_id) OR created_by = auth.uid() END));
--
-- خطوات تحقق (على PG):
--   ١) مندوب `other_reps_invoices = false`: `select count(*) from invoices` → فواتيره هو بس.
--   ٢) المالك يفتح المفتاح لنفس المندوب → نفس النداء → كل فواتير الشركة (غير المشتريات).
--   ٣) مندوب `suppliers = false`: فواتير الشراء لسه مش ظاهرة له.

DROP POLICY IF EXISTS "company invoices select" ON public.invoices;
CREATE POLICY "company invoices select" ON public.invoices FOR SELECT TO authenticated
  USING (
    company_id = public.my_company_id()
    AND (
      CASE
        WHEN invoice_type IN ('purchase', 'purchase_return') THEN public.can('suppliers')
        ELSE public.is_company_admin(company_id)
             OR created_by = auth.uid()
             OR public.can('other_reps_invoices')
      END
    )
  );
