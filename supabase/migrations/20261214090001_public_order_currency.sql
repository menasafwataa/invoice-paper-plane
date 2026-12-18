-- صفحة الطلب للعميل: العملة مع الكتالوج
--
-- صفحة الطلب العامة كانت بتعرض السعر من غير وحدة («300» بدل «300 ج.م»)، لأن الـRPC
-- public_order_catalog مش بيرجّع عملة الشركة.
--
-- الملف ده مبني من التعريف الحي للدالة (v3) — اللي فيه القسم (product_categories)،
-- واستبعاد الأصناف الموقوفة (stopped_at is null)، والترتيب العربي، و'v' = 3 —
-- والتغيير الوحيد فيه هو إضافة العملة:
--   v_currency + select من company_settings (بافتراضي «ج.م») + 'currency' في الـreturn.
--
-- الصفحة بتقرا الحقل لو موجود، وبتقع على الافتراضي لو الـmigration لسه ما اتنفذتش.

CREATE OR REPLACE FUNCTION public.public_order_catalog(p_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_company public.companies%rowtype;
  v_list uuid;
  v_items jsonb;
  v_currency text;
BEGIN
  SELECT * INTO v_company FROM public.companies WHERE public_order_token = p_token;
  IF v_company.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'link', 'currency', v_currency, 'v', 3);
  END IF;

  SELECT coalesce(cs.currency, 'ج.م') INTO v_currency
    FROM public.company_settings cs WHERE cs.company_id = v_company.id LIMIT 1;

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
   WHERE p.company_id = v_company.id
     AND p.stopped_at IS NULL;

  RETURN jsonb_build_object('ok', true, 'company', coalesce(v_company.name, ''), 'items', v_items,
                            'show_prices', v_company.public_order_show_prices,
                            'currency', coalesce(v_currency, 'ج.م'), 'v', 3);
END;
$function$;
