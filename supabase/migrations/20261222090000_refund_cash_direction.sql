-- **الكاش اللي بيرجع مع المرتجع ما يزوّدش مديونية العميل** (٢٢ ديسمبر ٢٠٢٦).
--
-- `save_invoice_once` بيكتب سند صرف `amount = -refund` من غير `direction`، فالtrigger الافتراضي
-- بيحطها `'in'` للعميل، و`balance_effect` بيطلع `-amount = +refund` — يعني الكاش بيزوّد اللي على
-- العميل بدل ما ينقصه. وفي نفس الوقت `party_balances_full` بتخصم `refund_cash` من سطر المرتجع،
-- فالكاش بيتحسب مرتين بالإشارة الغلط.
--
-- الإصلاح: السند ده يتكتب بـ`direction = 'out'` (فلوس خرجت من الخزنة للعميل). مفيش صف واحد
-- بيتعدّل: دي trigger بتشتغل على الصفوف الجديدة بس، والصفوف القديمة زي ما هي (ومفيش حالات قديمة
-- ظاهرة في تشخيص «مرتجعات كاش مشكوك فيها»).

create or replace function public.fix_refund_voucher_direction()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- سند الصرف اللي بيكتبه حفظ المرتجع: مبلغ سالب، عميل، ملاحظته «إرجاع كاش مرتجع …».
  if new.party_type = 'customer'
     and coalesce(new.amount, 0) < 0
     and new.notes like 'إرجاع كاش مرتجع%'
  then
    new.direction := 'out';
  end if;
  return new;
end;
$$;

drop trigger if exists payments_refund_direction on public.payments;
create trigger payments_refund_direction
  before insert on public.payments
  for each row execute function public.fix_refund_voucher_direction();

comment on function public.fix_refund_voucher_direction() is
  'سند الصرف اللي بيتكتب مع مرتجع كاش بيتسجل باتجاه out، فالـbalance_effect يبقى سالب والكاش ما يزوّدش مديونية العميل (٢٢ ديسمبر ٢٠٢٦).';
