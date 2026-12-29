-- **المرتجع اللي بيزيد عن اللي اتباع: يتسجّل ويتعلّم، ما يترفضش** (٣٠ ديسمبر ٢٠٢٦، قرار مينا).
--
-- الجهاز بيمنع المرتجع الزيادة من زمان (الشاشة ومسار الحفظ، `item-writes.ts`). السيرفر ماكانش
-- بيفحص خالص، فمستند جاي من نسخة قديمة أو من مسار تاني كان بيتقبل بلا أثر.
--
-- القرار: **ما نرفضش الحفظ أبدًا** — رفض مستند رجل كتبه أسوأ من مرتجع زيادة — بس ما نسيبوش صامت:
-- المستند بيتحفظ زي ما هو، وبيتعلّم بعلامة فيها الكمية اللي زادت عن المباع والسبب، وتظهر في قايمة
-- يفتحها. **مفيش صف بيانات بيتغيّر هنا**: العمود جديد وفاضي، والدالة بتكتب العلامة بس.
--
-- الوحدة: كل حاجة بتتحول للوحدة الأساسية (`qty × unit_factor`) عشان كرتونة مقابل قطع ما تتقارنش غلط.
--
-- ROLLBACK: `alter table public.invoices drop column if exists return_flag;` + `drop function`.

alter table public.invoices add column if not exists return_flag jsonb;

create or replace function public.flag_return_excess(p_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $function$
declare
  cid uuid := public.my_company_id();
  v_inv public.invoices;
  v_flag jsonb;
  v_total numeric;
begin
  select * into v_inv from public.invoices where id = p_id and company_id = cid;
  -- مش مرتجع، ولا مرتجع من غير فاتورة أصل: مفيش حاجة نقارن بيها. ما بنرميش استثناء.
  if not found or v_inv.invoice_type not in ('sale_return', 'purchase_return') or v_inv.ref_invoice_id is null then
    return null;
  end if;

  with sold as (
    select it.product_id, sum(coalesce(it.qty, 0) * coalesce(it.unit_factor, 1)) as qty
    from public.invoice_items it
    where it.invoice_id = v_inv.ref_invoice_id and it.product_id is not null
    group by it.product_id
  ), returned as (
    select it.product_id, sum(coalesce(it.qty, 0) * coalesce(it.unit_factor, 1)) as qty
    from public.invoice_items it
    join public.invoices r on r.id = it.invoice_id
    where r.company_id = cid
      and r.ref_invoice_id = v_inv.ref_invoice_id
      and r.invoice_type = v_inv.invoice_type
      and it.product_id is not null
    group by it.product_id
  ), both_sides as (
    select coalesce(s.product_id, rr.product_id) as product_id,
           round(coalesce(s.qty, 0), 2) as sold,
           round(coalesce(rr.qty, 0), 2) as returned
    from sold s
    full outer join returned rr on rr.product_id = s.product_id
  )
  select jsonb_agg(jsonb_build_object('product_id', b.product_id, 'sold', b.sold, 'returned', b.returned,
                                      'excess', round(b.returned - b.sold, 2))
                   order by (b.returned - b.sold) desc),
         round(sum(b.returned - b.sold), 2)
    into v_flag, v_total
  from both_sides b
  where b.returned - b.sold > 0.004;

  if v_flag is null then
    -- مستند سليم: العلامة بتتشال لو كانت موجودة من قبل (تعديل رجّع الكميات للحد).
    if v_inv.return_flag is not null then
      update public.invoices set return_flag = null where id = v_inv.id;
    end if;
    return null;
  end if;

  v_flag := jsonb_build_object(
    'at', now(),
    'reason', format('مرتجع بزيادة عن المباع: %s وحدة أساسية في %s صنف', v_total, jsonb_array_length(v_flag)),
    'items', v_flag
  );
  update public.invoices set return_flag = v_flag where id = v_inv.id;
  return v_flag;
end;
$function$;

grant execute on function public.flag_return_excess(uuid) to authenticated;
