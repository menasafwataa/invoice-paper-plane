-- تاريخ الفاتورة: النهاردة أو قبل كده — مش بكرة.
--
-- الميجريشن 20261211010000 خلّى التاريخ اللي بيتبعت من الشاشة ينحفظ، لكن بحد أعلى
-- `now() + interval '1 day'`، يعني فاتورة بتاريخ بكرة كانت بتتسجل. وده عكس القاعدة: فاتورة بتاريخ
-- مستقبلي بتغيب عن كل تقرير وعن كشف الحساب لحد اليوم اللي هي فيه، ومفيش حاجة على الشاشة بتقول كده.
--
-- قرار Mena (13 ديسمبر 2026): النهاردة أو أقل، والمقارنة بـ«يوم القاهرة» مش بتوقيت السيرفر، عشان
-- الفاتورة اللي بتتكتب ١٢ بالليل في القاهرة تفضل في يومها.
--
-- **الملف ده مابيكتبش جسم الدالة من جديد.** بيقرا التعريف الحي بـ`pg_get_functiondef` ويغيّر سطر
-- التاريخ بس، ولو السطر مش موجود بالشكل المتوقع بيوقف بخطأ بدل ما يكتب نسخة أقدم فوق اللي على
-- القاعدة. كده مستحيل يرجّع نسخة قديمة من `save_invoice` أو `update_invoice`.
--
-- شغّل الملف مرة واحدة، وآمن لو اتشغّل تاني (لو السطر متصلح خلاص، بيسيب الدالة زي ما هي).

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
