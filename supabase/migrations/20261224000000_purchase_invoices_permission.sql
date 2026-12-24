-- **فواتير الشراء مفتاح لوحده** (مينا، ٢٣ ديسمبر ٢٠٢٦: «المندوب والمشرف مايشوفوش أي حاجة تخص
-- الموردين ولا فواتير الشراء»).
--
-- الموردين كان لهم مفتاح (`suppliers`) من ١٩ ديسمبر، وفواتير الشراء ما كانش لهم: المندوب كان بيشوف
-- فواتير الشراء في قايمة الفواتير وفي التقارير. المفتاح ده بند في كشف الصلاحيات، وصاحب الحساب
-- بيفتحه لمين يشاء — مش قاعدة ثابتة.
--
-- الافتراضي: مقفول للمندوب، مفتوح للمدير والمالك (قرار ٢٤ ديسمبر: المدير ما يتقفلش).
--
-- الصفوف المتزرعة القديمة (`seed_user_permissions`) فيها العشرين مفتاح القديمين بس؛ المفتاح الجديد
-- مالوش صف، فبيرجع للافتراضي ده على طول — مفيش تعديل على أي صف موجود.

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
    ('activations',       'طلبات التفعيل',               200),
    ('purchase_invoices', 'فواتير الشراء',               210)
  ) AS t(key, label, sort)
$$;
REVOKE EXECUTE ON FUNCTION public.permission_keys() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permission_keys() TO authenticated;

CREATE OR REPLACE FUNCTION public.permission_default(p_role text, p_key text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE
    WHEN p_role = 'owner' THEN true
    WHEN p_role = 'rep' AND p_key IN ('suppliers', 'purchase_cost', 'purchase_invoices') THEN false
    ELSE true
  END
$$;
REVOKE EXECUTE ON FUNCTION public.permission_default(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permission_default(text, text) TO authenticated;

-- حارس: المفتاح الجديد لازم يكون في القايمة والافتراضي يقفله على المندوب، وإلا الشاشة بتعرض مفتاح
-- والقاعدة ما بتعرفهوش.
DO $$
DECLARE v_keys integer; v_rep boolean;
BEGIN
  SELECT count(*) INTO v_keys FROM public.permission_keys();
  IF v_keys < 21 THEN RAISE EXCEPTION 'permission_keys ناقصة مفتاح فواتير الشراء'; END IF;
  SELECT public.permission_default('rep', 'purchase_invoices') INTO v_rep;
  IF v_rep THEN RAISE EXCEPTION 'فواتير الشراء لازم تبقى مقفولة للمندوب افتراضياً'; END IF;
  IF NOT public.permission_default('owner', 'purchase_invoices') THEN RAISE EXCEPTION 'المالك ما يتقفلش'; END IF;
END $$;
