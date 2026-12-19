-- 20261219510000_drop_create_branch_three_args.sql
--
-- **`create_branch` مكررة بتوقيعين** (١٩ ديسمبر ٢٠٢٦).
--
-- `20261206050000` عرّفت `create_branch(p_name text, p_phone text, p_address text)` (٣ وسائط)،
-- و`20261219113000` عرّفت `create_branch(p_name text, p_phone text, p_address text, p_company_id uuid)`
-- (٤ وسائط) وما شالتش القديمة. النسخة الحالية من التطبيق بتبعت الأربعة فبتشتغل، **لكن أي نداء
-- بالاسم لوحده (أو جهاز فيه نسخة قديمة من التطبيق) بياخد `42725: function public.create_branch(text)
-- is not unique`** — يعني «فرع جديد» بيفشل.
--
-- الإصلاح: نشيل **التوقيع التلاتة بس**، وبعد ما نتأكد إن الأربعة موجود (عشان ما نسيبش الشركة من غير
-- الدالة خالص). كل نداءات التطبيق في `src/lib/scope.ts` بتبعت `p_company_id`، يعني الأربعة.
--
-- خطوات تحقق:
--   1) `select proname, pronargs from pg_proc where proname = 'create_branch';` ⇒ صف واحد بـ٤.
--   2) من الشاشة: «فرع جديد» بينجح، والفرع بيتعمل في الشركة الصح.
--   3) جهاز بنسخة قديمة من التطبيق (تبعت ٣ وسائط) ⇒ النداء بيوصل للتوقيع الأربعة بـ`p_company_id`
--      افتراضي `null` (الدالة بتاخد الشركة من `my_company_id()` في الحالة دي).
--
-- ROLLBACK: أعِد تعريف التوقيع التلاتة من `20261206050000_company_settings_and_create.sql`
-- (السطور اللي فيها `CREATE OR REPLACE FUNCTION public.create_branch(p_name text, p_phone text,
-- p_address text DEFAULT NULL)` ومعاها `REVOKE`/`GRANT` على `create_branch(text, text, text)`).

do $$
declare
  v_four int;
  v_three int;
begin
  select count(*) into v_four
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'create_branch' and p.pronargs = 4;

  if v_four = 0 then
    raise exception 'create_branch(text,text,text,uuid) مش موجودة — مش هشيل التوقيع القديم قبل ما يكون فيه بديل';
  end if;

  select count(*) into v_three
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'create_branch' and p.pronargs = 3;

  if v_three > 0 then
    execute 'drop function public.create_branch(text, text, text)';
  end if;
end $$;
