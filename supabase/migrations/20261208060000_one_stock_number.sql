-- رقم واحد للمخزون.
--
-- القاعدة اللي التطبيق بيمشي عليها من batch7: products.qty هو إجمالي الشركة، وجدول product_stock
-- هو توزيعه على المخازن، ومجموع صفوفه لازم يساوي الإجمالي بالظبط. كل مسار بيكتب الاتنين مع بعض
-- (فاتورة، تعديل، حذف، مرتجع)، والتعديل اليدوي لكمية الصنف بينزل على المخزن الرئيسي من trigger.
--
-- اللي كسر القاعدة: كميات دخلت على products.qty من غير ما تعدّي على أي مخزن —
--   • الفواتير المستوردة من البرنامج القديم (stock_applied = false، ومفيش مخزن أصلاً)،
--   • الفواتير القديمة اللي اتسجلت قبل ما يبقى للفاتورة مخزن (warehouse_id = null)،
--   • أي استرجاع نسخة قديمة كان بيرجّع الأصناف من غير توزيعها على المخازن.
-- النتيجة: شاشة الأصناف تقرا products.qty، وشاشة المخازن تقرا product_stock، والرقمين مختلفين.
--
-- الملف ده بيوحّدهم: الفرق بيتحط على المخزن الرئيسي، فيبقى مجموع المخازن = إجمالي الصنف.
-- آمن لو اتشغّل أكتر من مرة: المرة التانية بتلاقي الفرق صفر ومش بتعمل حاجة.

-- 1) فين الرقمين مختلفين؟ (للعرض والتأكد، مش بيغيّر حاجة)
create or replace function public.stock_drift()
returns table (product_id uuid, company_id uuid, name text, qty numeric, in_warehouses numeric, diff numeric)
language sql stable security definer set search_path = public as $$
  select p.id, p.company_id, p.name, coalesce(p.qty, 0),
         coalesce((select sum(s.qty) from public.product_stock s where s.product_id = p.id), 0),
         coalesce(p.qty, 0) - coalesce((select sum(s.qty) from public.product_stock s where s.product_id = p.id), 0)
  from public.products p
  where coalesce(p.qty, 0) <> coalesce((select sum(s.qty) from public.product_stock s where s.product_id = p.id), 0)
$$;
revoke execute on function public.stock_drift() from public, anon;
grant execute on function public.stock_drift() to authenticated;

-- 2) التوحيد: الفرق كله على المخزن الرئيسي، والصنف اللي مالوش صفوف خالص بياخد صف كامل.
--    بيرجّع عدد الأصناف اللي اتظبطت.
create or replace function public.reconcile_product_stock(p_company uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  cid uuid := coalesce(p_company, public.my_company_id());
  every_company boolean := false;
  r record;
  w uuid;
  d numeric;
  n integer := 0;
begin
  -- جوه التطبيق لازم يكون مدير. من محرر SQL (مفيش مستخدم) بيشتغل على كل الشركات، كل واحدة لوحدها.
  if auth.uid() is null then
    every_company := true;
  elsif cid is null or not public.is_company_admin(cid) then
    raise exception 'only the owner or a manager can reconcile stock';
  end if;

  for r in
    select p.id, p.company_id, coalesce(p.qty, 0) as qty,
           coalesce((select sum(s.qty) from public.product_stock s where s.product_id = p.id), 0) as in_wh
    from public.products p
    where every_company or p.company_id = cid
  loop
    d := r.qty - r.in_wh;
    continue when d = 0;
    w := public._ensure_main_warehouse(r.company_id);
    perform public._apply_stock(r.id, w, d);
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke execute on function public.reconcile_product_stock(uuid) from public, anon;
grant execute on function public.reconcile_product_stock(uuid) to authenticated;

-- 3) مرة واحدة على كل الشركات.
select public.reconcile_product_stock();

-- 4) من هنا ورايح: أي مسار بيكتب على product_stock لوحده بيصحّح الإجمالي، وأي مسار بيكتب على
--    products.qty لوحده بينزل على المخزن الرئيسي (trigger sync_product_stock الموجود). الاتنين
--    بيفضلوا متساويين، والشاشتين بتقروا نفس الرقم.
create or replace function public._stock_total_follows_warehouses()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  pid uuid := coalesce(new.product_id, old.product_id);
  total numeric;
begin
  if current_setting('app.skip_stock_sync', true) = '1' then return coalesce(new, old); end if;
  select coalesce(sum(qty), 0) into total from public.product_stock where product_id = pid;
  -- الإجمالي بيتكتب من غير ما يرجع يتحرك على المخزن الرئيسي تاني (ده كان هيلف على نفسه).
  perform set_config('app.skip_stock_sync', '1', true);
  update public.products set qty = total where id = pid and coalesce(qty, 0) <> total;
  perform set_config('app.skip_stock_sync', '', true);
  return coalesce(new, old);
end;
$$;
drop trigger if exists stock_total_follows_warehouses on public.product_stock;
create trigger stock_total_follows_warehouses
  after insert or update or delete on public.product_stock
  for each row execute function public._stock_total_follows_warehouses();
