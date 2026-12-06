-- Freeze the cost on the sale line, so a later change to an item's price never rewrites the
-- profit of a month already closed.
--
-- What already happens: _write_invoice_items snapshots products.cost_price x the line's unit
-- factor into invoice_items.unit_cost when the line is written, and the profit screen reads that
-- snapshot whenever it is above zero. What this adds:
--   1. A unit_cost sent with the line is used as it is (the phone froze it: a return carries the
--      cost of the sale it returns, and an edit keeps the line's own cost).
--   2. A sale return that sends no cost takes the cost frozen on the sale line it returns.
--   3. Editing an invoice no longer re-prices its old lines: update_invoice carries each existing
--      line's frozen cost over to the rewritten line.
-- No stored cost above zero is ever overwritten, and nothing here touches rows already saved.
-- Safe to run more than once.

CREATE OR REPLACE FUNCTION public._write_invoice_items(p_inv uuid, p_type text, p_items jsonb, p_warehouse uuid DEFAULT NULL)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_sign integer := public.invoice_stock_sign(p_type);
  v_is_purchase boolean := p_type IN ('purchase','purchase_return');
  it jsonb;
  v_pid uuid; v_name text; v_qty numeric; v_price numeric; v_cost numeric; v_given numeric;
  v_disc numeric; v_line numeric; v_subtotal numeric := 0;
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
    IF p_type = 'purchase' AND v_price > 0 THEN v_cost := v_price; END IF;
    INSERT INTO public.invoice_items (user_id, company_id, created_by, invoice_id, product_id, product_name, unit, qty, price, total, unit_cost, discount, unit_factor, promo_id, promo_name, promo_kind, promo_discount)
    VALUES (uid, cid, uid, p_inv, v_pid, v_name, coalesce(NULLIF(it->>'unit',''), 'قطعة'), v_qty, v_price, v_line, v_cost, v_disc, v_factor, v_promo, v_promo_name, v_promo_kind, v_promo_disc);
    v_subtotal := v_subtotal + v_line;
    IF v_pid IS NOT NULL THEN
      UPDATE public.products
        SET qty = qty + v_sign * v_qty * v_factor,
            cost_price = CASE WHEN p_type = 'purchase' AND v_price > 0 THEN v_price / v_factor ELSE cost_price END
        WHERE id = v_pid AND company_id = cid;
      IF p_warehouse IS NOT NULL THEN
        PERFORM public._apply_stock(v_pid, p_warehouse, v_sign * v_qty * v_factor);
      END IF;
    END IF;
  END LOOP;
  RETURN v_subtotal;
END;
$$;

-- Editing an invoice rewrites its lines, so the frozen cost has to travel with them: without this
-- an edit re-prices every line at today's card cost and quietly changes an old month's profit.
CREATE OR REPLACE FUNCTION public.update_invoice(p_id uuid, p_invoice jsonb, p_items jsonb)
RETURNS public.invoices
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_old public.invoices;
  v_party_id uuid := NULLIF(p_invoice->>'party_id','')::uuid;
  v_party_name text := NULLIF(btrim(coalesce(p_invoice->>'party_name','')), '');
  v_party_phone text;
  v_is_supplier boolean;
  v_is_return boolean;
  v_subtotal numeric; v_extras jsonb; v_extra numeric; v_discount numeric; v_total numeric; v_paid numeric;
  v_sign integer;
  v_inv public.invoices;
  v_prev jsonb := '{}'::jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('invoice_seq:' || cid::text));
  SELECT * INTO v_old FROM public.invoices WHERE id = p_id AND company_id = cid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice not found'; END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'invoice needs at least one item';
  END IF;
  IF EXISTS (SELECT 1 FROM public.invoices WHERE ref_invoice_id = p_id AND company_id = cid) THEN
    RAISE EXCEPTION 'invoice has returns and cannot be edited';
  END IF;
  -- The cost frozen on each line of this invoice, before its lines are rewritten.
  SELECT coalesce(jsonb_object_agg(pc.product_id::text, pc.unit_cost), '{}'::jsonb) INTO v_prev
    FROM public.invoice_items pc
   WHERE pc.invoice_id = p_id AND pc.company_id = cid
     AND pc.product_id IS NOT NULL AND coalesce(pc.unit_cost, 0) > 0;
  IF v_prev <> '{}'::jsonb THEN
    SELECT jsonb_agg(
             CASE WHEN coalesce((x->>'unit_cost')::numeric, 0) > 0 THEN x
                  WHEN v_prev ? (x->>'product_id')
                    THEN x || jsonb_build_object('unit_cost', (v_prev->>(x->>'product_id'))::numeric)
                  ELSE x END)
      INTO p_items FROM jsonb_array_elements(p_items) x;
  END IF;
  v_is_supplier := v_old.invoice_type IN ('purchase','purchase_return');
  v_is_return := v_old.invoice_type IN ('sale_return','purchase_return');
  IF v_old.stock_applied THEN
    PERFORM public._reverse_invoice_stock(p_id);
  END IF;
  DELETE FROM public.invoice_items WHERE invoice_id = p_id AND company_id = cid;
  IF v_party_id IS NOT NULL THEN
    IF v_is_supplier THEN
      SELECT id, phone INTO v_party_id, v_party_phone FROM public.suppliers WHERE id = v_party_id AND company_id = cid;
    ELSE
      SELECT id, phone INTO v_party_id, v_party_phone FROM public.customers WHERE id = v_party_id AND company_id = cid;
    END IF;
  END IF;
  IF v_party_id IS NULL AND v_party_name IS NOT NULL THEN
    IF v_is_supplier THEN
      SELECT id, phone INTO v_party_id, v_party_phone FROM public.suppliers WHERE company_id = cid AND lower(name) = lower(v_party_name) LIMIT 1;
      IF v_party_id IS NULL THEN
        INSERT INTO public.suppliers (user_id, company_id, created_by, name) VALUES (uid, cid, uid, v_party_name) RETURNING id INTO v_party_id;
      END IF;
    ELSE
      SELECT id, phone INTO v_party_id, v_party_phone FROM public.customers WHERE company_id = cid AND lower(name) = lower(v_party_name) LIMIT 1;
      IF v_party_id IS NULL THEN
        INSERT INTO public.customers (user_id, company_id, created_by, name) VALUES (uid, cid, uid, v_party_name) RETURNING id INTO v_party_id;
      END IF;
    END IF;
  END IF;
  v_subtotal := public._write_invoice_items(p_id, v_old.invoice_type, p_items, v_old.warehouse_id);
  v_discount := round(coalesce((p_invoice->>'discount')::numeric, 0), 2);
  IF v_discount < 0 OR v_discount > v_subtotal THEN RAISE EXCEPTION 'invalid discount'; END IF;
  v_extras := public._clean_extras(p_invoice->'extra_charges');
  SELECT coalesce(sum((x->>'amount')::numeric), 0) INTO v_extra FROM jsonb_array_elements(v_extras) x;
  v_total := round(v_subtotal - v_discount + v_extra, 2);
  v_paid := CASE WHEN v_is_return THEN 0 WHEN v_old.invoice_type = 'cash_sale' THEN v_total ELSE round(coalesce((p_invoice->>'paid_amount')::numeric, 0), 2) END;
  IF v_paid < 0 OR v_paid > v_total THEN RAISE EXCEPTION 'invalid paid amount'; END IF;
  UPDATE public.invoices
    SET party_id = v_party_id, party_name = v_party_name, party_phone = v_party_phone,
        extra_charges = v_extras, extra_total = v_extra, subtotal = v_subtotal, discount = v_discount, total = v_total, paid_amount = v_paid,
        notes = NULLIF(p_invoice->>'notes',''), stock_applied = true
    WHERE id = p_id AND company_id = cid RETURNING * INTO v_inv;
  PERFORM public._check_return_limits(p_id);
  RETURN v_inv;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_invoice(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_invoice(uuid, jsonb, jsonb) TO authenticated;
