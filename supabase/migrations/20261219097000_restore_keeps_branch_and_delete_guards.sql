-- **الاسترجاع بيرمي فرع المستند وتفصيل الدفع والخصم** (مراجعة، ١٨ ديسمبر ٢٠٢٦).
--
-- `20261212160000_restore_works_again.sql` بتكتب الفواتير من غير `branch_id` (العمود `NOT NULL
-- DEFAULT my_branch_id()`) فالفاتورة بترجع على **فرع اللي بيعمل الاسترجاع**، مش فرعها. و`paid_parts`
-- و`discount_kind`/`discount_pct` كانوا بيتشالوا: فاتورة ٦٠٠ نقدي + ٤٠٠ إنستا باي ترجع من غير تفصيل،
-- وخصم ١٠٪ يرجع «خصم ١٠٠ ج».



-- **«احذف بياناتي» بيوعد بتسعة جداول وبيمسح سبعة**: عروض الأسعار والزيارات كانت بتفضل بعد
-- «الحذف النهائي» وظاهرة في البرنامج. الدالتين على نفس القايمة دلوقتي.
-- **`create or replace` مش بتغيّر نوع الإرجاع** (42P13). الدالة الحالية بترجّع `jsonb`
-- (`20261209120000_sync_live_functions.sql`)، والنسخة دي `void` — فالسلسلة كانت بتقف عند الملف
-- ده في أي قاعدة نضيفة، وكل اللي بعده ما كانش بيتطبّق. `drop` الأول، بعد ما نتأكد إن النوع
-- مختلف فعلاً (لو حد عدّل الدالة لـ`void` قبل كده، الـ`drop` مش محتاج).
DO $$
BEGIN
  IF to_regprocedure('public.delete_my_data()') IS NOT NULL
     AND pg_get_function_result('public.delete_my_data()'::regprocedure) <> 'void' THEN
    DROP FUNCTION public.delete_my_data();
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.delete_my_data()
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('invoice_seq:' || uid::text));
  DELETE FROM public.invoice_items WHERE user_id = uid;
  DELETE FROM public.invoices WHERE user_id = uid;
  DELETE FROM public.payments WHERE user_id = uid;
  DELETE FROM public.expenses WHERE user_id = uid;
  DELETE FROM public.products WHERE user_id = uid;
  DELETE FROM public.customers WHERE user_id = uid;
  DELETE FROM public.suppliers WHERE user_id = uid;
  DELETE FROM public.quotations WHERE user_id = uid;
  DELETE FROM public.customer_visits WHERE user_id = uid;
  UPDATE public.app_settings SET phone = NULL, address = NULL, invoice_footer = NULL, rep_name = NULL, rep_phone = NULL, app_pin_hash = NULL WHERE user_id = uid;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.delete_my_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_my_data() TO authenticated;

-- **«انضمام بكود» بيمسح شركة المستخدم** لو ملهاش فاتورة/صنف/عميل/مورد — والمصروفات والشيكات
-- والعروض بتضيع (ومفيش FK فالصفوف تفضل يتيمة ومش ظاهرة). الحارس بقى يسأل على كل الجداول.
CREATE OR REPLACE FUNCTION public.company_has_data(p_company uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.invoices WHERE company_id = p_company)
      OR EXISTS (SELECT 1 FROM public.products WHERE company_id = p_company)
      OR EXISTS (SELECT 1 FROM public.customers WHERE company_id = p_company)
      OR EXISTS (SELECT 1 FROM public.suppliers WHERE company_id = p_company)
      OR EXISTS (SELECT 1 FROM public.payments WHERE company_id = p_company)
      OR EXISTS (SELECT 1 FROM public.expenses WHERE company_id = p_company)
      OR EXISTS (SELECT 1 FROM public.cheques WHERE company_id = p_company)
      OR EXISTS (SELECT 1 FROM public.quotations WHERE company_id = p_company)
      OR EXISTS (SELECT 1 FROM public.orders WHERE company_id = p_company)
      OR EXISTS (SELECT 1 FROM public.stock_movements WHERE company_id = p_company)
      OR EXISTS (SELECT 1 FROM public.customer_visits WHERE company_id = p_company);
$$;
REVOKE EXECUTE ON FUNCTION public.company_has_data(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.company_has_data(uuid) TO authenticated;
