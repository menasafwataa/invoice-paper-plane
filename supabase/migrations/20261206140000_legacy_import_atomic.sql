-- استيراد بيانات البرنامج القديم (نسخة SQLite) في عملية واحدة: يا كل الصفوف بتتسجل يا ولا صف.
-- التطبيق بيرفع الصفوف الأول على جدول مؤقت (import_staging) على دفعات صغيرة، ولو اتقطع في النص
-- بيكمّل من نفس الدفعة من غير ما يتكرر حاجة، وبعد ما يخلص بينادي commit_legacy_import مرة واحدة.
-- الدالة دي بتكتب كل حاجة في معاملة واحدة وبتفضّي المؤقت: لو حصل أي خطأ، مفيش صف واحد بيتسجل.
-- مفيش حاجة بتظهر في شاشات التطبيق قبل النداء الأخير ده.
-- شغّل الملف مرة واحدة في محرر SQL، وآمن لو اتشغّل تاني.

create table if not exists public.import_staging (
  batch_id uuid not null,
  user_id uuid not null default auth.uid(),
  company_id uuid not null,
  target text not null check (target in (
    'products', 'customers', 'suppliers', 'invoices', 'invoice_items', 'payments',
    'zero_customers', 'zero_suppliers'
  )),
  seq integer not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  primary key (batch_id, target, seq)
);

alter table public.import_staging enable row level security;
grant select, insert, update, delete on public.import_staging to authenticated;

drop policy if exists "import staging own rows" on public.import_staging;
create policy "import staging own rows" on public.import_staging
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- الرفع بيرجع يكتب نفس الدفعة لو اتقطعت، فمفيش تكرار.
comment on table public.import_staging is
  'صفوف استيراد مؤقتة من البرنامج القديم. بتتكتب كلها مرة واحدة بـ commit_legacy_import وبعدها بتتفضّى.';

create or replace function public.commit_legacy_import(p_batch uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_company uuid := public.my_company_id();
  v_data jsonb;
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

  -- كل صفوف الاستيراد في كائن واحد، بترتيب الرفع، عشان الترتيب الأصلي يتحفظ.
  select jsonb_object_agg(target, rows) into v_data
  from (
    select x.target, jsonb_agg(x.elem order by x.seq, x.ord) as rows
    from (
      select s.target, s.seq, e.elem, e.ord
      from public.import_staging s
      cross join lateral jsonb_array_elements(s.payload) with ordinality as e(elem, ord)
      where s.batch_id = p_batch
    ) x
    group by x.target
  ) y;

  -- 1) الطرف اللي اتطابق مع عميل/مورد موجود بالفعل (زي اللي جاي من استيراد الإكسل):
  --    السجل الجاي هو الحقيقة، فبنصفّر الرصيد الافتتاحي القديم عشان الرصيد مايتحسبش مرتين.
  update public.customers c
     set opening_balance = 0
    from jsonb_populate_recordset(null::public.customers, coalesce(v_data->'zero_customers', '[]'::jsonb)) r
   where c.id = r.id
     and c.company_id = v_company
     and coalesce(c.opening_balance, 0) <> 0;
  get diagnostics v_zero_c = row_count;

  update public.suppliers s
     set opening_balance = 0
    from jsonb_populate_recordset(null::public.suppliers, coalesce(v_data->'zero_suppliers', '[]'::jsonb)) r
   where s.id = r.id
     and s.company_id = v_company
     and coalesce(s.opening_balance, 0) <> 0;
  get diagnostics v_zero_s = row_count;

  -- 2) الأصناف
  insert into public.products (id, user_id, company_id, created_by, name, code, unit, cost_price, sale_price, qty, min_qty, created_at)
  select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.name, r.code,
         coalesce(r.unit, 'قطعة'), coalesce(r.cost_price, 0), coalesce(r.sale_price, 0),
         coalesce(r.qty, 0), coalesce(r.min_qty, 0), coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::public.products, coalesce(v_data->'products', '[]'::jsonb)) r
  where r.name is not null
  on conflict (id) do nothing;
  get diagnostics v_products = row_count;

  -- 3) العملاء والموردين
  insert into public.customers (id, user_id, company_id, created_by, name, phone, address, opening_balance, credit_limit, created_at)
  select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.name, r.phone, r.address,
         coalesce(r.opening_balance, 0), coalesce(r.credit_limit, 0), coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::public.customers, coalesce(v_data->'customers', '[]'::jsonb)) r
  where r.name is not null
  on conflict (id) do nothing;
  get diagnostics v_customers = row_count;

  insert into public.suppliers (id, user_id, company_id, created_by, name, phone, address, opening_balance, created_at)
  select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.name, r.phone, r.address,
         coalesce(r.opening_balance, 0), coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::public.suppliers, coalesce(v_data->'suppliers', '[]'::jsonb)) r
  where r.name is not null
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
  from jsonb_populate_recordset(null::public.invoices, coalesce(v_data->'invoices', '[]'::jsonb)) r
  where r.invoice_type in ('cash_sale', 'credit_sale', 'purchase', 'sale_return', 'purchase_return')
  on conflict (id) do nothing;
  get diagnostics v_invoices = row_count;

  -- 5) سطور الفواتير — بس للفواتير اللي بقت موجودة فعلاً في الشركة دي
  insert into public.invoice_items (id, user_id, company_id, created_by, invoice_id, product_id, product_name,
                                    unit, qty, price, total, discount, created_at)
  select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.invoice_id,
         case when exists (select 1 from public.products p where p.id = r.product_id and p.company_id = v_company)
              then r.product_id else null end,
         coalesce(r.product_name, ''), coalesce(r.unit, 'قطعة'), coalesce(r.qty, 0),
         coalesce(r.price, 0), coalesce(r.total, 0), coalesce(r.discount, 0), coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::public.invoice_items, coalesce(v_data->'invoice_items', '[]'::jsonb)) r
  where exists (select 1 from public.invoices i where i.id = r.invoice_id and i.company_id = v_company)
  on conflict (id) do nothing;
  get diagnostics v_items = row_count;

  -- 6) السندات (قبض وصرف) — المبلغ بالسالب معناه فلوس خرجت من الخزنة للطرف
  insert into public.payments (id, user_id, company_id, created_by, party_type, party_id, party_name,
                               amount, notes, created_at)
  select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.party_type, r.party_id, r.party_name,
         coalesce(r.amount, 0), r.notes, coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::public.payments, coalesce(v_data->'payments', '[]'::jsonb)) r
  where r.party_type in ('customer', 'supplier')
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

-- التخلص من استيراد اتوقف من غير ما يتسجل منه أي حاجة
create or replace function public.discard_legacy_import(p_batch uuid)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_deleted integer;
begin
  if auth.uid() is null then
    raise exception 'لازم تسجل دخول الأول';
  end if;
  delete from public.import_staging where batch_id = p_batch and user_id = auth.uid();
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.commit_legacy_import(uuid) from public, anon;
revoke all on function public.discard_legacy_import(uuid) from public, anon;
grant execute on function public.commit_legacy_import(uuid) to authenticated;
grant execute on function public.discard_legacy_import(uuid) to authenticated;
