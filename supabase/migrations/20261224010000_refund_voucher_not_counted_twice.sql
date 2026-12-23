-- **سند الصرف اللي بيتكتب مع المرتجع الكاش ما يتحسبش على الرصيد** (٢٤ ديسمبر ٢٠٢٦، ٣٣٣).
--
-- الحالة اللي مينا قاسها: فاتورة ٣٠ مدفوعة ٣٠، مرتجع ١٥ رجّع الكاش ١٥. الصح إن بيننا وبينه **صفر**:
-- رجّع بضاعة بـ١٥ وخد ١٥ كاش.
--
-- اللي بيحصل: `party_balances_full` بتحسب سطر المرتجع `-(total − refund_cash)` = −١٥ + ١٥ = ٠،
-- وفوقه سند الصرف اللي `save_invoice_once` بيكتبه (مبلغ سالب، اتجاه `out` بعد
-- `20261222090000_refund_cash_direction.sql`) و`payments.balance_effect` بتاعه = −١٥. فالكاش بيتحسب
-- مرتين والناتج −١٥ «علينا» بدل صفر.
--
-- الإصلاح هنا **تعريف دالة بس**: السندات اللي ملاحظتها «إرجاع كاش مرتجع …» بتتشال من مجموع
-- السندات، لأن سطر المرتجع نفسه شايل الكاش. مفيش `update` ولا `delete` ولا صف بيتغيّر.
--
-- القاعدة اللي مينا حسمها (٢٤ ديسمبر ٢٠٢٦):
--   • مرتجع بكاش        → الرصيد ينقص بقيمة المرتجع، ومفيش رصيد دائن. (٣٠/٣٠ + مرتجع ١٥ كاش = ٠)
--   • مرتجع على الحساب  → الرصيد ينقص، ولو نزل تحت الصفر يبقى رصيد دائن للعميل.
--                        (٣٠/٣٠ + مرتجع ١٥ على الحساب = ١٥ علينا)
--
-- خطوات التحقق (تُنفّذ يدويًا بعد التطبيق، وبتسجّل الأرقام قبل وبعد):
--   -- قبل:
--   select party_type, party_id, balance from public.party_balances_full()
--    order by balance desc limit 3;
--   -- التطبيق، وبعدها نفس الاستعلام، والمقارنة عميل/قبل/بعد/الفرق.
--
-- ROLLBACK: أعِد تعريف الدالتين من `20261220140000_party_balances_refund_cash.sql`.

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
      -- **سند المرتجع الكاش**: الكاش محسوب جوّه سطر المرتجع، فالسند ما يتحسبش تاني (٢٤ ديسمبر ٢٠٢٦).
      AND NOT (coalesce(p.amount, 0) < 0 AND coalesce(p.notes, '') LIKE 'إرجاع كاش مرتجع%')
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
    select case when i.invoice_type in ('credit_sale', 'cash_sale', 'sale_return') then 'customer' else 'supplier' end as ptype,
           i.party_id as pid,
           case
             when i.invoice_type in ('credit_sale', 'cash_sale') then i.total - i.paid_amount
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
      -- نفس القاعدة: سند المرتجع الكاش ما يتحسبش مرتين (٢٤ ديسمبر ٢٠٢٦).
      and not (coalesce(p.amount, 0) < 0 and coalesce(p.notes, '') like 'إرجاع كاش مرتجع%')
  ),
  sums as (
    select d.ptype, d.pid, sum(d.delta) as amount
    from deltas d
    group by 1, 2
  ),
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
