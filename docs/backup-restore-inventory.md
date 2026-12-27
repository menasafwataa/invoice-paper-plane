# جرد النسخة الاحتياطية والاسترجاع (٢٧ ديسمبر ٢٠٢٦)

من الكود، مش من التخمين. المصادر:

- التصدير: `src/lib/backup.ts` — `TABLES` (سطر ٥٨)، `EXTRA_TABLES` (٦٤)، `REFERENCE_TABLES` (١٠٩)، `DEVICE_COPIES` (١٥٦)، `deviceRows()` (٣٦٨).
- الاسترجاع على الموبايل: `src/lib/restore-local.ts` — `restoreToDevice()`.
- الاسترجاع على السيرفر: `supabase/migrations/20261219410000_restore_backup_v2_definer.sql` + `restoreSteps()` في `backup.ts` (٢٣٩٨).

## الجدول

| الجدول / النوع | بيتصدّر؟ | بيترجع على الموبايل؟ | بيترجع على السيرفر؟ | ملاحظة |
|---|---|---|---|---|
| products | آه | آه | آه | `qty` = الرقم المخزّن، و`qty_stored` معاه |
| invoice_items | آه | آه (مفتاح مستقل) | آه | مشتق من `readAll("invoices")` لو المرآة فاضية |
| invoices | آه | آه | آه | بالفرع وتفصيل الدفع |
| customers / suppliers | آه | آه | آه | الرصيد الافتتاحي والحد الائتماني |
| payments (سندات) | آه | آه | آه | بالرقم والطريقة والمرجع |
| expenses | آه | آه | آه | |
| quotations / customer_visits | آه | آه | آه | |
| product_categories / price_lists / price_list_prices / warehouses | آه | آه | آه | |
| **stock_movements** | آه (ومشتقة من البنود لو الجدول فاضي) | آه | **لأ** | ٣٠٤ صف على جهاز مينا — مش في `restore_backup_v2` |
| **product_stock** | آه | آه (مع تنضيف المكرر) | **لأ** | أرصدة المخازن |
| **stock_transfers** | آه | آه | **لأ** | |
| cheques | آه | آه | **لأ** | |
| rep_advances | آه | آه | **لأ** | |
| promotions | آه | آه | **لأ** | |
| orders | آه | آه | **لأ** | |
| notifications | آه | آه | **لأ** | |
| wanted_items | آه (سيرفر) | — | **لأ** | مالهاش مرآة على الجهاز |
| member_targets | آه (سيرفر) | — | **لأ** | |
| activity_log | آه (سيرفر) | — | **لأ** | |
| activation_requests | آه (سيرفر) | — | **لأ** | |
| branches | آه (`scope-branches-v1`) | آه | **لأ** | الفروع في `scope.ts` |
| company_settings | آه | آه (بمفتاحه) | **لأ** | |
| role_permissions / user_permissions | آه | آه (بمفتاحه) | **لأ** | الشاشة مش بتقرا المفتاح ده |
| app_settings | آه (بلا أسرار) | آه | آه | |
| companies / company_members | آه (مرجع للقراءة بس) | **لأ** (بالقصد) | **لأ** (بالقصد) | ملف بيمشي على واتساب ما يمنحش أدوار |

## اللي اتصلح في الفرع ده

1. **`backup-numbers.ts`: مجموع الحركات ما كانش بيتحقق أصلًا.** القايمة كانت بتجمع `stock_movements.delta`، والصفوف بتتكتب بعمود `qty` — يعني المجموع صفر على الطرفين، وملف ضيّع كل حركة كان بيعدّي التحقق. بقى `["qty", "delta"]`.
2. **`restore-local.ts`: الجدول اللي الكتابة فيه فشلت كان بيختفي.** `writeOne` كان `catch { return false }` والكود `continue` — فما يدخلش `written` ولا `missing`، و`complete`/`verified` يطلعوا `true` والجدول مش على الجهاز. بقى في `failed` بالاسم والعدد.
3. **تقرير الاسترجاع بقى من القراءة الراجعة، مش من المتغيرات.** بعد كل الكتابة بنقرا المخزن تاني ونقارن العدد بالملف: `notLanded` (اسم + عدد)، `failed`، و`cleaned` (المكرر والحركات الغلط اللي التنضيف شالها). `complete`/`verified` بيسقطوا لو أي جدول فيهم.
4. **`localRestoreLine`**: سطر رابع `not-landed` — «في الملف وما نزلش» ≠ «الملف مش شايله». الشاشة كانت بتقول «الملف مش شايل:» بقايمة فاضية.

## اللي لسه محتاج موافقة (مش اتعمل)

`restore_backup_v2` بترجّع ١٤ جدول بس من ~٤٠ في الملف. الجداول اللي فوقها **`لأ`** في عمود السيرفر مش بتترجع على السيرفر خالص، والاسترجاع بيقول «تم». الإصلاح محتاج migration (تعديل الدالة عشان تكتب `stock_movements` و`product_stock` و`stock_transfers` و`cheques` و`rep_advances` و`promotions` و`orders` و`notifications` و`branches` و`company_settings`) — وممنوع من غير موافقة مينا، فمكتوب هنا كنطاق شغل، مش كملف migration.

البرنامج محلي بالكامل، فالمسار اللي بيستخدمه مينا فعلًا هو `restoreToDevice` — وده بقى مغطّي كل الجداول اللي ليها مكان على الجهاز وبقى يقول اللي مانزلش.
