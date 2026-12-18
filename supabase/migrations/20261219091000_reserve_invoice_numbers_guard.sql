-- `reserve_invoice_numbers` لسه بتحوّل الرقم لـinteger من غير حارس — نفس عيب `_next_invoice_seq` اللي
-- اتصلح في `20261218230000`. رقم فيه حروف (ترحيل، أو رقم اتكتب بإيده) بيرمي `22P02`، و`refillNumbers`
-- بتبلع الخطأ في الجهاز، فالفاتورة تطلع **من غير رقم** أوفلاين ومفيش رسالة.
--
-- الإصلاح: نفس الحارس — الأرقام اللي آخر جزء منها أرقام بس، وبـ`bigint` مش `integer`.
--
-- آمنة تتشغّل أكتر من مرة.

do $$
declare
  def text;
  before text;
begin
  def := pg_get_functiondef('public.reserve_invoice_numbers(integer)'::regprocedure);

  if position('number ~ ''-[0-9]+$''' in def) > 0 then
    raise notice 'reserve_invoice_numbers : الحارس موجود — مفيش تغيير';
    return;
  end if;

  before := def;
  -- الشكل القديم: regexp_replace(number, '^.*-', '', 'g')::integer
  def := replace(def, '(regexp_replace(number, ''^.*-'', '''', ''g''))::integer', '(regexp_replace(number, ''^.*-'', '''', ''g''))::bigint');
  def := replace(def, 'number ~ ''-[0-9]+$''', 'number ~ ''-[0-9]+$''');
  if def = before then
    raise exception 'reserve_invoice_numbers: الشكل مش متوقع. اتوقف بدون أي تغيير — ابعت التعريف الحي.';
  end if;

  -- شرط الاستبعاد: نضيفه في نفس مكان الفلترة على الشركة لو موجود.
  if position('number ~ ''-[0-9]+$''' in def) = 0 then
    def := replace(def, 'where company_id = p_company', 'where company_id = p_company and number ~ ''-[0-9]+$''');
  end if;
  if position('number ~ ''-[0-9]+$''' in def) = 0 then
    raise exception 'reserve_invoice_numbers: مش لاقي مكان الفلترة. اتوقف بدون أي تغيير.';
  end if;

  execute def;
  raise notice 'reserve_invoice_numbers : الأرقام غير الرقمية بتتخطى';
end $$;

-- حارس: الدالة لازم تفضل بتحمي التحويل.
DO $$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'reserve_invoice_numbers';
  IF v_src IS NULL THEN RETURN; END IF;
  IF v_src NOT ILIKE '%number ~ ''-[0-9]+$''%' THEN
    RAISE EXCEPTION 'reserve_invoice_numbers بتحوّل أي رقم — رقم فيه حروف هيوقف الترقيم';
  END IF;
END $$;
