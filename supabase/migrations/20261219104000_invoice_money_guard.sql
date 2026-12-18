-- **فاتورة المندوب بلا حارس على السيرفر** (مراجعة أمان، ١٨ ديسمبر ٢٠٢٦).
--
-- RLS بتسمح للمنشئ يعدّل فاتورته، ومفيش trigger BEFORE UPDATE (كل التريجرات AFTER). فاتورة كاش
-- ٥٬٠٠٠ مدفوعة → `update invoices set paid_amount = 0` → العميل بيتطالب بفلوس دفعها. و`number`
-- لرقم محجوز لغيره (الفهرس بيمنع التكرار بس مش النقل)، و`created_at` لشهر فات يعدّي هدف الشهر.
--
-- الحارس: المندوب ما يقلّلش المدفوع، وما يغيّرش الرقم ولا تاريخ الإنشاء؛ المالك/المدير على أي
-- فاتورة. `update_invoice` و`save_invoice` (definer) بيعملوا التعديلات المشروعة بتاعتهم.
CREATE OR REPLACE FUNCTION public.guard_invoice_money_columns()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cid uuid := coalesce(NEW.company_id, OLD.company_id);
  admin boolean;
BEGIN
  -- الدوال الداخلية (definer، بتشتغل كـpostgres) بتعدّي: الترقيم وتعديل الفاتورة مسارهم واحد.
  IF current_user <> 'authenticated' THEN RETURN NEW; END IF;
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  admin := public.is_company_admin(cid);
  IF admin OR OLD.created_by IS DISTINCT FROM auth.uid() THEN RETURN NEW; END IF;
  IF coalesce(NEW.paid_amount, 0) < coalesce(OLD.paid_amount, 0) - 0.004 THEN
    RAISE EXCEPTION 'المدفوع على الفاتورة ما يتقلّلش من الجهاز' USING errcode = 'insufficient_privilege';
  END IF;
  IF NEW.number IS DISTINCT FROM OLD.number THEN
    RAISE EXCEPTION 'رقم الفاتورة ما بيتغيّرش' USING errcode = 'insufficient_privilege';
  END IF;
  -- **تاريخ الفاتورة مسموح**: تعديل اليوم من شاشة الفاتورة ميزة موجودة (تسجيل فاتورة بتاريخ
  -- فات)، ومنعها كان بيكسرها. الرقم والمدفوع هما اللي بيتقفلوا.
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_invoice_money_columns ON public.invoices;
CREATE TRIGGER guard_invoice_money_columns BEFORE UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_money_columns();
