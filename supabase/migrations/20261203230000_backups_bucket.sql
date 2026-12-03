-- Backups per account: a private bucket where each user reads, writes and deletes only the
-- files in his own folder ("<user id>/<file>"). Nobody else, not even a manager, can read them.
-- Safe to run more than once.
DO $body$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'storage') THEN
    EXECUTE $$INSERT INTO storage.buckets (id, name, public) VALUES ('backups', 'backups', false) ON CONFLICT (id) DO NOTHING$$;

    EXECUTE $$DROP POLICY IF EXISTS "backups owner select" ON storage.objects$$;
    EXECUTE $$CREATE POLICY "backups owner select" ON storage.objects FOR SELECT TO authenticated
      USING (bucket_id = 'backups' AND (storage.foldername(name))[1] = auth.uid()::text)$$;
    EXECUTE $$DROP POLICY IF EXISTS "backups owner insert" ON storage.objects$$;
    EXECUTE $$CREATE POLICY "backups owner insert" ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'backups' AND (storage.foldername(name))[1] = auth.uid()::text)$$;
    EXECUTE $$DROP POLICY IF EXISTS "backups owner delete" ON storage.objects$$;
    EXECUTE $$CREATE POLICY "backups owner delete" ON storage.objects FOR DELETE TO authenticated
      USING (bucket_id = 'backups' AND (storage.foldername(name))[1] = auth.uid()::text)$$;
  END IF;
END
$body$;
