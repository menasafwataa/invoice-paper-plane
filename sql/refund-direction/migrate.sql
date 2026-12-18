-- =====================================================================================
-- المرتجع الكاش للعميل يبقى **سند صرف** بجد: دفعة موجبة باتجاه `out`.
--
-- قبل: دفعة **سالب** باتجاه `in` — فلوس خرجت من الخزنة، والورق بيسجلها «سند قبض».
-- بعد:  دفعة **موجبة** باتجاه `out` — نفس الأثر على الرصيد (الرصيد بيتحسب من `balance_effect`
--       اللي بيتحسب من الاتجاه والإشارة)، والتسمية والورق يبقوا صح.
--
-- **آمن للتشغيل مرتين**: الشرط `amount < 0` بيمنع إعادة التطبيق.
-- **وفيه نسخة احتياطية** للصفوف المتأثرة في `_backup_refund_dir_20261218` قبل أي تعديل.
--
-- ⚠️ `member_cash(date)` **مش متعدّلة هنا**: نصّها الحي مش في الريبو، ومحاولة `CREATE OR REPLACE`
--    من غير نصّها هتمسح تعريفها. لازم جولة تانية بعد ما نصّها يبقى في الريبو.
-- =====================================================================================
begin;

-- ١) نسخة احتياطية كاملة للصفوف اللي هتتغيّر (مرة واحدة؛ لو الجدول موجود ما بنعملوش تاني)
create table if not exists public._backup_refund_dir_20261218 as
select * from public.payments where false;

insert into public._backup_refund_dir_20261218
select p.*
  from public.payments p
 where p.party_type = 'customer'
   and coalesce(p.amount, 0) < 0
   and coalesce(p.direction, 'in') = 'in'
   and (p.notes like 'إرجاع كاش مرتجع%' or p.method = 'cash')
   and not exists (select 1 from public._backup_refund_dir_20261218 b where b.id = p.id);

-- ٢) التحويل: الإشارة تبقى موجبة والاتجاه يبقى out
update public.payments p
   set amount = abs(p.amount),
       direction = 'out'
 where p.party_type = 'customer'
   and coalesce(p.amount, 0) < 0
   and coalesce(p.direction, 'in') = 'in'
   and (p.notes like 'إرجاع كاش مرتجع%' or p.method = 'cash');

-- ٣) تأكيد: مفيش صف مرتجع كاش سالب فاضل
do $$
declare
  v_left integer;
begin
  select count(*) into v_left
    from public.payments
   where party_type = 'customer' and coalesce(amount,0) < 0 and coalesce(direction,'in') = 'in'
     and (notes like 'إرجاع كاش مرتجع%' or method = 'cash');
  if v_left > 0 then
    raise exception 'لسه فيه % صف مرتجع كاش سالب — راجع قبل الـcommit', v_left;
  end if;
end $$;

commit;
