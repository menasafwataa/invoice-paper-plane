-- 20261225110000_restore_flag.sql
--
-- **علامة «إحنا في استرجاع»** (٢٥ ديسمبر ٢٠٢٦).
--
-- المشكلة: تريجر `_notify_on_invoice` بيكتب تنبيهات على كل فاتورة. الاسترجاع بيدخل فواتير قديمة
-- بالآلاف، فكل فاتورة فوق الحد أو بخصم مرتفع بتولّد تنبيه جديد — يعني المستخدم يفتح البرنامج بعد
-- استرجاع نسخة يلاقي مئات التنبيهات عن فواتير من سنتين.
--
-- الحل: دوال الاسترجاع بتحط علامة في الـsession (`app.restoring`)، والتريجر بيسألها وبيخرج.
-- العلامة `true` = محلية للـtransaction: كل نداء استرجاع بيحمي صفوفه هو، وبترجع لوحدها بعد الـcommit.
-- **مفيش سطر 'off'**: حقنه بالـregexp في آخر الدالة خطر (بيتقفل على `return` أو `exception`)،
-- والأمان هنا من حدود الـtransaction.
--
-- الاسترجاع مقسّم على نداءات كتير (`backup.ts` بينادي `restore_backup_v2` مرة لكل خطوة، وكل نداء
-- transaction لوحده)، فالعلم لازم يتحط **جوّه كل دالة**، مش في العميل ولا مرة واحدة قبل اللوب.
--
-- ROLLBACK: أعِد تعريف الدوال الأربعة من ميجريشناتها الأصلية (20261219400000 · 20261219410000 ·
-- 20261219430000 · 20261219440000)، وأعِد تعريف `_notify_on_invoice` من 20261219460000.

-- ١) العلامة في دوال الاسترجاع
do $$
declare
  f text;
  v_src text; v_new text;
begin
  foreach f in array array['restore_backup','restore_backup_v2','commit_legacy_import','commit_legacy_chunk']
  loop
    select pg_get_functiondef(p.oid) into v_src
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = f
     order by p.oid desc limit 1;
    if v_src is null then raise exception 'الدالة % مش موجودة — العلامة ما اتحطّتش', f; end if;
    if v_src ilike '%app.restoring%' then raise notice '% عليها العلامة خلاص', f; continue; end if;
    v_new := regexp_replace(
      v_src,
      '(AS\s+\$function\$\s*(?:DECLARE.*?)?BEGIN\s)',
      E'\\1\n  perform set_config(''app.restoring'', ''on'', true);\n',
      'is'
    );
    if v_new = v_src then raise exception 'الحقن ما طابقش في % — وقفت', f; end if;
    if v_new not ilike '%app.restoring%' then raise exception 'العلامة ما اتحطّتش في %', f; end if;
    execute v_new;
  end loop;
end $$;

-- ٢) التريجر بيسأل عن العلامة (لو ميجريشن التنبيهات لسه ما اشتغلش، السطر ده بيحطها)
do $$
declare
  v_src text; v_new text;
begin
  select pg_get_functiondef(p.oid) into v_src
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = '_notify_on_invoice'
   order by p.oid desc limit 1;
  if v_src is null then
    raise exception '_notify_on_invoice مش موجودة — علامة مش مربوطة بتريجر = علامة مش موجودة';
  end if;
  if v_src ilike '%app.restoring%' then
    raise notice '_notify_on_invoice بيسأل عن العلامة خلاص';
  else
    v_new := regexp_replace(
      v_src,
      '(AS\s+\$function\$\s*(?:DECLARE.*?)?BEGIN\s)',
      E'\\1\n  if coalesce(current_setting(''app.restoring'', true), '''') = ''on'' then return new; end if;\n',
      'is'
    );
    if v_new = v_src then raise exception 'حقن العلامة في _notify_on_invoice ما طابقش — وقفت'; end if;
    execute v_new;
  end if;
end $$;

-- ٣) التحقق النهائي: العلامة في الأربعة **وفي التريجر**، وإلا الميجريشن كله بيفشل.
--    (`notice` بيضيع في اللوج — وده بالظبط اللي خلّى حارس party_aging يعدّي وهو مش شغال.)
do $$
declare
  f text;
  v_src text;
begin
  foreach f in array array['restore_backup','restore_backup_v2','commit_legacy_import','commit_legacy_chunk','_notify_on_invoice']
  loop
    select pg_get_functiondef(p.oid) into v_src
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = f order by p.oid desc limit 1;
    if v_src is null then raise exception 'الدالة % مش موجودة بعد الحقن', f; end if;
    if v_src not ilike '%app.restoring%' then raise exception 'العلامة مش في % — الميجريشن فشل', f; end if;
  end loop;
end $$;
