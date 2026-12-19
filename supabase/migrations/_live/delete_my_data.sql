CREATE OR REPLACE FUNCTION public.delete_my_data()
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  uid uuid := auth.uid();
  t text;
  v_rows integer;
  v_counts jsonb := '{}'::jsonb;
  v_total bigint := 0;
  v_tables text[] := array[
    'stock_movements', 'import_staging', 'invoice_saves', 'invoice_items', 'invoices',
    'payments', 'expenses', 'quotations', 'customer_visits', 'member_targets',
    'rep_advances', 'cheques', 'orders', 'wanted_items', 'price_list_prices',
    'price_lists', 'stock_transfers', 'promotions', 'product_stock', 'products',
    'product_categories', 'customers', 'suppliers', 'warehouses', 'notifications',
    'activation_requests', 'activity_log', 'install_pings', 'user_active_session' ];
begin
  if uid is null then raise exception 'not signed in'; end if;
  perform pg_advisory_xact_lock(hashtext('invoice_seq:' || uid::text));
  -- المسح الشامل المؤكَّد بيتخطى حارس الصنف الفردي (١٩ ديسمبر ٢٠٢٦).
  perform set_config('app.company_wipe', '1', true);
  foreach t in array v_tables loop
    continue when to_regclass('public.' || t) is null;
    if exists (select 1 from information_schema.columns c
                where c.table_schema = 'public' and c.table_name = t and c.column_name = 'user_id') then
      execute format('delete from public.%I where user_id = $1', t) using uid;
      get diagnostics v_rows = row_count;
    elsif exists (select 1 from information_schema.columns c
                   where c.table_schema = 'public' and c.table_name = t and c.column_name = 'created_by') then
      execute format('delete from public.%I where created_by = $1', t) using uid;
      get diagnostics v_rows = row_count;
    else
      v_rows := 0;
    end if;
    v_counts := v_counts || jsonb_build_object(t, v_rows);
    v_total := v_total + v_rows;
  end loop;
  update public.app_settings
     set phone = null, address = null, invoice_footer = null, rep_name = null, rep_phone = null, app_pin_hash = null
   where user_id = uid;
  get diagnostics v_rows = row_count;
  perform set_config('app.company_wipe', '0', true);
  return jsonb_build_object('ok', true, 'deleted', v_counts, 'settings_cleared', v_rows, 'total', v_total);
end;
$function$
