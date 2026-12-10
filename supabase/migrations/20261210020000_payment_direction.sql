-- Voucher direction, step 1: the record learns which way the money moved.
--
-- Today a payment has no direction. The party type decides it: a customer payment always means money
-- in, a supplier payment always means money out, and the balance always subtracts the amount. That is
-- why a customer can only be given «سند قبض» and a supplier only «سند صرف».
--
-- This migration adds the direction and the signed effect, and changes NO number:
--   * every existing row is filled with the direction its party type already implies, so its effect on
--     the balance is exactly what it was;
--   * balance_effect is generated, so the sign is decided in one place and cannot drift between the
--     dozen queries that read payments;
--   * a BEFORE INSERT trigger fills the direction when an insert does not name it, which is what keeps
--     phones still running the current APK writing payments that mean what they mean today.
--
-- The functions that read payments are switched over in a separate migration, so each step can be
-- proved on its own with supabase/proofs/voucher-direction-{before,after}.sql.

-- 1. the column, nullable for the length of the backfill
alter table public.payments add column if not exists direction text;

-- 2. fill it from what the maths already means. Not a guess: every row in the table was written by a
--    screen that only offers the party's normal direction, and the balance formula subtracts it.
--
--    The update runs with the table's own triggers switched off for its duration. Without that, the
--    activity trigger on this table fires once per row: 8,404 rows on the live database would arrive in
--    his feed as 8,404 "payment updated" entries for a migration that changed no number. The block
--    disables exactly the triggers it found and turns exactly those back on, so a trigger that was
--    already off stays off, and because DDL inside a transaction rolls back, a failed run leaves the
--    table as it found it.
do $$
declare
  trg record;
  switched_off text[] := '{}';
begin
  for trg in
    select t.tgname
    from pg_trigger t
    where t.tgrelid = 'public.payments'::regclass
      and not t.tgisinternal
  loop
    execute format('alter table public.payments disable trigger %I', trg.tgname);
    switched_off := switched_off || trg.tgname;
  end loop;

  update public.payments
     set direction = case when party_type = 'customer' then 'in' else 'out' end
   where direction is null;

  for i in 1 .. coalesce(array_length(switched_off, 1), 0) loop
    execute format('alter table public.payments enable trigger %I', switched_off[i]);
  end loop;
end;
$$;

-- 3. then it is required and it is one of the two
alter table public.payments alter column direction set not null;
alter table public.payments drop constraint if exists payments_direction_check;
alter table public.payments
  add constraint payments_direction_check check (direction in ('in', 'out'));

-- 4. an insert that does not name a direction gets its party type's normal one. This is the line that
--    keeps an older app safe: it writes a payment with no direction, and the server reads it exactly
--    as it reads that payment today.
create or replace function public.payments_set_direction() returns trigger
language plpgsql
as $$
begin
  if new.direction is null then
    new.direction := case when new.party_type = 'customer' then 'in' else 'out' end;
  end if;
  return new;
end;
$$;

drop trigger if exists payments_set_direction on public.payments;
create trigger payments_set_direction
  before insert on public.payments
  for each row execute function public.payments_set_direction();

-- 5. the signed effect, computed once. A voucher in the party's normal direction subtracts from the
--    balance; the opposite direction adds. For every row that existed before this migration the two
--    are the same number, which is what the before/after proof checks row by row.
alter table public.payments
  add column if not exists balance_effect numeric
  generated always as (
    case
      when (party_type = 'customer' and direction = 'in')
        or (party_type = 'supplier' and direction = 'out')
      then -amount
      else amount
    end
  ) stored;

comment on column public.payments.direction is
  'Which way the money moved: in = we received it, out = we paid it. The party type no longer decides.';
comment on column public.payments.balance_effect is
  'Signed effect on the party balance: negative in the party''s normal direction, positive in the opposite one. Generated, never written by hand.';
