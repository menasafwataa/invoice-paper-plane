-- ============================================================================
-- لينك الطلب للعميل: لينك واحد ثابت للشركة، العميل يفتحه من أي موبايل من غير
-- ما ينزّل البرنامج، يختار الأصناف ويكتب اسمه ورقمه، والطلب ينزل في الطلبيات.
--
-- الطلب سجل مستقل: مفيش أي أثر على المخزون ولا على رصيد العميل ولا على الفواتير.
-- الأسعار بتتحسب بعدين في التطبيق لما المندوب يحوّل الطلب فاتورة.
-- ملف واحد، آمن لو اتشغّل أكتر من مرة.
-- ============================================================================

-- 1) توكن اللينك لكل شركة (كل صف بياخد قيمة مختلفة)
alter table public.companies add column if not exists public_order_token uuid not null default gen_random_uuid();
create unique index if not exists companies_public_order_token_key on public.companies (public_order_token);

-- الصفحة العامة من غير أسعار افتراضيًا: اللينك مفتوح لأي حد معاه، والأسعار مش حاجة تتفرج على النت.
-- لو حب يوري الأسعار للعملاء يوم من الأيام، بيتحوّل لـ true ويتغير في الدالة اللي تحت.
alter table public.companies add column if not exists public_order_show_prices boolean not null default false;

-- 2) ترقيم الطلبيات (لو الملف التاني اشتغل قبل كده، دي نفس الدالة ومش بتغيّر حاجة)
create or replace function public._next_order_seq(p_company uuid)
returns integer language plpgsql security definer set search_path = public as $$
DECLARE v integer;
BEGIN
  UPDATE public.companies SET order_counter = coalesce(order_counter, 0) + 1 WHERE id = p_company RETURNING order_counter INTO v;
  RETURN coalesce(v, 0);
END;
$$;
REVOKE EXECUTE ON FUNCTION public._next_order_seq(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._next_order_seq(uuid) TO authenticated;

-- 3) الكتالوج: اسم الشركة + الأصناف بأسعار القايمة الافتراضية (أو سعر البيع)
create or replace function public.public_order_catalog(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
DECLARE
  v_company public.companies%rowtype;
  v_list uuid;
  v_items jsonb;
BEGIN
  SELECT * INTO v_company FROM public.companies WHERE public_order_token = p_token;
  IF v_company.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'link', 'v', 2);
  END IF;

  SELECT id INTO v_list FROM public.price_lists
   WHERE company_id = v_company.id AND is_default LIMIT 1;

  -- السعر بيرجع بس لو الشركة فعّلت عرض الأسعار؛ غير كده الصفحة بتاخد الاسم والوحدة بس.
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id,
           'name', p.name,
           'unit', p.unit,
           'price', CASE WHEN v_company.public_order_show_prices THEN coalesce(plp.price, p.sale_price) ELSE NULL END)
         ORDER BY p.name), '[]'::jsonb)
    INTO v_items
    FROM public.products p
    LEFT JOIN public.price_list_prices plp
           ON plp.list_id = v_list AND plp.product_id = p.id
   WHERE p.company_id = v_company.id;

  -- v=2: النسخة اللي مش بتبعت أسعار. علامة صغيرة بتخلي التأكد من برّه ممكن من غير أي بيانات من صاحب الحساب.
  RETURN jsonb_build_object('ok', true, 'company', coalesce(v_company.name, ''), 'items', v_items,
                            'show_prices', v_company.public_order_show_prices, 'v', 2);
END;
$$;

-- 4) استقبال الطلب: بيتحقق، بيربط العميل برقمه لو موجود، ويكتب الطلبية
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
BEGIN
  SELECT * INTO v_company FROM public.companies WHERE public_order_token = p_token;
  IF v_company.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'link');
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

  INSERT INTO public.orders (user_id, company_id, created_by, number, customer_id, customer_name, customer_phone, items, status, notes)
  VALUES (v_owner, v_company.id, v_owner, v_number, v_customer, btrim(p_name), nullif(btrim(p_phone), ''), v_items, 'open', nullif(btrim(p_note), ''));

  RETURN jsonb_build_object('ok', true, 'number', v_number);
END;
$$;

-- 5) الصلاحيات: الصفحة العامة بتستخدم anon، ومفيش وصول مباشر للجداول
revoke all on function public.public_order_catalog(uuid) from public;
revoke all on function public.public_submit_order(uuid, text, text, text, jsonb) from public;
grant execute on function public.public_order_catalog(uuid) to anon, authenticated;
grant execute on function public.public_submit_order(uuid, text, text, text, jsonb) to anon, authenticated;

-- تأكيد سريع بعد التشغيل (اختياري): لازم يرجّع صف واحد فيه توكن
-- select public_order_token from public.companies limit 1;
