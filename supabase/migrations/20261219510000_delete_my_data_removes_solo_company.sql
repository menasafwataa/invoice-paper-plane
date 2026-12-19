-- 20261219510000_delete_my_data_removes_solo_company.sql
--
-- **«حذف بياناتي» بتشيل الشركة كمان لو المالك لوحده فيها** (قرار مينا، ١٩ ديسمبر ٢٠٢٦).
--
-- قبل كده الدالة بتفضّي بيانات الشركة وبتسيب صف الشركة والعضوية والإعدادات — يعني «حذف بياناتي»
-- بيسيب حساب وعضوية شركة فاضية، والمستخدم يفتح يلاقي شركة موجودة بأرقام صفر.
--
-- القاعدة:
--   • **مالك لوحده** في الشركة ⇒ تتمسح الشركة كلها: العضوية · `user_scope` · صلاحيات المستخدمين
--     وصلاحيات الأدوار · `app_settings` · صف `companies` (والباقي بيتشال بالـCASCADE — كل مفاتيح
--     `companies` في المشروع `ON DELETE CASCADE`).
--   • **فيه عضو تاني** ⇒ الدالة بترفض زي ما هي (`remove the team members first`) — شغل العضو التاني
--     مش ملك اللي بيمسح.
--
-- الدالة بقت `SECURITY DEFINER` (كانت invoker) لأن `authenticated` معاه `SELECT, UPDATE` على
-- `companies` ومش معاه `DELETE`. الأمان متطابق: الشركة والمستخدم جايين من الـJWT
-- (`my_company_id()` و`auth.uid()`)، وفيه فحص `my_role() = 'owner'` في الأول، وكل حذف مقيّد بـ`cid`.
--
-- ROLLBACK: أعِد تعريف `delete_my_data` من `20261219470000_delete_my_data_bypasses_product_guard.sql`
-- كما هي (invoker، ومن غير مسح الشركة).
--
-- خطوات تحقق (على PG):
--   ١) مالك لوحده: `select delete_my_data();` ⇒ صفر صفوف في `companies` و`company_members` و
--      `user_scope` و`app_settings` لنفس المستخدم.
--   ٢) مالك وعضو تاني: الدالة بترفض، والشركة وبياناتها زي ما هي.
--   ٣) مندوب: الدالة بترفض (`only the owner can delete company data`).

create or replace function public.delete_my_data()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_others integer;
begin
  if uid is null then raise exception 'not signed in'; end if;
  if cid is null or public.my_role() <> 'owner' then raise exception 'only the owner can delete company data'; end if;
  select count(*) into v_others from public.company_members where company_id = cid and user_id <> uid;
  if v_others > 0 then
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
  -- **المالك لوحده: الشركة كلها بتتمسح** (١٩ ديسمبر ٢٠٢٦). لو فيه عضو تاني كنا وقفنا فوق، فالسطر
  -- ده بيشتغل في حالة واحدة بس: مفيش حد تاني في الشركة.
  delete from public.user_permissions where company_id = cid;
  delete from public.role_permissions where company_id = cid;
  delete from public.user_scope where company_id = cid;
  delete from public.company_members where company_id = cid;
  delete from public.app_settings where user_id = uid;
  delete from public.companies where id = cid;
  perform set_config('app.company_wipe', '0', true);
end;
$$;

revoke all on function public.delete_my_data() from public, anon;
grant execute on function public.delete_my_data() to authenticated;
