-- P71 — استرجاع صلاحيات الأدوار والمستخدمين (١٩ ديسمبر ٢٠٢٦).
--
-- المشكلة: `role_permissions` و`user_permissions` بيتصدّروا في النسخة الاحتياطية (backup.ts،
-- EXTRA_TABLES) ومالهمش طريق رجوع في `restore_extra_v2`، فاسترجاع نسخة كان بيرجّع الفواتير
-- بإعدادات صلاحيات قديمة أو فاضية، والشاشة بتقول «تم» من غير ما تسمّي اللي ضاع — ومينا يعيد
-- ترتيب الصلاحيات بإيده بعد كل استرجاع. الحارس `restore-coverage.test.ts` كان أحمر بسببه.
--
-- الحل: الملف ده تعريف `restore_extra_v2` كامل من آخر تعريف في الريبو (20261218041000) + الجدولين:
--   • role_permissions: مالهاش user_id (المفتاح company_id/role/permission_key)، فدخلت القايمة
--     العامة اللي بتحطّ company_id بتاعة الحساب المسترجع.
--   • user_permissions: فيها user_id، والقايمة العامة بتحطّ user_id = المسترجع نفسه — يعني صلاحيات
--     كل المناديب تتجمّع عليه وتضيع. فليها بلوك لوحده بيحتفظ بالـuser_id من الملف.
-- نسخة قديمة مالهاش الجدولين: مفيش صفوف، مفيش فشل.
--
-- كله تعريف دالة وصلاحيات: مفيش داتا بتتغير، وآمن لو اتشغّل أكتر من مرة.
--
-- ============================================================

-- P70 — استرجاع حركة المخزون والإشعارات.
--
-- المشكلة: `stock_movements` و`notifications` بيتصدّروا في النسخة الاحتياطية (backup.ts: TABLES /
-- EXTRA_TABLES) ومالهمش أي طريق رجوع في `restore_extra_v2`، فاللي بيرجّع نسخة كان بيخسر حركة
-- المخزون والإشعارات **بسكات** — الصفوف تفضل في الملف ومحدش يقول إنها ما رجعتش.
--
-- الحل: الاتنين بيتضافوا لقايمة الجداول اللي ليها نفس الشكل في `restore_extra_v2`:
--   • stock_movements: السجل مالهوش trigger بيغيّر products.qty ولا product_stock (مذكور صريح في
--     20261214020000)، فإدخال الصفوف ما بيلمسش المخزون. `applied_at` بيرجع من الملف زي ما هو.
--   • notifications: `id` عمود bigint identity، والقايمة العامة في الدالة بتشيل الـid لو مش uuid
--     (نفس اللي اتعمل في activity_log)، فالسيرفر بيديه والصفوف ما تتصادمش.
--
-- الملف ده تعريف الدالة كامل من آخر تعريف في الريبو (20261212163000) + الاسمين في القايمة.
-- كله تعريف دالة وصلاحيات: مفيش داتا بتتغير، وآمن لو اتشغّل أكتر من مرة.
--
-- سجل الحركة (activity_log) كان بيرجع lost في كل استرجاع، والسبب:
--   cannot insert a non-DEFAULT value into column "id"
-- العمود id في activity_log رقم identity: إدخال قيمة صريحة فيه مرفوض، والأرقام عالمية فبتتصادم.
-- الدالة معاد تعريفها هنا كاملة من آخر تعريف على القاعدة (20261212140000). التغيير في الـinsert
-- العام بس: قايمة الأعمدة بتتبني من الجدول، والـid بيتشال منها لو مش uuid (رقم = السيرفر يديه).

-- استرجاع الجداول الزيادة: النسخة اللي على القاعدة + الفروع وإعدادات المحل.
--
-- ليه الملف ده بالشكل ده: الدالة اللي على قاعدة مينا **أحدث** من اللي كانت في الريبو. نسخة الريبو
-- كانت بترجع ٥ خانات وبتضيّع errors و error_reasons و details، واللي على القاعدة بترجع ٨ خانات
-- وفيها سطر details في كل حالة فشل. لو الملف القديم اتشغّل على القاعدة كان هيشيل التلاتة دول.
--
-- فالملف ده مبني من تعريف الدالة اللي على القاعدة حرفيًا (pg_get_functiondef)، وزوّد عليه حاجتين
-- مكانوش في أي دالة استرجاع أصلًا:
--   • الفروع (branches): بتتطابق بالاسم، ومفيش صف بيتكرر، وفرع رئيسي واحد على الأقل.
--   • إعدادات المحل (company_settings): بتتحط لو الحساب مالوش إعدادات؛ لو عنده، اللي عنده بيفضل.
--
-- اللي اتزوّد بيمشي بنفس عقد الدالة: applied / errors / error_reasons / details / already_there /
-- lost / reasons / applied_total. مفيش أي سلوك تاني اتغيّر.
--
-- كله تعريف دوال وصلاحيات: مفيش داتا بتتغير، وآمن لو اتشغّل أكتر من مرة.
--
-- ============================================================

CREATE OR REPLACE FUNCTION public.restore_extra_v2(p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
  -- errors = فشل حقيقي بغلطة (exception). lost = كل اللي مارجعش، سواء غلطة أو تخطي مقصود.
  -- details = صف لكل حالة: الجدول، عدد الصفوف، السبب، والنوع.
  errors jsonb := '{}'::jsonb;
  error_reasons jsonb := '{}'::jsonb;
  details jsonb := '[]'::jsonb;
  v_cols text;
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
    'product_categories', 'rep_advances', 'promotions',
    -- warehouses **مش هنا**: المخازن بتتطابق بالاسم تحت. الكتابة المباشرة كانت بتضيف «المخزن الرئيسي»
    -- تاني (الترigger بيعمله في الشركة الجديدة)، فيبقى مخزنين بنفس الاسم والمخزون بيتقسم بينهم.
    'orders', 'wanted_items', 'member_targets', 'activity_log', 'memberships', 'activation_requests',
    -- P70: الجدولين دول كانوا بيتصدّروا في النسخة ومالهمش طريق رجوع، فكانوا بيرجعوا lost بسكات.
    -- stock_movements مالهاش trigger بيلمس المخزون (شوف 20261214020000)، فهي سجل بيتكتب زي ما هو،
    -- والـapplied_at بيفضل من الملف. notifications.id عمود identity، والقايمة العامة بتشيل الـid
    -- لو مش uuid فالسيرفر بيديه.
    'stock_movements', 'notifications',
    -- P71: صلاحيات الأدوار (company_id, role, permission_key) — مالهاش user_id، فالقايمة العامة
    -- اللي بتحطّ company_id بتاعة الحساب ده بتغطيها، والـon conflict do nothing بيحمي الموجود.
    'role_permissions'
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
        details := details || jsonb_build_array(jsonb_build_object('table', t, 'rows', v_len, 'reason', 'مفيش فرع في الحساب ده، والفرع لازم عشان الصفوف تتحسب صح', 'kind', 'lost'));
        continue;
      end if;
      v_over := v_over || jsonb_build_object('branch_id', v_branch);
    end if;

    begin
      select coalesce(jsonb_agg(x || v_over), '[]'::jsonb) into v_rows from jsonb_array_elements(rows) as x;
      -- id: بناخده من الملف بس لو العمود uuid. لو رقم (activity_log.id عمود identity) بنسيبه للسيرفر،
      -- لأن الأرقام عالمية وبتتصادم مع صفوف حساب تاني، وكمان insert بقيمة صريحة فيه بيرمي
      -- «cannot insert a non-DEFAULT value into column "id"» — وده اللي كان بيمنع سجل الحركة من الرجوع.
      select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into v_cols
        from pg_attribute a
       where a.attrelid = ('public.' || t)::regclass
         and a.attnum > 0 and not a.attisdropped
         and not (a.attname = 'id' and a.atttypid <> 'uuid'::regtype);
      execute format(
        'insert into public.%1$I (%2$s) select %2$s from jsonb_populate_recordset(null::public.%1$I, $1) r on conflict do nothing',
        t, v_cols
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
      details := details || jsonb_build_array(jsonb_build_object('table', t, 'rows', v_len, 'reason', v_err, 'kind', 'error'));
      errors := errors || jsonb_build_object(t, v_len);
      error_reasons := error_reasons || jsonb_build_object(t, v_err);
    end;
  end loop;

  -- 2أ) صلاحيات المستخدمين (user_permissions): الجدول ده فيه user_id، والقايمة العامة بتحطّ
  --     user_id = المسترجع نفسه — يعني صلاحيات كل المناديب تتجمّع على صاحب الحساب وتضيع. فالسطر
  --     بيتكتب هنا لوحده: company_id بيتحول للحساب ده، وuser_id بيفضل زي ما هو في الملف (الصلاحية
  --     بتاعة عضو معيّن). الصف اللي مالوش user_id بيتخطى ومكتوب سببه بدل ما الجدول كله يفشل.
  --     نسخة قديمة مالهاش الجدول ده في الملف: مفيش صفوف، ومفيش حاجة تتسجل — ما بتفشلش.
  if to_regclass('public.user_permissions') is not null then
    rows := coalesce(p_data -> 'user_permissions', '[]'::jsonb);
    if jsonb_typeof(rows) = 'array' and jsonb_array_length(rows) > 0 then
      v_len := jsonb_array_length(rows);
      begin
        select coalesce(jsonb_agg(x || jsonb_build_object('company_id', cid)) filter (where x ? 'user_id'), '[]'::jsonb),
               count(*) filter (where not (x ? 'user_id'))
          into v_rows, v_bad
          from jsonb_array_elements(rows) as x;
        if v_bad > 0 then
          lost := lost || jsonb_build_object('user_permissions', v_bad);
          reasons := reasons || jsonb_build_object('user_permissions', 'صلاحيات ' || v_bad::text || ' صف مش مربوطة بعضو، فمينفعش ترجع');
          details := details || jsonb_build_array(jsonb_build_object('table', 'user_permissions', 'rows', v_bad, 'reason', 'صلاحيات ' || v_bad::text || ' صف مش مربوطة بعضو، فمينفعش ترجع', 'kind', 'lost'));
        end if;
        if jsonb_array_length(v_rows) > 0 then
          execute 'insert into public.user_permissions select r.* from jsonb_populate_recordset(null::public.user_permissions, $1) r on conflict do nothing'
            using v_rows;
          get diagnostics c2 = row_count;
          n := n + c2;
          applied := applied || jsonb_build_object('user_permissions', c2);
          if c2 < jsonb_array_length(v_rows) then
            already := already || jsonb_build_object('user_permissions', jsonb_array_length(v_rows) - c2);
          end if;
        end if;
      exception when others then
        v_err := sqlerrm;
        lost := lost || jsonb_build_object('user_permissions', v_len);
        reasons := reasons || jsonb_build_object('user_permissions', v_err);
        details := details || jsonb_build_array(jsonb_build_object('table', 'user_permissions', 'rows', v_len, 'reason', v_err, 'kind', 'error'));
        errors := errors || jsonb_build_object('user_permissions', v_len);
        error_reasons := error_reasons || jsonb_build_object('user_permissions', v_err);
      end;
    end if;
  end if;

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
          details := details || jsonb_build_array(jsonb_build_object('table', 'product_stock', 'rows', v_bad, 'reason', 'المخزن بتاع ' || v_bad::text || ' صنف مش موجود في الحساب ده', 'kind', 'lost'));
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
        details := details || jsonb_build_array(jsonb_build_object('table', 'product_stock', 'rows', v_len, 'reason', v_err, 'kind', 'error'));
        errors := errors || jsonb_build_object('product_stock', v_len);
        error_reasons := error_reasons || jsonb_build_object('product_stock', v_err);
      end;
    end if;
  end if;

  -- 2.5) المخازن: بتتطابق **بالاسم**، مش بالإدخال المباشر.
  --      الشركة الجديدة بتاخد «المخزن الرئيسي» من الترigger، فالإدخال المباشر كان بيضيف واحد تاني
  --      بنفس الاسم — مخزنين بنفس الاسم والمخزون بيتقسم بينهم. الموجود بنفس الاسم بيتستخدم زي ما هو،
  --      والاسم الجديد بس هو اللي بيتضاف (من غير `id` من الملف: المخزن اللي في الشركة القديمة مالوش
  --      علاقة بالمخزن اللي في الجديدة).
  if to_regclass('public.warehouses') is not null then
    rows := coalesce(p_data -> 'warehouses', '[]'::jsonb);
    if jsonb_typeof(rows) = 'array' and jsonb_array_length(rows) > 0 then
      v_len := jsonb_array_length(rows);
      begin
        with src as (
          select distinct on (btrim(w.name)) w.*
            from jsonb_populate_recordset(null::public.warehouses, rows) w
           where w.name is not null and btrim(w.name) <> ''
           order by btrim(w.name)
        ), fresh as (
          select s2.* from src s2
           where not exists (
             select 1 from public.warehouses d
              where d.company_id = cid and btrim(d.name) = btrim(s2.name))
        )
        select coalesce(jsonb_agg(to_jsonb(f) || v_over - 'id'), '[]'::jsonb)
          into v_rows
          from fresh f;

        if jsonb_array_length(v_rows) > 0 then
          select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into v_cols
            from pg_attribute a
           where a.attrelid = 'public.warehouses'::regclass
             and a.attnum > 0 and not a.attisdropped
             and a.attname <> 'id';
          execute format(
            'insert into public.warehouses (%1$s) select %1$s from jsonb_populate_recordset(null::public.warehouses, $1) r on conflict do nothing',
            v_cols
          ) using v_rows;
          get diagnostics c2 = row_count;
          n := n + c2;
          applied := applied || jsonb_build_object('warehouses', c2);
          if c2 < v_len then
            already := already || jsonb_build_object('warehouses', v_len - c2);
          end if;
        else
          already := already || jsonb_build_object('warehouses', v_len);
        end if;
      exception when others then
        v_err := sqlerrm;
        errors := errors || jsonb_build_object('warehouses', 1);
        error_reasons := error_reasons || jsonb_build_object('warehouses', v_err);
        lost := lost || jsonb_build_object('warehouses', v_len);
        reasons := reasons || jsonb_build_object('warehouses', v_err);
        details := details || jsonb_build_array(jsonb_build_object('table', 'warehouses', 'rows', v_len, 'reason', v_err, 'kind', 'error'));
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
          details := details || jsonb_build_array(jsonb_build_object('table', 'stock_transfers', 'rows', v_bad, 'reason', 'المخزن الجاي أو الرايح مش موجود في الحساب ده في ' || v_bad::text || ' تحويل', 'kind', 'lost'));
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
        details := details || jsonb_build_array(jsonb_build_object('table', 'stock_transfers', 'rows', v_len, 'reason', v_err, 'kind', 'error'));
        errors := errors || jsonb_build_object('stock_transfers', v_len);
        error_reasons := error_reasons || jsonb_build_object('stock_transfers', v_err);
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
      details := details || jsonb_build_array(jsonb_build_object('table', 'app_settings', 'rows', 1, 'reason', v_err, 'kind', 'error'));
      errors := errors || jsonb_build_object('app_settings', 1);
      error_reasons := error_reasons || jsonb_build_object('app_settings', v_err);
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
      details := details || jsonb_build_array(jsonb_build_object('table', 'companies', 'rows', 1, 'reason', v_err, 'kind', 'error'));
      errors := errors || jsonb_build_object('companies', 1);
      error_reasons := error_reasons || jsonb_build_object('companies', v_err);
    end;
  end if;

  -- 6) الفروع وإعدادات المحل: النسخة الاحتياطية بتشيلهم، ومفيش أي دالة استرجاع كانت بتلمسهم.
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
        details := details || jsonb_build_array(jsonb_build_object('table', 'branches', 'rows', v_len, 'reason', v_err, 'kind', 'error'));
        errors := errors || jsonb_build_object('branches', v_len);
        error_reasons := error_reasons || jsonb_build_object('branches', v_err);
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
        details := details || jsonb_build_array(jsonb_build_object('table', 'company_settings', 'rows', 1, 'reason', v_err, 'kind', 'error'));
        errors := errors || jsonb_build_object('company_settings', 1);
        error_reasons := error_reasons || jsonb_build_object('company_settings', v_err);
      end;
    end if;
  end if;

  return jsonb_build_object(
    'applied', applied,          -- اتسجل: اسم الجدول والعدد
    'errors', errors,            -- فشل حقيقي بغلطة: اسم الجدول والعدد
    'error_reasons', error_reasons, -- نص الغلطة لكل جدول في errors
    'details', details,          -- صف لكل حالة: الجدول + العدد + السبب + النوع
    'already_there', already,    -- كان موجود عندك بالفعل فاتخطى (مش ضياع)
    'lost', lost,                -- مارجعش: اسم الجدول والعدد
    'reasons', reasons,          -- ليه مارجعش، لكل جدول في lost
    'applied_total', n           -- نفس الرقم اللي الدالة القديمة كانت بترجعه
  );
end;
$function$;

revoke all on function public.restore_extra_v2(jsonb) from public, anon;
grant execute on function public.restore_extra_v2(jsonb) to authenticated;
