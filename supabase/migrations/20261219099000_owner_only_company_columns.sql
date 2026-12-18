-- **المدير ما ياخدش ملكية الشركة** (مراجعة أمان، ١٨ ديسمبر ٢٠٢٦).
--
-- `companies` عليها `GRANT UPDATE` لكل مسجل، وسياسة التعديل بتسمح لأي أدمن
-- (`is_company_admin(id)`). وإدارة الفريق بتتقرأ من `companies.owner_id`، فنداء واحد
-- `update companies set owner_id = <my uid>` من حساب **مدير** بيفتح له سياسات الأدوار وشيل
-- الأعضاء ويقفل المالك الحقيقي بره فريقه — و`transfer_ownership` بيتلف حوله بنداء مباشر.
--
-- ونفس السياسة بتسمح بتصفير `invoice_counter` → الترقيم يرجع لأول رقم والفواتير تترفض على
-- `invoices_company_number`. العدّاد بيتغيّر من `reserve_invoice_numbers` و`_next_invoice_seq`
-- (SECURITY DEFINER، بتشتغل كـpostgres) — ودي بتعدّي؛ النداء المباشر من التطبيق (authenticated)
-- هو اللي بيتقفل.
CREATE OR REPLACE FUNCTION public.guard_company_owner_columns()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id
     AND NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = OLD.id AND c.owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'ملكية الشركة بتتغيّر من المالك بس' USING errcode = 'insufficient_privilege';
  END IF;
  IF coalesce(NEW.invoice_counter, 0) IS DISTINCT FROM coalesce(OLD.invoice_counter, 0)
     AND current_user = 'authenticated' THEN
    RAISE EXCEPTION 'عدّاد الفواتير بيتغيّر من الترقيم نفسه بس' USING errcode = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_company_owner_columns ON public.companies;
CREATE TRIGGER guard_company_owner_columns BEFORE UPDATE ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.guard_company_owner_columns();
