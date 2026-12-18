-- «كاش المندوب»: المرتجع **ما بيتخصمش من المبيعات النقدية خالص**.
--
-- `20261218120000` غيّر الشرط من «مفيش refund_kind» لـ«الأصل بيع نقدي» — يعني مرتجع على أصل نقدي
-- بقى يتخصم `-total` من `cash_sales`، **والسند السالب بيتجمع في `collected` كمان**، فالمرتجع الواحد
-- بيتخصم مرتين: مرتجع ١٠٠ كاش كانت الدالة تقول **-٢٠٠** والجهاز **-١٠٠**.
--
-- القاعدة النهائية (قرار مينا ١٨ ديسمبر): الفلوس اللي رجعت للعميل بتتحسب **من سند الصرف بس**.
-- فـ`cash_sales` = المدفوع على الفواتير، والمرتجعات ما بتلمسوش. ونفس القاعدة على الجهاز في
-- `invoiceCash` (بترجّع صفر لكل مرتجع).
--
-- **الملف مابيكتبش جسم الدالة من جديد**: بيقرا التعريف الحي ويصلّح سطرين (المرتجع، واتجاه السند)،
-- ولو الشكل مش متوقع بيوقف بخطأ بدل ما يكتب نسخة أقدم.
--
-- آمن لو اتشغّل تاني.

do $$
declare
  def text;
  before text;
  v_cash_old text := 'i.invoice_type = ''sale_return'' and exists (select 1 from public.invoices o where o.id = i.ref_invoice_id and o.invoice_type = ''cash_sale'')';
  -- المرتجع مابيدخلش حساب الكاش: بنستبعده من الفرع ده بدل ما نحسبه بالسالب.
  v_cash_new text := 'false /* المرتجع بيتحسب من سند الصرف بس */';
begin
  def := pg_get_functiondef('public.member_cash(date)'::regprocedure);

  -- ١) المرتجع مابيتخصمش من الكاش.
  if position(v_cash_old in def) > 0 then
    before := def;
    def := replace(def, v_cash_old, v_cash_new);
    if def = before then raise exception 'member_cash: استبدال سطر المرتجع ماغيّرش حاجة. اتوقف.'; end if;
  elsif position(v_cash_new in def) = 0 then
    raise exception 'member_cash: مش لاقي سطر المرتجع بالشكل المتوقع. اتوقف بدون أي تغيير — ابعت التعريف الحي.';
  end if;

  -- ٢) السند في `collected`: لازم يتجمع باتجاهه. الدالة كانت بتجمع p.amount من غير اتجاه، فسند
  --    صرف (فلوس رجعت للعميل) كان بيتجمع كأنه تحصيل.
  if position('p.direction' in def) = 0 then
    begin
      def := replace(def, 'select coalesce(sum(p.amount), 0)', 'select coalesce(sum(case when p.direction = ''out'' then -p.amount else p.amount end), 0)');
    exception when others then
      raise exception 'member_cash: سطر السندات مش بالشكل المتوقع. اتوقف بدون أي تغيير.';
    end;
  end if;

  execute def;
  raise notice 'member_cash : المرتجع من السند بس، والسندات باتجاهها';
end $$;
