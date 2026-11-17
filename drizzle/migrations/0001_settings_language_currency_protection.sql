ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'ar',
  ADD COLUMN IF NOT EXISTS currency_code text,
  ADD COLUMN IF NOT EXISTS lock_timeout_minutes integer NOT NULL DEFAULT -1,
  ADD COLUMN IF NOT EXISTS pin_for_delete boolean NOT NULL DEFAULT false;
UPDATE public.app_settings SET currency_code = 'EGP' WHERE currency_code IS NULL AND currency = 'ج.م';