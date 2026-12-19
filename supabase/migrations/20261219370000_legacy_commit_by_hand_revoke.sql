-- 20261219370000_legacy_commit_by_hand_revoke.sql
--
-- الخطوة (ب/٢) من إغلاق ثغرة التكلفة (١٩ ديسمبر ٢٠٢٦).
--
-- `legacy_commit_by_hand` بتقرا `products.cost_price` وشغالة بـ`security invoker`، **ومفيش أي نداء
-- ليها من التطبيق** (كل استيراد البرنامج القديم بيمشي على `commit_legacy_import` /
-- `commit_legacy_chunk`). سايبها invoker معناها إن أي مندوب يقدر يناديها بالـRPC ويوصل للتكلفة من
-- الباب ده بعد ما نقفل عمود `products` (الخطوة ج).
--
-- الحذف خطر (ممكن تكون مستخدمة من برّه التطبيق — تشغيل يدوي/سكربت)، فالوسط الصح: **سحب التنفيذ من
-- `authenticated` بس**. الـservice role (لوحة Supabase، سكربتات التشغيل) لسه بيقدر يناديها،
-- والمستخدم العادي لأ.
--
-- ROLLBACK:
--   grant execute on function public.legacy_commit_by_hand(text, integer, integer) to authenticated;

-- **مش بيفشل لو الدالة مش موجودة** (١٩ ديسمبر ٢٠٢٦): `legacy_commit_by_hand` **مش معرّفة في أي
-- ميجريشن في الريبو** — يعني إما اتعملت من برّه الميجريشنز، أو مش موجودة خالص في القاعدة. `REVOKE`
-- على دالة مش موجودة بيرمي خطأ وبيوقف السلسلة كلها، فبنفحص الأول وبنسحب بس لو موجودة، وبنطبع
-- اللي حصل في `notice` يبان في مخرجات التطبيق.
do $$
declare
  v_sig text := 'text, integer, integer';
  v_oid oid;
begin
  select p.oid into v_oid
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname = 'legacy_commit_by_hand'
     and pg_get_function_identity_arguments(p.oid) = v_sig;

  if v_oid is null then
    raise notice 'legacy_commit_by_hand(%) مش موجودة — مفيش تنفيذ يتسحب، ومفيش حاجة اتغيرت.', v_sig;
  else
    execute format('revoke execute on function public.legacy_commit_by_hand(%s) from authenticated', v_sig);
    raise notice 'اتسحب تنفيذ legacy_commit_by_hand(%) من authenticated.', v_sig;
  end if;
end $$;
