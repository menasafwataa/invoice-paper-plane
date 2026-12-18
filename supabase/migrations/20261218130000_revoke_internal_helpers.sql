-- Internal helpers that the server calls on its own behalf.
--
-- Each of these is SECURITY DEFINER — it runs with the owner's rights, not the caller's. Every
-- function in `public` gets EXECUTE for PUBLIC by default, and PUBLIC includes anon, so anyone
-- holding the anon key (it ships inside the app) could call them straight through PostgREST:
--   POST /rest/v1/rpc/_apply_stock
-- and move stock on any item, in any company, without signing in — a number nobody typed and
-- nobody can explain afterwards.
--
-- Four of them are also called from functions that run as the caller (save_invoice, update_invoice,
-- delete_invoice), so `authenticated` keeps its grant; that is the signed-in app doing its job.
-- `new_request_code` has no caller at all, so it loses every grant.
revoke execute on function public._apply_stock(uuid, uuid, numeric) from public, anon;
revoke execute on function public._reverse_invoice_stock(uuid) from public, anon;
revoke execute on function public._write_invoice_items(uuid, text, jsonb, uuid) from public, anon;
revoke execute on function public._ensure_main_warehouse(uuid) from public, anon;
revoke execute on function public.new_request_code() from public, anon, authenticated;

grant execute on function public._apply_stock(uuid, uuid, numeric) to authenticated;
grant execute on function public._reverse_invoice_stock(uuid) to authenticated;
grant execute on function public._write_invoice_items(uuid, text, jsonb, uuid) to authenticated;
grant execute on function public._ensure_main_warehouse(uuid) to authenticated;
