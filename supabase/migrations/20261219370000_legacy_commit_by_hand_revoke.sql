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

revoke execute on function public.legacy_commit_by_hand(text, integer, integer) from authenticated;
