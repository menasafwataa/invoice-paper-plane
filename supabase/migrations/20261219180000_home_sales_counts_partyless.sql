-- عيب ٧ في ملف الحساب المكرر: «مبيعات اليوم» رقمين.
--
-- `home_summary` كانت بتستبعد الفواتير اللي ملهاش طرف، و`salesOnDay` في `accounting.ts` بتعدّها.
-- فاتورة كاش ٥٠٠ بلا طرف: 1192.90 على الرئيسية و1692.90 في التقارير. القاعدة بقت واحدة — تعدّهم.
-- الدالة معاد تعريفها بنفس جسم آخر نسخة (`20261219160000`) مع تقريب الرصيد، والمتغيّر شيل سطرين.

-- عيب ٩ في ملف الحساب المكرر: نفس رصيد الطرف بيطلع أربع أرقام.
--
-- `party_balances_full` و`customer_credit_status` بيقرّبوا لقرشين، و`home_summary` و`partyBalance`
-- على الشاشة لأ. افتتاحي ٠٫٠٠٥ + فاتورة ١٠٠٠ = 1000.01 / 1000.00 / 1000.005. القاعدة: التقريب في
-- **آخر خطوة في كل مسار** — بعد الجمع، مش على كل صف. الدالة هنا معاد تعريفها بنفس جسم آخر نسخة،
-- والتقريب مضاف على المخرجات الأربعة بس.
CREATE OR REPLACE FUNCTION public.home_summary()
 RETURNS json
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  tz text := public.company_tz();
  v_today numeric := 0;
  v_month numeric := 0;
  v_receivable numeric := 0;
  v_payable numeric := 0;
BEGIN
  IF uid IS NULL OR cid IS NULL THEN
    RETURN json_build_object('today_sales', 0, 'month_sales', 0, 'receivable', 0, 'payable', 0);
  END IF;
  -- **فاتورة بلا طرف مبيعات.** `home_summary` كانت بتستبعدها و`salesOnDay` على الشاشة بتعدّها،
  -- ففاتورة كاش ٥٠٠ بلا طرف تطلع 1192.90 في مكان و1692.90 في مكان (١٨ ديسمبر ٢٠٢٦). القاعدة
  -- بقت واحدة: اللي اتكتب النهاردة هو بيعة النهاردة، طرف ولا بلا طرف. الاستبعاد باقي في أرصدة
  -- الأطراف بس — رصيد طرف بلا طرف مش موجود.
  SELECT coalesce(sum(CASE WHEN i.invoice_type = 'sale_return' THEN -i.total ELSE i.total END), 0) INTO v_today
  FROM public.invoices i
  WHERE i.company_id = cid AND i.invoice_type IN ('cash_sale', 'credit_sale', 'sale_return')
    AND (i.created_at AT TIME ZONE tz) >= date_trunc('day', now() AT TIME ZONE tz);
  SELECT coalesce(sum(CASE WHEN i.invoice_type = 'sale_return' THEN -i.total ELSE i.total END), 0) INTO v_month
  FROM public.invoices i
  WHERE i.company_id = cid AND i.invoice_type IN ('cash_sale', 'credit_sale', 'sale_return')
    AND (i.created_at AT TIME ZONE tz) >= date_trunc('month', now() AT TIME ZONE tz);
  -- المستحق على العملاء، طرف طرف: فاتورة + سند بالاتجاه اللي بيتحرك بيه + رصيد افتتاحي.
  SELECT coalesce(sum(public.balance_after_vouchers(x.bal)), 0) INTO v_receivable
  FROM (
    SELECT d.pid, sum(d.delta) AS bal
    FROM (
      SELECT i.party_id AS pid,
             CASE
               WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN i.total - i.paid_amount
               WHEN i.invoice_type = 'sale_return' THEN -i.total
               ELSE 0
             END AS delta
      FROM public.invoices i
      WHERE i.company_id = cid
        AND i.party_id IS NOT NULL
        AND i.invoice_type IN ('credit_sale', 'cash_sale', 'sale_return')
      UNION ALL
      SELECT p.party_id AS pid,
             CASE WHEN p.direction = 'in' THEN -p.amount ELSE p.amount END AS delta
      FROM public.payments p
      WHERE p.company_id = cid AND p.party_id IS NOT NULL AND p.party_type = 'customer'
      UNION ALL
      SELECT c.id AS pid, coalesce(c.opening_balance, 0) AS delta
      FROM public.customers c
      WHERE c.company_id = cid
    ) d
    WHERE d.pid IS NOT NULL
    GROUP BY d.pid
  ) x;

  -- المستحق للموردين، بنفس القاعدة وبنفس الإشارة: الرصيد الموجب هو اللي علينا.
  SELECT coalesce(sum(x.bal), 0) INTO v_payable
  FROM (
    SELECT d.pid, sum(d.delta) AS bal
    FROM (
      SELECT i.party_id AS pid,
             CASE
               WHEN i.invoice_type = 'purchase' THEN i.total - i.paid_amount
               WHEN i.invoice_type = 'purchase_return' THEN -i.total
               ELSE 0
             END AS delta
      FROM public.invoices i
      WHERE i.company_id = cid
        AND i.party_id IS NOT NULL
        AND i.invoice_type IN ('purchase', 'purchase_return')
      UNION ALL
      SELECT p.party_id AS pid,
             CASE WHEN p.direction = 'out' THEN -p.amount ELSE p.amount END AS delta
      FROM public.payments p
      WHERE p.company_id = cid AND p.party_id IS NOT NULL AND p.party_type = 'supplier'
      UNION ALL
      SELECT s.id AS pid, coalesce(s.opening_balance, 0) AS delta
      FROM public.suppliers s
      WHERE s.company_id = cid
    ) d
    WHERE d.pid IS NOT NULL
    GROUP BY d.pid
  ) x;

  -- **تقريب واحد في الآخر**: نفس الرصيد كان بيطلع ١٠٠٠٫٠١ من `party_balances_full` (اللي بتقرّب)
  -- و١٠٠٠٫٠٠٥ من هنا (اللي ما بتقرّبش)، فالشاشة والكشف والفاتورة بيقولوا أرقام مختلفة لنفس الحساب.
  -- التقريب في آخر خطوة، بعد الجمع — مش على كل صف.
  RETURN json_build_object(
    'today_sales', round(v_today, 2),
    'month_sales', round(v_month, 2),
    'receivable', round(v_receivable, 2),
    'payable', round(v_payable, 2)
  );
END;
$function$;

-- حارس: التقريب ما يتشالش في ميجريشن جاي.
DO $$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'home_summary';
  IF v_src IS NULL THEN RAISE EXCEPTION 'home_summary مش موجودة'; END IF;
  IF v_src NOT ILIKE '%round(v_payable, 2)%' OR v_src NOT ILIKE '%round(v_receivable, 2)%' THEN
    RAISE EXCEPTION 'home_summary بترجع أرصدة من غير تقريب';
  END IF;
END $$;
