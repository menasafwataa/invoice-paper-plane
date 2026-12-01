-- Batch 7: warehouses + transfers, activity log, manager notifications,
-- return-without-original gating, receipt photos, rep stock fix.

-- Receipt photos bucket (only where Supabase Storage exists).
DO $body$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'storage') THEN
    EXECUTE $$INSERT INTO storage.buckets (id, name, public) VALUES ('receipts', 'receipts', false) ON CONFLICT (id) DO NOTHING$$;
    EXECUTE $$CREATE POLICY "receipts read" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'receipts')$$;
    EXECUTE $$CREATE POLICY "receipts write" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'receipts')$$;
  END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $body$;

ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS receipt_path text;

-- Warehouses
CREATE TABLE IF NOT EXISTS public.warehouses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL DEFAULT public.my_company_id(),
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'main' CHECK (kind IN ('main','vehicle')),
  member_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.warehouses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "warehouses select" ON public.warehouses;
CREATE POLICY "warehouses select" ON public.warehouses FOR SELECT TO authenticated USING (company_id = public.my_company_id());
DROP POLICY IF EXISTS "warehouses write" ON public.warehouses;
CREATE POLICY "warehouses write" ON public.warehouses FOR INSERT TO authenticated WITH CHECK (company_id = public.my_company_id() AND public.is_company_admin(company_id));
DROP POLICY IF EXISTS "warehouses update" ON public.warehouses;
CREATE POLICY "warehouses update" ON public.warehouses FOR UPDATE TO authenticated USING (public.is_company_admin(company_id)) WITH CHECK (public.is_company_admin(company_id));
DROP POLICY IF EXISTS "warehouses delete" ON public.warehouses;
CREATE POLICY "warehouses delete" ON public.warehouses FOR DELETE TO authenticated USING (public.is_company_admin(company_id));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.warehouses TO authenticated;
GRANT ALL ON public.warehouses TO service_role;

-- Every company gets a main warehouse; existing stock lands there.
CREATE OR REPLACE FUNCTION public._ensure_main_warehouse(cid uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE w uuid;
BEGIN
  SELECT id INTO w FROM public.warehouses WHERE company_id = cid AND kind = 'main' ORDER BY created_at LIMIT 1;
  IF w IS NULL THEN
    INSERT INTO public.warehouses (company_id, name, kind) VALUES (cid, 'المخزن الرئيسي', 'main') RETURNING id INTO w;
  END IF;
  RETURN w;
END;
$$;

CREATE OR REPLACE FUNCTION public._company_main_warehouse()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public._ensure_main_warehouse(NEW.id);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS company_main_warehouse ON public.companies;
CREATE TRIGGER company_main_warehouse AFTER INSERT ON public.companies FOR EACH ROW EXECUTE FUNCTION public._company_main_warehouse();

CREATE TABLE IF NOT EXISTS public.product_stock (
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  warehouse_id uuid NOT NULL REFERENCES public.warehouses(id) ON DELETE CASCADE,
  qty numeric NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, warehouse_id)
);
ALTER TABLE public.product_stock ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "product_stock select" ON public.product_stock;
CREATE POLICY "product_stock select" ON public.product_stock FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.warehouses w WHERE w.id = warehouse_id AND w.company_id = public.my_company_id()));
GRANT SELECT ON public.product_stock TO authenticated;
GRANT ALL ON public.product_stock TO service_role;

-- Seed per-warehouse stock from the current totals (once).
INSERT INTO public.product_stock (product_id, warehouse_id, qty)
SELECT p.id, public._ensure_main_warehouse(p.company_id), p.qty FROM public.products p
ON CONFLICT (product_id, warehouse_id) DO NOTHING;


-- Manual product edits (opening stock, product form) sync to the main warehouse.
CREATE OR REPLACE FUNCTION public._sync_product_stock()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE w uuid; d numeric;
BEGIN
  IF current_setting('app.skip_stock_sync', true) = '1' THEN RETURN coalesce(NEW, OLD); END IF;
  IF TG_OP = 'INSERT' THEN
    d := NEW.qty;
  ELSIF TG_OP = 'UPDATE' THEN
    d := NEW.qty - OLD.qty;
  ELSE
    RETURN coalesce(NEW, OLD);
  END IF;
  IF d <> 0 THEN
    w := public._ensure_main_warehouse(NEW.company_id);
    PERFORM public._apply_stock(NEW.id, w, d);
  END IF;
  RETURN coalesce(NEW, OLD);
END;
$$;
DROP TRIGGER IF EXISTS sync_product_stock ON public.products;
CREATE TRIGGER sync_product_stock AFTER INSERT OR UPDATE OF qty ON public.products FOR EACH ROW EXECUTE FUNCTION public._sync_product_stock();

-- Invoice lines adjust the stock of the invoice's warehouse.
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS warehouse_id uuid;

-- Per-product per-warehouse adjustment; products.qty stays the company-wide total.
CREATE OR REPLACE FUNCTION public._apply_stock(p_product uuid, p_warehouse uuid, p_delta numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.product_stock (product_id, warehouse_id, qty) VALUES (p_product, p_warehouse, p_delta)
  ON CONFLICT (product_id, warehouse_id) DO UPDATE SET qty = product_stock.qty + p_delta;
END;
$$;

CREATE TABLE IF NOT EXISTS public.stock_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL DEFAULT public.my_company_id(),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  from_warehouse uuid NOT NULL,
  to_warehouse uuid NOT NULL,
  product_id uuid NOT NULL,
  product_name text,
  qty numeric NOT NULL CHECK (qty > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.stock_transfers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "transfers select" ON public.stock_transfers;
CREATE POLICY "transfers select" ON public.stock_transfers FOR SELECT TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
GRANT SELECT ON public.stock_transfers TO authenticated;
GRANT ALL ON public.stock_transfers TO service_role;

CREATE OR REPLACE FUNCTION public.transfer_stock(p_from uuid, p_to uuid, p_product uuid, p_qty numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_have numeric;
  v_name text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  IF p_qty <= 0 THEN RAISE EXCEPTION 'quantity must be greater than zero'; END IF;
  IF p_from = p_to THEN RAISE EXCEPTION 'cannot transfer to the same warehouse'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id = p_from AND company_id = cid)
     OR NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id = p_to AND company_id = cid) THEN
    RAISE EXCEPTION 'invalid warehouse';
  END IF;
  -- A rep moves stock only out of their own vehicle; admins move between any warehouses.
  IF NOT public.is_company_admin(cid) AND NOT EXISTS (
    SELECT 1 FROM public.warehouses WHERE id = p_from AND company_id = cid AND kind = 'vehicle' AND member_id = uid
  ) THEN
    RAISE EXCEPTION 'only a manager can transfer from this warehouse';
  END IF;
  SELECT coalesce(qty, 0) INTO v_have FROM public.product_stock WHERE product_id = p_product AND warehouse_id = p_from;
  IF coalesce(v_have, 0) < p_qty THEN RAISE EXCEPTION 'not enough stock in the source warehouse'; END IF;
  PERFORM public._apply_stock(p_product, p_from, -p_qty);
  PERFORM public._apply_stock(p_product, p_to, p_qty);
  SELECT name INTO v_name FROM public.products WHERE id = p_product;
  INSERT INTO public.stock_transfers (company_id, created_by, from_warehouse, to_warehouse, product_id, product_name, qty)
  VALUES (cid, uid, p_from, p_to, p_product, v_name, p_qty);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.transfer_stock(uuid, uuid, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_stock(uuid, uuid, uuid, numeric) TO authenticated;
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
    ELSE
      v_cost := 0;
    END IF;
    IF p_type = 'purchase' AND v_price > 0 THEN v_cost := v_price; END IF;
    INSERT INTO public.invoice_items (user_id, company_id, created_by, invoice_id, product_id, product_name, unit, qty, price, total, unit_cost, discount)
    VALUES (uid, cid, uid, p_inv, v_pid, v_name, coalesce(NULLIF(it->>'unit',''), 'قطعة'), v_qty, v_price, v_line, v_cost, v_disc);
    v_subtotal := v_subtotal + v_line;
    IF v_pid IS NOT NULL THEN
      UPDATE public.products
        SET qty = qty + v_sign * v_qty,
            cost_price = CASE WHEN p_type = 'purchase' AND v_price > 0 THEN v_price ELSE cost_price END
        WHERE id = v_pid AND company_id = cid;
      IF p_warehouse IS NOT NULL THEN
        PERFORM public._apply_stock(v_pid, p_warehouse, v_sign * v_qty);
      END IF;
    END IF;
  END LOOP;
  RETURN v_subtotal;
END;
$$;

CREATE OR REPLACE FUNCTION public.save_invoice(p_invoice jsonb, p_items jsonb)
RETURNS public.invoices
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_type text := p_invoice->>'invoice_type';
  v_party_id uuid := NULLIF(p_invoice->>'party_id','')::uuid;
  v_party_name text := NULLIF(btrim(coalesce(p_invoice->>'party_name','')), '');
  v_party_phone text;
  v_is_supplier boolean := v_type IN ('purchase','purchase_return');
  v_is_return boolean := v_type IN ('sale_return','purchase_return');
  v_ref uuid := NULLIF(p_invoice->>'ref_invoice_id','')::uuid;
  v_seq integer;
  v_prefix text;
  v_rep text;
  v_inv public.invoices;
  v_wh uuid;
  v_subtotal numeric; v_extras jsonb; v_extra numeric; v_discount numeric; v_total numeric; v_paid numeric;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  IF v_type NOT IN ('cash_sale','credit_sale','purchase','sale_return','purchase_return') THEN
    RAISE EXCEPTION 'invalid invoice type';
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'invoice needs at least one item';
  END IF;
  IF v_is_return AND v_ref IS NULL AND NOT public.is_company_admin(cid) THEN
    RAISE EXCEPTION 'return without the original invoice needs a manager';
  END IF;
  v_wh := NULLIF(p_invoice->>'warehouse_id','')::uuid;
  IF v_wh IS NULL THEN v_wh := public._ensure_main_warehouse(cid); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id = v_wh AND company_id = cid) THEN
    RAISE EXCEPTION 'invalid warehouse';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('invoice_seq:' || cid::text));
  IF v_ref IS NOT NULL THEN
    IF NOT v_is_return OR NOT EXISTS (
      SELECT 1 FROM public.invoices o WHERE o.id = v_ref AND o.company_id = cid
        AND o.invoice_type = CASE WHEN v_type = 'sale_return' THEN 'credit_sale' ELSE 'purchase' END
        OR (o.id = v_ref AND o.company_id = cid AND v_type = 'sale_return' AND o.invoice_type = 'cash_sale')
    ) THEN
      RAISE EXCEPTION 'invalid original invoice for this return';
    END IF;
  END IF;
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
  v_seq := public._next_invoice_seq(cid);
  v_prefix := CASE v_type WHEN 'cash_sale' THEN 'CS' WHEN 'credit_sale' THEN 'CR' WHEN 'purchase' THEN 'PU' WHEN 'sale_return' THEN 'SR' ELSE 'PR' END;
  SELECT rep_code INTO v_rep FROM public.company_members WHERE company_id = cid AND user_id = uid;
  INSERT INTO public.invoices (user_id, company_id, created_by, warehouse_id, number, invoice_type, party_id, party_name, party_phone, subtotal, discount, total, paid_amount, notes, stock_applied, ref_invoice_id)
  VALUES (uid, cid, uid, v_wh, coalesce(v_rep || '-', '') || v_prefix || '-' || lpad(v_seq::text, greatest(5, length(v_seq::text)), '0'), v_type, v_party_id, v_party_name, v_party_phone, 0, 0, 0, 0,
          NULLIF(p_invoice->>'notes',''), true, v_ref)
  RETURNING * INTO v_inv;
  v_subtotal := public._write_invoice_items(v_inv.id, v_type, p_items, v_wh);
  v_discount := round(coalesce((p_invoice->>'discount')::numeric, 0), 2);
  IF v_discount < 0 OR v_discount > v_subtotal THEN RAISE EXCEPTION 'invalid discount'; END IF;
  v_extras := public._clean_extras(p_invoice->'extra_charges');
  SELECT coalesce(sum((x->>'amount')::numeric), 0) INTO v_extra FROM jsonb_array_elements(v_extras) x;
  v_total := round(v_subtotal - v_discount + v_extra, 2);
  v_paid := CASE WHEN v_is_return THEN 0 WHEN v_type = 'cash_sale' THEN v_total ELSE round(coalesce((p_invoice->>'paid_amount')::numeric, 0), 2) END;
  IF v_paid < 0 OR v_paid > v_total THEN RAISE EXCEPTION 'invalid paid amount'; END IF;
  UPDATE public.invoices SET extra_charges = v_extras, extra_total = v_extra, subtotal = v_subtotal, discount = v_discount, total = v_total, paid_amount = v_paid
    WHERE id = v_inv.id RETURNING * INTO v_inv;
  PERFORM public._check_return_limits(v_inv.id);
  RETURN v_inv;
END;
$$;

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

CREATE OR REPLACE FUNCTION public.delete_invoice(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  cid uuid := public.my_company_id();
  v_inv public.invoices;
  v_sign integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_id AND company_id = cid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice not found'; END IF;
  IF v_inv.stock_applied THEN
    PERFORM public._reverse_invoice_stock(p_id);
  END IF;
  DELETE FROM public.invoices WHERE id = p_id AND company_id = cid;
END;
$$;
-- Reverses the stock effect of an invoice (used before edit/delete). Definer so a rep
-- editing their own invoice still adjusts stock correctly.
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
  FOR r IN SELECT product_id, sum(qty) AS q FROM public.invoice_items WHERE invoice_id = p_inv AND product_id IS NOT NULL GROUP BY product_id LOOP
    UPDATE public.products SET qty = qty - v_sign * r.q WHERE id = r.product_id;
    IF v_old.warehouse_id IS NOT NULL THEN
      PERFORM public._apply_stock(r.product_id, v_old.warehouse_id, -v_sign * r.q);
    END IF;
  END LOOP;
END;
$$;

-- Activity log (who created/edited/deleted what, and when).
CREATE TABLE IF NOT EXISTS public.activity_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id uuid NOT NULL DEFAULT public.my_company_id(),
  actor uuid NOT NULL DEFAULT auth.uid(),
  action text NOT NULL CHECK (action IN ('create','update','delete')),
  entity text NOT NULL,
  entity_label text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.activity_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "activity select" ON public.activity_log;
CREATE POLICY "activity select" ON public.activity_log FOR SELECT TO authenticated
  USING (company_id = public.my_company_id() AND public.is_company_admin(company_id));
GRANT SELECT ON public.activity_log TO authenticated;
GRANT ALL ON public.activity_log TO service_role;

CREATE OR REPLACE FUNCTION public._log_activity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_action text := CASE TG_OP WHEN 'INSERT' THEN 'create' WHEN 'UPDATE' THEN 'update' ELSE 'delete' END;
  v_label text;
  v_company uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_company := OLD.company_id;
    v_label := coalesce(OLD.id::text, '');
  ELSE
    v_company := NEW.company_id;
    v_label := coalesce(NEW.id::text, '');
  END IF;
  INSERT INTO public.activity_log (company_id, actor, action, entity, entity_label)
  VALUES (v_company, auth.uid(), v_action, TG_TABLE_NAME, v_label);
  RETURN coalesce(NEW, OLD);
END;
$$;
DROP TRIGGER IF EXISTS log_invoices ON public.invoices;
CREATE TRIGGER log_invoices AFTER INSERT OR UPDATE OR DELETE ON public.invoices FOR EACH ROW EXECUTE FUNCTION public._log_activity();
DROP TRIGGER IF EXISTS log_payments ON public.payments;
CREATE TRIGGER log_payments AFTER INSERT OR UPDATE OR DELETE ON public.payments FOR EACH ROW EXECUTE FUNCTION public._log_activity();
DROP TRIGGER IF EXISTS log_expenses ON public.expenses;
CREATE TRIGGER log_expenses AFTER INSERT OR UPDATE OR DELETE ON public.expenses FOR EACH ROW EXECUTE FUNCTION public._log_activity();

-- Manager notifications: large invoice or high discount.
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS notify_invoice_over numeric NOT NULL DEFAULT 5000;
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS notify_discount_pct numeric NOT NULL DEFAULT 3;

CREATE TABLE IF NOT EXISTS public.notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id uuid NOT NULL DEFAULT public.my_company_id(),
  kind text NOT NULL,
  message text NOT NULL,
  actor uuid,
  entity_id uuid,
  read_by uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "notifications select" ON public.notifications;
CREATE POLICY "notifications select" ON public.notifications FOR SELECT TO authenticated
  USING (company_id = public.my_company_id() AND public.is_company_admin(company_id));
DROP POLICY IF EXISTS "notifications insert" ON public.notifications;
CREATE POLICY "notifications insert" ON public.notifications FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id());
DROP POLICY IF EXISTS "notifications update" ON public.notifications;
CREATE POLICY "notifications update" ON public.notifications FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id()) WITH CHECK (company_id = public.my_company_id());
GRANT SELECT, INSERT, UPDATE ON public.notifications TO authenticated;
GRANT ALL ON public.notifications TO service_role;

CREATE OR REPLACE FUNCTION public._notify_on_invoice()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_over numeric; v_pct numeric;
BEGIN
  SELECT notify_invoice_over, notify_discount_pct INTO v_over, v_pct FROM public.companies WHERE id = NEW.company_id;
  IF NEW.invoice_type IN ('cash_sale','credit_sale') AND coalesce(v_over, 5000) > 0 AND NEW.total >= coalesce(v_over, 5000) THEN
    INSERT INTO public.notifications (company_id, kind, message, actor, entity_id)
    VALUES (NEW.company_id, 'large_invoice', 'فاتورة كبيرة: ' || coalesce(NEW.number,'') || ' بقيمة ' || NEW.total, NEW.created_by, NEW.id);
  END IF;
  IF NEW.subtotal > 0 AND coalesce(v_pct, 3) > 0 AND NEW.discount / NEW.subtotal * 100 >= coalesce(v_pct, 3) THEN
    INSERT INTO public.notifications (company_id, kind, message, actor, entity_id)
    VALUES (NEW.company_id, 'high_discount', 'خصم مرتفع (' || round(NEW.discount / NEW.subtotal * 100, 1) || '%) على فاتورة ' || coalesce(NEW.number,''), NEW.created_by, NEW.id);
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS notify_invoice ON public.invoices;
-- Totals are finalized by an UPDATE after the insert, so listen to both.
CREATE TRIGGER notify_invoice AFTER INSERT OR UPDATE OF total, discount ON public.invoices FOR EACH ROW EXECUTE FUNCTION public._notify_on_invoice();
