-- Company and team roles. Every existing account becomes a one-person company (owner).
-- Others join with a code as manager (sees everything) or rep (sees/edits only their own
-- invoices, payments and expenses; the catalog is shared). Invoice numbers are per company,
-- prefixed with the rep's code (R1-CS-00001). Safe to run more than once.

CREATE TABLE IF NOT EXISTS public.companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL UNIQUE,
  name text NOT NULL DEFAULT '',
  invoice_counter integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.company_members (
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','manager','rep')),
  rep_code text,
  display_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, user_id)
);
CREATE TABLE IF NOT EXISTS public.company_join_codes (
  company_id uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  rep_code uuid NOT NULL DEFAULT gen_random_uuid(),
  manager_code uuid NOT NULL DEFAULT gen_random_uuid()
);
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_join_codes ENABLE ROW LEVEL SECURITY;
GRANT SELECT, UPDATE ON public.companies TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.company_members TO authenticated;
GRANT SELECT ON public.company_join_codes TO authenticated;
GRANT ALL ON public.companies, public.company_members, public.company_join_codes TO service_role;

-- Who is asking (security definer: reads membership without tripping its own RLS)
CREATE OR REPLACE FUNCTION public.my_company_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT company_id FROM public.company_members WHERE user_id = auth.uid() LIMIT 1
$$;
CREATE OR REPLACE FUNCTION public.my_role()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT role FROM public.company_members WHERE user_id = auth.uid() LIMIT 1
$$;
CREATE OR REPLACE FUNCTION public.is_company_admin(cid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.company_members WHERE company_id = cid AND user_id = auth.uid() AND role IN ('owner','manager'))
$$;
REVOKE EXECUTE ON FUNCTION public.my_company_id() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.my_role() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_company_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_company_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_company_admin(uuid) TO authenticated;

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS company_id uuid;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS company_id uuid;
ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS company_id uuid;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS company_id uuid;
ALTER TABLE public.invoice_items ADD COLUMN IF NOT EXISTS company_id uuid;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS company_id uuid;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS company_id uuid;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS created_by uuid;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS created_by uuid;
ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS created_by uuid;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS created_by uuid;
ALTER TABLE public.invoice_items ADD COLUMN IF NOT EXISTS created_by uuid;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS created_by uuid;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS created_by uuid;
ALTER TABLE public.products ALTER COLUMN company_id SET DEFAULT public.my_company_id();
ALTER TABLE public.customers ALTER COLUMN company_id SET DEFAULT public.my_company_id();
ALTER TABLE public.suppliers ALTER COLUMN company_id SET DEFAULT public.my_company_id();
ALTER TABLE public.invoices ALTER COLUMN company_id SET DEFAULT public.my_company_id();
ALTER TABLE public.invoice_items ALTER COLUMN company_id SET DEFAULT public.my_company_id();
ALTER TABLE public.payments ALTER COLUMN company_id SET DEFAULT public.my_company_id();
ALTER TABLE public.expenses ALTER COLUMN company_id SET DEFAULT public.my_company_id();
ALTER TABLE public.products ALTER COLUMN created_by SET DEFAULT auth.uid();
ALTER TABLE public.customers ALTER COLUMN created_by SET DEFAULT auth.uid();
ALTER TABLE public.suppliers ALTER COLUMN created_by SET DEFAULT auth.uid();
ALTER TABLE public.invoices ALTER COLUMN created_by SET DEFAULT auth.uid();
ALTER TABLE public.invoice_items ALTER COLUMN created_by SET DEFAULT auth.uid();
ALTER TABLE public.payments ALTER COLUMN created_by SET DEFAULT auth.uid();
ALTER TABLE public.expenses ALTER COLUMN created_by SET DEFAULT auth.uid();

-- Each existing user becomes the owner of a company holding all their rows.
DO $$
DECLARE r record; cid uuid; sname text; scounter integer;
BEGIN
  FOR r IN SELECT DISTINCT user_id AS uid FROM (
    SELECT user_id FROM public.app_settings
    UNION SELECT user_id FROM public.products UNION SELECT user_id FROM public.invoices
    UNION SELECT user_id FROM public.customers UNION SELECT user_id FROM public.suppliers
    UNION SELECT user_id FROM public.payments UNION SELECT user_id FROM public.expenses) u
  LOOP
    SELECT store_name, invoice_counter INTO sname, scounter FROM public.app_settings WHERE user_id = r.uid;
    INSERT INTO public.companies (owner_id, name, invoice_counter)
      VALUES (r.uid, coalesce(sname,''), coalesce(scounter,0))
      ON CONFLICT (owner_id) DO NOTHING RETURNING id INTO cid;
    IF cid IS NULL THEN SELECT id INTO cid FROM public.companies WHERE owner_id = r.uid; END IF;
    INSERT INTO public.company_members (company_id, user_id, role) VALUES (cid, r.uid, 'owner') ON CONFLICT (user_id) DO NOTHING;
    INSERT INTO public.company_join_codes (company_id) VALUES (cid) ON CONFLICT (company_id) DO NOTHING;
    UPDATE public.products SET company_id = cid, created_by = coalesce(created_by, r.uid) WHERE user_id = r.uid AND company_id IS NULL;
    UPDATE public.customers SET company_id = cid, created_by = coalesce(created_by, r.uid) WHERE user_id = r.uid AND company_id IS NULL;
    UPDATE public.suppliers SET company_id = cid, created_by = coalesce(created_by, r.uid) WHERE user_id = r.uid AND company_id IS NULL;
    UPDATE public.invoices SET company_id = cid, created_by = coalesce(created_by, r.uid) WHERE user_id = r.uid AND company_id IS NULL;
    UPDATE public.invoice_items SET company_id = cid, created_by = coalesce(created_by, r.uid) WHERE user_id = r.uid AND company_id IS NULL;
    UPDATE public.payments SET company_id = cid, created_by = coalesce(created_by, r.uid) WHERE user_id = r.uid AND company_id IS NULL;
    UPDATE public.expenses SET company_id = cid, created_by = coalesce(created_by, r.uid) WHERE user_id = r.uid AND company_id IS NULL;
  END LOOP;
END $$;

-- New signups get a one-person company the same way.
CREATE OR REPLACE FUNCTION public.handle_new_user_settings()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cid uuid;
BEGIN
  INSERT INTO public.companies (owner_id) VALUES (NEW.id) ON CONFLICT (owner_id) DO NOTHING RETURNING id INTO cid;
  IF cid IS NULL THEN SELECT id INTO cid FROM public.companies WHERE owner_id = NEW.id; END IF;
  INSERT INTO public.company_members (company_id, user_id, role) VALUES (cid, NEW.id, 'owner') ON CONFLICT (user_id) DO NOTHING;
  INSERT INTO public.company_join_codes (company_id) VALUES (cid) ON CONFLICT (company_id) DO NOTHING;
  INSERT INTO public.app_settings (user_id) VALUES (NEW.id) ON CONFLICT (user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

-- Numbers are unique per company now, not per user.
ALTER TABLE public.invoices DROP CONSTRAINT IF EXISTS invoices_user_id_number_key;
CREATE UNIQUE INDEX IF NOT EXISTS invoices_company_number ON public.invoices (company_id, number);

-- Row-level security: membership replaces the old per-user policies.
DROP POLICY IF EXISTS "own products" ON public.products;
DROP POLICY IF EXISTS "own customers" ON public.customers;
DROP POLICY IF EXISTS "own suppliers" ON public.suppliers;
DROP POLICY IF EXISTS "own invoices" ON public.invoices;
DROP POLICY IF EXISTS "own invoice items" ON public.invoice_items;
DROP POLICY IF EXISTS "own payments" ON public.payments;
DROP POLICY IF EXISTS "own expenses" ON public.expenses;
DROP POLICY IF EXISTS "company products select" ON public.products;
DROP POLICY IF EXISTS "company products insert" ON public.products;
DROP POLICY IF EXISTS "company products update" ON public.products;
DROP POLICY IF EXISTS "company products delete" ON public.products;
DROP POLICY IF EXISTS "company customers select" ON public.customers;
DROP POLICY IF EXISTS "company customers insert" ON public.customers;
DROP POLICY IF EXISTS "company customers update" ON public.customers;
DROP POLICY IF EXISTS "company customers delete" ON public.customers;
DROP POLICY IF EXISTS "company suppliers select" ON public.suppliers;
DROP POLICY IF EXISTS "company suppliers insert" ON public.suppliers;
DROP POLICY IF EXISTS "company suppliers update" ON public.suppliers;
DROP POLICY IF EXISTS "company suppliers delete" ON public.suppliers;
DROP POLICY IF EXISTS "company invoices select" ON public.invoices;
DROP POLICY IF EXISTS "company invoices insert" ON public.invoices;
DROP POLICY IF EXISTS "company invoices update" ON public.invoices;
DROP POLICY IF EXISTS "company invoices delete" ON public.invoices;
DROP POLICY IF EXISTS "company invoice items select" ON public.invoice_items;
DROP POLICY IF EXISTS "company invoice items insert" ON public.invoice_items;
DROP POLICY IF EXISTS "company invoice items update" ON public.invoice_items;
DROP POLICY IF EXISTS "company invoice items delete" ON public.invoice_items;
DROP POLICY IF EXISTS "company payments select" ON public.payments;
DROP POLICY IF EXISTS "company payments insert" ON public.payments;
DROP POLICY IF EXISTS "company payments update" ON public.payments;
DROP POLICY IF EXISTS "company payments delete" ON public.payments;
DROP POLICY IF EXISTS "company expenses select" ON public.expenses;
DROP POLICY IF EXISTS "company expenses insert" ON public.expenses;
DROP POLICY IF EXISTS "company expenses update" ON public.expenses;
DROP POLICY IF EXISTS "company expenses delete" ON public.expenses;
DROP POLICY IF EXISTS "company select" ON public.companies;
DROP POLICY IF EXISTS "company update" ON public.companies;
DROP POLICY IF EXISTS "member select" ON public.company_members;
DROP POLICY IF EXISTS "member update" ON public.company_members;
DROP POLICY IF EXISTS "member delete" ON public.company_members;
DROP POLICY IF EXISTS "codes select" ON public.company_join_codes;

CREATE POLICY "company products select" ON public.products FOR SELECT TO authenticated USING (company_id = public.my_company_id());
CREATE POLICY "company products insert" ON public.products FOR INSERT TO authenticated WITH CHECK (company_id = public.my_company_id());
CREATE POLICY "company products update" ON public.products FOR UPDATE TO authenticated USING (public.is_company_admin(company_id)) WITH CHECK (public.is_company_admin(company_id));
CREATE POLICY "company products delete" ON public.products FOR DELETE TO authenticated USING (public.is_company_admin(company_id));
CREATE POLICY "company customers select" ON public.customers FOR SELECT TO authenticated USING (company_id = public.my_company_id());
CREATE POLICY "company customers insert" ON public.customers FOR INSERT TO authenticated WITH CHECK (company_id = public.my_company_id());
CREATE POLICY "company customers update" ON public.customers FOR UPDATE TO authenticated USING (company_id = public.my_company_id()) WITH CHECK (company_id = public.my_company_id());
CREATE POLICY "company customers delete" ON public.customers FOR DELETE TO authenticated USING (public.is_company_admin(company_id));
CREATE POLICY "company suppliers select" ON public.suppliers FOR SELECT TO authenticated USING (company_id = public.my_company_id());
CREATE POLICY "company suppliers insert" ON public.suppliers FOR INSERT TO authenticated WITH CHECK (company_id = public.my_company_id());
CREATE POLICY "company suppliers update" ON public.suppliers FOR UPDATE TO authenticated USING (company_id = public.my_company_id()) WITH CHECK (company_id = public.my_company_id());
CREATE POLICY "company suppliers delete" ON public.suppliers FOR DELETE TO authenticated USING (public.is_company_admin(company_id));
CREATE POLICY "company invoices select" ON public.invoices FOR SELECT TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
CREATE POLICY "company invoices insert" ON public.invoices FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND created_by = auth.uid());
CREATE POLICY "company invoices update" ON public.invoices FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()))
  WITH CHECK (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
CREATE POLICY "company invoices delete" ON public.invoices FOR DELETE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
CREATE POLICY "company invoice items select" ON public.invoice_items FOR SELECT TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
CREATE POLICY "company invoice items insert" ON public.invoice_items FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND created_by = auth.uid());
CREATE POLICY "company invoice items update" ON public.invoice_items FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()))
  WITH CHECK (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
CREATE POLICY "company invoice items delete" ON public.invoice_items FOR DELETE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
CREATE POLICY "company payments select" ON public.payments FOR SELECT TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
CREATE POLICY "company payments insert" ON public.payments FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND created_by = auth.uid());
CREATE POLICY "company payments update" ON public.payments FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()))
  WITH CHECK (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
CREATE POLICY "company payments delete" ON public.payments FOR DELETE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
CREATE POLICY "company expenses select" ON public.expenses FOR SELECT TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
CREATE POLICY "company expenses insert" ON public.expenses FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND created_by = auth.uid());
CREATE POLICY "company expenses update" ON public.expenses FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()))
  WITH CHECK (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
CREATE POLICY "company expenses delete" ON public.expenses FOR DELETE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));
CREATE POLICY "company select" ON public.companies FOR SELECT TO authenticated USING (id = public.my_company_id());
CREATE POLICY "company update" ON public.companies FOR UPDATE TO authenticated USING (public.is_company_admin(id)) WITH CHECK (public.is_company_admin(id));
CREATE POLICY "member select" ON public.company_members FOR SELECT TO authenticated USING (company_id = public.my_company_id());
CREATE POLICY "member update" ON public.company_members FOR UPDATE TO authenticated
  USING (public.is_company_admin(company_id) AND role <> 'owner' AND user_id <> auth.uid())
  WITH CHECK (public.is_company_admin(company_id) AND role IN ('manager','rep') AND user_id <> auth.uid());
CREATE POLICY "member delete" ON public.company_members FOR DELETE TO authenticated
  USING (public.is_company_admin(company_id) AND role <> 'owner' AND user_id <> auth.uid());
CREATE POLICY "codes select" ON public.company_join_codes FOR SELECT TO authenticated USING (public.is_company_admin(company_id));

-- Next invoice number per company. Security definer so reps can take a number without
-- being able to edit the company row; members only.
CREATE OR REPLACE FUNCTION public._next_invoice_seq(cid uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.company_members WHERE company_id = cid AND user_id = auth.uid()) THEN
    RAISE EXCEPTION 'not a member';
  END IF;
  UPDATE public.companies
    SET invoice_counter = greatest(invoice_counter,
      coalesce((SELECT max(NULLIF(regexp_replace(number, '^.*-', '', 'g'), '')::integer) FROM public.invoices WHERE company_id = cid), 0)) + 1
    WHERE id = cid
    RETURNING invoice_counter INTO v;
  RETURN v;
END;
$$;
REVOKE EXECUTE ON FUNCTION public._next_invoice_seq(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._next_invoice_seq(uuid) TO authenticated;

-- Invoice functions, now company-scoped. Everything else about them is unchanged.
CREATE OR REPLACE FUNCTION public._write_invoice_items(p_inv uuid, p_type text, p_items jsonb)
RETURNS numeric LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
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
    INSERT INTO public.invoice_items (user_id, company_id, created_by, invoice_id, product_id, product_name, unit, qty, price, total, unit_cost)
    VALUES (uid, cid, uid, p_inv, v_pid, v_name, coalesce(NULLIF(it->>'unit',''), 'قطعة'), v_qty, v_price, round(v_qty * v_price, 2), v_cost);
    v_subtotal := v_subtotal + round(v_qty * v_price, 2);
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
      (SELECT coalesce(sum(o.qty), 0) FROM public.invoice_items o WHERE o.invoice_id = v_ref AND o.product_id = it.product_id) AS sold,
      (SELECT coalesce(sum(x.qty), 0) FROM public.invoice_items x JOIN public.invoices xi ON xi.id = x.invoice_id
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
  v_subtotal numeric; v_discount numeric; v_total numeric; v_paid numeric;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  IF v_type NOT IN ('cash_sale','credit_sale','purchase','sale_return','purchase_return') THEN
    RAISE EXCEPTION 'invalid invoice type';
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'invoice needs at least one item';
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
  INSERT INTO public.invoices (user_id, company_id, created_by, number, invoice_type, party_id, party_name, party_phone, subtotal, discount, total, paid_amount, notes, stock_applied, ref_invoice_id)
  VALUES (uid, cid, uid, coalesce(v_rep || '-', '') || v_prefix || '-' || lpad(v_seq::text, greatest(5, length(v_seq::text)), '0'), v_type, v_party_id, v_party_name, v_party_phone, 0, 0, 0, 0,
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
  v_subtotal numeric; v_discount numeric; v_total numeric; v_paid numeric;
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
    v_sign := public.invoice_stock_sign(v_old.invoice_type);
    UPDATE public.products p SET qty = p.qty - v_sign * s.q
      FROM (SELECT product_id, sum(qty) AS q FROM public.invoice_items WHERE invoice_id = p_id AND product_id IS NOT NULL GROUP BY product_id) s
      WHERE p.id = s.product_id AND p.company_id = cid;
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
    v_sign := public.invoice_stock_sign(v_inv.invoice_type);
    UPDATE public.products p SET qty = p.qty - v_sign * s.q
      FROM (SELECT product_id, sum(qty) AS q FROM public.invoice_items WHERE invoice_id = p_id AND product_id IS NOT NULL GROUP BY product_id) s
      WHERE p.id = s.product_id AND p.company_id = cid;
  END IF;
  DELETE FROM public.invoices WHERE id = p_id AND company_id = cid;
END;
$$;

-- Restoring a backup replaces the whole company's data (admins only).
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
  INSERT INTO public.customers (id, user_id, company_id, created_by, name, phone, address, opening_balance, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.name, r.phone, r.address, coalesce(r.opening_balance,0), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.customers, coalesce(p_data->'customers','[]'::jsonb)) r WHERE r.name IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  INSERT INTO public.suppliers (id, user_id, company_id, created_by, name, phone, address, opening_balance, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.name, r.phone, r.address, coalesce(r.opening_balance,0), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.suppliers, coalesce(p_data->'suppliers','[]'::jsonb)) r WHERE r.name IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  INSERT INTO public.invoices (id, user_id, company_id, created_by, number, invoice_type, party_id, party_name, party_phone, subtotal, discount, total, paid_amount, notes, stock_applied, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.number, r.invoice_type, r.party_id, r.party_name, r.party_phone, coalesce(r.subtotal,0), coalesce(r.discount,0), coalesce(r.total,0), coalesce(r.paid_amount,0), r.notes, coalesce(r.stock_applied,false), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.invoices, coalesce(p_data->'invoices','[]'::jsonb)) r
  WHERE r.invoice_type IN ('cash_sale','credit_sale','purchase','sale_return','purchase_return')
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  INSERT INTO public.invoice_items (id, user_id, company_id, created_by, invoice_id, product_id, product_name, unit, qty, price, total, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.invoice_id,
    CASE WHEN EXISTS (SELECT 1 FROM public.products p WHERE p.id = r.product_id AND p.company_id = cid) THEN r.product_id ELSE NULL END,
    coalesce(r.product_name,''), coalesce(r.unit,'قطعة'), coalesce(r.qty,0), coalesce(r.price,0), coalesce(r.total,0), coalesce(r.created_at, now())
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

-- Join a company with a code. Allowed when the caller's own company is still empty
-- (they just signed up): it is removed and they join the code's company instead.
CREATE OR REPLACE FUNCTION public.join_company(p_code uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  v_target uuid; v_role text; v_own uuid; v_repcode text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  SELECT company_id, 'rep' INTO v_target, v_role FROM public.company_join_codes WHERE rep_code = p_code;
  IF v_target IS NULL THEN
    SELECT company_id, 'manager' INTO v_target, v_role FROM public.company_join_codes WHERE manager_code = p_code;
  END IF;
  IF v_target IS NULL THEN RAISE EXCEPTION 'invalid code'; END IF;
  SELECT company_id INTO v_own FROM public.company_members WHERE user_id = uid;
  IF v_own = v_target THEN RETURN v_role; END IF;
  IF v_own IS NOT NULL THEN
    -- **كل الجداول مش أربعة**: شركة فيها مصروفات أو شيكات أو عروض كانت بتتمسح بصفوفها اليتيمة
    -- (مفيش FK على company_id) فالمستخدم بيفقدها بالكامل (١٨ ديسمبر ٢٠٢٦).
    IF EXISTS (SELECT 1 FROM public.invoices WHERE company_id = v_own)
      OR EXISTS (SELECT 1 FROM public.products WHERE company_id = v_own)
      OR EXISTS (SELECT 1 FROM public.customers WHERE company_id = v_own)
      OR EXISTS (SELECT 1 FROM public.suppliers WHERE company_id = v_own)
      OR EXISTS (SELECT 1 FROM public.payments WHERE company_id = v_own)
      OR EXISTS (SELECT 1 FROM public.expenses WHERE company_id = v_own)
      OR EXISTS (SELECT 1 FROM public.cheques WHERE company_id = v_own)
      OR EXISTS (SELECT 1 FROM public.quotations WHERE company_id = v_own)
      OR EXISTS (SELECT 1 FROM public.orders WHERE company_id = v_own)
      OR EXISTS (SELECT 1 FROM public.stock_movements WHERE company_id = v_own) THEN
      RAISE EXCEPTION 'you already have a company with data';
    END IF;
    DELETE FROM public.companies WHERE id = v_own AND owner_id = uid;
    DELETE FROM public.company_members WHERE user_id = uid;
  END IF;
  IF v_role = 'rep' THEN
    v_repcode := 'R' || (SELECT count(*) + 1 FROM public.company_members WHERE company_id = v_target AND role = 'rep');
  END IF;
  INSERT INTO public.company_members (company_id, user_id, role, rep_code, display_name)
  SELECT v_target, uid, v_role, v_repcode, NULLIF(btrim(coalesce(s.rep_name, s.store_name, '')), '')
  FROM (SELECT 1) one LEFT JOIN public.app_settings s ON s.user_id = uid;
  UPDATE public.app_settings s SET store_name = c.name FROM public.companies c WHERE c.id = v_target AND s.user_id = uid AND (s.store_name IS NULL OR s.store_name = '');
  RETURN v_role;
END;
$$;

-- New join codes (old ones stop working). Admins only.
CREATE OR REPLACE FUNCTION public.regenerate_join_codes()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cid uuid := public.my_company_id();
BEGIN
  IF cid IS NULL OR NOT public.is_company_admin(cid) THEN RAISE EXCEPTION 'admins only'; END IF;
  UPDATE public.company_join_codes SET rep_code = gen_random_uuid(), manager_code = gen_random_uuid() WHERE company_id = cid;
END;
$$;

-- Hand the company to another member (they become owner, the caller becomes manager).
CREATE OR REPLACE FUNCTION public.transfer_ownership(p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
BEGIN
  IF uid IS NULL OR cid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.company_members WHERE company_id = cid AND user_id = uid AND role = 'owner') THEN
    RAISE EXCEPTION 'only the owner can transfer ownership';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.company_members WHERE company_id = cid AND user_id = p_user AND role <> 'owner') THEN
    RAISE EXCEPTION 'not a member';
  END IF;
  UPDATE public.company_members SET role = 'manager' WHERE company_id = cid AND user_id = uid;
  UPDATE public.company_members SET role = 'owner', rep_code = NULL WHERE company_id = cid AND user_id = p_user;
  UPDATE public.companies SET owner_id = p_user WHERE id = cid;
END;
$$;

-- "Delete my data": the owner wipes the company's business data. With other members
-- present, transfer ownership or remove them first.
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

REVOKE EXECUTE ON FUNCTION public.join_company(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.regenerate_join_codes() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.transfer_ownership(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.delete_my_account() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.delete_my_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_company(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.regenerate_join_codes() TO authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_ownership(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_my_account() TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_my_data() TO authenticated;

CREATE INDEX IF NOT EXISTS idx_invoices_company ON public.invoices(company_id, created_at);
CREATE INDEX IF NOT EXISTS idx_products_company ON public.products(company_id);
CREATE INDEX IF NOT EXISTS idx_members_user ON public.company_members(user_id);
