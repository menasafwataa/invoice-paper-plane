-- تثبيت استيراد البرنامج القديم على دفعات صغيرة بدل نداء واحد.
-- النداء الواحد كان بيكتب أكتر من 80 ألف صف في معاملة واحدة وبيعدّي مهلة 8 ثواني اللي على المستخدم
-- المسجّل دخول في Supabase (طلعت له error 522). دلوقتي التطبيق بينادي commit_legacy_chunk مرة لكل دفعة
-- مرفوعة (400 فاتورة، أو 1500 سطر، أو 800 سند)، وبعدين commit_legacy_finalize مرة واحدة.
-- كل دفعة بتكتب صفوفها بـ "on conflict (id) do nothing" وبتمسح صفها من import_staging، فتكرار النداء آمن.
-- commit_legacy_import القديمة بتتشال: التطبيق الجديد مش بينادي عليها.
-- شغّل الملف مرة واحدة في محرر SQL، وآمن لو اتشغّل تاني.

create or replace function public.commit_legacy_chunk(p_batch uuid, p_target text, p_seq integer)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_company uuid := public.my_company_id();
  v_payload jsonb;
  v_n integer := 0;
begin
  if v_uid is null then
    raise exception 'لازم تسجل دخول الأول';
  end if;
  if v_company is null or not public.is_company_admin(v_company) then
    raise exception 'الاستيراد متاح لصاحب الحساب أو المدير بس';
  end if;
  if p_target not in ('products', 'customers', 'suppliers', 'invoices', 'invoice_items', 'payments', 'zero_customers', 'zero_suppliers') then
    raise exception 'نوع استيراد مش معروف: %', p_target;
  end if;

  select s.payload into v_payload
    from public.import_staging s
   where s.batch_id = p_batch and s.target = p_target and s.seq = p_seq
     and s.user_id = v_uid and s.company_id = v_company;

  -- مفيش صف: الدفعة دي اتكتبت قبل كده (أو اتمسحت). التطبيق بيتأكد من العدد في الآخر.
  if v_payload is null then
    return jsonb_build_object('target', p_target, 'seq', p_seq, 'found', false, 'rows', 0);
  end if;

  if p_target = 'zero_customers' then
    update public.customers c
       set opening_balance = 0
      from jsonb_populate_recordset(null::public.customers, v_payload) r
     where c.id = r.id and c.company_id = v_company and coalesce(c.opening_balance, 0) <> 0;
    get diagnostics v_n = row_count;

  elsif p_target = 'zero_suppliers' then
    update public.suppliers sp
       set opening_balance = 0
      from jsonb_populate_recordset(null::public.suppliers, v_payload) r
     where sp.id = r.id and sp.company_id = v_company and coalesce(sp.opening_balance, 0) <> 0;
    get diagnostics v_n = row_count;

  elsif p_target = 'products' then
    insert into public.products (id, user_id, company_id, created_by, name, code, unit, cost_price, sale_price, qty, min_qty, created_at)
    select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.name, r.code,
           coalesce(r.unit, 'قطعة'), coalesce(r.cost_price, 0), coalesce(r.sale_price, 0),
           coalesce(r.qty, 0), coalesce(r.min_qty, 0), coalesce(r.created_at, now())
    from jsonb_populate_recordset(null::public.products, v_payload) r
    where r.name is not null
    on conflict (id) do nothing;
    get diagnostics v_n = row_count;

  elsif p_target = 'customers' then
    insert into public.customers (id, user_id, company_id, created_by, name, phone, address, opening_balance, credit_limit, created_at)
    select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.name, r.phone, r.address,
           coalesce(r.opening_balance, 0), coalesce(r.credit_limit, 0), coalesce(r.created_at, now())
    from jsonb_populate_recordset(null::public.customers, v_payload) r
    where r.name is not null
    on conflict (id) do nothing;
    get diagnostics v_n = row_count;

  elsif p_target = 'suppliers' then
    insert into public.suppliers (id, user_id, company_id, created_by, name, phone, address, opening_balance, created_at)
    select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.name, r.phone, r.address,
           coalesce(r.opening_balance, 0), coalesce(r.created_at, now())
    from jsonb_populate_recordset(null::public.suppliers, v_payload) r
    where r.name is not null
    on conflict (id) do nothing;
    get diagnostics v_n = row_count;

  elsif p_target = 'invoices' then
    insert into public.invoices (id, user_id, company_id, created_by, number, invoice_type, party_id, party_name,
                                 party_phone, subtotal, discount, extra_charges, extra_total, total, paid_amount,
                                 notes, stock_applied, created_at)
    select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.number, r.invoice_type, r.party_id,
           r.party_name, r.party_phone, coalesce(r.subtotal, 0), coalesce(r.discount, 0),
           coalesce(r.extra_charges, '[]'::jsonb), coalesce(r.extra_total, 0), coalesce(r.total, 0),
           coalesce(r.paid_amount, 0), r.notes, false, coalesce(r.created_at, now())
    from jsonb_populate_recordset(null::public.invoices, v_payload) r
    where r.invoice_type in ('cash_sale', 'credit_sale', 'purchase', 'sale_return', 'purchase_return')
    on conflict (id) do nothing;
    get diagnostics v_n = row_count;

  elsif p_target = 'invoice_items' then
    insert into public.invoice_items (id, user_id, company_id, created_by, invoice_id, product_id, product_name,
                                      unit, qty, price, total, discount, created_at)
    select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.invoice_id,
           case when pr.id is not null then r.product_id else null end,
           coalesce(r.product_name, ''), coalesce(r.unit, 'قطعة'), coalesce(r.qty, 0),
           coalesce(r.price, 0), coalesce(r.total, 0), coalesce(r.discount, 0), coalesce(r.created_at, now())
    from jsonb_populate_recordset(null::public.invoice_items, v_payload) r
    join public.invoices inv on inv.id = r.invoice_id and inv.company_id = v_company
    left join public.products pr on pr.id = r.product_id and pr.company_id = v_company
    on conflict (id) do nothing;
    get diagnostics v_n = row_count;

  else -- payments
    insert into public.payments (id, user_id, company_id, created_by, party_type, party_id, party_name,
                                 amount, notes, created_at)
    select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.party_type, r.party_id, r.party_name,
           coalesce(r.amount, 0), r.notes, coalesce(r.created_at, now())
    from jsonb_populate_recordset(null::public.payments, v_payload) r
    where r.party_type in ('customer', 'supplier')
    on conflict (id) do nothing;
    get diagnostics v_n = row_count;
  end if;

  delete from public.import_staging
   where batch_id = p_batch and target = p_target and seq = p_seq and user_id = v_uid;

  return jsonb_build_object('target', p_target, 'seq', p_seq, 'found', true, 'rows', v_n);
end;
$$;

-- آخر نداء: يتأكد إن مفيش دفعات باقية ويرجّع عدد فواتير الشركة، والتطبيق بيقارنه بالمتوقع.
create or replace function public.commit_legacy_finalize(p_batch uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_company uuid := public.my_company_id();
  v_left integer;
begin
  if v_uid is null then
    raise exception 'لازم تسجل دخول الأول';
  end if;
  if v_company is null or not public.is_company_admin(v_company) then
    raise exception 'الاستيراد متاح لصاحب الحساب أو المدير بس';
  end if;
  select count(*) into v_left from public.import_staging where batch_id = p_batch and user_id = v_uid;
  if v_left > 0 then
    raise exception 'لسه فيه % دفعة من الاستيراد ما اتثبتتش — كمّل الاستيراد', v_left;
  end if;
  return jsonb_build_object(
    'remaining_chunks', 0,
    'company_invoices', (select count(*) from public.invoices i where i.company_id = v_company)
  );
end;
$$;

-- الدالة القديمة بنداء واحد اتشالت.
drop function if exists public.commit_legacy_import(uuid);

revoke all on function public.commit_legacy_chunk(uuid, text, integer) from public, anon;
revoke all on function public.commit_legacy_finalize(uuid) from public, anon;
grant execute on function public.commit_legacy_chunk(uuid, text, integer) to authenticated;
grant execute on function public.commit_legacy_finalize(uuid) to authenticated;
