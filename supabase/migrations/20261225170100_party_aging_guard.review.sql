-- ============================================================================
-- 170100 — party_aging بنفس حارس party_balances_full
-- ============================================================================
-- **متطبّقش.** ملف جاهز، مستني السيرفر (٥٣٠).
--
-- الحارس في `party_balances_full` (20261224010000_refund_voucher_not_counted_twice.sql):
--   `with co as (select public.my_company_id() as id where public.can('party_balances'))`
-- — يعني مين معنده صلاحية `party_balances` بيرجع صفر صفوف، مش أرصدة.
--
-- `party_aging` (آخر جسم ليها في 20261218240000_party_aging_credit_branch.sql) **مفيهاش الحارس ده**،
-- فأعمار الأرصدة بترجع أرقامًا لمن معندهاش الصلاحية. نفس الشرط بيتحط هنا بالحرف.
--
-- ⚠️ قبل التنفيذ: اقرا آخر تعريف لـ`party_aging` على القاعدة (`pg_get_functiondef`) وقارنه بالملف ده.
-- لو الجسم اتغيّر بعد 20261218240000، **متعملش استبدال** — ادمج الحارس في النسخة الحالية بدل ما
-- ترجّع نسخة أقدم.

BEGIN;

DO $guard$
DECLARE
  def text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'party_aging'
  LIMIT 1;

  IF def IS NULL THEN
    RAISE EXCEPTION 'party_aging مش موجودة على القاعدة — الميجريشن دي مش هتعمل حاجة، ووقفها صح.';
  END IF;

  -- الحارس موجود بالفعل؟ يبقى مفيش حاجة نعملها.
  IF def ILIKE '%party_balances%' AND def ILIKE '%can(%' THEN
    RAISE NOTICE 'party_aging فيها حارس بالفعل — مفيش تغيير.';
    RETURN;
  END IF;

  RAISE NOTICE 'party_aging بلا حارس — ادمج الشرط يدويًا من party_balances_full قبل التنفيذ.';
END
$guard$;

COMMIT;
