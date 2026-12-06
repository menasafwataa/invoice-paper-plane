-- أعمار الديون لكل طرف على السيرفر: الرقم اللي شاشة التحصيلات بتحسبه على الموبايل دلوقتي،
-- بس من غير ما تنزّل كل فواتير الشركة وسنداتها الأول.
-- نفس معادلة agingBuckets في src/lib/accounting.ts بالحرف: الأقدم الأول، والسندات والمرتجعات
-- بتتخصم من أقدم دين، والباقي بيتقسم على الأربع خانات.
-- شغّل الملف مرة واحدة في محرر SQL، وآمن لو اتشغّل تاني.

create or replace function public.party_aging()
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
  -- الديون: رصيد افتتاحي موجب، والباقي من كل فاتورة بيع/شراء، والسند بالسالب (فلوس خرجت).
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
    select p.party_type, p.party_id, p.created_at, -coalesce(p.amount, 0)
    from public.payments p, co
    where p.company_id = co.id and p.party_id is not null and coalesce(p.amount, 0) < 0
  ),
  -- الدائن: رصيد افتتاحي سالب، والمرتجعات، والسند بالموجب.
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
    select p.party_type, p.party_id, coalesce(p.amount, 0)
    from public.payments p, co
    where p.company_id = co.id and p.party_id is not null and coalesce(p.amount, 0) >= 0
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

revoke execute on function public.party_aging() from public, anon;
grant execute on function public.party_aging() to authenticated;
