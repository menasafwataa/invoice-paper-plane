-- **شاشة الصلاحيات: المالك بيحدد لكل دور إيه اللي يشوفه** (قرار مينا، ١٩ ديسمبر ٢٠٢٦).
--
-- القفل في القاعدة مش في الشاشة: نفس الدالة `can()` بتحكم القراءة (RLS) وبتقول للبرنامج إيه اللي
-- ينزل أوفلاين على جهاز كل دور — فالبيانات المقفولة ما تنزلش أصلًا، ومهما حد عدّل في الشاشة أو في
-- الجهاز، السيرفر بيفضل هو الحكم.
--
-- **مفيش صف = الافتراضي**، والافتراضيات = السلوك اللي البرنامج شغال بيه دلوقتي بالحرف: الموردين
-- وتكلفة الشراء مقفولين على المندوب، والباقي مفتوح. يعني `b576c1d` بقى قيمة افتراضية في الجدول،
-- مش سياسة ثابتة في الكود.
--
-- **المالك دايماً `true` لكل حاجة** وما ينفعش يتقفل — عشان ما يقفلش نفسه برّه.

CREATE TABLE IF NOT EXISTS public.role_permissions (
  company_id uuid NOT NULL DEFAULT public.my_company_id(),
  role text NOT NULL CHECK (role IN ('manager', 'rep')),
  permission_key text NOT NULL,
  allowed boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  PRIMARY KEY (company_id, role, permission_key)
);

ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;

-- المالك بيقرا ويكتب صلاحيات شركته. غيره ما بيشوفش الجدول خالص.
DROP POLICY IF EXISTS "role_permissions select" ON public.role_permissions;
CREATE POLICY "role_permissions select" ON public.role_permissions FOR SELECT TO authenticated
  USING (company_id = public.my_company_id() AND public.my_role() = 'owner');
DROP POLICY IF EXISTS "role_permissions write" ON public.role_permissions;
CREATE POLICY "role_permissions write" ON public.role_permissions FOR ALL TO authenticated
  USING (company_id = public.my_company_id() AND public.my_role() = 'owner')
  WITH CHECK (company_id = public.my_company_id() AND public.my_role() = 'owner');

/**
 * الافتراضي لكل مفتاح لكل دور. `false` = مقفول من غير صف.
 *
 * المفاتيح اللي مقفولة على المندوب افتراضيًا: الموردين، وتكلفة/سعر الشراء. الباقي مفتوح.
 */
CREATE OR REPLACE FUNCTION public.permission_default(p_role text, p_key text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE
    WHEN p_role = 'owner' THEN true
    WHEN p_key IN ('suppliers', 'purchase_cost') AND p_role = 'rep' THEN false
    ELSE true
  END
$$;

/**
 * هل دور المستخدم الحالي مسموح له بالمفتاح ده؟ المالك دايماً `true`.
 *
 * بتتقري من `role_permissions`، ولو مفيش صف بترجّع الافتراضي. `SECURITY DEFINER` عشان تشتغل جوه
 * سياسات RLS على جداول تانية من غير ما تحتاج صلاحية قراءة على جدول الصلاحيات.
 */
CREATE OR REPLACE FUNCTION public.can(p_key text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_role text;
  v_allowed boolean;
  v_company uuid;
BEGIN
  v_role := public.my_role();
  IF v_role IS NULL THEN RETURN false; END IF;
  IF v_role = 'owner' THEN RETURN true; END IF;
  v_company := public.my_company_id();
  IF v_company IS NULL THEN RETURN false; END IF;
  SELECT rp.allowed INTO v_allowed
  FROM public.role_permissions rp
  WHERE rp.company_id = v_company AND rp.role = v_role AND rp.permission_key = p_key;
  IF FOUND THEN RETURN v_allowed; END IF;
  RETURN public.permission_default(v_role, p_key);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.can(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.permission_default(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permission_default(text, text) TO authenticated;

-- ---- الموردين والمشتريات: بقوا صلاحية يتحكم فيها المالك ----
DROP POLICY IF EXISTS "company suppliers select" ON public.suppliers;
CREATE POLICY "company suppliers select" ON public.suppliers FOR SELECT TO authenticated
  USING (company_id = public.my_company_id() AND public.can('suppliers'));

DROP POLICY IF EXISTS "company invoices select" ON public.invoices;
CREATE POLICY "company invoices select" ON public.invoices FOR SELECT TO authenticated
  USING (
    company_id = public.my_company_id()
    AND (
      CASE
        WHEN invoice_type IN ('purchase', 'purchase_return') THEN public.can('suppliers')
        ELSE public.is_company_admin(company_id) OR created_by = auth.uid()
      END
    )
  );

-- أرصدة الموردين بتمشي مع نفس الصلاحية (الدالة DEFINER، فالفلتر جواها).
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
  WHERE d.ptype = 'customer' OR public.can('suppliers')
  GROUP BY d.ptype, d.pid;
$function$;
REVOKE EXECUTE ON FUNCTION public.party_balances() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.party_balances() TO authenticated;

-- حارس: المالك ما ينفعش يتقفل، والموردين ما يرجعوش يتقروا من غير `can`.
DO $$
DECLARE v_src text; v_qual text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'can' AND p.pronargs = 1;
  IF v_src IS NULL THEN RAISE EXCEPTION 'can() مش موجودة'; END IF;
  IF v_src NOT ILIKE '%owner%' THEN RAISE EXCEPTION 'can() مش بتحمي المالك'; END IF;
  SELECT pg_get_expr(p.polqual, p.polrelid) INTO v_qual
  FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
  WHERE c.relname = 'suppliers' AND p.polcmd = 'r';
  IF v_qual IS NULL OR v_qual NOT ILIKE '%can(%' THEN
    RAISE EXCEPTION 'الموردين مش مربوطين بصلاحية';
  END IF;
END $$;
