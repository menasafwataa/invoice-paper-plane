-- 20261219490000_party_balances_permission_on_server.sql
--
-- **P0 صلاحيات: «أرصدة العملاء» مقفولة في الشاشة ومفتوحة في الدالة** (١٩ ديسمبر ٢٠٢٦).
--
-- `can('party_balances')` بتتحقق في التطبيق بس (والكارت بيتخفي)، و`party_balances` و
-- `party_balances_full` `SECURITY DEFINER` — يعني RLS مش بتشتغل عليهم، والفلتر لازم يكون جوه
-- الدالة. قبل الميجريشن ده: مندوب الصلاحية مقفولة عليه نادى `party_balances_full()` ورجّعله
-- الرصيد كامل. **إخفاء الكارت مش حماية.**
--
-- الإصلاح: شرط على CTE الشركة نفسها — `WHERE public.can('party_balances')`. لو الصلاحية مقفولة
-- الـCTE بترجّع صفر صفوف، وكل الـjoins عليه بترجّع **صفر صفوف** — مش أصفار مالية (صف بصفر معناها
-- رصيد حقيقي صفر، وده كلام تاني خالص). المالك `can()` عنده `true` دايماً.
--
-- ROLLBACK (بالترتيب العكسي: 500000 ثم ده):
--   أعِد تعريف `party_balances` و`party_balances_full` من `20261210040000_voucher_balances.sql`
--   كما هما (من غير شرط الـCTE).
--
-- خطوات تحقق (على PG):
--   ١) مندوب `party_balances = false`: `select count(*) from party_balances_full();` → ٠.
--   ٢) نفس المندوب: `select count(*) from party_balances();` → ٠.
--   ٣) مالك: نفس النداءين → نفس الأعداد اللي قبل الميجريشن بالحرف.

CREATE OR REPLACE FUNCTION public.party_balances()
 RETURNS TABLE(party_type text, party_id uuid, balance numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH cid AS (SELECT public.my_company_id() AS id WHERE public.can('party_balances')),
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

CREATE OR REPLACE FUNCTION public.party_balances_full()
 RETURNS TABLE(party_type text, party_id uuid, balance numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with co as (select public.my_company_id() as id where public.can('party_balances')),
  deltas as (
    -- مرتجع البيع بيخص العميل، مش المورد. الدالة القديمة كانت بتحطه على المورد.
    select case when i.invoice_type in ('credit_sale', 'cash_sale', 'sale_return') then 'customer' else 'supplier' end as ptype,
           i.party_id as pid,
           case
             when i.invoice_type in ('credit_sale', 'cash_sale') then i.total - i.paid_amount
             when i.invoice_type = 'sale_return' then -i.total
             when i.invoice_type = 'purchase' then i.total - i.paid_amount
             when i.invoice_type = 'purchase_return' then -i.total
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
