-- Live-only schema: what production has and no migration in this repository creates.
--
-- Captured from the production catalog on 2026-12-08 (Africa/Cairo), object by object, and compared
-- against every file in supabase/migrations and drizzle/migrations. This is a proposal, not a change
-- that has been applied anywhere: it is on a branch, in a draft pull request, for Mena to accept or
-- drop. AGENTS.md tells Lovable not to edit migrations by hand, so the decision is his.
--
-- Why it exists: the database has drifted from the repo. Several functions and three tables were
-- created directly in production, and one column was added, without a migration. A fresh database
-- built from the repo would come up without them, and the app would fail at the first invoice save,
-- the first stock transfer and the first order.
--
-- Everything here is the definition that is live now, read back from the catalog, not a rewrite.
-- Every statement is idempotent: create table if not exists, add column if not exists, create index
-- if not exists, create or replace function, drop policy if exists before create policy. Running
-- this against production as it stands changes nothing and raises nothing.
--
-- Order matters only in these ways: _order_number must exist before the trigger on orders, and the
-- tables must exist before their policies and grants. Everything else is independent.
--
-- Known difference in the other direction, deliberately not touched here: migrations create
-- public.user_active_session and the live database has no such table. Dropping it or recreating it
-- would each be a decision for Mena, so this file does neither.

-- ============================================================
-- 1. companies.order_counter: the counter the public order link reads and bumps.
-- ============================================================
alter table public.companies add column if not exists order_counter integer not null default 0;

-- ============================================================
-- 2. Idempotent stock transfer. The old transfer_stock stays untouched: older app builds call it.
-- ============================================================
alter table public.stock_transfers add column if not exists request_id uuid;
create unique index if not exists stock_transfers_request_id_key
  on public.stock_transfers (request_id) where request_id is not null;

-- transfer_stock_once: one row per request id, so a lost response cannot move stock twice.
CREATE OR REPLACE FUNCTION public.transfer_stock_once(p_from uuid, p_to uuid, p_product uuid, p_qty numeric, p_request uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  v_id uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF p_request IS NULL THEN RAISE EXCEPTION 'request id required'; END IF;
  -- Two taps of the same request wait for each other, the second one sees the first one's row.
  PERFORM pg_advisory_xact_lock(hashtext(p_request::text));
  IF EXISTS (SELECT 1 FROM public.stock_transfers WHERE request_id = p_request AND created_by = uid) THEN
    RETURN;
  END IF;
  PERFORM public.transfer_stock(p_from, p_to, p_product, p_qty);
  SELECT id INTO v_id FROM public.stock_transfers
   WHERE created_by = uid AND request_id IS NULL AND created_at = now()
     AND from_warehouse = p_from AND to_warehouse = p_to AND product_id = p_product AND qty = p_qty
   LIMIT 1;
  -- If the row transfer_stock wrote cannot be found, nothing is kept: the whole call rolls back, the
  -- stock does not move, and the client retries cleanly. It never returns success with no mark.
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'transfer row not found after transfer_stock';
  END IF;
  UPDATE public.stock_transfers SET request_id = p_request WHERE id = v_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'could not mark the transfer with its request id';
  END IF;
END;
$function$ ;
revoke all on function public.transfer_stock_once(uuid, uuid, uuid, numeric, uuid) from public, anon;
grant execute on function public.transfer_stock_once(uuid, uuid, uuid, numeric, uuid) to authenticated, service_role;

-- ============================================================
-- 3. Device invoice numbers: the block table, its policy and grants.
-- ============================================================
create table if not exists public.invoice_number_blocks (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  user_id uuid not null,
  first_seq integer not null,
  last_seq integer not null,
  created_at timestamptz not null default now(),
  constraint invoice_number_blocks_check check (last_seq >= first_seq)
);
alter table public.invoice_number_blocks enable row level security;
drop policy if exists "own blocks select" on public.invoice_number_blocks;
create policy "own blocks select" on public.invoice_number_blocks for select to authenticated
  using (company_id = public.my_company_id() and user_id = auth.uid());
grant select on public.invoice_number_blocks to authenticated;
grant all on public.invoice_number_blocks to service_role;

-- reserve_invoice_numbers: hands out one block in a single statement.
CREATE OR REPLACE FUNCTION public.reserve_invoice_numbers(p_count integer DEFAULT 100)
 RETURNS TABLE(first_seq integer, last_seq integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_last integer;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  IF p_count IS NULL OR p_count < 1 OR p_count > 200 THEN RAISE EXCEPTION 'count must be between 1 and 200'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.company_members WHERE company_id = cid AND user_id = uid) THEN
    RAISE EXCEPTION 'not a member';
  END IF;
  UPDATE public.companies
    SET invoice_counter = greatest(invoice_counter,
      coalesce((SELECT max(NULLIF(regexp_replace(number, '^.*-', '', 'g'), '')::integer) FROM public.invoices WHERE company_id = cid), 0)) + p_count
    WHERE id = cid
    RETURNING invoice_counter INTO v_last;
  INSERT INTO public.invoice_number_blocks (company_id, user_id, first_seq, last_seq)
  VALUES (cid, uid, v_last - p_count + 1, v_last);
  RETURN QUERY SELECT v_last - p_count + 1, v_last;
END;
$function$ ;
revoke all on function public.reserve_invoice_numbers(integer) from public, anon;
grant execute on function public.reserve_invoice_numbers(integer) to authenticated, service_role;

-- _claim_device_number: pins a device number on the invoice that was just saved, inside the
-- caller's own block, and raises otherwise so the whole save rolls back.
CREATE OR REPLACE FUNCTION public._claim_device_number(p_invoice uuid, p_number text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_type text;
  v_rep text;
  v_prefix text;
  v_tail text;
  v_seq integer;
BEGIN
  IF uid IS NULL OR cid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  SELECT invoice_type INTO v_type FROM public.invoices WHERE id = p_invoice AND company_id = cid AND created_by = uid;
  IF v_type IS NULL THEN RAISE EXCEPTION 'invoice not found'; END IF;
  -- The same prefix save_invoice would have written: the member's rep code (a uuid, and the owner has
  -- none) then the type prefix. Anything else is not this user's number.
  SELECT rep_code INTO v_rep FROM public.company_members WHERE company_id = cid AND user_id = uid;
  v_prefix := coalesce(v_rep || '-', '') ||
    CASE v_type WHEN 'cash_sale' THEN 'CS' WHEN 'credit_sale' THEN 'CR' WHEN 'purchase' THEN 'PU' WHEN 'sale_return' THEN 'SR' ELSE 'PR' END || '-';
  IF p_number IS NULL OR left(p_number, length(v_prefix)) <> v_prefix THEN
    RAISE EXCEPTION 'invalid invoice number';
  END IF;
  v_tail := substr(p_number, length(v_prefix) + 1);
  IF v_tail !~ '^[0-9]{5,9}$' THEN RAISE EXCEPTION 'invalid invoice number'; END IF;
  v_seq := v_tail::integer;
  IF NOT EXISTS (
    SELECT 1 FROM public.invoice_number_blocks b
    WHERE b.company_id = cid AND b.user_id = uid AND v_seq BETWEEN b.first_seq AND b.last_seq
  ) THEN
    RAISE EXCEPTION 'invoice number is not in your reserved range';
  END IF;
  -- A real duplicate hits invoices_company_number (unique) and raises 23505: refused, nothing saved.
  UPDATE public.invoices SET number = p_number WHERE id = p_invoice AND number IS DISTINCT FROM p_number;
END;
$function$ ;
revoke all on function public._claim_device_number(uuid, text) from public, anon;
grant execute on function public._claim_device_number(uuid, text) to authenticated, service_role;

-- save_invoice_once: the batch3 body plus the device number claim after save_invoice returns.
-- The repo has an older body of this function in supabase/migrations/20261203200000_batch3.sql.
CREATE OR REPLACE FUNCTION public.save_invoice_once(p_client_id text, p_invoice jsonb, p_items jsonb, p_payment jsonb DEFAULT NULL::jsonb)
 RETURNS invoices
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_id uuid;
  v_inv public.invoices;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  IF p_client_id IS NULL OR btrim(p_client_id) = '' THEN
    v_inv := public.save_invoice(p_invoice, p_items);
    IF NULLIF(btrim(coalesce(p_invoice->>'number', '')), '') IS NOT NULL THEN
      PERFORM public._claim_device_number(v_inv.id, btrim(p_invoice->>'number'));
      SELECT * INTO v_inv FROM public.invoices WHERE id = v_inv.id;
    END IF;
    RETURN v_inv;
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
    UPDATE public.invoice_saves SET created_by = uid, created_at = now()
    WHERE company_id = cid AND client_id = p_client_id;
  END IF;

  v_inv := public.save_invoice(p_invoice, p_items);
  IF NULLIF(btrim(coalesce(p_invoice->>'number', '')), '') IS NOT NULL THEN
    PERFORM public._claim_device_number(v_inv.id, btrim(p_invoice->>'number'));
    SELECT * INTO v_inv FROM public.invoices WHERE id = v_inv.id;
  END IF;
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
$function$ ;
revoke all on function public.save_invoice_once(text, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.save_invoice_once(text, jsonb, jsonb, jsonb) to authenticated, service_role;

-- ============================================================
-- 4. orders: created in production, never in a migration. Migrations already insert into it.
-- ============================================================
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  company_id uuid not null default public.my_company_id(),
  created_by uuid not null default auth.uid(),
  number text,
  customer_id uuid,
  customer_name text,
  customer_phone text,
  items jsonb not null default '[]'::jsonb,
  delivery_date date,
  status text not null default 'open',
  notes text,
  invoice_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint orders_company_id_number_key unique (company_id, number)
);
create index if not exists orders_company_created on public.orders (company_id, created_at desc);
create index if not exists orders_company_status on public.orders (company_id, status);
alter table public.orders enable row level security;
drop policy if exists "company orders select" on public.orders;
create policy "company orders select" on public.orders for select to authenticated
  using (company_id = public.my_company_id());
drop policy if exists "company orders insert" on public.orders;
create policy "company orders insert" on public.orders for insert to authenticated
  with check (company_id = public.my_company_id() and created_by = auth.uid());
drop policy if exists "company orders update" on public.orders;
create policy "company orders update" on public.orders for update to authenticated
  using (company_id = public.my_company_id() and (public.is_company_admin(company_id) or created_by = auth.uid()))
  with check (company_id = public.my_company_id());
drop policy if exists "company orders delete" on public.orders;
create policy "company orders delete" on public.orders for delete to authenticated
  using (company_id = public.my_company_id() and (public.is_company_admin(company_id) or created_by = auth.uid()));
-- Production grants the full table privilege set to anon as well as authenticated and service_role;
-- row level security is what actually gates access. Reproduced here so the two databases match.
grant all on public.orders to anon, authenticated, service_role;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'sandbox_exec') then
    execute 'grant insert, select on public.orders to sandbox_exec';
  end if;
end $$;

-- _order_number: the order number sequence, called by the trigger below.
CREATE OR REPLACE FUNCTION public._order_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v integer;
BEGIN
  IF NEW.number IS NULL OR btrim(NEW.number) = '' THEN
    v := public._next_order_seq(NEW.company_id);
    NEW.number := lpad(v::text, greatest(5, length(v::text)), '0');
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$ ;
drop trigger if exists order_number on public.orders;
create trigger order_number before insert or update on public.orders
  for each row execute function public._order_number();

-- ============================================================
-- 5. wanted_items: also created in production only, and already listed by migrations' backup code.
-- ============================================================
create table if not exists public.wanted_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  company_id uuid not null default public.my_company_id(),
  created_by uuid not null default auth.uid(),
  customer_id uuid,
  customer_name text,
  product_id uuid,
  product_name text not null,
  unit text,
  qty numeric not null default 1,
  order_id uuid references public.orders(id) on delete set null,
  status text not null default 'open',
  note text,
  created_at timestamptz not null default now()
);
create index if not exists wanted_company_status on public.wanted_items (company_id, status, created_at desc);
create index if not exists wanted_product on public.wanted_items (company_id, product_id);
alter table public.wanted_items enable row level security;
drop policy if exists "company wanted select" on public.wanted_items;
create policy "company wanted select" on public.wanted_items for select to authenticated
  using (company_id = public.my_company_id());
drop policy if exists "company wanted insert" on public.wanted_items;
create policy "company wanted insert" on public.wanted_items for insert to authenticated
  with check (company_id = public.my_company_id() and created_by = auth.uid());
drop policy if exists "company wanted update" on public.wanted_items;
create policy "company wanted update" on public.wanted_items for update to authenticated
  using (company_id = public.my_company_id() and (public.is_company_admin(company_id) or created_by = auth.uid()))
  with check (company_id = public.my_company_id());
drop policy if exists "company wanted delete" on public.wanted_items;
create policy "company wanted delete" on public.wanted_items for delete to authenticated
  using (company_id = public.my_company_id() and (public.is_company_admin(company_id) or created_by = auth.uid()));
grant all on public.wanted_items to anon, authenticated, service_role;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'sandbox_exec') then
    execute 'grant insert, select on public.wanted_items to sandbox_exec';
  end if;
end $$;

-- ============================================================
-- 6. Three more functions that exist only in production.
-- ============================================================
-- fill_missing_line_costs_pass: one pass of the line cost backfill.
CREATE OR REPLACE FUNCTION public.fill_missing_line_costs_pass(p_limit integer DEFAULT 5000, p_do_last boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  cid uuid := public.my_company_id();
  ids uuid[];
  n_before integer := 0;
  n_card integer := 0;
  n_last integer := 0;
  left_over integer := 0;
  unfillable integer := 0;
begin
  if cid is null then
    return jsonb_build_object('fixed_purchase_before', 0, 'fixed_card', 0, 'fixed_last_purchase', 0, 'remaining', 0, 'stuck', 0);
  end if;
  if p_limit is null or p_limit < 1 then p_limit := 5000; end if;

  -- ١) فاتورة شراء للصنف بتاريخ أقدم من البيع.
  select array_agg(x.id) into ids from (
    select ii.id
    from public.invoice_items ii
    join public.invoices si on si.id = ii.invoice_id
    where si.company_id = cid
      and si.invoice_type in ('cash_sale', 'credit_sale')
      and coalesce(ii.unit_cost, 0) = 0
      and ii.product_id is not null
      and exists (
        select 1
        from public.invoice_items pc
        join public.invoices pi on pi.id = pc.invoice_id
        where pi.invoice_type = 'purchase'
          and pi.company_id = cid
          and pc.product_id = ii.product_id
          and pi.created_at < si.created_at
          and coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
      )
    order by ii.created_at, ii.id
    limit p_limit
  ) x;

  if ids is not null then
    update public.invoice_items ii
    set unit_cost = c.cost
    from (
      select x.id,
             (
               select round(
                        coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) * greatest(coalesce(x.unit_factor, 1), 1),
                        4
                      )
               from public.invoice_items pc
               join public.invoices pi on pi.id = pc.invoice_id
               where pi.invoice_type = 'purchase'
                 and pi.company_id = cid
                 and pc.product_id = x.product_id
                 and pi.created_at < x.sale_at
                 and coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
               order by pi.created_at desc, pc.id desc
               limit 1
             ) as cost
      from (
        select ii2.id, ii2.product_id, ii2.unit_factor, si2.created_at as sale_at
        from public.invoice_items ii2
        join public.invoices si2 on si2.id = ii2.invoice_id
        where ii2.id = any(ids)
      ) x
    ) c
    where ii.id = c.id
      and c.cost is not null
      and coalesce(ii.unit_cost, 0) = 0;
    get diagnostics n_before = row_count;
  end if;

  -- ٢) مفيش فاتورة أقدم: سعر كارت الصنف.
  select array_agg(x.id) into ids from (
    select ii.id
    from public.invoice_items ii
    join public.invoices si on si.id = ii.invoice_id
    join public.products pr on pr.id = ii.product_id
    where si.company_id = cid
      and si.invoice_type in ('cash_sale', 'credit_sale')
      and coalesce(ii.unit_cost, 0) = 0
      and ii.product_id is not null
      and coalesce(pr.cost_price, 0) > 0
      and not exists (
        select 1
        from public.invoice_items pc
        join public.invoices pi on pi.id = pc.invoice_id
        where pi.invoice_type = 'purchase'
          and pi.company_id = cid
          and pc.product_id = ii.product_id
          and pi.created_at < si.created_at
          and coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
      )
    order by ii.created_at, ii.id
    limit p_limit
  ) x;

  if ids is not null then
    update public.invoice_items ii
    set unit_cost = round((coalesce(pr.cost_price, 0) * greatest(coalesce(ii.unit_factor, 1), 1))::numeric, 4)
    from public.products pr
    where ii.id = any(ids)
      and pr.id = ii.product_id
      and coalesce(ii.unit_cost, 0) = 0
      and coalesce(pr.cost_price, 0) > 0;
    get diagnostics n_card = row_count;
  end if;

  -- ٣) لسه من غير تكلفة: آخر سعر شراء للصنف من أي فاتورة شراء (الأحدث تاريخًا)، × معامل الوحدة.
  -- متوقفة لحد ما صاحب الحساب يوافق على كتابة سعر شراء تاريخه بعد البيع.
  if coalesce(p_do_last, false) then
  select array_agg(x.id) into ids from (
    select ii.id
    from public.invoice_items ii
    join public.invoices si on si.id = ii.invoice_id
    where si.company_id = cid
      and si.invoice_type in ('cash_sale', 'credit_sale')
      and coalesce(ii.unit_cost, 0) = 0
      and ii.product_id is not null
      and exists (
        select 1
        from public.invoice_items pc
        join public.invoices pi on pi.id = pc.invoice_id
        where pi.invoice_type = 'purchase'
          and pi.company_id = cid
          and pc.product_id = ii.product_id
          and coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
      )
    order by ii.created_at, ii.id
    limit p_limit
  ) x;

  if ids is not null then
    update public.invoice_items ii
    set unit_cost = c.cost
    from (
      select x.id,
             (
               select round(
                        coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) * greatest(coalesce(x.unit_factor, 1), 1),
                        4
                      )
               from public.invoice_items pc
               join public.invoices pi on pi.id = pc.invoice_id
               where pi.invoice_type = 'purchase'
                 and pi.company_id = cid
                 and pc.product_id = x.product_id
                 and coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
               order by pi.created_at desc, pc.id desc
               limit 1
             ) as cost
      from (
        select ii2.id, ii2.product_id, ii2.unit_factor
        from public.invoice_items ii2
        where ii2.id = any(ids)
      ) x
    ) c
    where ii.id = c.id
      and c.cost is not null
      and coalesce(ii.unit_cost, 0) = 0;
    get diagnostics n_last = row_count;
  end if;
  end if;

  -- اللي فاضل بعد التلات خطوات، ومنهم اللي مالهوش أي سعر خالص.
  select count(*),
         count(*) filter (
           where coalesce(pr.cost_price, 0) <= 0
             and not exists (
               select 1
               from public.invoice_items pc
               join public.invoices pi on pi.id = pc.invoice_id
               where pi.invoice_type = 'purchase'
                 and pi.company_id = cid
                 and pc.product_id = ii.product_id
                 and coalesce(nullif(pc.unit_cost, 0), nullif(pc.price, 0)) > 0
             )
         )
    into left_over, unfillable
  from public.invoice_items ii
  join public.invoices si on si.id = ii.invoice_id
  left join public.products pr on pr.id = ii.product_id
  where si.company_id = cid
    and si.invoice_type in ('cash_sale', 'credit_sale')
    and coalesce(ii.unit_cost, 0) = 0;

  return jsonb_build_object(
    'fixed_purchase_before', n_before,
    'fixed_card', n_card,
    'fixed_last_purchase', n_last,
    'remaining', left_over,
    'stuck', unfillable
  );
end;
$function$ ;
revoke all on function public.fill_missing_line_costs_pass(integer, boolean) from public, anon;
grant execute on function public.fill_missing_line_costs_pass(integer, boolean) to authenticated, service_role;

-- import_num: numeric parsing used by the import paths.
CREATE OR REPLACE FUNCTION public.import_num(p_row jsonb, p_key text)
 RETURNS numeric
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
declare
  v_txt text;
begin
  if p_row is null or not (p_row ? p_key) then return null; end if;
  if jsonb_typeof(p_row -> p_key) = 'null' then return null; end if;
  if jsonb_typeof(p_row -> p_key) = 'number' then return (p_row ->> p_key)::numeric; end if;
  v_txt := translate(p_row ->> p_key, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹٬,', '01234567890123456789');
  v_txt := replace(replace(replace(v_txt, '٫', '.'), ' ', ''), ' ', '');
  if v_txt = '' or v_txt = '-' then return null; end if;
  if v_txt !~ '^[-+]?[0-9]*\.?[0-9]+$' then
    raise exception 'القيمة في «%» مش رقم: %', p_key, p_row ->> p_key;
  end if;
  return v_txt::numeric;
end;
$function$ ;
revoke all on function public.import_num(jsonb, text) from public, anon;
grant execute on function public.import_num(jsonb, text) to authenticated, service_role;

-- legacy_commit_by_hand: the manual path of the legacy import. Live grants keep public execute.
CREATE OR REPLACE FUNCTION public.legacy_commit_by_hand(p_step text DEFAULT 'all'::text, p_seq_from integer DEFAULT 0, p_seq_to integer DEFAULT 2147483647)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
 SET statement_timeout TO '10min'
AS $function$
declare
  v_batch uuid;
  v_uid uuid;
  v_company uuid;
  v_before jsonb;
  v_all boolean := (p_step = 'all');
  v_zero_c integer := 0;
  v_zero_s integer := 0;
  v_products integer := 0;
  v_customers integer := 0;
  v_suppliers integer := 0;
  v_invoices integer := 0;
  v_items integer := 0;
  v_payments integer := 0;
  v_over numeric;
  v_pct numeric;
  v_have_thresholds boolean := false;
begin
  if p_step not in ('all', 'zero', 'products', 'parties', 'invoices', 'items', 'payments', 'finish') then
    return jsonb_build_object('ok', false, 'error', 'خطوة مش معروفة: ' || coalesce(p_step, 'null'));
  end if;

  -- أحدث دفعة: آخر صف اتكتب في import_staging
  select s.batch_id, s.user_id, s.company_id
    into v_batch, v_uid, v_company
    from public.import_staging s
   order by s.created_at desc
   limit 1;

  if v_batch is null then
    return jsonb_build_object(
      'ok', true,
      'message', 'مفيش صفوف مرفوعة في import_staging. يعني الاستيراد اتثبّت قبل كده والبيانات موجودة، ومفيش حاجة مطلوبة.',
      'company_invoices', (select count(*) from public.invoices)
    );
  end if;

  v_before := jsonb_build_object(
    'batch_id', v_batch,
    'company_id', v_company,
    'rows_per_target', (
      select coalesce(jsonb_object_agg(t.target, t.n), '{}'::jsonb)
      from (
        select s.target, sum(jsonb_array_length(s.payload)) as n
        from public.import_staging s
        where s.batch_id = v_batch
        group by s.target
      ) t
    ),
    'company_invoices_before', (select count(*) from public.invoices i where i.company_id = v_company)
  );

  -- الـ triggers (سجل النشاط وغيره) بتقرا auth.uid()، وهو فاضي في محرر SQL. بنعمل للمعاملة دي بس
  -- هوية المستخدم اللي رفع الاستيراد، بالنمط المعتاد في Supabase، وبتتمسح في آخر الدالة. الـ triggers نفسها شغالة زي ما هي.
  perform set_config('request.jwt.claims',
                     json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_uid::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  begin
    if v_all or p_step = 'zero' then
      update public.customers c
         set opening_balance = 0
        from (
          select r.id
          from public.import_staging s
          cross join lateral jsonb_array_elements(s.payload) as e(elem)
          cross join lateral jsonb_populate_record(null::public.customers, e.elem) r
          where s.batch_id = v_batch and s.target = 'zero_customers'
        ) r
       where c.id = r.id
         and c.company_id = v_company
         and coalesce(c.opening_balance, 0) <> 0;
      get diagnostics v_zero_c = row_count;

      update public.suppliers sp
         set opening_balance = 0
        from (
          select r.id
          from public.import_staging st
          cross join lateral jsonb_array_elements(st.payload) as e(elem)
          cross join lateral jsonb_populate_record(null::public.suppliers, e.elem) r
          where st.batch_id = v_batch and st.target = 'zero_suppliers'
        ) r
       where sp.id = r.id
         and sp.company_id = v_company
         and coalesce(sp.opening_balance, 0) <> 0;
      get diagnostics v_zero_s = row_count;
    end if;

    if v_all or p_step = 'products' then
      insert into public.products (id, user_id, company_id, created_by, name, code, unit, cost_price, sale_price, qty, min_qty, created_at)
      select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.name, r.code,
             coalesce(r.unit, 'قطعة'), coalesce(r.cost_price, 0), coalesce(r.sale_price, 0),
             coalesce(r.qty, 0), coalesce(r.min_qty, 0), coalesce(r.created_at, now())
      from public.import_staging s
      cross join lateral jsonb_array_elements(s.payload) with ordinality as e(elem, ord)
      cross join lateral jsonb_populate_record(null::public.products, e.elem) r
      where s.batch_id = v_batch and s.target = 'products'
        and s.seq between p_seq_from and p_seq_to
        and r.name is not null
      order by s.seq, e.ord
      on conflict (id) do nothing;
      get diagnostics v_products = row_count;
    end if;

    if v_all or p_step = 'parties' then
      insert into public.customers (id, user_id, company_id, created_by, name, phone, address, opening_balance, credit_limit, created_at)
      select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.name, r.phone, r.address,
             coalesce(r.opening_balance, 0), coalesce(r.credit_limit, 0), coalesce(r.created_at, now())
      from public.import_staging s
      cross join lateral jsonb_array_elements(s.payload) with ordinality as e(elem, ord)
      cross join lateral jsonb_populate_record(null::public.customers, e.elem) r
      where s.batch_id = v_batch and s.target = 'customers'
        and s.seq between p_seq_from and p_seq_to
        and r.name is not null
      order by s.seq, e.ord
      on conflict (id) do nothing;
      get diagnostics v_customers = row_count;

      insert into public.suppliers (id, user_id, company_id, created_by, name, phone, address, opening_balance, created_at)
      select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.name, r.phone, r.address,
             coalesce(r.opening_balance, 0), coalesce(r.created_at, now())
      from public.import_staging s
      cross join lateral jsonb_array_elements(s.payload) with ordinality as e(elem, ord)
      cross join lateral jsonb_populate_record(null::public.suppliers, e.elem) r
      where s.batch_id = v_batch and s.target = 'suppliers'
        and s.seq between p_seq_from and p_seq_to
        and r.name is not null
      order by s.seq, e.ord
      on conflict (id) do nothing;
      get diagnostics v_suppliers = row_count;
    end if;

    if v_all or p_step = 'invoices' then
      -- تنبيهات الفواتير الكبيرة والخصم العالي بتتقفل أثناء الاستيراد زي ما التطبيق بيعمل، وبترجع بنفس قيمتها بعد الفواتير
      -- على طول في نفس المعاملة (ولو حصل خطأ كل حاجة بترجع لأصلها).
      select c.notify_invoice_over, c.notify_discount_pct into v_over, v_pct
        from public.companies c where c.id = v_company;
      v_have_thresholds := found;
      if v_have_thresholds then
        update public.companies set notify_invoice_over = 0, notify_discount_pct = 0 where id = v_company;
      end if;
      insert into public.invoices (id, user_id, company_id, created_by, number, invoice_type, party_id, party_name,
                                   party_phone, subtotal, discount, extra_charges, extra_total, total, paid_amount,
                                   notes, stock_applied, created_at)
      select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.number, r.invoice_type, r.party_id,
             r.party_name, r.party_phone, coalesce(r.subtotal, 0), coalesce(r.discount, 0),
             coalesce(r.extra_charges, '[]'::jsonb), coalesce(r.extra_total, 0), coalesce(r.total, 0),
             coalesce(r.paid_amount, 0), r.notes, false, coalesce(r.created_at, now())
      from public.import_staging s
      cross join lateral jsonb_array_elements(s.payload) with ordinality as e(elem, ord)
      cross join lateral jsonb_populate_record(null::public.invoices, e.elem) r
      where s.batch_id = v_batch and s.target = 'invoices'
        and s.seq between p_seq_from and p_seq_to
        and r.invoice_type in ('cash_sale', 'credit_sale', 'purchase', 'sale_return', 'purchase_return')
      order by s.seq, e.ord
      on conflict (id) do nothing;
      get diagnostics v_invoices = row_count;
      if v_have_thresholds then
        update public.companies set notify_invoice_over = v_over, notify_discount_pct = v_pct where id = v_company;
      end if;
    end if;

    if v_all or p_step = 'items' then
      insert into public.invoice_items (id, user_id, company_id, created_by, invoice_id, product_id, product_name,
                                        unit, qty, price, total, discount, created_at)
      select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.invoice_id,
             case when pr.id is not null then r.product_id else null end,
             coalesce(r.product_name, ''), coalesce(r.unit, 'قطعة'), coalesce(r.qty, 0),
             coalesce(r.price, 0), coalesce(r.total, 0), coalesce(r.discount, 0), coalesce(r.created_at, now())
      from public.import_staging s
      cross join lateral jsonb_array_elements(s.payload) with ordinality as e(elem, ord)
      cross join lateral jsonb_populate_record(null::public.invoice_items, e.elem) r
      join public.invoices inv on inv.id = r.invoice_id and inv.company_id = v_company
      left join public.products pr on pr.id = r.product_id and pr.company_id = v_company
      where s.batch_id = v_batch and s.target = 'invoice_items'
        and s.seq between p_seq_from and p_seq_to
      order by s.seq, e.ord
      on conflict (id) do nothing;
      get diagnostics v_items = row_count;
    end if;

    if v_all or p_step = 'payments' then
      insert into public.payments (id, user_id, company_id, created_by, party_type, party_id, party_name,
                                   amount, notes, created_at)
      select coalesce(r.id, gen_random_uuid()), v_uid, v_company, v_uid, r.party_type, r.party_id, r.party_name,
             coalesce(r.amount, 0), r.notes, coalesce(r.created_at, now())
      from public.import_staging s
      cross join lateral jsonb_array_elements(s.payload) with ordinality as e(elem, ord)
      cross join lateral jsonb_populate_record(null::public.payments, e.elem) r
      where s.batch_id = v_batch and s.target = 'payments'
        and s.seq between p_seq_from and p_seq_to
        and r.party_type in ('customer', 'supplier')
      order by s.seq, e.ord
      on conflict (id) do nothing;
      get diagnostics v_payments = row_count;
    end if;

    if v_all or p_step = 'finish' then
      delete from public.import_staging where batch_id = v_batch;
      -- بصمة البيانات: النسخ المحفوظة على الموبايلات تتجاهل لأن البيانات اتغيرت.
      update public.companies set data_epoch = now() where id = v_company;
    end if;
  exception when others then
    perform set_config('request.jwt.claims', '', true);
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claim.role', '', true);
    return jsonb_build_object('ok', false, 'error', sqlerrm, 'sqlstate', sqlstate, 'step', p_step, 'before', v_before);
  end;

  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);

  return jsonb_build_object(
    'ok', true,
    'step', p_step,
    'before', v_before,
    'products', v_products,
    'customers', v_customers,
    'suppliers', v_suppliers,
    'invoices', v_invoices,
    'invoice_items', v_items,
    'payments', v_payments,
    'zeroed_customers', v_zero_c,
    'zeroed_suppliers', v_zero_s,
    'company_invoices', (select count(*) from public.invoices i where i.company_id = v_company)
  );
end;
$function$ ;
