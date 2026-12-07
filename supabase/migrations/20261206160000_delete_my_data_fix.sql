-- إصلاح زر «حذف بياناتي» في التطبيق.
-- شغّل الملف ده مرة واحدة في Supabase → SQL Editor (زي أي ملف SQL تاني).
-- آمن لو اتشغّل أكتر من مرة.
--
-- الملف بيعمل تلات حاجات:
--   1) بيشيل النسخة القديمة من دالة delete_my_data وينشئ نسخة جديدة سليمة،
--      فلو الدالة مش موجودة على قاعدة البيانات أصلاً (يعني الزر عمره ما اشتغل) بتتعمل هنا.
--   2) الترتيب مظبوط: كل الجداول اللي بتشاور على العملاء والأصناف والفواتير بتتمسح قبلهم.
--      وكل جدول بيتأكد الأول إنه موجود، فأي نسخة قاعدة بيانات ناقصة بتشتغل من غير ما تفشل.
--   3) بعد الحذف بيعدّ اللي فضل ويتأكد إنه صفر. لو حاجة مانزلتش بيطلّع خطأ باسمها
--      بدل ما يقول «تم» وهو مسح نص البيانات.
--
-- ملاحظات مهمة:
--   • الحذف لصاحب الحساب (owner) بس — نفس شرط النسخة القديمة.
--   • مش محتاج رقم سري (PIN). الـ PIN بيتشال مع باقي الإعدادات بعد الحذف الناجح.
--   • الحذف بيمسح بيانات الشركة، ومش بيمسح حسابك ولا أعضاء الفريق ولا أكواد الدعوة.
--
-- في آخر الملف تقرير بيقولك حالة قاعدة البيانات دلوقتي (بيتعرض في نفس الشاشة).

-- ---------------------------------------------------------------------------
-- 1) الدالة نفسها
-- ---------------------------------------------------------------------------
drop function if exists public.delete_my_data();

create or replace function public.delete_my_data()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_role text;
  v_members int;
  t text;
  n bigint;
  total bigint := 0;
  pass int;
  out jsonb := '{}'::jsonb;
  v_done text[] := array[]::text[];
  v_tables text[] := array[
    -- الأبناء قبل الآباء
    'import_staging',
    'invoice_saves',
    'invoice_items',
    'invoices',
    'payments',
    'expenses',
    'quotations',
    'customer_visits',
    'member_targets',
    'rep_advances',
    'cheques',
    'orders',
    'wanted_items',
    'price_list_prices',
    'price_lists',
    'stock_transfers',
    'promotions',
    'product_stock',
    'products',
    'product_categories',
    'customers',
    'suppliers',
    'warehouses',
    'notifications',
    'activation_requests',
    'activity_log',
    'install_pings',
    'user_active_session'
  ];
begin
  if uid is null then raise exception 'مش مسجل دخول — اعمل تسجيل خروج ودخول وحاول تاني'; end if;
  if cid is null then raise exception 'مفيش شركة مربوطة بالحساب ده'; end if;

  select m.role into v_role from public.company_members m
   where m.company_id = cid and m.user_id = uid;
  if v_role is distinct from 'owner' then
    raise exception 'الحذف متاح لصاحب الحساب (owner) بس، وصلاحيتك الحالية: %', coalesce(v_role, 'مش عضو');
  end if;

  select count(*) into v_members from public.company_members
   where company_id = cid and user_id <> uid;

  perform pg_advisory_xact_lock(hashtext('invoice_seq:' || cid::text));

  -- دورتين: لو جدول ابن مش في القايمة عطّل جدول أب، الدورة التانية بتحاول تاني
  -- بعد ما باقي الجداول نزلت.
  for pass in 1..2 loop
    foreach t in array v_tables loop
      continue when t = any(v_done);
      continue when to_regclass('public.' || t) is null;
      begin
        if exists (select 1 from information_schema.columns c
                    where c.table_schema = 'public' and c.table_name = t and c.column_name = 'company_id') then
          execute format('delete from public.%I where company_id = $1', t) using cid;
        elsif exists (select 1 from information_schema.columns c
                       where c.table_schema = 'public' and c.table_name = t and c.column_name = 'user_id') then
          execute format('delete from public.%I where user_id = $1', t) using uid;
        else
          continue;
        end if;
        get diagnostics n = row_count;
        out := out || jsonb_build_object(t, n);
        total := total + n;
        v_done := v_done || t;
      exception when others then
        if pass = 2 then
          out := out || jsonb_build_object(t, 'خطأ: ' || sqlerrm);
        end if;
      end;
    end loop;
  end loop;

  -- عدّاد الفواتير يرجع من الأول، والإعدادات الشخصية تتفضى (الصف نفسه بيفضل).
  begin
    update public.companies set invoice_counter = 0 where id = cid;
  exception when others then null;
  end;

  begin
    update public.app_settings s set
      phone = null, address = null, invoice_footer = null,
      rep_name = null, rep_phone = null, app_pin_hash = null
    where s.user_id = uid;
  exception when others then
    null;
  end;

  -- التحقق: لو حاجة من الأساسيات فضلت، بنقولها بالاسم بدل ما نسيبها نص مسوحة.
  if exists (select 1 from public.invoices   where company_id = cid)
     or exists (select 1 from public.invoice_items where company_id = cid)
     or exists (select 1 from public.customers  where company_id = cid)
     or exists (select 1 from public.suppliers  where company_id = cid)
     or exists (select 1 from public.products   where company_id = cid) then
    raise exception 'لم يتم مسح كل البيانات — التفاصيل: %', out::text;
  end if;

  out := out || jsonb_build_object('total', total);
  out := out || jsonb_build_object('other_members_kept', v_members);
  return out;
end;
$$;

revoke all on function public.delete_my_data() from public, anon;
grant execute on function public.delete_my_data() to authenticated;

-- ---------------------------------------------------------------------------
-- 2) تقرير الحالة (قراءة فقط، مابيمسحش حاجة)
-- ---------------------------------------------------------------------------
drop function if exists public.delete_my_data_check();

create or replace function public.delete_my_data_check()
returns table (item text, value text)
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  cid uuid;
  r text;
  t text;
  n bigint;
  missing text := '';
  v_tables text[] := array[
    'companies','company_members','customers','suppliers','products','invoices','invoice_items',
    'payments','expenses','app_settings','quotations','customer_visits','member_targets',
    'rep_advances','cheques','price_lists','price_list_prices','stock_transfers','warehouses',
    'product_stock','product_categories','promotions','notifications','activity_log',
    'invoice_saves','import_staging','activation_requests','install_pings','user_active_session'
  ];
begin
  select m.company_id, m.role into cid, r from public.company_members m
   where m.user_id = uid order by m.company_id limit 1;

  foreach t in array v_tables loop
    if to_regclass('public.' || t) is null then
      missing := missing || case when missing = '' then '' else '، ' end || t;
    end if;
  end loop;

  item := 'الحساب';                       value := coalesce(uid::text, 'مش مسجل دخول'); return next;
  item := 'الشركة';                       value := coalesce(cid::text, 'مفيش'); return next;
  item := 'صلاحيتك';                      value := coalesce(r, 'مش عضو'); return next;
  item := 'نسخة دالة الحذف';               value := coalesce(pg_get_function_result('public.delete_my_data()'::regprocedure), 'مش موجودة'); return next;
  item := 'أعضاء تانيين في الشركة';        value := (select count(*)::text from public.company_members where company_id = cid and user_id <> uid); return next;
  item := 'جداول ناقصة';                  value := coalesce(nullif(missing, ''), 'لا شيء — كل الجداول موجودة'); return next;

  if to_regclass('public.invoices') is not null then
    execute format('select count(*) from public.invoices where company_id = $1') into n using cid;
    item := 'عدد الفواتير'; value := coalesce(n::text, '0'); return next;
  end if;
  if to_regclass('public.invoice_items') is not null then
    execute format('select count(*) from public.invoice_items where company_id = $1') into n using cid;
    item := 'عدد بنود الفواتير'; value := coalesce(n::text, '0'); return next;
  end if;
  if to_regclass('public.customers') is not null then
    execute format('select count(*) from public.customers where company_id = $1') into n using cid;
    item := 'عدد العملاء'; value := coalesce(n::text, '0'); return next;
  end if;
  if to_regclass('public.products') is not null then
    execute format('select count(*) from public.products where company_id = $1') into n using cid;
    item := 'عدد الأصناف'; value := coalesce(n::text, '0'); return next;
  end if;
  return;
exception when others then
  item := 'تعذر قراءة التقرير'; value := sqlerrm; return next;
  return;
end;
$$;

revoke all on function public.delete_my_data_check() from public, anon;
grant execute on function public.delete_my_data_check() to authenticated;

-- التقرير
select * from public.delete_my_data_check();
