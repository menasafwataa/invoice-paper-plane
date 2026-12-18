-- Batch 9b: storage policies that tie every file to its owner.
-- Files are stored under "<user id>/<file>" (see uploadReceipt / uploadLogo in src/lib/data.ts).
-- Receipts (private bucket): a user reads/writes/deletes only files in his own folder;
--   an owner or manager can also READ the receipts of members of his own company.
-- Branding (public bucket, logo): a user writes/updates/deletes only files in his own folder;
--   members of the same company can read each other's logo (public URLs keep working for printed invoices).
-- Safe to run more than once.

CREATE OR REPLACE FUNCTION public._storage_folder_ok(p_folder text, p_admin_only boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND (
    p_folder = auth.uid()::text
    OR EXISTS (
      SELECT 1 FROM public.company_members m
      WHERE m.user_id::text = p_folder
        AND m.company_id = public.my_company_id()
        AND (NOT p_admin_only OR public.is_company_admin(m.company_id))
    )
  )
$$;
REVOKE EXECUTE ON FUNCTION public._storage_folder_ok(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._storage_folder_ok(text, boolean) TO authenticated;

DO $body$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'storage') THEN
    EXECUTE $$INSERT INTO storage.buckets (id, name, public) VALUES ('receipts', 'receipts', false) ON CONFLICT (id) DO NOTHING$$;
    EXECUTE $$INSERT INTO storage.buckets (id, name, public) VALUES ('branding', 'branding', true) ON CONFLICT (id) DO NOTHING$$;

    -- Remove the old policies that did not check the file owner.
    EXECUTE $$DROP POLICY IF EXISTS "receipts read" ON storage.objects$$;
    EXECUTE $$DROP POLICY IF EXISTS "receipts write" ON storage.objects$$;
    EXECUTE $$DROP POLICY IF EXISTS "branding read" ON storage.objects$$;
    EXECUTE $$DROP POLICY IF EXISTS "branding write" ON storage.objects$$;
    EXECUTE $$DROP POLICY IF EXISTS "branding update" ON storage.objects$$;

    EXECUTE $$DROP POLICY IF EXISTS "receipts owner select" ON storage.objects$$;
    EXECUTE $$CREATE POLICY "receipts owner select" ON storage.objects FOR SELECT TO authenticated
      USING (bucket_id = 'receipts' AND ((storage.foldername(name))[1] = auth.uid()::text OR public._storage_folder_ok((storage.foldername(name))[1], true)))$$;
    EXECUTE $$DROP POLICY IF EXISTS "receipts owner insert" ON storage.objects$$;
    EXECUTE $$CREATE POLICY "receipts owner insert" ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'receipts' AND (storage.foldername(name))[1] = auth.uid()::text)$$;
    EXECUTE $$DROP POLICY IF EXISTS "receipts owner update" ON storage.objects$$;
    EXECUTE $$CREATE POLICY "receipts owner update" ON storage.objects FOR UPDATE TO authenticated
      USING (bucket_id = 'receipts' AND (storage.foldername(name))[1] = auth.uid()::text)
      WITH CHECK (bucket_id = 'receipts' AND (storage.foldername(name))[1] = auth.uid()::text)$$;
    EXECUTE $$DROP POLICY IF EXISTS "receipts owner delete" ON storage.objects$$;
    EXECUTE $$CREATE POLICY "receipts owner delete" ON storage.objects FOR DELETE TO authenticated
      USING (bucket_id = 'receipts' AND (storage.foldername(name))[1] = auth.uid()::text)$$;

    EXECUTE $$DROP POLICY IF EXISTS "branding owner select" ON storage.objects$$;
    EXECUTE $$CREATE POLICY "branding owner select" ON storage.objects FOR SELECT TO authenticated
      USING (bucket_id = 'branding' AND ((storage.foldername(name))[1] = auth.uid()::text OR public._storage_folder_ok((storage.foldername(name))[1], false)))$$;
    EXECUTE $$DROP POLICY IF EXISTS "branding owner insert" ON storage.objects$$;
    EXECUTE $$CREATE POLICY "branding owner insert" ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'branding' AND (storage.foldername(name))[1] = auth.uid()::text)$$;
    EXECUTE $$DROP POLICY IF EXISTS "branding owner update" ON storage.objects$$;
    EXECUTE $$CREATE POLICY "branding owner update" ON storage.objects FOR UPDATE TO authenticated
      USING (bucket_id = 'branding' AND (storage.foldername(name))[1] = auth.uid()::text)
      WITH CHECK (bucket_id = 'branding' AND (storage.foldername(name))[1] = auth.uid()::text)$$;
    EXECUTE $$DROP POLICY IF EXISTS "branding owner delete" ON storage.objects$$;
    EXECUTE $$CREATE POLICY "branding owner delete" ON storage.objects FOR DELETE TO authenticated
      USING (bucket_id = 'branding' AND (storage.foldername(name))[1] = auth.uid()::text)$$;
  END IF;
END $body$;
