-- Payment method and its reference (cheque number, transfer reference).
-- Safe to run more than once: every statement checks before it changes anything.
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS method text;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS reference text;

COMMENT ON COLUMN public.payments.method IS 'How the money arrived: نقدي / تحويل بنكي / محفظة إلكترونية / شيك.';
COMMENT ON COLUMN public.payments.reference IS 'Cheque number or transfer reference, when the method has one.';
