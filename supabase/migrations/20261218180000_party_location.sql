-- بند ٤: لوكيشن العميل والمورد.
--
-- `lat`/`lng` **nullable**: الطرف اللي مالوش لوكيشن ما بيظهرش على الخريطة، وما بنخترعش إحداثيات.
-- الدقة `numeric(9,6)` بتكفي لعنوان شارع (٦ أرقام عشرية ≈ ١١ سم).
--
-- **مفيش RLS جديد**: الجدولين عليهم سياسات الشركة خلاص، واللوكيشن جزء من صف الطرف.
-- آمنة تتشغّل أكتر من مرة.

ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS lat numeric(9,6);
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS lng numeric(9,6);
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS address text;

ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS lat numeric(9,6);
ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS lng numeric(9,6);
ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS address text;

-- حدود الكرة الأرضية: قيمة غلط واحدة (خط طول ٣٠٠) بتخرّب الخريطة كلها.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_lat_check') THEN
    ALTER TABLE public.customers ADD CONSTRAINT customers_lat_check CHECK (lat IS NULL OR (lat >= -90 AND lat <= 90));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customers_lng_check') THEN
    ALTER TABLE public.customers ADD CONSTRAINT customers_lng_check CHECK (lng IS NULL OR (lng >= -180 AND lng <= 180));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'suppliers_lat_check') THEN
    ALTER TABLE public.suppliers ADD CONSTRAINT suppliers_lat_check CHECK (lat IS NULL OR (lat >= -90 AND lat <= 90));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'suppliers_lng_check') THEN
    ALTER TABLE public.suppliers ADD CONSTRAINT suppliers_lng_check CHECK (lng IS NULL OR (lng >= -180 AND lng <= 180));
  END IF;
END $$;
