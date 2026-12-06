-- commit_legacy_import بيقرا كل نوع صفوف من import_staging على طول، بدل ما يبني كائن jsonb واحد
-- بكل الصفوف (أكتر من 80 ألف صف) ويفكّه ست مرات. الناتج هو هو والمعاملة لسه واحدة: يا كله يا ولا حاجة.
-- السبب: النداء الأخير على خط بطيء وصل لمهلة السيرفر (error 522) والمعاملة كانت بتبني الكائن الكبير الأول.
-- أمان لو اتشغّل تاني. بيستبدل الدالة بس، مفيش جدول ولا بيانات بتتغير.

create or replace function public.commit_legacy_import(p_batch uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_company uuid := public.my_company_id();
  v_zero_c integer := 0;
  v_zero_s integer := 0;
  v_products integer := 0;
  v_customers integer := 0;
  v_suppliers integer := 0;
  v_invoices integer := 0;
  v_items integer := 0;
  v_payments integer := 0;
  v_c integer;
begin
  if v_uid is null then
    raise exception 'لازم تسجل دخول الأول';
  end if;
  if v_company is null or not public.is_company_admin(v_company) then
    raise exception 'الاستيراد متاح لصاحب الحساب أو المدير بس';
  end if;
  if not exists (select 1 from public.import_staging where batch_id = p_batch and user_id = v_uid) then
    raise exception 'مفيش صفوف مرفوعة للاستيراد ده — ارفع الملف تاني';
  end if;
  if exists (select 1 from public.import_staging where batch_id = p_batch and company_id <> v_company) then
    raise exception 'الصفوف المرفوعة مش بتاعة الشركة دي';
  end if;

  -- 1) الطرف اللي اتطابق مع عميل/مورد موجود بالفعل (زي اللي جاي من استيراد الإكسل):
  --    السجل الجاي هو الحقيقة، فبنصفّر الرصيد الافتتاحي القديم عشان الرصيد مايتحسبش مرتين.
  update public.customers c
     set opening_balance = 0
    from (
      select r.id
      from public.import_staging s
      cross join lateral jsonb_array_elements(s.payload) as e(elem)
      cross join lateral jsonb_populate_record(null::public.customers, e.elem) r
      where s.batch_id = p_batch and s.target = 'zero_customers'
    ) r
   where c.id = r.id
     and c.company_id = v_company
     and coalesce(c.opening_balance, 0) <> 0;
  get diagnostics v_zero_c = row_count;

  update public.suppliers s
     set opening_balance = 0
    from (
      select r.id
      from public.import_staging st
      cross join lateral jsonb_array_elements(st.payload) as e(elem)
      cross join lateral jsonb_populate_record(null::public.suppliers, e.elem) r
      where st.batch_id = p_batch and st.target = 'zero_suppliers'
    ) r
   where s.id = r.id
     and s.company_id = v_company
     and coalesce(s.opening_balance, 0) <> 0;
  get diagnostics v_zero_s = row_count;

  -- 2) الأصناف
  insert into public.products (id, user_id, company_id, created_by, name, code, unit, cost_price, sale_price, qty, min_qty, created_at)
  select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.name, r.code,
         coalesce(r.unit, 'قطعة'), coalesce(r.cost_price, 0), coalesce(r.sale_price, 0),
         coalesce(r.qty, 0), coalesce(r.min_qty, 0), coalesce(r.created_at, now())
  from public.import_staging s
  cross join lateral jsonb_array_elements(s.payload) with ordinality as e(elem, ord)
  cross join lateral jsonb_populate_record(null::public.products, e.elem) r
  where s.batch_id = p_batch and s.target = 'products'
    and r.name is not null
  order by s.seq, e.ord
  on conflict (id) do nothing;
  get diagnostics v_products = row_count;

  -- 3) العملاء والموردين
  insert into public.customers (id, user_id, company_id, created_by, name, phone, address, opening_balance, credit_limit, created_at)
  select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.name, r.phone, r.address,
         coalesce(r.opening_balance, 0), coalesce(r.credit_limit, 0), coalesce(r.created_at, now())
  from public.import_staging s
  cross join lateral jsonb_array_elements(s.payload) with ordinality as e(elem, ord)
  cross join lateral jsonb_populate_record(null::public.customers, e.elem) r
  where s.batch_id = p_batch and s.target = 'customers'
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
  where s.batch_id = p_batch and s.target = 'suppliers'
    and r.name is not null
  order by s.seq, e.ord
  on conflict (id) do nothing;
  get diagnostics v_suppliers = row_count;

  -- 4) الفواتير بتاريخها الأصلي ومن غير حركة مخزون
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
  where s.batch_id = p_batch and s.target = 'invoices'
    and r.invoice_type in ('cash_sale', 'credit_sale', 'purchase', 'sale_return', 'purchase_return')
  order by s.seq, e.ord
  on conflict (id) do nothing;
  get diagnostics v_invoices = row_count;

  -- 5) سطور الفواتير — بس للفواتير اللي بقت موجودة فعلاً في الشركة دي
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
  where s.batch_id = p_batch and s.target = 'invoice_items'
  order by s.seq, e.ord
  on conflict (id) do nothing;
  get diagnostics v_items = row_count;

  -- 6) السندات (قبض وصرف) — المبلغ بالسالب معناه فلوس خرجت من الخزنة للطرف
  insert into public.payments (id, user_id, company_id, created_by, party_type, party_id, party_name,
                               amount, notes, created_at)
  select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.party_type, r.party_id, r.party_name,
         coalesce(r.amount, 0), r.notes, coalesce(r.created_at, now())
  from public.import_staging s
  cross join lateral jsonb_array_elements(s.payload) with ordinality as e(elem, ord)
  cross join lateral jsonb_populate_record(null::public.payments, e.elem) r
  where s.batch_id = p_batch and s.target = 'payments'
    and r.party_type in ('customer', 'supplier')
  order by s.seq, e.ord
  on conflict (id) do nothing;
  get diagnostics v_payments = row_count;

  -- خلصنا: المؤقت بيتفضّى في نفس المعاملة
  delete from public.import_staging where batch_id = p_batch;

  return jsonb_build_object(
    'products', v_products,
    'customers', v_customers,
    'suppliers', v_suppliers,
    'invoices', v_invoices,
    'invoice_items', v_items,
    'payments', v_payments,
    'zeroed_customers', v_zero_c,
    'zeroed_suppliers', v_zero_s,
    -- إجمالي فواتير الشركة بعد التثبيت: التطبيق بيتأكد بيه إن الكتابة حصلت فعلاً
    'company_invoices', (select count(*) from public.invoices i where i.company_id = v_company)
  );
end;
$$;

revoke all on function public.commit_legacy_import(uuid) from public, anon;
