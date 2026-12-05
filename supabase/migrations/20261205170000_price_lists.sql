-- قوايم الأسعار: كل عميل له قايمة، وسعر كل صنف في كل قايمة.
--
-- القايمة هي الافتراضي في الفاتورة: أول ما تختار العميل، السطور تتحمل بسعر قايمته. وآخر سعر باع بيه
-- للعميل ده فعلًا بيتعرض جنب السطر كمرجع وضغطة واحدة تحطه. القايمة «تجزئة» بتتخلق تلقائي لكل شركة
-- وهي الافتراضية، فأي عميل جديد بيلاقي سعر من غير أي إعداد.

create table if not exists public.price_lists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  company_id uuid not null default public.my_company_id(),
  created_by uuid not null default auth.uid(),
  name text not null,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.price_list_prices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  company_id uuid not null default public.my_company_id(),
  created_by uuid not null default auth.uid(),
  list_id uuid not null references public.price_lists(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  price numeric not null check (price >= 0),
  created_at timestamptz not null default now(),
  unique (list_id, product_id)
);

create index if not exists price_list_prices_company_idx on public.price_list_prices (company_id);
create index if not exists price_list_prices_list_idx on public.price_list_prices (list_id);

alter table public.customers add column if not exists price_list_id uuid references public.price_lists(id) on delete set null;

alter table public.price_lists enable row level security;
alter table public.price_list_prices enable row level security;

drop policy if exists "company price lists select" on public.price_lists;
drop policy if exists "company price lists insert" on public.price_lists;
drop policy if exists "company price lists update" on public.price_lists;
drop policy if exists "company price lists delete" on public.price_lists;
drop policy if exists "company price prices select" on public.price_list_prices;
drop policy if exists "company price prices insert" on public.price_list_prices;
drop policy if exists "company price prices update" on public.price_list_prices;
drop policy if exists "company price prices delete" on public.price_list_prices;

create policy "company price lists select" on public.price_lists for select to authenticated
  using (company_id = public.my_company_id());
create policy "company price lists insert" on public.price_lists for insert to authenticated
  with check (company_id = public.my_company_id());
create policy "company price lists update" on public.price_lists for update to authenticated
  using (company_id = public.my_company_id()) with check (company_id = public.my_company_id());
create policy "company price lists delete" on public.price_lists for delete to authenticated
  using (public.is_company_admin(company_id));

create policy "company price prices select" on public.price_list_prices for select to authenticated
  using (company_id = public.my_company_id());
create policy "company price prices insert" on public.price_list_prices for insert to authenticated
  with check (company_id = public.my_company_id());
create policy "company price prices update" on public.price_list_prices for update to authenticated
  using (company_id = public.my_company_id()) with check (company_id = public.my_company_id());
create policy "company price prices delete" on public.price_list_prices for delete to authenticated
  using (company_id = public.my_company_id());

-- القايمة الافتراضية لكل شركة موجودة.
insert into public.price_lists (company_id, name, is_default)
select c.id, 'تجزئة', true from public.companies c
where not exists (select 1 from public.price_lists l where l.company_id = c.id and l.is_default);

-- كل صنف: سعره الحالي يتحول سعرًا في القايمة الافتراضية، عشان الفاتورة ما تلاقيش فراغ.
insert into public.price_list_prices (company_id, list_id, product_id, price)
select l.company_id, l.id, p.id, coalesce(nullif(p.sale_price, 0), 0)
from public.price_lists l
join public.products p on p.company_id = l.company_id
where l.is_default
on conflict (list_id, product_id) do nothing;

-- القايمة الافتراضية مضمونة الوجود وقت الاستخدام (شركة جديدة، أو صف اتمسح).
create or replace function public.ensure_default_price_list()
returns uuid language plpgsql security definer set search_path = public as $$
declare cid uuid := public.my_company_id(); lid uuid;
begin
  if cid is null then raise exception 'not authenticated'; end if;
  select id into lid from public.price_lists where company_id = cid and is_default limit 1;
  if lid is null then
    insert into public.price_lists (company_id, name, is_default) values (cid, 'تجزئة', true) returning id into lid;
  end if;
  return lid;
end;
$$;
revoke execute on function public.ensure_default_price_list() from public, anon;
grant execute on function public.ensure_default_price_list() to authenticated;
