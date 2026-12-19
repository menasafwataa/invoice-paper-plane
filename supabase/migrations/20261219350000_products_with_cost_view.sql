-- 20261219350000_products_with_cost_view.sql
--
-- **ثغرة صلاحيات: أسعار الشراء مكشوفة لأي مندوب في نفس الشركة (١٩ ديسمبر ٢٠٢٦).**
--
-- صلاحية `purchase_cost` بتتنفذ في التطبيق بس (`data.ts` بيشيل `cost_price` من أعمدة القراءة)،
-- وسياسة `products` للقراءة في القاعدة `company_id = my_company_id()` بلا أي `REVOKE` على مستوى
-- العمود. يعني أي مندوب عنده توكن يقدر يقرا `products.cost_price` من الـAPI مباشرة — التكلفة
-- والربح مكشوفين.
--
-- الخطوة (أ) من ٣: **view للمالك والمدير** بس، `security definer` (الافتراضي في الـview: صاحبها هو
-- من ينفّذها) مع `search_path` مثبّت وفحص الدور جوه. **مفيش أي لمس لسياسات RLS ولا للعمود في
-- الميجريشن ده** — الـ`REVOKE` على العمود هو الخطوة (ج) وبعد تحويل الدوال (ب).
--
-- ROLLBACK (لو احتاجنا نرجع):
--   drop view if exists public.products_with_cost;
-- مفيش أي تغيير تاني في القاعدة، فالرجوع سطر واحد.

create or replace view public.products_with_cost
  with (security_invoker = false)
as
select p.*
  from public.products p
 where p.company_id = public.my_company_id()
   and public.my_role() in ('owner', 'manager');

comment on view public.products_with_cost is
  'الأصناف كاملة (بما فيها cost_price) للمالك والمدير بس. المندوب بيقرا products من غير التكلفة.';

-- نفس الـview بتتنفّذ بصلاحية صاحبها، فما ينفعش تبقى مفتوحة: الصلاحية على الـview نفسه بس،
-- وللمستخدمين المسجلين فقط — والفلترة فوق هي اللي بتحمي الصفوف.
revoke all on public.products_with_cost from public, anon;
grant select on public.products_with_cost to authenticated;
