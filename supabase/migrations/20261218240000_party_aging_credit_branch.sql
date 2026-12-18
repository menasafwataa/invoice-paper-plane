-- `party_aging()` كانت بتحسب الديون بس (`total - paid > 0`) وماكانش عندها فرع للفاتورة المدفوعة
-- أكتر من إجماليها. على نفس ٥ المستندات: الرصيد الحقيقي **-٤٠٠ دائن**، والدالة كانت تقول **مديون
-- ٦٠٠**. الشاشات بتحسب على الجهاز دلوقتي فالعيب مش ظاهر، بس الدالة متخزّنة ومتحمّلة — أول ما حد
-- يستخدمها بيرجّع رقم تاني.
--
-- الإصلاح: فرع دائن للزيادة (نفس قاعدة `agingBuckets`)، مع باقي جسم الدالة زي ما هو.
--
-- آمنة تتشغّل أكتر من مرة.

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
    -- فاتورة اتدفع فيها **أكتر من إجماليها**: الزيادة دائن للطرف، مش دين. من غير الفرع ده كان
    -- الرصيد الحقيقي -٤٠٠ دائن والدالة تقول مديون ٦٠٠.
    union all
    select case when i.invoice_type in ('credit_sale', 'cash_sale') then 'customer' else 'supplier' end,
           i.party_id, round(coalesce(i.paid_amount, 0) - coalesce(i.total, 0), 2)
    from public.invoices i, co
    where i.company_id = co.id
      and i.party_id is not null
      and i.invoice_type in ('credit_sale', 'cash_sale', 'purchase')
      and coalesce(i.paid_amount, 0) - coalesce(i.total, 0) > 0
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
-- حارس: الفرع الدائن موجود في الجسم.
DO $$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'party_aging';
  IF v_src IS NULL THEN RAISE EXCEPTION 'party_aging مش موجودة'; END IF;
  IF v_src NOT ILIKE '%paid_amount, 0) - coalesce(i.total, 0)%' THEN
    RAISE EXCEPTION 'party_aging مالهاش فرع دائن — الفاتورة المدفوعة بزيادة هتتحسب دين';
  END IF;
END $$;
