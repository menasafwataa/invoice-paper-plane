-- Multi-company and branches — phase 2: what the app needs to switch and to keep each company's
-- own store settings.
--
-- Adds three things and changes no existing row's meaning:
--   1. company_settings: the store name, currency, logo, footer and pricing mode belong to the
--      company, not to the person. Until now they sat in app_settings, which is one row per user, so
--      two companies would have shared one store name on their invoices.
--   2. create_company(): a second (third…) company for the same account, with its own main branch,
--      membership, join codes and settings, switched to immediately.
--   3. create_branch(): another branch inside the company the caller is in.
--
-- Phase 1 already added branches, user_scope, my_branch_id() and branch_id on the rows that need it.
-- Safe to run more than once.

-- ============================================================
-- 1) Company-level settings.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.company_settings (
  company_id uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  store_name text NOT NULL DEFAULT '',
  phone text,
  address text,
  currency text NOT NULL DEFAULT 'ج.م',
  currency_code text,
  whatsapp_country_code text NOT NULL DEFAULT '20',
  pricing_mode text NOT NULL DEFAULT 'global' CHECK (pricing_mode IN ('global', 'party', 'list')),
  invoice_footer text,
  logo_path text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.company_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "company_settings select" ON public.company_settings;
CREATE POLICY "company_settings select" ON public.company_settings FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.company_members m WHERE m.company_id = company_settings.company_id AND m.user_id = auth.uid()));

DROP POLICY IF EXISTS "company_settings insert" ON public.company_settings;
CREATE POLICY "company_settings insert" ON public.company_settings FOR INSERT TO authenticated
  WITH CHECK (public.is_company_admin(company_id));

DROP POLICY IF EXISTS "company_settings update" ON public.company_settings;
CREATE POLICY "company_settings update" ON public.company_settings FOR UPDATE TO authenticated
  USING (public.is_company_admin(company_id)) WITH CHECK (public.is_company_admin(company_id));

GRANT SELECT, INSERT, UPDATE ON public.company_settings TO authenticated;
GRANT ALL ON public.company_settings TO service_role;

-- Every existing company starts from the settings its owner already had, so nothing looks different
-- the first time a screen reads it.
INSERT INTO public.company_settings
  (company_id, store_name, phone, address, currency, currency_code, whatsapp_country_code, pricing_mode, invoice_footer, logo_path)
SELECT c.id,
       coalesce(s.store_name, c.name, ''),
       s.phone, s.address,
       coalesce(s.currency, 'ج.م'),
       s.currency_code,
       coalesce(s.whatsapp_country_code, '20'),
       CASE WHEN s.pricing_mode IN ('global', 'party', 'list') THEN s.pricing_mode ELSE 'global' END,
       s.invoice_footer,
       s.logo_path
FROM public.companies c
LEFT JOIN public.app_settings s ON s.user_id = c.owner_id
WHERE NOT EXISTS (SELECT 1 FROM public.company_settings cs WHERE cs.company_id = c.id);

-- ============================================================
-- 2) A second company on the same account.
-- ============================================================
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
  INSERT INTO public.branches (company_id, name, is_default) VALUES (cid, v_name, true) RETURNING id INTO bid;
  INSERT INTO public.company_settings (company_id, store_name) VALUES (cid, v_name)
    ON CONFLICT (company_id) DO NOTHING;

  -- The new company is where the device now works: creating it and staying in the old one would
  -- look like nothing happened.
  INSERT INTO public.user_scope (user_id, company_id, branch_id, updated_at)
  VALUES (uid, cid, bid, now())
  ON CONFLICT (user_id) DO UPDATE
    SET company_id = excluded.company_id, branch_id = excluded.branch_id, updated_at = now();

  RETURN jsonb_build_object('company_id', cid, 'branch_id', bid, 'name', v_name);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_company(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_company(text) TO authenticated;

-- ============================================================
-- 3) Another branch inside the company the caller is in.
-- ============================================================
CREATE OR REPLACE FUNCTION public.create_branch(p_name text, p_phone text DEFAULT NULL, p_address text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_name text := NULLIF(btrim(coalesce(p_name, '')), '');
  bid uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  IF NOT public.is_company_admin(cid) THEN RAISE EXCEPTION 'only the owner or a manager can add a branch'; END IF;
  IF v_name IS NULL THEN RAISE EXCEPTION 'branch needs a name'; END IF;
  IF EXISTS (SELECT 1 FROM public.branches b WHERE b.company_id = cid AND lower(b.name) = lower(v_name)) THEN
    RAISE EXCEPTION 'a branch with this name already exists';
  END IF;

  INSERT INTO public.branches (company_id, name, phone, address, is_default)
  VALUES (cid, v_name, NULLIF(btrim(coalesce(p_phone, '')), ''), NULLIF(btrim(coalesce(p_address, '')), ''), false)
  RETURNING id INTO bid;

  RETURN jsonb_build_object('branch_id', bid, 'company_id', cid, 'name', v_name);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_branch(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_branch(text, text, text) TO authenticated;

-- ============================================================
-- 4) Renaming and deleting, with the same guards the rest of the app uses.
-- ============================================================
CREATE OR REPLACE FUNCTION public.rename_branch(p_branch uuid, p_name text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cid uuid := public.my_company_id();
  v_name text := NULLIF(btrim(coalesce(p_name, '')), '');
BEGIN
  IF cid IS NULL OR NOT public.is_company_admin(cid) THEN RAISE EXCEPTION 'admins only'; END IF;
  IF v_name IS NULL THEN RAISE EXCEPTION 'branch needs a name'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = p_branch AND b.company_id = cid) THEN
    RAISE EXCEPTION 'branch not found';
  END IF;
  UPDATE public.branches SET name = v_name WHERE id = p_branch AND company_id = cid;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rename_branch(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rename_branch(uuid, text) TO authenticated;

-- A branch can only go when nothing was recorded in it: deleting it would either orphan rows or
-- silently move another branch's history into the default one.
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
    INTO v_used;
  IF v_used THEN RAISE EXCEPTION 'this branch has work recorded in it and cannot be deleted'; END IF;
  DELETE FROM public.branches WHERE id = p_branch AND company_id = cid;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.delete_branch(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_branch(uuid) TO authenticated;
