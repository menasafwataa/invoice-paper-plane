-- 20261219470000_delete_my_data_bypasses_product_guard.sql
--
-- **«حذف بياناتي» كان بيترفض بحارس الصنف الفردي** (١٩ ديسمبر ٢٠٢٦).
--
-- `delete_my_data()` (المسح الشامل بعد تأكيد المالك) بتنفّذ `DELETE FROM products WHERE company_id = cid`،
-- و`guard_product_delete` (BEFORE DELETE) بيرفض أي صنف كميته > ٠ برسالة «الصنف فيه N وحدة — صفّر
-- الكمية». الحارس صح في مكانه (حذف صنف واحد له رصيد خطر)، بس **بيتطبّق في السياق الغلط**: المسح
-- الشامل مش حذف صنف، هو تصفير الشركة كلها بعد تأكيد صريح.
--
-- الحل: قناة صريحة بين الاتنين — `app.company_wipe` جوه المعاملة بس:
--   • `delete_my_data` بتفتحها قبل أول `DELETE` وبتقفلها في الآخر (وفي حالة الخطأ المعاملة كلها
--     بترجع، فالعلامة بترجع معاها لأنها `set_config(..., true)` = محلية للمعاملة).
--   • `guard_product_delete` بتحترمها وتعدّي.
--   • أي حذف صنف عادي (من الشاشة) ما بيفتحش العلامة، فالحارس شغال زي ما هو.
--
-- **النسخة الاحتياطية قبل الحذف** مسؤولية التطبيق (`src/lib/backup.ts` — الشاشة بتطلب نسخة قبل
-- التأكيد)، مش الدالة دي. اللي هنا إن الحارس ما يوقفش الإجراء المؤكَّد.
--
-- **خطوات تحقق:**
--   1) شركة اختبار فيها صنف كميته ١٠ → `delete_my_data()` بتنجح والصنف بيتشال.
--   2) حذف الصنف لوحده من الشاشة (بدون المسح الشامل) → لسه بيترفض بنفس الرسالة.
--   3) شركة تانية على نفس القاعدة → بياناتها ما اتلمستش (الدالة مفلترة بـ`cid`).
--
-- ROLLBACK: أعِد تعريف `guard_product_delete` و`delete_my_data` من
-- `20261219130000_guard_product_delete.sql` و`20261201140000_company_roles.sql` كما هما.

create or replace function public.guard_product_delete()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_qty numeric;
  v_value numeric;
begin
  -- المسح الشامل المؤكَّد بيفتح العلامة دي جوه معاملته بس (١٩ ديسمبر ٢٠٢٦).
  if coalesce(current_setting('app.company_wipe', true), '') = '1' then
    return old;
  end if;
  -- مجموع القيم المطلقة: صنف +٥ في مخزن و−٥ في تاني إجماليه صفر، لكن صفوف المخزون بتتشال بالحذف.
  select coalesce(sum(abs(qty)), 0) into v_qty from public.product_stock where product_id = old.id;
  if v_qty = 0 then v_qty := abs(coalesce(old.qty, 0)); end if;
  if v_qty > 0 then
    v_value := round(v_qty * coalesce(old.cost_price, 0), 2);
    raise exception 'الصنف فيه % وحدة بقيمة % — صفّر الكمية أو وقّفه بدل ما تحذفه',
      round(v_qty, 3), v_value
      using errcode = 'restrict_violation';
  end if;
  return old;
end $$;

create or replace function public.delete_my_data()
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
begin
  if uid is null then raise exception 'not signed in'; end if;
  if cid is null or public.my_role() <> 'owner' then raise exception 'only the owner can delete company data'; end if;
  if exists (select 1 from public.company_members where company_id = cid and user_id <> uid) then
    raise exception 'remove the team members first';
  end if;
  perform pg_advisory_xact_lock(hashtext('invoice_seq:' || cid::text));
  -- **المسح الشامل المؤكَّد بيتخطى حارس الصنف الفردي** (١٩ ديسمبر ٢٠٢٦): الحارس بيمنع حذف صنف
  -- له رصيد، ومش معناه يمنع تصفير الشركة بعد تأكيد المالك. العلامة محلية للمعاملة، وبترجع مع
  -- أي rollback.
  perform set_config('app.company_wipe', '1', true);
  delete from invoice_items where company_id = cid;
  delete from invoices where company_id = cid;
  delete from payments where company_id = cid;
  delete from expenses where company_id = cid;
  delete from products where company_id = cid;
  delete from customers where company_id = cid;
  delete from suppliers where company_id = cid;
  update companies set invoice_counter = 0 where id = cid;
  update app_settings set phone = null, address = null, invoice_footer = null, rep_name = null, rep_phone = null, app_pin_hash = null where user_id = uid;
  perform set_config('app.company_wipe', '0', true);
end;
$$;
