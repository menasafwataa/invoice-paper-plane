-- 20261219380000_fill_missing_line_costs_definer.sql
--
-- الخطوة (ب/٣) من إغلاق ثغرة التكلفة (١٩ ديسمبر ٢٠٢٦) — القرار (٢).
--
-- `fill_missing_line_costs(p_company)` كانت `security invoker`، والـRLS هي اللي بتحميها. بعد ما
-- نعمل `REVOKE` على `products.cost_price` (الخطوة ج) لازم تفضل شغالة، فنحوّلها `security definer`.
--
-- **تغيير السلوك المقصود:** الشركة بقت من **المستدعي** (`my_company_id()`) مش من الباراميتر.
--   • مستخدم عادي بيبعت `p_company` لشركة تانية → `RAISE EXCEPTION` واضح، مش تجاهل صامت.
--   • مستخدم عادي من غير باراميتر → شركته بس.
--   • service role (auth.uid() فاضي) → الباراميتر زي الأول، أو null = كل الشركات (نفس السلوك القديم
--     لسكربتات التشغيل).
--
-- ROLLBACK: أعِد تعريفها من `20261219150000_duplicate_calc_fixes.sql` كما هو (invoker،
-- `coalesce(p_company, my_company_id())`).

CREATE OR REPLACE FUNCTION public.fill_missing_line_costs(p_company uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  cid uuid := public.my_company_id();
  every_company boolean := false;
  n integer := 0;
  m integer := 0;
BEGIN
  -- **الشركة من المستدعي، مش من الباراميتر** (١٩ ديسمبر ٢٠٢٦): الدالة بقت `security definer` عشان
  -- تقرا `products.cost_price` بعد ما العمود يتقفل على المستخدمين. ولو الباراميتر بيقول شركة تانية
  -- بنرفض بصوت عالي — الصمت هنا معناه إن حد فاكر إنه بيشتغل على شركة وهو بيشتغل على غيرها.
  -- (auth.uid() فاضي = service role: الباراميتر بيشتغل زي الأول، أو null = كل الشركات.)
  IF auth.uid() IS NOT NULL THEN
    IF p_company IS NOT NULL AND p_company IS DISTINCT FROM cid THEN
      RAISE EXCEPTION 'company mismatch: you can only fill costs for your own company';
    END IF;
  ELSE
    cid := p_company;
  END IF;
  IF cid IS NULL THEN
    IF auth.uid() IS NULL THEN every_company := true; ELSE RETURN 0; END IF;
  END IF;

  -- **تكلفة وحدة أساس، مش تكلفة وحدة السطر.** تكلفة سطر الشراء للكرتونة (١٢٠٠ × ١٢ = ١٠٨٠ للسطر)،
  -- وضربها في معامل سطر البيع كان بيدي ١٠٨٠ × ١٢ = ١٢٩٦٠ بدل ١٠٨٠ — ربح كل سطر قديم أو مستورد
  -- بيطلع غلط بمعامل الوحدة (١٨ ديسمبر ٢٠٢٦). القسمة على معامل سطر الشراء الأول، وبعدها الضرب في
  -- معامل سطر البيع، هو نفس اللي بيعمله `_write_invoice_items`.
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

revoke all on function public.fill_missing_line_costs(uuid) from public, anon;
grant execute on function public.fill_missing_line_costs(uuid) to authenticated;
