-- Rep balances come from his own invoices and vouchers only (Mena, Dec 1, confirmed Dec 3).
-- 1) The home totals add the company opening balances only for owner/manager.
-- 2) A rep cannot change (or set) the opening balance or credit limit of a customer or supplier.

CREATE OR REPLACE FUNCTION public.home_summary()
RETURNS json LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  tz text := public.company_tz();
  adm boolean := public.is_company_admin(public.my_company_id());
  v_today numeric := 0;
  v_month numeric := 0;
  v_receivable numeric := 0;
  v_payable numeric := 0;
BEGIN
  IF uid IS NULL OR cid IS NULL THEN
    RETURN json_build_object('today_sales', 0, 'month_sales', 0, 'receivable', 0, 'payable', 0);
  END IF;

  SELECT coalesce(sum(i.total), 0) INTO v_today
  FROM public.invoices i
  WHERE i.company_id = cid AND i.invoice_type IN ('cash_sale', 'credit_sale')
    AND (i.created_at AT TIME ZONE tz) >= date_trunc('day', now() AT TIME ZONE tz);

  SELECT coalesce(sum(i.total), 0) INTO v_month
  FROM public.invoices i
  WHERE i.company_id = cid AND i.invoice_type IN ('cash_sale', 'credit_sale')
    AND (i.created_at AT TIME ZONE tz) >= date_trunc('month', now() AT TIME ZONE tz);

  SELECT coalesce(sum(CASE
      WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN i.total - i.paid_amount
      WHEN i.invoice_type = 'sale_return' THEN -i.total
      ELSE 0 END), 0)
  INTO v_receivable
  FROM public.invoices i WHERE i.company_id = cid;

  SELECT v_receivable - coalesce((SELECT sum(p.amount) FROM public.payments p WHERE p.company_id = cid AND p.party_type = 'customer'), 0)
    + CASE WHEN adm THEN coalesce((SELECT sum(c.opening_balance) FROM public.customers c WHERE c.company_id = cid), 0) ELSE 0 END
  INTO v_receivable;

  SELECT coalesce(sum(CASE
      WHEN i.invoice_type = 'purchase' THEN i.total - i.paid_amount
      WHEN i.invoice_type = 'purchase_return' THEN -i.total
      ELSE 0 END), 0)
  INTO v_payable
  FROM public.invoices i WHERE i.company_id = cid;

  SELECT v_payable - coalesce((SELECT sum(p.amount) FROM public.payments p WHERE p.company_id = cid AND p.party_type = 'supplier'), 0)
    + CASE WHEN adm THEN coalesce((SELECT sum(s.opening_balance) FROM public.suppliers s WHERE s.company_id = cid), 0) ELSE 0 END
  INTO v_payable;

  RETURN json_build_object(
    'today_sales', round(v_today, 2),
    'month_sales', round(v_month, 2),
    'receivable', round(v_receivable, 2),
    'payable', round(v_payable, 2)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_customer_money_fields()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- SQL editor / service role (no signed-in user) and admins are free to change them.
  IF auth.uid() IS NULL OR public.is_company_admin(NEW.company_id) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.opening_balance := 0;
    NEW.credit_limit := 0;
  ELSE
    NEW.opening_balance := OLD.opening_balance;
    NEW.credit_limit := OLD.credit_limit;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_supplier_money_fields()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_company_admin(NEW.company_id) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.opening_balance := 0;
  ELSE
    NEW.opening_balance := OLD.opening_balance;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_customer_money ON public.customers;
CREATE TRIGGER guard_customer_money BEFORE INSERT OR UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.guard_customer_money_fields();
DROP TRIGGER IF EXISTS guard_supplier_money ON public.suppliers;
CREATE TRIGGER guard_supplier_money BEFORE INSERT OR UPDATE ON public.suppliers
  FOR EACH ROW EXECUTE FUNCTION public.guard_supplier_money_fields();

-- 3) The credit-limit warning for a rep uses the customer's real limit and full company balance
--    (opening balance + all invoices - returns - payments), which his own screens do not show.
CREATE OR REPLACE FUNCTION public.customer_credit_status(p_customer uuid)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public AS $$
DECLARE
  cid uuid := public.my_company_id();
  v_limit numeric;
  v_open numeric;
  v_bal numeric;
BEGIN
  IF auth.uid() IS NULL OR cid IS NULL THEN RETURN NULL; END IF;
  SELECT c.credit_limit, c.opening_balance INTO v_limit, v_open
  FROM public.customers c WHERE c.id = p_customer AND c.company_id = cid;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT coalesce(sum(CASE
      WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN i.total - i.paid_amount
      WHEN i.invoice_type = 'sale_return' THEN -i.total
      ELSE 0 END), 0)
  INTO v_bal
  FROM public.invoices i WHERE i.company_id = cid AND i.party_id = p_customer;

  v_bal := v_bal + v_open - coalesce((SELECT sum(p.amount) FROM public.payments p
    WHERE p.company_id = cid AND p.party_type = 'customer' AND p.party_id = p_customer), 0);

  RETURN json_build_object('credit_limit', v_limit, 'balance', round(v_bal, 2));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.customer_credit_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_credit_status(uuid) TO authenticated;
