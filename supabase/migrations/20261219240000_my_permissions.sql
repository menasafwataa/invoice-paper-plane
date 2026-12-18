-- **صلاحياتي الفعلية في نداء واحد** (١٩ ديسمبر ٢٠٢٦).
--
-- ليه: `role_permissions` بتتقرا للمالك بس (سياسة ٢٠٢٦١٢١٩٢١٠٠٠)، فالمندوب/المدير ما يقدرش يحسب
-- صلاحياته بنفسه على الجهاز: يقرا صفوفه في `user_permissions`، ويفتكر إن مفيش صف دوره معناه
-- «مفيش صلاحية» بدل «الافتراضي». النتيجة كانت تبقى الشاشة تقفل حاجة مسموحة أو تفتح حاجة مقفولة.
--
-- `my_permissions()` بترجّع الحكم النهائي لصاحب الطلب بس: صف المستخدم ← صف الدور ← الافتراضي، عن
-- طريق `can()` نفسها اللي بتحكم RLS. يعني الشاشة والقراءة والقايمة اللي بتنزل أوفلاين كلهم من حكم
-- واحد، ومفيش نسخة تانية من القواعد في الكود.
--
-- المالك بيرجع له كل حاجة `true` (زي `can()`)، والحساب المقفول كل حاجة `false`.

CREATE OR REPLACE FUNCTION public.my_permissions()
RETURNS TABLE (permission_key text, allowed boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT k.key, public.can(k.key) FROM public.permission_keys() k
$$;

REVOKE EXECUTE ON FUNCTION public.my_permissions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_permissions() TO authenticated;

-- حارس: الدالة بترجّع كل مفاتيح القاعدة، وبتسأل `can()` نفسها (مش نسخة تانية من الشروط)،
-- وما بتنفعش تتنادى من غير جلسة.
DO $$
DECLARE v_src text; v_secdef boolean;
BEGIN
  SELECT p.prosrc, p.prosecdef INTO v_src, v_secdef
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'my_permissions' AND p.pronargs = 0;
  IF v_src IS NULL THEN RAISE EXCEPTION 'my_permissions مش موجودة'; END IF;
  IF position('permission_keys' in v_src) = 0 THEN
    RAISE EXCEPTION 'my_permissions مش بتقرا قايمة المفاتيح من permission_keys';
  END IF;
  IF position('can(' in v_src) = 0 THEN
    RAISE EXCEPTION 'my_permissions مش بتسأل can() — يبقى فيه نسخة تانية من قواعد الصلاحيات';
  END IF;
  IF NOT v_secdef THEN
    RAISE EXCEPTION 'my_permissions لازم تكون SECURITY DEFINER عشان تقرا role_permissions';
  END IF;
END $$;
