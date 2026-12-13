-- =====================================================================
-- تكلفة الشراء بالسعر الصافي بعد خصم السطر (قرار مينا، ١٣ ديسمبر ٢٠٢٦).
--
-- قبل كده: خصم السطر في فاتورة الشراء كان بيتحسب في الإجمالي بس، والتكلفة كانت بتتسجل بالسعر
-- قبل الخصم. يعني بيشتري ١٠ كراتين بـ٢٤٠ وعليها خصم ١٠٪ (الإجمالي ٢١٦٠) والتكلفة تتسجل ٢٤٠/كرتونة
-- (٢٤٠٠) — التكلفة أعلى بـ٢٤٠ والربح أقل بنفس المقدار على كل بيع من الكمية دي.
--
-- اللي بيتغير: التكلفة (products.cost_price و invoice_items.unit_cost في سطور الشراء) بقت السعر
-- بعد خصم السطر. الفواتير القديمة ما بتتلمسش: تكلفتها متجمّدة على سطرها من يوم حفظها.
-- وكمان الدالة اللي بتملأ تكلفة سطور البيع الناقصة من فاتورة الشراء بقت تقرا السعر الصافي.
--
-- شغّل الملف مرة واحدة، وآمن لو اتشغّل تاني.
-- =====================================================================

CREATE OR REPLACE FUNCTION public._write_invoice_items(p_inv uuid, p_type text, p_items jsonb, p_warehouse uuid DEFAULT NULL)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_sign integer := public.invoice_stock_sign(p_type);
  v_is_purchase boolean := p_type IN ('purchase','purchase_return');
  it jsonb;
  v_pid uuid; v_name text; v_qty numeric; v_price numeric; v_cost numeric; v_given numeric;
  v_disc numeric; v_line numeric; v_subtotal numeric := 0; v_net numeric;
  v_factor numeric;
  v_promo uuid; v_promo_name text; v_promo_kind text; v_promo_disc numeric; v_cap numeric; v_sale_price numeric;
BEGIN
  IF uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.company_members WHERE company_id = cid AND user_id = uid) THEN
    RAISE EXCEPTION 'not a member';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = p_inv AND i.company_id = cid) THEN
    RAISE EXCEPTION 'invoice not found';
  END IF;
  PERFORM set_config('app.skip_stock_sync', '1', true);
  FOR it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := round(coalesce((it->>'qty')::numeric, 0), 3);
    v_price := round(coalesce((it->>'price')::numeric, 0), 2);
    v_name := btrim(coalesce(it->>'product_name', ''));
    v_factor := coalesce((it->>'unit_factor')::numeric, 1);
    IF v_factor <= 0 THEN v_factor := 1; END IF;
    IF v_qty <= 0 THEN RAISE EXCEPTION 'quantity must be greater than zero'; END IF;
    IF v_price < 0 THEN RAISE EXCEPTION 'price cannot be negative'; END IF;
    v_disc := least(greatest(coalesce((it->>'discount')::numeric, 0), 0), 100);
    -- السعر الصافي للوحدة بعد خصم السطر: هو ده اللي بيتسجل تكلفة للشراء (قرار مينا، ١٣ ديسمبر).
    v_net := round(v_price * (1 - v_disc / 100), 4);
    v_line := round(v_qty * v_price * (1 - v_disc / 100), 2);
    v_pid := NULL;
    IF NULLIF(it->>'product_id','') IS NOT NULL THEN
      SELECT p.id INTO v_pid FROM public.products p WHERE p.id = (it->>'product_id')::uuid AND p.company_id = cid;
    END IF;
    IF v_pid IS NULL AND v_name <> '' THEN
      SELECT p.id INTO v_pid FROM public.products p WHERE p.company_id = cid AND lower(p.name) = lower(v_name) LIMIT 1;
      IF v_pid IS NULL THEN
        INSERT INTO public.products (user_id, company_id, created_by, name, unit, cost_price, sale_price, qty, min_qty)
        VALUES (uid, cid, uid, v_name, coalesce(NULLIF(it->>'unit',''), 'قطعة'),
                CASE WHEN v_is_purchase THEN v_price ELSE 0 END, CASE WHEN v_is_purchase THEN 0 ELSE v_price END, 0, 0)
        RETURNING id INTO v_pid;
      END IF;
    END IF;
    -- Quantity promotion bookkeeping (sales only): what the offer gave away on this line.
    v_promo := NULL; v_promo_name := NULL; v_promo_kind := NULL; v_promo_disc := 0;
    IF p_type IN ('cash_sale','credit_sale') AND NULLIF(it->>'promo_name','') IS NOT NULL THEN
      v_promo_name := left(btrim(it->>'promo_name'), 120);
      v_promo_kind := CASE WHEN it->>'promo_kind' IN ('percent','amount','bonus') THEN it->>'promo_kind' ELSE 'percent' END;
      IF NULLIF(it->>'promo_id','') IS NOT NULL THEN
        SELECT pr.id INTO v_promo FROM public.promotions pr WHERE pr.id = (it->>'promo_id')::uuid AND pr.company_id = cid;
      END IF;
      SELECT coalesce(sale_price, 0) * v_factor INTO v_sale_price FROM public.products WHERE id = v_pid;
      v_cap := v_qty * CASE WHEN v_price = 0 THEN coalesce(v_sale_price, 0) ELSE v_price END;
      v_promo_disc := round(least(greatest(coalesce((it->>'promo_discount')::numeric, 0), 0), v_cap), 2);
    END IF;
    IF v_pid IS NOT NULL THEN
      SELECT cost_price INTO v_cost FROM public.products WHERE id = v_pid;
      -- Cost of one sold unit on this line (base-unit cost x the line's unit factor).
      v_cost := coalesce(v_cost, 0) * v_factor;
    ELSE
      v_cost := 0;
    END IF;
    -- The phone can freeze the cost it actually used on the line (a return carries the cost of the
    -- sale it returns). A cost it sends wins over today's card price; purchases stay at their price.
    v_given := coalesce((it->>'unit_cost')::numeric, 0);
    IF v_given > 0 AND NOT v_is_purchase THEN v_cost := round(v_given, 4); END IF;
    -- A return with no cost sent: take the cost frozen on the sale line it returns, so returning a
    -- sale takes back exactly the profit it made, even if the item's price changed since.
    IF coalesce(v_cost, 0) = 0 AND p_type = 'sale_return' AND v_pid IS NOT NULL THEN
      SELECT pc.unit_cost INTO v_cost
        FROM public.invoice_items pc
        JOIN public.invoices r ON r.ref_invoice_id = pc.invoice_id
       WHERE r.id = p_inv AND pc.product_id = v_pid AND coalesce(pc.unit_cost, 0) > 0
       ORDER BY pc.id DESC LIMIT 1;
      v_cost := coalesce(v_cost, 0);
    END IF;
    -- unit_cost stays per sold unit (profit = total - qty * unit_cost); products.cost_price is per base unit.
    -- الشراء: التكلفة بالسعر بعد خصم السطر. قبل كده كانت بالسعر قبل الخصم، فخصم المورد كان
    -- بيطلع التكلفة أعلى والربح أقل من الحقيقي.
    IF p_type = 'purchase' AND v_net > 0 THEN v_cost := v_net; END IF;
    INSERT INTO public.invoice_items (user_id, company_id, created_by, invoice_id, product_id, product_name, unit, qty, price, total, unit_cost, discount, unit_factor, promo_id, promo_name, promo_kind, promo_discount)
    VALUES (uid, cid, uid, p_inv, v_pid, v_name, coalesce(NULLIF(it->>'unit',''), 'قطعة'), v_qty, v_price, v_line, v_cost, v_disc, v_factor, v_promo, v_promo_name, v_promo_kind, v_promo_disc);
    v_subtotal := v_subtotal + v_line;
    IF v_pid IS NOT NULL THEN
      UPDATE public.products
        SET qty = qty + v_sign * v_qty * v_factor,
            cost_price = CASE WHEN p_type = 'purchase' AND v_net > 0 THEN v_net / v_factor ELSE cost_price END
        WHERE id = v_pid AND company_id = cid;
      IF p_warehouse IS NOT NULL THEN
        PERFORM public._apply_stock(v_pid, p_warehouse, v_sign * v_qty * v_factor);
      END IF;
    END IF;
  END LOOP;
  RETURN v_subtotal;
END;
$$;

-- تكلفة سطور البيع الناقصة من فاتورة الشراء: بالسعر الصافي كمان.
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
          and coalesce(nullif(pc.unit_cost, 0), nullif(round(pc.price * (1 - least(greatest(coalesce(pc.discount, 0), 0), 100) / 100), 4), 0)) > 0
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
                        coalesce(nullif(pc.unit_cost, 0), nullif(round(pc.price * (1 - least(greatest(coalesce(pc.discount, 0), 0), 100) / 100), 4), 0)) * greatest(coalesce(x.unit_factor, 1), 1),
                        4
                      )
               from public.invoice_items pc
               join public.invoices pi on pi.id = pc.invoice_id
               where pi.invoice_type = 'purchase'
                 and pi.company_id = cid
                 and pc.product_id = x.product_id
                 and pi.created_at < x.sale_at
                 and coalesce(nullif(pc.unit_cost, 0), nullif(round(pc.price * (1 - least(greatest(coalesce(pc.discount, 0), 0), 100) / 100), 4), 0)) > 0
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
          and coalesce(nullif(pc.unit_cost, 0), nullif(round(pc.price * (1 - least(greatest(coalesce(pc.discount, 0), 0), 100) / 100), 4), 0)) > 0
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
                 and coalesce(nullif(pc.unit_cost, 0), nullif(round(pc.price * (1 - least(greatest(coalesce(pc.discount, 0), 0), 100) / 100), 4), 0)) > 0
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

revoke execute on function public._write_invoice_items(uuid, text, jsonb, uuid) from public, anon;
grant execute on function public._write_invoice_items(uuid, text, jsonb, uuid) to authenticated;
revoke execute on function public.fill_missing_line_costs_batch(integer) from public, anon;
grant execute on function public.fill_missing_line_costs_batch(integer) to authenticated;
