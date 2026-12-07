-- ---------------------------------------------------------------------------
-- تقرير الحذف: قراءة فقط. مابيمسحش ومابيعدلش أي حاجة.
-- نفس شكل المخرجات القديم (item, value) وبنفس أسماء السطور العربية،
-- فشاشة التأكيد بتقرأ الأرقام الحقيقية من هنا قبل ما تمسح.
--
-- security invoker: بيقرأ بصلاحية اللي بيسأل وبيخضع لسياسات الشركة زي أي شاشة،
-- فمش بيدّي حد أرقام مش من حقه يشوفها.
-- بدون SQL ديناميكي: كل استعلام مكتوب بالكامل، مفيش نص بيتكوّن وقت التنفيذ.
-- ---------------------------------------------------------------------------
drop function if exists public.delete_my_data_check();

create or replace function public.delete_my_data_check()
returns table (item text, value text)
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  cid uuid;
  r text;
  missing text := '';
  -- الجداول اللي الشاشة بتعدّها. لو واحد منها مش موجود على الحساب مابنحسبش
  -- ولا رقم، عشان ما نعرضش «صفر» وهو مش صفر، ولا رقم ناقص على إنه الحقيقة.
  v_counted text[] := array[
    'invoices','invoice_items','customers','suppliers','products',
    'payments','expenses','quotations','customer_visits'
  ];
  t text;
begin
  select m.company_id, m.role into cid, r
    from public.company_members m
   where m.user_id = uid
   order by m.company_id
   limit 1;

  foreach t in array v_counted loop
    if to_regclass('public.' || t) is null then
      missing := missing || case when missing = '' then '' else '، ' end || t;
    end if;
  end loop;

  item := 'الحساب';
  value := coalesce(uid::text, 'مش مسجل دخول');
  return next;

  item := 'الشركة';
  value := coalesce(cid::text, 'مفيش');
  return next;

  item := 'صلاحيتك';
  value := coalesce(r, 'مش عضو');
  return next;

  item := 'نسخة دالة الحذف';
  value := coalesce(pg_get_function_result('public.delete_my_data()'::regprocedure), 'مش موجودة');
  return next;

  item := 'أعضاء تانيين في الشركة';
  value := (select count(*)::text from public.company_members where company_id = cid and user_id <> uid);
  return next;

  item := 'جداول ناقصة';
  value := coalesce(nullif(missing, ''), 'لا شيء — كل الجداول موجودة');
  return next;

  if missing <> '' then
    return;
  end if;

  -- invoices
  begin
    item := 'عدد الفواتير';
    value := (select count(*)::text from public.invoices where company_id = cid);
    return next;
  exception when undefined_column then
    -- جدول قديم من غير company_id: سياسات الشركة هي اللي بتحصر الصفوف.
    item := 'عدد الفواتير';
    value := (select count(*)::text from public.invoices);
    return next;
  end;
  -- invoice_items
  begin
    item := 'عدد بنود الفواتير';
    value := (select count(*)::text from public.invoice_items where company_id = cid);
    return next;
  exception when undefined_column then
    -- جدول قديم من غير company_id: سياسات الشركة هي اللي بتحصر الصفوف.
    item := 'عدد بنود الفواتير';
    value := (select count(*)::text from public.invoice_items);
    return next;
  end;
  -- customers
  begin
    item := 'عدد العملاء';
    value := (select count(*)::text from public.customers where company_id = cid);
    return next;
  exception when undefined_column then
    -- جدول قديم من غير company_id: سياسات الشركة هي اللي بتحصر الصفوف.
    item := 'عدد العملاء';
    value := (select count(*)::text from public.customers);
    return next;
  end;
  -- suppliers
  begin
    item := 'عدد الموردين';
    value := (select count(*)::text from public.suppliers where company_id = cid);
    return next;
  exception when undefined_column then
    -- جدول قديم من غير company_id: سياسات الشركة هي اللي بتحصر الصفوف.
    item := 'عدد الموردين';
    value := (select count(*)::text from public.suppliers);
    return next;
  end;
  -- products
  begin
    item := 'عدد الأصناف';
    value := (select count(*)::text from public.products where company_id = cid);
    return next;
  exception when undefined_column then
    -- جدول قديم من غير company_id: سياسات الشركة هي اللي بتحصر الصفوف.
    item := 'عدد الأصناف';
    value := (select count(*)::text from public.products);
    return next;
  end;
  -- payments
  begin
    item := 'عدد المدفوعات';
    value := (select count(*)::text from public.payments where company_id = cid);
    return next;
  exception when undefined_column then
    -- جدول قديم من غير company_id: سياسات الشركة هي اللي بتحصر الصفوف.
    item := 'عدد المدفوعات';
    value := (select count(*)::text from public.payments);
    return next;
  end;
  -- expenses
  begin
    item := 'عدد المصروفات';
    value := (select count(*)::text from public.expenses where company_id = cid);
    return next;
  exception when undefined_column then
    -- جدول قديم من غير company_id: سياسات الشركة هي اللي بتحصر الصفوف.
    item := 'عدد المصروفات';
    value := (select count(*)::text from public.expenses);
    return next;
  end;
  -- quotations
  begin
    item := 'عدد عروض الأسعار';
    value := (select count(*)::text from public.quotations where company_id = cid);
    return next;
  exception when undefined_column then
    -- جدول قديم من غير company_id: سياسات الشركة هي اللي بتحصر الصفوف.
    item := 'عدد عروض الأسعار';
    value := (select count(*)::text from public.quotations);
    return next;
  end;
  -- customer_visits
  begin
    item := 'عدد الزيارات';
    value := (select count(*)::text from public.customer_visits where company_id = cid);
    return next;
  exception when undefined_column then
    -- جدول قديم من غير company_id: سياسات الشركة هي اللي بتحصر الصفوف.
    item := 'عدد الزيارات';
    value := (select count(*)::text from public.customer_visits);
    return next;
  end;

  return;
exception when others then
  -- أي عطل في القراءة بيوصل للشاشة كنص، ومابنعرضش أرقام ناقصة على إنها الحقيقة.
  item := 'تعذر قراءة التقرير';
  value := sqlerrm;
  return next;
  return;
end;
$$;

revoke all on function public.delete_my_data_check() from public, anon;
grant execute on function public.delete_my_data_check() to authenticated;

-- التقرير
select * from public.delete_my_data_check();
