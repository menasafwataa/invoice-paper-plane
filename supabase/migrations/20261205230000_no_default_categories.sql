-- إلغاء الأقسام الجاهزة: كل حساب يبدأ بأقسامه هو، من غير أي أقسام مزروعة، ومن غير حد أقصى للعدد.
-- الأصناف اللي كانت مربوطة بقسم جاهز بتتحول «بدون قسم» (البيانات بتفضل زي ما هي، مفيش صنف بيتحذف)،
-- وبعدها الأقسام الجاهزة نفسها بتتشال.

-- 1) وقف الزرع للشركات الجديدة
drop trigger if exists seed_product_categories on public.companies;

create or replace function public.seed_product_categories()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- مفيش أقسام افتراضية: الحساب بيبدأ فاضي، وصاحبه يعمل أقسامه.
  return new;
end;
$$;

-- 2) الأصناف اللي في قسم جاهز تتحول بدون قسم (مش بتتحذف)
update public.products p
   set category_id = null
 where p.category_id in (
   select c.id from public.product_categories c
    where c.name in ('آيس كريم', 'مجمدات', 'حلويات', 'مشروبات', 'بقالة')
 );

-- 3) الأقسام الجاهزة تتشال
delete from public.product_categories
 where name in ('آيس كريم', 'مجمدات', 'حلويات', 'مشروبات', 'بقالة');
