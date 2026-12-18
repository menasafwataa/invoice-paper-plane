-- **صلاحيات الكتابة للجداول اللي الميجريشنز عملتها ونسيت الـgrant** — من غيرها البرنامج مش بيحفظ
-- خالص على أي قاعدة مبنية من الريبو (مراجعة على قاعدة حقيقية، ١٨ ديسمبر ٢٠٢٦).
--
-- `save_invoice_once` بتمرّر `p_client_id` دايمًا من التطبيق، والدالة `SECURITY INVOKER`، فأول
-- `insert into invoice_saves` بيرجع `permission denied for table invoice_saves` — يعني **حفظ أي
-- فاتورة جديدة بيفشل**. ونفس الحكاية للشيكات وقوايم الأسعار وحركة المخزون والتحويلات والسجل.
--
-- «١١٢ ميجريشن صفر فاشل» مش دليل إن البرنامج شغال: الميجريشنز بتنجح والسطور اللي بتكتب في الجداول
-- دي بترفض. الـRLS فضلت زي ما هي — ده grant على مستوى الجدول بس.

grant select, insert, update, delete on public.invoice_saves to authenticated;
grant select, insert, update, delete on public.cheques to authenticated;
grant select, insert, update, delete on public.price_lists to authenticated;
grant select, insert, update, delete on public.price_list_prices to authenticated;
grant select, insert, update, delete on public.stock_movements to authenticated;
grant select, insert, update, delete on public.stock_transfers to authenticated;
grant select, insert, update, delete on public.activity_log to authenticated;
grant select, insert, update, delete on public.product_stock to authenticated;
grant select, insert, update, delete on public.invoice_number_blocks to authenticated;

-- **`payments.invoice_id`**: الكود بيبعته في السند (كشف الحساب) والعمود مش موجود في الريبو خالص —
-- `insert into payments(..., invoice_id)` → `column "invoice_id" ... does not exist`. وده معناه إن
-- قاعدة مينا متقدّمة عن الريبو، أو إن السند اللي مربوط بفاتورة مش بيتحفظ.
alter table public.payments add column if not exists invoice_id uuid references public.invoices(id) on delete set null;
create index if not exists payments_invoice_idx on public.payments (invoice_id);

-- مصروف بالسالب: مفيش قيد على `amount`، ومصروف `-500` بيتقبل و`member_cash` بقت `spent = -405`.
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.expenses'::regclass and conname = 'expenses_amount_positive'
  ) then
    alter table public.expenses add constraint expenses_amount_positive check (amount > 0) not valid;
  end if;
end $$;
