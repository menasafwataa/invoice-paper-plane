-- =====================================================================================
-- «بعد» — نفس أرقام `before.sql` بعد الميجريشن. قراءة بس.
-- قارن: rows_to_change لازم يبقى صفر، وsum_before/after لازم يتساووا في القيمة المطلقة.
-- =====================================================================================
begin;

select 'rows_still_negative_in' as metric, count(*)::text as value
  from public.payments
 where party_type = 'customer' and coalesce(amount,0) < 0 and coalesce(direction,'in') = 'in'
   and (notes like 'إرجاع كاش مرتجع%' or method = 'cash')
union all
select 'sum_now', coalesce(sum(amount), 0)::text
  from public.payments
 where party_type = 'customer' and coalesce(direction,'in') = 'out'
   and (notes like 'إرجاع كاش مرتجع%' or method = 'cash');

select coalesce(m.display_name, p.created_by::text) as rep,
       round(coalesce(sum(case when p.party_type = 'supplier' then -p.amount else p.amount end), 0), 2) as cash_after
  from public.payments p
  left join public.company_members m on m.user_id = p.created_by
 where p.created_by is not null
 group by 1
 order by 2 desc;

select round(coalesce(sum(case when party_type = 'supplier' then -amount else amount end), 0), 2) as treasury_after
  from public.payments;

commit;
