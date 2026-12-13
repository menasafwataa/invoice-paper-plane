-- لينك الطلب: حد لعدد الطلبات في اليوم، والطلب بيسجل إنه جه من اللينك.
--
-- اللينك العام مفتوح لأي حد معاه، ومفيش أي حد على الباب: حد يعرف اللينك يقدر يبعت طلبات بالمئات
-- وتنزل في طلبيات Mena كأنها طلبات حقيقية. الحد: **٢٠ طلب في اليوم** لكل شركة، بيتحسب بـ«يوم
-- القاهرة». الرقم ده أكبر من أي يوم شغل حقيقي، ومش بيرفض عميل بيسأل مرتين.
--
-- وعشان الحد يتحسب صح، الطلب بقى بيسجل مصدره: `source = 'public'` للّي جاي من اللينك، و`'app'`
-- لكل اللي المندوب بيعمله من البرنامج (الافتراضي، فكل الصفوف القديمة والكتابة القديمة زي ما هي).
--
-- الرد بيبقى `{ok:false, reason:'limit'}`، والصفحة بتقول للعميل إن الحد خلص النهاردة.
-- شغّل الملف مرة واحدة، وآمن لو اتشغّل تاني.

alter table public.orders add column if not exists source text not null default 'app';

create or replace function public.public_submit_order(
  p_token uuid,
  p_name text,
  p_phone text,
  p_note text,
  p_items jsonb
)
returns jsonb language plpgsql security definer set search_path = public as $$
DECLARE
  v_company public.companies%rowtype;
  v_owner uuid;
  v_customer uuid;
  v_number text;
  v_items jsonb;
  v_count integer;
  v_today bigint;
BEGIN
  SELECT * INTO v_company FROM public.companies WHERE public_order_token = p_token;
  IF v_company.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'link');
  END IF;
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
  IF coalesce(btrim(p_name), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'name');
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'items');
  END IF;
  v_count := jsonb_array_length(p_items);
  IF v_count = 0 OR v_count > 200 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'items');
  END IF;

  -- الأصناف: كمية موجبة بس، والأسعار صفر لحد ما المندوب يسعّرها
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'product_id', nullif(x->>'product_id', '')::uuid,
           'product_name', coalesce(x->>'product_name', ''),
           'unit', coalesce(x->>'unit', ''),
           'qty', greatest(0, least(coalesce(nullif(x->>'qty', '')::numeric, 0), 100000)),
           'price', 0, 'discount', 0, 'unit_factor', 1, 'total', 0)), '[]'::jsonb)
    INTO v_items
    FROM jsonb_array_elements(p_items) x
   WHERE coalesce(nullif(x->>'qty', '')::numeric, 0) > 0;

  IF v_items = '[]'::jsonb THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'items');
  END IF;

  SELECT user_id INTO v_owner FROM public.company_members
   WHERE company_id = v_company.id AND role = 'owner'
   ORDER BY created_at LIMIT 1;

  IF v_owner IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'company');
  END IF;

  IF coalesce(btrim(p_phone), '') <> '' THEN
    SELECT id INTO v_customer FROM public.customers
     WHERE company_id = v_company.id
       AND regexp_replace(coalesce(phone, ''), '\D', '', 'g') = regexp_replace(p_phone, '\D', '', 'g')
     LIMIT 1;
  END IF;

  v_number := public._next_order_seq(v_company.id)::text;

  INSERT INTO public.orders (user_id, company_id, created_by, number, customer_id, customer_name, customer_phone, items, status, notes, source)
  VALUES (v_owner, v_company.id, v_owner, v_number, v_customer, btrim(p_name), nullif(btrim(p_phone), ''), v_items, 'open', nullif(btrim(p_note), ''), 'public');

  RETURN jsonb_build_object('ok', true, 'number', v_number);
END;
$$;

revoke all on function public.public_submit_order(uuid, text, text, text, jsonb) from public;
grant execute on function public.public_submit_order(uuid, text, text, text, jsonb) to anon, authenticated;
