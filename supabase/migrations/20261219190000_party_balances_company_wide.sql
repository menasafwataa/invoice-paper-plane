-- D1 (ملف المراجعة المتواصلة): رصيد العميل عند المندوب كان **نص الرصيد**.
--
-- `party_balances` كانت SECURITY INVOKER (الافتراضي)، فالـRLS بتاعة `invoices`/`payments` بتخلي
-- المندوب يقرا مستنداته هو بس — والرقم بيطلع صح بالنسبة لمستنداته، بس الشاشة بتعرضه كأنه رصيد
-- الطرف الكامل. عميل عليه ١٠٠٠ من مندوب أ و٢٠٠٠ من مندوب ب: المالك ٣٠٠٠ والمندوب ١٠٠٠.
--
-- **قرار مينا: الرصيد رصيد الشركة لكل الأعضاء.** الدالة بقت SECURITY DEFINER **محصورة بالشركة**
-- (كل فرع بيقرا بـ`company_id = my_company_id()`، زي `party_aging`). اللي بيتفتح هو **الرصيد** بس:
-- قايمة العملاء والموردين **أصلًا** مفتوحة لكل الشركة (`company customers select` بشرط الشركة)،
-- فالتغيير ده ما بيفتحش قايمة ولا اسم جديد — بيصحّح رقم.
--
-- مفيش رقم بيتغيّر للمالك/المدير: هو بيقرا مستندات الشركة كلها أصلًا.
CREATE OR REPLACE FUNCTION public.party_balances()
 RETURNS TABLE(party_type text, party_id uuid, balance numeric)
 LANGUAGE sql
 SECURITY DEFINER
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH cid AS (SELECT public.my_company_id() AS id),
  deltas AS (
    -- **مرتجع البيع على العميل مش على المورد**: كان بيقع في فرع ELSE فبيطلع صف مورد وهمي بنفس
    -- رقم العميل والقايمة تقول ١,٥٠٠ والكشف ١,٤٥٠ (١٨ ديسمبر ٢٠٢٦). `party_balances_full` كان صح.
    SELECT CASE WHEN i.invoice_type IN ('credit_sale', 'cash_sale', 'sale_return') THEN 'customer' ELSE 'supplier' END AS ptype,
           i.party_id AS pid,
           CASE
             WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN i.total - i.paid_amount
             WHEN i.invoice_type = 'sale_return' THEN -i.total
             WHEN i.invoice_type = 'purchase' THEN i.total - i.paid_amount
             WHEN i.invoice_type = 'purchase_return' THEN -i.total
             ELSE 0
           END AS delta
    FROM public.invoices i, cid
    WHERE i.company_id = cid.id
      AND i.party_id IS NOT NULL
      AND i.invoice_type IN ('credit_sale', 'cash_sale', 'sale_return', 'purchase', 'purchase_return')
    UNION ALL
    -- The voucher's signed effect: negative in the party's normal direction, positive in the opposite
    -- one. Step 1 keeps this equal to the old `- amount` for every payment that already existed.
    SELECT p.party_type, p.party_id, p.balance_effect
    FROM public.payments p, cid
    WHERE p.company_id = cid.id AND p.party_id IS NOT NULL
  )
  SELECT d.ptype, d.pid, round(public.balance_after_vouchers(sum(d.delta)), 2)
  FROM deltas d
  GROUP BY d.ptype, d.pid;
$function$;

-- حارس: الدالة تفضل DEFINER ومحصورة بالشركة، وما ترجعش INVOKER في ميجريشن جاي.
DO $$
DECLARE v_sec boolean; v_src text;
BEGIN
  SELECT p.prosecdef, p.prosrc INTO v_sec, v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'party_balances' AND p.pronargs = 0;
  IF v_sec IS NULL THEN RAISE EXCEPTION 'party_balances مش موجودة'; END IF;
  IF NOT v_sec THEN RAISE EXCEPTION 'party_balances رجعت SECURITY INVOKER — رصيد المندوب هيرجع نص الرصيد'; END IF;
  IF v_src NOT ILIKE '%my_company_id()%' THEN RAISE EXCEPTION 'party_balances مش محصورة بالشركة'; END IF;
END $$;
