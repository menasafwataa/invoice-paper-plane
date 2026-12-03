-- Restoring a backup must never delete data the backup does not carry.
--
-- restore_backup() cleared quotations and customer_visits before putting rows back, but every
-- backup written before today contains neither table. Restoring one of those emptied both, silently.
-- That is the dangerous half of migrating from the old program: the file someone brings with them
-- has no quotations and no visits, and restoring it would delete the ones they already have here.
--
-- Now a table is cleared and refilled only when the backup being restored actually has that key.
-- Anything the file does not mention is left exactly as it is. A version 3 backup (which does carry
-- both tables) still replaces them, as before.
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

  IF p_data ? 'invoices' THEN
    DELETE FROM public.invoices WHERE company_id = cid;
  END IF;
  IF p_data ? 'payments' THEN
    DELETE FROM public.payments WHERE company_id = cid;
  END IF;
  IF p_data ? 'expenses' THEN
    DELETE FROM public.expenses WHERE company_id = cid;
  END IF;
  IF p_data ? 'products' THEN
    DELETE FROM public.products WHERE company_id = cid;
  END IF;
  IF p_data ? 'customers' THEN
    DELETE FROM public.customers WHERE company_id = cid;
  END IF;
  IF p_data ? 'suppliers' THEN
    DELETE FROM public.suppliers WHERE company_id = cid;
  END IF;

  IF p_data ? 'products' THEN
    INSERT INTO public.products (id, user_id, company_id, created_by, name, code, unit, cost_price, sale_price, qty, min_qty, created_at)
    SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.name, r.code, coalesce(r.unit,'قطعة'), coalesce(r.cost_price,0), coalesce(r.sale_price,0), coalesce(r.qty,0), coalesce(r.min_qty,0), coalesce(r.created_at, now())
    FROM jsonb_populate_recordset(NULL::public.products, coalesce(p_data->'products','[]'::jsonb)) r WHERE r.name IS NOT NULL
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  END IF;
  IF p_data ? 'customers' THEN
    INSERT INTO public.customers (id, user_id, company_id, created_by, name, phone, address, opening_balance, credit_limit, created_at)
    SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.name, r.phone, r.address, coalesce(r.opening_balance,0), coalesce(r.credit_limit,0), coalesce(r.created_at, now())
    FROM jsonb_populate_recordset(NULL::public.customers, coalesce(p_data->'customers','[]'::jsonb)) r WHERE r.name IS NOT NULL
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  END IF;
  IF p_data ? 'suppliers' THEN
    INSERT INTO public.suppliers (id, user_id, company_id, created_by, name, phone, address, opening_balance, created_at)
    SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.name, r.phone, r.address, coalesce(r.opening_balance,0), coalesce(r.created_at, now())
    FROM jsonb_populate_recordset(NULL::public.suppliers, coalesce(p_data->'suppliers','[]'::jsonb)) r WHERE r.name IS NOT NULL
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  END IF;
  IF p_data ? 'invoices' THEN
    INSERT INTO public.invoices (id, user_id, company_id, created_by, number, invoice_type, party_id, party_name, party_phone, subtotal, discount, extra_charges, extra_total, total, paid_amount, notes, stock_applied, created_at)
    SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.number, r.invoice_type, r.party_id, r.party_name, r.party_phone, coalesce(r.subtotal,0), coalesce(r.discount,0), coalesce(r.extra_charges,'[]'::jsonb), coalesce(r.extra_total,0), coalesce(r.total,0), coalesce(r.paid_amount,0), r.notes, coalesce(r.stock_applied,false), coalesce(r.created_at, now())
    FROM jsonb_populate_recordset(NULL::public.invoices, coalesce(p_data->'invoices','[]'::jsonb)) r
    WHERE r.invoice_type IN ('cash_sale','credit_sale','purchase','sale_return','purchase_return')
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  END IF;
  IF p_data ? 'invoice_items' THEN
    INSERT INTO public.invoice_items (id, user_id, company_id, created_by, invoice_id, product_id, product_name, unit, qty, price, total, discount, created_at)
    SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.invoice_id,
      CASE WHEN EXISTS (SELECT 1 FROM public.products p WHERE p.id = r.product_id AND p.company_id = cid) THEN r.product_id ELSE NULL END,
      coalesce(r.product_name,''), coalesce(r.unit,'قطعة'), coalesce(r.qty,0), coalesce(r.price,0), coalesce(r.total,0), coalesce(r.discount,0), coalesce(r.created_at, now())
    FROM jsonb_populate_recordset(NULL::public.invoice_items, coalesce(p_data->'invoice_items','[]'::jsonb)) r
    WHERE EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = r.invoice_id AND i.company_id = cid)
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  END IF;
  IF p_data ? 'payments' THEN
    INSERT INTO public.payments (id, user_id, company_id, created_by, party_type, party_id, party_name, amount, notes, created_at)
    SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.party_type, r.party_id, r.party_name, coalesce(r.amount,0), r.notes, coalesce(r.created_at, now())
    FROM jsonb_populate_recordset(NULL::public.payments, coalesce(p_data->'payments','[]'::jsonb)) r
    WHERE r.party_type IN ('customer','supplier')
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  END IF;
  IF p_data ? 'expenses' THEN
    INSERT INTO public.expenses (id, user_id, company_id, created_by, description, category, amount, created_at)
    SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.description, coalesce(r.category,'عام'), coalesce(r.amount,0), coalesce(r.created_at, now())
    FROM jsonb_populate_recordset(NULL::public.expenses, coalesce(p_data->'expenses','[]'::jsonb)) r WHERE r.description IS NOT NULL
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  END IF;
  IF p_data ? 'quotations' THEN
    DELETE FROM public.quotations WHERE company_id = cid;
    INSERT INTO public.quotations (id, user_id, company_id, created_by, number, party_id, party_name, party_phone, items, discount, extra_charges, total, notes, created_at)
    SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.number, r.party_id, r.party_name, r.party_phone, coalesce(r.items,'[]'::jsonb), coalesce(r.discount,0), coalesce(r.extra_charges,'[]'::jsonb), coalesce(r.total,0), r.notes, coalesce(r.created_at, now())
    FROM jsonb_populate_recordset(NULL::public.quotations, coalesce(p_data->'quotations','[]'::jsonb)) r
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  END IF;
  IF p_data ? 'customer_visits' THEN
    DELETE FROM public.customer_visits WHERE company_id = cid;
    INSERT INTO public.customer_visits (id, user_id, company_id, created_by, customer_id, customer_name, note, visited_at)
    SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.customer_id, r.customer_name, r.note, coalesce(r.visited_at, now())
    FROM jsonb_populate_recordset(NULL::public.customer_visits, coalesce(p_data->'customer_visits','[]'::jsonb)) r WHERE r.customer_name IS NOT NULL
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  END IF;

  IF p_data ? 'app_settings' THEN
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
  END IF;
  RETURN n;
END;
$$;
