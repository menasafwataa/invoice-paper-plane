-- 20261219112000_install_stats_on_everywhere.sql
-- ١٨ ديسمبر ٢٠٢٦ — عدّاد الأجهزة كان **مقفول افتراضيًا**، وبيتفعّل لأول شركة بس.
--
-- `20261205190000_install_pings.sql` حطّت `show_install_stats` افتراضي `false` وفعّلته لشركة
-- واحدة. فأي شركة تانية: السياسة بترفض القراءة، الشاشة تقرا `[]`، وتقول **«لسه مفيش أجهزة
-- مسجّلة»** — والجهاز بيسجّل فعلًا. مينا عايز يعرف كام واحد نزّل البرنامج (قرار ١٨ ديسمبر ٢٠٢٦).
--
-- العدّاد بيفضل **صاحب الحساب بس** (P38 ما اتغيّرش)، والصفوف فيها معرّف جهاز مش بيانات شخصية.
ALTER TABLE public.companies ALTER COLUMN show_install_stats SET DEFAULT true;
UPDATE public.companies SET show_install_stats = true WHERE show_install_stats IS DISTINCT FROM true;
