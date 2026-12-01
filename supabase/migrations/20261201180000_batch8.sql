-- Batch 8: multiple units per product (piece/carton with a conversion factor),
-- company logo for invoices (branding bucket), and unit-aware stock math.

-- Company logo bucket (public read so printed/PDF invoices can show it).
DO $body$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'storage') THEN
    EXECUTE $$INSERT INTO storage.buckets (id, name, public) VALUES ('branding', 'branding', true) ON CONFLICT (id) DO NOTHING$$;
    EXECUTE $$CREATE POLICY "branding read" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'branding')$$;
    EXECUTE $$CREATE POLICY "branding write" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'branding')$$;
    EXECUTE $$CREATE POLICY "branding update" ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'branding')$$;
  END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $body$;

ALTER TABLE public.app_settings ADD COLUMN IF NOT EXISTS logo_path text;

-- Fixed monthly salary per member (paid with the commission in the dues report).
ALTER TABLE public.member_targets ADD COLUMN IF NOT EXISTS salary numeric NOT NULL DEFAULT 0;

-- A second sellable unit (e.g. a carton of 12 pieces). unit2_factor is how many
-- base units one unit2 holds; 0/NULL means the product has no second unit.
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS unit2_name text;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS unit2_factor numeric;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS unit2_price numeric;

-- How many base units each sold unit on this line holds (1 for the base unit).
ALTER TABLE public.invoice_items ADD COLUMN IF NOT EXISTS unit_factor numeric NOT NULL DEFAULT 1;

-- Invoice lines: stock moves by qty * unit_factor (base units).
CREATE OR REPLACE FUNCTION public._write_invoice_items(p_inv uuid, p_type text, p_items jsonb, p_warehouse uuid DEFAULT NULL)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_sign integer := public.invoice_stock_sign(p_type);
  v_is_purchase boolean := p_type IN ('purchase','purchase_return');
  it jsonb;
  v_pid uuid; v_name text; v_qty numeric; v_price numeric; v_cost numeric;
  v_disc numeric; v_line numeric; v_subtotal numeric := 0;
  v_factor numeric;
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
    IF v_pid IS NOT NULL THEN
      SELECT cost_price INTO v_cost FROM public.products WHERE id = v_pid;
      -- Cost of one sold unit on this line (base-unit cost x the line's unit factor).
      v_cost := coalesce(v_cost, 0) * v_factor;
    ELSE
      v_cost := 0;
    END IF;
    -- unit_cost stays per sold unit (profit = total - qty * unit_cost); products.cost_price is per base unit.
    IF p_type = 'purchase' AND v_price > 0 THEN v_cost := v_price; END IF;
    INSERT INTO public.invoice_items (user_id, company_id, created_by, invoice_id, product_id, product_name, unit, qty, price, total, unit_cost, discount, unit_factor)
    VALUES (uid, cid, uid, p_inv, v_pid, v_name, coalesce(NULLIF(it->>'unit',''), 'قطعة'), v_qty, v_price, v_line, v_cost, v_disc, v_factor);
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

-- Reverses the stock effect of an invoice (used before edit/delete). Unit-aware.
CREATE OR REPLACE FUNCTION public._reverse_invoice_stock(p_inv uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_old public.invoices;
  v_sign integer;
  r record;
BEGIN
  SELECT * INTO v_old FROM public.invoices WHERE id = p_inv;
  IF NOT FOUND OR NOT v_old.stock_applied THEN RETURN; END IF;
  PERFORM set_config('app.skip_stock_sync', '1', true);
  v_sign := public.invoice_stock_sign(v_old.invoice_type);
  FOR r IN SELECT product_id, sum(qty * coalesce(unit_factor, 1)) AS q FROM public.invoice_items WHERE invoice_id = p_inv AND product_id IS NOT NULL GROUP BY product_id LOOP
    UPDATE public.products SET qty = qty - v_sign * r.q WHERE id = r.product_id;
    IF v_old.warehouse_id IS NOT NULL THEN
      PERFORM public._apply_stock(r.product_id, v_old.warehouse_id, -v_sign * r.q);
    END IF;
  END LOOP;
END;
$$;

-- Return quantities are compared in base units so a return in pieces cannot
-- exceed what was sold in cartons (and vice versa).
CREATE OR REPLACE FUNCTION public._check_return_limits(p_inv uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  cid uuid := public.my_company_id();
  v_ref uuid;
  r record;
BEGIN
  SELECT ref_invoice_id INTO v_ref FROM public.invoices WHERE id = p_inv AND company_id = cid;
  IF v_ref IS NULL THEN RETURN; END IF;
  FOR r IN
    SELECT it.product_id, it.product_name,
      (SELECT coalesce(sum(o.qty * coalesce(o.unit_factor, 1)), 0) FROM public.invoice_items o WHERE o.invoice_id = v_ref AND o.product_id = it.product_id) AS sold,
      (SELECT coalesce(sum(x.qty * coalesce(x.unit_factor, 1)), 0) FROM public.invoice_items x JOIN public.invoices xi ON xi.id = x.invoice_id
         WHERE xi.ref_invoice_id = v_ref AND xi.company_id = cid AND x.product_id = it.product_id) AS returned
    FROM public.invoice_items it WHERE it.invoice_id = p_inv AND it.product_id IS NOT NULL
    GROUP BY it.product_id, it.product_name
  LOOP
    IF r.returned > r.sold THEN
      RAISE EXCEPTION 'return quantity of "%" exceeds what the original invoice sold', r.product_name;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.invoice_items it WHERE it.invoice_id = p_inv AND (it.product_id IS NULL OR NOT EXISTS
      (SELECT 1 FROM public.invoice_items o WHERE o.invoice_id = v_ref AND o.product_id = it.product_id))) THEN
    RAISE EXCEPTION 'return contains a product that is not on the original invoice';
  END IF;
END;
$$;
