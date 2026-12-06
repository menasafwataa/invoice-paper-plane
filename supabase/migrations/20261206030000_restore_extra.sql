-- استرجاع الجداول اللي كانت برّه النسخة الاحتياطية: شيكات، عروض أسعار، زيارات، قوائم أسعار،
-- تصنيفات، سلف، عروض ترويجية، مخازن وأرصدة. بيدمج ولا بيمسح: بيضيف اللي مش موجود ويسيب اللي عندك.
CREATE OR REPLACE FUNCTION public.restore_extra(p_data jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  t text;
  rows jsonb;
  n integer := 0;
  c integer;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL OR NOT public.is_company_admin(cid) THEN
    RAISE EXCEPTION 'only the owner or a manager can restore a backup';
  END IF;
  IF jsonb_typeof(p_data) <> 'object' THEN RAISE EXCEPTION 'invalid backup'; END IF;

  FOREACH t IN ARRAY ARRAY[
    'cheques', 'quotations', 'customer_visits', 'price_lists', 'price_list_prices',
    'product_categories', 'rep_advances', 'promotions', 'warehouses', 'product_stock', 'stock_transfers'
  ] LOOP
    CONTINUE WHEN to_regclass('public.' || t) IS NULL;
    rows := coalesce(p_data -> t, '[]'::jsonb);
    CONTINUE WHEN jsonb_typeof(rows) <> 'array' OR jsonb_array_length(rows) = 0;
    BEGIN
      -- الملكية بتتكتب من الجلسة الحالية مش من الملف، وأي صف موجود بالفعل بيتساب زي ما هو.
      EXECUTE format(
        'INSERT INTO public.%1$I SELECT r.* FROM jsonb_populate_recordset(NULL::public.%1$I, $1) r ON CONFLICT (id) DO NOTHING',
        t
      ) USING (
        SELECT coalesce(jsonb_agg(x || jsonb_build_object('user_id', uid, 'company_id', cid)), '[]'::jsonb)
        FROM jsonb_array_elements(rows) AS x
      );
      GET DIAGNOSTICS c = ROW_COUNT;
      n := n + c;
    EXCEPTION WHEN others THEN
      -- جدول عنده أعمدة إلزامية مش في النسخة: بنكمل الباقي بدل ما الاسترجاع كله يفشل.
      NULL;
    END;
  END LOOP;

  RETURN n;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.restore_extra(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_extra(jsonb) TO authenticated;
