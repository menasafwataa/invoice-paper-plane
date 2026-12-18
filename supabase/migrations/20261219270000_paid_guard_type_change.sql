-- **حارس المدفوع كان بيتخطّى بتغيير نوع الفاتورة** (مراجعة الفلوس، ١٩ ديسمبر ٢٠٢٦ — «باب غش»).
--
-- في `20261219120000` الحارس بيعمل:
--     IF NEW.invoice_type IS DISTINCT FROM OLD.invoice_type THEN RETURN NEW; END IF;
-- قبل فحص `paid_amount` وقبل فحص `number`. يعني مندوب عنده فاتورة آجل ١٬٠٠٠ مدفوع ٦٠٠ يقدر
-- يبعت تحديث واحد فيه `invoice_type = 'credit_sale'` + `paid_amount = 0` + `number` جديد،
-- والحارس يعدّيه كله: المدفوع بيتصفّر والرقم بيتغيّر.
--
-- التحويل نقدي↔آجل **لازم يفضل شغّال** (`setInvoiceKind` بيصفّر `paid_amount` عن قصد)، فالقاعدة
-- بقت: النوع يتغيّر، بس المدفوع الجديد لازم يكون القيمة اللي الشاشة بتكتبها للنوع الجديد —
-- **صفر** (آجل) أو **الإجمالي** (كاش) — والرقم ما بيتغيّرش أبدًا. أي قيمة تانية = رفض.
CREATE OR REPLACE FUNCTION public.guard_invoice_money_columns()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  cid uuid := coalesce(NEW.company_id, OLD.company_id);
  admin boolean;
  total numeric := round(coalesce(NEW.total, 0), 2);
  paid numeric := round(coalesce(NEW.paid_amount, 0), 2);
BEGIN
  -- التحديث المباشر من العميل بيمشي كـauthenticated؛ الدوال الداخلية بتشتغل كمالكها وبتعدّي.
  IF current_user <> 'authenticated' THEN RETURN NEW; END IF;
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  admin := public.is_company_admin(cid);
  IF admin OR OLD.created_by IS DISTINCT FROM auth.uid() THEN RETURN NEW; END IF;

  -- ١) الرقم ما بيتغيّرش — **قبل أي `RETURN NEW`**، مش بعده.
  IF NEW.number IS DISTINCT FROM OLD.number THEN
    RAISE EXCEPTION 'رقم الفاتورة ما بيتغيّرش' USING errcode = 'insufficient_privilege';
  END IF;

  IF NEW.invoice_type IS DISTINCT FROM OLD.invoice_type THEN
    -- ٢) النوع بيتغيّر، والمدفوع لازم يكون **بالظبط** اللي `setInvoiceKind` بتكتبه:
    --    كاش = الإجمالي، آجل = صفر. (قبل كده كان «صفر أو الإجمالي» لأي نوع، فتحويل لـ«كاش»
    --    بمدفوع صفر كان بيعدّي — تصفير المدفوع بثوب تاني.)
    IF NEW.invoice_type = 'cash_sale' THEN
      IF paid <> total THEN
        RAISE EXCEPTION 'تحويل الفاتورة لكاش لازم يكون مدفوعة بالإجمالي' USING errcode = 'insufficient_privilege';
      END IF;
    ELSE
      IF paid <> 0 THEN
        RAISE EXCEPTION 'تحويل الفاتورة لآجل لازم يكون مدفوعة صفر' USING errcode = 'insufficient_privilege';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- ٣) نفس النوع: المدفوع ما يتقلّلش.
  IF paid < round(coalesce(OLD.paid_amount, 0), 2) - 0.004 THEN
    RAISE EXCEPTION 'المدفوع على الفاتورة ما يتقلّلش من الجهاز' USING errcode = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_invoice_money_columns ON public.invoices;
CREATE TRIGGER guard_invoice_money_columns BEFORE UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_money_columns();

-- حارس: الفحصين (الرقم والمدفوع) قبل فرع تغيير النوع.
DO $$
DECLARE v_src text; v_num integer; v_type integer;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'guard_invoice_money_columns';
  IF v_src IS NULL THEN RAISE EXCEPTION 'الحارس مش موجود'; END IF;
  v_num := position('رقم الفاتورة ما بيتغيّرش' in v_src);
  v_type := position('IF NEW.invoice_type IS DISTINCT FROM OLD.invoice_type' in v_src);
  IF v_num = 0 OR v_type = 0 THEN RAISE EXCEPTION 'أحد الفحصين ضاع'; END IF;
  IF v_num > v_type THEN RAISE EXCEPTION 'فحص الرقم لسه بعد فرع تغيير النوع'; END IF;
  IF v_src NOT ILIKE '%cash_sale%paid <> total%' AND v_src NOT ILIKE '%لازم يكون مدفوعة بالإجمالي%' THEN RAISE EXCEPTION 'قيمة المدفوع المسموحة مش مربوطة بالنوع'; END IF;
END $$;
