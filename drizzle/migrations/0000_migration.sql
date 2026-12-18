-- Sales rep app schema (migrated): every row belongs to the signed-in account.

CREATE TABLE public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  name text NOT NULL,
  code text,
  unit text NOT NULL DEFAULT 'قطعة',
  cost_price numeric NOT NULL DEFAULT 0,
  sale_price numeric NOT NULL DEFAULT 0,
  qty numeric NOT NULL DEFAULT 0,
  min_qty numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  name text NOT NULL,
  phone text,
  address text,
  opening_balance numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  name text NOT NULL,
  phone text,
  address text,
  opening_balance numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  number text,
  invoice_type text NOT NULL CHECK (invoice_type IN ('cash_sale','credit_sale','purchase','sale_return','purchase_return')),
  party_id uuid,
  party_name text,
  party_phone text,
  subtotal numeric NOT NULL DEFAULT 0,
  discount numeric NOT NULL DEFAULT 0,
  total numeric NOT NULL DEFAULT 0,
  paid_amount numeric NOT NULL DEFAULT 0,
  notes text,
  stock_applied boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, number)
);

CREATE TABLE public.invoice_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  product_name text NOT NULL,
  unit text NOT NULL DEFAULT 'قطعة',
  qty numeric NOT NULL DEFAULT 0,
  price numeric NOT NULL DEFAULT 0,
  total numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  party_type text NOT NULL CHECK (party_type IN ('customer','supplier')),
  party_id uuid,
  party_name text,
  amount numeric NOT NULL DEFAULT 0,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  description text NOT NULL,
  category text NOT NULL DEFAULT 'عام',
  amount numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.app_settings (
  user_id uuid PRIMARY KEY DEFAULT auth.uid(),
  store_name text NOT NULL DEFAULT 'مبيعاتي',
  phone text,
  address text,
  currency text NOT NULL DEFAULT 'ج.م',
  whatsapp_country_code text NOT NULL DEFAULT '20',
  pricing_mode text NOT NULL DEFAULT 'global' CHECK (pricing_mode IN ('global','party')),
  app_pin_hash text,
  invoice_footer text,
  rep_name text,
  rep_phone text,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.products TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.customers TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.suppliers TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.invoices TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.invoice_items TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payments TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.expenses TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.app_settings TO authenticated;
GRANT ALL ON public.products, public.customers, public.suppliers, public.invoices, public.invoice_items, public.payments, public.expenses, public.app_settings TO service_role;

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "own products" ON public.products FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own customers" ON public.customers FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own suppliers" ON public.suppliers FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own invoices" ON public.invoices FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own invoice items" ON public.invoice_items FOR ALL TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid() AND EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = invoice_id AND i.user_id = auth.uid()));
CREATE POLICY "own payments" ON public.payments FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own expenses" ON public.expenses FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "own settings select" ON public.app_settings FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "own settings insert" ON public.app_settings FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY "own settings update" ON public.app_settings FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE INDEX idx_products_user ON public.products(user_id, name);
CREATE INDEX idx_customers_user ON public.customers(user_id, name);
CREATE INDEX idx_suppliers_user ON public.suppliers(user_id, name);
CREATE INDEX idx_invoices_user ON public.invoices(user_id, created_at);
CREATE INDEX idx_invoices_type ON public.invoices(user_id, invoice_type);
CREATE INDEX idx_invoice_items_invoice ON public.invoice_items(invoice_id);
CREATE INDEX idx_invoice_items_user ON public.invoice_items(user_id, product_id);
CREATE INDEX idx_payments_party ON public.payments(user_id, party_type, party_id);
CREATE INDEX idx_expenses_user ON public.expenses(user_id, created_at);

-- Create a settings row for each new account
CREATE OR REPLACE FUNCTION public.handle_new_user_settings()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.app_settings (user_id) VALUES (NEW.id) ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.handle_new_user_settings() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER on_auth_user_created_settings
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_user_settings();

-- Stock direction per invoice type: purchases and sale returns add stock; sales and purchase returns remove it
CREATE OR REPLACE FUNCTION public.invoice_stock_sign(p_type text)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN p_type IN ('purchase','sale_return') THEN 1 ELSE -1 END
$$;

-- Save an invoice atomically: number it, create the party if new, add items, update stock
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
  v_seq integer;
  v_prefix text;
  v_sign integer := public.invoice_stock_sign(v_type);
  v_inv public.invoices;
  it jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF v_type NOT IN ('cash_sale','credit_sale','purchase','sale_return','purchase_return') THEN
    RAISE EXCEPTION 'invalid invoice type';
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'invoice needs at least one item';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('invoice_seq:' || uid::text));

  -- Resolve party: verify a given id, else match by name, else create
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

  SELECT coalesce(max(NULLIF(regexp_replace(number, '\D', '', 'g'), '')::integer), 0) + 1
    INTO v_seq FROM public.invoices WHERE user_id = uid;
  v_prefix := CASE v_type WHEN 'cash_sale' THEN 'CS' WHEN 'credit_sale' THEN 'CR' WHEN 'purchase' THEN 'PU' WHEN 'sale_return' THEN 'SR' ELSE 'PR' END;

  INSERT INTO public.invoices (user_id, number, invoice_type, party_id, party_name, party_phone, subtotal, discount, total, paid_amount, notes, stock_applied)
  VALUES (
    uid, v_prefix || '-' || lpad(v_seq::text, 5, '0'), v_type, v_party_id, v_party_name, v_party_phone,
    coalesce((p_invoice->>'subtotal')::numeric, 0), coalesce((p_invoice->>'discount')::numeric, 0),
    coalesce((p_invoice->>'total')::numeric, 0), coalesce((p_invoice->>'paid_amount')::numeric, 0),
    NULLIF(p_invoice->>'notes',''), true
  ) RETURNING * INTO v_inv;

  FOR it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    INSERT INTO public.invoice_items (user_id, invoice_id, product_id, product_name, unit, qty, price, total)
    VALUES (
      uid, v_inv.id,
      (SELECT p.id FROM public.products p WHERE p.id = NULLIF(it->>'product_id','')::uuid AND p.user_id = uid),
      coalesce(it->>'product_name', ''), coalesce(NULLIF(it->>'unit',''), 'قطعة'),
      coalesce((it->>'qty')::numeric, 0), coalesce((it->>'price')::numeric, 0), coalesce((it->>'total')::numeric, 0)
    );
    IF NULLIF(it->>'product_id','') IS NOT NULL THEN
      UPDATE public.products
        SET qty = qty + v_sign * coalesce((it->>'qty')::numeric, 0),
            cost_price = CASE WHEN v_type = 'purchase' AND coalesce((it->>'price')::numeric, 0) > 0 THEN (it->>'price')::numeric ELSE cost_price END
        WHERE id = (it->>'product_id')::uuid AND user_id = uid;
    END IF;
  END LOOP;

  RETURN v_inv;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.save_invoice(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_invoice(jsonb, jsonb) TO authenticated;

-- Delete an invoice and return its quantities to stock
CREATE OR REPLACE FUNCTION public.delete_invoice(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  v_inv public.invoices;
  v_sign integer;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_id AND user_id = uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice not found'; END IF;
  IF v_inv.stock_applied THEN
    v_sign := public.invoice_stock_sign(v_inv.invoice_type);
    UPDATE public.products p SET qty = p.qty - v_sign * s.q
      FROM (SELECT product_id, sum(qty) AS q FROM public.invoice_items WHERE invoice_id = p_id AND product_id IS NOT NULL GROUP BY product_id) s
      WHERE p.id = s.product_id AND p.user_id = uid;
  END IF;
  DELETE FROM public.invoices WHERE id = p_id AND user_id = uid;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.delete_invoice(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_invoice(uuid) TO authenticated;

-- Replace all of the caller's data with the contents of a backup file
CREATE OR REPLACE FUNCTION public.restore_backup(p_data jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  n integer := 0;
  c integer;
  s jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF jsonb_typeof(p_data) <> 'object' THEN RAISE EXCEPTION 'invalid backup'; END IF;

  DELETE FROM public.invoices WHERE user_id = uid;
  DELETE FROM public.payments WHERE user_id = uid;
  DELETE FROM public.expenses WHERE user_id = uid;
  DELETE FROM public.products WHERE user_id = uid;
  DELETE FROM public.customers WHERE user_id = uid;
  DELETE FROM public.suppliers WHERE user_id = uid;

  INSERT INTO public.products (id, user_id, name, code, unit, cost_price, sale_price, qty, min_qty, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, r.name, r.code, coalesce(r.unit,'قطعة'), coalesce(r.cost_price,0), coalesce(r.sale_price,0), coalesce(r.qty,0), coalesce(r.min_qty,0), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.products, coalesce(p_data->'products','[]'::jsonb)) r WHERE r.name IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

  INSERT INTO public.customers (id, user_id, name, phone, address, opening_balance, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, r.name, r.phone, r.address, coalesce(r.opening_balance,0), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.customers, coalesce(p_data->'customers','[]'::jsonb)) r WHERE r.name IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

  INSERT INTO public.suppliers (id, user_id, name, phone, address, opening_balance, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, r.name, r.phone, r.address, coalesce(r.opening_balance,0), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.suppliers, coalesce(p_data->'suppliers','[]'::jsonb)) r WHERE r.name IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

  INSERT INTO public.invoices (id, user_id, number, invoice_type, party_id, party_name, party_phone, subtotal, discount, total, paid_amount, notes, stock_applied, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, r.number, r.invoice_type, r.party_id, r.party_name, r.party_phone, coalesce(r.subtotal,0), coalesce(r.discount,0), coalesce(r.total,0), coalesce(r.paid_amount,0), r.notes, coalesce(r.stock_applied,false), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.invoices, coalesce(p_data->'invoices','[]'::jsonb)) r
  WHERE r.invoice_type IN ('cash_sale','credit_sale','purchase','sale_return','purchase_return')
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

  INSERT INTO public.invoice_items (id, user_id, invoice_id, product_id, product_name, unit, qty, price, total, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, r.invoice_id,
    CASE WHEN EXISTS (SELECT 1 FROM public.products p WHERE p.id = r.product_id AND p.user_id = uid) THEN r.product_id ELSE NULL END,
    coalesce(r.product_name,''), coalesce(r.unit,'قطعة'), coalesce(r.qty,0), coalesce(r.price,0), coalesce(r.total,0), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.invoice_items, coalesce(p_data->'invoice_items','[]'::jsonb)) r
  WHERE EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = r.invoice_id AND i.user_id = uid)
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

  INSERT INTO public.payments (id, user_id, party_type, party_id, party_name, amount, notes, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, r.party_type, r.party_id, r.party_name, coalesce(r.amount,0), r.notes, coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.payments, coalesce(p_data->'payments','[]'::jsonb)) r
  WHERE r.party_type IN ('customer','supplier')
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

  INSERT INTO public.expenses (id, user_id, description, category, amount, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, r.description, coalesce(r.category,'عام'), coalesce(r.amount,0), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.expenses, coalesce(p_data->'expenses','[]'::jsonb)) r WHERE r.description IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

  s := p_data->'app_settings'->0;
  IF s IS NOT NULL AND jsonb_typeof(s) = 'object' THEN
    INSERT INTO public.app_settings (user_id) VALUES (uid) ON CONFLICT (user_id) DO NOTHING;
    UPDATE public.app_settings SET
      store_name = coalesce(NULLIF(s->>'store_name',''), store_name),
      phone = s->>'phone',
      address = s->>'address',
      currency = coalesce(NULLIF(s->>'currency',''), currency),
      whatsapp_country_code = coalesce(NULLIF(s->>'whatsapp_country_code',''), whatsapp_country_code),
      pricing_mode = CASE WHEN s->>'pricing_mode' IN ('global','party') THEN s->>'pricing_mode' ELSE pricing_mode END,
      invoice_footer = s->>'invoice_footer',
      rep_name = s->>'rep_name',
      rep_phone = s->>'rep_phone'
    WHERE user_id = uid;
    n := n + 1;
  END IF;

  RETURN n;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.restore_backup(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_backup(jsonb) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.invoice_stock_sign(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invoice_stock_sign(text) TO authenticated;
