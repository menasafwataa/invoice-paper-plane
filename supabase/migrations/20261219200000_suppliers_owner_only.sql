-- **قرار مينا (١٨ ديسمبر ٢٠٢٦): «المندوب مادام تحت مدير يبقى محدش يشوف الموردين غير المالك».**
--
-- الموردين والمشتريات مش بيانات مندوب: اسم المورد وسعر الشراء وهامش الربح هي اللي بتخلّي الشغل
-- يتنقل. القرار ده بيتنفّذ في **القاعدة** مش في الشاشة، عشان يمسك على كل جهاز ومهما حد عدّل.
--
-- **المالك بس** (`role = 'owner'`) — مش `is_company_admin` (اللي بتعدّي المدير كمان). لو مينا وسّعها
-- للمدير بعدين، التغيير سطر واحد: `public.my_role() IN ('owner','manager')`.
--
-- **مفيش حذف لأي داتا موجودة**: السياسة بتمنع القراءة، مش بتمسح صفوف. أي مورد أو فاتورة شراء على
-- جهاز مندوب خلاص، بتفضل مكانها على السيرفر ومش بتتنزّل عليه تاني.

-- ١) الموردين: قراءة للمالك بس.
DROP POLICY IF EXISTS "company suppliers select" ON public.suppliers;
CREATE POLICY "company suppliers select" ON public.suppliers FOR SELECT TO authenticated
  USING (company_id = public.my_company_id() AND public.my_role() = 'owner');

-- ٢) فواتير الشراء ومرتجعاتها: المالك بس. باقي الفواتير زي ما هي (المدير كلها، والمندوب مستنداته).
DROP POLICY IF EXISTS "company invoices select" ON public.invoices;
CREATE POLICY "company invoices select" ON public.invoices FOR SELECT TO authenticated
  USING (
    company_id = public.my_company_id()
    AND (
      CASE
        WHEN invoice_type IN ('purchase', 'purchase_return') THEN public.my_role() = 'owner'
        ELSE public.is_company_admin(company_id) OR created_by = auth.uid()
      END
    )
  );

-- ٣) أرصدة الأطراف: صفوف الموردين للمالك بس. صفوف العملاء زي ما هي (قرار D1: رصيد الشركة كامل).
CREATE OR REPLACE FUNCTION public.party_balances()
RETURNS TABLE(party_type text, party_id uuid, balance numeric)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path TO 'public'
AS $function$
  WITH cid AS (SELECT public.my_company_id() AS id),
  deltas AS (
    SELECT CASE WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN 'customer' ELSE 'supplier' END AS ptype,
           i.party_id AS pid,
           CASE
             WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN coalesce(i.total, 0) - coalesce(i.paid_amount, 0)
             WHEN i.invoice_type = 'sale_return' THEN -coalesce(i.total, 0)
             WHEN i.invoice_type = 'purchase' THEN coalesce(i.total, 0) - coalesce(i.paid_amount, 0)
             WHEN i.invoice_type = 'purchase_return' THEN -coalesce(i.total, 0)
             ELSE 0
           END AS delta
    FROM public.invoices i, cid
    WHERE i.company_id = cid.id
      AND i.party_id IS NOT NULL
      AND i.invoice_type IN ('credit_sale', 'cash_sale', 'sale_return', 'purchase', 'purchase_return')
    UNION ALL
    SELECT p.party_type, p.party_id, -coalesce(p.amount, 0)
    FROM public.payments p, cid
    WHERE p.company_id = cid.id AND p.party_id IS NOT NULL
  )
  SELECT d.ptype, d.pid, round(sum(d.delta), 2)
  FROM deltas d
  -- **الدالة DEFINER** (D1: رصيد العميل رصيد الشركة لكل الأعضاء)، فالفلتر ده هو اللي بيمنع رصيد
  -- المورد من غير المالك — الـRLS مش شغالة جوه DEFINER.
  WHERE d.ptype = 'customer' OR public.my_role() = 'owner'
  GROUP BY d.ptype, d.pid;
$function$;
REVOKE EXECUTE ON FUNCTION public.party_balances() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.party_balances() TO authenticated;

-- حارس: الموردين ما يرجعوش يتقروا لغير المالك.
DO $$
DECLARE v_qual text;
BEGIN
  SELECT pg_get_expr(p.polqual, p.polrelid) INTO v_qual
  FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
  WHERE c.relname = 'suppliers' AND p.polcmd = 'r';
  IF v_qual IS NULL THEN RAISE EXCEPTION 'مفيش سياسة قراءة على الموردين'; END IF;
  IF v_qual NOT ILIKE '%owner%' THEN RAISE EXCEPTION 'الموردين مش محصورين في المالك'; END IF;
END $$;
