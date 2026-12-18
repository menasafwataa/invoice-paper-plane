-- شيك واحد = دفعة واحدة.
--
-- `collectCheque` بيسجّل وصل قبض بمعرّف بيتعمل على الجهاز، وبيحوّل الشيك لـ«محصل». جهازين (أو
-- ضغطتين على نفس الجهاز بلا نت) كانوا بيسجّلوا وصلين لنفس الشيك والعميل بيتخصم مرتين. الشرط على
-- الحالة في الكود (`where status = 'pending'`) بيمنع التحويل التاني؛ الفهرس ده بيمنع التكرار على
-- مستوى القاعدة كمان، عشان ما يتخطاش من مسار تاني.
create unique index if not exists cheques_payment_id_key
  on public.cheques (payment_id)
  where payment_id is not null;
