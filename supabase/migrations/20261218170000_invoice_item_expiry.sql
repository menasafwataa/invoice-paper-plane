-- بند ٣: تاريخ انتهاء على بند الشراء.
--
-- `expiry_date` **nullable بلا باك-فيل**: بند قديم مالهوش تاريخ انتهاء، واختراع تاريخ له معناه تنبيه
-- كداب أو منع بيع. اللي بيدخّله المستخدم على بند الشراء هو اللي بيظهر في تقرير «قرب ينتهي».
--
-- آمنة تتشغّل أكتر من مرة.

ALTER TABLE public.invoice_items ADD COLUMN IF NOT EXISTS expiry_date date;

-- البحث على «قرب ينتهي» بيمشي على التاريخ ده، والبند اللي مالوش تاريخ ما بيدخلش النتيجة.
CREATE INDEX IF NOT EXISTS invoice_items_expiry_idx
  ON public.invoice_items (company_id, expiry_date)
  WHERE expiry_date IS NOT NULL;
