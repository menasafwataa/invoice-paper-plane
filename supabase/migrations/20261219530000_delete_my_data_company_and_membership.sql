-- 20261219530000_delete_my_data_company_and_membership.sql
--
-- **«حذف بياناتي» بتلات حالات، مش مسح صفوف المستخدم بس** (١٩ ديسمبر ٢٠٢٦).
--
-- النسخة الحالية (`20261201130000`) بتمسح بـ`user_id = uid` بس: مفيش شركة بتتشال، مفيش
-- `company_members`، مفيش حذف لصف `app_settings` (بتفضّي حقوله)، مفيش `user_scope`. يعني حتى لو
-- حارس الصنف اتخطى (شوف `20261219470000` على فرع باني الفواتير)، الحساب بيفضل **عضو في شركة**
-- والشركة موجودة بإعداداتها — وده مش «حذف بياناتي».
--
-- القرار (مينا، ١٩ ديسمبر ٢٠٢٦):
--   ١) **مالك ولوحده في الشركة** ⇒ يمسح كل حاجة: بيانات الشركة · الشركة · العضوية · `app_settings`
--      · `user_scope`.
--   ٢) **مالك وعنده ناس** ⇒ **يرفض** برسالة واضحة. ما نمسحش صفوفه ونسيبه عضو، وما نمسحش شغل ناس
--      تانية وراه.
--   ٣) **مندوب** ⇒ عضويته و`user_scope` بتاعه بس؛ الشركة ومستنداتها تفضل (مش بتاعته).
--
-- الأمان: `SECURITY DEFINER` **لازم** — المالك بيمسح صفوف الشركة وهي مش ملكه كـ`user_id`. عشان كده
-- الدالة مقيّدة: `uid := auth.uid()` (مفيش معامل بيتحكم في مين بيتمسح)، والشركة بتتجاب من عضويته هو،
-- والمسح الشامل للمالك **الوحيد** بس.
--
-- خطوات تحقق:
--   1) مالك لوحده + صنف كميته ١٠ + فاتورة + عميل برصيد ⇒ الدالة بتنجح، والشركة والعضوية والصفوف
--      اختفت، وصفر صفوف فاضلة بـ`company_id` بتاعها.
--   2) مالك وعنده مندوب ⇒ خطأ بالرسالة، و**ولا صف اتغير** (المعاملة كلها بترجع).
--   3) مندوب ⇒ عضويته و`user_scope` اختفوا، والشركة وفواتيرها زي ما هي.
--   4) شركة تانية على نفس القاعدة ⇒ ما اتلمستش.
--
-- ROLLBACK: أعِد تعريف `delete_my_data()` من `20261201130000_delete_my_data.sql` كما هي.

CREATE OR REPLACE FUNCTION public.delete_my_data()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  uid uuid := auth.uid();
  cid uuid;
  v_role text;
  v_others int;
  t text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('invoice_seq:' || uid::text));

  SELECT company_id, role INTO cid, v_role
  FROM public.company_members WHERE user_id = uid
  LIMIT 1;

  -- (٣) مش عضو في شركة، أو عضو مش مالك: صفوفه هو بس.
  IF cid IS NULL OR v_role <> 'owner' THEN
    DELETE FROM public.user_scope WHERE user_id = uid;
    DELETE FROM public.company_members WHERE company_id = cid AND user_id = uid;
    DELETE FROM public.app_settings WHERE user_id = uid;
    -- صفوف قديمة مكتوبة بالـ`user_id` وملهاش شركة.
    FOR t IN
      SELECT c.relname FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'user_id' AND NOT a.attisdropped
      WHERE n.nspname = 'public' AND c.relkind = 'r'
        AND NOT EXISTS (
          SELECT 1 FROM pg_attribute b
          WHERE b.attrelid = c.oid AND b.attname = 'company_id' AND NOT b.attisdropped
        )
    LOOP
      EXECUTE format('delete from public.%I where user_id = $1', t) USING uid;
    END LOOP;
    RETURN;
  END IF;

  -- (٢) مالك مش لوحده: رفض صريح، والمعاملة كلها بترجع.
  SELECT count(*) INTO v_others
  FROM public.company_members WHERE company_id = cid AND user_id <> uid;
  IF v_others > 0 THEN
    RAISE EXCEPTION 'انت مش لوحدك على الشركة — حذف حسابك هيمسح شغل ناس تانية. انقل ملكية الشركة أو احذف الأعضاء الأول.'
      USING ERRCODE = '42501';
  END IF;

  -- (١) مالك لوحده: مسح الشركة كلها.
  -- العلامة دي بتخلّي حارس حذف الصنف يعدّي (شوف 20261219470000)، ومحلية للمعاملة.
  PERFORM set_config('app.company_wipe', '1', true);

  -- سطور الفواتير الأول: مالها `company_id`، وبتتشال مع فواتيرها.
  DELETE FROM public.invoice_items
  WHERE invoice_id IN (SELECT id FROM public.invoices WHERE company_id = cid);

  -- كل جدول فيه `company_id` — بالدوران مش بقايمة، فأي جدول جديد بيتغطى لوحده.
  FOR t IN
    SELECT c.relname FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'company_id' AND NOT a.attisdropped
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> 'companies'
  LOOP
    EXECUTE format('delete from public.%I where company_id = $1', t) USING cid;
  END LOOP;

  DELETE FROM public.company_members WHERE company_id = cid;
  DELETE FROM public.user_scope WHERE user_id = uid;
  DELETE FROM public.companies WHERE id = cid;
  DELETE FROM public.app_settings WHERE user_id = uid;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.delete_my_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_my_data() TO authenticated;
