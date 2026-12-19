-- 20261219520000_write_permissions_on_server.sql
--
-- **P0 صلاحيات: مفاتيح الشاشة مقفولة، والكتابة على القاعدة مفتوحة** (١٩ ديسمبر ٢٠٢٦).
--
-- المراجع أثبتها على كلوستر حقيقي: مندوب **كل مفاتيحه مقفولة** عمل `INSERT` ناجح في `expenses` ·
-- `orders` · `cheques` · `payments`، و`UPDATE` ناجح على `customers`. السبب واحد في الخمسة: السياسات
-- بتسأل عن الشركة وعن صاحب الصف، ومابتسألش عن `can('<المفتاح>')` خالص. المفتاح في شاشة الصلاحيات
-- كان بيلوّن، مش بيحمي.
--
-- القاعدة هنا: **نفس شكل السياسة الحالي + `AND public.can('<المفتاح>')`**. المالك `can()` عنده `true`
-- دايماً فمفيش أي تغيير في شغله، والمندوب المفتوح له المفتاح زي ما هو، والمندوب المقفول عليه
-- بيترفض على القاعدة مش في الشاشة.
--
-- **`products`: الإضافة تفضل مفتوحة** (المندوب بيضيف صنف وهو بيعمل فاتورة — قرار مقصود)، والتعديل
-- والحذف بيفضلوا `is_company_admin` **و** `can('products')`.
--
-- ROLLBACK: لكل سياسة، أعِد إنشاءها بنصها القديم من غير شرط `can`:
--   expenses · payments · customers → `20261201140000_company_roles.sql` (سطور ١٧٦–١٧٩ · ٢٠٢–٢١٠ · ٢١١–٢١٩)
--   cheques → `20261219098000_close_rep_write_holes.sql` (سطور ٣٥–٤٦)
--   orders  → `20261213181000_orders_table.sql` (سطور ٧٦–٨٤)
--   products → `20261201140000_company_roles.sql` (سطور ١٧٤–١٧٥)
--
-- خطوات تحقق (على PG، مندوب بمفاتيح مقفولة):
--   ١) `insert into expenses(...)` → `new row violates row-level security policy`.
--   ٢) نفس الشيء لـ`orders` · `cheques` · `payments`.
--   ٣) `update customers set name = ...` → صفر صفوف.
--   ٤) `insert into products(...)` → **بينجح** (الإضافة مفتوحة للمندوب).
--   ٥) `update products set price = ...` → صفر صفوف.
--   ٦) المالك: كل اللي فوق بينجح زي الأول.

-- ---- المصروفات ----
DROP POLICY IF EXISTS "company expenses insert" ON public.expenses;
CREATE POLICY "company expenses insert" ON public.expenses FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND created_by = auth.uid() AND public.can('expenses'));

DROP POLICY IF EXISTS "company expenses update" ON public.expenses;
CREATE POLICY "company expenses update" ON public.expenses FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()) AND public.can('expenses'))
  WITH CHECK (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()) AND public.can('expenses'));

DROP POLICY IF EXISTS "company expenses delete" ON public.expenses;
CREATE POLICY "company expenses delete" ON public.expenses FOR DELETE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()) AND public.can('expenses'));

-- ---- الطلبات ----
DROP POLICY IF EXISTS "company orders insert" ON public.orders;
CREATE POLICY "company orders insert" ON public.orders FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND created_by = auth.uid() AND public.can('orders'));

DROP POLICY IF EXISTS "company orders update" ON public.orders;
CREATE POLICY "company orders update" ON public.orders FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()) AND public.can('orders'))
  WITH CHECK (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()) AND public.can('orders'));

DROP POLICY IF EXISTS "company orders delete" ON public.orders;
CREATE POLICY "company orders delete" ON public.orders FOR DELETE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()) AND public.can('orders'));

-- ---- الشيكات ----
DROP POLICY IF EXISTS "company cheques insert" ON public.cheques;
CREATE POLICY "company cheques insert" ON public.cheques FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()) AND public.can('cheques'));

DROP POLICY IF EXISTS "company cheques update" ON public.cheques;
CREATE POLICY "company cheques update" ON public.cheques FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()) AND public.can('cheques'))
  WITH CHECK (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()) AND public.can('cheques'));

DROP POLICY IF EXISTS "company cheques delete" ON public.cheques;
CREATE POLICY "company cheques delete" ON public.cheques FOR DELETE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()) AND public.can('cheques'));

-- ---- السندات (التحصيلات) ----
DROP POLICY IF EXISTS "company payments insert" ON public.payments;
CREATE POLICY "company payments insert" ON public.payments FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND created_by = auth.uid() AND public.can('collections'));

DROP POLICY IF EXISTS "company payments update" ON public.payments;
CREATE POLICY "company payments update" ON public.payments FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()) AND public.can('collections'))
  WITH CHECK (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()) AND public.can('collections'));

DROP POLICY IF EXISTS "company payments delete" ON public.payments;
CREATE POLICY "company payments delete" ON public.payments FOR DELETE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()) AND public.can('collections'));

-- ---- العملاء ----
DROP POLICY IF EXISTS "company customers update" ON public.customers;
CREATE POLICY "company customers update" ON public.customers FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id() AND public.can('customers'))
  WITH CHECK (company_id = public.my_company_id() AND public.can('customers'));

DROP POLICY IF EXISTS "company customers delete" ON public.customers;
CREATE POLICY "company customers delete" ON public.customers FOR DELETE TO authenticated
  USING (company_id = public.my_company_id() AND public.is_company_admin(company_id) AND public.can('customers'));

-- ---- الأصناف: الإضافة مفتوحة، والتعديل والحذف لأصحاب الصلاحية ----
DROP POLICY IF EXISTS "company products update" ON public.products;
CREATE POLICY "company products update" ON public.products FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id() AND public.is_company_admin(company_id) AND public.can('products'))
  WITH CHECK (company_id = public.my_company_id() AND public.is_company_admin(company_id) AND public.can('products'));

DROP POLICY IF EXISTS "company products delete" ON public.products;
CREATE POLICY "company products delete" ON public.products FOR DELETE TO authenticated
  USING (company_id = public.my_company_id() AND public.is_company_admin(company_id) AND public.can('products'));
