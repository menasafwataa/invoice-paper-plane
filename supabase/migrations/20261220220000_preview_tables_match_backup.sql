-- جدول المقارنة قبل الاسترجاع لازم يشوف نفس الجداول اللي الاسترجاع بيكتبها.
--
-- `restore_backup_preview` (آخر تعريف: 20261212160000_restore_works_again.sql:291) لسه بقايمة
-- ٦ ديسمبر: ناقصة ٦ جداول الاسترجاع بقى بيكتبها فعلًا (`stock_movements` · `notifications` ·
-- `branches` · `company_settings` · `role_permissions` · `user_permissions`)، وفيه `memberships`
-- اللي مش موجود على القاعدة أصلًا (الميجريشنز بتعمل `company_members`).
--
-- الأثر: المستخدم بيقرر استرجاع مفيش رجوع فيه، والجدول اللي قدامه مش شايف حركة المخزون ولا
-- الفروع ولا الإعدادات ولا الصلاحيات (٢٠ ديسمبر ٢٠٢٦).
--
-- القايمة دي **حرف بحرف** زي `EXTRA_TABLES` في `src/lib/backup.ts`. الدالة نفسها ما اتغيّرتش
-- (نفس التوقيع ونفس الجسم) — القايمة بس.
CREATE OR REPLACE FUNCTION public.restore_backup_preview(p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  t text;
  cnt bigint;
  inc jsonb := '{}'::jsonb;
  cur jsonb := '{}'::jsonb;
  conf jsonb := '{}'::jsonb;
BEGIN
  if uid is null then raise exception 'not authenticated'; end if;
  if cid is null or not public.is_company_admin(cid) then
    raise exception 'only the owner or a manager can restore a backup';
  end if;
  if jsonb_typeof(p_data) <> 'object' then raise exception 'invalid backup'; end if;

  foreach t in array array[
    'products', 'customers', 'suppliers', 'invoices', 'invoice_items', 'payments', 'expenses',
    'quotations', 'customer_visits', 'cheques', 'price_lists', 'price_list_prices',
    'product_categories', 'rep_advances', 'promotions', 'warehouses', 'product_stock', 'stock_transfers',
    'stock_movements', 'notifications',
    'orders', 'wanted_items', 'member_targets', 'activity_log',
    'branches', 'company_settings', 'role_permissions', 'user_permissions',
    'activation_requests'
  ] loop
    inc := inc || jsonb_build_object(t, jsonb_array_length(coalesce(p_data -> t, '[]'::jsonb)));
    if to_regclass('public.' || t) is null then
      cur := cur || jsonb_build_object(t, 0);
      conf := conf || jsonb_build_object(t, 0);
    else
      if public.has_column(t, 'company_id') then
        execute format('select count(*) from public.%I where company_id = $1', t) into cnt using cid;
      else
        execute format('select count(*) from public.%I', t) into cnt;
      end if;
      cur := cur || jsonb_build_object(t, cnt);
      if public.has_column(t, 'id') then
        execute format(
          'select count(*) from jsonb_populate_recordset(null::public.%1$I, $1) r where exists (select 1 from public.%1$I x where x.id = r.id)',
          t
        ) into cnt using coalesce(p_data -> t, '[]'::jsonb);
      else
        cnt := 0;
      end if;
      conf := conf || jsonb_build_object(t, cnt);
    end if;
  end loop;

  return jsonb_build_object('incoming', inc, 'current', cur, 'confirmed', conf);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.restore_backup_preview(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_backup_preview(jsonb) TO authenticated;
