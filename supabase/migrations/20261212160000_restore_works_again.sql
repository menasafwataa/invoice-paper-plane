-- الاسترجاع كان واقف على قاعدة البيانات الحقيقية، من ٨ ديسمبر: النسخة الاحتياطية بتترفض قبل ما تبدأ.
--
-- عيبين، كل واحد لوحده بيكفي يمنع الاسترجاع:
--
-- 1) restore_backup_v2 — خطوة المخازن بتسأل company_members عن عمود id. الجدول ده مفتاحه
--    (company_id, user_id) ومفيش فيه id خالص، فالسيرفر بيرمي «column m.id does not exist» أول ما
--    النسخة يكون فيها مخزن واحد (وكل نسخة حقيقية فيها مخازن). الشرط الصح يقارن بـ user_id، وده
--    اللي التطبيق بيكتبه في warehouses.member_id فعلًا (شاشة المخازن بتبعت m.user_id).
--
-- 2) restore_backup_preview — عدّ التعارضات بيستخدم x.id على كل جدول في القايمة، ومنهم
--    product_stock اللي مفتاحه (product_id, warehouse_id) ومفيش فيه id. الاستعلام بيرمي
--    «column x.id does not exist» حتى لو الملف فاضي، فشاشة الاسترجاع ما بتوصلش لزرار التأكيد أبدًا.
--
-- الاتنين متأكدين من قاعدة البيانات الحقيقية (نداء حقيقي بحساب جديد: 42703 في الحالتين).
-- الدالتين معاد تعريفهم هنا كاملين من آخر تعريف على القاعدة، والتعديل في السطرين دول بس.

create or replace function public.restore_backup_v2(p_data jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  c integer;
  v_in integer;
  ins jsonb := '{}'::jsonb;
  skip jsonb := '{}'::jsonb;
  s jsonb;
  total integer := 0;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if cid is null or not public.is_company_admin(cid) then
    raise exception 'only the owner or a manager can restore a backup';
  end if;
  if jsonb_typeof(p_data) <> 'object' then raise exception 'invalid backup'; end if;

  -- 0) الأقسام الأول، عشان الصنف يقدر يشاور على قسمه وهو داخل.
  if to_regclass('public.product_categories') is not null then
    insert into public.product_categories (id, company_id, name, created_at)
    select coalesce(r.id, gen_random_uuid()), cid, btrim(r.name), coalesce(r.created_at, now())
    from jsonb_populate_recordset(null::public.product_categories, coalesce(p_data -> 'product_categories', '[]'::jsonb)) r
    where coalesce(btrim(r.name), '') <> ''
    on conflict do nothing;
  end if;

  -- 0ب) قوايم الأسعار قبل العملاء: العميل بيشاور على قايمته، فلازم تكون موجودة الأول.
  if to_regclass('public.price_lists') is not null then
    select count(*) into v_in from jsonb_populate_recordset(null::public.price_lists, coalesce(p_data -> 'price_lists', '[]'::jsonb)) r
     where coalesce(btrim(r.name), '') <> '';
    insert into public.price_lists (id, user_id, company_id, created_by, name, is_default, created_at)
    select coalesce(r.id, gen_random_uuid()), uid, cid, uid, btrim(r.name), coalesce(r.is_default, false), coalesce(r.created_at, now())
    from jsonb_populate_recordset(null::public.price_lists, coalesce(p_data -> 'price_lists', '[]'::jsonb)) r
    where coalesce(btrim(r.name), '') <> ''
    on conflict (id) do nothing;
    get diagnostics c = row_count;
    ins := ins || jsonb_build_object('price_lists', c); skip := skip || jsonb_build_object('price_lists', greatest(v_in - c, 0)); total := total + c;
  end if;

  -- 1) الأصناف: بكل حاجة، الوحدة التانية والقسم والإيقاف معاهم.
  select count(*) into v_in from jsonb_populate_recordset(null::public.products, coalesce(p_data -> 'products', '[]'::jsonb)) r where r.name is not null;
  insert into public.products (id, user_id, company_id, created_by, name, code, unit, cost_price, sale_price, qty, min_qty,
                               unit2_name, unit2_factor, unit2_price, category_id, stopped_at, created_at)
  select coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.name, r.code, coalesce(r.unit, 'قطعة'),
         coalesce(r.cost_price, 0), coalesce(r.sale_price, 0), coalesce(r.qty, 0), coalesce(r.min_qty, 0),
         r.unit2_name, r.unit2_factor, r.unit2_price,
         case when r.category_id is not null
                   and to_regclass('public.product_categories') is not null
                   and exists (select 1 from public.product_categories c where c.id = r.category_id and c.company_id = cid)
              then r.category_id else null end,
         r.stopped_at, coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::public.products, coalesce(p_data -> 'products', '[]'::jsonb)) r
  where r.name is not null
  on conflict (id) do nothing;
  get diagnostics c = row_count;
  ins := ins || jsonb_build_object('products', c); skip := skip || jsonb_build_object('products', greatest(v_in - c, 0)); total := total + c;

  -- 1ب) أسعار القوايم: بعد الأصناف، لأن السعر بيشاور على صنف لازم يكون دخل.
  if to_regclass('public.price_list_prices') is not null and to_regclass('public.price_lists') is not null then
    select count(*) into v_in from jsonb_populate_recordset(null::public.price_list_prices, coalesce(p_data -> 'price_list_prices', '[]'::jsonb)) r
     where exists (select 1 from public.price_lists l where l.id = r.list_id and l.company_id = cid)
       and exists (select 1 from public.products p where p.id = r.product_id and p.company_id = cid);
    insert into public.price_list_prices (id, user_id, company_id, created_by, list_id, product_id, price, created_at)
    select coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.list_id, r.product_id, coalesce(r.price, 0), coalesce(r.created_at, now())
    from jsonb_populate_recordset(null::public.price_list_prices, coalesce(p_data -> 'price_list_prices', '[]'::jsonb)) r
    where exists (select 1 from public.price_lists l where l.id = r.list_id and l.company_id = cid)
      and exists (select 1 from public.products p where p.id = r.product_id and p.company_id = cid)
    -- من غير هدف: القايمة والصنف ليهم unique، والاسترجاع فوق بيانات موجودة لازم يعديها بدل ما يفشل.
    on conflict do nothing;
    get diagnostics c = row_count;
    ins := ins || jsonb_build_object('price_list_prices', c); skip := skip || jsonb_build_object('price_list_prices', greatest(v_in - c, 0)); total := total + c;
  end if;

  -- 2) العملاء والموردين.
  select count(*) into v_in from jsonb_populate_recordset(null::public.customers, coalesce(p_data -> 'customers', '[]'::jsonb)) r where r.name is not null;
  insert into public.customers (id, user_id, company_id, created_by, name, phone, address, opening_balance, credit_limit, code, price_list_id, created_at)
  select coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.name, r.phone, r.address, coalesce(r.opening_balance, 0), coalesce(r.credit_limit, 0),
         nullif(btrim(coalesce(r.code, '')), ''),
         -- القايمة بس لو موجودة في الشركة دي: قايمة شركة تانية ما تتعلّقش بعميل هنا.
         case when r.price_list_id is not null
                   and to_regclass('public.price_lists') is not null
                   and exists (select 1 from public.price_lists l where l.id = r.price_list_id and l.company_id = cid)
              then r.price_list_id else null end,
         coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::public.customers, coalesce(p_data -> 'customers', '[]'::jsonb)) r
  where r.name is not null
  on conflict (id) do nothing;
  get diagnostics c = row_count;
  ins := ins || jsonb_build_object('customers', c); skip := skip || jsonb_build_object('customers', greatest(v_in - c, 0)); total := total + c;

  select count(*) into v_in from jsonb_populate_recordset(null::public.suppliers, coalesce(p_data -> 'suppliers', '[]'::jsonb)) r where r.name is not null;
  insert into public.suppliers (id, user_id, company_id, created_by, name, phone, address, opening_balance, code, created_at)
  select coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.name, r.phone, r.address, coalesce(r.opening_balance, 0),
         nullif(btrim(coalesce(r.code, '')), ''), coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::public.suppliers, coalesce(p_data -> 'suppliers', '[]'::jsonb)) r
  where r.name is not null
  on conflict (id) do nothing;
  get diagnostics c = row_count;
  ins := ins || jsonb_build_object('suppliers', c); skip := skip || jsonb_build_object('suppliers', greatest(v_in - c, 0)); total := total + c;

  -- 2ب) المخازن قبل الفواتير: الفاتورة بتحمل مخزنها، والنسخة فيها المخازن. من غير الخطوة دي
  -- كل فاتورة كانت بترجع من غير مخزن، والتوزيع اللي كان على عربية المندوب كان بيضيع.
  if to_regclass('public.warehouses') is not null then
    select count(*) into v_in from jsonb_populate_recordset(null::public.warehouses, coalesce(p_data -> 'warehouses', '[]'::jsonb)) r
     where coalesce(btrim(r.name), '') <> '';
    insert into public.warehouses (id, company_id, name, kind, member_id, created_at)
    select coalesce(r.id, gen_random_uuid()), cid, btrim(r.name),
           case when r.kind in ('main', 'vehicle') then r.kind else 'main' end,
           case when r.member_id is not null
                     and exists (select 1 from public.company_members m
                                  where m.company_id = cid and m.user_id = r.member_id)
                then r.member_id else null end,
           coalesce(r.created_at, now())
    from jsonb_populate_recordset(null::public.warehouses, coalesce(p_data -> 'warehouses', '[]'::jsonb)) r
    where coalesce(btrim(r.name), '') <> ''
      -- مخزن رئيسي واحد للحساب: لو عنده واحد بالفعل، مخزن النسخة بيتخطى وفواتيره بتروح للموجود.
      and not (r.kind = 'main' and exists (select 1 from public.warehouses w where w.company_id = cid and w.kind = 'main'))
    on conflict (id) do nothing;
    get diagnostics c = row_count;
    ins := ins || jsonb_build_object('warehouses', c); skip := skip || jsonb_build_object('warehouses', greatest(v_in - c, 0)); total := total + c;
  end if;

  -- 3) الفواتير: المخزن معاها، والمرجع بيتظبط بعد ما كلها تكون دخلت.
  select count(*) into v_in from jsonb_populate_recordset(null::public.invoices, coalesce(p_data -> 'invoices', '[]'::jsonb)) r
   where r.invoice_type in ('cash_sale', 'credit_sale', 'purchase', 'sale_return', 'purchase_return');
  -- **الفرع وتفصيل الدفع والخصم بالنوع**: الاسترجاع كان بيرمي `branch_id` (NOT NULL DEFAULT
  -- my_branch_id()) فالمستندات ترجع على فرع اللي بيعمل الاسترجاع، و`paid_parts` و`discount_kind`
  -- فضاعوا: فاتورة ٦٠٠ نقدي + ٤٠٠ إنستا باي ترجع من غير تفصيل، وخصم ١٠٪ يرجع «خصم ١٠٠ ج».
  insert into public.invoices (id, user_id, company_id, created_by, number, invoice_type, party_id, party_name, party_phone,
                               subtotal, discount, discount_kind, discount_pct, extra_charges, extra_total, total,
                               paid_amount, paid_parts, notes, stock_applied,
                               warehouse_id, branch_id, created_at, refund_kind, refund_cash)
  select coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.number, r.invoice_type, r.party_id, r.party_name, r.party_phone,
         coalesce(r.subtotal, 0), coalesce(r.discount, 0), r.discount_kind, r.discount_pct,
         coalesce(r.extra_charges, '[]'::jsonb), coalesce(r.extra_total, 0),
         coalesce(r.total, 0), coalesce(r.paid_amount, 0), r.paid_parts, r.notes, coalesce(r.stock_applied, false),
         case when r.warehouse_id is not null and exists (select 1 from public.warehouses w where w.id = r.warehouse_id and w.company_id = cid)
              then r.warehouse_id else null end,
         -- فرع المستند زي ما هو في الملف، وبس لو هو فرع من فروع الشركة دي.
         case when r.branch_id is not null and exists (select 1 from public.branches b where b.id = r.branch_id and b.company_id = cid)
              then r.branch_id else public.my_branch_id() end,
         coalesce(r.created_at, now()),
         r.refund_kind, r.refund_cash
  from jsonb_populate_recordset(null::public.invoices, coalesce(p_data -> 'invoices', '[]'::jsonb)) r
  where r.invoice_type in ('cash_sale', 'credit_sale', 'purchase', 'sale_return', 'purchase_return')
  on conflict do nothing;
  get diagnostics c = row_count;
  ins := ins || jsonb_build_object('invoices', c); skip := skip || jsonb_build_object('invoices', greatest(v_in - c, 0)); total := total + c;

  update public.invoices i
     set ref_invoice_id = r.ref_invoice_id
    from jsonb_populate_recordset(null::public.invoices, coalesce(p_data -> 'invoices', '[]'::jsonb)) r
   where i.id = r.id and i.company_id = cid
     and r.ref_invoice_id is not null
     and exists (select 1 from public.invoices p where p.id = r.ref_invoice_id and p.company_id = cid);

  -- فاتورة كانت على المخزن الرئيسي في النسخة، والمخزن ده اتخطى لأن الحساب عنده رئيسي بالفعل:
  -- بتروح للرئيسي الموجود بدل ما تفضل من غير مخزن.
  update public.invoices i
     set warehouse_id = m.id
    from jsonb_populate_recordset(null::public.invoices, coalesce(p_data -> 'invoices', '[]'::jsonb)) r
    cross join lateral (
      select w.id from public.warehouses w
       where w.company_id = cid and w.kind = 'main'
       order by w.created_at limit 1
    ) m
   where i.id = r.id and i.company_id = cid
     and i.warehouse_id is null
     and r.warehouse_id is not null
     and exists (
       select 1 from jsonb_populate_recordset(null::public.warehouses, coalesce(p_data -> 'warehouses', '[]'::jsonb)) fw
        where fw.id = r.warehouse_id and fw.kind = 'main'
     );

  -- 4) بنود الفواتير: الكمية بوحدتها الصح وتكلفتها وقت البيع، والعرض اللي اتطبّق عليها.
  select count(*) into v_in from jsonb_populate_recordset(null::public.invoice_items, coalesce(p_data -> 'invoice_items', '[]'::jsonb)) r
   where exists (select 1 from public.invoices i where i.id = r.invoice_id and i.company_id = cid);
  insert into public.invoice_items (id, user_id, company_id, created_by, invoice_id, product_id, product_name, unit, qty, price, total,
                                    discount, unit_cost, unit_factor, promo_id, promo_name, promo_kind, promo_discount, created_at)
  select coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.invoice_id,
         case when exists (select 1 from public.products p where p.id = r.product_id and p.company_id = cid) then r.product_id else null end,
         coalesce(r.product_name, ''), coalesce(r.unit, 'قطعة'), coalesce(r.qty, 0), coalesce(r.price, 0), coalesce(r.total, 0),
         coalesce(r.discount, 0), r.unit_cost, coalesce(r.unit_factor, 1),
         r.promo_id, r.promo_name, r.promo_kind, coalesce(r.promo_discount, 0), coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::public.invoice_items, coalesce(p_data -> 'invoice_items', '[]'::jsonb)) r
  where exists (select 1 from public.invoices i where i.id = r.invoice_id and i.company_id = cid)
  on conflict (id) do nothing;
  get diagnostics c = row_count;
  ins := ins || jsonb_build_object('invoice_items', c); skip := skip || jsonb_build_object('invoice_items', greatest(v_in - c, 0)); total := total + c;

  -- 5) السندات: طريقة الدفع ومرجعها معاها.
  select count(*) into v_in from jsonb_populate_recordset(null::public.payments, coalesce(p_data -> 'payments', '[]'::jsonb)) r
   where r.party_type in ('customer', 'supplier');
  insert into public.payments (id, user_id, company_id, created_by, party_type, party_id, party_name, amount, notes, method, reference, created_at)
  select coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.party_type, r.party_id, r.party_name, coalesce(r.amount, 0), r.notes,
         r.method, r.reference, coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::public.payments, coalesce(p_data -> 'payments', '[]'::jsonb)) r
  where r.party_type in ('customer', 'supplier')
  on conflict (id) do nothing;
  get diagnostics c = row_count;
  ins := ins || jsonb_build_object('payments', c); skip := skip || jsonb_build_object('payments', greatest(v_in - c, 0)); total := total + c;

  -- 6) المصروفات.
  select count(*) into v_in from jsonb_populate_recordset(null::public.expenses, coalesce(p_data -> 'expenses', '[]'::jsonb)) r where r.description is not null;
  insert into public.expenses (id, user_id, company_id, created_by, description, category, amount, receipt_path, created_at)
  select coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.description, coalesce(r.category, 'عام'), coalesce(r.amount, 0), r.receipt_path, coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::public.expenses, coalesce(p_data -> 'expenses', '[]'::jsonb)) r
  where r.description is not null
  on conflict (id) do nothing;
  get diagnostics c = row_count;
  ins := ins || jsonb_build_object('expenses', c); skip := skip || jsonb_build_object('expenses', greatest(v_in - c, 0)); total := total + c;

  -- 7) عروض الأسعار والزيارات.
  select count(*) into v_in from jsonb_populate_recordset(null::public.quotations, coalesce(p_data -> 'quotations', '[]'::jsonb)) r;
  insert into public.quotations (id, user_id, company_id, created_by, number, party_id, party_name, party_phone, items, discount, extra_charges, total, notes, created_at)
  select coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.number, r.party_id, r.party_name, r.party_phone,
         coalesce(r.items, '[]'::jsonb), coalesce(r.discount, 0), coalesce(r.extra_charges, '[]'::jsonb), coalesce(r.total, 0),
         r.notes, coalesce(r.created_at, now())
  from jsonb_populate_recordset(null::public.quotations, coalesce(p_data -> 'quotations', '[]'::jsonb)) r
  on conflict (id) do nothing;
  get diagnostics c = row_count;
  ins := ins || jsonb_build_object('quotations', c); skip := skip || jsonb_build_object('quotations', greatest(v_in - c, 0)); total := total + c;

  select count(*) into v_in from jsonb_populate_recordset(null::public.customer_visits, coalesce(p_data -> 'customer_visits', '[]'::jsonb)) r where r.customer_name is not null;
  insert into public.customer_visits (id, user_id, company_id, created_by, customer_id, customer_name, note, visited_at)
  select coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.customer_id, r.customer_name, r.note, coalesce(r.visited_at, now())
  from jsonb_populate_recordset(null::public.customer_visits, coalesce(p_data -> 'customer_visits', '[]'::jsonb)) r
  where r.customer_name is not null
  on conflict (id) do nothing;
  get diagnostics c = row_count;
  ins := ins || jsonb_build_object('customer_visits', c); skip := skip || jsonb_build_object('customer_visits', greatest(v_in - c, 0)); total := total + c;

  -- 8) الإعدادات: نفس اللي كان.
  s := p_data -> 'app_settings' -> 0;
  if s is not null and jsonb_typeof(s) = 'object' then
    insert into public.app_settings (user_id) values (uid) on conflict (user_id) do nothing;
    update public.app_settings set
      store_name = coalesce(nullif(s ->> 'store_name', ''), store_name),
      phone = s ->> 'phone', address = s ->> 'address',
      currency = coalesce(nullif(s ->> 'currency', ''), currency),
      whatsapp_country_code = coalesce(nullif(s ->> 'whatsapp_country_code', ''), whatsapp_country_code),
      pricing_mode = case when s ->> 'pricing_mode' in ('global', 'party') then s ->> 'pricing_mode' else pricing_mode end,
      invoice_footer = s ->> 'invoice_footer', rep_name = s ->> 'rep_name', rep_phone = s ->> 'rep_phone',
      -- اللوجو اللي على الفواتير المطبوعة. لو الملف مش شايله، اللي عنده بيفضل زي ما هو.
      logo_path = coalesce(s ->> 'logo_path', logo_path)
    where user_id = uid;
    update public.companies set name = coalesce(nullif(s ->> 'store_name', ''), name) where id = cid;
    total := total + 1;
  end if;

  return jsonb_build_object('inserted', ins, 'skipped', skip, 'total', total);
end;
$$;
revoke all on function public.restore_backup_v2(jsonb) from public, anon;
grant execute on function public.restore_backup_v2(jsonb) to authenticated;

create or replace function public.restore_backup_preview(p_data jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  t text;
  cnt bigint;
  inc jsonb := '{}'::jsonb;
  cur jsonb := '{}'::jsonb;
  conf jsonb := '{}'::jsonb;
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
      conf := conf || jsonb_build_object(t, 0);
    else
      if public.has_column(t, 'company_id') then
        execute format('select count(*) from public.%I where company_id = $1', t) into cnt using cid;
      else
        execute format('select count(*) from public.%I', t) into cnt;
      end if;
      cur := cur || jsonb_build_object(t, cnt);
      -- مش كل جدول ليه عمود id: product_stock مفتاحه (product_id, warehouse_id). الاستعلام ده كان
      -- بيتنفّذ على كل الجداول فبيرمي «column x.id does not exist» وبيقفل شاشة الاسترجاع كلها.
      if public.has_column(t, 'id') then
        execute format(
          'select count(*) from jsonb_populate_recordset(null::public.%1$I, $1) r where exists (select 1 from public.%1$I x where x.id = r.id)',
          t
        ) into cnt using coalesce(p_data -> t, '[]'::jsonb);
      else
        cnt := 0;
      end if;
      conf := conf || jsonb_build_object(t, cnt);
    end if;
  end loop;

  -- الفاتورة بتتصادم برقمها كمان، مش بمعرّفها بس، وده اللي كان بيسكت.
  if to_regclass('public.invoices') is not null then
    select count(*) into cnt
      from jsonb_populate_recordset(null::public.invoices, coalesce(p_data -> 'invoices', '[]'::jsonb)) r
     where r.number is not null
       and exists (select 1 from public.invoices i where i.company_id = cid and i.number = r.number);
    conf := conf || jsonb_build_object('invoices_by_number', cnt);
  end if;

  return jsonb_build_object('incoming', inc, 'current', cur, 'conflicts', conf);
end;
$$;
revoke all on function public.restore_backup_preview(jsonb) from public, anon;
grant execute on function public.restore_backup_preview(jsonb) to authenticated;
