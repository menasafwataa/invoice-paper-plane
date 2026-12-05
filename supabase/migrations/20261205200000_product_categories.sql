-- أقسام الأصناف: قسم لكل صنف + جدول أقسام لكل شركة.
-- شغّله مرة واحدة في محرر SQL. آمن لو اتشغّل تاني.

create table if not exists public.product_categories (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  unique (company_id, name)
);

alter table public.products add column if not exists category_id uuid references public.product_categories(id) on delete set null;
create index if not exists products_category_idx on public.products(category_id);

alter table public.product_categories enable row level security;

drop policy if exists product_categories_company on public.product_categories;
create policy product_categories_company on public.product_categories
  for all to authenticated
  using (company_id = public.my_company_id())
  with check (company_id = public.my_company_id());

grant select, insert, update, delete on public.product_categories to authenticated;

-- الأقسام الجاهزة: للشركات الموجودة، ولأي شركة جديدة بعد كده
insert into public.product_categories (company_id, name)
select c.id, d.name
  from public.companies c
  cross join (values ('آيس كريم'), ('مجمدات'), ('حلويات'), ('مشروبات'), ('بقالة')) as d(name)
on conflict (company_id, name) do nothing;

create or replace function public.seed_product_categories()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.product_categories (company_id, name)
  select new.id, d.name
    from (values ('آيس كريم'), ('مجمدات'), ('حلويات'), ('مشروبات'), ('بقالة')) as d(name)
  on conflict (company_id, name) do nothing;
  return new;
end;
$$;

drop trigger if exists seed_product_categories on public.companies;
create trigger seed_product_categories after insert on public.companies
for each row execute function public.seed_product_categories();

-- كتالوج صفحة الطلب: نفس اللي كان، وبيضيف اسم القسم على كل صنف (v = 3).
create or replace function public.public_order_catalog(p_token uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
DECLARE
  v_company public.companies%rowtype;
  v_list uuid;
  v_items jsonb;
BEGIN
  SELECT * INTO v_company FROM public.companies WHERE public_order_token = p_token;
  IF v_company.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'link', 'v', 3);
  END IF;

  SELECT id INTO v_list FROM public.price_lists
   WHERE company_id = v_company.id AND is_default LIMIT 1;

  -- السعر بيرجع بس لو الشركة فعّلت عرض الأسعار؛ غير كده الاسم والوحدة والقسم وبس.
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id,
           'name', p.name,
           'unit', p.unit,
           'category', coalesce(c.name, ''),
           'price', CASE WHEN v_company.public_order_show_prices THEN coalesce(plp.price, p.sale_price) ELSE NULL END)
         ORDER BY coalesce(c.name, ''), p.name), '[]'::jsonb)
    INTO v_items
    FROM public.products p
    LEFT JOIN public.product_categories c ON c.id = p.category_id
    LEFT JOIN public.price_list_prices plp
           ON plp.list_id = v_list AND plp.product_id = p.id
   WHERE p.company_id = v_company.id;

  RETURN jsonb_build_object('ok', true, 'company', coalesce(v_company.name, ''), 'items', v_items,
                            'show_prices', v_company.public_order_show_prices, 'v', 3);
END;
$$;

revoke all on function public.public_order_catalog(uuid) from public;
grant execute on function public.public_order_catalog(uuid) to anon, authenticated;
