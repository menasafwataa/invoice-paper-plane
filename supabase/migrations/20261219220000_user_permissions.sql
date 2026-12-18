-- **الصلاحيات لكل مستخدم، مش للدور بس** (قرار مينا، ١٩ ديسمبر ٢٠٢٦).
--
-- الترتيب: `user_permissions` ← لو مفيش، `role_permissions` ← لو مفيش، الافتراضي في
-- `permission_default`. المالك دايماً كامل ومش بيتغيّر.
--
-- **المندوب الجديد بياخد نسخة من صلاحيات دوره وقت الإضافة** (`seed_user_permissions`)، مش رابط
-- بيها: لو المالك غيّر صلاحيات الدور بعدين، اللي اتفق عليه مع مندوب قديم ما بيتغيّرش تحته.

CREATE TABLE IF NOT EXISTS public.user_permissions (
  company_id uuid NOT NULL DEFAULT public.my_company_id(),
  user_id uuid NOT NULL,
  permission_key text NOT NULL,
  allowed boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  PRIMARY KEY (company_id, user_id, permission_key)
);

ALTER TABLE public.user_permissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_permissions select" ON public.user_permissions;
CREATE POLICY "user_permissions select" ON public.user_permissions FOR SELECT TO authenticated
  USING (
    company_id = public.my_company_id()
    AND (public.my_role() = 'owner' OR user_id = auth.uid())
  );
DROP POLICY IF EXISTS "user_permissions write" ON public.user_permissions;
CREATE POLICY "user_permissions write" ON public.user_permissions FOR ALL TO authenticated
  USING (company_id = public.my_company_id() AND public.my_role() = 'owner')
  WITH CHECK (company_id = public.my_company_id() AND public.my_role() = 'owner');

/**
 * الصلاحية الفعلية: المستخدم، وبعده دوره، وبعده الافتراضي. المالك `true` دايماً.
 */
CREATE OR REPLACE FUNCTION public.can(p_key text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_role text;
  v_allowed boolean;
  v_company uuid;
BEGIN
  v_role := public.my_role();
  IF v_role IS NULL THEN RETURN false; END IF;
  IF v_role = 'owner' THEN RETURN true; END IF;
  v_company := public.my_company_id();
  IF v_company IS NULL THEN RETURN false; END IF;
  -- ١) صف المستخدم نفسه
  SELECT up.allowed INTO v_allowed
  FROM public.user_permissions up
  WHERE up.company_id = v_company AND up.user_id = auth.uid() AND up.permission_key = p_key;
  IF FOUND THEN RETURN v_allowed; END IF;
  -- ٢) صف الدور
  SELECT rp.allowed INTO v_allowed
  FROM public.role_permissions rp
  WHERE rp.company_id = v_company AND rp.role = v_role AND rp.permission_key = p_key;
  IF FOUND THEN RETURN v_allowed; END IF;
  -- ٣) الافتراضي
  RETURN public.permission_default(v_role, p_key);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.can(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can(text) TO authenticated;

/**
 * نسخة صلاحيات الدور لمستخدم جديد: كل مفتاح معروف بيتكتب صف صريح بقيمته الفعلية للدور (الصف
 * المكتوب في `role_permissions`، أو الافتراضي). من غير الربط ده، تغيير صلاحية الدور بعدين كان
 * بيغيّر اتفاق مندوب اتّفق عليه خلاص.
 */
CREATE OR REPLACE FUNCTION public.seed_user_permissions(p_user uuid, p_role text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cid uuid := public.my_company_id();
  n integer := 0;
BEGIN
  IF cid IS NULL OR p_user IS NULL THEN RETURN 0; END IF;
  IF public.my_role() <> 'owner' THEN RAISE EXCEPTION 'owner only'; END IF;
  IF p_role NOT IN ('manager', 'rep') THEN RAISE EXCEPTION 'invalid role'; END IF;
  INSERT INTO public.user_permissions (company_id, user_id, permission_key, allowed, updated_by)
  SELECT cid, p_user, k.key,
         coalesce((SELECT rp.allowed FROM public.role_permissions rp
                    WHERE rp.company_id = cid AND rp.role = p_role AND rp.permission_key = k.key),
                  public.permission_default(p_role, k.key)),
         auth.uid()
  FROM public.permission_keys() k
  ON CONFLICT (company_id, user_id, permission_key) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.seed_user_permissions(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.seed_user_permissions(uuid, text) TO authenticated;

/** قايمة المفاتيح في مكان واحد: الشاشة والقاعدة بيقروا منها نفسها. */
CREATE OR REPLACE FUNCTION public.permission_keys()
RETURNS TABLE (key text, label text, sort integer)
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT * FROM (VALUES
    ('suppliers',         'الموردين',                    10),
    ('purchase_cost',     'أسعار الشراء والتكلفة',        20),
    ('profits',           'الأرباح',                      30),
    ('reports',           'التقارير',                     40),
    ('other_reps_invoices','فواتير المناديب التانيين',    50),
    ('party_balances',    'أرصدة العملاء',                60),
    ('invoice_edit_delete','تعديل وحذف الفواتير',         70),
    ('backup',            'النسخ الاحتياطي والاستعادة',   80),
    ('users',             'إدارة المستخدمين',             90),
    ('price_lists',       'قوايم الأسعار',               100),
    ('cheques',           'الشيكات',                     110),
    ('expenses',          'المصروفات',                   120),
    ('customers',         'العملاء',                     130),
    ('products',          'الأصناف',                     140),
    ('stock',             'المخزون',                     150),
    ('orders',            'الطلبات',                     160),
    ('visits',            'الزيارات',                    170),
    ('collections',       'التحصيلات',                   180),
    ('settings',          'الإعدادات',                   190),
    ('activations',       'طلبات التفعيل',               200)
  ) AS t(key, label, sort)
$$;
REVOKE EXECUTE ON FUNCTION public.permission_keys() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permission_keys() TO authenticated;

-- حارس: المستخدم بيسبق الدور، والدور بيسبق الافتراضي، والمالك ما ينفعش يتقفل.
DO $$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'can' AND p.pronargs = 1;
  IF v_src IS NULL THEN RAISE EXCEPTION 'can() مش موجودة'; END IF;
  IF position('user_permissions' in v_src) = 0 THEN RAISE EXCEPTION 'can() مش بتقرا صلاحيات المستخدم'; END IF;
  IF position('role_permissions' in v_src) = 0 THEN RAISE EXCEPTION 'can() مش بتقرا صلاحيات الدور'; END IF;
  IF v_src NOT ILIKE '%owner%' THEN RAISE EXCEPTION 'can() مش بتحمي المالك'; END IF;
END $$;
