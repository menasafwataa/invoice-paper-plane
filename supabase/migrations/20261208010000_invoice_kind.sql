-- تغيير نوع الفاتورة (نقدي/آجل) من شاشة التعديل.
--
-- النوع لوحده مش بيحرّك فلوس: الرصيد بيتحسب total - paid_amount. اللي بيحرّك الرصيد هو المدفوع،
-- فالاتنين بيتغيّروا مع بعض في خطوة واحدة: نقدي = مدفوعة بالكامل، آجل = كلها دين.
--
-- والسجل (activity_log) بقى بيكتب ملاحظة لو العملية جاية من دالة بتقول إيه اللي اتغير، من غير ما
-- نغيّر شكل السجل نفسه.
--
-- شغّل الملف مرة واحدة في محرر SQL. آمن لو اتشغّل تاني.

alter table public.activity_log add column if not exists note text;

-- نفس دالة السجل القديمة، وبقت تقرا الملاحظة من إعداد الجلسة لو الدالة اللي بتحفظ حددتها.
create or replace function public._log_activity()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_action text := case tg_op when 'insert' then 'create' when 'update' then 'update' else 'delete' end;
  v_label text;
  v_company uuid;
  v_note text := nullif(current_setting('app.activity_note', true), '');
begin
  if tg_op = 'delete' then
    v_company := old.company_id;
    v_label := coalesce(old.id::text, '');
  else
    v_company := new.company_id;
    v_label := coalesce(new.id::text, '');
  end if;
  insert into public.activity_log (company_id, actor, action, entity, entity_label, note)
  values (v_company, auth.uid(), v_action, tg_table_name, v_label, v_note);
  return coalesce(new, old);
end;
$$;

create or replace function public.set_invoice_kind(p_id uuid, p_kind text)
returns public.invoices
language plpgsql security invoker set search_path = public as $$
declare
  uid uuid := auth.uid();
  cid uuid := public.my_company_id();
  v_inv public.invoices;
  v_total numeric;
  v_paid numeric;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if cid is null then raise exception 'no company'; end if;
  if p_kind not in ('cash_sale','credit_sale') then raise exception 'invalid kind'; end if;
  select * into v_inv from public.invoices where id = p_id and company_id = cid for update;
  if not found then raise exception 'invoice not found'; end if;
  if v_inv.invoice_type not in ('cash_sale','credit_sale') then raise exception 'not a sale'; end if;
  if exists (select 1 from public.invoices where ref_invoice_id = p_id and company_id = cid) then
    raise exception 'invoice has returns and cannot change type';
  end if;
  if v_inv.invoice_type = p_kind then return v_inv; end if;
  v_total := round(coalesce(v_inv.total, 0), 2);
  v_paid := case when p_kind = 'cash_sale' then v_total else 0 end;
  perform set_config(
    'app.activity_note',
    'نوع الفاتورة: ' || case when v_inv.invoice_type = 'cash_sale' then 'نقدي' else 'آجل' end
      || ' → ' || case when p_kind = 'cash_sale' then 'نقدي' else 'آجل' end,
    true);
  -- الرقم ما بيتغيّرش هنا بقصد: الرقم نهائي من لحظة الطباعة، وبادئته (CS/CR) بتفضل بادئة النوع اللي
  -- اتعملت بيه الفاتورة. النوع بيتقرا من invoice_type في كل شاشة وكل ورقة، ومفيش حاجة بتستنتج النوع
  -- من بادئة الرقم. عشان كده فاتورة اتغيّر نوعها بيفضل رقمها القديم، وده صح.
  update public.invoices
     set invoice_type = p_kind,
         paid_amount = v_paid,
         -- فاتورة بقت آجل ملهاش تقسيم طرق دفع، والفلوس اللي كانت عليها بقت دين.
         paid_parts = case when p_kind = 'cash_sale' then paid_parts else null end
   where id = p_id and company_id = cid
   returning * into v_inv;
  perform set_config('app.activity_note', '', true);
  return v_inv;
end;
$$;

revoke execute on function public.set_invoice_kind(uuid, text) from public, anon;
grant execute on function public.set_invoice_kind(uuid, text) to authenticated;

-- للتأكد بعد التشغيل: لازم تبان الملاحظة على سطر السجل الجديد.
select id, action, entity, entity_label, note, created_at
  from public.activity_log order by id desc limit 5;
