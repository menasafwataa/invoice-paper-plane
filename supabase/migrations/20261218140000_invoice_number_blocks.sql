-- جدول حجز أرقام الفواتير.
--
-- `sync_live_functions` بيقرا منه (`claim_invoice_number` بيتأكد إن الرقم داخل البلوك المحجوز) وبيكتب
-- فيه (`reserve_invoice_numbers` بيحجز بلوك جديد)، لكن **مفيش `create table` ليه** في الـ٩٥ ميجريشن.
-- يعني على قاعدة مبنية من الصفر: الحجز بيفشل والتحقق بيرمي «invoice number is not in your reserved
-- range» — الفواتير ما بتتقدرش تاخد رقم.
--
-- idempotent: `create table if not exists` + `create index if not exists` + `drop policy if exists`.
create table if not exists public.invoice_number_blocks (
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  first_seq integer not null,
  last_seq integer not null,
  created_at timestamptz not null default now(),
  primary key (company_id, user_id, first_seq)
);

alter table public.invoice_number_blocks enable row level security;

-- كل مستخدم بيشوف بلوكاته هو في شركته؛ الكتابة بتحصل من الدوال (security definer) مش من العميل.
drop policy if exists invoice_number_blocks_read_own on public.invoice_number_blocks;
create policy invoice_number_blocks_read_own on public.invoice_number_blocks
  for select to authenticated
  using (user_id = auth.uid() and company_id in (select company_id from public.company_members where user_id = auth.uid()));

grant select on public.invoice_number_blocks to authenticated;
grant all on public.invoice_number_blocks to service_role;

create index if not exists invoice_number_blocks_lookup
  on public.invoice_number_blocks (company_id, user_id, first_seq, last_seq);
