-- **منع مسح أي عميل أو مورد في حسابه فواتير أو سندات** (مينا، ١٨ ديسمبر ٢٠٢٦).
--
-- مديونية ١٩٥٠ بقت ٩٥٠ بعد ما اتحذف عميل: الحذف كان بيمسح الطرف وسايب مستنداته بلا صاحب، أو
-- بيمسحها معاه. التاريخ المالي مش بيتشالش — الطرف اللي مش شغال معاه بيتوقف، ويفضل تاريخه.
--
-- الفحص في القاعدة كمان مش في الشاشة بس: مسار تاني (استيراد، SQL، تطبيق قديم) ما بيتخطاهوش.

alter table public.customers add column if not exists active boolean not null default true;
alter table public.suppliers add column if not exists active boolean not null default true;

create or replace function public.guard_party_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind text := case when tg_table_name = 'customers' then 'customer' else 'supplier' end;
  v_docs integer := 0;
begin
  -- الفواتير والسندات بتربط بالطرف بالـid، وطرف واحد ممكن يكون في جدول واحد بس.
  select count(*) into v_docs from public.invoices where party_id = old.id;
  if v_docs = 0 then
    select count(*) into v_docs from public.payments where party_id = old.id;
  end if;
  if v_docs = 0 then
    select count(*) into v_docs from public.cheques where customer_id = old.id;
  end if;
  if v_docs > 0 then
    raise exception 'PARTY_HAS_DOCUMENTS: مش هينفع تمسح % — عليه فواتير/سندات. لو مش شغال معاه، استخدم إيقاف بدل الحذف.',
      coalesce(old.name, v_kind)
      using errcode = 'restrict_violation';
  end if;
  return old;
end;
$$;

drop trigger if exists guard_customer_delete on public.customers;
create trigger guard_customer_delete before delete on public.customers
  for each row execute function public.guard_party_delete();

drop trigger if exists guard_supplier_delete on public.suppliers;
create trigger guard_supplier_delete before delete on public.suppliers
  for each row execute function public.guard_party_delete();

-- الشيكات: `on delete cascade` كان بيمسح تاريخ الشيكات مع الطرف لو الفحص اتخطى. `set null`
-- بيسيب الشيك في الكشف باسمه، والفحص فوق بيمنع الحذف أصلاً.
alter table public.cheques drop constraint if exists cheques_customer_id_fkey;
alter table public.cheques add constraint cheques_customer_id_fkey
  foreign key (customer_id) references public.customers(id) on delete set null;
