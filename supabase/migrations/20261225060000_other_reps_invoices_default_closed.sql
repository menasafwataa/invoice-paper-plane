-- **فواتير المناديب التانيين مقفولة على المندوب افتراضيًا** (٢٥ ديسمبر ٢٠٢٦).
--
-- قاعدة مينا الحرفية: «خلي المندوب يشوف فواتيره هو وتقاريره هو بس». المفتاح كان مفتوح افتراضيًا
-- (`permission_default` بترجّع true لكل حاجة ما عدا suppliers/purchase_cost/purchase_invoices)،
-- وسياسة قراءة `invoices` بتسمح بـ`can('other_reps_invoices')` — يعني **مندوب جديد من غير أي إعداد
-- كان السيرفر بيبعتله فواتير كل المناديب**، والفلاتر على الجهاز بس هي اللي بتخفيهم. أي شاشة أو نسخة
-- احتياطية أو تصدير بينسى الفلتر بيطلّع شغل غيره.
--
-- المفتاح بيفضل موجود في الكشف، والمالك هو اللي يفتحه لو عايز — القرار افتراضي مش إجباري.

CREATE OR REPLACE FUNCTION public.permission_default(p_role text, p_key text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE
    WHEN p_role = 'owner' THEN true
    WHEN p_role = 'rep' AND p_key IN ('suppliers', 'purchase_cost', 'purchase_invoices', 'other_reps_invoices') THEN false
    ELSE true
  END
$$;
REVOKE EXECUTE ON FUNCTION public.permission_default(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permission_default(text, text) TO authenticated;

-- حارس: المندوب مقفول عليه فواتير المناديب التانيين، والمالك والمدير مفتوحين.
DO $$
BEGIN
  IF public.permission_default('rep', 'other_reps_invoices') THEN
    RAISE EXCEPTION 'فواتير المناديب التانيين لازم تبقى مقفولة للمندوب افتراضياً';
  END IF;
  IF NOT public.permission_default('manager', 'other_reps_invoices') THEN
    RAISE EXCEPTION 'المدير ما يتقفلش';
  END IF;
  IF NOT public.permission_default('owner', 'other_reps_invoices') THEN
    RAISE EXCEPTION 'المالك ما يتقفلش';
  END IF;
END $$;

-- **تصحيح إملائي في اسم مفتاح**: القاعدة كانت بتقول «قوايم الأسعار» والشاشة «قوائم الأسعار»،
-- واختبار `permission-keys.test.ts` بيفشل على الفرق ده (كان أحمر على `main`). القاعدة هي اللي
-- بتتصحّح، والشاشة هي الصح في العربي.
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
    ('price_lists',       'قوائم الأسعار',               100),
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
