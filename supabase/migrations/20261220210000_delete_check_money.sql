-- فلوس الحذف: مجموع كل عمود فلوس في الشركة، عشان بوابة «حذف بياناتي» تقارن أرقام مش أعداد.
--
-- المشكلة (٢٠ ديسمبر ٢٠٢٦): `backupBeforeDelete` كان بيقارن **عدد الصفوف** اللي في ملف النسخة
-- بالعدد اللي الشاشة عرضته. ملف فيه نفس عدد الفواتير بمبالغ مختلفة (أو أرصدة افتتاحية مصفّرة) كان
-- بيعدّي البوابة، والحذف مفيش رجوع فيه.
--
-- الدالة دي بتقرا نفس أعمدة `MONEY_COLUMNS` في `src/lib/backup-numbers.ts` من القاعدة، والسطور
-- بترجع بمفتاح `الجدول.العمود` — نفس شكل أرقام الملف، فالمقارنة سطر واحد على العميل.
--
-- قراءة بس: مفيش أي كتابة، وآمنة لو اتشغلت أكتر من مرة. لو الدالة مش موجودة (ميجريشن ما اتنفذش)
-- العميل بيرجع لمقارنة الأعداد ويقول إن التحقق بالأرقام مش متاح.

create or replace function public.delete_my_data_money()
returns table (k text, total numeric)
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  cid uuid := public.my_company_id();
  v_tables text[] := array[
    'invoices','invoices','invoices','invoices',
    'invoice_items','invoice_items','invoice_items',
    'customers','customers','suppliers',
    'products','products','products',
    'payments','expenses','quotations'
  ];
  v_cols text[] := array[
    'total','paid_amount','subtotal','discount',
    'total','price','unit_cost',
    'opening_balance','credit_limit','opening_balance',
    'qty','cost_price','sale_price',
    'amount','amount','total'
  ];
  i integer;
  s numeric;
begin
  if cid is null then
    return;
  end if;
  for i in 1 .. array_length(v_tables, 1) loop
    -- جدول أو عمود مش موجود على الحساب ده: بيتخطى بدل ما الدالة كلها تفشل.
    continue when to_regclass('public.' || v_tables[i]) is null;
    continue when not exists (
      select 1 from information_schema.columns c
       where c.table_schema = 'public' and c.table_name = v_tables[i] and c.column_name = v_cols[i]
    );
    execute format('select coalesce(sum(%I), 0) from public.%I where company_id = $1', v_cols[i], v_tables[i])
      into s using cid;
    k := v_tables[i] || '.' || v_cols[i];
    total := round(coalesce(s, 0), 2);
    return next;
  end loop;
exception when others then
  -- أي عطل: مفيش أرقام ناقصة تتقال على إنها الحقيقة.
  k := 'تعذر قراءة الأرقام';
  total := null;
  return next;
end;
$$;

revoke all on function public.delete_my_data_money() from public, anon;
grant execute on function public.delete_my_data_money() to authenticated;

select * from public.delete_my_data_money();
