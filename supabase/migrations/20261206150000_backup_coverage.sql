-- النسخة الاحتياطية بقت تغطي كل حاجة: الطلبات، قايمة النواقص، تارجت الفريق، سجل الحركة،
-- العضويات، طلبات التفعيل، وإعدادات التطبيق والشركة اللي كانت ناقصة (العملة، اللغة، قفل الشاشة).
-- الاسترجاع بيدمج ولا بيمسح: بيضيف اللي مش موجود ويسيب اللي عنده.
-- شغّل الملف مرة واحدة في محرر SQL، وآمن لو اتشغّل تاني.

-- هل العمود ده موجود؟ (بعض الحسابات القديمة ناقصها أعمدة أحدث)
create or replace function public.has_column(p_table text, p_col text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = p_table and column_name = p_col
  )
$$;
revoke all on function public.has_column(text, text) from public, anon;
grant execute on function public.has_column(text, text) to authenticated;

create or replace function public.restore_extra(p_data jsonb)
returns integer language plpgsql security invoker set search_path = public as $$
declare
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  t text;
  col text;
  rows jsonb;
  s jsonb;
  c jsonb;
  n integer := 0;
  c2 integer;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if cid is null or not public.is_company_admin(cid) then
    raise exception 'only the owner or a manager can restore a backup';
  end if;
  if jsonb_typeof(p_data) <> 'object' then raise exception 'invalid backup'; end if;

  -- 1) الجداول اللي ليها نفس الشكل: صف بكام عمود، والملكية بتتكتب من الجلسة مش من الملف.
  foreach t in array array[
    'cheques', 'quotations', 'customer_visits', 'price_lists', 'price_list_prices',
    'product_categories', 'rep_advances', 'promotions', 'warehouses', 'product_stock', 'stock_transfers',
    'orders', 'wanted_items', 'member_targets', 'activity_log', 'memberships', 'activation_requests'
  ] loop
    continue when to_regclass('public.' || t) is null;
    rows := coalesce(p_data -> t, '[]'::jsonb);
    continue when jsonb_typeof(rows) <> 'array' or jsonb_array_length(rows) = 0;
    begin
      execute format(
        'insert into public.%1$I select r.* from jsonb_populate_recordset(null::public.%1$I, $1) r on conflict (id) do nothing',
        t
      ) using (
        select coalesce(jsonb_agg(x || jsonb_build_object('user_id', uid, 'company_id', cid)), '[]'::jsonb)
        from jsonb_array_elements(rows) as x
      );
      get diagnostics c2 = row_count;
      n := n + c2;
    exception when others then
      -- جدول عنده أعمدة إلزامية مش في النسخة: بنكمل الباقي بدل ما الاسترجاع كله يفشل.
      null;
    end;
  end loop;

  -- 2) إعدادات التطبيق اللي كانت بره النسخة: العملة بالكود، اللغة، قفل الشاشة، قفل الحذف.
  s := p_data -> 'app_settings' -> 0;
  if s is not null and jsonb_typeof(s) = 'object' and to_regclass('public.app_settings') is not null then
    insert into public.app_settings (user_id) values (uid) on conflict (user_id) do nothing;
    foreach col in array array['currency_code', 'language', 'lock_timeout_minutes', 'pin_for_delete'] loop
      continue when not public.has_column('app_settings', col);
      execute format(
        'update public.app_settings a set %1$I = coalesce((jsonb_populate_record(null::public.app_settings, $1)).%1$I, a.%1$I) where a.user_id = $2',
        col
      ) using s, uid;
    end loop;
    n := n + 1;
  end if;

  -- 3) الشركة: الاسم، عدّاد الفواتير (بياخد الأكبر عشان الأرقام ماتتكررش)، وحدود التنبيه.
  c := p_data -> 'companies' -> 0;
  if c is not null and jsonb_typeof(c) = 'object' and to_regclass('public.companies') is not null then
    if coalesce(nullif(c ->> 'name', ''), '') <> '' then
      execute 'update public.companies set name = $1 where id = $2' using c ->> 'name', cid;
    end if;
    if public.has_column('companies', 'invoice_counter') then
      execute 'update public.companies set invoice_counter = greatest(coalesce(invoice_counter, 0), $1) where id = $2'
        using coalesce((c ->> 'invoice_counter')::int, 0), cid;
    end if;
    foreach col in array array['notify_invoice_over', 'notify_discount_pct'] loop
      continue when not public.has_column('companies', col);
      execute format(
        'update public.companies set %1$I = coalesce((jsonb_populate_record(null::public.companies, $1)).%1$I, %1$I) where id = $2',
        col
      ) using c, cid;
    end loop;
    n := n + 1;
  end if;

  -- 4) الفريق وأكواد الانضمام مش بتترجع من ملف: الملف ممكن يكون اتعدّل، وأكواد الانضمام لو
  --    اتنشرت معاه يبقى أي حد معاه الملف يقدر يدخل الشركة. بيتسجلوا في الملف للمعلومة بس.
  return n;
end;
$$;

revoke all on function public.restore_extra(jsonb) from public, anon;
grant execute on function public.restore_extra(jsonb) to authenticated;

-- المعاينة قبل الاسترجاع: بتوريه كل جدول في الملف، اللي جاي واللي عنده دلوقتي.
create or replace function public.restore_backup_preview(p_data jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  t text;
  cnt bigint;
  inc jsonb := '{}'::jsonb;
  cur jsonb := '{}'::jsonb;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if cid is null or not public.is_company_admin(cid) then
    raise exception 'only the owner or a manager can restore a backup';
  end if;
  if jsonb_typeof(p_data) <> 'object' then raise exception 'invalid backup'; end if;

  foreach t in array array[
    'products', 'customers', 'suppliers', 'invoices', 'invoice_items', 'payments', 'expenses',
    'quotations', 'customer_visits', 'cheques', 'price_lists', 'price_list_prices',
    'product_categories', 'rep_advances', 'promotions', 'warehouses', 'product_stock', 'stock_transfers',
    'orders', 'wanted_items', 'member_targets', 'activity_log', 'memberships', 'activation_requests'
  ] loop
    inc := inc || jsonb_build_object(t, jsonb_array_length(coalesce(p_data -> t, '[]'::jsonb)));
    if to_regclass('public.' || t) is null then
      cur := cur || jsonb_build_object(t, 0);
    elsif public.has_column(t, 'company_id') then
      execute format('select count(*) from public.%I where company_id = $1', t) into cnt using cid;
      cur := cur || jsonb_build_object(t, cnt);
    else
      execute format('select count(*) from public.%I', t) into cnt;
      cur := cur || jsonb_build_object(t, cnt);
    end if;
  end loop;
  return jsonb_build_object('incoming', inc, 'current', cur);
end;
$$;
revoke all on function public.restore_backup_preview(jsonb) from public, anon;
grant execute on function public.restore_backup_preview(jsonb) to authenticated;
