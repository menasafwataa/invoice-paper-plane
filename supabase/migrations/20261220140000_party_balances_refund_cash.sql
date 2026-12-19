-- 20261220140000_party_balances_refund_cash.sql
--
-- **P0 أرقام: رصيد كل طرف عنده مرتجع كاش غلط على السيرفر** (٢٠ ديسمبر ٢٠٢٦).
--
-- `party_balances_full()` و`party_balances()` بيحسبوا المرتجع `-i.total` — من غير ما يبصّوا على
-- `refund_cash`. المرتجع اللي رجّع فلوسه كاش أثره الصافي على الرصيد **صفر**: البضاعة رجعت (−) والكاش
-- خرج (+). فالسيرفر كان بيقول إن العميل لسه مدين بقيمة المرتجع كله، والشاشة (بعد `7d24fba`) بتقول
-- الصح — رقمين لنفس العميل، والرقم الغلط هو اللي بيغذّي قايمة العملاء.
--
-- الإصلاح: المرتجع = `-(total - coalesce(refund_cash, 0))`، للبيع والشراء. الفواتير العادية
-- والسندات ما اتغيّرتش. التوقيع زي ما هو بالحرف (نفس `RETURNS TABLE`) — تغييره بيرمي `42P13`.
--
-- خطوات تحقق (على PG، بعد التنفيذ):
--   ١) عميل عنده فاتورة آجل ١٠٠٠ مدفوع ٤٠٠ + مرتجع ٢٠٠ رجّع الكاش:
--      `select balance from party_balances_full() where party_id = '<id>';` → ٦٠٠ (كان ٤٠٠).
--   ٢) نفس العميل من غير كاش على المرتجع → ٤٠٠ (ما اتغيّرش).
--   ٣) مندوب `party_balances = false` → صفر صفوف (شرط الصلاحية لسه مكانه).
--   ٤) مقارنة `party_balances_full()` بناتج دالة الجهاز على نفس المستندات → صفر فرق.
--
-- ROLLBACK: أعِد تعريف الدالتين من `20261219490000_party_balances_permission_on_server.sql`.

CREATE OR REPLACE FUNCTION public.party_balances()
 RETURNS TABLE(party_type text, party_id uuid, balance numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH cid AS (SELECT public.my_company_id() AS id WHERE public.can('party_balances')),
  deltas AS (
    SELECT CASE WHEN i.invoice_type IN ('credit_sale', 'cash_sale', 'sale_return') THEN 'customer' ELSE 'supplier' END AS ptype,
           i.party_id AS pid,
           CASE
             WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN i.total - i.paid_amount
             -- المرتجع: قيمة المرتجع ناقص الكاش اللي رجع معاه (٢٠ ديسمبر ٢٠٢٦).
             WHEN i.invoice_type = 'sale_return' THEN -(i.total - coalesce(i.refund_cash, 0))
             WHEN i.invoice_type = 'purchase' THEN i.total - i.paid_amount
             WHEN i.invoice_type = 'purchase_return' THEN -(i.total - coalesce(i.refund_cash, 0))
             ELSE 0
           END AS delta
    FROM public.invoices i, cid
    WHERE i.company_id = cid.id
      AND i.party_id IS NOT NULL
      AND i.invoice_type IN ('credit_sale', 'cash_sale', 'sale_return', 'purchase', 'purchase_return')
    UNION ALL
    SELECT p.party_type, p.party_id, p.balance_effect
    FROM public.payments p, cid
    WHERE p.company_id = cid.id AND p.party_id IS NOT NULL
  )
  SELECT d.ptype, d.pid, round(public.balance_after_vouchers(sum(d.delta)), 2)
  FROM deltas d
  GROUP BY d.ptype, d.pid;
$function$;

CREATE OR REPLACE FUNCTION public.party_balances_full()
 RETURNS TABLE(party_type text, party_id uuid, balance numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with co as (select public.my_company_id() as id where public.can('party_balances')),
  deltas as (
    -- مرتجع البيع بيخص العميل، مش المورد.
    select case when i.invoice_type in ('credit_sale', 'cash_sale', 'sale_return') then 'customer' else 'supplier' end as ptype,
           i.party_id as pid,
           case
             when i.invoice_type in ('credit_sale', 'cash_sale') then i.total - i.paid_amount
             -- المرتجع: قيمة المرتجع ناقص الكاش اللي رجع معاه (٢٠ ديسمبر ٢٠٢٦).
             when i.invoice_type = 'sale_return' then -(i.total - coalesce(i.refund_cash, 0))
             when i.invoice_type = 'purchase' then i.total - i.paid_amount
             when i.invoice_type = 'purchase_return' then -(i.total - coalesce(i.refund_cash, 0))
             else 0
           end as delta
    from public.invoices i, co
    where i.company_id = co.id
      and i.party_id is not null
      and i.invoice_type in ('credit_sale', 'cash_sale', 'sale_return', 'purchase', 'purchase_return')
    union all
    select p.party_type, p.party_id, p.balance_effect
    from public.payments p, co
    where p.company_id = co.id and p.party_id is not null
  ),
  sums as (
    select d.ptype, d.pid, sum(d.delta) as amount
    from deltas d
    group by 1, 2
  ),
  -- كل طرف، حتى اللي ملوش أي حركة: صف بصفر أوضح من صف ناقص.
  opening as (
    select 'customer'::text as ptype, c.id as pid, coalesce(c.opening_balance, 0) as amount
    from public.customers c, co
    where c.company_id = co.id
    union all
    select 'supplier', s.id, coalesce(s.opening_balance, 0)
    from public.suppliers s, co
    where s.company_id = co.id
  ),
  parties as (
    select ptype, pid from opening
    union
    select ptype, pid from sums
  )
  select p.ptype,
         p.pid,
         round(public.balance_after_vouchers(coalesce(o.amount, 0) + coalesce(s.amount, 0)), 2)
  from parties p
  left join opening o on o.ptype = p.ptype and o.pid = p.pid
  left join sums s on s.ptype = p.ptype and s.pid = p.pid;
$function$;
