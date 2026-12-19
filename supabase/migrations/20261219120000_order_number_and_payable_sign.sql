-- ١) ترقيم الطلبية من البرنامج: `_order_number` كانت موجودة بس **مفيش trigger بينده عليها**،
--    فطلبية من لينك العميل بتاخد رقماً (`public_submit_order` بتنادي `_next_order_seq`)، ونفس الطلبية
--    من شاشة البرنامج بتنزل `number = NULL` — والكارت بيطبع « — اسم العميل» بشرطة فاضية.
--    (١٨ ديسمبر ٢٠٢٦)
--
-- ٢) «مستحق للموردين» في `home_summary` كان **مقلوب الإشارة**: `sum(-bal) where bal < 0` بيختار
--    الموردين اللي دفعناهم زيادة بس وبيقلبهم. رصيد المورد موجب لما إحنا مدينين له، فالمستحق =
--    مجموع الأرصدة نفسها (زي «المستحق على العملاء» بالحرف: صافي كل الأطراف).
--
-- آمنة تتشغّل أكتر من مرة.

-- ١) trigger ترقيم الطلبية
CREATE OR REPLACE FUNCTION public._order_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v integer;
BEGIN
  IF NEW.number IS NULL OR btrim(NEW.number) = '' THEN
    v := public._next_order_seq(NEW.company_id);
    NEW.number := lpad(v::text, greatest(5, length(v::text)), '0');
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS order_number ON public.orders;
CREATE TRIGGER order_number BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public._order_number();

-- ٢) مستحق الموردين بالإشارة الصح
CREATE OR REPLACE FUNCTION public.home_summary()
 RETURNS json
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  tz text := public.company_tz();
  v_today numeric := 0;
  v_month numeric := 0;
  v_receivable numeric := 0;
  v_payable numeric := 0;
BEGIN
  IF uid IS NULL OR cid IS NULL THEN
    RETURN json_build_object('today_sales', 0, 'month_sales', 0, 'receivable', 0, 'payable', 0);
  END IF;
  -- **party_id is not null**: نفس شرط كل الشاشات. فاتورة بلا طرف مش مبيعات حساب.
  SELECT coalesce(sum(CASE WHEN i.invoice_type = 'sale_return' THEN -i.total ELSE i.total END), 0) INTO v_today
  FROM public.invoices i
  WHERE i.company_id = cid AND i.invoice_type IN ('cash_sale', 'credit_sale', 'sale_return')
    AND i.party_id IS NOT NULL
    AND (i.created_at AT TIME ZONE tz) >= date_trunc('day', now() AT TIME ZONE tz);
  SELECT coalesce(sum(CASE WHEN i.invoice_type = 'sale_return' THEN -i.total ELSE i.total END), 0) INTO v_month
  FROM public.invoices i
  WHERE i.company_id = cid AND i.invoice_type IN ('cash_sale', 'credit_sale', 'sale_return')
    AND i.party_id IS NOT NULL
    AND (i.created_at AT TIME ZONE tz) >= date_trunc('month', now() AT TIME ZONE tz);
  -- المستحق على العملاء، طرف طرف: فاتورة + سند بالاتجاه اللي بيتحرك بيه + رصيد افتتاحي.
  SELECT coalesce(sum(public.balance_after_vouchers(x.bal)), 0) INTO v_receivable
  FROM (
    SELECT d.pid, sum(d.delta) AS bal
    FROM (
      SELECT i.party_id AS pid,
             CASE
               WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN i.total - i.paid_amount
               WHEN i.invoice_type = 'sale_return' THEN -i.total
               ELSE 0
             END AS delta
      FROM public.invoices i
      WHERE i.company_id = cid
        AND i.party_id IS NOT NULL
        AND i.invoice_type IN ('credit_sale', 'cash_sale', 'sale_return')
      UNION ALL
      SELECT p.party_id AS pid,
             CASE WHEN p.direction = 'in' THEN -p.amount ELSE p.amount END AS delta
      FROM public.payments p
      WHERE p.company_id = cid AND p.party_id IS NOT NULL AND p.party_type = 'customer'
      UNION ALL
      SELECT c.id AS pid, coalesce(c.opening_balance, 0) AS delta
      FROM public.customers c
      WHERE c.company_id = cid
    ) d
    WHERE d.pid IS NOT NULL
    GROUP BY d.pid
  ) x;

  -- المستحق للموردين، بنفس القاعدة وبنفس الإشارة: الرصيد الموجب هو اللي علينا.
  SELECT coalesce(sum(x.bal), 0) INTO v_payable
  FROM (
    SELECT d.pid, sum(d.delta) AS bal
    FROM (
      SELECT i.party_id AS pid,
             CASE
               WHEN i.invoice_type = 'purchase' THEN i.total - i.paid_amount
               WHEN i.invoice_type = 'purchase_return' THEN -i.total
               ELSE 0
             END AS delta
      FROM public.invoices i
      WHERE i.company_id = cid
        AND i.party_id IS NOT NULL
        AND i.invoice_type IN ('purchase', 'purchase_return')
      UNION ALL
      SELECT p.party_id AS pid,
             CASE WHEN p.direction = 'out' THEN -p.amount ELSE p.amount END AS delta
      FROM public.payments p
      WHERE p.company_id = cid AND p.party_id IS NOT NULL AND p.party_type = 'supplier'
      UNION ALL
      SELECT s.id AS pid, coalesce(s.opening_balance, 0) AS delta
      FROM public.suppliers s
      WHERE s.company_id = cid
    ) d
    WHERE d.pid IS NOT NULL
    GROUP BY d.pid
  ) x;

  RETURN json_build_object(
    'today_sales', v_today,
    'month_sales', v_month,
    'receivable', v_receivable,
    'payable', v_payable
  );
END;
$function$;

-- حارس: الشرط موجود في جسم الدالة، ولو ميجريشن جاي شاله الفحص ده بيمسكه.
DO $$
DECLARE v_src text;
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'home_summary';
  IF v_src IS NULL THEN RAISE EXCEPTION 'home_summary مش موجودة'; END IF;
  IF v_src NOT ILIKE '%party_id IS NOT NULL%' THEN
    RAISE EXCEPTION 'home_summary بترجع تجمع فواتير من غير طرف';
  END IF;
  -- الإشارة المقلوبة: `sum(-x.bal)` مع `bal < 0` كانت بتطلع «فلوس زيادة دفعناها» باسم المستحق.
  IF v_src ILIKE '%sum(-x.bal)%' THEN
    RAISE EXCEPTION 'مستحق الموردين بإشارة مقلوبة';
  END IF;
END $$;

-- حارس الترقيم: أي طلبية جديدة من غير رقم معناها الـtrigger مش متوصّل.
DO $$
DECLARE v_has boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
     WHERE c.relname = 'orders' AND t.tgname = 'order_number' AND NOT t.tgisinternal
  ) INTO v_has;
  IF NOT v_has THEN RAISE EXCEPTION 'trigger ترقيم الطلبية مش متوصّل'; END IF;
END $$;

-- ٣) حارس «المدفوع ما يتقلّلش» كان **ميّتًا**: الدالة `SECURITY DEFINER`، و`current_user` جواها هو
--    مالك الدالة (postgres) مش المستدعي، فالشرط `current_user <> 'authenticated'` كان دايمًا صح
--    والدالة بترجع NEW قبل أي فحص. مندوب كان يقدر `update invoices set paid_amount = 0` على فاتورة
--    كاش مدفوعة. الإصلاح: الدالة `SECURITY INVOKER` — ساعتها `current_user` هو اللي بينفّذ التحديث:
--    `authenticated` للتحديث المباشر، و`postgres` للدوال الداخلية (`save_invoice`/`update_invoice`)
--    اللي تعديلاتها مشروعة. (١٨ ديسمبر ٢٠٢٦)
CREATE OR REPLACE FUNCTION public.guard_invoice_money_columns()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  cid uuid := coalesce(NEW.company_id, OLD.company_id);
  admin boolean;
BEGIN
  -- التحديث المباشر من العميل بيمشي كـauthenticated؛ الدوال الداخلية بتشتغل كمالكها وبتعدّي.
  IF current_user <> 'authenticated' THEN RETURN NEW; END IF;
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  admin := public.is_company_admin(cid);
  IF admin OR OLD.created_by IS DISTINCT FROM auth.uid() THEN RETURN NEW; END IF;
  -- تحويل نقدي↔آجل بيصفّر `paid_amount` عن قصد (`setInvoiceKind`): التغيير مع النوع مسموح،
  -- وإلا الحارس يقفل شاشة كاملة على المندوب.
  IF NEW.invoice_type IS DISTINCT FROM OLD.invoice_type THEN RETURN NEW; END IF;
  IF coalesce(NEW.paid_amount, 0) < coalesce(OLD.paid_amount, 0) - 0.004 THEN
    RAISE EXCEPTION 'المدفوع على الفاتورة ما يتقلّلش من الجهاز' USING errcode = 'insufficient_privilege';
  END IF;
  IF NEW.number IS DISTINCT FROM OLD.number THEN
    RAISE EXCEPTION 'رقم الفاتورة ما بيتغيّرش' USING errcode = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_invoice_money_columns ON public.invoices;
CREATE TRIGGER guard_invoice_money_columns BEFORE UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_money_columns();

-- ٤) ترقيم العروض بيقفز: الـtrigger بينادي `_quote_number()` اللي بتنادي `_next_quote_seq` **مرتين**
--    في نفس التعبير (مرة للرقم ومرة للطول): ٣ عروض = QT-00001, QT-00003, QT-00005.
CREATE OR REPLACE FUNCTION public._quote_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v integer;
BEGIN
  IF NEW.number IS NULL OR btrim(NEW.number) = '' THEN
    v := public._next_quote_seq(NEW.company_id);
    NEW.number := 'QT-' || lpad(v::text, greatest(5, length(v::text)), '0');
  END IF;
  RETURN NEW;
END;
$$;

-- ٥) الرصيد الافتتاحي مفتوح على **الإدخال**: الحارس `BEFORE UPDATE` بس، و`OLD` مش موجود في INSERT.
DROP TRIGGER IF EXISTS guard_customer_money ON public.customers;
CREATE TRIGGER guard_customer_money BEFORE INSERT OR UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.guard_party_money_fields();
DROP TRIGGER IF EXISTS guard_supplier_money ON public.suppliers;
CREATE TRIGGER guard_supplier_money BEFORE INSERT OR UPDATE ON public.suppliers
  FOR EACH ROW EXECUTE FUNCTION public.guard_party_money_fields();

CREATE OR REPLACE FUNCTION public.guard_party_money_fields()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.is_company_admin(NEW.company_id) THEN RETURN NEW; END IF;
  -- صف جديد: الرصيد الافتتاحي وحد الائتمان لازم يكونوا صفر/فاضي للمندوب.
  IF TG_OP = 'INSERT' THEN
    IF coalesce(NEW.opening_balance, 0) <> 0 OR coalesce(NEW.credit_limit, 0) <> 0 THEN
      RAISE EXCEPTION 'الرصيد الافتتاحي وحد الائتمان للمالك أو المدير بس'
        USING errcode = 'insufficient_privilege';
    END IF;
    RETURN NEW;
  END IF;
  IF coalesce(NEW.opening_balance, 0) IS DISTINCT FROM coalesce(OLD.opening_balance, 0)
     OR coalesce(NEW.credit_limit, 0) IS DISTINCT FROM coalesce(OLD.credit_limit, 0) THEN
    RAISE EXCEPTION 'الرصيد الافتتاحي وحد الائتمان للمالك أو المدير بس'
      USING errcode = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

-- ٦) `_write_invoice_items` كانت ممنوحة لـauthenticated: مندوب يقدر يناديها على فاتورة شراء ويضيف
--    سطر بسعر ٠٫٠١ → التكلفة تنزل والمخزون يزيد والإجمالي ما يتغيّرش.
REVOKE EXECUTE ON FUNCTION public._write_invoice_items(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
