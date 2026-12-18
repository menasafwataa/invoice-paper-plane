-- Voucher direction, step 2: the balances read the signed effect instead of assuming the sign.
--
-- Step 1 (20261210020000_payment_direction.sql) gave every payment a direction and a generated
-- balance_effect. This migration moves the readers over. Nothing else changes:
--   * every function below keeps its exact shape and returns the same columns;
--   * the only arithmetic that moves is the payments term: `- p.amount` becomes `+ p.balance_effect`,
--     which for every row that existed before step 1 is the same number (that is what the
--     before/after proof checks line by line);
--   * a voucher in the party's normal direction still subtracts, and a voucher in the opposite
--     direction (a refund) now adds instead of subtracting, which is the whole point.
--
-- Mena decided the credit question on 10 December 2026: an overpayment past zero stays as the
-- party's credit («ده يفضل لع 500 عندي»). public.balance_after_vouchers() below is where that rule
-- lives, and every balance in the app passes through it, so the rule can still change in one body.

-- 1. The policy, in one place.
create or replace function public.balance_after_vouchers(p_balance numeric)
returns numeric
language sql
immutable
as $$
  -- Decided by Mena on 10 December 2026: money paid past the debt stays on the account as the party's
  -- credit, so a balance may go below zero and is read as credit in the party's favour.
  --
  -- It stays one body on purpose. If he ever reverses the rule, this becomes
  --     select greatest(p_balance, 0);
  -- and every balance in the app follows, because every balance is built on this call.
  select p_balance;
$$;

comment on function public.balance_after_vouchers(numeric) is
  'The one place the credit rule lives: an overpayment past zero stays as the party credit (Mena, 10 Dec 2026). Change this body to greatest(p_balance, 0) to stop a balance at zero.';

-- 2. party_balances(): same shape, payments term reads the signed effect.
CREATE OR REPLACE FUNCTION public.party_balances()
 RETURNS TABLE(party_type text, party_id uuid, balance numeric)
 LANGUAGE sql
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

-- 3. party_balances_full(): same, opening balances included as before.
CREATE OR REPLACE FUNCTION public.party_balances_full()
 RETURNS TABLE(party_type text, party_id uuid, balance numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with co as (select public.my_company_id() as id),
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

-- 4. home_summary(): the two totals are sums of party balances, so they are built party by party
--    through the same policy call. With the policy as it stands today the totals are identical to the
--    old formula: numeric addition is exact, so grouping first does not move a piastre.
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
  SELECT coalesce(sum(i.total), 0) INTO v_today
  FROM public.invoices i
  WHERE i.company_id = cid AND i.invoice_type IN ('cash_sale', 'credit_sale')
    AND (i.created_at AT TIME ZONE tz) >= date_trunc('day', now() AT TIME ZONE tz);
  SELECT coalesce(sum(i.total), 0) INTO v_month
  FROM public.invoices i
  WHERE i.company_id = cid AND i.invoice_type IN ('cash_sale', 'credit_sale')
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

-- 5. customer_credit_status(): the customer's balance the credit limit is checked against.
CREATE OR REPLACE FUNCTION public.customer_credit_status(p_customer uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  cid uuid := public.my_company_id();
  v_limit numeric;
  v_open numeric;
  v_bal numeric;
BEGIN
  IF auth.uid() IS NULL OR cid IS NULL THEN RETURN NULL; END IF;
  SELECT c.credit_limit, c.opening_balance INTO v_limit, v_open
  FROM public.customers c WHERE c.id = p_customer AND c.company_id = cid;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT coalesce(sum(CASE
      WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN i.total - i.paid_amount
      WHEN i.invoice_type = 'sale_return' THEN -i.total
      ELSE 0 END), 0)
  INTO v_bal
  FROM public.invoices i WHERE i.company_id = cid AND i.party_id = p_customer;
  v_bal := v_bal + v_open + coalesce((SELECT sum(p.balance_effect) FROM public.payments p
    WHERE p.company_id = cid AND p.party_type = 'customer' AND p.party_id = p_customer), 0);
  RETURN json_build_object('credit_limit', v_limit, 'balance', round(public.balance_after_vouchers(v_bal), 2));
END;
$function$;

-- 6. party_aging(): the debts are settled oldest first out of the party's vouchers. A voucher in the
--    normal direction is credit that settles debt; a refund is a new debt dated the day it happened.
--    Splitting on the sign of balance_effect is exactly what the old code did with the sign of amount,
--    and for every payment that existed before step 1 the two agree.
CREATE OR REPLACE FUNCTION public.party_aging()
returns table (
  party_type text,
  party_id uuid,
  d0_30 numeric,
  d31_60 numeric,
  d61_90 numeric,
  over90 numeric,
  owed numeric,
  credit numeric,
  oldest_days integer
)
language sql
security invoker
stable
set search_path = public
as $$
  with co as (select public.my_company_id() as id),
  -- الديون: رصيد افتتاحي موجب، والباقي من كل فاتورة بيع/شراء، والسند العكسي (فلوس رجعت للطرف).
  raw_debts as (
    select 'customer'::text as ptype, c.id as pid, null::timestamptz as at,
           coalesce(c.opening_balance, 0)::numeric as amount
    from public.customers c, co
    where c.company_id = co.id and coalesce(c.opening_balance, 0) > 0
    union all
    select 'supplier', s.id, null, coalesce(s.opening_balance, 0)::numeric
    from public.suppliers s, co
    where s.company_id = co.id and coalesce(s.opening_balance, 0) > 0
    union all
    select case when i.invoice_type in ('credit_sale', 'cash_sale') then 'customer' else 'supplier' end,
           i.party_id, i.created_at,
           round(coalesce(i.total, 0) - coalesce(i.paid_amount, 0), 2)
    from public.invoices i, co
    where i.company_id = co.id
      and i.party_id is not null
      and i.invoice_type in ('credit_sale', 'cash_sale', 'purchase')
      and coalesce(i.total, 0) - coalesce(i.paid_amount, 0) > 0
    union all
    select p.party_type, p.party_id, p.created_at, p.balance_effect
    from public.payments p, co
    where p.company_id = co.id and p.party_id is not null and p.balance_effect > 0
  ),
  -- الدائن: رصيد افتتاحي سالب، والمرتجعات، والسند في الاتجاه الطبيعي.
  raw_credits as (
    select 'customer'::text as ptype, c.id as pid, -coalesce(c.opening_balance, 0)::numeric as amount
    from public.customers c, co
    where c.company_id = co.id and coalesce(c.opening_balance, 0) < 0
    union all
    select 'supplier', s.id, -coalesce(s.opening_balance, 0)::numeric
    from public.suppliers s, co
    where s.company_id = co.id and coalesce(s.opening_balance, 0) < 0
    union all
    select case when i.invoice_type = 'sale_return' then 'customer' else 'supplier' end,
           i.party_id, coalesce(i.total, 0)
    from public.invoices i, co
    where i.company_id = co.id and i.party_id is not null
      and i.invoice_type in ('sale_return', 'purchase_return')
    union all
    select p.party_type, p.party_id, -p.balance_effect
    from public.payments p, co
    where p.company_id = co.id and p.party_id is not null and p.balance_effect < 0
  ),
  credits as (
    select ptype, pid, sum(amount) as amount from raw_credits group by 1, 2
  ),
  -- كل دين ومعاه مجموع اللي قبله، عشان نعرف كل دين خد قد إيه من الدائن (الأقدم الأول).
  ordered as (
    select d.ptype, d.pid, d.at, d.amount,
           coalesce(sum(d.amount) over (
             partition by d.ptype, d.pid
             order by d.at nulls first, d.amount
             rows between unbounded preceding and 1 preceding
           ), 0) as before_sum
    from raw_debts d
  ),
  settled as (
    select o.ptype, o.pid, o.at,
           greatest(o.amount - greatest(coalesce(c.amount, 0) - o.before_sum, 0), 0) as left_amount
    from ordered o
    left join credits c on c.ptype = o.ptype and c.pid = o.pid
  ),
  debts_by_party as (
    select ptype, pid, sum(amount) as amount from raw_debts group by 1, 2
  ),
  -- الخانات: الرصيد الافتتاحي في أقدم خانة، والباقي بحسب عمر الدين.
  bucketed as (
    select s.ptype, s.pid, s.left_amount,
           case when s.at is null then 9999
                else greatest(floor(extract(epoch from (now() - s.at)) / 86400)::integer, 0)
           end as days
    from settled s
    where s.left_amount > 0
  ),
  parties as (
    select ptype, pid from debts_by_party
    union
    select ptype, pid from credits
  )
  select p.ptype,
         p.pid,
         round(coalesce(sum(b.left_amount) filter (where b.days <= 30), 0), 2),
         round(coalesce(sum(b.left_amount) filter (where b.days between 31 and 60), 0), 2),
         round(coalesce(sum(b.left_amount) filter (where b.days between 61 and 90), 0), 2),
         round(coalesce(sum(b.left_amount) filter (where b.days > 90), 0), 2),
         round(coalesce(sum(b.left_amount), 0), 2),
         round(greatest(coalesce(cr.amount, 0) - coalesce(db.amount, 0), 0), 2),
         coalesce(max(case when b.days = 9999 then 91 else b.days end), 0)
  from parties p
  left join bucketed b on b.ptype = p.ptype and b.pid = p.pid
  left join credits cr on cr.ptype = p.ptype and cr.pid = p.pid
  left join debts_by_party db on db.ptype = p.ptype and db.pid = p.pid
  group by p.ptype, p.pid, cr.amount, db.amount;
$$;

-- 7. member_cash(): the cash a member collected is the net of the vouchers he wrote for customers, so
--    a refund comes off it instead of adding to it.
CREATE OR REPLACE FUNCTION public.member_cash(p_day date default null)
returns table (
  member_id uuid,
  cash_sales numeric,
  collected numeric,
  spent numeric,
  handed numeric
)
language sql
security invoker
stable
set search_path = public
as $$
  with co as (select public.my_company_id() as id),
  -- كل أعضاء الشركة، حتى اللي ملهوش حركة: صف بصفر أوضح من صف ناقص.
  members as (
    select cm.user_id
    from public.company_members cm, co
    where cm.company_id = co.id
  ),
  inv as (
    select i.created_by as uid,
           sum(case
                 when i.invoice_type in ('cash_sale', 'credit_sale') then coalesce(i.paid_amount, 0)
                 when i.invoice_type = 'sale_return' then -coalesce(i.total, 0)
                 else 0
               end) as amount
    from public.invoices i, co
    where i.company_id = co.id
      and i.created_by is not null
      and (p_day is null or (i.created_at at time zone 'Africa/Cairo')::date = p_day)
    group by 1
  ),
  pay as (
    select p.created_by as uid, sum(-coalesce(p.balance_effect, 0)) as amount
    from public.payments p, co
    where p.company_id = co.id
      and p.party_type = 'customer'
      and p.created_by is not null
      and (p_day is null or (p.created_at at time zone 'Africa/Cairo')::date = p_day)
    group by 1
  ),
  exp as (
    select e.created_by as uid, sum(coalesce(e.amount, 0)) as amount
    from public.expenses e, co
    where e.company_id = co.id
      and e.created_by is not null
      and (p_day is null or (e.created_at at time zone 'Africa/Cairo')::date = p_day)
    group by 1
  ),
  adv as (
    select a.member_id as uid,
           sum(case when a.kind = 'give' then coalesce(a.amount, 0) else -coalesce(a.amount, 0) end) as amount
    from public.rep_advances a, co
    where a.company_id = co.id
      and (p_day is null or (a.created_at at time zone 'Africa/Cairo')::date = p_day)
    group by 1
  )
  select m.user_id,
         round(coalesce(inv.amount, 0), 2),
         round(coalesce(pay.amount, 0), 2),
         round(coalesce(exp.amount, 0), 2),
         round(coalesce(adv.amount, 0), 2)
  from members m
  left join inv on inv.uid = m.user_id
  left join pay on pay.uid = m.user_id
  left join exp on exp.uid = m.user_id
  left join adv on adv.uid = m.user_id;
$$;

-- The grants the live database has for these functions are unchanged by CREATE OR REPLACE, but a
-- fresh database needs them stated: the repo's usual rule is closed to the public, open to signed-in
-- users for the ones the app calls.
revoke execute on function public.party_aging() from public, anon;
grant execute on function public.party_aging() to authenticated;
revoke execute on function public.member_cash(date) from public, anon;
grant execute on function public.member_cash(date) to authenticated;
revoke execute on function public.party_balances() from public, anon;
grant execute on function public.party_balances() to authenticated;
revoke execute on function public.party_balances_full() from public, anon;
grant execute on function public.party_balances_full() to authenticated;
revoke execute on function public.home_summary() from public, anon;
grant execute on function public.home_summary() to authenticated;
revoke execute on function public.customer_credit_status(uuid) from public, anon;
grant execute on function public.customer_credit_status(uuid) to authenticated;
