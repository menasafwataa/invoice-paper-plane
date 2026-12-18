-- Batch 6: credit limit, per-item discounts, quotations, customer visits, monthly targets.
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS credit_limit numeric NOT NULL DEFAULT 0; -- 0 = no limit
ALTER TABLE public.invoice_items ADD COLUMN IF NOT EXISTS discount numeric NOT NULL DEFAULT 0; -- percent

ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS quote_counter integer NOT NULL DEFAULT 0;
CREATE OR REPLACE FUNCTION public._next_quote_seq(p_company uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v integer;
BEGIN
  UPDATE public.companies SET quote_counter = quote_counter + 1 WHERE id = p_company RETURNING quote_counter INTO v;
  RETURN v;
END;
$$;
REVOKE EXECUTE ON FUNCTION public._next_quote_seq(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._next_quote_seq(uuid) TO authenticated;

CREATE TABLE IF NOT EXISTS public.quotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  company_id uuid NOT NULL DEFAULT public.my_company_id(),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  number text,
  party_id uuid,
  party_name text,
  party_phone text,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  discount numeric NOT NULL DEFAULT 0,
  extra_charges jsonb NOT NULL DEFAULT '[]'::jsonb,
  total numeric NOT NULL DEFAULT 0,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, number)
);
CREATE OR REPLACE FUNCTION public._quote_number() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.number IS NULL THEN
    NEW.number := 'QT-' || lpad(public._next_quote_seq(NEW.company_id)::text, greatest(5, length(public._next_quote_seq(NEW.company_id)::text)), '0');
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS quotation_number ON public.quotations;
CREATE TRIGGER quotation_number BEFORE INSERT ON public.quotations FOR EACH ROW EXECUTE FUNCTION public._quote_number();
ALTER TABLE public.quotations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "company quotations select" ON public.quotations;
CREATE POLICY "company quotations select" ON public.quotations FOR SELECT TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
DROP POLICY IF EXISTS "company quotations insert" ON public.quotations;
CREATE POLICY "company quotations insert" ON public.quotations FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND created_by = auth.uid());
DROP POLICY IF EXISTS "company quotations update" ON public.quotations;
CREATE POLICY "company quotations update" ON public.quotations FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()))
  WITH CHECK (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
DROP POLICY IF EXISTS "company quotations delete" ON public.quotations;
CREATE POLICY "company quotations delete" ON public.quotations FOR DELETE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));

CREATE TABLE IF NOT EXISTS public.customer_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  company_id uuid NOT NULL DEFAULT public.my_company_id(),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  customer_id uuid,
  customer_name text NOT NULL,
  note text,
  visited_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.customer_visits ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "company visits select" ON public.customer_visits;
CREATE POLICY "company visits select" ON public.customer_visits FOR SELECT TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
DROP POLICY IF EXISTS "company visits insert" ON public.customer_visits;
CREATE POLICY "company visits insert" ON public.customer_visits FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND created_by = auth.uid());
DROP POLICY IF EXISTS "company visits delete" ON public.customer_visits;
CREATE POLICY "company visits delete" ON public.customer_visits FOR DELETE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));

CREATE TABLE IF NOT EXISTS public.member_targets (
  company_id uuid NOT NULL,
  user_id uuid NOT NULL,
  month text NOT NULL, -- 'YYYY-MM'
  target numeric NOT NULL DEFAULT 0,
  commission_pct numeric NOT NULL DEFAULT 0,
  PRIMARY KEY (company_id, user_id, month)
);
ALTER TABLE public.member_targets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "targets select" ON public.member_targets;
CREATE POLICY "targets select" ON public.member_targets FOR SELECT TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR user_id = auth.uid()));
DROP POLICY IF EXISTS "targets write" ON public.member_targets;
CREATE POLICY "targets write" ON public.member_targets FOR INSERT TO authenticated
  WITH CHECK (public.is_company_admin(company_id));
DROP POLICY IF EXISTS "targets update" ON public.member_targets;
CREATE POLICY "targets update" ON public.member_targets FOR UPDATE TO authenticated
  USING (public.is_company_admin(company_id)) WITH CHECK (public.is_company_admin(company_id));
DROP POLICY IF EXISTS "targets delete" ON public.member_targets;
CREATE POLICY "targets delete" ON public.member_targets FOR DELETE TO authenticated
  USING (public.is_company_admin(company_id));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.quotations TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.customer_visits TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.member_targets TO authenticated;
GRANT ALL ON public.quotations, public.customer_visits, public.member_targets TO service_role;


-- Rep custody / advances (عهدة وسلف): money handed to a rep and settlements against it.
CREATE TABLE IF NOT EXISTS public.rep_advances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),           -- recorded by
  company_id uuid NOT NULL DEFAULT public.my_company_id(),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  member_id uuid NOT NULL,                            -- the rep whose custody it is
  kind text NOT NULL CHECK (kind IN ('give','settle')),
  amount numeric NOT NULL CHECK (amount > 0),
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.rep_advances ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "advances select" ON public.rep_advances;
CREATE POLICY "advances select" ON public.rep_advances FOR SELECT TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR member_id = auth.uid()));
DROP POLICY IF EXISTS "advances insert" ON public.rep_advances;
CREATE POLICY "advances insert" ON public.rep_advances FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND created_by = auth.uid() AND (public.is_company_admin(company_id) OR member_id = auth.uid()));
DROP POLICY IF EXISTS "advances delete" ON public.rep_advances;
CREATE POLICY "advances delete" ON public.rep_advances FOR DELETE TO authenticated
  USING (company_id = public.my_company_id() AND public.is_company_admin(company_id));
GRANT SELECT, INSERT, DELETE ON public.rep_advances TO authenticated;
GRANT ALL ON public.rep_advances TO service_role;

CREATE OR REPLACE FUNCTION public.delete_my_data()
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  IF cid IS NULL OR public.my_role() <> 'owner' THEN RAISE EXCEPTION 'only the owner can delete company data'; END IF;
  IF EXISTS (SELECT 1 FROM public.company_members WHERE company_id = cid AND user_id <> uid) THEN
    RAISE EXCEPTION 'remove the team members first';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('invoice_seq:' || cid::text));
  DELETE FROM invoice_items WHERE company_id = cid;
  DELETE FROM invoices WHERE company_id = cid;
  DELETE FROM payments WHERE company_id = cid;
  DELETE FROM expenses WHERE company_id = cid;
  DELETE FROM products WHERE company_id = cid;
  DELETE FROM customers WHERE company_id = cid;
  DELETE FROM suppliers WHERE company_id = cid;
  UPDATE companies SET invoice_counter = 0 WHERE id = cid;
  UPDATE app_settings SET phone = NULL, address = NULL, invoice_footer = NULL, rep_name = NULL, rep_phone = NULL, app_pin_hash = NULL WHERE user_id = uid;
  DELETE FROM public.rep_advances WHERE company_id = cid;
  DELETE FROM public.customer_visits WHERE company_id = cid;
  DELETE FROM public.member_targets WHERE company_id = cid;
  DELETE FROM public.quotations WHERE company_id = cid;
END;
$$;

-- Full account deletion: wipes a sole-owner company entirely, or removes a member
-- (their invoices stay in the company books). The login itself is deleted last.
CREATE OR REPLACE FUNCTION public.delete_my_account()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid;
  v_role text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  SELECT company_id, role INTO cid, v_role FROM public.company_members WHERE user_id = uid;
  IF cid IS NOT NULL THEN
    IF v_role = 'owner' AND EXISTS (SELECT 1 FROM public.company_members WHERE company_id = cid AND user_id <> uid) THEN
      RAISE EXCEPTION 'transfer ownership first';
    END IF;
    IF v_role = 'owner' THEN
      DELETE FROM public.invoice_items WHERE company_id = cid;
      DELETE FROM public.invoices WHERE company_id = cid;
      DELETE FROM public.payments WHERE company_id = cid;
      DELETE FROM public.expenses WHERE company_id = cid;
      DELETE FROM public.products WHERE company_id = cid;
      DELETE FROM public.customers WHERE company_id = cid;
      DELETE FROM public.suppliers WHERE company_id = cid;
      DELETE FROM public.rep_advances WHERE company_id = cid;
      DELETE FROM public.customer_visits WHERE company_id = cid;
      DELETE FROM public.member_targets WHERE company_id = cid;
      DELETE FROM public.quotations WHERE company_id = cid;
      DELETE FROM public.company_members WHERE company_id = cid;
      DELETE FROM public.companies WHERE id = cid;
    ELSE
      DELETE FROM public.company_members WHERE user_id = uid;
    END IF;
  END IF;
  DELETE FROM public.app_settings WHERE user_id = uid;
  DELETE FROM auth.users WHERE id = uid;
END;
$$;

CREATE OR REPLACE FUNCTION public._write_invoice_items(p_inv uuid, p_type text, p_items jsonb)
RETURNS numeric LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_sign integer := public.invoice_stock_sign(p_type);
  v_is_purchase boolean := p_type IN ('purchase','purchase_return');
  it jsonb;
  v_pid uuid; v_name text; v_qty numeric; v_price numeric; v_cost numeric;
  v_disc numeric; v_line numeric; v_subtotal numeric := 0;
BEGIN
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
    END IF;
  END LOOP;
  RETURN v_subtotal;
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_backup(p_data jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  n integer := 0;
  c integer;
  s jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL OR NOT public.is_company_admin(cid) THEN RAISE EXCEPTION 'only the owner or a manager can restore a backup'; END IF;
  IF jsonb_typeof(p_data) <> 'object' THEN RAISE EXCEPTION 'invalid backup'; END IF;
  DELETE FROM public.invoices WHERE company_id = cid;
  DELETE FROM public.payments WHERE company_id = cid;
  DELETE FROM public.expenses WHERE company_id = cid;
  DELETE FROM public.products WHERE company_id = cid;
  DELETE FROM public.customers WHERE company_id = cid;
  DELETE FROM public.suppliers WHERE company_id = cid;
  INSERT INTO public.products (id, user_id, company_id, created_by, name, code, unit, cost_price, sale_price, qty, min_qty, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.name, r.code, coalesce(r.unit,'قطعة'), coalesce(r.cost_price,0), coalesce(r.sale_price,0), coalesce(r.qty,0), coalesce(r.min_qty,0), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.products, coalesce(p_data->'products','[]'::jsonb)) r WHERE r.name IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  INSERT INTO public.customers (id, user_id, company_id, created_by, name, phone, address, opening_balance, credit_limit, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.name, r.phone, r.address, coalesce(r.opening_balance,0), coalesce(r.credit_limit,0), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.customers, coalesce(p_data->'customers','[]'::jsonb)) r WHERE r.name IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  INSERT INTO public.suppliers (id, user_id, company_id, created_by, name, phone, address, opening_balance, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.name, r.phone, r.address, coalesce(r.opening_balance,0), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.suppliers, coalesce(p_data->'suppliers','[]'::jsonb)) r WHERE r.name IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  INSERT INTO public.invoices (id, user_id, company_id, created_by, number, invoice_type, party_id, party_name, party_phone, subtotal, discount, extra_charges, extra_total, total, paid_amount, notes, stock_applied, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.number, r.invoice_type, r.party_id, r.party_name, r.party_phone, coalesce(r.subtotal,0), coalesce(r.discount,0), coalesce(r.extra_charges,'[]'::jsonb), coalesce(r.extra_total,0), coalesce(r.total,0), coalesce(r.paid_amount,0), r.notes, coalesce(r.stock_applied,false), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.invoices, coalesce(p_data->'invoices','[]'::jsonb)) r
  WHERE r.invoice_type IN ('cash_sale','credit_sale','purchase','sale_return','purchase_return')
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  INSERT INTO public.invoice_items (id, user_id, company_id, created_by, invoice_id, product_id, product_name, unit, qty, price, total, discount, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.invoice_id,
    CASE WHEN EXISTS (SELECT 1 FROM public.products p WHERE p.id = r.product_id AND p.company_id = cid) THEN r.product_id ELSE NULL END,
    coalesce(r.product_name,''), coalesce(r.unit,'قطعة'), coalesce(r.qty,0), coalesce(r.price,0), coalesce(r.total,0), coalesce(r.discount,0), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.invoice_items, coalesce(p_data->'invoice_items','[]'::jsonb)) r
  WHERE EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = r.invoice_id AND i.company_id = cid)
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  INSERT INTO public.payments (id, user_id, company_id, created_by, party_type, party_id, party_name, amount, notes, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.party_type, r.party_id, r.party_name, coalesce(r.amount,0), r.notes, coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.payments, coalesce(p_data->'payments','[]'::jsonb)) r
  WHERE r.party_type IN ('customer','supplier')
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  INSERT INTO public.expenses (id, user_id, company_id, created_by, description, category, amount, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.description, coalesce(r.category,'عام'), coalesce(r.amount,0), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.expenses, coalesce(p_data->'expenses','[]'::jsonb)) r WHERE r.description IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  DELETE FROM public.quotations WHERE company_id = cid;
  INSERT INTO public.quotations (id, user_id, company_id, created_by, number, party_id, party_name, party_phone, items, discount, extra_charges, total, notes, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.number, r.party_id, r.party_name, r.party_phone, coalesce(r.items,'[]'::jsonb), coalesce(r.discount,0), coalesce(r.extra_charges,'[]'::jsonb), coalesce(r.total,0), r.notes, coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.quotations, coalesce(p_data->'quotations','[]'::jsonb)) r
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  DELETE FROM public.customer_visits WHERE company_id = cid;
  INSERT INTO public.customer_visits (id, user_id, company_id, created_by, customer_id, customer_name, note, visited_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.customer_id, r.customer_name, r.note, coalesce(r.visited_at, now())
  FROM jsonb_populate_recordset(NULL::public.customer_visits, coalesce(p_data->'customer_visits','[]'::jsonb)) r WHERE r.customer_name IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  s := p_data->'app_settings'->0;
  IF s IS NOT NULL AND jsonb_typeof(s) = 'object' THEN
    INSERT INTO public.app_settings (user_id) VALUES (uid) ON CONFLICT (user_id) DO NOTHING;
    UPDATE public.app_settings SET
      store_name = coalesce(NULLIF(s->>'store_name',''), store_name),
      phone = s->>'phone', address = s->>'address',
      currency = coalesce(NULLIF(s->>'currency',''), currency),
      whatsapp_country_code = coalesce(NULLIF(s->>'whatsapp_country_code',''), whatsapp_country_code),
      pricing_mode = CASE WHEN s->>'pricing_mode' IN ('global','party') THEN s->>'pricing_mode' ELSE pricing_mode END,
      invoice_footer = s->>'invoice_footer', rep_name = s->>'rep_name', rep_phone = s->>'rep_phone'
    WHERE user_id = uid;
    UPDATE public.companies SET name = coalesce(NULLIF(s->>'store_name',''), name) WHERE id = cid;
    n := n + 1;
  END IF;
  RETURN n;
END;
$$;
