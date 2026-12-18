-- لينك الطلب: حد لعدد الطلبات في اليوم، والطلب بيسجل إنه جه من اللينك.
--
-- اللينك العام مفتوح لأي حد معاه، ومفيش أي حد على الباب: حد يعرف اللينك يقدر يبعت طلبات بالمئات
-- وتنزل في طلبيات Mena كأنها طلبات حقيقية. الحد: **٢٠ طلب في اليوم** لكل شركة، بيتحسب بـ«يوم
-- القاهرة». الرقم أكبر من أي يوم شغل حقيقي، ومش بيرفض عميل بيسأل مرتين.
--
-- وعشان الحد يتحسب صح، الطلب بقى بيسجل مصدره: `source = 'public'` للّي جاي من اللينك، و`'app'`
-- لكل اللي المندوب بيعمله من البرنامج (الافتراضي، فكل الصفوف القديمة زي ما هي).
--
-- **الملف ده مابيكتبش جسم الدالة من جديد.** بيقرا التعريف الحي بـ`pg_get_functiondef` ويضيف أربع
-- حتت محددة (العداد، الحد، عمود المصدر في الإدراج، والقيمة)، ولو أي حتة مش موجودة بالشكل المتوقع
-- بيوقف بخطأ بدل ما يكتب نسخة أقدم فوق اللي على القاعدة.
--
-- شغّل الملف مرة واحدة، وآمن لو اتشغّل تاني.

alter table public.orders add column if not exists source text not null default 'app';

do $$
declare
  def text;
  before text;
  cap text := $cap$
  -- حد بسيط لعدد الطلبات اللي بتيجي من اللينك العام في اليوم: اللينك مفتوح لأي حد معاه ومفيش أي حد
  -- على الباب. الرقم ٢٠ في اليوم لكل شركة — أكبر من أي يوم شغل حقيقي، وصغير كفاية إن حد يلعب
  -- باللينك ما يقدرش يغرق الطلبيات. طلبات المندوب من البرنامج مش بتتحسب هنا.
  SELECT count(*) INTO v_today
    FROM public.orders o
   WHERE o.company_id = v_company.id
     AND o.source = 'public'
     AND (o.created_at at time zone 'Africa/Cairo')::date = (now() at time zone 'Africa/Cairo')::date;
  IF v_today >= 20 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'limit');
  END IF;
$cap$;
begin
  def := pg_get_functiondef('public.public_submit_order(uuid,text,text,text,jsonb)'::regprocedure);
  if position('v_today' in def) > 0 then
    raise notice 'public_submit_order : الحد موجود خلاص، مفيش تغيير';
    return;
  end if;

  -- 1. العداد
  before := def;
  def := replace(def, '  v_count integer;', '  v_count integer;' || chr(10) || '  v_today bigint;');
  if def = before then raise exception 'public_submit_order: مش لاقي تعريف v_count. اتوقف بدون أي تغيير.'; end if;

  -- 2. الحد نفسه بعد التأكد من التوكن
  before := def;
  def := replace(def,
    '    RETURN jsonb_build_object(''ok'', false, ''reason'', ''link'');' || chr(10) || '  END IF;',
    '    RETURN jsonb_build_object(''ok'', false, ''reason'', ''link'');' || chr(10) || '  END IF;' || cap);
  if def = before then raise exception 'public_submit_order: مش لاقي مكان الحد بعد فحص التوكن. اتوقف بدون أي تغيير.'; end if;

  -- 3. عمود المصدر في الإدراج
  before := def;
  def := replace(def, 'items, status, notes)', 'items, status, notes, source)');
  if def = before then raise exception 'public_submit_order: مش لاقي قايمة أعمدة الإدراج. اتوقف بدون أي تغيير.'; end if;

  before := def;
  -- The value that says the order came from the link. The anchor carries nullif's own closing
  -- paren: without it the new value lands inside nullif (`nullif(x, '', 'public')`) and the
  -- statement stops parsing. The parens that close the VALUES list are left out on purpose.
  def := replace(def, 'nullif(btrim(p_note), '''')', 'nullif(btrim(p_note), ''''), ''public''');
  if def = before then raise exception 'public_submit_order: مش لاقي قيم الإدراج. اتوقف بدون أي تغيير.'; end if;

  execute def;
  raise notice 'public_submit_order : الحد ٢٠ طلب/يوم لكل شركة، والطلب بيتسجل مصدره';
end $$;
