-- «كاش المندوب»: السند اللي اتجاهه معاكس (فلوس رجعت للعميل) بيتخصم، مش بيتجمع.
--
-- اللي حصل: ميجريشن `20261210040000` (١٠ ديسمبر) كان بيحسب عمود `collected` كـ
-- `sum(-p.balance_effect)` عشان المرتجع ينقص الخزنة. بعديه ميجريشن `20261212120000`
-- (١٢ ديسمبر) أعاد تعريف `member_cash` كاملة من نسخة أقدم، فرجع لـ`sum(p.amount)`.
-- والاتنين مش زي بعض: للسند العادي `balance_effect = -amount` فالنتيجة واحدة، لكن للسند
-- المعاكس (المرتجع) `balance_effect = +amount`، فالدالة بقت **تزوّد** بدل ما تخصم.
--
-- الرقم على القاعدة الحقيقية (١٣ ديسمبر): شركة Mena، المندوب bda1ee02 — الدالة بتقول
-- 2,118,685.50 والصح 2,104,621.50، فرق **+14,064.00** من ٥ سندات اتجاهها out بمجموع 7,032.
-- وشركة تانية (a7371997) عليها نفس الفرق +8,580.
--
-- **الملف ده مابيكتبش جسم الدالة من جديد.** بيقرا التعريف الحي بـ`pg_get_functiondef` ويغيّر
-- التعبير بتاع السندات بس، ولو التعريف مش بالشكل المتوقع بيوقف بخطأ بدل ما يكتب نسخة أقدم.
--
-- شغّل الملف مرة واحدة، وآمن لو اتشغّل تاني.

do $$
declare
  def text;
  v_old text := 'sum(coalesce(p.amount, 0))';
  v_new text := 'sum(-coalesce(p.balance_effect, 0))';
begin
  def := pg_get_functiondef('public.member_cash(date)'::regprocedure);

  if position(v_new in def) > 0 then
    raise notice 'member_cash : السند المعاكس بيتخصم خلاص، مفيش تغيير';
    return;
  end if;

  if position(v_old in def) = 0 then
    raise exception 'member_cash: مش لاقي التعبير المتوقع للسندات. اتوقف بدون أي تغيير — ابعت التعريف الحي.';
  end if;

  def := replace(def, v_old, v_new);
  execute def;
  raise notice 'member_cash : عمود collected بقى sum(-balance_effect) — المرتجع بينقص الخزنة';
end $$;
