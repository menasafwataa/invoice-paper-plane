-- ============================================================
-- استرجاع النسخة: restore_extra بقى يقول كل حاجة حصلت، ومابيبلعش خطأ في صمت.
--
-- المشكلة اللي الملف ده بيصلحها:
--   الدالة القديمة كانت بتحط الصف كامل من الملف (select r.*) وبتستبدل user_id و company_id
--   و created_by بس. يعني branch_id كان بيتكتب بقيمة فرع الشركة القديمة، وهو فرع مش موجود في
--   الحساب الجديد. وكان حوالين كل جدول `exception when others then null` — أي جدول يفشل
--   (عمود إلزامي، مخزن مش موجود، مرجع مقطوع) كان بيترجع صفر صف والدالة ترجع رقم نجاح للباقي.
--   يعني المستخدم يشوف «تم الاسترجاع» والبيانات ناقصة.
--
-- اللي بقى بيحصل:
--   1) branch_id بيتستبدل مع user_id و company_id، وبس في الجداول اللي فيها العمود ده، وبفرع
--      الشركة اللي بنسترجع فيها (الرئيسي) مش الفرع النشط على الجهاز.
--   2) product_stock و stock_transfers: المخازن بتتطابق بالاسم في الشركة الجديدة. الصف اللي
--      مخزنه مش موجود بيتخطى ومكتوب سببه، مش بيرمي الجدول كله.
--   3) الخطأ بقى بيتسجل باسم الجدول ورسالته ويرجع للشاشة، مش بيتبلع.
--   4) الدالة الجديدة restore_extra_v2 بترجع jsonb فيه أربع خانات:
--        applied       اتسجل، عدد لكل جدول
--        already_there كان موجود عندك بالفعل فاتخطى (مش ضياع)
--        lost          مارجعش، عدد لكل جدول
--        reasons       ليه مارجعش، لكل جدول في lost
--      و restore_extra القديمة فضلت زي ما هي (بترجع عدد) وبتنادي الجديدة، عشان النسخ القديمة من
--      التطبيق اللي لسه على تليفونات الناس ماتبوظش.
--
-- الفروع وإعدادات المحل (branches, company_settings): كانوا في النسخة ومفيش أي دالة استرجاع
-- بتلمسهم، فالفواتير كانت بترجع من غير فرع والمحل من غير اسمه ولوجوّه. اتضافوا هنا.
--
-- مفيش داتا بتتغير لما تشغل الملف: كله تعريف دوال وصلاحيات.
-- شغّله مرة واحدة، وآمن لو اتشغّل تاني.
-- ============================================================

begin;

-- هل العمود ده موجود؟ (الدالة دي موجودة أصلاً في 20261206150000، بنعرّفها هنا كمان عشان الملف
-- يشتغل لوحده لو حد شغله على قاعدة ناقصة)
create or replace function public.has_column(p_table text, p_col text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = p_table and column_name = p_col
  )
$$;
revoke all on function public.has_column(text, text) from public, anon;
grant execute on function public.has_column(text, text) to authenticated;

create or replace function public.restore_extra_v2(p_data jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_branch uuid;
  t text;
  col text;
  rows jsonb;
  v_over jsonb;
  v_rows jsonb;
  s jsonb;
  c jsonb;
  n integer := 0;          -- العدد اللي الدالة القديمة كانت بترجعه
  c2 integer;
  v_len integer;
  v_bad integer;
  applied jsonb := '{}'::jsonb;
  already jsonb := '{}'::jsonb;
  lost jsonb := '{}'::jsonb;
  reasons jsonb := '{}'::jsonb;
  v_err text;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if cid is null or not public.is_company_admin(cid) then
    raise exception 'only the owner or a manager can restore a backup';
  end if;
  if jsonb_typeof(p_data) <> 'object' then raise exception 'invalid backup'; end if;

  -- الفرع اللي بنسترجع فيه: الرئيسي بتاع الشركة دي.
  -- مش my_branch_id()، لأن دي بتتبع الفرع النشط على الجهاز ساعة الاسترجاع.
  select b.id into v_branch
    from public.branches b
   where b.company_id = cid
   order by b.is_default desc nulls last, b.created_at, b.id
   limit 1;

  -- اللي بيتكتب في كل صف بدل اللي في الملف.
  v_over := jsonb_build_object('user_id', uid, 'company_id', cid, 'created_by', uid);

  -- 1) الجداول اللي ليها نفس الشكل.
  --    stock_transfers و product_stock مش هنا: دول محتاجين مطابقة المخازن بالاسم، وشغلهم تحت.
  foreach t in array array[
    'cheques', 'quotations', 'customer_visits', 'price_lists', 'price_list_prices',
    'product_categories', 'rep_advances', 'promotions', 'warehouses',
    'orders', 'wanted_items', 'member_targets', 'activity_log', 'memberships', 'activation_requests'
  ] loop
    continue when to_regclass('public.' || t) is null;
    rows := coalesce(p_data -> t, '[]'::jsonb);
    continue when jsonb_typeof(rows) <> 'array' or jsonb_array_length(rows) = 0;
    v_len := jsonb_array_length(rows);

    -- branch_id من الملف بيتبدل بفرع الشركة دي. لو الجدول فيه العمود ومفيش فرع، بنقولها صريحة.
    if public.has_column(t, 'branch_id') then
      if v_branch is null then
        lost := lost || jsonb_build_object(t, v_len);
        reasons := reasons || jsonb_build_object(t, 'مفيش فرع في الحساب ده، والفرع لازم عشان الصفوف تتحسب صح');
        continue;
      end if;
      v_over := v_over || jsonb_build_object('branch_id', v_branch);
    end if;

    begin
      select coalesce(jsonb_agg(x || v_over), '[]'::jsonb) into v_rows from jsonb_array_elements(rows) as x;
      execute format(
        'insert into public.%1$I select r.* from jsonb_populate_recordset(null::public.%1$I, $1) r on conflict do nothing',
        t
      ) using v_rows;
      get diagnostics c2 = row_count;
      n := n + c2;
      applied := applied || jsonb_build_object(t, c2);
      if c2 < v_len then
        already := already || jsonb_build_object(t, v_len - c2);
      end if;
    exception when others then
      v_err := sqlerrm;
      lost := lost || jsonb_build_object(t, v_len);
      reasons := reasons || jsonb_build_object(t, v_err);
    end;
  end loop;

  -- 2) الأرصدة (product_stock): المخزن بيتطابق بالاسم في الشركة الجديدة.
  --    الصف اللي مخزنه مش موجود في الحساب ده بيتخطى ومكتوب سببه، بدل ما الجدول كله يفشل.
  if to_regclass('public.product_stock') is not null then
    rows := coalesce(p_data -> 'product_stock', '[]'::jsonb);
    if jsonb_typeof(rows) = 'array' and jsonb_array_length(rows) > 0 then
      v_len := jsonb_array_length(rows);
      begin
        with src as (
          select w.id, btrim(w.name) as name
            from jsonb_populate_recordset(null::public.warehouses, coalesce(p_data -> 'warehouses', '[]'::jsonb)) w
           where w.id is not null and w.name is not null
        ), mapped as (
          select x,
                 (select d.id
                    from public.warehouses d
                    join src sw on btrim(d.name) = sw.name
                   where d.company_id = cid
                     and sw.id = (x ->> 'warehouse_id')::uuid
                   limit 1) as wid
            from jsonb_array_elements(rows) as x
        ), good as (
          select (x || v_over || jsonb_build_object('warehouse_id', wid)) as r,
                 (wid is not null) as ok
            from mapped
        )
        select coalesce(jsonb_agg(r) filter (where ok), '[]'::jsonb),
               count(*) filter (where not ok)
          into v_rows, v_bad
          from good;

        if v_bad > 0 then
          lost := lost || jsonb_build_object('product_stock', v_bad);
          reasons := reasons || jsonb_build_object('product_stock', 'المخزن بتاع ' || v_bad::text || ' صنف مش موجود في الحساب ده');
        end if;
        if jsonb_array_length(v_rows) > 0 then
          execute 'insert into public.product_stock select r.* from jsonb_populate_recordset(null::public.product_stock, $1) r on conflict do nothing'
            using v_rows;
          get diagnostics c2 = row_count;
          n := n + c2;
          applied := applied || jsonb_build_object('product_stock', c2);
          if c2 < jsonb_array_length(v_rows) then
            already := already || jsonb_build_object('product_stock', jsonb_array_length(v_rows) - c2);
          end if;
        end if;
      exception when others then
        v_err := sqlerrm;
        lost := lost || jsonb_build_object('product_stock', v_len);
        reasons := reasons || jsonb_build_object('product_stock', v_err);
      end;
    end if;
  end if;

  -- 3) التحويلات بين المخازن (stock_transfers): المخزن الجاي والرايح بيتطابقوا بالاسم.
  --    لو واحد منهم مش موجود، الصف بيتخطى ومكتوب سببه.
  if to_regclass('public.stock_transfers') is not null then
    rows := coalesce(p_data -> 'stock_transfers', '[]'::jsonb);
    if jsonb_typeof(rows) = 'array' and jsonb_array_length(rows) > 0 then
      v_len := jsonb_array_length(rows);
      begin
        with src as (
          select w.id, btrim(w.name) as name
            from jsonb_populate_recordset(null::public.warehouses, coalesce(p_data -> 'warehouses', '[]'::jsonb)) w
           where w.id is not null and w.name is not null
        ), mapped as (
          select x,
                 (select d.id from public.warehouses d join src s1 on btrim(d.name) = s1.name
                   where d.company_id = cid and s1.id = (x ->> 'from_warehouse')::uuid limit 1) as fid,
                 (select d.id from public.warehouses d join src s2 on btrim(d.name) = s2.name
                   where d.company_id = cid and s2.id = (x ->> 'to_warehouse')::uuid limit 1) as tid
            from jsonb_array_elements(rows) as x
        ), good as (
          select (x || v_over || jsonb_build_object('from_warehouse', fid, 'to_warehouse', tid)) as r,
                 (fid is not null and tid is not null) as ok
            from mapped
        )
        select coalesce(jsonb_agg(r) filter (where ok), '[]'::jsonb),
               count(*) filter (where not ok)
          into v_rows, v_bad
          from good;

        if v_bad > 0 then
          lost := lost || jsonb_build_object('stock_transfers', v_bad);
          reasons := reasons || jsonb_build_object('stock_transfers', 'المخزن الجاي أو الرايح مش موجود في الحساب ده في ' || v_bad::text || ' تحويل');
        end if;
        if jsonb_array_length(v_rows) > 0 then
          execute 'insert into public.stock_transfers select r.* from jsonb_populate_recordset(null::public.stock_transfers, $1) r on conflict do nothing'
            using v_rows;
          get diagnostics c2 = row_count;
          n := n + c2;
          applied := applied || jsonb_build_object('stock_transfers', c2);
          if c2 < jsonb_array_length(v_rows) then
            already := already || jsonb_build_object('stock_transfers', jsonb_array_length(v_rows) - c2);
          end if;
        end if;
      exception when others then
        v_err := sqlerrm;
        lost := lost || jsonb_build_object('stock_transfers', v_len);
        reasons := reasons || jsonb_build_object('stock_transfers', v_err);
      end;
    end if;
  end if;

  -- 4) إعدادات التطبيق: العملة بالكود، اللغة، قفل الشاشة، قفل الحذف.
  s := p_data -> 'app_settings' -> 0;
  if s is not null and jsonb_typeof(s) = 'object' and to_regclass('public.app_settings') is not null then
    begin
      insert into public.app_settings (user_id) values (uid) on conflict (user_id) do nothing;
      foreach col in array array['currency_code', 'language', 'lock_timeout_minutes', 'pin_for_delete'] loop
        continue when not public.has_column('app_settings', col);
        execute format(
          'update public.app_settings a set %1$I = coalesce((jsonb_populate_record(null::public.app_settings, $1)).%1$I, a.%1$I) where a.user_id = $2',
          col
        ) using s, uid;
      end loop;
      n := n + 1;
      applied := applied || jsonb_build_object('app_settings', 1);
    exception when others then
      v_err := sqlerrm;
      lost := lost || jsonb_build_object('app_settings', 1);
      reasons := reasons || jsonb_build_object('app_settings', v_err);
    end;
  end if;

  -- 5) الشركة: الاسم، عدّاد الفواتير (بياخد الأكبر عشان الأرقام ماتتكررش)، وحدود التنبيه.
  c := p_data -> 'companies' -> 0;
  if c is not null and jsonb_typeof(c) = 'object' and to_regclass('public.companies') is not null then
    begin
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
      applied := applied || jsonb_build_object('companies', 1);
    exception when others then
      v_err := sqlerrm;
      lost := lost || jsonb_build_object('companies', 1);
      reasons := reasons || jsonb_build_object('companies', v_err);
    end;
  end if;

  -- 6) الفروع وإعدادات المحل: النسخة الاحتياطية بتشيلهم، والاسترجاع كان بيتخطاهم خالص.
  --    الفاتورة اللي بترجع من غير فرع مابتظهرش في تقارير الفرع، وإعدادات المحل هي اسم المتجر
  --    والعملة واللوجو والورقة اللي بتتطبع. الفرع بيتطابق بالاسم، وإعدادات المحل بتتحط لو الحساب
  --    مالوش إعدادات — لو عنده، اللي عنده هو اللي بيفضل ومابيتقالش إنه ضاع.
  if to_regclass('public.branches') is not null then
    rows := coalesce(p_data -> 'branches', '[]'::jsonb);
    if jsonb_typeof(rows) = 'array' and jsonb_array_length(rows) > 0 then
      v_len := jsonb_array_length(rows);
      begin
        insert into public.branches (company_id, name, code, phone, address, is_default)
        select cid, btrim(b.name), b.code, b.phone, b.address, false
          from jsonb_populate_recordset(null::public.branches, rows) b
         where coalesce(btrim(b.name), '') <> ''
           and not exists (select 1 from public.branches d where d.company_id = cid and btrim(d.name) = btrim(b.name))
        on conflict do nothing;
        get diagnostics c2 = row_count;
        n := n + c2;
        applied := applied || jsonb_build_object('branches', c2);
        if c2 < v_len then
          already := already || jsonb_build_object('branches', v_len - c2);
        end if;
        -- فرع رئيسي واحد على الأقل، عشان الفواتير تلاقي فرعها.
        if not exists (select 1 from public.branches d where d.company_id = cid and d.is_default) then
          update public.branches d set is_default = true
           where d.id = (select x.id from public.branches x where x.company_id = cid order by x.created_at, x.id limit 1);
        end if;
      exception when others then
        v_err := sqlerrm;
        lost := lost || jsonb_build_object('branches', v_len);
        reasons := reasons || jsonb_build_object('branches', v_err);
      end;
    end if;
  end if;

  if to_regclass('public.company_settings') is not null then
    s := p_data -> 'company_settings' -> 0;
    if s is not null and jsonb_typeof(s) = 'object' then
      begin
        if exists (select 1 from public.company_settings cs where cs.company_id = cid) then
          already := already || jsonb_build_object('company_settings', 1);
        else
          insert into public.company_settings (company_id, store_name, phone, address, currency, currency_code, whatsapp_country_code, pricing_mode, invoice_footer, logo_path)
          select cid,
                 coalesce(nullif(btrim(t.store_name), ''), ''),
                 t.phone, t.address,
                 coalesce(nullif(btrim(t.currency), ''), 'ج.م'),
                 t.currency_code,
                 coalesce(nullif(btrim(t.whatsapp_country_code), ''), '20'),
                 case when t.pricing_mode in ('global', 'party', 'list') then t.pricing_mode else 'global' end,
                 t.invoice_footer, t.logo_path
            from jsonb_populate_record(null::public.company_settings, s) t;
          n := n + 1;
          applied := applied || jsonb_build_object('company_settings', 1);
        end if;
      exception when others then
        v_err := sqlerrm;
        lost := lost || jsonb_build_object('company_settings', 1);
        reasons := reasons || jsonb_build_object('company_settings', v_err);
      end;
    end if;
  end if;

  return jsonb_build_object(
    'applied', applied,          -- اتسجل: اسم الجدول والعدد
    'already_there', already,    -- كان موجود عندك بالفعل فاتخطى (مش ضياع)
    'lost', lost,                -- مارجعش: اسم الجدول والعدد
    'reasons', reasons,          -- ليه مارجعش، لكل جدول في lost
    'applied_total', n           -- نفس الرقم اللي الدالة القديمة كانت بترجعه
  );
end;
$$;

revoke all on function public.restore_extra_v2(jsonb) from public, anon;
grant execute on function public.restore_extra_v2(jsonb) to authenticated;

-- الدالة القديمة زي ما هي من بره: نفس الاسم، نفس المدخل، نفس نوع الرجوع (عدد).
-- بقت تنادي الجديدة، فأي نسخة قديمة من التطبيق على تليفون حد مابتتبوظش.
create or replace function public.restore_extra(p_data jsonb)
returns integer language plpgsql security invoker set search_path = public as $$
declare
  v jsonb;
begin
  v := public.restore_extra_v2(p_data);
  return coalesce((v ->> 'applied_total')::int, 0);
end;
$$;

revoke all on function public.restore_extra(jsonb) from public, anon;
grant execute on function public.restore_extra(jsonb) to authenticated;

commit;
