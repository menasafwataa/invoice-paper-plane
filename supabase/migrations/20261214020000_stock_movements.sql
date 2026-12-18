-- سجل حركة المخزون (stock_movements): سطر لكل تغيير في كمية صنف مش جاي من فاتورة أو تحويل مخزن.
--
-- المشكلة اللي بيحلها: الجرد وتعديل الكمية بإيد المستخدم بيغيّروا products.qty من غير ما يسيبوا
-- أي أثر، فشاشة «حركة الصنف» بتستنتج الرصيد الافتتاحي من الرصيد الحالي ناقص الحركات، وأي تعديل يدوي
-- بيظهر كفرق مجهول السبب بين الافتتاحي والواقع.
--
-- الملف ده **ما بيلمسش المخزون نفسه**: مفيش trigger بيغيّر products.qty ولا product_stock، ومفيش
-- دالة بتتحسب. الجدول سجل للقراءة والكتابة من الشاشة بس، والتطبيق هو اللي بيكتب فيه.
--
-- السجل **ملحق فقط (append-only)**: مفيش سياسة update ولا delete، فسطر الحركة ما بيتعدلش ولا
-- بيتمسح. لو الصنف نفسه اتمسح، سطوره بتتمسح معاه (on delete cascade) لأنها بقت بلا معنى.
--
-- إعادة الإرسال: التطبيق بيكتب أوفلاين وبيبعت بعدين، وكل سطر معاه `client_id` من الجهاز، و
-- `unique (company_id, client_id)` بيخلّي إعادة الإرسال ما تعملش سطر تاني.
--
-- شغّل الملف مرة واحدة، وآمن لو اتشغّل تاني.

create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  client_id uuid,
  user_id uuid not null default auth.uid(),
  company_id uuid not null default public.my_company_id(),
  branch_id uuid,
  product_id uuid not null references public.products(id) on delete cascade,
  warehouse_id uuid references public.warehouses(id) on delete set null,
  qty_before numeric not null,
  qty_after numeric not null,
  delta numeric not null,
  -- The row has to agree with itself: a before, an after and a difference that do not add up make
  -- the whole log worthless, and a log nobody can trust is worse than no log.
  constraint stock_movements_delta_matches check (delta = qty_after - qty_before),
  kind text not null check (kind in ('count', 'manual', 'opening', 'import')),
  note text,
  reference text,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);

-- Self-healing: if an older copy of this table already exists, add anything the app writes.
alter table public.stock_movements add column if not exists client_id uuid;
alter table public.stock_movements add column if not exists user_id uuid default auth.uid();
alter table public.stock_movements add column if not exists company_id uuid default public.my_company_id();
alter table public.stock_movements add column if not exists branch_id uuid;
alter table public.stock_movements add column if not exists product_id uuid;
alter table public.stock_movements add column if not exists warehouse_id uuid;
alter table public.stock_movements add column if not exists qty_before numeric;
alter table public.stock_movements add column if not exists qty_after numeric;
alter table public.stock_movements add column if not exists delta numeric;
alter table public.stock_movements add column if not exists kind text;
alter table public.stock_movements add column if not exists note text;
alter table public.stock_movements add column if not exists reference text;
alter table public.stock_movements add column if not exists created_by uuid default auth.uid();
alter table public.stock_movements add column if not exists created_at timestamptz default now();

-- The same two rules for a table that already existed before this file: the constraint has to be
-- there whichever way the table was made, or the log is only guarded on a fresh database.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'stock_movements_delta_matches'
      and conrelid = 'public.stock_movements'::regclass
  ) then
    alter table public.stock_movements
      add constraint stock_movements_delta_matches check (delta = qty_after - qty_before);
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'stock_movements_kind_check'
      and conrelid = 'public.stock_movements'::regclass
  ) then
    alter table public.stock_movements
      add constraint stock_movements_kind_check check (kind in ('count', 'manual', 'opening', 'import'));
  end if;
end $$;

-- The screen reads one item's history, newest first.
create index if not exists stock_movements_product_idx
  on public.stock_movements (company_id, product_id, created_at desc);
create index if not exists stock_movements_company_idx
  on public.stock_movements (company_id, created_at desc);

-- A replayed write from a phone with no signal lands once.
create unique index if not exists stock_movements_client_id_key
  on public.stock_movements (company_id, client_id)
  where client_id is not null;

alter table public.stock_movements enable row level security;

drop policy if exists "company stock movements select" on public.stock_movements;
drop policy if exists "company stock movements insert" on public.stock_movements;

create policy "company stock movements select" on public.stock_movements for select to authenticated
  using (company_id = public.my_company_id());
create policy "company stock movements insert" on public.stock_movements for insert to authenticated
  with check (company_id = public.my_company_id());

-- No update and no delete on purpose: a movement that happened is a fact, and a log that can be
-- edited afterwards is not a log.
