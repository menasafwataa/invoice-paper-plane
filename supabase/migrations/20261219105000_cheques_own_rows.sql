-- 20261219105000_cheques_own_rows.sql
-- ١٨ ديسمبر ٢٠٢٦ — الشيكات كانت مفتوحة للشركة كلها لكل مندوب.
--
-- `20261205150000_cheques.sql` حطّت الأربعة سياسات على `company_id = my_company_id()` بس،
-- بينما كل المستندات التانية (فواتير، مصروفات، تحصيل) `is_company_admin(...) OR created_by = auth.uid()`.
-- النتيجة: شركة عندها ١٢ شيك، ١٠ منهم للمالك → المندوب بيشوف ١٢، ويقدر يعدّل أو يمسح شيك
-- المالك والنداء بينجح. الشاشة كانت بتقفل زرار الإضافة بس.
--
-- القاعدة هنا زي المستندات التانية بالحرف: المدير بيشوف ويعدّل الكل، وغير المدير بيشوف
-- ويكتب صفوفه هو بس. لا حذف صفوف حد تاني ولا تعديلها.

drop policy if exists "company cheques select" on public.cheques;
drop policy if exists "company cheques insert" on public.cheques;
drop policy if exists "company cheques update" on public.cheques;
drop policy if exists "company cheques delete" on public.cheques;

create policy "company cheques select" on public.cheques for select to authenticated
  using (company_id = public.my_company_id()
         and (public.is_company_admin(company_id) or created_by = auth.uid()));

create policy "company cheques insert" on public.cheques for insert to authenticated
  with check (company_id = public.my_company_id()
              and (public.is_company_admin(company_id) or created_by = auth.uid()));

create policy "company cheques update" on public.cheques for update to authenticated
  using (company_id = public.my_company_id()
         and (public.is_company_admin(company_id) or created_by = auth.uid()))
  with check (company_id = public.my_company_id()
              and (public.is_company_admin(company_id) or created_by = auth.uid()));

create policy "company cheques delete" on public.cheques for delete to authenticated
  using (company_id = public.my_company_id()
         and (public.is_company_admin(company_id) or created_by = auth.uid()));
