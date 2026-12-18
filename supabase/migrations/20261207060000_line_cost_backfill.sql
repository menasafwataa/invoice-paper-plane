-- بنود قديمة من غير تكلفة: التصليح بقى دفعات صغيرة، ومن فاتورة شراء أقدم من البيع نفسه.
--
-- ليه الملف ده: الدالة القديمة fill_missing_line_costs بتعدّل كل بنود البيع اللي اتسجلت من غير تكلفة
-- في الشركة كلها في UPDATE واحد. مع 67 ألف بند ده بيعدّي الـ8 ثواني بتاعة الـauthenticated، فالطلب
-- بيرجع تايم أوت والتطبيق بيقول «جرّب تحفظ التكلفة تاني» — شغل نصّه اتعمل ومفيش طريقة تعرف هيكمّل ولا لأ.
--
-- القاعدة اللي بتمشي عليها الدالة دي (قرار صاحب الحساب): التكلفة اللي بتتحط على بند قديم لازم تكون
-- حقيقة تاريخية — سعر شراء اتسجل في فاتورة شراء بتاريخ أقدم من تاريخ البيع نفسه. مفيش أي رجوع لسعر
-- الشراء اللي على كارت الصنف النهارده، عشان تغيير سعر الصنف ما يغيّرش أرباح فترة قديمة.
-- البند اللي مفيش قدامه أي فاتورة شراء بيفضل من غير تكلفة، وبيتقال للتطبيق إنه «stuck» عشان يسميه
-- لصاحبه ويصلّح الصنف بنفسه.
--
-- بترجّع:
--   fixed     = كام بند اتصلح في النداء ده
--   remaining = كام بند لسه من غير تكلفة في الشركة
--   stuck     = منهم كام بند مش هيتصلح أبدًا لأن مفيش فاتورة شراء أقدم من البيع للصنف ده
-- التطبيق بينادي عليها ورا بعض لحد ما remaining يبقى صفر، ولو النت قطع بيكمّل من نفسه بعدين لأن كل
-- نداء بيشتغل على اللي لسه صفر. البنود اللي مش هتتصلح ما بتقفش الطابور: النداء بيختار بس اللي ليه
-- تكلفة تتاخد، فاللي فاضل بيتقال بصراحة بدل ما يتزنق.
--
-- الدالة القديمة fill_missing_line_costs سايبها زي ما هي: أي سكربت أو نسخة قديمة بتنده عليها تفضل شغالة.
--
-- شغّله مرة واحدة في محرر SQL. آمن لو اتشغّل تاني.

create or replace function public.fill_missing_line_costs_batch(p_limit integer default 2000)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  cid uuid := public.my_company_id();
  ids uuid[];
  n integer := 0;
  left_over integer := 0;
  unfillable integer := 0;
begin
  if cid is null then
    return jsonb_build_object('fixed', 0, 'remaining', 0, 'stuck', 0);
  end if;
  if p_limit is null or p_limit < 1 then p_limit := 2000; end if;

  -- البنود اللي هتتصلح في النداء ده: أقدمها الأول، وبس اللي قدامها فاتورة شراء أقدم من البيع
  -- (اللي ملهاش مصدر تاريخي مش بيتاخد، عشان ما يقفش الطابور).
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
    -- التكلفة من آخر فاتورة شراء اتسجلت قبل البيع نفسه، مضروبة في معامل الوحدة بتاعة البند.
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

  -- اللي فاضل: كل بند بيع من غير تكلفة، ومنهم اللي مفيش قدامه فاتورة شراء أقدم من البيع.
  select count(*),
         count(*) filter (
           where not exists (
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
  where si.company_id = cid
    and si.invoice_type in ('cash_sale', 'credit_sale')
    and coalesce(ii.unit_cost, 0) = 0;

  return jsonb_build_object('fixed', n, 'remaining', left_over, 'stuck', unfillable);
end;
$$;
revoke all on function public.fill_missing_line_costs_batch(integer) from public, anon;
grant execute on function public.fill_missing_line_costs_batch(integer) to authenticated;
