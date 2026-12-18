# رفع المشروع إلى GitHub من الهاتف فقط
GitHub لا يفك ملف ZIP من المتصفح، فالطريقة الأبسط Codespaces (متصفح الهاتف، مجاني حتى حد شهري):
1. افتح المستودع invoice-paper-plane في GitHub (وضع "عرض سطح المكتب" في المتصفح) > زر Code > Codespaces > Create.
2. اسحب ملف ZIP إلى مستكشف الملفات، ثم في الطرفية: `unzip -o المندوب.zip -d tmp && cp -r tmp/*/. . && rm -rf tmp المندوب.zip`
3. `git checkout -b almandoub-update && git add -A && git commit -m "تحديث" && git push -u origin almandoub-update`
4. افتح Pull Request وراجع التغييرات ثم Merge. Lovable يتزامن مع main تلقائياً.
5. طبّق ملفات SQL من supabase/migrations قبل أن تعمل الميزات الجديدة.
بديل: يعطيني GitHub token بصلاحية هذا المستودع فقط عبر رابط آمن، فأرفع فرعاً للمراجعة.
