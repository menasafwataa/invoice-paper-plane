-- بنود قديمة من غير تكلفة: فاتورة الشراء الأول، وكارت الصنف لو مفيش فاتورة.
--
-- ليه الملف ده: fill_missing_line_costs_batch كانت بتصلّح بس البنود اللي قدامها فاتورة شراء بتاريخ أقدم
-- من البيع. صنف اتضاف بكارت وباع من غيره ما كانش ليه أي طريقة يتصلّح، فالبند يفضل «من غير تكلفة» للأبد
-- والشاشة تقول لصاحب الحساب «سجّل سعر الشراء» — ويسجّله، والبند يرجع زي ما هو. ده كان عيب في التصميم
-- مش في الاستخدام.
--
-- القاعدة دلوقتي (قرار صاحب الحساب، ٧ ديسمبر):
--   ١) لو في فاتورة شراء للصنف بتاريخ أقدم من البيع → التكلفة منها. ده الأول زي ما هو بالظبط، وهو
--      الحقيقة التاريخية اللي البند لازم ياخدها.
--   ٢) لو مفيش فاتورة شراء أقدم من البيع → سعر الشراء اللي على كارت الصنف (products.cost_price)،
--      مضروب في معامل الوحدة بتاعة البند.
-- مفيش فاتورة شراء بتتخلق، ومفيش حركة مخزن، ورصيد مورد ما بيتغيّرش: التعديل على بند البيع نفسه بس.
-- وبرضه: أي بند عليه تكلفة مسجّلة فوق الصفر ما بيتلمسش أبدًا — الشرط coalesce(unit_cost,0)=0 في كل خطوة.
--
-- استثناء مقصود لقاعدة «التاريخ ما بيتغيّرش» (قرار صاحب الحساب، ٧ ديسمبر ٢٠٢٦):
-- القاعدة الأصلية إن تغيير سعر أي صنف ما بيغيّرش فاتورة قديمة ولا سعر قديم ولا أرباح فترة اتقفلت، وإن
-- البند اللي مفيش له تكلفة تاريخية يفضل من غير تكلفة. البنود دي اتفق عليها كاستثناء واحد بس: بتتاخد
-- من كارت الصنف مرة واحدة، وبتتكتب على البند نفسه (invoice_items.unit_cost)، وبعد كده البند متجمّد —
-- تغيير سعر الصنف بكرة ما بيحرّكش البند ده ولا أرباح أي فترة، لأن حساب الربح بيقرا unit_cost اللي على
-- البند ومش بيبص على كارت الصنف خالص. اللي بيقرا الكود ده بعدين: ده مش سكربت بيحدّث الأرباح كل شوية،
-- ده تصليح مرة واحدة لنقص بيانات، وسيبه استثناء وما ترجّعهوش لقاعدة عامة.
--
-- بترجّع:
--   fixed     = كام بند اتصلح في النداء ده (فاتورة شراء + كارت الصنف)
--   remaining = كام بند بيع لسه من غير تكلفة في الشركة
--   stuck     = منهم كام بند مش هيتصلح أبدًا: لا فاتورة شراء أقدم من البيع ولا سعر على كارت الصنف
-- التطبيق بينادي عليها ورا بعض لحد ما remaining يبقى صفر أو مفيش جديد، وكل نداء بيشتغل على اللي لسه
-- صفر، فلو النت قطع بيكمّل من نفسه بعدين.
--
-- الدالة القديمة fill_missing_line_costs سايبها زي ما هي.
--
-- شغّله مرة واحدة في محرر SQL. آمن لو اتشغّل تاني (create or replace، ومفيش أي حذف).

create or replace function public.fill_missing_line_costs_batch(p_limit integer default 2000)
returns jsonb language plpgsql security invoker set search_path = public as $$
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

revoke all on function public.fill_missing_line_costs_batch(integer) from public, anon;
grant execute on function public.fill_missing_line_costs_batch(integer) to authenticated;
