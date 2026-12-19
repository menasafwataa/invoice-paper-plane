-- 20261219520000_fill_missing_line_costs_own_company_only.sql
--
-- **`fill_missing_line_costs` ما تشتغلش على شركة غير شركة اللي بينادي** (١٩ ديسمبر ٢٠٢٦).
--
-- النسخة الحالية بتاخد `cid := coalesce(p_company, my_company_id())`، يعني أي مستخدم يقدر يبعت
-- `p_company` بشركة تانية والدالة تشتغل على سطورها. الدالة `SECURITY INVOKER` والـRLS بيحمي
-- جزئيًا، بس الاعتماد على RLS في دالة **بتكتب في `invoice_items`** (تكلفة، وربح كل سطر بيتحسب منها)
-- مش ضمانة: أي سياسة تتوسّع بعدين بتفتح الباب، والنداء بصلاحية أعلى بيلفّ حولها.
--
-- القاعدة هنا: **الشركة من الجلسة دايماً**. `p_company` بتتقبل للتوافق بس:
--   • جلسة موجودة و`p_company` شركة تانية ⇒ `raise exception` (مش تجاهل صامت — النداء الغلط لازم يبان).
--   • جلسة موجودة و`p_company` = شركتها ⇒ نفس الشركة، مفيش تغيير.
--   • مفيش جلسة (service_role / صيانة) ⇒ `p_company` هي النطاق الوحيد المسموح.
--   • مفيش جلسة ومفيش `p_company` ⇒ كل الشركات زي الأول (مسار الصيانة).
--
-- الجسم نفسه (حساب التكلفة) **ما اتغيّرش حرف**: نفس `last_cost` ونفس التحديثين، عشان الأرقام
-- اللي بتطلع ما تتغيّرش.
--
-- خطوات تحقق:
--   1) مستخدم شركة A بينادي بـ`p_company = B` ⇒ خطأ، وما اتغيّرش أي صف.
--   2) نفس المستخدم بينادي من غير وسائط ⇒ بيشتغل على شركته بس.
--   3) service_role بينادي بـ`p_company = B` ⇒ بيشتغل على B.
--
-- ROLLBACK: أعِد تعريف الدالة من `20261219150000_duplicate_calc_fixes.sql` كما هي.

CREATE OR REPLACE FUNCTION public.fill_missing_line_costs(p_company uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  cid uuid := public.my_company_id();
  every_company boolean := false;
  n integer := 0;
  m integer := 0;
BEGIN
  -- الشركة من الجلسة. `p_company` بتوسّع النطاق في مسار الصيانة بس، وممنوعة على أي شركة تانية.
  IF p_company IS NOT NULL THEN
    IF cid IS NULL THEN
      cid := p_company;
    ELSIF p_company <> cid THEN
      RAISE EXCEPTION 'fill_missing_line_costs: p_company مش شركة الحساب الحالي'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF cid IS NULL THEN
    IF auth.uid() IS NULL THEN every_company := true; ELSE RETURN 0; END IF;
  END IF;

  -- **تكلفة وحدة أساس، مش تكلفة وحدة السطر.** (الجسم زي ما هو من 20261219150000.)
  WITH last_cost AS (
    SELECT DISTINCT ON (pi.company_id, pc.product_id)
           pi.company_id, pc.product_id,
           coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) / greatest(coalesce(pc.unit_factor, 1), 1) AS cost
    FROM public.invoice_items pc
    JOIN public.invoices pi ON pi.id = pc.invoice_id
    WHERE pi.invoice_type = 'purchase'
      AND pc.product_id IS NOT NULL
      AND coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
      AND (every_company OR pi.company_id = cid)
    ORDER BY pi.company_id, pc.product_id, pi.created_at DESC, pc.id DESC
  )
  UPDATE public.invoice_items ii
  SET unit_cost = round(lc.cost * greatest(coalesce(ii.unit_factor, 1), 1), 4)
  FROM public.invoices si, last_cost lc
  WHERE si.id = ii.invoice_id
    AND si.invoice_type IN ('cash_sale', 'credit_sale')
    AND coalesce(ii.unit_cost, 0) = 0
    AND ii.product_id = lc.product_id
    AND si.company_id IS NOT DISTINCT FROM lc.company_id;
  GET DIAGNOSTICS n = ROW_COUNT;

  UPDATE public.invoice_items ii
  SET unit_cost = round(p.cost_price * greatest(coalesce(ii.unit_factor, 1), 1), 4)
  FROM public.invoices si, public.products p
  WHERE si.id = ii.invoice_id
    AND si.invoice_type IN ('cash_sale', 'credit_sale')
    AND coalesce(ii.unit_cost, 0) = 0
    AND ii.product_id = p.id
    AND coalesce(p.cost_price, 0) > 0
    AND (every_company OR si.company_id = cid);
  GET DIAGNOSTICS m = ROW_COUNT;

  RETURN n + m;
END;
$function$;
