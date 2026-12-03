-- Zero-cost sale lines: first from the item's last purchase invoice, then, for items that have
-- no purchase to take it from, from the cost entered on the item card (times the line's unit
-- factor). A line that already has a cost above zero is never touched.
CREATE OR REPLACE FUNCTION public.fill_missing_line_costs(p_company uuid DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  cid uuid := coalesce(p_company, public.my_company_id());
  every_company boolean := false;
  n integer := 0;
  m integer := 0;
BEGIN
  IF cid IS NULL THEN
    -- Inside the app a user always has a company. With no user at all (the SQL editor) this
    -- runs over every company, each one matched only against its own data.
    IF auth.uid() IS NULL THEN every_company := true; ELSE RETURN 0; END IF;
  END IF;

  -- 1) From the last purchase invoice of the item (older lines carry it in price).
  WITH last_cost AS (
    SELECT DISTINCT ON (pi.company_id, pc.product_id)
           pi.company_id, pc.product_id,
           coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) AS cost
    FROM public.invoice_items pc
    JOIN public.invoices pi ON pi.id = pc.invoice_id
    WHERE pi.invoice_type = 'purchase'
      AND pc.product_id IS NOT NULL
      AND coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
      AND (every_company OR pi.company_id = cid)
    ORDER BY pi.company_id, pc.product_id, pi.created_at DESC, pc.id DESC
  )
  UPDATE public.invoice_items ii
  SET unit_cost = round(lc.cost * greatest(coalesce(ii.unit_factor, 1), 1), 4)
  FROM public.invoices si, last_cost lc
  WHERE si.id = ii.invoice_id
    AND si.invoice_type IN ('cash_sale', 'credit_sale')
    AND coalesce(ii.unit_cost, 0) = 0
    AND ii.product_id = lc.product_id
    AND si.company_id IS NOT DISTINCT FROM lc.company_id;
  GET DIAGNOSTICS n = ROW_COUNT;

  -- 2) Still zero: the item has no purchase to take it from, so use the cost on its card.
  UPDATE public.invoice_items ii
  SET unit_cost = round(p.cost_price * greatest(coalesce(ii.unit_factor, 1), 1), 4)
  FROM public.invoices si, public.products p
  WHERE si.id = ii.invoice_id
    AND si.invoice_type IN ('cash_sale', 'credit_sale')
    AND coalesce(ii.unit_cost, 0) = 0
    AND ii.product_id = p.id
    AND coalesce(p.cost_price, 0) > 0
    AND (every_company OR si.company_id = cid);
  GET DIAGNOSTICS m = ROW_COUNT;

  RETURN n + m;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.fill_missing_line_costs(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fill_missing_line_costs(uuid) TO authenticated;
