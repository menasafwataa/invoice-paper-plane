-- رصيد كل طرف كامل من السيرفر: الرصيد الافتتاحي + حركة الفواتير والسندات، في رقم واحد.
--
-- ليه: الرقم الافتتاحي كان لسه بيتقرأ من نسخة العملاء المحفوظة على الموبايل وبيتجمّع مع
-- رقم السيرفر. لو النسخة دي قديمة (قبل الاستيراد اللي صفّر الأرصدة الافتتاحية)، الشاشة
-- كانت بتطبع رصيد قديم على إنه رصيد حالي.
--
-- دالة جديدة باسم جديد، مش تعديل على party_balances: تطبيق قديم على موبايل حد لسه بيضيف
-- الافتتاحي بنفسه، فلو الدالة القديمة بقت بتحسبه كان هيبقى محسوب مرتين.
-- التطبيق الجديد بيجرّب الدالة دي الأول، ولو مش موجودة بيرجع للقديمة.
--
-- للمندوب: الرصيد الافتتاحي مش بتاعه (رقم واحد على صف العميل المشترك)، فبيرجع صفر — نفس
-- اللي التطبيق كان بيعمله في الكلاينت.
--
-- شغّل الملف مرة واحدة في محرر SQL، وآمن لو اتشغّل تاني.

create or replace function public.party_balances_full()
returns table (party_type text, party_id uuid, balance numeric)
language sql
security invoker
stable
set search_path = public
as $$
  with co as (select public.my_company_id() as id),
  -- المندوب مايشوفش الرصيد الافتتاحي للشركة.
  opening_on as (select coalesce(public.my_role(), 'rep') <> 'rep' as allowed),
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
    select p.party_type, p.party_id, -p.amount
    from public.payments p, co
    where p.company_id = co.id and p.party_id is not null
  ),
  sums as (
    select d.ptype, d.pid, round(sum(d.delta), 2) as amount
    from deltas d
    group by 1, 2
  ),
  -- كل طرف، حتى اللي ملوش أي حركة: صف بصفر أوضح من صف ناقص.
  opening as (
    select 'customer'::text as ptype, c.id as pid,
           case when o.allowed then coalesce(c.opening_balance, 0) else 0 end as amount
    from public.customers c, co, opening_on o
    where c.company_id = co.id
    union all
    select 'supplier', s.id,
           case when o.allowed then coalesce(s.opening_balance, 0) else 0 end
    from public.suppliers s, co, opening_on o
    where s.company_id = co.id
  ),
  parties as (
    select ptype, pid from opening
    union
    select ptype, pid from sums
  )
  select p.ptype,
         p.pid,
         round(coalesce(o.amount, 0) + coalesce(s.amount, 0), 2)
  from parties p
  left join opening o on o.ptype = p.ptype and o.pid = p.pid
  left join sums s on s.ptype = p.ptype and s.pid = p.pid;
$$;

revoke execute on function public.party_balances_full() from public, anon;
grant execute on function public.party_balances_full() to authenticated;
