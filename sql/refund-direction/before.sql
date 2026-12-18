-- =====================================================================================
-- «قبل» — قراءة بس. مابيغيّرش أي حاجة.
--
-- المرتجع الكاش للعميل بيتسجل دلوقتي دفعة **سالب** باتجاه `in`. المطلوب: دفعة **موجبة**
-- باتجاه `out`. الملف ده بيقيس الأثر قبل التنفيذ: كام صف هيتغيّر، بكام، وعهدة كل مندوب
-- وكاش الخزينة قبل.
--
-- شغّله في Lovable SQL Editor وابعت الجدول اللي بيرجع.
-- =====================================================================================
begin;

-- ١) الصفوف اللي هتتغيّر: مرتجعات كاش للعميل (سالب، اتجاه in أو بلا اتجاه)
create temp table _aff on commit drop as
select p.id,
       p.company_id,
       p.created_by,
       p.amount,
       p.direction
  from public.payments p
 where p.party_type = 'customer'
   and coalesce(p.amount, 0) < 0
   and coalesce(p.direction, 'in') = 'in'
   and (p.notes like 'إرجاع كاش مرتجع%' or p.method = 'cash');

select 'rows_to_change' as metric, count(*)::text as value from _aff
union all
select 'sum_before', coalesce(sum(amount), 0)::text from _aff
union all
select 'sum_after', coalesce(sum(abs(amount)), 0)::text from _aff;

-- ٢) عهدة كل مندوب قبل (نفس معادلة member_cash: تحصيل − مصروف + عهدة)
select coalesce(m.display_name, u.user_id::text) as rep,
       round(coalesce(sum(case when p.party_type = 'supplier' then -p.amount else p.amount end), 0), 2) as cash_before
  from public.payments p
  left join public.company_members u on u.user_id = p.created_by
  left join public.company_members m on m.user_id = p.created_by
 where p.created_by is not null
 group by 1
 order by 2 desc;

-- ٣) كاش الخزينة قبل (كل الدفعات، بنفس اتجاهها الحالي)
select round(coalesce(sum(case when party_type = 'supplier' then -amount else amount end), 0), 2) as treasury_before
  from public.payments;

commit;
