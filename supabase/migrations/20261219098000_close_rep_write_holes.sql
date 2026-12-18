-- **سد ثغرات الكتابة للمندوب** (مراجعة الصلاحيات وRLS، ١٨ ديسمبر ٢٠٢٦).
--
-- الواجهة كانت بتقول حاجة والسيرفر بيسمح بحاجة تانية: مندوب يقدر يكتب الرصيد الافتتاحي، ويضيف
-- سطر تسوية عهدة لنفسه، ويعدّل أي شيك في الشركة، ويكتب سطر حركة مخزون يفسّر عجز. كلهم بيتحوّلوا
-- فلوس أو مخزون، فالحارس لازم يبقى في القاعدة.

-- ١) الرصيد الافتتاحي وحد الائتمان: المالك أو المدير بس.
--
-- `customers`/`suppliers` update سياستها الشركة وبس، فمندوب بـ`PATCH` كان بيصفّر رصيد افتتاحي
-- ٥,٠٠٠ ويخلّي كشف الحساب ٦,٥٠٠ → ١,٥٠٠. الواجهة بتمنعها (`parties.tsx` بتبعتها لو `isAdmin`)
-- والقاعدة لأ.
CREATE OR REPLACE FUNCTION public.guard_party_money_fields()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_company_admin(NEW.company_id) THEN RETURN NEW; END IF;
  IF coalesce(NEW.opening_balance, 0) IS DISTINCT FROM coalesce(OLD.opening_balance, 0)
     OR coalesce(NEW.credit_limit, 0) IS DISTINCT FROM coalesce(OLD.credit_limit, 0) THEN
    RAISE EXCEPTION 'الرصيد الافتتاحي وحد الائتمان للمالك أو المدير بس'
      USING errcode = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_customer_money on public.customers;
CREATE TRIGGER guard_customer_money BEFORE UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.guard_party_money_fields();

DROP TRIGGER IF EXISTS guard_supplier_money on public.suppliers;
CREATE TRIGGER guard_supplier_money BEFORE UPDATE ON public.suppliers
  FOR EACH ROW EXECUTE FUNCTION public.guard_party_money_fields();

-- ٢) الشيكات: المالك/المدير، أو المندوب على شيكاته هو (بـ`created_by`).
DROP POLICY IF EXISTS "company cheques insert" ON public.cheques;
CREATE POLICY "company cheques insert" ON public.cheques FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));

DROP POLICY IF EXISTS "company cheques update" ON public.cheques;
CREATE POLICY "company cheques update" ON public.cheques FOR UPDATE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()))
  WITH CHECK (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));

DROP POLICY IF EXISTS "company cheques delete" ON public.cheques;
CREATE POLICY "company cheques delete" ON public.cheques FOR DELETE TO authenticated
  USING (company_id = public.my_company_id() AND (public.is_company_admin(company_id) OR created_by = auth.uid()));

-- ٣) سطر تسوية العهدة: **المالك/المدير بس**. كان `member_id = auth.uid()` في الـWITH CHECK،
-- فمندوب مستلم عهدة ٢٠,٠٠٠ يكتب سطر «settle ٢٠,٠٠٠» ويقفل مديونيته بنفسه.
DROP POLICY IF EXISTS "advances insert" ON public.rep_advances;
CREATE POLICY "advances insert" ON public.rep_advances FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND created_by = auth.uid() AND public.is_company_admin(company_id));

-- ٤) حركة المخزون: سطر ملفّق بيفسّر عجز. المالك/المدير بس.
DROP POLICY IF EXISTS "company stock movements insert" ON public.stock_movements;
CREATE POLICY "company stock movements insert" ON public.stock_movements FOR INSERT TO authenticated
  WITH CHECK (company_id = public.my_company_id() AND public.is_company_admin(company_id));

-- ٥) **حذف مخزن فيه بضاعة ممنوع** — كان `product_stock ... on delete cascade` فحذف المخزن بيشيل
-- الكمية من إجمالي الشركة بلا أثر (١٢٠ وحدة = ١٢,٠٠٠ ج راحوا). ورسالة الشاشة كانت بتوعد بحارس
-- مش موجود. دلوقتي موجود، وبيقول الكمية.
CREATE OR REPLACE FUNCTION public.guard_warehouse_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_qty numeric;
BEGIN
  SELECT coalesce(sum(abs(qty)), 0) INTO v_qty FROM public.product_stock WHERE warehouse_id = OLD.id;
  IF v_qty > 0 THEN
    RAISE EXCEPTION 'فيه % وحدة في المخزن — انقلهم قبل الحذف', round(v_qty, 3)
      USING errcode = 'restrict_violation';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS guard_warehouse_delete on public.warehouses;
CREATE TRIGGER guard_warehouse_delete BEFORE DELETE ON public.warehouses
  FOR EACH ROW EXECUTE FUNCTION public.guard_warehouse_delete();
