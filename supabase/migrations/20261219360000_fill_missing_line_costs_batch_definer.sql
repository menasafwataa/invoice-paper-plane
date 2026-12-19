-- 20261219360000_fill_missing_line_costs_batch_definer.sql
--
-- الخطوة (ب/١) من إغلاق ثغرة التكلفة (١٩ ديسمبر ٢٠٢٦).
--
-- `fill_missing_line_costs_batch` بتقرا `products`/`invoice_items` وبتكتب `unit_cost`، وبتتنادى من
-- `src/lib/cost-backfill.ts` — وده بيفتح على شاشة الأصناف لأي مستخدم، **المندوب داخل فيهم**. فلما
-- نعمل `REVOKE` على `products.cost_price` (الخطوة ج)، الدالة دي لازم تفضل شغالة.
--
-- التحويل لـ`security definer` آمن هنا لأن:
--   • الدالة بتاخد `cid := my_company_id()` من **نفس المستخدم المستدعي**، وكل استعلام جواها مفلتر
--     بـ`cid` — مش بتوصل لبيانات شركة تانية.
--   • مش بترجّع أي مبلغ: بترجّع أعداد (`fixed`/`remaining`/`stuck`) — مفيش تسريب تكلفة.
--   • `search_path` مثبّت (`public, pg_temp`) فما ينفعش حد يزرع دالة بنفس الاسم في مسار تاني.
--
-- ROLLBACK: أعِد تعريفها بـ`security invoker set search_path = public` من الملف
-- `20261207090000_line_cost_item_fallback.sql` كما هو.

create or replace function public.fill_missing_line_costs_batch(p_limit integer default 2000)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  cid uuid := public.my_company_id();
  ids uuid[];
  n integer := 0;
  from_card integer := 0;
  left_over integer := 0;
  unfillable integer := 0;
begin
  if cid is null then
    return jsonb_build_object('fixed', 0, 'remaining', 0, 'stuck', 0);
  end if;
  if p_limit is null or p_limit < 1 then p_limit := 2000; end if;

  -- ١) الأول: فاتورة شراء للصنف بتاريخ أقدم من البيع نفسه (زي الأول بالظبط).
  select array_agg(x.id) into ids from (
    select ii.id
    from public.invoice_items ii
    join public.invoices si on si.id = ii.invoice_id
    where si.company_id = cid
      and si.invoice_type in ('cash_sale', 'credit_sale')
      and coalesce(ii.unit_cost, 0) = 0
      and ii.product_id is not null
      and exists (
        select 1
        from public.invoice_items pc
        join public.invoices pi on pi.id = pc.invoice_id
        where pi.invoice_type = 'purchase'
          and pi.company_id = cid
          and pc.product_id = ii.product_id
          and pi.created_at < si.created_at
          and coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
      )
    order by ii.created_at, ii.id
    limit p_limit
  ) x;

  if ids is not null then
    update public.invoice_items ii
    set unit_cost = c.cost
    from (
      select x.id,
             (
               select round(
                        coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) / greatest(coalesce(pc.unit_factor, 1), 1) * greatest(coalesce(x.unit_factor, 1), 1),
                        4
                      )
               from public.invoice_items pc
               join public.invoices pi on pi.id = pc.invoice_id
               where pi.invoice_type = 'purchase'
                 and pi.company_id = cid
                 and pc.product_id = x.product_id
                 and pi.created_at < x.sale_at
                 and coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
               order by pi.created_at desc, pc.id desc
               limit 1
             ) as cost
      from (
        select ii2.id, ii2.product_id, ii2.unit_factor, si2.created_at as sale_at
        from public.invoice_items ii2
        join public.invoices si2 on si2.id = ii2.invoice_id
        where ii2.id = any(ids)
      ) x
    ) c
    where ii.id = c.id
      and c.cost is not null
      and coalesce(ii.unit_cost, 0) = 0;
    get diagnostics n = row_count;
  end if;

  -- ٢) وبعدين: اللي مفيش قدامه فاتورة شراء، التكلفة من كارت الصنف نفسه.
  select array_agg(x.id) into ids from (
    select ii.id
    from public.invoice_items ii
    join public.invoices si on si.id = ii.invoice_id
    join public.products pr on pr.id = ii.product_id
    where si.company_id = cid
      and si.invoice_type in ('cash_sale', 'credit_sale')
      and coalesce(ii.unit_cost, 0) = 0
      and ii.product_id is not null
      and coalesce(pr.cost_price, 0) > 0
      and not exists (
        select 1
        from public.invoice_items pc
        join public.invoices pi on pi.id = pc.invoice_id
        where pi.invoice_type = 'purchase'
          and pi.company_id = cid
          and pc.product_id = ii.product_id
          and pi.created_at < si.created_at
          and coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
      )
    order by ii.created_at, ii.id
    limit p_limit
  ) x;

  if ids is not null then
    update public.invoice_items ii
    set unit_cost = round((coalesce(pr.cost_price, 0) * greatest(coalesce(ii.unit_factor, 1), 1))::numeric, 4)
    from public.products pr
    where ii.id = any(ids)
      and pr.id = ii.product_id
      and coalesce(ii.unit_cost, 0) = 0
      and coalesce(pr.cost_price, 0) > 0;
    get diagnostics from_card = row_count;
  end if;

  -- اللي فاضل بعد الاتنين: كل بند بيع من غير تكلفة، ومنهم اللي مفيش له لا شراء ولا سعر على الكارت.
  select count(*),
         count(*) filter (
           where coalesce(pr.cost_price, 0) <= 0
             and not exists (
               select 1
               from public.invoice_items pc
               join public.invoices pi on pi.id = pc.invoice_id
               where pi.invoice_type = 'purchase'
                 and pi.company_id = cid
                 and pc.product_id = ii.product_id
                 and pi.created_at < si.created_at
                 and coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
             )
         )
    into left_over, unfillable
  from public.invoice_items ii
  join public.invoices si on si.id = ii.invoice_id
  left join public.products pr on pr.id = ii.product_id
  where si.company_id = cid
    and si.invoice_type in ('cash_sale', 'credit_sale')
    and coalesce(ii.unit_cost, 0) = 0;

  return jsonb_build_object('fixed', n + from_card, 'remaining', left_over, 'stuck', unfillable);
end;
$$;

-- الصلاحية زي ما هي: المستخدمين المسجلين بس.
revoke all on function public.fill_missing_line_costs_batch(integer) from public, anon;
grant execute on function public.fill_missing_line_costs_batch(integer) to authenticated;
