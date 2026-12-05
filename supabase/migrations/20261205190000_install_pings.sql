-- ============================================================================
-- عدّاد التثبيت (سري) + شاشة إحصائيات للمالك بس
-- ملف واحد، يتشغّل مرة واحدة في Supabase SQL Editor. آمن لو اتشغّل تاني.
--
-- اللي بيتسجل: معرّف جهاز عشوائي + نوع النظام + إصدار البرنامج + آخر مرة فتح.
-- مفيش أي بيانات عميل، ولا أسماء شركات، ولا أرقام تليفونات.
-- الشاشة مش بتظهر لأي حد غيرك: العمود show_install_stats بيتفعّل لشركتك بس،
-- والسياسة بتمنع أي شركة تانية تقرا الجدول أصلاً.
--
-- صف لكل جهاز لكل إصدار: الجهاز اللي عمل تحديث بيظهر تحت الإصدارين، مش الإصدار الأخير بس.
-- ============================================================================

ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS show_install_stats boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.install_pings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL DEFAULT public.my_company_id(),
  device_id text NOT NULL,
  platform text,
  app_version text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

-- النسخة الأولى من الملف كانت بتعمل صف واحد لكل جهاز؛ بنفكّها ونعمل صف لكل (جهاز + إصدار).
DO $$
DECLARE c text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.install_pings'::regclass AND contype = 'u'
  LOOP
    EXECUTE format('ALTER TABLE public.install_pings DROP CONSTRAINT %I', c);
  END LOOP;
END $$;

ALTER TABLE public.install_pings ALTER COLUMN app_version SET DEFAULT '';
UPDATE public.install_pings SET app_version = '' WHERE app_version IS NULL;
ALTER TABLE public.install_pings ALTER COLUMN app_version SET NOT NULL;

ALTER TABLE public.install_pings
  ADD CONSTRAINT install_pings_company_device_version_key UNIQUE (company_id, device_id, app_version);

ALTER TABLE public.install_pings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "install pings insert" ON public.install_pings;
CREATE POLICY "install pings insert" ON public.install_pings FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id());

DROP POLICY IF EXISTS "install pings update" ON public.install_pings;
CREATE POLICY "install pings update" ON public.install_pings FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id())
  WITH CHECK (company_id = public.my_company_id());

-- القراءة لصاحب الشاشة بس: شركة مفعّل لها show_install_stats و المستخدم أدمن فيها.
DROP POLICY IF EXISTS "install pings select" ON public.install_pings;
CREATE POLICY "install pings select" ON public.install_pings FOR SELECT TO authenticated
  USING (
    company_id = public.my_company_id()
    AND public.is_company_admin(company_id)
    AND EXISTS (SELECT 1 FROM public.companies c WHERE c.id = public.my_company_id() AND c.show_install_stats)
  );

GRANT SELECT, INSERT, UPDATE ON public.install_pings TO authenticated;
GRANT ALL ON public.install_pings TO service_role;

CREATE INDEX IF NOT EXISTS install_pings_company ON public.install_pings (company_id, last_seen_at DESC);

-- تفعيل الشاشة لشركتك فقط (أول شركة اتعملت = شركتك). لو عندك أكتر من شركة قولّي وأحددها بالاسم.
UPDATE public.companies
   SET show_install_stats = true
 WHERE id = (SELECT id FROM public.companies ORDER BY created_at ASC LIMIT 1);
