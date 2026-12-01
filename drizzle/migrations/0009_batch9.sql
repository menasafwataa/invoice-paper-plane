-- Batch 9: quantity promotions (buy N of an item, get a discount or free bonus units).
CREATE TABLE IF NOT EXISTS public.promotions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  created_by uuid,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '',
  min_qty numeric NOT NULL CHECK (min_qty > 0),
  kind text NOT NULL CHECK (kind IN ('percent','amount','bonus')),
  value numeric NOT NULL CHECK (value > 0),
  starts_on date,
  ends_on date,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS promotions_company_idx ON public.promotions (company_id, product_id);
ALTER TABLE public.promotions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "promotions select" ON public.promotions;
CREATE POLICY "promotions select" ON public.promotions FOR SELECT TO authenticated
  USING (company_id = public.my_company_id());
DROP POLICY IF EXISTS "promotions insert" ON public.promotions;
CREATE POLICY "promotions insert" ON public.promotions FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND public.is_company_admin(company_id));
DROP POLICY IF EXISTS "promotions update" ON public.promotions;
CREATE POLICY "promotions update" ON public.promotions FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id() AND public.is_company_admin(company_id))
  WITH CHECK (company_id = public.my_company_id() AND public.is_company_admin(company_id));
DROP POLICY IF EXISTS "promotions delete" ON public.promotions;
CREATE POLICY "promotions delete" ON public.promotions FOR DELETE TO authenticated
  USING (company_id = public.my_company_id() AND public.is_company_admin(company_id));
CREATE OR REPLACE FUNCTION public._promotions_defaults() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.company_id := public.my_company_id();
  NEW.created_by := auth.uid();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS promotions_defaults ON public.promotions;
CREATE TRIGGER promotions_defaults BEFORE INSERT ON public.promotions FOR EACH ROW EXECUTE FUNCTION public._promotions_defaults();

GRANT SELECT, INSERT, UPDATE, DELETE ON public.promotions TO authenticated;
GRANT ALL ON public.promotions TO service_role;

ALTER TABLE public.invoice_items ADD COLUMN IF NOT EXISTS promo_id uuid;
ALTER TABLE public.invoice_items ADD COLUMN IF NOT EXISTS promo_name text;
ALTER TABLE public.invoice_items ADD COLUMN IF NOT EXISTS promo_kind text;
ALTER TABLE public.invoice_items ADD COLUMN IF NOT EXISTS promo_discount numeric NOT NULL DEFAULT 0;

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
