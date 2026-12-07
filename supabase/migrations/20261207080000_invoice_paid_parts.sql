-- الفاتورة نفسها: المدفوع وقت الحفظ ممكن يكون أكتر من طريقة دفع (نقدي + إنستا باي + محفظة).
--
-- القاعدة اللي بتحكم الفلوس في البرنامج: الفلوس اللي بتوصل وقت الفاتورة أو قبله بتسكن على الفاتورة،
-- والفلوس اللي بتوصل بعدها بتسكن في صف في public.payments. مفيش حاجة بتكتب الاتنين.
-- عشان كده paid_amount هو صاحب المبلغ (وبيفضل زي ما هو)، و paid_parts هو التفصيل بس:
--   [{ "method": "نقدي", "amount": 500, "reference": null }, ...]
-- ولا حاجة بتقرأ paid_parts كرقم: التفصيل للعرض والطباعة، والمبلغ دايماً من paid_amount.
-- الفواتير القديمة paid_parts بتاعها null، ومعناها «مدفوع مع الفاتورة» من غير طريقة مسجّلة.
-- شغّله مرة واحدة في محرر SQL. آمن لو اتشغّل تاني.

alter table public.invoices add column if not exists paid_parts jsonb;

comment on column public.invoices.paid_parts is
  'Breakdown of paid_amount by method. Display only: the amount itself stays in paid_amount, so the money is never counted twice.';
