-- المبيعات في home_summary بقت صافي بعد المرتجعات، زي الشاشة بالحرف.
--
-- السبب: التطبيق بقى يحسب بيع اليوم/الشهر من مستندات الجهاز صافي (قرار مينا ١٣ ديسمبر)، لكن أي
-- نسخة قديمة على موبايل مستخدم لسه بتقرا الرقمين من الدالة دي، وكانت هتشوف الإجمالي — رقمين مختلفين
-- لنفس اليوم على جهازين. الدالة معاد تعريفها هنا كاملة من آخر تعريف في الريبو (20261210040000).
-- التغيير في الاستعلامين بس: sale_return داخل الحساب بإشارة سالبة.
--
-- ملاحظة: لو التعريف اللي على القاعدة أحدث من الريبو، لازم يتاخد من pg_get_functiondef قبل التنفيذ.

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
  -- المبيعات صافي بعد المرتجعات (قرار مينا ١٣ ديسمبر): مرتجع البيع بيخصم من نفس اليوم.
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
        AND i.invoice_type IN ('credit_sale', 'cash_sale', 'sale_return')
      UNION ALL
      SELECT p.party_id, p.balance_effect
      FROM public.payments p
      WHERE p.company_id = cid AND p.party_type = 'customer'
      UNION ALL
      SELECT c.id, coalesce(c.opening_balance, 0)
      FROM public.customers c
      WHERE c.company_id = cid
    ) d
    GROUP BY d.pid
  ) x;
  -- المستحق للموردين، نفس الطريقة.
  SELECT coalesce(sum(public.balance_after_vouchers(x.bal)), 0) INTO v_payable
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
        AND i.invoice_type IN ('purchase', 'purchase_return')
      UNION ALL
      SELECT p.party_id, p.balance_effect
      FROM public.payments p
      WHERE p.company_id = cid AND p.party_type = 'supplier'
      UNION ALL
      SELECT s.id, coalesce(s.opening_balance, 0)
      FROM public.suppliers s
      WHERE s.company_id = cid
    ) d
    GROUP BY d.pid
  ) x;
  RETURN json_build_object(
    'today_sales', round(v_today, 2),
    'month_sales', round(v_month, 2),
    'receivable', round(v_receivable, 2),
    'payable', round(v_payable, 2)
  );
END;
$function$;
revoke execute on function public.home_summary() from public, anon;
grant execute on function public.home_summary() to authenticated;
