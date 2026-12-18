-- 20261219109000_invoice_date_not_future_again.sql
-- ١٨ ديسمبر ٢٠٢٦ — تاريخ الفاتورة رجع يقبل «بكرة» تاني.
--
-- `20261213180000_invoice_date_not_future.sql` صلّح الحد الأعلى **جراحيًا** على التعريف الحي
-- (`pg_get_functiondef` + `replace`) بدل ما يكتب الجسم من جديد. و`20261219106000` (الخصم) كتب جسم
-- `save_invoice` و`update_invoice` **من نسخة أقدم** (`20261211010000`)، فشال التصحيح: فاتورة
-- بتاريخ بكرة اتحفظت ١٩ ديسمبر على مخطط ١٢٣، وكانت بتتحفظ ١٨ على مخطط ١١٣.
--
-- نفس المنطق الجراحي هنا بالحرف: بيقرا التعريف الحي، بيستبدل شرط الـ٢٤ ساعة بشرط «يوم القاهرة»،
-- ولو السطر مش موجود بالشكل المتوقع **بيوقف بخطأ** بدل ما يكتب نسخة أقدم فوق اللي على القاعدة.
-- آمن لو اتشغّل أكتر من مرة (لو متصلح خلاص بيسيبه).
do $$
declare
  v_new text := '(v_when at time zone ''Africa/Cairo'')::date > (now() at time zone ''Africa/Cairo'')::date';
  v_old text := 'v_when > now() + interval ''1 day''';
  def text;
  target text;
  fixed int := 0;
begin
  foreach target in array array['public.save_invoice(jsonb,jsonb)', 'public.update_invoice(uuid,jsonb,jsonb)'] loop
    def := pg_get_functiondef(target::regprocedure);
    if position(v_old in def) > 0 then
      def := replace(def, v_old, v_new);
      execute def;
      fixed := fixed + 1;
      raise notice '% : تاريخ الفاتورة بقى النهاردة أو أقل (يوم القاهرة)', target;
    elsif position(v_new in def) > 0 then
      raise notice '% : متصلح خلاص، مفيش تغيير', target;
    else
      raise exception '% مش بالشكل اللي الملف ده اتبنى عليه: مفيش سطر التاريخ المتوقع. اتوقف بدون أي تغيير — راجع التعريف الحي الأول.', target;
    end if;
  end loop;
  raise notice 'عدد الدوال اللي اتعدلت: %', fixed;
end $$;
