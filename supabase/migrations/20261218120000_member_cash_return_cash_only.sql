-- «كاش المندوب»: المرتجع بيخصم من المبيعات النقدية **بس لو الفاتورة الأصلية كانت نقدية**.
--
-- مرتجع على فاتورة آجلة بيقلّل دين العميل بس — مفيش كاش خرج من الدرج. الدالة كانت بتخصم أي
-- مرتجع من المبيعات النقدية: نقدي ٥٠٠ + مرتجع ١٠٠ على آجلة كانت بتقول ٤٠٠ والصح ٥٠٠.
-- (نفس القاعدة على الجهاز في `invoiceCash` — الملف ده بيخلي الاتنين متطابقين.)
--
-- **الملف مابيكتبش جسم الدالة من جديد.** بيقرا التعريف الحي ويغيّر سطر المرتجع بس، ولو مش
-- موجود بالشكل المتوقع بيوقف بخطأ بدل ما يكتب نسخة أقدم.
--
-- شغّل الملف مرة واحدة، وآمن لو اتشغّل تاني.

do $$
declare
  def text;
  before text;
  -- الشرط القديم: أي مرتجع ملهوش refund_kind بيتخصم. الجديد: الأصل هو اللي يقرر.
  v_old text := 'i.invoice_type = ''sale_return'' and i.refund_kind is null';
  v_new text := 'i.invoice_type = ''sale_return'' and exists (select 1 from public.invoices o where o.id = i.ref_invoice_id and o.invoice_type = ''cash_sale'')';
begin
  def := pg_get_functiondef('public.member_cash(date)'::regprocedure);

  if position('o.invoice_type = ''cash_sale''' in def) > 0 then
    raise notice 'member_cash : المرتجع بيتخصم من الكاش لأصل نقدي بس — مفيش تغيير';
    return;
  end if;

  if position(v_old in def) = 0 then
    raise exception 'member_cash: مش لاقي سطر المرتجع بالشكل المتوقع. اتوقف بدون أي تغيير — ابعت التعريف الحي.';
  end if;

  before := def;
  def := replace(def, v_old, v_new);
  if def = before then raise exception 'member_cash: الاستبدال ماغيّرش حاجة. اتوقف.'; end if;

  execute def;
  raise notice 'member_cash : المرتجع بيخصم من الكاش بس لما الأصل يكون بيع نقدي';
end $$;
