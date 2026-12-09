-- Multi-company and branches — phase 1: the schema and the switch, nothing else.
--
-- What this does: one account may hold more than one company, a company may hold more than one
-- branch, every existing row is given a company and a branch it already belongs to, and the two
-- functions every row-level policy already calls now answer for the company/branch the device is
-- switched to instead of "the first company this user happens to have".
--
-- What this deliberately does NOT do: no policy filters by branch yet, and no screen reads
-- branch_id. Until phase 2 lands, every query behaves exactly as it does today — same rows, same
-- numbers — because the active company defaults to the membership the user already had. That is
-- what makes this safe to run before the app knows about companies.
--
-- Safe to run more than once: every statement is if-not-exists / create-or-replace, and the
-- backfills only touch rows that are still empty.

-- ============================================================
-- 1) One account may hold more than one company.
--    The schema said otherwise: company_members.user_id was UNIQUE (one company per user) and
--    companies.owner_id was UNIQUE (one company per owner). Both have to go.
-- ============================================================
ALTER TABLE public.company_members DROP CONSTRAINT IF EXISTS company_members_user_id_key;
ALTER TABLE public.companies DROP CONSTRAINT IF EXISTS companies_owner_id_key;
DROP INDEX IF EXISTS public.company_members_user_id_key;
DROP INDEX IF EXISTS public.companies_owner_id_key;

-- The lookup every screen makes: "which companies is this user in".
CREATE INDEX IF NOT EXISTS company_members_user_idx ON public.company_members (user_id);

-- Signing up used to rely on the two unique columns that were just dropped: `ON CONFLICT (owner_id)`
-- and `ON CONFLICT (user_id)` have no constraint to match any more and would fail the whole signup.
-- Same behaviour, written so it works with several companies per account, and the new company gets
-- its main branch in the same breath.
CREATE OR REPLACE FUNCTION public.handle_new_user_settings()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cid uuid;
BEGIN
  SELECT m.company_id INTO cid FROM public.company_members m
   WHERE m.user_id = NEW.id ORDER BY m.created_at, m.company_id LIMIT 1;
  IF cid IS NULL THEN
    INSERT INTO public.companies (owner_id) VALUES (NEW.id) RETURNING id INTO cid;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.company_members m WHERE m.company_id = cid AND m.user_id = NEW.id) THEN
    INSERT INTO public.company_members (company_id, user_id, role) VALUES (cid, NEW.id, 'owner');
  END IF;
  INSERT INTO public.company_join_codes (company_id) VALUES (cid) ON CONFLICT (company_id) DO NOTHING;
  INSERT INTO public.app_settings (user_id) VALUES (NEW.id) ON CONFLICT (user_id) DO NOTHING;
  INSERT INTO public.branches (company_id, name, is_default)
  SELECT cid, coalesce(NULLIF(btrim((SELECT c.name FROM public.companies c WHERE c.id = cid)), ''), 'الفرع الرئيسي'), true
   WHERE NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.company_id = cid AND b.is_default);
  RETURN NEW;
END;
$$;

-- ============================================================
-- 2) Branches: a company's places of work. Invoices, stock, accounts and reports hang off one.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name text NOT NULL,
  code text,
  phone text,
  address text,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "branches select" ON public.branches;
CREATE POLICY "branches select" ON public.branches FOR SELECT TO authenticated
  USING (company_id = public.my_company_id()
         OR EXISTS (SELECT 1 FROM public.company_members m WHERE m.company_id = branches.company_id AND m.user_id = auth.uid()));

DROP POLICY IF EXISTS "branches insert" ON public.branches;
CREATE POLICY "branches insert" ON public.branches FOR INSERT TO authenticated
  WITH CHECK (public.is_company_admin(company_id));

DROP POLICY IF EXISTS "branches update" ON public.branches;
CREATE POLICY "branches update" ON public.branches FOR UPDATE TO authenticated
  USING (public.is_company_admin(company_id)) WITH CHECK (public.is_company_admin(company_id));

-- No delete policy: a branch is deleted only through delete_branch(), which refuses one that has rows.
DROP POLICY IF EXISTS "branches delete" ON public.branches;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.branches TO authenticated;
GRANT ALL ON public.branches TO service_role;

-- Exactly one default branch per company, and two branches of one company cannot share a name.
CREATE UNIQUE INDEX IF NOT EXISTS branches_one_default ON public.branches (company_id) WHERE is_default;
CREATE UNIQUE INDEX IF NOT EXISTS branches_name_key ON public.branches (company_id, lower(name));

-- Every company that exists today gets its main branch. Its name is the company's own name where
-- there is one, so nothing reads as a placeholder he has to fix.
INSERT INTO public.branches (company_id, name, is_default)
SELECT c.id, coalesce(nullif(btrim(c.name), ''), 'الفرع الرئيسي'), true
FROM public.companies c
WHERE NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.company_id = c.id AND b.is_default);

-- ============================================================
-- 3) Which company and branch this device is working in.
--    One row per user. Empty means "the company you already had", which is what every existing
--    account falls back to, so nothing changes for anybody until they switch on purpose.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.user_scope (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.branches(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_scope ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_scope own" ON public.user_scope;
CREATE POLICY "user_scope own" ON public.user_scope FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_scope TO authenticated;
GRANT ALL ON public.user_scope TO service_role;

-- ============================================================
-- 4) The two functions every policy calls.
--    my_company_id() keeps its name and its meaning ("the company this request is about") and now
--    follows the switch. If the switch points at a company the user is no longer a member of, it
--    falls back to the oldest membership instead of returning null, which would lock the whole
--    account out of its own data.
-- ============================================================
CREATE OR REPLACE FUNCTION public.my_company_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    (SELECT s.company_id
       FROM public.user_scope s
       JOIN public.company_members m ON m.company_id = s.company_id AND m.user_id = auth.uid()
      WHERE s.user_id = auth.uid()),
    (SELECT m.company_id FROM public.company_members m
      WHERE m.user_id = auth.uid()
      ORDER BY m.created_at, m.company_id LIMIT 1)
  )
$$;

CREATE OR REPLACE FUNCTION public.my_branch_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    (SELECT b.id
       FROM public.user_scope s
       JOIN public.branches b ON b.id = s.branch_id AND b.company_id = s.company_id
      WHERE s.user_id = auth.uid()),
    (SELECT b.id FROM public.branches b
      WHERE b.company_id = public.my_company_id() AND b.is_default LIMIT 1),
    (SELECT b.id FROM public.branches b
      WHERE b.company_id = public.my_company_id()
      ORDER BY b.created_at, b.id LIMIT 1)
  )
$$;

REVOKE EXECUTE ON FUNCTION public.my_company_id() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.my_branch_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_company_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_branch_id() TO authenticated;

-- ============================================================
-- 5) Switching, and the list the switcher shows.
-- ============================================================
CREATE OR REPLACE FUNCTION public.set_active_scope(p_company uuid, p_branch uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  v_branch uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.company_members m WHERE m.user_id = uid AND m.company_id = p_company) THEN
    RAISE EXCEPTION 'not a member of this company';
  END IF;
  IF p_branch IS NOT NULL THEN
    SELECT b.id INTO v_branch FROM public.branches b WHERE b.id = p_branch AND b.company_id = p_company;
    IF v_branch IS NULL THEN RAISE EXCEPTION 'branch is not in this company'; END IF;
  ELSE
    SELECT b.id INTO v_branch FROM public.branches b WHERE b.company_id = p_company AND b.is_default LIMIT 1;
  END IF;
  INSERT INTO public.user_scope (user_id, company_id, branch_id, updated_at)
  VALUES (uid, p_company, v_branch, now())
  ON CONFLICT (user_id) DO UPDATE
    SET company_id = excluded.company_id, branch_id = excluded.branch_id, updated_at = now();
  RETURN jsonb_build_object('company_id', p_company, 'branch_id', v_branch);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.set_active_scope(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_active_scope(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.my_companies()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'name'), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'company_id', c.id,
      'name', c.name,
      'role', m.role,
      'active', c.id = public.my_company_id(),
      'branches', coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'is_default', b.is_default)
                         ORDER BY b.is_default DESC, b.name)
        FROM public.branches b WHERE b.company_id = c.id), '[]'::jsonb)
    ) AS x
    FROM public.company_members m
    JOIN public.companies c ON c.id = m.company_id
    WHERE m.user_id = auth.uid()
  ) q
$$;

REVOKE EXECUTE ON FUNCTION public.my_companies() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_companies() TO authenticated;

-- ============================================================
-- 6) branch_id on every row that belongs to a branch.
--    Every existing row is filled from its own company's default branch, so nothing is orphaned and
--    no total moves: the rows keep their company, they just also say which branch they happened in.
--    New rows take the branch the device is switched to.
-- ============================================================
DO $$
DECLARE
  t text;
  v_any_null boolean;
BEGIN
  -- warehouses first: product_stock takes its branch from the warehouse it sits in.
  FOREACH t IN ARRAY ARRAY[
    'invoices', 'invoice_items', 'payments', 'expenses', 'cheques', 'quotations',
    'customer_visits', 'stock_transfers', 'rep_advances', 'warehouses', 'product_stock'
  ] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;

    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS branch_id uuid',
      t);

    IF t = 'product_stock' THEN
      EXECUTE 'UPDATE public.product_stock ps
                  SET branch_id = w.branch_id
                 FROM public.warehouses w
                WHERE w.id = ps.warehouse_id AND ps.branch_id IS NULL';
    ELSE
      EXECUTE format(
        'UPDATE public.%I x
            SET branch_id = b.id
           FROM public.branches b
          WHERE b.company_id = x.company_id AND b.is_default AND x.branch_id IS NULL',
        t);
    END IF;

    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN branch_id SET DEFAULT public.my_branch_id()', t);

    -- NOT NULL only once every row really has a branch: a table with a company-less legacy row
    -- stays nullable rather than failing the whole migration.
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE branch_id IS NULL) LIMIT 1', t) INTO v_any_null;
    IF NOT v_any_null THEN
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN branch_id SET NOT NULL', t);
    END IF;

    -- No foreign key on purpose: deleting an account deletes its company and rows together, and a
    -- foreign key from every table to branches would block that. delete_branch() refuses a branch
    -- that has rows, and branches can only be deleted through it.
  END LOOP;
END;
$$;

CREATE INDEX IF NOT EXISTS invoices_branch_idx ON public.invoices (company_id, branch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS invoice_items_branch_idx ON public.invoice_items (company_id, branch_id);
CREATE INDEX IF NOT EXISTS payments_branch_idx ON public.payments (company_id, branch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS expenses_branch_idx ON public.expenses (company_id, branch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS cheques_branch_idx ON public.cheques (company_id, branch_id, due_date);
CREATE INDEX IF NOT EXISTS warehouses_branch_idx ON public.warehouses (company_id, branch_id);

-- ============================================================
-- 7) The store settings follow the company.
--    app_settings is keyed by user today, so two companies would share one store name, currency and
--    logo. The column goes in now and is filled from the membership the account already had; phase 2
--    makes the screens read it per company.
-- ============================================================
ALTER TABLE public.app_settings ADD COLUMN IF NOT EXISTS company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE;

UPDATE public.app_settings s
   SET company_id = (SELECT m.company_id FROM public.company_members m WHERE m.user_id = s.user_id LIMIT 1)
 WHERE s.company_id IS NULL;

CREATE INDEX IF NOT EXISTS app_settings_company_idx ON public.app_settings (company_id);

-- ============================================================
-- 8) New companies and stock rows after this file (so signup and ensure_my_company keep working
--    with branch_id NOT NULL on warehouses and product_stock).
-- ============================================================
CREATE OR REPLACE FUNCTION public._company_default_branch()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.branches (company_id, name, is_default)
  SELECT NEW.id, coalesce(NULLIF(btrim(NEW.name), ''), 'الفرع الرئيسي'), true
   WHERE NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.company_id = NEW.id AND b.is_default);
  RETURN NEW;
END;
$$;
-- Named company_00_ so it fires before company_main_warehouse (AFTER triggers run by name).
DROP TRIGGER IF EXISTS company_00_default_branch ON public.companies;
CREATE TRIGGER company_00_default_branch AFTER INSERT ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public._company_default_branch();

-- A new warehouse is stamped with a branch of ITS OWN company, never the creator's active one.
CREATE OR REPLACE FUNCTION public._warehouse_default_branch()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.branch_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.branches x WHERE x.id = NEW.branch_id AND x.company_id = NEW.company_id) THEN
    SELECT x.id INTO NEW.branch_id FROM public.branches x WHERE x.company_id = NEW.company_id ORDER BY x.is_default DESC, x.created_at, x.id LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS warehouse_default_branch ON public.warehouses;
CREATE TRIGGER warehouse_default_branch BEFORE INSERT ON public.warehouses
  FOR EACH ROW EXECUTE FUNCTION public._warehouse_default_branch();

-- A stock row sits in its warehouse's branch.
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

-- 9) ensure_my_company() (20261208090000) used ON CONFLICT (owner_id) and ON CONFLICT (user_id).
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
