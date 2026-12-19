-- **انحدار من `20261219210000`**: المندوب كان لسه بيعمل فاتورة شراء، السيرفر يقبلها، وبعدها ما
-- يشوفهاش خالص — والمخزون ورصيد المورد اتغيّروا. الإدخال كان مفتوح (`created_by = auth.uid()`) والقراءة
-- اتقفلت بـ`can('suppliers')`.
--
-- فاتورة شراء ٥٬٠٠٠ من مندوب: مخزون +الكمية ورصيد المورد −٥٬٠٠٠ على السيرفر، والمندوب مش شايفها ولا
-- قادر يمسحها. ولو دخلها تاني: مخزون +٢× ورصيد −١٠٬٠٠٠.
--
-- **الإصلاح: الكتابة تتبع نفس صلاحية القراءة.** اللي ما يقدرش يقرا فواتير الشراء ما يقدرش يكتبها —
-- في القاعدة، مش في الشاشة بس.
DROP POLICY IF EXISTS "company invoices insert" ON public.invoices;
CREATE POLICY "company invoices insert" ON public.invoices FOR INSERT TO authenticated
  WITH CHECK (
    company_id = public.my_company_id()
    AND created_by = auth.uid()
    AND (invoice_type NOT IN ('purchase', 'purchase_return') OR public.can('suppliers'))
  );

DROP POLICY IF EXISTS "company invoices update" ON public.invoices;
CREATE POLICY "company invoices update" ON public.invoices FOR UPDATE TO authenticated
  USING (
    company_id = public.my_company_id()
    AND (public.is_company_admin(company_id) OR created_by = auth.uid())
    AND (invoice_type NOT IN ('purchase', 'purchase_return') OR public.can('suppliers'))
  )
  WITH CHECK (
    company_id = public.my_company_id()
    AND (public.is_company_admin(company_id) OR created_by = auth.uid())
    AND (invoice_type NOT IN ('purchase', 'purchase_return') OR public.can('suppliers'))
  );

-- حارس: الكتابة والقراءة على نفس الصلاحية، وإلا الانحدار ده يرجع.
DO $$
DECLARE v_qual text;
BEGIN
  SELECT pg_get_expr(p.polwithcheck, p.polrelid) INTO v_qual
  FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
  WHERE c.relname = 'invoices' AND p.polcmd = 'a';
  IF v_qual IS NULL OR v_qual NOT ILIKE '%can(%' THEN
    RAISE EXCEPTION 'إدخال فواتير الشراء مش مربوط بالصلاحية';
  END IF;
END $$;
