-- المبيعات في home_summary بقت صافي بعد المرتجعات، زي الشاشة بالحرف.
--
-- السبب: التطبيق بقى يحسب بيع اليوم/الشهر من مستندات الجهاز صافي (قرار مينا ١٣ ديسمبر)، لكن أي
-- نسخة قديمة على موبايل مستخدم لسه بتقرا الرقمين من الدالة دي، وكانت هتشوف الإجمالي — رقمين مختلفين
-- لنفس اليوم على جهازين.
--
-- **الملف ده مابيكتبش جسم الدالة من جديد.** بيقرا التعريف الحي بـ`pg_get_functiondef` ويغيّر
-- الاستعلامين بس (مرتجع البيع بإشارة سالبة)، ولو التعريف مش بالشكل المتوقع بيوقف بخطأ بدل ما يكتب
-- نسخة أقدم فوق اللي على القاعدة.
--
-- شغّل الملف مرة واحدة، وآمن لو اتشغّل تاني.

do $$
declare
  def text;
  before text;
  v_sum_old text := 'SELECT coalesce(sum(i.total), 0) INTO v_today';
  v_sum_new text := 'SELECT coalesce(sum(CASE WHEN i.invoice_type = ''sale_return'' THEN -i.total ELSE i.total END), 0) INTO v_today';
  v_msum_old text := 'SELECT coalesce(sum(i.total), 0) INTO v_month';
  v_msum_new text := 'SELECT coalesce(sum(CASE WHEN i.invoice_type = ''sale_return'' THEN -i.total ELSE i.total END), 0) INTO v_month';
  v_types_old text := 'AND i.invoice_type IN (''cash_sale'', ''credit_sale'')';
  v_types_new text := 'AND i.invoice_type IN (''cash_sale'', ''credit_sale'', ''sale_return'')';
begin
  def := pg_get_functiondef('public.home_summary()'::regprocedure);

  if position('sale_return'' THEN -i.total' in def) > 0 then
    raise notice 'home_summary : المبيعات صافي خلاص، مفيش تغيير';
    return;
  end if;

  before := def;
  def := replace(def, v_sum_old, v_sum_new);
  if def = before then raise exception 'home_summary: مش لاقي استعلام بيع اليوم. اتوقف بدون أي تغيير.'; end if;

  before := def;
  def := replace(def, v_msum_old, v_msum_new);
  if def = before then raise exception 'home_summary: مش لاقي استعلام بيع الشهر. اتوقف بدون أي تغيير.'; end if;

  before := def;
  def := replace(def, v_types_old, v_types_new);
  if def = before then raise exception 'home_summary: مش لاقي قايمة أنواع الفواتير. اتوقف بدون أي تغيير.'; end if;

  execute def;
  raise notice 'home_summary : بيع اليوم والشهر بقوا صافي بعد المرتجعات';
end $$;
