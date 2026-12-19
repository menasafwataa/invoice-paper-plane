-- 20261219390000_fill_missing_line_costs_pass_definer.sql
--
-- الخطوة (ب/٤) من إغلاق ثغرة التكلفة (١٩ ديسمبر ٢٠٢٦).
--
-- `fill_missing_line_costs_pass` بتقرا `products.cost_price` وبتكتب `unit_cost`، وشغالة
-- `security invoker`. مفيش باراميتر شركة عندها أصلًا — `cid := my_company_id()` من المستدعي وكل
-- استعلام جواها مفلتر بيه، ومش بترجّع أي مبلغ (أعداد). فالتحويل لـ`definer` ما بيوسّعش وصول.
--
-- ROLLBACK: أعِد تعريفها من `20261209120000_sync_live_functions.sql` كما هو.

CREATE OR REPLACE FUNCTION public.fill_missing_line_costs_pass(p_limit integer DEFAULT 5000, p_do_last boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  cid uuid := public.my_company_id();
  ids uuid[];
  n_before integer := 0;
  n_card integer := 0;
  n_last integer := 0;
  left_over integer := 0;
  unfillable integer := 0;
begin
  if cid is null then
    return jsonb_build_object('fixed_purchase_before', 0, 'fixed_card', 0, 'fixed_last_purchase', 0, 'remaining', 0, 'stuck', 0);
  end if;
  if p_limit is null or p_limit < 1 then p_limit := 5000; end if;

  -- ١) فاتورة شراء للصنف بتاريخ أقدم من البيع.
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
    get diagnostics n_before = row_count;
  end if;

  -- ٢) مفيش فاتورة أقدم: سعر كارت الصنف.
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
    get diagnostics n_card = row_count;
  end if;

  -- ٣) لسه من غير تكلفة: آخر سعر شراء للصنف من أي فاتورة شراء (الأحدث تاريخًا)، × معامل الوحدة.
  -- متوقفة لحد ما صاحب الحساب يوافق على كتابة سعر شراء تاريخه بعد البيع.
  if coalesce(p_do_last, false) then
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
                 and coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
               order by pi.created_at desc, pc.id desc
               limit 1
             ) as cost
      from (
        select ii2.id, ii2.product_id, ii2.unit_factor
        from public.invoice_items ii2
        where ii2.id = any(ids)
      ) x
    ) c
    where ii.id = c.id
      and c.cost is not null
      and coalesce(ii.unit_cost, 0) = 0;
    get diagnostics n_last = row_count;
  end if;
  end if;

  -- اللي فاضل بعد التلات خطوات، ومنهم اللي مالهوش أي سعر خالص.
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

  return jsonb_build_object(
    'fixed_purchase_before', n_before,
    'fixed_card', n_card,
    'fixed_last_purchase', n_last,
    'remaining', left_over,
    'stuck', unfillable
  );
end;
$function$;

revoke all on function public.fill_missing_line_costs_pass(integer, boolean) from public, anon;
grant execute on function public.fill_missing_line_costs_pass(integer, boolean) to authenticated;
