-- 20261220230000_member_cash_purchase_return.sql
-- ٢٠ ديسمبر ٢٠٢٦ — مرتجع الشراء كان مش موجود في تسوية كاش المندوب.
--
-- `member_cash` بتحسب «اللي صرفه» = مصاريف + سندات موردين كاش + شراء مدفوع كاش. مرتجع الشراء اللي
-- رجّعت فلوسه كاش لإيد المندوب (على الفاتورة نفسها: `refund_cash`) ما كانش بيتخصم، فالمندوب بيتطالب
-- بفلوس رجعتله. نفس العيب في العميل (`rep-settlement.ts`) — والاتنين بقوا بنفس المعادلة دلوقتي.
--
-- الجسم منقول حرفيًا من آخر تعريف (`20261219110000`)، والتغيير بس: تعبير `return_cash` الجديد،
-- وطرحه في سطر «اللي صرفه».
--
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
  members as (
    select cm.user_id from public.company_members cm, co where cm.company_id = co.id
  ),
  -- الكاش على الفاتورة: من تقسيم الطرق لو موجود، وإلا المبلغ كله (فاتورة قديمة بلا تفصيل).
  inv as (
    select i.created_by as uid,
           sum(case
                 when i.invoice_type in ('cash_sale', 'credit_sale') then
                   -- **فاتورة كلها إنستا باي = صفر كاش.** `coalesce(sum(...), paid_amount)` كان
                   -- بيرجّع المدفوع كله لما مفيش جزء نقدي (الـsum بيرجع NULL مش صفر)، فبيع ١٠٢٦
                   -- كله إنستا باي كان بيتحسب «مبيعات نقدية ١٠٢٦» (١٨ ديسمبر ٢٠٢٦). المدفوع كله
                   -- بيتحسب بس لما الفاتورة **مالهاش تفصيل طرق** أصلاً.
                   case when i.paid_parts is null
                          or jsonb_typeof(i.paid_parts) <> 'array'
                          or jsonb_array_length(i.paid_parts) = 0
                        then coalesce(i.paid_amount, 0)
                        else coalesce((
                          select sum((part->>'amount')::numeric)
                            from jsonb_array_elements(i.paid_parts) part
                           where coalesce(part->>'method', '') in ('', 'نقدي', 'cash', 'كاش')
                        ), 0)
                   end
                 else 0
               end) as amount,
           sum(case when i.invoice_type = 'purchase' then
                   case when i.paid_parts is null
                          or jsonb_typeof(i.paid_parts) <> 'array'
                          or jsonb_array_length(i.paid_parts) = 0
                        then coalesce(i.paid_amount, 0)
                        else coalesce((
                          select sum((part->>'amount')::numeric)
                            from jsonb_array_elements(i.paid_parts) part
                           where coalesce(part->>'method', '') in ('', 'نقدي', 'cash', 'كاش')
                        ), 0)
                   end
                 else 0 end) as purchase_cash,
           -- **مرتجع الشراء: فلوس رجعت لإيد المندوب** (٢٠ ديسمبر ٢٠٢٦). كان مفيش تعبير للمرتجع
           -- خالص، فمندوب اشترى بـ٤٥٠ ورجّع بـ١٥٠ كاش كان بيتطالب بالـ٤٥٠ كلها. نفس تعبير العميل
           -- (`cashPaid(paid_amount) + refund_cash`) بالحرف، عشان المعادلة تفضل واحدة في التلاتة.
           sum(case when i.invoice_type = 'purchase_return' then
                   case when i.paid_parts is null
                          or jsonb_typeof(i.paid_parts) <> 'array'
                          or jsonb_array_length(i.paid_parts) = 0
                        then coalesce(i.paid_amount, 0)
                        else coalesce((
                          select sum((part->>'amount')::numeric)
                            from jsonb_array_elements(i.paid_parts) part
                           where coalesce(part->>'method', '') in ('', 'نقدي', 'cash', 'كاش')
                        ), 0)
                   end + coalesce(i.refund_cash, 0)
                 else 0 end) as return_cash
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
      -- الشيك والإنستا باي مش كاش في إيده.
      and coalesce(p.method, '') in ('', 'نقدي', 'cash', 'كاش')
      and p.created_by is not null
      and (p_day is null or (p.created_at at time zone 'Africa/Cairo')::date = p_day)
    group by 1
  ),
  sup as (
    select p.created_by as uid, sum(-coalesce(p.balance_effect, 0)) as amount
    from public.payments p, co
    where p.company_id = co.id
      and p.party_type = 'supplier'
      and coalesce(p.method, '') in ('', 'نقدي', 'cash', 'كاش')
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
         -- اللي صرفه: مصاريف + سندات موردين كاش + فواتير شراء مدفوعة كاش.
         round(coalesce(exp.amount, 0) + coalesce(sup.amount, 0) + coalesce(inv.purchase_cash, 0)
               - coalesce(inv.return_cash, 0), 2),
         round(coalesce(adv.amount, 0), 2)
  from members m
  left join inv on inv.uid = m.user_id
  left join pay on pay.uid = m.user_id
  left join sup on sup.uid = m.user_id
  left join exp on exp.uid = m.user_id
  left join adv on adv.uid = m.user_id;
$$;
revoke execute on function public.member_cash(date) from public, anon;
grant execute on function public.member_cash(date) to authenticated;
