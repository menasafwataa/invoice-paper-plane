-- لوجو الشركة: واحد لكل شركة، مش لكل حساب.
--
-- ليه: الشعار كان متخزن في app_settings، وده صف لكل مستخدم. يعني صاحب الحساب يحط الشعار، والمندوب
-- يطبع من موبايله في الشارع من غير شعار — وهو عايز الشعار على كل ورقة من أي موبايل.
--
-- القراءة مفتوحة لأي عضو في الشركة (نفس سياسة companies الموجودة)، والكتابة لصاحب الحساب أو المدير
-- بس (is_company_admin)، فالمناديب بيطبعوه ومش بيقدروا يغيّروه.
--
-- شغّل الملف مرة واحدة في محرر SQL. آمن لو اتشغّل تاني.

alter table public.companies add column if not exists logo_path text;

comment on column public.companies.logo_path is
  'Company logo path in the branding bucket: printed on every invoice, voucher, report and thermal receipt, for every user in the company.';

-- الشعار اللي اتحفظ قبل كده على حساب واحد بينتقل للشركة (الأولوية لصاحب الحساب).
update public.companies c
   set logo_path = src.logo_path
  from (
        select distinct on (m.company_id) m.company_id, s.logo_path
          from public.app_settings s
          join public.company_members m on m.user_id = s.user_id
         where coalesce(s.logo_path, '') <> ''
         order by m.company_id, (m.role = 'owner') desc, s.logo_path
       ) src
 where c.id = src.company_id
   and coalesce(c.logo_path, '') = '';

-- للتأكد بعد التشغيل: لازم يبان الشعار على الشركة.
select c.id, c.name, c.logo_path from public.companies c order by c.created_at limit 5;
