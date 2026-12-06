-- استيراد العملاء والموردين والأصناف من ملف Excel/CSV — في عملية واحدة على القاعدة.
-- كل الصفوف بتتسجل مرة واحدة: يا كلها بتنجح يا ولا صف بيتسجل، وأي مشكلة بترجع برقم الصف وسببه.
-- المطابقة: العميل/المورد بالموبايل الأول وبعدها بالاسم، والصنف بالاسم الأول وبعدها بالكود.
-- شغّل الملف مرة واحدة في محرر SQL، وآمن لو اتشغّل تاني.

-- توحيد الاسم للمقارنة: من غير تشكيل ولا همزات، ومسافات واحدة.
create or replace function public.import_norm(p text)
returns text
language sql
immutable
as $$
  select btrim(regexp_replace(translate(lower(coalesce(p, '')), 'أإآٱىة', 'اااايه'), '\s+', ' ', 'g'))
$$;

-- مقارنة أرقام الموبايل بآخر ٩ أرقام: 01012345678 و +201012345678 و 1012345678 نفس الرقم.
create or replace function public.import_phone_key(p text)
returns text
language sql
immutable
as $$
  select case when length(d) >= 7 then right(d, 9) end
    from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) s
$$;

revoke all on function public.import_norm(text) from public, anon;
revoke all on function public.import_phone_key(text) from public, anon;
grant execute on function public.import_norm(text) to authenticated;
grant execute on function public.import_phone_key(text) to authenticated;

create or replace function public.import_master_data(p_kind text, p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_company uuid := public.my_company_id();
  v_admin boolean := public.my_role() in ('owner', 'manager');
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
  v_id uuid;
  v_key text;
  v_cat uuid;
  v_cat_name text;
  v_has_categories boolean := to_regclass('public.product_categories') is not null;
  v_dropped jsonb := '[]'::jsonb;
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

  for v_elem in select value from jsonb_array_elements(p_rows) loop
    v_i := v_i + 1;
    -- الشاشة بتبعت كل صف مع رقمه في الملف، ورسالة الخطأ بتقول الرقم ده.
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

      -- كل رقم لازم يكون رقم: الشاشة بتبعت الأرقام كأرقام، وأي حاجة تانية بتترفض برقم الصف.
      foreach v_key in array array['opening_balance', 'credit_limit', 'sale_price', 'cost_price', 'qty', 'min_qty', 'unit2_factor', 'unit2_price'] loop
        if v_row ? v_key and jsonb_typeof(v_row -> v_key) not in ('number', 'null') then
          raise exception 'الصف % («%»): القيمة في «%» مش رقم', v_row_no, v_name, v_key;
        end if;
      end loop;

      if p_kind in ('customers', 'suppliers') then
        v_phone := nullif(btrim(coalesce(v_row ->> 'phone', '')), '');
        v_code := nullif(btrim(coalesce(v_row ->> 'code', '')), '');
        if v_phone is not null and v_phone !~ '^[+0-9 ()\-./]{6,40}$' then
          raise exception 'الصف % («%»): رقم الموبايل «%» فيه حروف', v_row_no, v_name, v_phone;
        end if;

        -- ١) الموبايل، ٢) الاسم
        v_key := public.import_phone_key(v_phone);
        v_id := null;
        if v_key is not null then
          execute format('select id from public.%I where company_id = $1 and public.import_phone_key(phone) = $2 order by created_at limit 1', p_kind)
            into v_id using v_company, v_key;
        end if;
        if v_id is null then
          execute format('select id from public.%I where company_id = $1 and public.import_norm(name) = public.import_norm($2) order by created_at limit 1', p_kind)
            into v_id using v_company, v_name;
        end if;

        if v_id is null then
          execute format('insert into public.%I (company_id, name, phone, code, address, opening_balance, credit_limit)
                          values ($1, $2, $3, $4, $5, $6, $7) returning id', p_kind)
            into v_id
            using v_company, v_name, v_phone, v_code,
                  nullif(btrim(coalesce(v_row ->> 'address', '')), ''),
                  case when v_admin then coalesce((v_row ->> 'opening_balance')::numeric, 0) else 0 end,
                  case when v_admin and p_kind = 'customers' then greatest(coalesce((v_row ->> 'credit_limit')::numeric, 0), 0) else 0 end;
          v_created := v_created + 1;
        else
          -- الحقول اللي في الملف بس هي اللي بتتغير: ملف فيه أسماء وموبايلات ميمسحش أرصدة موجودة.
          execute format('update public.%I set
               name = $2,
               phone = case when $3 then $4 else phone end,
               code = case when $5 then $6 else code end,
               address = case when $7 then $8 else address end,
               opening_balance = case when $9 then $10 else opening_balance end,
               credit_limit = case when $11 then $12 else credit_limit end
             where id = $1 and company_id = $13', p_kind)
            using v_id, v_name,
                  (v_row ? 'phone'), v_phone,
                  (v_row ? 'code'), v_code,
                  (v_row ? 'address'), nullif(btrim(coalesce(v_row ->> 'address', '')), ''),
                  (v_admin and (v_row ? 'opening_balance')), coalesce((v_row ->> 'opening_balance')::numeric, 0),
                  (v_admin and p_kind = 'customers' and (v_row ? 'credit_limit')), greatest(coalesce((v_row ->> 'credit_limit')::numeric, 0), 0),
                  v_company;
          get diagnostics v_rows = row_count;
          if v_rows = 0 then
            raise exception 'الصف % («%»): مش قادر أعدّل الحساب ده — صلاحياتك مش كفاية', v_row_no, v_name;
          end if;
          v_updated := v_updated + 1;
        end if;

      elsif p_kind = 'products' then
        v_code := nullif(btrim(coalesce(v_row ->> 'code', '')), '');

        -- ١) الاسم، ٢) الكود
        select id into v_id from public.products
         where company_id = v_company and public.import_norm(name) = public.import_norm(v_name)
         order by created_at limit 1;
        if v_id is null and v_code is not null then
          select id into v_id from public.products
           where company_id = v_company and code is not null and public.import_norm(code) = public.import_norm(v_code)
           order by created_at limit 1;
        end if;

        -- القسم بالاسم، وبيتعمل لو مش موجود (لو جدول الأقسام متسجل عندك).
        v_cat := null;
        v_cat_name := nullif(btrim(coalesce(v_row ->> 'category', '')), '');
        if v_cat_name is not null and v_has_categories then
          select id into v_cat from public.product_categories
           where company_id = v_company and public.import_norm(name) = public.import_norm(v_cat_name)
           limit 1;
          if v_cat is null then
            insert into public.product_categories (company_id, name) values (v_company, v_cat_name)
            returning id into v_cat;
          end if;
        end if;

        if v_id is null then
          insert into public.products (company_id, name, code, unit, sale_price, cost_price, qty, min_qty,
                                       unit2_name, unit2_factor, unit2_price, category_id)
          values (v_company, v_name, v_code,
                  coalesce(nullif(btrim(coalesce(v_row ->> 'unit', '')), ''), 'قطعة'),
                  coalesce((v_row ->> 'sale_price')::numeric, 0),
                  coalesce((v_row ->> 'cost_price')::numeric, 0),
                  coalesce((v_row ->> 'qty')::numeric, 0),
                  coalesce((v_row ->> 'min_qty')::numeric, 0),
                  nullif(btrim(coalesce(v_row ->> 'unit2_name', '')), ''),
                  nullif((v_row ->> 'unit2_factor')::numeric, 0),
                  (v_row ->> 'unit2_price')::numeric,
                  v_cat)
          returning id into v_id;
          v_created := v_created + 1;
        else
          if not v_admin then
            raise exception 'الصف % («%»): الصنف ده موجود بالفعل، وتعديل الأصناف للمالك أو المدير بس', v_row_no, v_name;
          end if;
          update public.products set
            name = v_name,
            code = case when v_row ? 'code' then v_code else code end,
            unit = case when nullif(btrim(coalesce(v_row ->> 'unit', '')), '') is not null then btrim(v_row ->> 'unit') else unit end,
            sale_price = case when v_row ? 'sale_price' then greatest((v_row ->> 'sale_price')::numeric, 0) else sale_price end,
            cost_price = case when v_row ? 'cost_price' then greatest((v_row ->> 'cost_price')::numeric, 0) else cost_price end,
            qty = case when v_row ? 'qty' then (v_row ->> 'qty')::numeric else qty end,
            min_qty = case when v_row ? 'min_qty' then greatest((v_row ->> 'min_qty')::numeric, 0) else min_qty end,
            unit2_name = case when v_row ? 'unit2_name' then nullif(btrim(coalesce(v_row ->> 'unit2_name', '')), '') else unit2_name end,
            unit2_factor = case when v_row ? 'unit2_factor' then nullif((v_row ->> 'unit2_factor')::numeric, 0) else unit2_factor end,
            unit2_price = case when v_row ? 'unit2_price' then (v_row ->> 'unit2_price')::numeric else unit2_price end,
            category_id = case when v_cat is not null then v_cat else category_id end
          where id = v_id and company_id = v_company;
          get diagnostics v_rows = row_count;
          if v_rows = 0 then
            raise exception 'الصف % («%»): مش قادر أحدّث الصنف — صلاحياتك مش كفاية', v_row_no, v_name;
          end if;
          v_updated := v_updated + 1;
        end if;
      end if;

    exception
      when unique_violation then
        raise exception 'الصف % («%»): الاسم ده مستخدم بالفعل في حساب تاني — غيّر الاسم أو شيل الصف', v_row_no, coalesce(v_name, '');
      when invalid_text_representation or numeric_value_out_of_range then
        raise exception 'الصف % («%»): فيه رقم مش صالح', v_row_no, coalesce(v_name, '');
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
$$;

comment on function public.import_master_data(text, jsonb) is
  'استيراد عملاء/موردين/أصناف من ملف Excel أو CSV في عملية واحدة: يا كله يا ولا صف.';

revoke all on function public.import_master_data(text, jsonb) from public, anon;
grant execute on function public.import_master_data(text, jsonb) to authenticated;
