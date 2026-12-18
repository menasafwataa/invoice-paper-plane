-- `home_summary` كانت بتجمع فواتير من غير طرف، وكل الشاشات التانية بتستبعدها.
--
-- `party_balances_full` و`party_aging` وكل شاشات التحصيلات بتبني على `party_id`، وفاتورة بلا طرف
-- مالهاش حساب تتحسب عليه. `home_summary` كانت بتجمع `total` بتاعها في «مبيعات النهاردة/الشهر» —
-- عند مينا ٦ فواتير كده، فالرقم اللي كان بيطلع من الدالة كان أعلى من أي رقم على أي شاشة.
-- (الشاشة بترجع {} محليًا فالعيب مش ظاهر النهاردة، بس الدالة متخزّنة وبتتنادى من أي عميل.)
--
-- آمنة تتشغّل أكتر من مرة.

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
  -- **party_id is not null**: نفس شرط كل الشاشات. فاتورة بلا طرف مش مبيعات حساب.
  -- صافي المرتجعات (قرار مينا ١٣ ديسمبر) **و** استبعاد الفواتير بلا طرف — الشرطين مع بعض.
  SELECT coalesce(sum(CASE WHEN i.invoice_type = 'sale_return' THEN -i.total ELSE i.total END), 0) INTO v_today
  FROM public.invoices i
  WHERE i.company_id = cid AND i.invoice_type IN ('cash_sale', 'credit_sale', 'sale_return')
    AND i.party_id IS NOT NULL
    AND (i.created_at AT TIME ZONE tz) >= date_trunc('day', now() AT TIME ZONE tz);
  SELECT coalesce(sum(CASE WHEN i.invoice_type = 'sale_return' THEN -i.total ELSE i.total END), 0) INTO v_month
  FROM public.invoices i
  WHERE i.company_id = cid AND i.invoice_type IN ('cash_sale', 'credit_sale', 'sale_return')
    AND i.party_id IS NOT NULL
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

  -- المستحق للموردين، بنفس القاعدة.
  SELECT coalesce(sum(-x.bal), 0) INTO v_payable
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
  ) x
  WHERE x.bal < 0;

  RETURN json_build_object(
    'today_sales', v_today,
    'month_sales', v_month,
    'receivable', v_receivable,
    'payable', v_payable
  );
END;
$function$;

-- حارس: الشرط موجود في جسم الدالة، ولو ميجريشن جاي شاله الفحص ده بيمسكه.
DO $$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'home_summary';
  IF v_src IS NULL THEN RAISE EXCEPTION 'home_summary مش موجودة'; END IF;
  IF v_src NOT ILIKE '%party_id IS NOT NULL%' THEN
    RAISE EXCEPTION 'home_summary بترجع تجمع فواتير من غير طرف';
  END IF;
END $$;
