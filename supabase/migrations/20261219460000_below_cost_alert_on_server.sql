-- 20261219460000_below_cost_alert_on_server.sql
--
-- **تنبيه «اتباع بأقل من التكلفة» بقى على السيرفر** (١٩ ديسمبر ٢٠٢٦).
--
-- كان بيتحسب في التطبيق (`alertBelowCost` في `data.ts`) بجلسة **المندوب** بعد الحفظ. وبعد ما
-- اتسحبت قراءة `products.cost_price` من المستخدمين (`20261219450000`)، النداء ده بقى يفشل وبيتبلع
-- في `.catch` — يعني **الفواتير اللي المندوب بيسجلها بأقل من التكلفة ما كانش هيطلع عليها تنبيه
-- للمالك**، وده كسر قاعدة مثبتة عند مينا (المدير لازم يعرف).
--
-- الحل: التنبيه بيتحسب **وقت الكتابة** جوه التريجر `_notify_on_invoice` (شغال `security definer`)،
-- في نفس معاملة الحفظ:
--   • المقارنة بـ`unit_cost` **المجمّد على السطر** — نفس الرقم اللي الربح بيتحسب بيه.
--   • **مش بيمنع الحفظ** (تحذير مش حاجز) — التريجر AFTER، ولو الإدخال فشل لأي سبب الحفظ بيكمّل.
--   • تنبيه واحد لكل فاتورة (فحص `NOT EXISTS` قبل الإدخال) — إعادة الحفظ ما بتكرّرش التنبيه.
--   • للمبيعات بس (`cash_sale`/`credit_sale`) — مش للمرتجعات ولا المشتريات.
--
-- **خطوات تحقق:**
--   1) مندوب يسجّل فاتورة بسعر أقل من تكلفة الصنف → صف `notifications` بـ`kind='below_cost'` موجود.
--   2) نفس الفاتورة تتعدّل وتتحفظ تاني → **صف واحد بس** (مش اتنين).
--   3) الحفظ نفسه **بينجح** (مفيش استثناء من التريجر).
--   4) فاتورة بسعر أعلى من التكلفة → مفيش صف.
--
-- ROLLBACK: أعِد تعريف `_notify_on_invoice` من `20261201170000_batch7.sql` كما هو (بيانات التنبيهات
-- اللي اتكتبت بتفضل — إعادة التعريف ما بتمسحش صفوف).

create or replace function public._notify_on_invoice()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_over numeric; v_pct numeric;
  v_lines text;
begin
  select notify_invoice_over, notify_discount_pct into v_over, v_pct from public.companies where id = new.company_id;
  if new.invoice_type in ('cash_sale','credit_sale') and coalesce(v_over, 5000) > 0 and new.total >= coalesce(v_over, 5000) then
    insert into public.notifications (company_id, kind, message, actor, entity_id)
    values (new.company_id, 'large_invoice', 'فاتورة كبيرة: ' || coalesce(new.number,'') || ' بقيمة ' || new.total, new.created_by, new.id);
  end if;
  if new.subtotal > 0 and coalesce(v_pct, 3) > 0 and new.discount / new.subtotal * 100 >= coalesce(v_pct, 3) then
    insert into public.notifications (company_id, kind, message, actor, entity_id)
    values (new.company_id, 'high_discount', 'خصم مرتفع (' || round(new.discount / new.subtotal * 100, 1) || '%) على فاتورة ' || coalesce(new.number,''), new.created_by, new.id);
  end if;

  -- **بيع بأقل من التكلفة**: السعر أقل من التكلفة المجمّدة على نفس السطر. التنبيه للمالك/المدير
  -- (سياسة القراءة على `notifications` بتخليهم بس يشوفوه)، والحفظ ما بيتوقفش.
  if new.invoice_type in ('cash_sale','credit_sale') then
    if not exists (
      select 1 from public.notifications n
       where n.entity_id = new.id and n.kind = 'below_cost'
    ) then
      select string_agg(
               'بيع بأقل من التكلفة: ' || it.product_name ||
               ' — البيع ' || round(it.price, 2) || ' والشراء ' || round(it.unit_cost, 2) ||
               ' (فرق ' || round(it.unit_cost - it.price, 2) || ')',
               ' • ' order by it.id)
        into v_lines
        from public.invoice_items it
       where it.invoice_id = new.id
         and coalesce(it.unit_cost, 0) > 0
         and coalesce(it.price, 0) < it.unit_cost;
      if v_lines is not null then
        insert into public.notifications (company_id, kind, message, actor, entity_id)
        values (new.company_id, 'below_cost',
                v_lines
                || case when new.number is not null then ' • فاتورة ' || new.number else '' end
                || case when new.party_name is not null then ' • العميل: ' || new.party_name else '' end,
                new.created_by, new.id);
      end if;
    end if;
  end if;
  return new;
end $$;
