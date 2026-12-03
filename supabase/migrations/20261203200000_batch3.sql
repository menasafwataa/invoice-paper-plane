-- Batch 3. Run top to bottom in the Lovable SQL editor. Each section is independent,
-- but the order matters: the unique names must be clean before the index, and the
-- restore functions must exist before the app offers a preview.

-- ============================================================
-- 1) No duplicate item or party names (audit 16)
--    This block names the duplicates and stops. Rename them, then run the block again.
-- ============================================================
DO $$
DECLARE d text;
BEGIN
  SELECT string_agg(format('%s (×%s)', name, n), '، ') INTO d FROM (
    SELECT lower(btrim(name)) AS name, count(*) AS n FROM public.products GROUP BY 1 HAVING count(*) > 1
  ) x;
  IF d IS NOT NULL THEN RAISE EXCEPTION 'أصناف مكررة — غيّر الأسماء دي الأول: %', d; END IF;
  d := NULL;
  SELECT string_agg(format('%s (×%s)', name, n), '، ') INTO d FROM (
    SELECT lower(btrim(name)) AS name, count(*) AS n FROM public.customers GROUP BY 1 HAVING count(*) > 1
  ) x;
  IF d IS NOT NULL THEN RAISE EXCEPTION 'عملاء مكررين — غيّر الأسماء دي الأول: %', d; END IF;
  d := NULL;
  SELECT string_agg(format('%s (×%s)', name, n), '، ') INTO d FROM (
    SELECT lower(btrim(name)) AS name, count(*) AS n FROM public.suppliers GROUP BY 1 HAVING count(*) > 1
  ) x;
  IF d IS NOT NULL THEN RAISE EXCEPTION 'موردين مكررين — غيّر الأسماء دي الأول: %', d; END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS products_company_name_uidx ON public.products (company_id, lower(btrim(name)));
CREATE UNIQUE INDEX IF NOT EXISTS customers_company_name_uidx ON public.customers (company_id, lower(btrim(name)));
CREATE UNIQUE INDEX IF NOT EXISTS suppliers_company_name_uidx ON public.suppliers (company_id, lower(btrim(name)));

-- ============================================================
-- 2) One timezone per company, and the home totals use it (audit 10)
-- ============================================================
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'Africa/Cairo';

CREATE OR REPLACE FUNCTION public.company_tz()
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT coalesce((SELECT c.timezone FROM public.companies c WHERE c.id = public.my_company_id()), 'Africa/Cairo');
$$;
REVOKE EXECUTE ON FUNCTION public.company_tz() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.company_tz() TO authenticated;

CREATE OR REPLACE FUNCTION public.home_summary()
RETURNS json LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  tz text := public.company_tz();
  v_today numeric := 0;
  v_month numeric := 0;
  v_receivable numeric := 0;
  v_payable numeric := 0;
BEGIN
  IF uid IS NULL OR cid IS NULL THEN
    RETURN json_build_object('today_sales', 0, 'month_sales', 0, 'receivable', 0, 'payable', 0);
  END IF;

  SELECT coalesce(sum(i.total), 0) INTO v_today
  FROM public.invoices i
  WHERE i.company_id = cid AND i.invoice_type IN ('cash_sale', 'credit_sale')
    AND (i.created_at AT TIME ZONE tz) >= date_trunc('day', now() AT TIME ZONE tz);

  SELECT coalesce(sum(i.total), 0) INTO v_month
  FROM public.invoices i
  WHERE i.company_id = cid AND i.invoice_type IN ('cash_sale', 'credit_sale')
    AND (i.created_at AT TIME ZONE tz) >= date_trunc('month', now() AT TIME ZONE tz);

  SELECT coalesce(sum(CASE
      WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN i.total - i.paid_amount
      WHEN i.invoice_type = 'sale_return' THEN -i.total
      ELSE 0 END), 0)
  INTO v_receivable
  FROM public.invoices i WHERE i.company_id = cid;

  SELECT v_receivable - coalesce((SELECT sum(p.amount) FROM public.payments p WHERE p.company_id = cid AND p.party_type = 'customer'), 0)
    + coalesce((SELECT sum(c.opening_balance) FROM public.customers c WHERE c.company_id = cid), 0)
  INTO v_receivable;

  SELECT coalesce(sum(CASE
      WHEN i.invoice_type = 'purchase' THEN i.total - i.paid_amount
      WHEN i.invoice_type = 'purchase_return' THEN -i.total
      ELSE 0 END), 0)
  INTO v_payable
  FROM public.invoices i WHERE i.company_id = cid;

  SELECT v_payable - coalesce((SELECT sum(p.amount) FROM public.payments p WHERE p.company_id = cid AND p.party_type = 'supplier'), 0)
    + coalesce((SELECT sum(s.opening_balance) FROM public.suppliers s WHERE s.company_id = cid), 0)
  INTO v_payable;

  RETURN json_build_object(
    'today_sales', round(v_today, 2),
    'month_sales', round(v_month, 2),
    'receivable', round(v_receivable, 2),
    'payable', round(v_payable, 2)
  );
END;
$$;

-- ============================================================
-- 3) A save that cannot land twice, and the invoice + its payment in one go
--    (audit 5, 17, 19). The app sends a client id it generated when the invoice was made,
--    so a retry after a dropped connection returns the invoice already saved.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.invoice_saves (
  company_id uuid NOT NULL,
  client_id text NOT NULL,
  invoice_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, client_id)
);
ALTER TABLE public.invoice_saves ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS invoice_saves_company ON public.invoice_saves;
CREATE POLICY invoice_saves_company ON public.invoice_saves
  FOR ALL USING (company_id = public.my_company_id())
  WITH CHECK (company_id = public.my_company_id());

CREATE OR REPLACE FUNCTION public.save_invoice_once(p_client_id text, p_invoice jsonb, p_items jsonb, p_payment jsonb DEFAULT NULL)
RETURNS public.invoices
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_id uuid;
  v_inv public.invoices;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  IF p_client_id IS NULL OR btrim(p_client_id) = '' THEN
    RETURN public.save_invoice(p_invoice, p_items);
  END IF;

  INSERT INTO public.invoice_saves (company_id, client_id, created_by)
  VALUES (cid, p_client_id, uid)
  ON CONFLICT (company_id, client_id) DO NOTHING
  RETURNING invoice_id INTO v_id;

  IF NOT FOUND THEN
    SELECT i.* INTO v_inv
    FROM public.invoices i
    JOIN public.invoice_saves s ON s.invoice_id = i.id
    WHERE s.company_id = cid AND s.client_id = p_client_id;
    IF FOUND THEN RETURN v_inv; END IF;
    -- An earlier attempt claimed the key and never finished: take it over and save now.
    UPDATE public.invoice_saves SET created_by = uid, created_at = now()
    WHERE company_id = cid AND client_id = p_client_id;
  END IF;

  v_inv := public.save_invoice(p_invoice, p_items);
  UPDATE public.invoice_saves SET invoice_id = v_inv.id WHERE company_id = cid AND client_id = p_client_id;

  IF p_payment IS NOT NULL AND jsonb_typeof(p_payment) = 'object' THEN
    INSERT INTO public.payments (user_id, company_id, created_by, party_type, party_id, party_name, amount, notes, method, reference)
    VALUES (uid, cid, uid,
      CASE WHEN p_payment->>'party_type' IN ('customer','supplier') THEN p_payment->>'party_type' ELSE 'customer' END,
      NULLIF(p_payment->>'party_id','')::uuid,
      NULLIF(btrim(coalesce(p_payment->>'party_name','')), ''),
      coalesce((p_payment->>'amount')::numeric, 0),
      p_payment->>'notes', p_payment->>'method', p_payment->>'reference');
  END IF;

  RETURN v_inv;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.save_invoice_once(text, jsonb, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_invoice_once(text, jsonb, jsonb, jsonb) TO authenticated;

-- ============================================================
-- 4) Fill lines saved with no cost from the item's LAST purchase invoice (audit 6)
--    Never touches a line that already has a real cost. An item with no purchase
--    invoice stays uncosted, and stays in the «بنود من غير تكلفة» list.
-- ============================================================
CREATE OR REPLACE FUNCTION public.fill_missing_line_costs(p_company uuid DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  cid uuid := coalesce(p_company, public.my_company_id());
  every_company boolean := false;
  n integer := 0;
BEGIN
  IF cid IS NULL THEN
    -- Inside the app a user always has a company. With no user at all (the SQL editor) this
    -- runs over every company, each one matched only against its own purchases.
    IF auth.uid() IS NULL THEN every_company := true; ELSE RETURN 0; END IF;
  END IF;

  -- Set-based: the last purchase cost of each item is worked out once, then one UPDATE. (A
  -- per-line subquery over thousands of invoices is too slow to finish.)
  WITH last_cost AS (
    SELECT DISTINCT ON (pi.company_id, pc.product_id)
           pi.company_id, pc.product_id,
           -- Older purchase lines carry the cost in price with unit_cost empty; take either.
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
  RETURN n;
END;
$$;
CREATE INDEX IF NOT EXISTS invoice_items_product_idx ON public.invoice_items (product_id);
CREATE INDEX IF NOT EXISTS invoices_type_company_idx ON public.invoices (company_id, invoice_type);
REVOKE EXECUTE ON FUNCTION public.fill_missing_line_costs(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fill_missing_line_costs(uuid) TO authenticated;

-- ============================================================
-- 5) A restore that keeps every detail, and a preview before it wipes anything
--    (audit 1, 20). Cartons stay cartons, costs stay, returns stay attached.
-- ============================================================
CREATE OR REPLACE FUNCTION public.restore_backup_preview(p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL OR NOT public.is_company_admin(cid) THEN
    RAISE EXCEPTION 'only the owner or a manager can restore a backup';
  END IF;
  IF jsonb_typeof(p_data) <> 'object' THEN RAISE EXCEPTION 'invalid backup'; END IF;
  RETURN jsonb_build_object(
    'incoming', jsonb_build_object(
      'products', jsonb_array_length(coalesce(p_data->'products', '[]'::jsonb)),
      'customers', jsonb_array_length(coalesce(p_data->'customers', '[]'::jsonb)),
      'suppliers', jsonb_array_length(coalesce(p_data->'suppliers', '[]'::jsonb)),
      'invoices', jsonb_array_length(coalesce(p_data->'invoices', '[]'::jsonb)),
      'invoice_items', jsonb_array_length(coalesce(p_data->'invoice_items', '[]'::jsonb)),
      'payments', jsonb_array_length(coalesce(p_data->'payments', '[]'::jsonb)),
      'expenses', jsonb_array_length(coalesce(p_data->'expenses', '[]'::jsonb)),
      'quotations', jsonb_array_length(coalesce(p_data->'quotations', '[]'::jsonb)),
      'customer_visits', jsonb_array_length(coalesce(p_data->'customer_visits', '[]'::jsonb))
    ),
    'current', jsonb_build_object(
      'products', (SELECT count(*) FROM public.products WHERE company_id = cid),
      'customers', (SELECT count(*) FROM public.customers WHERE company_id = cid),
      'suppliers', (SELECT count(*) FROM public.suppliers WHERE company_id = cid),
      'invoices', (SELECT count(*) FROM public.invoices WHERE company_id = cid),
      'payments', (SELECT count(*) FROM public.payments WHERE company_id = cid),
      'expenses', (SELECT count(*) FROM public.expenses WHERE company_id = cid),
      'quotations', (SELECT count(*) FROM public.quotations WHERE company_id = cid),
      'customer_visits', (SELECT count(*) FROM public.customer_visits WHERE company_id = cid)
    )
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.restore_backup_preview(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_backup_preview(jsonb) TO authenticated;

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
  IF cid IS NULL OR NOT public.is_company_admin(cid) THEN
    RAISE EXCEPTION 'only the owner or a manager can restore a backup';
  END IF;
  IF jsonb_typeof(p_data) <> 'object' THEN RAISE EXCEPTION 'invalid backup'; END IF;

  DELETE FROM public.invoices WHERE company_id = cid;
  DELETE FROM public.payments WHERE company_id = cid;
  DELETE FROM public.expenses WHERE company_id = cid;
  DELETE FROM public.products WHERE company_id = cid;
  DELETE FROM public.customers WHERE company_id = cid;
  DELETE FROM public.suppliers WHERE company_id = cid;

  INSERT INTO public.products (id, user_id, company_id, created_by, name, code, unit, cost_price, sale_price, qty, min_qty, unit2_name, unit2_factor, unit2_price, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.name, r.code, coalesce(r.unit, 'قطعة'), coalesce(r.cost_price, 0), coalesce(r.sale_price, 0), coalesce(r.qty, 0), coalesce(r.min_qty, 0), r.unit2_name, r.unit2_factor, r.unit2_price, coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.products, coalesce(p_data->'products', '[]'::jsonb)) r
  WHERE r.name IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

  INSERT INTO public.customers (id, user_id, company_id, created_by, name, phone, address, opening_balance, credit_limit, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.name, r.phone, r.address, coalesce(r.opening_balance, 0), coalesce(r.credit_limit, 0), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.customers, coalesce(p_data->'customers', '[]'::jsonb)) r
  WHERE r.name IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

  INSERT INTO public.suppliers (id, user_id, company_id, created_by, name, phone, address, opening_balance, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.name, r.phone, r.address, coalesce(r.opening_balance, 0), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.suppliers, coalesce(p_data->'suppliers', '[]'::jsonb)) r
  WHERE r.name IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

  -- ref_invoice_id is set after the invoices exist, so a return keeps its original.
  INSERT INTO public.invoices (id, user_id, company_id, created_by, number, invoice_type, party_id, party_name, party_phone, subtotal, discount, extra_charges, extra_total, total, paid_amount, notes, stock_applied, warehouse_id, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.number, r.invoice_type, r.party_id, r.party_name, r.party_phone, coalesce(r.subtotal, 0), coalesce(r.discount, 0), coalesce(r.extra_charges, '[]'::jsonb), coalesce(r.extra_total, 0), coalesce(r.total, 0), coalesce(r.paid_amount, 0), r.notes, coalesce(r.stock_applied, false), r.warehouse_id, coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.invoices, coalesce(p_data->'invoices', '[]'::jsonb)) r
  WHERE r.invoice_type IN ('cash_sale', 'credit_sale', 'purchase', 'sale_return', 'purchase_return')
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

  UPDATE public.invoices i
  SET ref_invoice_id = r.ref_invoice_id
  FROM jsonb_populate_recordset(NULL::public.invoices, coalesce(p_data->'invoices', '[]'::jsonb)) r
  WHERE i.id = r.id AND i.company_id = cid
    AND r.ref_invoice_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.invoices p WHERE p.id = r.ref_invoice_id AND p.company_id = cid);

  INSERT INTO public.invoice_items (id, user_id, company_id, created_by, invoice_id, product_id, product_name, unit, qty, price, total, discount, unit_cost, unit_factor, promo_id, promo_name, promo_kind, promo_discount, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.invoice_id,
    CASE WHEN EXISTS (SELECT 1 FROM public.products p WHERE p.id = r.product_id AND p.company_id = cid) THEN r.product_id ELSE NULL END,
    coalesce(r.product_name, ''), coalesce(r.unit, 'قطعة'), coalesce(r.qty, 0), coalesce(r.price, 0), coalesce(r.total, 0), coalesce(r.discount, 0),
    r.unit_cost, coalesce(r.unit_factor, 1), r.promo_id, r.promo_name, r.promo_kind, coalesce(r.promo_discount, 0), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.invoice_items, coalesce(p_data->'invoice_items', '[]'::jsonb)) r
  WHERE EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = r.invoice_id AND i.company_id = cid)
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

  INSERT INTO public.payments (id, user_id, company_id, created_by, party_type, party_id, party_name, amount, notes, method, reference, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.party_type, r.party_id, r.party_name, coalesce(r.amount, 0), r.notes, r.method, r.reference, coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.payments, coalesce(p_data->'payments', '[]'::jsonb)) r
  WHERE r.party_type IN ('customer', 'supplier')
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

  INSERT INTO public.expenses (id, user_id, company_id, created_by, description, category, amount, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.description, coalesce(r.category, 'عام'), coalesce(r.amount, 0), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.expenses, coalesce(p_data->'expenses', '[]'::jsonb)) r
  WHERE r.description IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

  DELETE FROM public.quotations WHERE company_id = cid;
  INSERT INTO public.quotations (id, user_id, company_id, created_by, number, party_id, party_name, party_phone, items, discount, extra_charges, total, notes, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.number, r.party_id, r.party_name, r.party_phone, coalesce(r.items, '[]'::jsonb), coalesce(r.discount, 0), coalesce(r.extra_charges, '[]'::jsonb), coalesce(r.total, 0), r.notes, coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.quotations, coalesce(p_data->'quotations', '[]'::jsonb)) r
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

  DELETE FROM public.customer_visits WHERE company_id = cid;
  INSERT INTO public.customer_visits (id, user_id, company_id, created_by, customer_id, customer_name, note, visited_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.customer_id, r.customer_name, r.note, coalesce(r.visited_at, now())
  FROM jsonb_populate_recordset(NULL::public.customer_visits, coalesce(p_data->'customer_visits', '[]'::jsonb)) r
  WHERE r.customer_name IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

  s := p_data->'app_settings'->0;
  IF s IS NOT NULL AND jsonb_typeof(s) = 'object' THEN
    INSERT INTO public.app_settings (user_id) VALUES (uid) ON CONFLICT (user_id) DO NOTHING;
    UPDATE public.app_settings SET
      store_name = coalesce(NULLIF(s->>'store_name', ''), store_name),
      phone = s->>'phone', address = s->>'address',
      currency = coalesce(NULLIF(s->>'currency', ''), currency),
      whatsapp_country_code = coalesce(NULLIF(s->>'whatsapp_country_code', ''), whatsapp_country_code),
      pricing_mode = CASE WHEN s->>'pricing_mode' IN ('global', 'party') THEN s->>'pricing_mode' ELSE pricing_mode END,
      invoice_footer = s->>'invoice_footer', rep_name = s->>'rep_name', rep_phone = s->>'rep_phone'
    WHERE user_id = uid;
    UPDATE public.companies SET name = coalesce(NULLIF(s->>'store_name', ''), name) WHERE id = cid;
    n := n + 1;
  END IF;

  RETURN n;
END;
$$;

-- Fill the costs that were never recorded, now that every purchase line is back.
SELECT public.fill_missing_line_costs(NULL);
