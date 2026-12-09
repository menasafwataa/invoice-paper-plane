-- Repo <-> database: يخلي الريبو يطابق تعريفات الدوال اللي شغالة على قاعدة الإنتاج.
-- كل الجمل CREATE OR REPLACE، آمنة لو اتشغلت أكتر من مرة، ومفيش تغيير سلوك
-- على قاعدة شغالة بالفعل (نفس الأجسام الموجودة هناك).

-- log_activity
-- سجل النشاط: تصحيح مقارنة TG_OP. القاعدة كانت بتسجّل كل عملية 'delete' وترفض كل حذف بـ23502.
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

-- save_invoice_once
-- حفظ الفاتورة مرة واحدة: رفض إعادة إنشاء فاتورة اتمسحت (INVOICE_DELETED / IN001).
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

-- restore_extra
-- استرجاع النسخة: created_by من الجلسة بدل الملف، عشان RLS ما يرفضش الاسترجاع من تليفون تاني.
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

-- party_balances_full
-- الرصيد الافتتاحي بيتحسب لكل المستخدمين، مش للمدير بس.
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

-- home_summary
-- نفس الافتتاحي في كروت الرئيسية لكل المستخدمين.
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

-- الصلاحيات زي ما هي على الإنتاج: الدوال دي مش مفتوحة لـanon ولا لـPUBLIC.
revoke execute on function public.party_balances_full() from public, anon;
grant execute on function public.party_balances_full() to authenticated, service_role;
revoke execute on function public.save_invoice_once(text, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.save_invoice_once(text, jsonb, jsonb, jsonb) to authenticated, service_role;
revoke execute on function public.restore_extra(jsonb) from public, anon;
grant execute on function public.restore_extra(jsonb) to authenticated, service_role;
