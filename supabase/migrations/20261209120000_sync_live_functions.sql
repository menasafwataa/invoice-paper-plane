-- Repo sync: the live database holds these function bodies, changed directly on it, that no earlier
-- migration here contains. The bodies below are copied from the live database (pg_get_functiondef,
-- read 9 Dec 2026) exactly as they are, so a fresh database ends with what the live one has.
-- Running it on the live database replaces each function with its own current body (no change).
-- Not captured: the live execute grants (the bottom of the file applies the repo's usual rule to the
-- seven live-only functions: closed to the public, open to signed-in users only for the two the app
-- calls) and any trigger that calls them.
-- home_summary and party_balances_full count opening balances for everyone, on purpose (Mena, 9 Dec).

-- Column the live transfer_stock_once relies on.
ALTER TABLE public.stock_transfers ADD COLUMN IF NOT EXISTS request_id uuid;


-- ===== Changed live, newer than the repo =====

-- _log_activity()
CREATE OR REPLACE FUNCTION public._log_activity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_action text := case tg_op when 'INSERT' then 'create' when 'UPDATE' then 'update' else 'delete' end;
  v_label text;
  v_company uuid;
  v_note text := nullif(current_setting('app.activity_note', true), '');
begin
  if tg_op = 'DELETE' then
    v_company := old.company_id;
    v_label := coalesce(old.id::text, '');
  else
    v_company := new.company_id;
    v_label := coalesce(new.id::text, '');
  end if;
  insert into public.activity_log (company_id, actor, action, entity, entity_label, note)
  values (v_company, auth.uid(), v_action, tg_table_name, v_label, v_note);
  return coalesce(new, old);
end;
$function$;

-- _name_key(t text)
CREATE OR REPLACE FUNCTION public._name_key(t text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select lower(btrim(regexp_replace(translate(coalesce(t, ''), 'أإآٱةىـ', 'ااااهي'), '\s+', ' ', 'g')))
$function$;

-- customer_credit_status(p_customer uuid)
CREATE OR REPLACE FUNCTION public.customer_credit_status(p_customer uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  cid uuid := public.my_company_id();
  v_limit numeric;
  v_open numeric;
  v_bal numeric;
BEGIN
  IF auth.uid() IS NULL OR cid IS NULL THEN RETURN NULL; END IF;
  SELECT c.credit_limit, c.opening_balance INTO v_limit, v_open
  FROM public.customers c WHERE c.id = p_customer AND c.company_id = cid;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT coalesce(sum(CASE
      WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN i.total - i.paid_amount
      WHEN i.invoice_type = 'sale_return' THEN -i.total
      ELSE 0 END), 0)
  INTO v_bal
  FROM public.invoices i WHERE i.company_id = cid AND i.party_id = p_customer;
  v_bal := v_bal + v_open - coalesce((SELECT sum(p.amount) FROM public.payments p
    WHERE p.company_id = cid AND p.party_type = 'customer' AND p.party_id = p_customer), 0);
  RETURN json_build_object('credit_limit', v_limit, 'balance', round(v_bal, 2));
END;
$function$;

-- delete_invoice(p_id uuid)
CREATE OR REPLACE FUNCTION public.delete_invoice(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  cid uuid := public.my_company_id();
  v_inv public.invoices;
  v_sign integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_id AND company_id = cid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice not found'; END IF;
  IF v_inv.stock_applied THEN
    PERFORM public._reverse_invoice_stock(p_id);
  END IF;
  DELETE FROM public.invoices WHERE id = p_id AND company_id = cid;
END;
$function$;

-- The live delete_my_data() returns jsonb, the repo's returned void; a function cannot change its
-- return type in place, so an older one is dropped first (on live it already returns jsonb: no-op).
DO $$
BEGIN
  IF to_regprocedure('public.delete_my_data()') IS NOT NULL
     AND pg_get_function_result('public.delete_my_data()'::regprocedure) <> 'jsonb' THEN
    DROP FUNCTION public.delete_my_data();
  END IF;
END $$;
-- delete_my_data()
CREATE OR REPLACE FUNCTION public.delete_my_data()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_role text;
  v_members int;
  t text;
  n bigint;
  total bigint := 0;
  pass int;
  out jsonb := '{}'::jsonb;
  v_done text[] := array[]::text[];
  v_tables text[] := array[
    -- الأبناء قبل الآباء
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
begin
  if uid is null then raise exception 'مش مسجل دخول — اعمل تسجيل خروج ودخول وحاول تاني'; end if;
  if cid is null then raise exception 'مفيش شركة مربوطة بالحساب ده'; end if;

  select m.role into v_role from public.company_members m
   where m.company_id = cid and m.user_id = uid;
  if v_role is distinct from 'owner' then
    raise exception 'الحذف متاح لصاحب الحساب (owner) بس، وصلاحيتك الحالية: %', coalesce(v_role, 'مش عضو');
  end if;

  select count(*) into v_members from public.company_members
   where company_id = cid and user_id <> uid;

  perform pg_advisory_xact_lock(hashtext('invoice_seq:' || cid::text));

  -- دورتين: لو جدول ابن مش في القايمة عطّل جدول أب، الدورة التانية بتحاول تاني
  -- بعد ما باقي الجداول نزلت.
  for pass in 1..2 loop
    foreach t in array v_tables loop
      continue when t = any(v_done);
      continue when to_regclass('public.' || t) is null;
      begin
        if exists (select 1 from information_schema.columns c
                    where c.table_schema = 'public' and c.table_name = t and c.column_name = 'company_id') then
          execute format('delete from public.%I where company_id = $1', t) using cid;
        elsif exists (select 1 from information_schema.columns c
                       where c.table_schema = 'public' and c.table_name = t and c.column_name = 'user_id') then
          execute format('delete from public.%I where user_id = $1', t) using uid;
        else
          continue;
        end if;
        get diagnostics n = row_count;
        out := out || jsonb_build_object(t, n);
        total := total + n;
        v_done := v_done || t;
      exception when others then
        if pass = 2 then
          out := out || jsonb_build_object(t, 'خطأ: ' || sqlerrm);
        end if;
      end;
    end loop;
  end loop;

  -- عدّاد الفواتير يرجع من الأول، والإعدادات الشخصية تتفضى (الصف نفسه بيفضل).
  begin
    update public.companies set invoice_counter = 0 where id = cid;
  exception when others then null;
  end;

  begin
    update public.app_settings s set
      phone = null, address = null, invoice_footer = null,
      rep_name = null, rep_phone = null, app_pin_hash = null
    where s.user_id = uid;
  exception when others then
    null;
  end;

  -- التحقق: لو حاجة من الأساسيات فضلت، بنقولها بالاسم بدل ما نسيبها نص مسوحة.
  if exists (select 1 from public.invoices   where company_id = cid)
     or exists (select 1 from public.invoice_items where company_id = cid)
     or exists (select 1 from public.customers  where company_id = cid)
     or exists (select 1 from public.suppliers  where company_id = cid)
     or exists (select 1 from public.products   where company_id = cid) then
    raise exception 'لم يتم مسح كل البيانات — التفاصيل: %', out::text;
  end if;

  out := out || jsonb_build_object('total', total);
  out := out || jsonb_build_object('other_members_kept', v_members);
  return out;
end;
$function$;

-- fill_missing_line_costs(p_company uuid)
CREATE OR REPLACE FUNCTION public.fill_missing_line_costs(p_company uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  cid uuid := coalesce(p_company, public.my_company_id());
  every_company boolean := false;
  n integer := 0;
  m integer := 0;
BEGIN
  IF cid IS NULL THEN
    IF auth.uid() IS NULL THEN every_company := true; ELSE RETURN 0; END IF;
  END IF;

  WITH last_cost AS (
    SELECT DISTINCT ON (pi.company_id, pc.product_id)
           pi.company_id, pc.product_id,
           coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) AS cost
    FROM public.invoice_items pc
    JOIN public.invoices pi ON pi.id = pc.invoice_id
    WHERE pi.invoice_type = 'purchase'
      AND pc.product_id IS NOT NULL
      AND coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
      AND (every_company OR pi.company_id = cid)
    ORDER BY pi.company_id, pc.product_id, pi.created_at DESC, pc.id DESC
  )
  UPDATE public.invoice_items ii
  SET unit_cost = round(lc.cost * greatest(coalesce(ii.unit_factor, 1), 1), 4)
  FROM public.invoices si, last_cost lc
  WHERE si.id = ii.invoice_id
    AND si.invoice_type IN ('cash_sale', 'credit_sale')
    AND coalesce(ii.unit_cost, 0) = 0
    AND ii.product_id = lc.product_id
    AND si.company_id IS NOT DISTINCT FROM lc.company_id;
  GET DIAGNOSTICS n = ROW_COUNT;

  UPDATE public.invoice_items ii
  SET unit_cost = round(p.cost_price * greatest(coalesce(ii.unit_factor, 1), 1), 4)
  FROM public.invoices si, public.products p
  WHERE si.id = ii.invoice_id
    AND si.invoice_type IN ('cash_sale', 'credit_sale')
    AND coalesce(ii.unit_cost, 0) = 0
    AND ii.product_id = p.id
    AND coalesce(p.cost_price, 0) > 0
    AND (every_company OR si.company_id = cid);
  GET DIAGNOSTICS m = ROW_COUNT;

  RETURN n + m;
END;
$function$;

-- guard_customer_money_fields()
CREATE OR REPLACE FUNCTION public.guard_customer_money_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.is_company_admin(NEW.company_id) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.opening_balance := 0;
    NEW.credit_limit := 0;
  ELSE
    NEW.opening_balance := OLD.opening_balance;
    NEW.credit_limit := OLD.credit_limit;
  END IF;
  RETURN NEW;
END;
$function$;

-- home_summary()
CREATE OR REPLACE FUNCTION public.home_summary()
 RETURNS json
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  tz text := public.company_tz();
  v_today numeric := 0;
  v_month numeric := 0;
  v_receivable numeric := 0;
  v_payable numeric := 0;
BEGIN
  IF uid IS NULL OR cid IS NULL THEN
    RETURN json_build_object('today_sales', 0, 'month_sales', 0, 'receivable', 0, 'payable', 0);
  END IF;
  SELECT coalesce(sum(i.total), 0) INTO v_today
  FROM public.invoices i
  WHERE i.company_id = cid AND i.invoice_type IN ('cash_sale', 'credit_sale')
    AND (i.created_at AT TIME ZONE tz) >= date_trunc('day', now() AT TIME ZONE tz);
  SELECT coalesce(sum(i.total), 0) INTO v_month
  FROM public.invoices i
  WHERE i.company_id = cid AND i.invoice_type IN ('cash_sale', 'credit_sale')
    AND (i.created_at AT TIME ZONE tz) >= date_trunc('month', now() AT TIME ZONE tz);
  SELECT coalesce(sum(CASE
      WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN i.total - i.paid_amount
      WHEN i.invoice_type = 'sale_return' THEN -i.total
      ELSE 0 END), 0)
  INTO v_receivable
  FROM public.invoices i WHERE i.company_id = cid;
  SELECT v_receivable - coalesce((SELECT sum(p.amount) FROM public.payments p WHERE p.company_id = cid AND p.party_type = 'customer'), 0)
    + coalesce((SELECT sum(c.opening_balance) FROM public.customers c WHERE c.company_id = cid), 0)
  INTO v_receivable;
  SELECT coalesce(sum(CASE
      WHEN i.invoice_type = 'purchase' THEN i.total - i.paid_amount
      WHEN i.invoice_type = 'purchase_return' THEN -i.total
      ELSE 0 END), 0)
  INTO v_payable
  FROM public.invoices i WHERE i.company_id = cid;
  SELECT v_payable - coalesce((SELECT sum(p.amount) FROM public.payments p WHERE p.company_id = cid AND p.party_type = 'supplier'), 0)
    + coalesce((SELECT sum(s.opening_balance) FROM public.suppliers s WHERE s.company_id = cid), 0)
  INTO v_payable;
  RETURN json_build_object(
    'today_sales', round(v_today, 2),
    'month_sales', round(v_month, 2),
    'receivable', round(v_receivable, 2),
    'payable', round(v_payable, 2)
  );
END;
$function$;

-- import_master_data(p_kind text, p_rows jsonb)
CREATE OR REPLACE FUNCTION public.import_master_data(p_kind text, p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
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

-- party_balances()
CREATE OR REPLACE FUNCTION public.party_balances()
 RETURNS TABLE(party_type text, party_id uuid, balance numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH cid AS (SELECT public.my_company_id() AS id),
  deltas AS (
    SELECT CASE WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN 'customer' ELSE 'supplier' END AS ptype,
           i.party_id AS pid,
           CASE
             WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN i.total - i.paid_amount
             WHEN i.invoice_type = 'sale_return' THEN -i.total
             WHEN i.invoice_type = 'purchase' THEN i.total - i.paid_amount
             WHEN i.invoice_type = 'purchase_return' THEN -i.total
             ELSE 0
           END AS delta
    FROM public.invoices i, cid
    WHERE i.company_id = cid.id
      AND i.party_id IS NOT NULL
      AND i.invoice_type IN ('credit_sale', 'cash_sale', 'sale_return', 'purchase', 'purchase_return')
    UNION ALL
    SELECT p.party_type, p.party_id, -p.amount
    FROM public.payments p, cid
    WHERE p.company_id = cid.id AND p.party_id IS NOT NULL
  )
  SELECT d.ptype, d.pid, round(sum(d.delta), 2)
  FROM deltas d
  GROUP BY d.ptype, d.pid;
$function$;

-- party_balances_full()
CREATE OR REPLACE FUNCTION public.party_balances_full()
 RETURNS TABLE(party_type text, party_id uuid, balance numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with co as (select public.my_company_id() as id),
  deltas as (
    -- مرتجع البيع بيخص العميل، مش المورد. الدالة القديمة كانت بتحطه على المورد.
    select case when i.invoice_type in ('credit_sale', 'cash_sale', 'sale_return') then 'customer' else 'supplier' end as ptype,
           i.party_id as pid,
           case
             when i.invoice_type in ('credit_sale', 'cash_sale') then i.total - i.paid_amount
             when i.invoice_type = 'sale_return' then -i.total
             when i.invoice_type = 'purchase' then i.total - i.paid_amount
             when i.invoice_type = 'purchase_return' then -i.total
             else 0
           end as delta
    from public.invoices i, co
    where i.company_id = co.id
      and i.party_id is not null
      and i.invoice_type in ('credit_sale', 'cash_sale', 'sale_return', 'purchase', 'purchase_return')
    union all
    select p.party_type, p.party_id, -p.amount
    from public.payments p, co
    where p.company_id = co.id and p.party_id is not null
  ),
  sums as (
    select d.ptype, d.pid, round(sum(d.delta), 2) as amount
    from deltas d
    group by 1, 2
  ),
  -- كل طرف، حتى اللي ملوش أي حركة: صف بصفر أوضح من صف ناقص.
  opening as (
    select 'customer'::text as ptype, c.id as pid, coalesce(c.opening_balance, 0) as amount
    from public.customers c, co
    where c.company_id = co.id
    union all
    select 'supplier', s.id, coalesce(s.opening_balance, 0)
    from public.suppliers s, co
    where s.company_id = co.id
  ),
  parties as (
    select ptype, pid from opening
    union
    select ptype, pid from sums
  )
  select p.ptype,
         p.pid,
         round(coalesce(o.amount, 0) + coalesce(s.amount, 0), 2)
  from parties p
  left join opening o on o.ptype = p.ptype and o.pid = p.pid
  left join sums s on s.ptype = p.ptype and s.pid = p.pid;
$function$;

-- restore_extra(p_data jsonb)
CREATE OR REPLACE FUNCTION public.restore_extra(p_data jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
        select coalesce(jsonb_agg(x || jsonb_build_object('user_id', uid, 'company_id', cid, 'created_by', uid)), '[]'::jsonb)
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
$function$;

-- save_invoice_once(p_client_id text, p_invoice jsonb, p_items jsonb, p_payment jsonb)
CREATE OR REPLACE FUNCTION public.save_invoice_once(p_client_id text, p_invoice jsonb, p_items jsonb, p_payment jsonb DEFAULT NULL::jsonb)
 RETURNS invoices
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_id uuid;
  v_inv public.invoices;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  IF p_client_id IS NULL OR btrim(p_client_id) = '' THEN
    v_inv := public.save_invoice(p_invoice, p_items);
    IF NULLIF(btrim(coalesce(p_invoice->>'number', '')), '') IS NOT NULL THEN
      PERFORM public._claim_device_number(v_inv.id, btrim(p_invoice->>'number'));
      SELECT * INTO v_inv FROM public.invoices WHERE id = v_inv.id;
    END IF;
    RETURN v_inv;
  END IF;

  INSERT INTO public.invoice_saves (company_id, client_id, created_by)
  VALUES (cid, p_client_id, uid)
  ON CONFLICT (company_id, client_id) DO NOTHING
  RETURNING invoice_id INTO v_id;

  IF NOT FOUND THEN
    SELECT i.* INTO v_inv
    FROM public.invoices i
    JOIN public.invoice_saves s ON s.invoice_id = i.id
    WHERE s.company_id = cid AND s.client_id = p_client_id;
    IF FOUND THEN RETURN v_inv; END IF;
    IF EXISTS (SELECT 1 FROM public.invoice_saves s
               WHERE s.company_id = cid AND s.client_id = p_client_id
                 AND s.invoice_id IS NOT NULL) THEN
      RAISE EXCEPTION 'INVOICE_DELETED: %', p_client_id USING ERRCODE = 'IN001';
    END IF;
    UPDATE public.invoice_saves SET created_by = uid, created_at = now()
    WHERE company_id = cid AND client_id = p_client_id;
  END IF;

  v_inv := public.save_invoice(p_invoice, p_items);
  IF NULLIF(btrim(coalesce(p_invoice->>'number', '')), '') IS NOT NULL THEN
    PERFORM public._claim_device_number(v_inv.id, btrim(p_invoice->>'number'));
    SELECT * INTO v_inv FROM public.invoices WHERE id = v_inv.id;
  END IF;
  UPDATE public.invoice_saves SET invoice_id = v_inv.id WHERE company_id = cid AND client_id = p_client_id;

  IF p_payment IS NOT NULL AND jsonb_typeof(p_payment) = 'object' THEN
    INSERT INTO public.payments (user_id, company_id, created_by, party_type, party_id, party_name, amount, notes, method, reference)
    VALUES (uid, cid, uid,
      CASE WHEN p_payment->>'party_type' IN ('customer','supplier') THEN p_payment->>'party_type' ELSE 'customer' END,
      NULLIF(p_payment->>'party_id','')::uuid,
      NULLIF(btrim(coalesce(p_payment->>'party_name','')), ''),
      coalesce((p_payment->>'amount')::numeric, 0),
      p_payment->>'notes', p_payment->>'method', p_payment->>'reference');
  END IF;

  RETURN v_inv;
END;
$function$;


-- ===== Live only, no source in the repo =====

-- _claim_device_number(p_invoice uuid, p_number text)
CREATE OR REPLACE FUNCTION public._claim_device_number(p_invoice uuid, p_number text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_type text;
  v_rep text;
  v_prefix text;
  v_tail text;
  v_seq integer;
BEGIN
  IF uid IS NULL OR cid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  SELECT invoice_type INTO v_type FROM public.invoices WHERE id = p_invoice AND company_id = cid AND created_by = uid;
  IF v_type IS NULL THEN RAISE EXCEPTION 'invoice not found'; END IF;
  -- The same prefix save_invoice would have written: the member's rep code (a uuid, and the owner has
  -- none) then the type prefix. Anything else is not this user's number.
  SELECT rep_code INTO v_rep FROM public.company_members WHERE company_id = cid AND user_id = uid;
  v_prefix := coalesce(v_rep || '-', '') ||
    CASE v_type WHEN 'cash_sale' THEN 'CS' WHEN 'credit_sale' THEN 'CR' WHEN 'purchase' THEN 'PU' WHEN 'sale_return' THEN 'SR' ELSE 'PR' END || '-';
  IF p_number IS NULL OR left(p_number, length(v_prefix)) <> v_prefix THEN
    RAISE EXCEPTION 'invalid invoice number';
  END IF;
  v_tail := substr(p_number, length(v_prefix) + 1);
  IF v_tail !~ '^[0-9]{5,9}$' THEN RAISE EXCEPTION 'invalid invoice number'; END IF;
  v_seq := v_tail::integer;
  IF NOT EXISTS (
    SELECT 1 FROM public.invoice_number_blocks b
    WHERE b.company_id = cid AND b.user_id = uid AND v_seq BETWEEN b.first_seq AND b.last_seq
  ) THEN
    RAISE EXCEPTION 'invoice number is not in your reserved range';
  END IF;
  -- A real duplicate hits invoices_company_number (unique) and raises 23505: refused, nothing saved.
  UPDATE public.invoices SET number = p_number WHERE id = p_invoice AND number IS DISTINCT FROM p_number;
END;
$function$;

-- _order_number()
CREATE OR REPLACE FUNCTION public._order_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v integer;
BEGIN
  IF NEW.number IS NULL OR btrim(NEW.number) = '' THEN
    v := public._next_order_seq(NEW.company_id);
    NEW.number := lpad(v::text, greatest(5, length(v::text)), '0');
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

-- fill_missing_line_costs_pass(p_limit integer, p_do_last boolean)
CREATE OR REPLACE FUNCTION public.fill_missing_line_costs_pass(p_limit integer DEFAULT 5000, p_do_last boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  cid uuid := public.my_company_id();
  ids uuid[];
  n_before integer := 0;
  n_card integer := 0;
  n_last integer := 0;
  left_over integer := 0;
  unfillable integer := 0;
begin
  if cid is null then
    return jsonb_build_object('fixed_purchase_before', 0, 'fixed_card', 0, 'fixed_last_purchase', 0, 'remaining', 0, 'stuck', 0);
  end if;
  if p_limit is null or p_limit < 1 then p_limit := 5000; end if;

  -- ١) فاتورة شراء للصنف بتاريخ أقدم من البيع.
  select array_agg(x.id) into ids from (
    select ii.id
    from public.invoice_items ii
    join public.invoices si on si.id = ii.invoice_id
    where si.company_id = cid
      and si.invoice_type in ('cash_sale', 'credit_sale')
      and coalesce(ii.unit_cost, 0) = 0
      and ii.product_id is not null
      and exists (
        select 1
        from public.invoice_items pc
        join public.invoices pi on pi.id = pc.invoice_id
        where pi.invoice_type = 'purchase'
          and pi.company_id = cid
          and pc.product_id = ii.product_id
          and pi.created_at < si.created_at
          and coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
      )
    order by ii.created_at, ii.id
    limit p_limit
  ) x;

  if ids is not null then
    update public.invoice_items ii
    set unit_cost = c.cost
    from (
      select x.id,
             (
               select round(
                        coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) / greatest(coalesce(pc.unit_factor, 1), 1) * greatest(coalesce(x.unit_factor, 1), 1),
                        4
                      )
               from public.invoice_items pc
               join public.invoices pi on pi.id = pc.invoice_id
               where pi.invoice_type = 'purchase'
                 and pi.company_id = cid
                 and pc.product_id = x.product_id
                 and pi.created_at < x.sale_at
                 and coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
               order by pi.created_at desc, pc.id desc
               limit 1
             ) as cost
      from (
        select ii2.id, ii2.product_id, ii2.unit_factor, si2.created_at as sale_at
        from public.invoice_items ii2
        join public.invoices si2 on si2.id = ii2.invoice_id
        where ii2.id = any(ids)
      ) x
    ) c
    where ii.id = c.id
      and c.cost is not null
      and coalesce(ii.unit_cost, 0) = 0;
    get diagnostics n_before = row_count;
  end if;

  -- ٢) مفيش فاتورة أقدم: سعر كارت الصنف.
  select array_agg(x.id) into ids from (
    select ii.id
    from public.invoice_items ii
    join public.invoices si on si.id = ii.invoice_id
    join public.products pr on pr.id = ii.product_id
    where si.company_id = cid
      and si.invoice_type in ('cash_sale', 'credit_sale')
      and coalesce(ii.unit_cost, 0) = 0
      and ii.product_id is not null
      and coalesce(pr.cost_price, 0) > 0
      and not exists (
        select 1
        from public.invoice_items pc
        join public.invoices pi on pi.id = pc.invoice_id
        where pi.invoice_type = 'purchase'
          and pi.company_id = cid
          and pc.product_id = ii.product_id
          and pi.created_at < si.created_at
          and coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
      )
    order by ii.created_at, ii.id
    limit p_limit
  ) x;

  if ids is not null then
    update public.invoice_items ii
    set unit_cost = round((coalesce(pr.cost_price, 0) * greatest(coalesce(ii.unit_factor, 1), 1))::numeric, 4)
    from public.products pr
    where ii.id = any(ids)
      and pr.id = ii.product_id
      and coalesce(ii.unit_cost, 0) = 0
      and coalesce(pr.cost_price, 0) > 0;
    get diagnostics n_card = row_count;
  end if;

  -- ٣) لسه من غير تكلفة: آخر سعر شراء للصنف من أي فاتورة شراء (الأحدث تاريخًا)، × معامل الوحدة.
  -- متوقفة لحد ما صاحب الحساب يوافق على كتابة سعر شراء تاريخه بعد البيع.
  if coalesce(p_do_last, false) then
  select array_agg(x.id) into ids from (
    select ii.id
    from public.invoice_items ii
    join public.invoices si on si.id = ii.invoice_id
    where si.company_id = cid
      and si.invoice_type in ('cash_sale', 'credit_sale')
      and coalesce(ii.unit_cost, 0) = 0
      and ii.product_id is not null
      and exists (
        select 1
        from public.invoice_items pc
        join public.invoices pi on pi.id = pc.invoice_id
        where pi.invoice_type = 'purchase'
          and pi.company_id = cid
          and pc.product_id = ii.product_id
          and coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
      )
    order by ii.created_at, ii.id
    limit p_limit
  ) x;

  if ids is not null then
    update public.invoice_items ii
    set unit_cost = c.cost
    from (
      select x.id,
             (
               select round(
                        coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) / greatest(coalesce(pc.unit_factor, 1), 1) * greatest(coalesce(x.unit_factor, 1), 1),
                        4
                      )
               from public.invoice_items pc
               join public.invoices pi on pi.id = pc.invoice_id
               where pi.invoice_type = 'purchase'
                 and pi.company_id = cid
                 and pc.product_id = x.product_id
                 and coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
               order by pi.created_at desc, pc.id desc
               limit 1
             ) as cost
      from (
        select ii2.id, ii2.product_id, ii2.unit_factor
        from public.invoice_items ii2
        where ii2.id = any(ids)
      ) x
    ) c
    where ii.id = c.id
      and c.cost is not null
      and coalesce(ii.unit_cost, 0) = 0;
    get diagnostics n_last = row_count;
  end if;
  end if;

  -- اللي فاضل بعد التلات خطوات، ومنهم اللي مالهوش أي سعر خالص.
  select count(*),
         count(*) filter (
           where coalesce(pr.cost_price, 0) <= 0
             and not exists (
               select 1
               from public.invoice_items pc
               join public.invoices pi on pi.id = pc.invoice_id
               where pi.invoice_type = 'purchase'
                 and pi.company_id = cid
                 and pc.product_id = ii.product_id
                 and coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
             )
         )
    into left_over, unfillable
  from public.invoice_items ii
  join public.invoices si on si.id = ii.invoice_id
  left join public.products pr on pr.id = ii.product_id
  where si.company_id = cid
    and si.invoice_type in ('cash_sale', 'credit_sale')
    and coalesce(ii.unit_cost, 0) = 0;

  return jsonb_build_object(
    'fixed_purchase_before', n_before,
    'fixed_card', n_card,
    'fixed_last_purchase', n_last,
    'remaining', left_over,
    'stuck', unfillable
  );
end;
$function$;

-- import_num(p_row jsonb, p_key text)
CREATE OR REPLACE FUNCTION public.import_num(p_row jsonb, p_key text)
 RETURNS numeric
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
declare
  v_txt text;
begin
  if p_row is null or not (p_row ? p_key) then return null; end if;
  if jsonb_typeof(p_row -> p_key) = 'null' then return null; end if;
  if jsonb_typeof(p_row -> p_key) = 'number' then return (p_row ->> p_key)::numeric; end if;
  v_txt := translate(p_row ->> p_key, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٬,', '01234567890123456789');
  v_txt := replace(replace(replace(v_txt, '٫', '.'), ' ', ''), ' ', '');
  if v_txt = '' or v_txt = '-' then return null; end if;
  if v_txt !~ '^[-+]?[0-9]*\.?[0-9]+$' then
    raise exception 'القيمة في «%» مش رقم: %', p_key, p_row ->> p_key;
  end if;
  return v_txt::numeric;
end;
$function$;

-- legacy_commit_by_hand(p_step text, p_seq_from integer, p_seq_to integer)
CREATE OR REPLACE FUNCTION public.legacy_commit_by_hand(p_step text DEFAULT 'all'::text, p_seq_from integer DEFAULT 0, p_seq_to integer DEFAULT 2147483647)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
 SET statement_timeout TO '10min'
AS $function$
declare
  v_batch uuid;
  v_uid uuid;
  v_company uuid;
  v_before jsonb;
  v_all boolean := (p_step = 'all');
  v_zero_c integer := 0;
  v_zero_s integer := 0;
  v_products integer := 0;
  v_customers integer := 0;
  v_suppliers integer := 0;
  v_invoices integer := 0;
  v_items integer := 0;
  v_payments integer := 0;
  v_over numeric;
  v_pct numeric;
  v_have_thresholds boolean := false;
begin
  if p_step not in ('all', 'zero', 'products', 'parties', 'invoices', 'items', 'payments', 'finish') then
    return jsonb_build_object('ok', false, 'error', 'خطوة مش معروفة: ' || coalesce(p_step, 'null'));
  end if;

  -- أحدث دفعة: آخر صف اتكتب في import_staging
  select s.batch_id, s.user_id, s.company_id
    into v_batch, v_uid, v_company
    from public.import_staging s
   order by s.created_at desc
   limit 1;

  if v_batch is null then
    return jsonb_build_object(
      'ok', true,
      'message', 'مفيش صفوف مرفوعة في import_staging. يعني الاستيراد اتثبّت قبل كده والبيانات موجودة، ومفيش حاجة مطلوبة.',
      'company_invoices', (select count(*) from public.invoices)
    );
  end if;

  v_before := jsonb_build_object(
    'batch_id', v_batch,
    'company_id', v_company,
    'rows_per_target', (
      select coalesce(jsonb_object_agg(t.target, t.n), '{}'::jsonb)
      from (
        select s.target, sum(jsonb_array_length(s.payload)) as n
        from public.import_staging s
        where s.batch_id = v_batch
        group by s.target
      ) t
    ),
    'company_invoices_before', (select count(*) from public.invoices i where i.company_id = v_company)
  );

  -- الـ triggers (سجل النشاط وغيره) بتقرا auth.uid()، وهو فاضي في محرر SQL. بنعمل للمعاملة دي بس
  -- هوية المستخدم اللي رفع الاستيراد، بالنمط المعتاد في Supabase، وبتتمسح في آخر الدالة. الـ triggers نفسها شغالة زي ما هي.
  perform set_config('request.jwt.claims',
                     json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  begin
    if v_all or p_step = 'zero' then
      update public.customers c
         set opening_balance = 0
        from (
          select r.id
          from public.import_staging s
          cross join lateral jsonb_array_elements(s.payload) as e(elem)
          cross join lateral jsonb_populate_record(null::public.customers, e.elem) r
          where s.batch_id = v_batch and s.target = 'zero_customers'
        ) r
       where c.id = r.id
         and c.company_id = v_company
         and coalesce(c.opening_balance, 0) <> 0;
      get diagnostics v_zero_c = row_count;

      update public.suppliers sp
         set opening_balance = 0
        from (
          select r.id
          from public.import_staging st
          cross join lateral jsonb_array_elements(st.payload) as e(elem)
          cross join lateral jsonb_populate_record(null::public.suppliers, e.elem) r
          where st.batch_id = v_batch and st.target = 'zero_suppliers'
        ) r
       where sp.id = r.id
         and sp.company_id = v_company
         and coalesce(sp.opening_balance, 0) <> 0;
      get diagnostics v_zero_s = row_count;
    end if;

    if v_all or p_step = 'products' then
      insert into public.products (id, user_id, company_id, created_by, name, code, unit, cost_price, sale_price, qty, min_qty, created_at)
      select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.name, r.code,
             coalesce(r.unit, 'قطعة'), coalesce(r.cost_price, 0), coalesce(r.sale_price, 0),
             coalesce(r.qty, 0), coalesce(r.min_qty, 0), coalesce(r.created_at, now())
      from public.import_staging s
      cross join lateral jsonb_array_elements(s.payload) with ordinality as e(elem, ord)
      cross join lateral jsonb_populate_record(null::public.products, e.elem) r
      where s.batch_id = v_batch and s.target = 'products'
        and s.seq between p_seq_from and p_seq_to
        and r.name is not null
      order by s.seq, e.ord
      on conflict (id) do nothing;
      get diagnostics v_products = row_count;
    end if;

    if v_all or p_step = 'parties' then
      insert into public.customers (id, user_id, company_id, created_by, name, phone, address, opening_balance, credit_limit, created_at)
      select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.name, r.phone, r.address,
             coalesce(r.opening_balance, 0), coalesce(r.credit_limit, 0), coalesce(r.created_at, now())
      from public.import_staging s
      cross join lateral jsonb_array_elements(s.payload) with ordinality as e(elem, ord)
      cross join lateral jsonb_populate_record(null::public.customers, e.elem) r
      where s.batch_id = v_batch and s.target = 'customers'
        and s.seq between p_seq_from and p_seq_to
        and r.name is not null
      order by s.seq, e.ord
      on conflict (id) do nothing;
      get diagnostics v_customers = row_count;

      insert into public.suppliers (id, user_id, company_id, created_by, name, phone, address, opening_balance, created_at)
      select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.name, r.phone, r.address,
             coalesce(r.opening_balance, 0), coalesce(r.created_at, now())
      from public.import_staging s
      cross join lateral jsonb_array_elements(s.payload) with ordinality as e(elem, ord)
      cross join lateral jsonb_populate_record(null::public.suppliers, e.elem) r
      where s.batch_id = v_batch and s.target = 'suppliers'
        and s.seq between p_seq_from and p_seq_to
        and r.name is not null
      order by s.seq, e.ord
      on conflict (id) do nothing;
      get diagnostics v_suppliers = row_count;
    end if;

    if v_all or p_step = 'invoices' then
      -- تنبيهات الفواتير الكبيرة والخصم العالي بتتقفل أثناء الاستيراد زي ما التطبيق بيعمل، وبترجع بنفس قيمتها بعد الفواتير
      -- على طول في نفس المعاملة (ولو حصل خطأ كل حاجة بترجع لأصلها).
      select c.notify_invoice_over, c.notify_discount_pct into v_over, v_pct
        from public.companies c where c.id = v_company;
      v_have_thresholds := found;
      if v_have_thresholds then
        update public.companies set notify_invoice_over = 0, notify_discount_pct = 0 where id = v_company;
      end if;
      insert into public.invoices (id, user_id, company_id, created_by, number, invoice_type, party_id, party_name,
                                   party_phone, subtotal, discount, extra_charges, extra_total, total, paid_amount,
                                   notes, stock_applied, created_at)
      select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.number, r.invoice_type, r.party_id,
             r.party_name, r.party_phone, coalesce(r.subtotal, 0), coalesce(r.discount, 0),
             coalesce(r.extra_charges, '[]'::jsonb), coalesce(r.extra_total, 0), coalesce(r.total, 0),
             coalesce(r.paid_amount, 0), r.notes, false, coalesce(r.created_at, now())
      from public.import_staging s
      cross join lateral jsonb_array_elements(s.payload) with ordinality as e(elem, ord)
      cross join lateral jsonb_populate_record(null::public.invoices, e.elem) r
      where s.batch_id = v_batch and s.target = 'invoices'
        and s.seq between p_seq_from and p_seq_to
        and r.invoice_type in ('cash_sale', 'credit_sale', 'purchase', 'sale_return', 'purchase_return')
      order by s.seq, e.ord
      on conflict (id) do nothing;
      get diagnostics v_invoices = row_count;
      if v_have_thresholds then
        update public.companies set notify_invoice_over = v_over, notify_discount_pct = v_pct where id = v_company;
      end if;
    end if;

    if v_all or p_step = 'items' then
      insert into public.invoice_items (id, user_id, company_id, created_by, invoice_id, product_id, product_name,
                                        unit, qty, price, total, discount, created_at)
      select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.invoice_id,
             case when pr.id is not null then r.product_id else null end,
             coalesce(r.product_name, ''), coalesce(r.unit, 'قطعة'), coalesce(r.qty, 0),
             coalesce(r.price, 0), coalesce(r.total, 0), coalesce(r.discount, 0), coalesce(r.created_at, now())
      from public.import_staging s
      cross join lateral jsonb_array_elements(s.payload) with ordinality as e(elem, ord)
      cross join lateral jsonb_populate_record(null::public.invoice_items, e.elem) r
      join public.invoices inv on inv.id = r.invoice_id and inv.company_id = v_company
      left join public.products pr on pr.id = r.product_id and pr.company_id = v_company
      where s.batch_id = v_batch and s.target = 'invoice_items'
        and s.seq between p_seq_from and p_seq_to
      order by s.seq, e.ord
      on conflict (id) do nothing;
      get diagnostics v_items = row_count;
    end if;

    if v_all or p_step = 'payments' then
      insert into public.payments (id, user_id, company_id, created_by, party_type, party_id, party_name,
                                   amount, notes, created_at)
      select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.party_type, r.party_id, r.party_name,
             coalesce(r.amount, 0), r.notes, coalesce(r.created_at, now())
      from public.import_staging s
      cross join lateral jsonb_array_elements(s.payload) with ordinality as e(elem, ord)
      cross join lateral jsonb_populate_record(null::public.payments, e.elem) r
      where s.batch_id = v_batch and s.target = 'payments'
        and s.seq between p_seq_from and p_seq_to
        and r.party_type in ('customer', 'supplier')
      order by s.seq, e.ord
      on conflict (id) do nothing;
      get diagnostics v_payments = row_count;
    end if;

    if v_all or p_step = 'finish' then
      delete from public.import_staging where batch_id = v_batch;
      -- بصمة البيانات: النسخ المحفوظة على الموبايلات تتجاهل لأن البيانات اتغيرت.
      update public.companies set data_epoch = now() where id = v_company;
    end if;
  exception when others then
    perform set_config('request.jwt.claims', '', true);
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claim.role', '', true);
    return jsonb_build_object('ok', false, 'error', sqlerrm, 'sqlstate', sqlstate, 'step', p_step, 'before', v_before);
  end;

  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);

  return jsonb_build_object(
    'ok', true,
    'step', p_step,
    'before', v_before,
    'products', v_products,
    'customers', v_customers,
    'suppliers', v_suppliers,
    'invoices', v_invoices,
    'invoice_items', v_items,
    'payments', v_payments,
    'zeroed_customers', v_zero_c,
    'zeroed_suppliers', v_zero_s,
    'company_invoices', (select count(*) from public.invoices i where i.company_id = v_company)
  );
end;
$function$;

-- reserve_invoice_numbers(p_count integer)
CREATE OR REPLACE FUNCTION public.reserve_invoice_numbers(p_count integer DEFAULT 100)
 RETURNS TABLE(first_seq integer, last_seq integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_last integer;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  IF p_count IS NULL OR p_count < 1 OR p_count > 200 THEN RAISE EXCEPTION 'count must be between 1 and 200'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.company_members WHERE company_id = cid AND user_id = uid) THEN
    RAISE EXCEPTION 'not a member';
  END IF;
  UPDATE public.companies
    SET invoice_counter = greatest(invoice_counter,
      coalesce((SELECT max(NULLIF(regexp_replace(number, '^.*-', '', 'g'), '')::integer) FROM public.invoices WHERE company_id = cid), 0)) + p_count
    WHERE id = cid
    RETURNING invoice_counter INTO v_last;
  INSERT INTO public.invoice_number_blocks (company_id, user_id, first_seq, last_seq)
  VALUES (cid, uid, v_last - p_count + 1, v_last);
  RETURN QUERY SELECT v_last - p_count + 1, v_last;
END;
$function$;

-- transfer_stock_once(p_from uuid, p_to uuid, p_product uuid, p_qty numeric, p_request uuid)
CREATE OR REPLACE FUNCTION public.transfer_stock_once(p_from uuid, p_to uuid, p_product uuid, p_qty numeric, p_request uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  v_id uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF p_request IS NULL THEN RAISE EXCEPTION 'request id required'; END IF;
  -- Two taps of the same request wait for each other, the second one sees the first one's row.
  PERFORM pg_advisory_xact_lock(hashtext(p_request::text));
  IF EXISTS (SELECT 1 FROM public.stock_transfers WHERE request_id = p_request AND created_by = uid) THEN
    RETURN;
  END IF;
  PERFORM public.transfer_stock(p_from, p_to, p_product, p_qty);
  SELECT id INTO v_id FROM public.stock_transfers
   WHERE created_by = uid AND request_id IS NULL AND created_at = now()
     AND from_warehouse = p_from AND to_warehouse = p_to AND product_id = p_product AND qty = p_qty
   LIMIT 1;
  -- If the row transfer_stock wrote cannot be found, nothing is kept: the whole call rolls back, the
  -- stock does not move, and the client retries cleanly. It never returns success with no mark.
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'transfer row not found after transfer_stock';
  END IF;
  UPDATE public.stock_transfers SET request_id = p_request WHERE id = v_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'could not mark the transfer with its request id';
  END IF;
END;
$function$;

-- Execute rights for the live-only functions (all SECURITY DEFINER or internal).
REVOKE EXECUTE ON FUNCTION public._claim_device_number(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public._order_number() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.fill_missing_line_costs_pass(integer, boolean) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.import_num(jsonb, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.legacy_commit_by_hand(text, integer, integer) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.reserve_invoice_numbers(integer) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.transfer_stock_once(uuid, uuid, uuid, numeric, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reserve_invoice_numbers(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_stock_once(uuid, uuid, uuid, numeric, uuid) TO authenticated;
