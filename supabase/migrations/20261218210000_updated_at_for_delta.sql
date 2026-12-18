-- المزامنة التفاضلية (delta sync) محتاجة علامة وقت **بتتغيّر عند التعديل**.
--
-- `created_at` في `invoices`/`invoice_items` هو **تاريخ الفاتورة** (backdating عادي — فاتورة النهاردة
-- بتاريخ الشهر اللي فات)، فمينفعش يبقى علامة مزامنة: تعديل فاتورة قديمة كان هيبان كأنه حصل زمان
-- ومش هيتنزّل تاني. `updated_at` بيتغيّر مع أي `update` بالترigger، فالفرق بين الجهاز والسيرفر
-- بيتحسب منه صح.
--
-- ملاحظة: الجدول اسمه `rep_advances` مش `advances` (اتعمل في `20261201160000_batch6.sql`).
-- آمنة تتشغّل أكتر من مرة.

-- ١) الدالة اللي بتختم الوقت.
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  new.updated_at := now();
  RETURN new;
END;
$$;

-- ٢) العمود + الـtrigger + الفهرس لكل جدول.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['invoices', 'invoice_items', 'payments', 'expenses', 'rep_advances'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;

    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now()', t);
    EXECUTE format('UPDATE public.%I SET updated_at = now() WHERE updated_at IS NULL', t);

    EXECUTE format('DROP TRIGGER IF EXISTS trg_touch_updated_at ON public.%I', t);
    EXECUTE format('CREATE TRIGGER trg_touch_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at()', t);

    -- الفهرس اللي الـdelta بيقرا منه: شركة + وقت.
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = t AND column_name = 'company_id'
    ) THEN
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (company_id, updated_at)', t || '_company_updated_idx', t);
    ELSE
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (updated_at)', t || '_updated_idx', t);
    END IF;
  END LOOP;
END $$;

-- ٣) حارس: الجداول الخمسة لازم يكون عندها الـtrigger، ولو واحد ناقص المزامنة التفاضلية بترجع
--    لتاريخ الفاتورة في صمت (وتفوت تعديلات). الفحص بيفشل بدل ما يعدّي.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['invoices', 'invoice_items', 'payments', 'expenses', 'rep_advances'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger g
        JOIN pg_class c ON c.oid = g.tgrelid
       WHERE c.relname = t AND g.tgname = 'trg_touch_updated_at'
    ) THEN
      RAISE EXCEPTION 'الجدول % مالهوش trigger بيختم updated_at', t;
    END IF;
  END LOOP;
END $$;
