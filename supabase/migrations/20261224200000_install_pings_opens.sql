-- **عدّاد الأجهزة: أول فتح وعدد الفتحات** (مينا، ٢٣–٢٤ ديسمبر ٢٠٢٦).
--
-- الجدول كان فيه صف لكل (جهاز + إصدار) وفيه `last_seen_at` بس. الشاشة كانت بتقول «كام جهاز» و«آخر
-- فتح» — مش «الجهاز ده فتح كام مرة، وأول مرة فتح إمتى». العمودين دول بيضيفوا الرقمين من غير ما
-- يلمسوا أي صف موجود: `first_open_at` بيتملى من `created_at` (أول مرة الجهاز ظهر) و`opens` بتبدأ ١.
--
-- الرقم بيتزوّد في `record_install_ping` — نفس الدالة اللي البرنامج بيناديها في كل فتح، فمفيش طلب
-- زيادة ومفيش عمود بيتكتب من العميل.

ALTER TABLE public.install_pings ADD COLUMN IF NOT EXISTS first_open_at timestamptz;
ALTER TABLE public.install_pings ADD COLUMN IF NOT EXISTS opens integer;

UPDATE public.install_pings
   SET first_open_at = COALESCE(first_open_at, created_at, last_seen_at, now())
 WHERE first_open_at IS NULL;

UPDATE public.install_pings SET opens = 1 WHERE opens IS NULL OR opens < 1;

ALTER TABLE public.install_pings ALTER COLUMN first_open_at SET DEFAULT now();
ALTER TABLE public.install_pings ALTER COLUMN opens SET DEFAULT 1;
ALTER TABLE public.install_pings ALTER COLUMN first_open_at SET NOT NULL;
ALTER TABLE public.install_pings ALTER COLUMN opens SET NOT NULL;

-- نفس توقيع الدالة اللي البرنامج بيناديها (٣ باراميترز، والشركة بتتقرا جوّاها من `my_company_id()`).
CREATE OR REPLACE FUNCTION public.record_install_ping(p_device_id text, p_platform text, p_app_version text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cid uuid := public.my_company_id();
BEGIN
  IF cid IS NULL OR p_device_id IS NULL OR length(btrim(p_device_id)) = 0 THEN
    RETURN;
  END IF;
  INSERT INTO public.install_pings (company_id, device_id, platform, app_version, first_open_at, last_seen_at, opens)
  VALUES (cid, p_device_id, p_platform, COALESCE(p_app_version, ''), now(), now(), 1)
  ON CONFLICT (company_id, device_id, app_version) DO UPDATE
    SET last_seen_at = now(),
        -- العدّاد بيزيد مرة في كل فتح، و`first_open_at` ما بيتغيّرش أبداً بعد أول صف.
        opens = public.install_pings.opens + 1,
        platform = COALESCE(EXCLUDED.platform, public.install_pings.platform);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.record_install_ping(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_install_ping(text, text, text) TO authenticated;

-- حارس: العمودين موجودين، والدالة بتزوّد العدد وبتحافظ على أول فتح.
DO $$
DECLARE v_src text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'install_pings' AND column_name = 'first_open_at') THEN
    RAISE EXCEPTION 'install_pings ناقص first_open_at';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'install_pings' AND column_name = 'opens') THEN
    RAISE EXCEPTION 'install_pings ناقص opens';
  END IF;
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'record_install_ping';
  IF v_src IS NULL THEN RAISE EXCEPTION 'record_install_ping مش موجودة'; END IF;
  IF position('opens + 1' in v_src) = 0 THEN RAISE EXCEPTION 'record_install_ping مش بتزوّد عدد الفتحات'; END IF;
END $$;
