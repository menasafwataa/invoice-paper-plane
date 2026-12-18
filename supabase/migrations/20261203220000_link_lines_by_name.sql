-- Sale lines saved with no item link (typed by name, or from an old import) whose name reads the
-- same as exactly one item of their own company (ة/ه, ي/ى, alef forms, spaces, case) get linked
-- to that item. Where two or more items match, nothing is linked.
CREATE OR REPLACE FUNCTION public._name_key(t text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(btrim(regexp_replace(translate(coalesce(t, ''), 'أإآٱةىـ', 'ااااهي'), '\s+', ' ', 'g')))
$$;

WITH cand AS (
  SELECT ii.id AS line_id, p.id AS pid, count(*) OVER (PARTITION BY ii.id) AS n
  FROM public.invoice_items ii
  JOIN public.invoices si ON si.id = ii.invoice_id
  JOIN public.products p ON p.company_id = si.company_id AND public._name_key(p.name) = public._name_key(ii.product_name)
  WHERE ii.product_id IS NULL
    AND si.invoice_type IN ('cash_sale', 'credit_sale')
    AND si.company_id IS NOT NULL
    AND btrim(coalesce(ii.product_name, '')) <> ''
)
UPDATE public.invoice_items ii
SET product_id = c.pid
FROM cand c
WHERE c.line_id = ii.id AND c.n = 1;

SELECT public.fill_missing_line_costs();
