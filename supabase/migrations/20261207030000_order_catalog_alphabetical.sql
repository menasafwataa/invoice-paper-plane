-- كتالوج صفحة الطلب: الأصناف تطلع أبجدي بالاسم، مش متجمّعة بالقسم.
--
-- قبل كده الترتيب كان: القسم الأول وبعده الاسم (ORDER BY coalesce(c.name,''), p.name).
-- يعني اللي بيشوف العميل أول حاجة هو الأصناف اللي من غير قسم ('' بتطلع قبل كل الأقسام)،
-- وبعدها الأقسام واحد ورا التاني، فالقايمة مش أبجدية خالص.
--
-- دلوقتي: الترتيب بالاسم مع تجاهل فروق الهمزة والتاء المربوطة والألف المقصورة،
-- عشان «أحمد» و«احمد» و«فاطمه» و«فاطمة» ما يتفرقوش في القايمة. الـid آخر ترتيب
-- عشان النتيجة تبقى ثابتة لو فيه صنفين بنفس الاسم بالظبط.
-- الشكل اللي بيرجع زي ما هو بالظبط (نفس v = 3)، اللي اتغيّر هو الترتيب بس.
create or replace function public.public_order_catalog(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
DECLARE
  v_company public.companies%rowtype;
  v_list uuid;
  v_items jsonb;
BEGIN
  SELECT * INTO v_company FROM public.companies WHERE public_order_token = p_token;
  IF v_company.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'link', 'v', 3);
  END IF;

  SELECT id INTO v_list FROM public.price_lists
   WHERE company_id = v_company.id AND is_default LIMIT 1;

  -- السعر بيرجع بس لو الشركة فعّلت عرض الأسعار؛ غير كده الاسم والوحدة والقسم وبس.
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id,
           'name', p.name,
           'unit', p.unit,
           'category', coalesce(c.name, ''),
           'price', CASE WHEN v_company.public_order_show_prices THEN coalesce(plp.price, p.sale_price) ELSE NULL END)
         ORDER BY translate(lower(p.name), 'أإآٱىة', 'اااايه'), p.name, p.id), '[]'::jsonb)
    INTO v_items
    FROM public.products p
    LEFT JOIN public.product_categories c ON c.id = p.category_id
    LEFT JOIN public.price_list_prices plp
           ON plp.list_id = v_list AND plp.product_id = p.id
   WHERE p.company_id = v_company.id;

  RETURN jsonb_build_object('ok', true, 'company', coalesce(v_company.name, ''), 'items', v_items,
                            'show_prices', v_company.public_order_show_prices, 'v', 3);
END;
$$;

revoke all on function public.public_order_catalog(uuid) from public;
grant execute on function public.public_order_catalog(uuid) to anon, authenticated;
