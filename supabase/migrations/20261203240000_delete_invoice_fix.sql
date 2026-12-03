-- Deleting an invoice must either remove the invoice or fail loudly. Before, a delete that the row
-- policy refused changed nothing and still answered "done", and a version that removed the lines
-- first could leave an invoice with no lines behind.
CREATE OR REPLACE FUNCTION public.delete_invoice(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  cid uuid := public.my_company_id();
  v_inv public.invoices;
  v_gone integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF cid IS NULL THEN RAISE EXCEPTION 'no company'; END IF;
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_id AND company_id = cid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invoice not found'; END IF;
  IF EXISTS (SELECT 1 FROM public.invoices r WHERE r.ref_invoice_id = p_id AND r.company_id = cid) THEN
    RAISE EXCEPTION 'invoice has returns - delete its returns first';
  END IF;
  IF v_inv.stock_applied THEN
    PERFORM public._reverse_invoice_stock(p_id);
  END IF;
  DELETE FROM public.invoices WHERE id = p_id AND company_id = cid;
  GET DIAGNOSTICS v_gone = ROW_COUNT;
  -- Nothing deleted means the policy refused it: undo the stock reversal above and say so.
  IF v_gone = 0 THEN RAISE EXCEPTION 'delete refused'; END IF;
END;
$$;
