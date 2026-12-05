-- Cheques (شيكات): a customer's cheque written for a later date.
--
-- A cheque is not money yet: it only becomes a collection on the day it clears. So it lives in its
-- own table and does not touch the customer's balance until it is marked محصل — at that moment the
-- app records an ordinary payment with method 'شيك', which is what every balance already counts.
-- Marking it مرتجع removes that payment again, so a bounced cheque never flatters the balance.

create table if not exists public.cheques (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  company_id uuid not null default public.my_company_id(),
  created_by uuid not null default auth.uid(),
  customer_id uuid references public.customers(id) on delete cascade,
  customer_name text,
  amount numeric not null check (amount > 0),
  cheque_number text,
  bank text,
  due_date date not null,
  status text not null default 'pending' check (status in ('pending', 'collected', 'returned')),
  collected_at timestamptz,
  returned_at timestamptz,
  payment_id uuid,
  notes text,
  created_at timestamptz not null default now()
);

-- Self-healing: if an older copy of this table already exists, "create table if not exists" above
-- skipped it, so add any column the app writes but the table is missing. Safe to run any number of times.
alter table public.cheques add column if not exists user_id uuid default auth.uid();
alter table public.cheques add column if not exists company_id uuid default public.my_company_id();
alter table public.cheques add column if not exists created_by uuid default auth.uid();
alter table public.cheques add column if not exists customer_id uuid references public.customers(id) on delete cascade;
alter table public.cheques add column if not exists customer_name text;
alter table public.cheques add column if not exists amount numeric;
alter table public.cheques add column if not exists cheque_number text;
alter table public.cheques add column if not exists bank text;
alter table public.cheques add column if not exists due_date date;
alter table public.cheques add column if not exists status text default 'pending';
alter table public.cheques add column if not exists collected_at timestamptz;
alter table public.cheques add column if not exists returned_at timestamptz;
alter table public.cheques add column if not exists payment_id uuid;
alter table public.cheques add column if not exists notes text;
alter table public.cheques add column if not exists created_at timestamptz default now();

create index if not exists cheques_company_due_idx on public.cheques (company_id, due_date);
create index if not exists cheques_company_status_idx on public.cheques (company_id, status);

alter table public.cheques enable row level security;

drop policy if exists "company cheques select" on public.cheques;
drop policy if exists "company cheques insert" on public.cheques;
drop policy if exists "company cheques update" on public.cheques;
drop policy if exists "company cheques delete" on public.cheques;

create policy "company cheques select" on public.cheques for select to authenticated
  using (company_id = public.my_company_id());
create policy "company cheques insert" on public.cheques for insert to authenticated
  with check (company_id = public.my_company_id());
create policy "company cheques update" on public.cheques for update to authenticated
  using (company_id = public.my_company_id()) with check (company_id = public.my_company_id());
create policy "company cheques delete" on public.cheques for delete to authenticated
  using (company_id = public.my_company_id());
