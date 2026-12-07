-- إيقاف صنف (إيقاف صنف): الصنف ما بيتمسحش، بس بيختفي من صفحة الطلب.
--
-- العمود stopped_at: فاضي = الصنف بيتباع. فيه تاريخ = اتوقف في التاريخ ده.
-- كل فاتورة قديمة فيها اسمها وسعرها معاها، فإيقاف الصنف مش بيغيّر أي حساب قديم،
-- ورجوعه للبيع تعديل واحد على نفس الصف.
--
-- شغّله مرة واحدة في محرر SQL. آمن لو اتشغّل تاني.
--
-- ملحوظة: الدالة تحت بترجّع الترتيب الأبجدي كمان (نفس 20261207030000)، عشان لو الملفين
-- اتشغّلوا، اللي بيتنفّذ آخر هو اللي بيحدد شكل الدالة. تشغيل الملف ده لوحده كفاية.

alter table public.products add column if not exists stopped_at timestamptz;
create index if not exists products_stopped_idx on public.products(stopped_at) where stopped_at is not null;

-- كتالوج صفحة الطلب: نفس الشكل (v = 3)، بس الأصناف الموقوفة مش بتطلع للعميل خالص،
-- وترتيبها أبجدي بالاسم مع تجاهل فروق الهمزة والتاء المربوطة والألف المقصورة.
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
   WHERE p.company_id = v_company.id
     AND p.stopped_at IS NULL;

  RETURN jsonb_build_object('ok', true, 'company', coalesce(v_company.name, ''), 'items', v_items,
                            'show_prices', v_company.public_order_show_prices, 'v', 3);
END;
$$;

revoke all on function public.public_order_catalog(uuid) from public;
grant execute on function public.public_order_catalog(uuid) to anon, authenticated;
