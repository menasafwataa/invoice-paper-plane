-- بند ١: الخصم على الفاتورة ممكن يتكتب نسبة (١٠٪) مش مبلغ بس.
--
-- العمود `discount` بيفضل **المبلغ بالجنيه** زي ما هو: هو اللي بيتطبع، وهو اللي الإجمالي والربح
-- بيتحسبوا منه. العمودين الجداد طريقة إدخال وعرض بس:
--   discount_kind = 'amount' (افتراضي) أو 'percent'
--   discount_pct  = النسبة اللي المستخدم كتبها (0-100)
-- وقت الحفظ المبلغ بيتحسب من النسبة ويتخزن في `discount`، فأي صف قديم ما بيتغيّرش رقمه.
--
-- صفر باك-فيل: كل صف موجود بياخد 'amount' و 0 — يعني نفس معناه القديم بالحرف.
-- آمنة تتشغّل أكتر من مرة.

ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS discount_kind text;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS discount_pct numeric(5,2);

UPDATE public.invoices SET discount_kind = 'amount' WHERE discount_kind IS NULL;
UPDATE public.invoices SET discount_pct = 0 WHERE discount_pct IS NULL;

ALTER TABLE public.invoices ALTER COLUMN discount_kind SET DEFAULT 'amount';
ALTER TABLE public.invoices ALTER COLUMN discount_pct SET DEFAULT 0;

-- قيمة واحدة معروفة: أي حاجة غير 'percent' معناها مبلغ.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'invoices_discount_kind_check'
  ) THEN
    ALTER TABLE public.invoices
      ADD CONSTRAINT invoices_discount_kind_check CHECK (discount_kind IN ('amount', 'percent'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'invoices_discount_pct_check'
  ) THEN
    ALTER TABLE public.invoices
      ADD CONSTRAINT invoices_discount_pct_check CHECK (discount_pct IS NULL OR (discount_pct >= 0 AND discount_pct <= 100));
  END IF;
END $$;
