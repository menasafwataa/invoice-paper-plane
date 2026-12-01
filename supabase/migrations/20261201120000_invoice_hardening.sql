-- Invoice hardening: server-side totals, never-reused numbers, cost snapshot per line,
-- returns linked to (and checked against) the original invoice, atomic new-product creation,
-- and invoice editing. Safe to run more than once.

ALTER TABLE public.app_settings ADD COLUMN IF NOT EXISTS invoice_counter integer NOT NULL DEFAULT 0;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS ref_invoice_id uuid REFERENCES public.invoices(id) ON DELETE SET NULL;
ALTER TABLE public.invoice_items ADD COLUMN IF NOT EXISTS unit_cost numeric;

UPDATE public.app_settings s
SET invoice_counter = greatest(s.invoice_counter, coalesce((
  SELECT max(NULLIF(regexp_replace(i.number, '\D', '', 'g'), '')::integer) FROM public.invoices i WHERE i.user_id = s.user_id), 0));

-- Backfill cost snapshot from the product's current cost for sales/returns and from the price for purchases.
UPDATE public.invoice_items it
SET unit_cost = CASE
  WHEN (SELECT i.invoice_type FROM public.invoices i WHERE i.id = it.invoice_id) IN ('purchase','purchase_return') THEN it.price
  ELSE coalesce((SELECT p.cost_price FROM public.products p WHERE p.id = it.product_id), 0) END
WHERE it.unit_cost IS NULL;

-- Writes the lines of an invoice, resolves or creates products, moves stock. Returns the subtotal.
CREATE OR REPLACE FUNCTION public._write_invoice_items(p_inv uuid, p_type text, p_items jsonb)
RETURNS numeric LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  v_sign integer := public.invoice_stock_sign(p_type);
  v_is_purchase boolean := p_type IN ('purchase','purchase_return');
  it jsonb;
  v_pid uuid; v_name text; v_qty numeric; v_price numeric; v_cost numeric;
  v_subtotal numeric := 0;
BEGIN
  FOR it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := round(coalesce((it->>'qty')::numeric, 0), 3);
    v_price := round(coalesce((it->>'price')::numeric, 0), 2);
    v_name := btrim(coalesce(it->>'product_name', ''));
    IF v_qty <= 0 THEN RAISE EXCEPTION 'quantity must be greater than zero'; END IF;
    IF v_price < 0 THEN RAISE EXCEPTION 'price cannot be negative'; END IF;

    v_pid := NULL;
    IF NULLIF(it->>'product_id','') IS NOT NULL THEN
      SELECT p.id INTO v_pid FROM public.products p WHERE p.id = (it->>'product_id')::uuid AND p.user_id = uid;
    END IF;
    IF v_pid IS NULL AND v_name <> '' THEN
      SELECT p.id INTO v_pid FROM public.products p WHERE p.user_id = uid AND lower(p.name) = lower(v_name) LIMIT 1;
      IF v_pid IS NULL THEN
        INSERT INTO public.products (user_id, name, unit, cost_price, sale_price, qty, min_qty)
        VALUES (uid, v_name, coalesce(NULLIF(it->>'unit',''), 'قطعة'),
                CASE WHEN v_is_purchase THEN v_price ELSE 0 END, CASE WHEN v_is_purchase THEN 0 ELSE v_price END, 0, 0)
        RETURNING id INTO v_pid;
      END IF;
    END IF;

    IF v_pid IS NOT NULL THEN
      SELECT cost_price INTO v_cost FROM public.products WHERE id = v_pid;
    ELSE
      v_cost := 0;
    END IF;
    IF p_type = 'purchase' AND v_price > 0 THEN v_cost := v_price; END IF;

    INSERT INTO public.invoice_items (user_id, invoice_id, product_id, product_name, unit, qty, price, total, unit_cost)
    VALUES (uid, p_inv, v_pid, v_name, coalesce(NULLIF(it->>'unit',''), 'قطعة'), v_qty, v_price, round(v_qty * v_price, 2), v_cost);
    v_subtotal := v_subtotal + round(v_qty * v_price, 2);

    IF v_pid IS NOT NULL THEN
      UPDATE public.products
        SET qty = qty + v_sign * v_qty,
            cost_price = CASE WHEN p_type = 'purchase' AND v_price > 0 THEN v_price ELSE cost_price END
        WHERE id = v_pid AND user_id = uid;
    END IF;
  END LOOP;
  RETURN v_subtotal;
END;
$$;

-- A return cannot give back more of a product than the original invoice sold (minus earlier returns of it).
CREATE OR REPLACE FUNCTION public._check_return_limits(p_inv uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  v_ref uuid;
  v_type text;
  r record;
BEGIN
  SELECT ref_invoice_id, invoice_type INTO v_ref, v_type FROM public.invoices WHERE id = p_inv AND user_id = uid;
  IF v_ref IS NULL THEN RETURN; END IF;
  FOR r IN
    SELECT it.product_id, it.product_name,
      (SELECT coalesce(sum(o.qty), 0) FROM public.invoice_items o WHERE o.invoice_id = v_ref AND o.product_id = it.product_id) AS sold,
      (SELECT coalesce(sum(x.qty), 0) FROM public.invoice_items x JOIN public.invoices xi ON xi.id = x.invoice_id
         WHERE xi.ref_invoice_id = v_ref AND xi.user_id = uid AND x.product_id = it.product_id) AS returned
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

CREATE OR REPLACE FUNCTION public.save_invoice(p_invoice jsonb, p_items jsonb)
RETURNS public.invoices
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  v_type text := p_invoice->>'invoice_type';
  v_party_id uuid := NULLIF(p_invoice->>'party_id','')::uuid;
  v_party_name text := NULLIF(btrim(coalesce(p_invoice->>'party_name','')), '');
  v_party_phone text;
  v_is_supplier boolean := v_type IN ('purchase','purchase_return');
  v_is_return boolean := v_type IN ('sale_return','purchase_return');
  v_ref uuid := NULLIF(p_invoice->>'ref_invoice_id','')::uuid;
  v_seq integer;
  v_prefix text;
  v_inv public.invoices;
  v_subtotal numeric; v_discount numeric; v_total numeric; v_paid numeric;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF v_type NOT IN ('cash_sale','credit_sale','purchase','sale_return','purchase_return') THEN
    RAISE EXCEPTION 'invalid invoice type';
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'invoice needs at least one item';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('invoice_seq:' || uid::text));

  IF v_ref IS NOT NULL THEN
    IF NOT v_is_return OR NOT EXISTS (
      SELECT 1 FROM public.invoices o WHERE o.id = v_ref AND o.user_id = uid
        AND o.invoice_type = CASE WHEN v_type = 'sale_return' THEN 'credit_sale' ELSE 'purchase' END
        OR (o.id = v_ref AND o.user_id = uid AND v_type = 'sale_return' AND o.invoice_type = 'cash_sale')
    ) THEN
      RAISE EXCEPTION 'invalid original invoice for this return';
    END IF;
  END IF;

  IF v_party_id IS NOT NULL THEN
    IF v_is_supplier THEN
      SELECT id, phone INTO v_party_id, v_party_phone FROM public.suppliers WHERE id = v_party_id AND user_id = uid;
    ELSE
      SELECT id, phone INTO v_party_id, v_party_phone FROM public.customers WHERE id = v_party_id AND user_id = uid;
    END IF;
  END IF;
  IF v_party_id IS NULL AND v_party_name IS NOT NULL THEN
    IF v_is_supplier THEN
      SELECT id, phone INTO v_party_id, v_party_phone FROM public.suppliers WHERE user_id = uid AND lower(name) = lower(v_party_name) LIMIT 1;
      IF v_party_id IS NULL THEN
        INSERT INTO public.suppliers (user_id, name) VALUES (uid, v_party_name) RETURNING id INTO v_party_id;
      END IF;
    ELSE
      SELECT id, phone INTO v_party_id, v_party_phone FROM public.customers WHERE user_id = uid AND lower(name) = lower(v_party_name) LIMIT 1;
      IF v_party_id IS NULL THEN
        INSERT INTO public.customers (user_id, name) VALUES (uid, v_party_name) RETURNING id INTO v_party_id;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.app_settings (user_id) VALUES (uid) ON CONFLICT (user_id) DO NOTHING;
  UPDATE public.app_settings
    SET invoice_counter = greatest(invoice_counter,
      coalesce((SELECT max(NULLIF(regexp_replace(number, '\D', '', 'g'), '')::integer) FROM public.invoices WHERE user_id = uid), 0)) + 1
    WHERE user_id = uid
    RETURNING invoice_counter INTO v_seq;
  v_prefix := CASE v_type WHEN 'cash_sale' THEN 'CS' WHEN 'credit_sale' THEN 'CR' WHEN 'purchase' THEN 'PU' WHEN 'sale_return' THEN 'SR' ELSE 'PR' END;

  INSERT INTO public.invoices (user_id, number, invoice_type, party_id, party_name, party_phone, subtotal, discount, total, paid_amount, notes, stock_applied, ref_invoice_id)
  VALUES (uid, v_prefix || '-' || lpad(v_seq::text, 5, '0'), v_type, v_party_id, v_party_name, v_party_phone, 0, 0, 0, 0,
          NULLIF(p_invoice->>'notes',''), true, v_ref)
  RETURNING * INTO v_inv;

  v_subtotal := public._write_invoice_items(v_inv.id, v_type, p_items);
  v_discount := round(coalesce((p_invoice->>'discount')::numeric, 0), 2);
  IF v_discount < 0 OR v_discount > v_subtotal THEN RAISE EXCEPTION 'invalid discount'; END IF;
  v_total := round(v_subtotal - v_discount, 2);
  v_paid := CASE WHEN v_is_return THEN 0 WHEN v_type = 'cash_sale' THEN v_total ELSE round(coalesce((p_invoice->>'paid_amount')::numeric, 0), 2) END;
  IF v_paid < 0 OR v_paid > v_total THEN RAISE EXCEPTION 'invalid paid amount'; END IF;

  UPDATE public.invoices SET subtotal = v_subtotal, discount = v_discount, total = v_total, paid_amount = v_paid
    WHERE id = v_inv.id RETURNING * INTO v_inv;
  PERFORM public._check_return_limits(v_inv.id);
  RETURN v_inv;
END;
$$;

-- Edit an existing invoice: stock effect of the old lines is reversed, the new lines are applied.
-- The number, type and date stay the same. An invoice that already has returns cannot be edited.
CREATE OR REPLACE FUNCTION public.update_invoice(p_id uuid, p_invoice jsonb, p_items jsonb)
RETURNS public.invoices
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  v_old public.invoices;
  v_party_id uuid := NULLIF(p_invoice->>'party_id','')::uuid;
  v_party_name text := NULLIF(btrim(coalesce(p_invoice->>'party_name','')), '');
  v_party_phone text;
  v_is_supplier boolean;
  v_is_return boolean;
  v_subtotal numeric; v_discount numeric; v_total numeric; v_paid numeric;
  v_sign integer;
  v_inv public.invoices;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('invoice_seq:' || uid::text));
  SELECT * INTO v_old FROM public.invoices WHERE id = p_id AND user_id = uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice not found'; END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'invoice needs at least one item';
  END IF;
  IF EXISTS (SELECT 1 FROM public.invoices WHERE ref_invoice_id = p_id AND user_id = uid) THEN
    RAISE EXCEPTION 'invoice has returns and cannot be edited';
  END IF;
  v_is_supplier := v_old.invoice_type IN ('purchase','purchase_return');
  v_is_return := v_old.invoice_type IN ('sale_return','purchase_return');

  -- reverse the old stock effect, then drop the old lines
  IF v_old.stock_applied THEN
    v_sign := public.invoice_stock_sign(v_old.invoice_type);
    UPDATE public.products p SET qty = p.qty - v_sign * s.q
      FROM (SELECT product_id, sum(qty) AS q FROM public.invoice_items WHERE invoice_id = p_id AND product_id IS NOT NULL GROUP BY product_id) s
      WHERE p.id = s.product_id AND p.user_id = uid;
  END IF;
  DELETE FROM public.invoice_items WHERE invoice_id = p_id AND user_id = uid;

  IF v_party_id IS NOT NULL THEN
    IF v_is_supplier THEN
      SELECT id, phone INTO v_party_id, v_party_phone FROM public.suppliers WHERE id = v_party_id AND user_id = uid;
    ELSE
      SELECT id, phone INTO v_party_id, v_party_phone FROM public.customers WHERE id = v_party_id AND user_id = uid;
    END IF;
  END IF;
  IF v_party_id IS NULL AND v_party_name IS NOT NULL THEN
    IF v_is_supplier THEN
      SELECT id, phone INTO v_party_id, v_party_phone FROM public.suppliers WHERE user_id = uid AND lower(name) = lower(v_party_name) LIMIT 1;
      IF v_party_id IS NULL THEN
        INSERT INTO public.suppliers (user_id, name) VALUES (uid, v_party_name) RETURNING id INTO v_party_id;
      END IF;
    ELSE
      SELECT id, phone INTO v_party_id, v_party_phone FROM public.customers WHERE user_id = uid AND lower(name) = lower(v_party_name) LIMIT 1;
      IF v_party_id IS NULL THEN
        INSERT INTO public.customers (user_id, name) VALUES (uid, v_party_name) RETURNING id INTO v_party_id;
      END IF;
    END IF;
  END IF;

  v_subtotal := public._write_invoice_items(p_id, v_old.invoice_type, p_items);
  v_discount := round(coalesce((p_invoice->>'discount')::numeric, 0), 2);
  IF v_discount < 0 OR v_discount > v_subtotal THEN RAISE EXCEPTION 'invalid discount'; END IF;
  v_total := round(v_subtotal - v_discount, 2);
  v_paid := CASE WHEN v_is_return THEN 0 WHEN v_old.invoice_type = 'cash_sale' THEN v_total ELSE round(coalesce((p_invoice->>'paid_amount')::numeric, 0), 2) END;
  IF v_paid < 0 OR v_paid > v_total THEN RAISE EXCEPTION 'invalid paid amount'; END IF;

  UPDATE public.invoices
    SET party_id = v_party_id, party_name = v_party_name, party_phone = v_party_phone,
        subtotal = v_subtotal, discount = v_discount, total = v_total, paid_amount = v_paid,
        notes = NULLIF(p_invoice->>'notes',''), stock_applied = true
    WHERE id = p_id AND user_id = uid RETURNING * INTO v_inv;
  PERFORM public._check_return_limits(p_id);
  RETURN v_inv;
END;
$$;

REVOKE EXECUTE ON FUNCTION public._write_invoice_items(uuid, text, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public._check_return_limits(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.save_invoice(jsonb, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.update_invoice(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._write_invoice_items(uuid, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public._check_return_limits(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_invoice(jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_invoice(uuid, jsonb, jsonb) TO authenticated;
