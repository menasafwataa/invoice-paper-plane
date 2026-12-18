-- 20261219111000_delete_my_data_every_table.sql
-- ١٨ ديسمبر ٢٠٢٦ — «حذف بياناتي» بيسيب الطلبيات، والدالة بترجّع نجاح.
--
-- النسخة القديمة (`20261209120000`) كانت بتمسح **٢٩ جدول** بالقايمة والتفريع على `company_id`/
-- `user_id`. النسخة الحالية (`void`) بتسمّي **١٠ جداول** بالإيد، فالطلبيات والشيكات والتحويلات
-- وقوايم الأسعار والعروض والأصناف/الفئات والمخازن والإشعارات وسجل النشاط والزيارات **بتفضل** —
-- والواجهة بتقول «تم» لأن الـRPC مارجعتش خطأ. وعد للمستخدم ومسألة خصوصية.
--
-- الحل مش قايمة أطول مكتوبة بالإيد (بتتقادم مع كل جدول جديد زي ما حصل): **نفس قايمة الجداول
-- القديمة**، والدالة بتشوف كل جدول فيه `user_id` ولا `created_by` وتمسح صفوف المستخدم منه،
-- وبنتخطى اللي مش موجود. الأبناء قبل الآباء زي ما كانت.
CREATE OR REPLACE FUNCTION public.delete_my_data()
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  t text;
  v_tables text[] := array[
    'stock_movements',
    'import_staging',
    'invoice_saves',
    'invoice_items',
    'invoices',
    'payments',
    'expenses',
    'quotations',
    'customer_visits',
    'member_targets',
    'rep_advances',
    'cheques',
    'orders',
    'wanted_items',
    'price_list_prices',
    'price_lists',
    'stock_transfers',
    'promotions',
    'product_stock',
    'products',
    'product_categories',
    'customers',
    'suppliers',
    'warehouses',
    'notifications',
    'activation_requests',
    'activity_log',
    'install_pings',
    'user_active_session'
  ];
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('invoice_seq:' || uid::text));
  FOREACH t IN ARRAY v_tables LOOP
    CONTINUE WHEN to_regclass('public.' || t) IS NULL;
    IF EXISTS (SELECT 1 FROM information_schema.columns c
                WHERE c.table_schema = 'public' AND c.table_name = t AND c.column_name = 'user_id') THEN
      EXECUTE format('delete from public.%I where user_id = $1', t) USING uid;
    ELSIF EXISTS (SELECT 1 FROM information_schema.columns c
                   WHERE c.table_schema = 'public' AND c.table_name = t AND c.column_name = 'created_by') THEN
      EXECUTE format('delete from public.%I where created_by = $1', t) USING uid;
    END IF;
  END LOOP;
  UPDATE public.app_settings SET phone = NULL, address = NULL, invoice_footer = NULL, rep_name = NULL, rep_phone = NULL, app_pin_hash = NULL WHERE user_id = uid;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.delete_my_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_my_data() TO authenticated;
