-- صفحة الطلب للعميل: العملة مع الكتالوج
--
-- صفحة الطلب العامة كانت بتعرض السعر من غير وحدة («300» بدل «300 ج.م»)، لأن الـRPC
-- public_order_catalog مش بيرجّع عملة الشركة. الوحدة في برنامج فلوس مش تزيين: العميل اللي
-- بيشوف رقم من غير عملة مش عارف بيدفع إيه.
--
-- التغيير: نفس الدالة زي ما هي + 'currency' من company_settings، بافتراضي «ج.م» زي باقي البرنامج.
-- الصفحة بتقرا الحقل لو موجود، وبتقع على الافتراضي لو الـmigration لسه ما اتنفذتش.

create or replace function public.public_order_catalog(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
DECLARE
  v_company public.companies%rowtype;
  v_list uuid;
  v_items jsonb;
  v_currency text;
BEGIN
  SELECT * INTO v_company FROM public.companies WHERE public_order_token = p_token;
  IF v_company.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'link', 'v', 2);
  END IF;

  SELECT coalesce(cs.currency, 'ج.م') INTO v_currency
    FROM public.company_settings cs WHERE cs.company_id = v_company.id LIMIT 1;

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

  RETURN jsonb_build_object('ok', true, 'company', coalesce(v_company.name, ''), 'items', v_items,
                            'show_prices', v_company.public_order_show_prices,
                            'currency', coalesce(v_currency, 'ج.م'), 'v', 2);
END;
$$;
