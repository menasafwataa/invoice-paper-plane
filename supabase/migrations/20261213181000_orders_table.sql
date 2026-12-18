-- =====================================================================
-- جدولين كانوا ناقصين من الريبو: الطلبيات (public.orders) وقايمة النواقص (public.wanted_items).
--
-- الجدول موجود على القاعدة الحية (اتعمل من محرر Lovable وقت بناء لينك الطلب)، لكن مفيش أي ملف
-- في الريبو بيعرّفه — فقاعدة تتبني من الملفات كانت بتفشل عند
-- `20261213190000_public_order_daily_limit.sql` برسالة `relation "public.orders" does not exist`،
-- وده بيمنع أي اختبار كامل أو استرجاع على قاعدة جديدة.
--
-- الأعمدة مأخوذة من الكود نفسه، مش تخمين:
--   • الإدراج من التطبيق (data.ts saveOrder): customer_id, customer_name, customer_phone, items,
--     delivery_date, notes, status, id.
--   • الإدراج من لينك الطلب (public_submit_order): user_id, company_id, created_by, number,
--     customer_id, customer_name, customer_phone, items, status, notes.
--   • التحديث: status (canceled/done), invoice_id, delivery_date, notes.
--   • القراءة (types.ts Order): id, number, customer_id, customer_name, customer_phone, items,
--     delivery_date, status, notes, invoice_id, created_by, created_at, updated_at.
--   • الحد اليومي (20261213190000): company_id, created_at, source.
--   • الاسترجاع (backup-remap.ts): customer_id, invoice_id.
--
-- آمن على القاعدة الحية: كل جملة `if not exists`، والميجريشن اللي بعده (الحد اليومي) بيلاقي
-- الجدول موجود فيكمل زي ما هو. الشغلة الوحيدة اللي بتزيد على القاعدة الحية هي السياسات: وهي
-- بتمنح نفس اللي بتسمحه سياسات الفواتير (مدير الشركة أو اللي كتب الصف) — مابتوسّعش صلاحية حد.
--
-- شغّل الملف مرة واحدة، وآمن لو اتشغّل تاني.
-- =====================================================================

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  company_id uuid not null default public.my_company_id(),
  created_by uuid default auth.uid(),
  number text,
  customer_id uuid references public.customers(id) on delete set null,
  customer_name text,
  customer_phone text,
  items jsonb not null default '[]'::jsonb,
  delivery_date date,
  status text not null default 'open' check (status in ('open', 'done', 'canceled')),
  notes text,
  invoice_id uuid,
  source text not null default 'app',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Self-healing: an older copy of the table on a live database skipped the create above, so every
-- column the app writes is added when it is missing. No default is forced on an existing column.
alter table public.orders add column if not exists user_id uuid default auth.uid();
alter table public.orders add column if not exists company_id uuid default public.my_company_id();
alter table public.orders add column if not exists created_by uuid default auth.uid();
alter table public.orders add column if not exists number text;
alter table public.orders add column if not exists customer_id uuid;
alter table public.orders add column if not exists customer_name text;
alter table public.orders add column if not exists customer_phone text;
alter table public.orders add column if not exists items jsonb default '[]'::jsonb;
alter table public.orders add column if not exists delivery_date date;
alter table public.orders add column if not exists status text default 'open';
alter table public.orders add column if not exists notes text;
alter table public.orders add column if not exists invoice_id uuid;
alter table public.orders add column if not exists source text default 'app';
alter table public.orders add column if not exists created_at timestamptz default now();
alter table public.orders add column if not exists updated_at timestamptz default now();

create index if not exists orders_company_created_idx on public.orders (company_id, created_at desc);
create index if not exists orders_company_status_idx on public.orders (company_id, status);
create index if not exists orders_customer_idx on public.orders (customer_id);

alter table public.orders enable row level security;

-- نفس شكل سياسات الفواتير: كل الشركة تقرا، والكتابة لصاحب الصف أو المدير.
drop policy if exists "company orders select" on public.orders;
drop policy if exists "company orders insert" on public.orders;
drop policy if exists "company orders update" on public.orders;
drop policy if exists "company orders delete" on public.orders;

create policy "company orders select" on public.orders for select to authenticated
  using (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
create policy "company orders insert" on public.orders for insert to authenticated
  with check (company_id = public.my_company_id() AND created_by = auth.uid());
create policy "company orders update" on public.orders for update to authenticated
  using (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()))
  with check (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
create policy "company orders delete" on public.orders for delete to authenticated
  using (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));

-- العدّاد اللي بيستخدمه _next_order_seq: العمود كان بيتقرا في الدالة ومش متعرّف في أي ملف كمان.
alter table public.companies add column if not exists order_counter integer not null default 0;

grant select, insert, update, delete on public.orders to authenticated;
grant all on public.orders to service_role;

-- =====================================================================
-- قايمة النواقص (public.wanted_items): نفس الحكاية — موجودة على القاعدة الحية ومش متعرّفة في الريبو.
--
-- الأعمدة من الكود: types.ts WantedItem + data.ts addWantedItem/setWantedStatus + backup.ts
-- (بتعيد ربط customer_id و product_id وقت الاسترجاع).
-- =====================================================================

create table if not exists public.wanted_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  company_id uuid not null default public.my_company_id(),
  created_by uuid default auth.uid(),
  customer_id uuid,
  customer_name text,
  product_id uuid,
  product_name text not null default '',
  unit text,
  qty numeric not null default 0,
  order_id uuid,
  status text not null default 'open' check (status in ('open', 'ordered', 'done')),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.wanted_items add column if not exists user_id uuid default auth.uid();
alter table public.wanted_items add column if not exists company_id uuid default public.my_company_id();
alter table public.wanted_items add column if not exists created_by uuid default auth.uid();
alter table public.wanted_items add column if not exists customer_id uuid;
alter table public.wanted_items add column if not exists customer_name text;
alter table public.wanted_items add column if not exists product_id uuid;
alter table public.wanted_items add column if not exists product_name text;
alter table public.wanted_items add column if not exists unit text;
alter table public.wanted_items add column if not exists qty numeric default 0;
alter table public.wanted_items add column if not exists order_id uuid;
alter table public.wanted_items add column if not exists status text default 'open';
alter table public.wanted_items add column if not exists note text;
alter table public.wanted_items add column if not exists created_at timestamptz default now();
alter table public.wanted_items add column if not exists updated_at timestamptz default now();

create index if not exists wanted_items_company_created_idx on public.wanted_items (company_id, created_at desc);
create index if not exists wanted_items_status_idx on public.wanted_items (company_id, status);

alter table public.wanted_items enable row level security;

drop policy if exists "company wanted select" on public.wanted_items;
drop policy if exists "company wanted insert" on public.wanted_items;
drop policy if exists "company wanted update" on public.wanted_items;
drop policy if exists "company wanted delete" on public.wanted_items;

create policy "company wanted select" on public.wanted_items for select to authenticated
  using (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
create policy "company wanted insert" on public.wanted_items for insert to authenticated
  with check (company_id = public.my_company_id() AND created_by = auth.uid());
create policy "company wanted update" on public.wanted_items for update to authenticated
  using (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()))
  with check (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
create policy "company wanted delete" on public.wanted_items for delete to authenticated
  using (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));

grant select, insert, update, delete on public.wanted_items to authenticated;
grant all on public.wanted_items to service_role;
