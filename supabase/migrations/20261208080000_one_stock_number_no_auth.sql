-- رقم واحد للمخزون — النسخة اللي بتشتغل من محرر SQL من غير مستخدم مسجل.
--
-- ليه: النسخة الأولى كانت بتنادي public.my_company_id() جوه تعريف الدالة، والنداء ده بيحصل
-- لحظة تشغيل الدالة قبل أي فحص، فلما اتنفذت من المحرر (مفيش جلسة) طلعت رسالة
-- «Failed to check user auth status» والملف وقف.
--
-- في النسخة دي مفيش أي نداء على الجلسة غير محمي:
--   • _session_uid() بتحاول تقرا المستخدم، ولو البيئة رفضت (محرر SQL) بترجع null بدل ما ترمي.
--   • من التطبيق (مستخدم مسجل): الشركة بتتحدد من الجلسة، ولازم يكون مدير.
--   • من محرر SQL (مفيش مستخدم): بيلف على كل الشركات، كل واحدة لوحدها.
--
-- القاعدة: products.qty إجمالي الصنف في الشركة، وproduct_stock توزيعه على المخازن، ومجموع
-- صفوفه لازم يساوي الإجمالي. الفرق اللي دخل من غير مخزن (فواتير مستوردة، وفواتير قديمة قبل
-- ما يبقى للفاتورة مخزن) بيتحط على المخزن الرئيسي.
--
-- آمن لو اتشغّل أكتر من مرة: المرة التانية بتلاقي الفرق صفر ومش بتعمل حاجة.

-- 0) المستخدم الحالي، أو null لو مفيش جلسة (محرر SQL). مفيش استثناء بيطلع لبره.
create or replace function public._session_uid()
returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  begin
    return auth.uid();
  exception when others then
    return null;
  end;
end;
$$;
revoke execute on function public._session_uid() from public, anon;
grant execute on function public._session_uid() to authenticated;

-- 1) فين الرقمين مختلفين؟ (النسخة القديمة من غير معامل بتتشال عشان ما يبقاش فيه اسمين لنفس الدالة)
drop function if exists public.stock_drift();
create or replace function public.stock_drift(p_company uuid default null)
returns table (product_id uuid, company_id uuid, name text, qty numeric, in_warehouses numeric, diff numeric)
language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := public._session_uid();
  cid uuid := p_company;
begin
  -- من التطبيق: شركة المستخدم بس، ومش بيتقدر يبص على شركة تانية.
  if uid is not null then
    cid := public.my_company_id();
  end if;
  return query
    select p.id, p.company_id, p.name, coalesce(p.qty, 0),
           coalesce((select sum(s.qty) from public.product_stock s where s.product_id = p.id), 0),
           coalesce(p.qty, 0) - coalesce((select sum(s.qty) from public.product_stock s where s.product_id = p.id), 0)
    from public.products p
    where (cid is null or p.company_id = cid)
      and coalesce(p.qty, 0) <> coalesce((select sum(s.qty) from public.product_stock s where s.product_id = p.id), 0);
end;
$$;
revoke execute on function public.stock_drift(uuid) from public, anon;
grant execute on function public.stock_drift(uuid) to authenticated;

-- 2) التوحيد. بيرجّع عدد الأصناف اللي اتظبطت.
create or replace function public.reconcile_product_stock(p_company uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  uid uuid := public._session_uid();
  cid uuid := p_company;
  every_company boolean := false;
  r record;
  w uuid;
  d numeric;
  n integer := 0;
begin
  if uid is null then
    -- من محرر SQL: كل الشركات (أو الشركة المطلوبة). مفيش أي اعتماد على الجلسة.
    every_company := true;
  else
    if cid is null then cid := public.my_company_id(); end if;
    if cid is null or not public.is_company_admin(cid) then
      raise exception 'only the owner or a manager can reconcile stock';
    end if;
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

-- 3) من هنا ورايح: أي كتابة على المخازن لوحدها بتصحّح الإجمالي، من غير ما ترجع تحرّك المخزن
--    الرئيسي تاني (مفيش لف على النفس).
create or replace function public._stock_total_follows_warehouses()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  pid uuid := coalesce(new.product_id, old.product_id);
  total numeric;
begin
  if current_setting('app.skip_stock_sync', true) = '1' then return coalesce(new, old); end if;
  select coalesce(sum(qty), 0) into total from public.product_stock where product_id = pid;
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

-- 4) مرة واحدة. بيرجّع عدد الأصناف اللي اتظبطت في كل الشركات.
select public.reconcile_product_stock();
