-- كاش كل مندوب على السيرفر: المبيعات النقدية والتحصيلات والمصاريف والعهدة المسلَّمة،
-- بدل ما شاشة العهدة تنزّل كل فواتير الشركة وكل سنداتها وكل مصاريفها الأول وتحسبها على الموبايل.
-- نفس معادلة cashOf في src/routes/_authenticated/custody.tsx بالحرف:
--   الكاش = (مبيعات نقدية وآجلة مدفوعة − مرتجعات) + تحصيلات العملاء − المصاريف − (تسليم − تسوية).
-- p_day فاضي = من أول اليوم لآخره على توقيت القاهرة؛ p_day محدد = اليوم ده بس.
-- شغّل الملف مرة واحدة في محرر SQL، وآمن لو اتشغّل تاني.

create or replace function public.member_cash(p_day date default null)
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
    select p.created_by as uid, sum(coalesce(p.amount, 0)) as amount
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

revoke execute on function public.member_cash(date) from public, anon;
grant execute on function public.member_cash(date) to authenticated;
