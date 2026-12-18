-- **عدّادات التسلسل بلا فحص عضوية · الإشعارات مفتوحة · «حذف البيانات» بيسيب حركة المخزون**
-- (مراجعة أمان، ١٨ ديسمبر ٢٠٢٦).

-- ١) `_next_order_seq` و`_next_quote_seq`: أي حساب مسجّل كان يزوّد عدّاد أي شركة (فجوات في الترقيم).
--    نفس حارس `_next_invoice_seq` (`not a member`).
CREATE OR REPLACE FUNCTION public._next_order_seq(p_company uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.company_members m WHERE m.company_id = p_company AND m.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'not a member' USING errcode = 'insufficient_privilege';
  END IF;
  UPDATE public.companies SET order_counter = coalesce(order_counter, 0) + 1 WHERE id = p_company RETURNING order_counter INTO n;
  RETURN n;
END;
$$;
REVOKE EXECUTE ON FUNCTION public._next_order_seq(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._next_order_seq(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public._next_quote_seq(p_company uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.company_members m WHERE m.company_id = p_company AND m.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'not a member' USING errcode = 'insufficient_privilege';
  END IF;
  UPDATE public.companies SET quote_counter = coalesce(quote_counter, 0) + 1 WHERE id = p_company RETURNING quote_counter INTO n;
  RETURN n;
END;
$$;
REVOKE EXECUTE ON FUNCTION public._next_quote_seq(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._next_quote_seq(uuid) TO authenticated;

-- ٢) `_quote_number` كانت بتنادي `_next_quote_seq` **مرتين** في نفس التعبير (مرة للرقم ومرة للطول):
--    ٣ عروض = QT-00001, QT-00003, QT-00005.
CREATE OR REPLACE FUNCTION public._quote_number(p_company uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  n := public._next_quote_seq(p_company);
  RETURN 'QT-' || lpad(n::text, 5, '0');
END;
$$;
REVOKE EXECUTE ON FUNCTION public._quote_number(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._quote_number(uuid) TO authenticated;

-- ٣) «حذف كل البيانات» بيسيب حركات المخزون: الجدول اتولد بعد قايمة الحذف. وحركات المخزون جزء من
--    بيانات الشركة — بتتمسح معاها.
CREATE OR REPLACE FUNCTION public.delete_my_data()
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('invoice_seq:' || uid::text));
  DELETE FROM public.stock_movements WHERE created_by = uid;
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

-- ٤) الإشعارات: أي عضو كان يكتب للمالك إشعار بشكل النظام. الكتابة للمالك/المدير (النظام بيكتب
--    إشعاراته من دوال definer)، و`actor` بياخد الكاتب افتراضيًا بدل ما يفضل حر.
ALTER TABLE public.notifications ALTER COLUMN actor SET DEFAULT auth.uid();

-- الإدخال: **الكاتب هو اللي مسجّل** (`actor = auth.uid()`). منع الإدخال من المندوب كان هيقطع
-- تنبيه «بيع بأقل من التكلفة» اللي بيتكتب من جهازه؛ المطلوب إنه ما يوقّعش باسم حد تاني.
DROP POLICY IF EXISTS "notifications insert" ON public.notifications;
CREATE POLICY "notifications insert" ON public.notifications FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND actor = auth.uid());

DROP POLICY IF EXISTS "notifications update" ON public.notifications;
CREATE POLICY "notifications update" ON public.notifications FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id())
  WITH CHECK (company_id = public.my_company_id());
