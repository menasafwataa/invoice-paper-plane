-- 20261225140000_backup_key_on_server.sql
--
-- **مفتاح «النسخ الاحتياطي والاستعادة» يحكم على السيرفر** (٢٥ ديسمبر ٢٠٢٦).
--
-- كان المفتاح بيلوّن: دوال الاسترجاع الخمسة بتشترط `is_company_admin` بس، فالمالك لو قفل «النسخ
-- الاحتياطي» على مدير بقصد، المدير لسه يقدر يرجّع نسخة على الشركة كلها — وده أخطر مفتاح في القايمة.
--
-- الحقن هنا **مش** «admin AND can»: الشرط بيرمي استثناء، فلازم يبقى «not admin OR not can»:
--   (not public.is_company_admin(cid) or not public.can('backup'))
-- لو حطينا AND، مدير عنده admin وcan=false هيعدّي — عكس المطلوب.
--
-- الدوال (آخر تعريف لكل واحدة):
--   restore_backup        20261219400000:26
--   restore_backup_v2     20261219410000:29
--   restore_extra_v2      20261220130000:91
--   commit_legacy_import  20261219430000:34
--   commit_legacy_chunk   20261219440000:26
--
-- ROLLBACK: أعِد تعريف الخمسة من ميجريشناتهم الأصلية.

do $$
declare
  f text;
  v_src text; v_new text;
begin
  foreach f in array array['restore_backup','restore_backup_v2','restore_extra_v2','commit_legacy_import','commit_legacy_chunk']
  loop
    select pg_get_functiondef(p.oid) into v_src
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = f
     order by p.oid desc limit 1;
    if v_src is null then raise exception 'الدالة % مش موجودة — الحارس ما اتحطّش', f; end if;
    if v_src ilike '%can(''backup'')%' then raise notice '% عنده الحارس خلاص', f; continue; end if;

    v_new := regexp_replace(v_src,
      'not\s+(public\.)?is_company_admin\(\s*(\w+)\s*\)',
      '(not public.is_company_admin(\2) or not public.can(''backup''))',
      'gi');

    if v_new = v_src then raise exception 'مفيش فحص is_company_admin في % — وقفت', f; end if;
    -- الحارس لازم يكون في **كود**، مش في كومنت جوّه الجسم
    if v_new !~* 'is_company_admin\([a-z_]+\)\s+or\s+not\s+public\.can\(''backup''\)' then
      raise exception 'الحارس ما اتحطّش في كود % — وقفت', f;
    end if;
    execute v_new;
  end loop;
end $$;

-- تحقق نهائي: الخمسة كلهم فيهم الحارس في كود
do $$
declare
  f text;
  v_src text;
begin
  foreach f in array array['restore_backup','restore_backup_v2','restore_extra_v2','commit_legacy_import','commit_legacy_chunk']
  loop
    select pg_get_functiondef(p.oid) into v_src
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = f order by p.oid desc limit 1;
    if v_src is null or v_src !~* 'is_company_admin\([a-z_]+\)\s+or\s+not\s+public\.can\(''backup''\)' then
      raise exception 'الحارس مش في % — الميجريشن فشل', f;
    end if;
  end loop;
end $$;
