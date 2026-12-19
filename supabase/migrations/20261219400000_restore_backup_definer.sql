-- 20261219400000_restore_backup_definer.sql
--
-- الخطوة (ب/٥) من إغلاق ثغرة التكلفة (١٩ ديسمبر ٢٠٢٦).
--
-- `restore_backup` بتقرا `products.cost_price` (بترجّع الأصناف من النسخة) وشغالة `security invoker`.
-- بعد `REVOKE` على العمود (الخطوة ج) كانت هتقع، والاسترجاع مسار مالك أساسي.
--
-- **فحص الدور قبل أي كتابة:** أول سطرين بعد `BEGIN` هما
--   `IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated';`
--   `IF cid IS NULL OR NOT public.is_company_admin(cid) THEN RAISE EXCEPTION 'only the owner or a manager can restore a backup';`
-- يعني **قبل** أول INSERT وأول DELETE — مفيش أي احتمال إن مندوب يمسح حاجة قبل ما يترفض. الفحص ده
-- متطابق حرفيًا مع التعريف الحالي؛ اللي اتغيّر هو الهيدر بس.
--
-- ROLLBACK: أعِد تعريفها من `20261219107000_restore_keeps_branch_and_details.sql` كما هو.

CREATE OR REPLACE FUNCTION public.restore_backup(p_data jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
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
  -- **الفاتورة بترجع بفرعها وتفصيل دفعها وطريقة خصمها**: `branch_id` كان بيتشال فكل فاتورة
  -- مسترجعة تروح على فرع اللي بيعمل الاسترجاع (`NOT NULL DEFAULT my_branch_id()`)، و`paid_parts`
  -- كان بيرجع «دفعة واحدة» بدل نقدي + إنستا باي، و`discount_kind/discount_pct` يرجعوا «مبلغ»
  -- (١٨ ديسمبر ٢٠٢٦). نفس الأعمدة اللي الاسترجاع القديم كان بيحفظها.
  INSERT INTO public.invoices (id, user_id, company_id, created_by, number, invoice_type, party_id, party_name, party_phone, subtotal, discount, discount_kind, discount_pct, extra_charges, extra_total, total, paid_amount, paid_parts, notes, stock_applied, ref_invoice_id, branch_id, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.number, r.invoice_type, r.party_id, r.party_name, r.party_phone, coalesce(r.subtotal,0), coalesce(r.discount,0), coalesce(r.discount_kind,'amount'), coalesce(r.discount_pct,0), coalesce(r.extra_charges,'[]'::jsonb), coalesce(r.extra_total,0), coalesce(r.total,0), coalesce(r.paid_amount,0), coalesce(r.paid_parts,'[]'::jsonb), r.notes, coalesce(r.stock_applied,false), r.ref_invoice_id, coalesce(r.branch_id, public.my_branch_id()), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.invoices, coalesce(p_data->'invoices','[]'::jsonb)) r
  WHERE r.invoice_type IN ('cash_sale','credit_sale','purchase','sale_return','purchase_return')
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  -- **البند بيرجع بتكلفته المجمّدة ومعامل وحدته وعرضه**: من غير `unit_cost` الربح المستورد بيبقى
  -- مجهول، ومن غير `unit_factor` الكمية بالكرتونة تتحول لقطع، ومن غير `promo_*` العرض يختفي.
  INSERT INTO public.invoice_items (id, user_id, company_id, created_by, invoice_id, product_id, product_name, unit, unit_factor, qty, price, total, discount, unit_cost, promo_discount, promo_name, promo_kind, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.invoice_id,
    CASE WHEN EXISTS (SELECT 1 FROM public.products p WHERE p.id = r.product_id AND p.company_id = cid) THEN r.product_id ELSE NULL END,
    coalesce(r.product_name,''), coalesce(r.unit,'قطعة'), coalesce(r.unit_factor,1), coalesce(r.qty,0), coalesce(r.price,0), coalesce(r.total,0), coalesce(r.discount,0),
    coalesce(r.unit_cost,0), coalesce(r.promo_discount,0), r.promo_name, r.promo_kind, coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.invoice_items, coalesce(p_data->'invoice_items','[]'::jsonb)) r
  WHERE EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = r.invoice_id AND i.company_id = cid)
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  -- **السند بيرجع باتجاهه وطريقته وربطه بفاتورته وفرعه**: كان بيرجع «قبض» دايمًا وبلا طريقة،
  -- فسند صرف لمورد كان يتحول قبض، والربط بفاتورة يضيع فالباقي يطلع غلط.
  INSERT INTO public.payments (id, user_id, company_id, created_by, party_type, party_id, party_name, amount, direction, method, reference, invoice_id, branch_id, notes, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.party_type, r.party_id, r.party_name, coalesce(r.amount,0),
    coalesce(r.direction,'in'), r.method, r.reference, r.invoice_id, coalesce(r.branch_id, public.my_branch_id()), r.notes, coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.payments, coalesce(p_data->'payments','[]'::jsonb)) r
  WHERE r.party_type IN ('customer','supplier')
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  INSERT INTO public.expenses (id, user_id, company_id, created_by, description, category, amount, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.description, coalesce(r.category,'عام'), coalesce(r.amount,0), coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.expenses, coalesce(p_data->'expenses','[]'::jsonb)) r WHERE r.description IS NOT NULL
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  INSERT INTO public.quotations (id, user_id, company_id, created_by, number, party_id, party_name, party_phone, items, discount, extra_charges, total, notes, created_at)
  SELECT coalesce(r.id, gen_random_uuid()), uid, cid, uid, r.number, r.party_id, r.party_name, r.party_phone, coalesce(r.items,'[]'::jsonb), coalesce(r.discount,0), coalesce(r.extra_charges,'[]'::jsonb), coalesce(r.total,0), r.notes, coalesce(r.created_at, now())
  FROM jsonb_populate_recordset(NULL::public.quotations, coalesce(p_data->'quotations','[]'::jsonb)) r
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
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

revoke all on function public.restore_backup(jsonb) from public, anon;
grant execute on function public.restore_backup(jsonb) to authenticated;
