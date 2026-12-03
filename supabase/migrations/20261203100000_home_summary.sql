-- Home screen totals computed in the database.
-- Without this the app downloaded every invoice header + every payment just to add them up.
-- Read-only: one function, returns numbers, changes nothing.

CREATE OR REPLACE FUNCTION public.home_summary()
RETURNS json
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_today numeric := 0;
  v_month numeric := 0;
  v_receivable numeric := 0;
  v_payable numeric := 0;
BEGIN
  -- No company yet (fresh account): every sum below matches no rows, so the app gets zeros, not an error.
  IF uid IS NULL OR cid IS NULL THEN
    RETURN json_build_object('today_sales', 0, 'month_sales', 0, 'receivable', 0, 'payable', 0);
  END IF;

  -- Sales today and this month, on the company's local day (Africa/Cairo, the app's market).
  SELECT coalesce(sum(i.total), 0) INTO v_today
  FROM public.invoices i
  WHERE i.company_id = cid AND i.invoice_type IN ('cash_sale', 'credit_sale')
    AND (i.created_at AT TIME ZONE 'Africa/Cairo') >= date_trunc('day', now() AT TIME ZONE 'Africa/Cairo');

  SELECT coalesce(sum(i.total), 0) INTO v_month
  FROM public.invoices i
  WHERE i.company_id = cid AND i.invoice_type IN ('cash_sale', 'credit_sale')
    AND (i.created_at AT TIME ZONE 'Africa/Cairo') >= date_trunc('month', now() AT TIME ZONE 'Africa/Cairo');

  -- Receivable (customers owe us) and payable (we owe suppliers), same math as the app's partyBalance.
  SELECT
    coalesce(sum(CASE
      WHEN i.invoice_type IN ('credit_sale', 'cash_sale') THEN i.total - i.paid_amount
      WHEN i.invoice_type = 'sale_return' THEN -i.total
      ELSE 0 END), 0)
  INTO v_receivable
  FROM public.invoices i
  WHERE i.company_id = cid;

  SELECT v_receivable - coalesce((SELECT sum(p.amount) FROM public.payments p WHERE p.company_id = cid AND p.party_type = 'customer'), 0)
    + coalesce((SELECT sum(c.opening_balance) FROM public.customers c WHERE c.company_id = cid), 0)
  INTO v_receivable;

  SELECT
    coalesce(sum(CASE
      WHEN i.invoice_type = 'purchase' THEN i.total - i.paid_amount
      WHEN i.invoice_type = 'purchase_return' THEN -i.total
      ELSE 0 END), 0)
  INTO v_payable
  FROM public.invoices i
  WHERE i.company_id = cid;

  SELECT v_payable - coalesce((SELECT sum(p.amount) FROM public.payments p WHERE p.company_id = cid AND p.party_type = 'supplier'), 0)
    + coalesce((SELECT sum(s.opening_balance) FROM public.suppliers s WHERE s.company_id = cid), 0)
  INTO v_payable;

  RETURN json_build_object(
    'today_sales', round(v_today, 2),
    'month_sales', round(v_month, 2),
    'receivable', round(v_receivable, 2),
    'payable', round(v_payable, 2)
  );
END;
$$;
