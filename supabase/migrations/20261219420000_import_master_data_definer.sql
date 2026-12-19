-- 20261219420000_import_master_data_definer.sql
--
-- الخطوة (ب/٧) من إغلاق ثغرة التكلفة (١٩ ديسمبر ٢٠٢٦).
--
-- `import_master_data` بتقرا `products.cost_price` (بتستورد تكلفة الصنف) وشغالة `security invoker`،
-- فكانت هتقع بعد `REVOKE` على العمود (الخطوة ج) — والاستيراد من الشيت مسار مالك أساسي
-- (`src/lib/sheet/run.ts`).
--
-- الأمان متطابق: `v_company := public.my_company_id()` وكل كتابة مفلترة بيه، و`v_admin` (owner/manager)
-- هو اللي بيسمح باستيراد العملاء والموردين ورصيدهم الافتتاحي — الفحص ده جوه الدالة ومش بيتغيّر.
-- اللي اتغيّر: الهيدر (`security definer` + `search_path = public, pg_temp`) + revoke/grant.
--
-- ROLLBACK: أعِد تعريفها من `20261209120000_sync_live_functions.sql` كما هو.

CREATE OR REPLACE FUNCTION public.import_master_data(p_kind text, p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_company uuid := public.my_company_id();
  v_admin boolean := public.my_role() in ('owner', 'manager');
  v_cols text[] := '{}';
  v_elem jsonb;
  v_row jsonb;
  v_row_no integer;
  v_i integer := 0;
  v_created integer := 0;
  v_updated integer := 0;
  v_rows integer;
  v_name text;
  v_phone text;
  v_code text;
  v_address text;
  v_opening numeric;
  v_credit numeric;
  v_id uuid;
  v_key text;
  v_cat uuid;
  v_cat_name text;
  v_unit text;
  v_u2name text;
  v_sale numeric;
  v_cost numeric;
  v_qty numeric;
  v_min numeric;
  v_u2f numeric;
  v_u2p numeric;
  v_has_categories boolean := to_regclass('public.product_categories') is not null;
  v_dropped jsonb := '[]'::jsonb;
  v_ins_cols text;
  v_ins_vals text;
  v_set text;
  v_sql text;
begin
  if auth.uid() is null then
    raise exception 'لازم تسجل دخول الأول';
  end if;
  if v_company is null then
    raise exception 'الحساب ده مش مربوط بشركة';
  end if;
  if p_kind is null or p_kind not in ('customers', 'suppliers', 'products') then
    raise exception 'نوع الاستيراد غير معروف: %', coalesce(p_kind, 'فاضي');
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'مفيش صفوف في الملف';
  end if;
  if jsonb_array_length(p_rows) = 0 then
    raise exception 'مفيش صفوف في الملف';
  end if;
  if jsonb_array_length(p_rows) > 20000 then
    raise exception 'الملف فيه % صف — قسّمه على ملفين', jsonb_array_length(p_rows);
  end if;
  if p_kind in ('customers', 'suppliers') and not v_admin then
    v_dropped := to_jsonb(array['opening_balance']);
  end if;

  -- الأعمدة الموجودة فعلاً على الجدول: أي عمود ناقص بيتشال من الأمر بدل ما الاستيراد يقع.
  select coalesce(array_agg(a.attname), '{}')
    into v_cols
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = p_kind and a.attnum > 0 and not a.attisdropped;

  for v_elem in select value from jsonb_array_elements(p_rows) loop
    v_i := v_i + 1;
    if jsonb_typeof(v_elem) = 'object' and (v_elem ? 'values') then
      v_row := v_elem -> 'values';
      v_row_no := coalesce(nullif(v_elem ->> 'row', '')::integer, v_i);
    else
      v_row := v_elem;
      v_row_no := v_i;
    end if;

    begin
      if v_row is null or jsonb_typeof(v_row) <> 'object' then
        raise exception 'الصف % مش بيانات صالحة', v_row_no;
      end if;

      v_name := nullif(btrim(coalesce(v_row ->> 'name', '')), '');
      if v_name is null then
        raise exception 'الصف %: الاسم فاضي', v_row_no;
      end if;
      if char_length(v_name) > 200 then
        raise exception 'الصف %: الاسم أطول من 200 حرف', v_row_no;
      end if;

      if p_kind in ('customers', 'suppliers') then
        v_phone := nullif(btrim(coalesce(v_row ->> 'phone', '')), '');
        v_code := nullif(btrim(coalesce(v_row ->> 'code', '')), '');
        v_address := nullif(btrim(coalesce(v_row ->> 'address', '')), '');
        v_opening := public.import_num(v_row, 'opening_balance');
        v_credit := public.import_num(v_row, 'credit_limit');
        if v_phone is not null and v_phone !~ '^[+0-9 ()\-./]{6,40}$' then
          raise exception 'الصف % («%»): رقم الموبايل «%» فيه حروف', v_row_no, v_name, v_phone;
        end if;

        -- ١) الموبايل، ٢) الاسم
        v_key := public.import_phone_key(v_phone);
        v_id := null;
        if v_key is not null and 'phone' = any(v_cols) then
          execute format('select id from public.%I where company_id = $1 and public.import_phone_key(phone) = $2 order by created_at limit 1', p_kind)
            into v_id using v_company, v_key;
        end if;
        if v_id is null then
          execute format('select id from public.%I where company_id = $1 and public.import_norm(name) = public.import_norm($2) order by created_at limit 1', p_kind)
            into v_id using v_company, v_name;
        end if;

        if v_id is null then
          v_ins_cols := 'company_id, name';
          v_ins_vals := '$1, $2';
          if 'phone' = any(v_cols) then v_ins_cols := v_ins_cols || ', phone'; v_ins_vals := v_ins_vals || ', $3'; end if;
          if 'code' = any(v_cols) then v_ins_cols := v_ins_cols || ', code'; v_ins_vals := v_ins_vals || ', $4'; end if;
          if 'address' = any(v_cols) then v_ins_cols := v_ins_cols || ', address'; v_ins_vals := v_ins_vals || ', $5'; end if;
          if 'opening_balance' = any(v_cols) then v_ins_cols := v_ins_cols || ', opening_balance'; v_ins_vals := v_ins_vals || ', $6'; end if;
          if 'credit_limit' = any(v_cols) and p_kind = 'customers' then v_ins_cols := v_ins_cols || ', credit_limit'; v_ins_vals := v_ins_vals || ', $7'; end if;
          v_sql := format('insert into public.%I (%s) values (%s) returning id', p_kind, v_ins_cols, v_ins_vals);
          execute v_sql into v_id
            using v_company, v_name, v_phone, v_code, v_address,
                  case when v_admin then coalesce(v_opening, 0) else 0 end,
                  case when v_admin then greatest(coalesce(v_credit, 0), 0) else 0 end;
          v_created := v_created + 1;
        else
          -- الحقول اللي في الملف بس هي اللي بتتغير: ملف فيه أسماء وموبايلات ميمسحش أرصدة موجودة.
          v_set := 'name = $2';
          if 'phone' = any(v_cols) then v_set := v_set || ', phone = case when $3 then $4 else phone end'; end if;
          if 'code' = any(v_cols) then v_set := v_set || ', code = case when $5 then $6 else code end'; end if;
          if 'address' = any(v_cols) then v_set := v_set || ', address = case when $7 then $8 else address end'; end if;
          if 'opening_balance' = any(v_cols) then v_set := v_set || ', opening_balance = case when $9 then $10 else opening_balance end'; end if;
          if 'credit_limit' = any(v_cols) and p_kind = 'customers' then v_set := v_set || ', credit_limit = case when $11 then $12 else credit_limit end'; end if;
          v_sql := format('update public.%I set %s where id = $1 and company_id = $13', p_kind, v_set);
          execute v_sql
            using v_id, v_name,
                  (v_row ? 'phone'), v_phone,
                  (v_row ? 'code'), v_code,
                  (v_row ? 'address'), v_address,
                  (v_admin and (v_row ? 'opening_balance')), coalesce(v_opening, 0),
                  (v_admin and p_kind = 'customers' and (v_row ? 'credit_limit')), greatest(coalesce(v_credit, 0), 0),
                  v_company;
          get diagnostics v_rows = row_count;
          if v_rows = 0 then
            raise exception 'الصف % («%»): مش قادر أعدّل الحساب ده — صلاحياتك مش كفاية', v_row_no, v_name;
          end if;
          v_updated := v_updated + 1;
        end if;

      elsif p_kind = 'products' then
        v_code := nullif(btrim(coalesce(v_row ->> 'code', '')), '');
        v_unit := nullif(btrim(coalesce(v_row ->> 'unit', '')), '');
        v_u2name := nullif(btrim(coalesce(v_row ->> 'unit2_name', '')), '');
        v_sale := public.import_num(v_row, 'sale_price');
        v_cost := public.import_num(v_row, 'cost_price');
        v_qty := public.import_num(v_row, 'qty');
        v_min := public.import_num(v_row, 'min_qty');
        v_u2f := public.import_num(v_row, 'unit2_factor');
        v_u2p := public.import_num(v_row, 'unit2_price');

        -- ١) الاسم، ٢) الكود
        select id into v_id from public.products
         where company_id = v_company and public.import_norm(name) = public.import_norm(v_name)
         order by created_at limit 1;
        if v_id is null and v_code is not null and 'code' = any(v_cols) then
          select id into v_id from public.products
           where company_id = v_company and code is not null and public.import_norm(code) = public.import_norm(v_code)
           order by created_at limit 1;
        end if;

        -- القسم بالاسم، وبيتعمل لو مش موجود (لو جدول الأقسام متسجل عندك).
        v_cat := null;
        v_cat_name := nullif(btrim(coalesce(v_row ->> 'category', '')), '');
        if v_cat_name is not null and v_has_categories and 'category_id' = any(v_cols) then
          select id into v_cat from public.product_categories
           where company_id = v_company and public.import_norm(name) = public.import_norm(v_cat_name)
           limit 1;
          if v_cat is null then
            insert into public.product_categories (company_id, name) values (v_company, v_cat_name)
            returning id into v_cat;
          end if;
        end if;

        if v_id is null then
          v_ins_cols := 'company_id, name';
          v_ins_vals := '$1, $2';
          if 'code' = any(v_cols) then v_ins_cols := v_ins_cols || ', code'; v_ins_vals := v_ins_vals || ', $3'; end if;
          if 'unit' = any(v_cols) then v_ins_cols := v_ins_cols || ', unit'; v_ins_vals := v_ins_vals || ', $4'; end if;
          if 'sale_price' = any(v_cols) then v_ins_cols := v_ins_cols || ', sale_price'; v_ins_vals := v_ins_vals || ', $5'; end if;
          if 'cost_price' = any(v_cols) then v_ins_cols := v_ins_cols || ', cost_price'; v_ins_vals := v_ins_vals || ', $6'; end if;
          if 'qty' = any(v_cols) then v_ins_cols := v_ins_cols || ', qty'; v_ins_vals := v_ins_vals || ', $7'; end if;
          if 'min_qty' = any(v_cols) then v_ins_cols := v_ins_cols || ', min_qty'; v_ins_vals := v_ins_vals || ', $8'; end if;
          if 'unit2_name' = any(v_cols) then v_ins_cols := v_ins_cols || ', unit2_name'; v_ins_vals := v_ins_vals || ', $9'; end if;
          if 'unit2_factor' = any(v_cols) then v_ins_cols := v_ins_cols || ', unit2_factor'; v_ins_vals := v_ins_vals || ', $10'; end if;
          if 'unit2_price' = any(v_cols) then v_ins_cols := v_ins_cols || ', unit2_price'; v_ins_vals := v_ins_vals || ', $11'; end if;
          if 'category_id' = any(v_cols) then v_ins_cols := v_ins_cols || ', category_id'; v_ins_vals := v_ins_vals || ', $12'; end if;
          v_sql := format('insert into public.%I (%s) values (%s) returning id', p_kind, v_ins_cols, v_ins_vals);
          execute v_sql into v_id
            using v_company, v_name, v_code,
                  coalesce(v_unit, 'قطعة'),
                  coalesce(v_sale, 0),
                  coalesce(v_cost, 0),
                  coalesce(v_qty, 0),
                  coalesce(v_min, 0),
                  v_u2name,
                  nullif(v_u2f, 0),
                  v_u2p,
                  v_cat;
          v_created := v_created + 1;
        else
          if not v_admin then
            raise exception 'الصف % («%»): الصنف ده موجود بالفعل، وتعديل الأصناف للمالك أو المدير بس', v_row_no, v_name;
          end if;
          v_set := 'name = $2';
          if 'code' = any(v_cols) then v_set := v_set || ', code = case when $3 then $4 else code end'; end if;
          if 'unit' = any(v_cols) then v_set := v_set || ', unit = coalesce(nullif($6, ''''), unit)'; end if;
          if 'sale_price' = any(v_cols) then v_set := v_set || ', sale_price = case when $7 then greatest(coalesce($8, sale_price), 0) else sale_price end'; end if;
          if 'cost_price' = any(v_cols) then v_set := v_set || ', cost_price = case when $9 then greatest(coalesce($10, cost_price), 0) else cost_price end'; end if;
          if 'qty' = any(v_cols) then v_set := v_set || ', qty = case when $11 then coalesce($12, qty) else qty end'; end if;
          if 'min_qty' = any(v_cols) then v_set := v_set || ', min_qty = case when $13 then greatest(coalesce($14, min_qty), 0) else min_qty end'; end if;
          if 'unit2_name' = any(v_cols) then v_set := v_set || ', unit2_name = case when $15 then nullif($16, '''') else unit2_name end'; end if;
          if 'unit2_factor' = any(v_cols) then v_set := v_set || ', unit2_factor = case when $17 then nullif($18, 0) else unit2_factor end'; end if;
          if 'unit2_price' = any(v_cols) then v_set := v_set || ', unit2_price = case when $19 then $20 else unit2_price end'; end if;
          if 'category_id' = any(v_cols) then v_set := v_set || ', category_id = case when $21 is not null then $21 else category_id end'; end if;
          v_sql := format('update public.%I set %s where id = $1 and company_id = $22', p_kind, v_set);
          execute v_sql
            using v_id, v_name,
                  (v_row ? 'code'), v_code,
                  true, v_unit,
                  (v_row ? 'sale_price'), v_sale,
                  (v_row ? 'cost_price'), v_cost,
                  (v_row ? 'qty'), v_qty,
                  (v_row ? 'min_qty'), v_min,
                  (v_row ? 'unit2_name'), v_u2name,
                  (v_row ? 'unit2_factor'), v_u2f,
                  (v_row ? 'unit2_price'), v_u2p,
                  v_cat,
                  v_company;
          get diagnostics v_rows = row_count;
          if v_rows = 0 then
            raise exception 'الصف % («%»): مش قادر أحدّث الصنف — صلاحياتك مش كفاية', v_row_no, v_name;
          end if;
          v_updated := v_updated + 1;
        end if;
      end if;

    exception
      when unique_violation then
        raise exception 'الصف % («%»): الاسم أو الكود ده مستخدم بالفعل في حساب تاني — غيّر الاسم أو شيل الصف', v_row_no, coalesce(v_name, '');
      when invalid_text_representation or numeric_value_out_of_range then
        raise exception 'الصف % («%»): فيه رقم مش صالح', v_row_no, coalesce(v_name, '');
      when others then
        raise exception 'الصف % («%»): % [%]', v_row_no, coalesce(v_name, ''), sqlerrm, sqlstate;
    end;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'kind', p_kind,
    'created', v_created,
    'updated', v_updated,
    'rows', v_i,
    'dropped', v_dropped
  );
end;
$function$;

revoke all on function public.import_master_data(text, jsonb) from public, anon;
grant execute on function public.import_master_data(text, jsonb) to authenticated;
