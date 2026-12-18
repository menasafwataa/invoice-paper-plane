-- «كاش المندوب»: سند المورد اللي المندوب دفعه كاش بيخرج من إيده، وكان مش محسوب في أي عمود.
--
-- الشاشة بتحسب (custody.tsx): inHand = cash_sales + collected − spent − handed.
-- و`member_cash` بتحسب `collected` من سندات `party_type = 'customer'` بس، و`spent` من المصروفات بس.
-- يعني مندوب دفع ٤٠٠ كاش لمورد: الفلوس خرجت من إيده، والعهدة بتقول إنها لسه معاه.
--
-- الرقم على قاعدة حقيقية: بيع نقدي ١٠٠٠ + سند مورد ٤٠٠ (direction = out):
--   قبل:  cash_sales 1000، collected 0، spent 0  →  المتبقي في الإيد ١٠٠٠
--   بعد:  cash_sales 1000، collected 0، spent 400 →  المتبقي في الإيد ٦٠٠
--
-- القاعدة: عمود `spent` = المصروفات + سندات الموردين، وبنفس تعبير السندات (`-balance_effect`):
--   مورد out (دفعنا له):  balance_effect = -400  →  spent += 400
--   مورد in  (رجّع لنا):  balance_effect = +100  →  spent -= 100
-- وسندات العملاء زي ما هي في `collected` (مابتتغيّرش).
--
-- **الملف ده مابيكتبش جسم الدالة من جديد.** بيقرا التعريف الحي بـ`pg_get_functiondef`، ويضيف
-- الـCTE والجمع والـjoin، ولو أي حتة مش موجودة بالشكل المتوقع بيوقف بخطأ بدل ما يكتب نسخة أقدم.
--
-- شغّل الملف مرة واحدة، وآمن لو اتشغّل تاني.

do $$
declare
  def text;
  before text;
  sup text := $sup$
  sup as (
    select p.created_by as uid, sum(-coalesce(p.balance_effect, 0)) as amount
    from public.payments p, co
    where p.company_id = co.id
      and p.party_type = 'supplier'
      and p.created_by is not null
      and (p_day is null or (p.created_at at time zone 'Africa/Cairo')::date = p_day)
    group by 1
  ),
$sup$;
begin
  def := pg_get_functiondef('public.member_cash(date)'::regprocedure);

  if position('sup.amount' in def) > 0 then
    raise notice 'member_cash : سند المورد محسوب خلاص، مفيش تغيير';
    return;
  end if;

  -- 1. الـCTE بتاع سندات الموردين، قبل adv
  before := def;
  def := replace(def, '  adv as (', sup || '  adv as (');
  if def = before then raise exception 'member_cash: مش لاقي مكان adv. اتوقف بدون أي تغيير — ابعت التعريف الحي.'; end if;

  -- 2. spent = المصروفات + سندات الموردين
  before := def;
  def := replace(def, 'round(coalesce(exp.amount, 0), 2),', 'round(coalesce(exp.amount, 0) + coalesce(sup.amount, 0), 2),');
  if def = before then raise exception 'member_cash: مش لاقي عمود spent. اتوقف بدون أي تغيير — ابعت التعريف الحي.'; end if;

  -- 3. ربط الـCTE بالأعضاء
  before := def;
  def := replace(def, 'left join adv on adv.uid = m.user_id', 'left join adv on adv.uid = m.user_id' || chr(10) || '  left join sup on sup.uid = m.user_id');
  if def = before then raise exception 'member_cash: مش لاقي join adv. اتوقف بدون أي تغيير — ابعت التعريف الحي.'; end if;

  execute def;
  raise notice 'member_cash : spent بقى المصروفات + سندات الموردين — دفع المورد بينقص العهدة';
end $$;
