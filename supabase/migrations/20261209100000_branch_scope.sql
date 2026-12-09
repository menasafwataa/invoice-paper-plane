-- Phase 3: a rep works in one branch, stock is per branch, transfers cross branches.
-- Needs 20261206040000 (branches, user_scope) and 20261206050000 first. Rerunnable.
-- Nothing is deleted and no existing row changes branch: history keeps the branch it was made in.

-- 1) The branch a member works in. Null = the company's main branch.
ALTER TABLE public.company_members ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES public.branches(id) ON DELETE SET NULL;

-- 2) my_branch_id(): a rep is always in his assigned branch. An owner or manager follows the
--    branch he switched to (as before).
CREATE OR REPLACE FUNCTION public.my_branch_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    (SELECT b.id FROM public.company_members m
       JOIN public.branches b ON b.id = m.branch_id AND b.company_id = m.company_id
      WHERE m.user_id = auth.uid() AND m.company_id = public.my_company_id() AND m.role = 'rep'),
    (SELECT b.id
       FROM public.user_scope s
       JOIN public.branches b ON b.id = s.branch_id AND b.company_id = s.company_id
      WHERE s.user_id = auth.uid()
        AND NOT EXISTS (SELECT 1 FROM public.company_members m
                         WHERE m.user_id = auth.uid() AND m.company_id = public.my_company_id() AND m.role = 'rep')),
    (SELECT b.id FROM public.branches b WHERE b.company_id = public.my_company_id() AND b.is_default LIMIT 1),
    (SELECT b.id FROM public.branches b WHERE b.company_id = public.my_company_id() ORDER BY b.created_at, b.id LIMIT 1)
  )
$$;
REVOKE EXECUTE ON FUNCTION public.my_branch_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_branch_id() TO authenticated;

-- 3) Owner or manager moves a rep. Only the member row changes (and his vehicle warehouse follows).
CREATE OR REPLACE FUNCTION public.assign_member_branch(p_user uuid, p_branch uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cid uuid := public.my_company_id();
BEGIN
  IF cid IS NULL OR NOT public.is_company_admin(cid) THEN RAISE EXCEPTION 'admins only'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_branch AND company_id = cid) THEN RAISE EXCEPTION 'branch is not in this company'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.company_members WHERE user_id = p_user AND company_id = cid) THEN RAISE EXCEPTION 'not a member of this company'; END IF;
  UPDATE public.company_members SET branch_id = p_branch WHERE user_id = p_user AND company_id = cid;
  UPDATE public.warehouses SET branch_id = p_branch WHERE company_id = cid AND kind = 'vehicle' AND member_id = p_user;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.assign_member_branch(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_member_branch(uuid, uuid) TO authenticated;

-- A branch with a rep in it cannot be deleted either.
CREATE OR REPLACE FUNCTION public.delete_branch(p_branch uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cid uuid := public.my_company_id();
  v_default boolean;
  v_used boolean;
BEGIN
  IF cid IS NULL OR NOT public.is_company_admin(cid) THEN RAISE EXCEPTION 'admins only'; END IF;
  SELECT b.is_default INTO v_default FROM public.branches b WHERE b.id = p_branch AND b.company_id = cid;
  IF v_default IS NULL THEN RAISE EXCEPTION 'branch not found'; END IF;
  IF v_default THEN RAISE EXCEPTION 'the main branch cannot be deleted'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.invoices WHERE branch_id = p_branch)
      OR EXISTS (SELECT 1 FROM public.payments WHERE branch_id = p_branch)
      OR EXISTS (SELECT 1 FROM public.expenses WHERE branch_id = p_branch)
      OR EXISTS (SELECT 1 FROM public.cheques WHERE branch_id = p_branch)
      OR EXISTS (SELECT 1 FROM public.quotations WHERE branch_id = p_branch)
      OR EXISTS (SELECT 1 FROM public.customer_visits WHERE branch_id = p_branch)
      OR EXISTS (SELECT 1 FROM public.rep_advances WHERE branch_id = p_branch)
      OR EXISTS (SELECT 1 FROM public.stock_transfers WHERE branch_id = p_branch)
      OR EXISTS (SELECT 1 FROM public.warehouses WHERE branch_id = p_branch)
      OR EXISTS (SELECT 1 FROM public.company_members WHERE branch_id = p_branch)
    INTO v_used;
  IF v_used THEN RAISE EXCEPTION 'this branch has work or people in it and cannot be deleted'; END IF;
  DELETE FROM public.branches WHERE id = p_branch AND company_id = cid;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.delete_branch(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_branch(uuid) TO authenticated;

-- 4) A stock row always sits in its warehouse's branch, and follows the warehouse if it moves.
CREATE OR REPLACE FUNCTION public._stock_row_branch()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  SELECT w.branch_id INTO NEW.branch_id FROM public.warehouses w WHERE w.id = NEW.warehouse_id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS stock_row_branch ON public.product_stock;
CREATE TRIGGER stock_row_branch BEFORE INSERT OR UPDATE OF warehouse_id ON public.product_stock
  FOR EACH ROW EXECUTE FUNCTION public._stock_row_branch();

CREATE OR REPLACE FUNCTION public._warehouse_branch_follow()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.branch_id IS DISTINCT FROM OLD.branch_id THEN
    UPDATE public.product_stock SET branch_id = NEW.branch_id WHERE warehouse_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS warehouse_branch_follow ON public.warehouses;
CREATE TRIGGER warehouse_branch_follow AFTER UPDATE OF branch_id ON public.warehouses
  FOR EACH ROW EXECUTE FUNCTION public._warehouse_branch_follow();

-- A new warehouse is stamped with the branch of ITS OWN company, never the creator's active one
-- (a main warehouse is made while a company is being created, before the creator is switched to it).
-- A vehicle for a rep takes the rep's branch.
CREATE OR REPLACE FUNCTION public._warehouse_default_branch()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE b uuid;
BEGIN
  IF NEW.kind = 'vehicle' AND NEW.member_id IS NOT NULL THEN
    SELECT m.branch_id INTO b FROM public.company_members m WHERE m.user_id = NEW.member_id AND m.company_id = NEW.company_id;
    IF b IS NOT NULL THEN NEW.branch_id := b; END IF;
  END IF;
  IF NEW.branch_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.branches x WHERE x.id = NEW.branch_id AND x.company_id = NEW.company_id) THEN
    SELECT x.id INTO NEW.branch_id FROM public.branches x WHERE x.company_id = NEW.company_id ORDER BY x.is_default DESC, x.created_at, x.id LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS warehouse_default_branch ON public.warehouses;
CREATE TRIGGER warehouse_default_branch BEFORE INSERT ON public.warehouses
  FOR EACH ROW EXECUTE FUNCTION public._warehouse_default_branch();

-- Every new company gets its main branch the moment it exists (named "company_00_..." so it fires
-- before the main-warehouse trigger, which needs a branch to put the warehouse in).
CREATE OR REPLACE FUNCTION public._company_default_branch()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.branches (company_id, name, is_default)
  SELECT NEW.id, coalesce(NULLIF(btrim(NEW.name), ''), 'الفرع الرئيسي'), true
   WHERE NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.company_id = NEW.id AND b.is_default);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS company_00_default_branch ON public.companies;
CREATE TRIGGER company_00_default_branch AFTER INSERT ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public._company_default_branch();

-- create_company (phase 2) inserted the default branch itself after the company row; the trigger
-- now makes it, so the function reads it back instead.
CREATE OR REPLACE FUNCTION public.create_company(p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  v_name text := NULLIF(btrim(coalesce(p_name, '')), '');
  cid uuid;
  bid uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF v_name IS NULL THEN RAISE EXCEPTION 'company needs a name'; END IF;

  INSERT INTO public.companies (owner_id, name) VALUES (uid, v_name) RETURNING id INTO cid;
  INSERT INTO public.company_members (company_id, user_id, role) VALUES (cid, uid, 'owner');
  INSERT INTO public.company_join_codes (company_id) VALUES (cid) ON CONFLICT (company_id) DO NOTHING;
  SELECT b.id INTO bid FROM public.branches b WHERE b.company_id = cid AND b.is_default;
  INSERT INTO public.company_settings (company_id, store_name) VALUES (cid, v_name)
    ON CONFLICT (company_id) DO NOTHING;
  INSERT INTO public.user_scope (user_id, company_id, branch_id, updated_at)
  VALUES (uid, cid, bid, now())
  ON CONFLICT (user_id) DO UPDATE
    SET company_id = excluded.company_id, branch_id = excluded.branch_id, updated_at = now();
  RETURN jsonb_build_object('company_id', cid, 'branch_id', bid, 'name', v_name);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.create_company(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_company(text) TO authenticated;

-- 5) Who may see a row of a branch: owners and managers every branch, a rep only his own.
CREATE OR REPLACE FUNCTION public._branch_ok(p_company uuid, p_branch uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_company_admin(p_company) OR p_branch IS NOT DISTINCT FROM public.my_branch_id()
$$;
REVOKE EXECUTE ON FUNCTION public._branch_ok(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._branch_ok(uuid, uuid) TO authenticated;

-- Restrictive policies add to the existing ones (they never widen access).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['invoices','invoice_items','payments','expenses','cheques','quotations',
                           'customer_visits','stock_transfers','rep_advances','warehouses'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('DROP POLICY IF EXISTS "branch scope" ON public.%I', t);
    EXECUTE format('CREATE POLICY "branch scope" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (public._branch_ok(company_id, branch_id)) WITH CHECK (public._branch_ok(company_id, branch_id))', t);
  END LOOP;
END $$;

-- Stock rows have no company column: the company comes from the caller's.
DROP POLICY IF EXISTS "branch scope" ON public.product_stock;
CREATE POLICY "branch scope" ON public.product_stock AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public._branch_ok(public.my_company_id(), branch_id));

-- 6) Transfers: an owner or manager moves stock between any warehouses, across branches. A rep
--    moves stock only out of his own vehicle, and only to a warehouse of his own branch.
CREATE OR REPLACE FUNCTION public.transfer_stock(p_from uuid, p_to uuid, p_product uuid, p_qty numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_have numeric;
  v_name text;
  v_from_branch uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  IF p_qty <= 0 THEN RAISE EXCEPTION 'quantity must be greater than zero'; END IF;
  IF p_from = p_to THEN RAISE EXCEPTION 'cannot transfer to the same warehouse'; END IF;
  SELECT w.branch_id INTO v_from_branch FROM public.warehouses w WHERE w.id = p_from AND w.company_id = cid;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id = p_to AND company_id = cid) THEN
    RAISE EXCEPTION 'invalid warehouse';
  END IF;
  IF NOT public.is_company_admin(cid) THEN
    IF NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id = p_from AND company_id = cid AND kind = 'vehicle' AND member_id = uid) THEN
      RAISE EXCEPTION 'only a manager can transfer from this warehouse';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.warehouses WHERE id = p_to AND company_id = cid AND branch_id IS NOT DISTINCT FROM v_from_branch) THEN
      RAISE EXCEPTION 'only a manager can transfer to another branch';
    END IF;
  END IF;
  SELECT coalesce(qty, 0) INTO v_have FROM public.product_stock WHERE product_id = p_product AND warehouse_id = p_from;
  IF coalesce(v_have, 0) < p_qty THEN RAISE EXCEPTION 'not enough stock in the source warehouse'; END IF;
  PERFORM public._apply_stock(p_product, p_from, -p_qty);
  PERFORM public._apply_stock(p_product, p_to, p_qty);
  SELECT name INTO v_name FROM public.products WHERE id = p_product;
  -- The log row belongs to the branch the stock left.
  INSERT INTO public.stock_transfers (company_id, created_by, from_warehouse, to_warehouse, product_id, product_name, qty, branch_id)
  VALUES (cid, uid, p_from, p_to, p_product, v_name, p_qty, v_from_branch);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.transfer_stock(uuid, uuid, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_stock(uuid, uuid, uuid, numeric) TO authenticated;

-- 7) ensure_my_company() (20261208090000) used ON CONFLICT (owner_id) and ON CONFLICT (user_id).
--    Phase 1 drops both unique constraints, so after it that function would fail for every account
--    with no company yet. Same behaviour, written without them.
CREATE OR REPLACE FUNCTION public.ensure_my_company()
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid;
  cid uuid;
BEGIN
  BEGIN
    uid := auth.uid();
  EXCEPTION WHEN OTHERS THEN
    uid := NULL;
  END;
  IF uid IS NULL THEN
    RAISE EXCEPTION 'no session' USING errcode = '42501';
  END IF;

  SELECT m.company_id INTO cid FROM public.company_members m WHERE m.user_id = uid ORDER BY m.created_at, m.company_id LIMIT 1;
  IF cid IS NOT NULL THEN
    RETURN cid;
  END IF;

  SELECT c.id INTO cid FROM public.companies c WHERE c.owner_id = uid ORDER BY c.created_at, c.id LIMIT 1;
  IF cid IS NULL THEN
    INSERT INTO public.companies (owner_id) VALUES (uid) RETURNING id INTO cid;
  END IF;

  INSERT INTO public.company_members (company_id, user_id, role)
    SELECT cid, uid, 'owner'
     WHERE NOT EXISTS (SELECT 1 FROM public.company_members m WHERE m.company_id = cid AND m.user_id = uid);
  INSERT INTO public.company_join_codes (company_id) VALUES (cid) ON CONFLICT (company_id) DO NOTHING;
  INSERT INTO public.app_settings (user_id, company_id)
    SELECT uid, cid WHERE NOT EXISTS (SELECT 1 FROM public.app_settings s WHERE s.user_id = uid);

  RETURN cid;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.ensure_my_company() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_my_company() TO authenticated;
