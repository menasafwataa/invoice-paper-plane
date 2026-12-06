-- قسمين جاهزين وبس: «بقالة» و«مشروبات». «آيس كريم» و«حلويات» و«مجمدات» بيتشالوا.
-- أصناف الأقسام اللي بتتشال بتتحول «بدون قسم» (مفيش صنف بيتحذف)، وعدد الأقسام مفتوح بلا حد أقصى.

-- 1) الزرع يبقى على القسمين وبس (للشركات الجديدة كمان)
drop trigger if exists seed_product_categories on public.companies;

create or replace function public.seed_product_categories()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.product_categories (company_id, name)
  select new.id, d.name
    from (values ('بقالة'), ('مشروبات')) as d(name)
  on conflict (company_id, name) do nothing;
  return new;
end;
$$;

create trigger seed_product_categories after insert on public.companies
for each row execute function public.seed_product_categories();

-- 2) أصناف الأقسام الملغية تتحول «بدون قسم»
update public.products p
   set category_id = null
 where p.category_id in (
   select c.id from public.product_categories c
    where c.name in ('آيس كريم', 'حلويات', 'مجمدات')
 );

-- 3) الأقسام الملغية تتشال
delete from public.product_categories
 where name in ('آيس كريم', 'حلويات', 'مجمدات');
