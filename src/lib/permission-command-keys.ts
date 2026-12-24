import { t } from "./i18n";

/**
 * **أي مفتاح بيحكم أي أمر.** الكتالوج (`permission-catalog.generated.ts`) بيقول الأوامر اللي في
 * الكود؛ الملف ده بيقول مين المسؤول عن كل واحد. الأمر اللي مفتاحه `null` مفتوح لكل مستخدم — وده
 * مكتوب صريح في الكشف، عشان مينا يشوف الحاجات اللي لسه مالهاش مفتاح بدل ما تتخبّى.
 *
 * اختبار `permission-command-keys.test.ts` بيفشل لو أمر جديد ظهر في الكود وما لوش سطر هنا.
 */
import type { PermissionKey } from "./permissions";

/**
 * **أوامر الواجهة اللي مش دوال كتابة** (٢٤ ديسمبر ٢٠٢٦): الطباعة والتصدير والمشاركة مش في `data.ts`
 * لأنها مش بتكتب في القاعدة، فما كانتش ظاهرة في الكشف. مينا طلب «كل أمر في البرنامج»، فهي داخلة
 * بوصفها **بلا مفتاح**: مفتوح لكل من يفتح الشاشة، والكشف بيقول كده صريح بدل ما يخبّيها.
 *
 * الشاشات اللي كل أمر فيها متأخدة من الكود نفسه (بحث عن `printDoc`/`sharePdf`/`openWhatsapp`/csv
 * في ملفات الشاشات)، مش من قايمة مكتوبة على المزاج.
 */
export interface UiCommand {
  id: string;
  screens: string[];
}

export const UI_COMMANDS: UiCommand[] = [
  {
    id: "printDocument",
    screens: [
      "accounts", "collections", "custody", "expenses", "inventory", "invoice.$id",
      "new-invoice", "new-order", "parties", "payments", "product-movement", "profits",
      "quotations", "reports", "statement.$kind.$id",
    ],
  },
  {
    id: "sharePdf",
    screens: [
      "accounts", "collections", "custody", "expenses", "inventory", "invoice.$id",
      "new-invoice", "new-order", "payments", "profits", "quotations", "reports",
      "statement.$kind.$id",
    ],
  },
  {
    id: "shareWhatsapp",
    screens: [
      "collections", "inventory", "invoice.$id", "orders", "parties", "payments",
      "product-movement", "profits", "reminders", "reports", "settings", "statement.$kind.$id",
    ],
  },
  {
    id: "exportCsv",
    screens: ["collections", "expenses", "statement.$kind.$id"],
  },
];

export const COMMAND_KEYS: Record<string, PermissionKey | null> = {
  // الفواتير: الإنشاء لكل مندوب (شغله)، والتعديل والحذف مفتاح لوحده.
  saveInvoice: null,
  saveInvoiceOnce: null,
  setInvoiceKind: "invoice_edit_delete",
  updateInvoice: "invoice_edit_delete",
  deleteInvoice: "invoice_edit_delete",
  // السندات والتحصيلات
  savePayment: "collections",
  updatePayment: "collections",
  savePaidParts: "collections",
  // الشيكات
  saveCheque: "cheques",
  updateCheque: "cheques",
  collectCheque: "cheques",
  deleteCheque: "cheques",
  // المصروفات
  saveExpense: "expenses",
  updateExpense: "expenses",
  // قوايم الأسعار والعروض
  savePriceList: "price_lists",
  deletePriceList: "price_lists",
  setDefaultPriceList: "price_lists",
  setListPrice: "price_lists",
  setCustomerPriceList: "price_lists",
  savePartialList: "price_lists",
  updateSalePrices: "price_lists",
  savePromotion: "price_lists",
  deletePromotion: "price_lists",
  // الأصناف
  createProducts: "products",
  setProductCategories: "products",
  deleteCategoryRow: "products",
  setProductQty: "products",
  setProductStopped: "products",
  deleteRow: "products",
  // المخزون
  saveStockMovement: "stock",
  transferStock: "stock",
  addWarehouse: "stock",
  removeWarehouse: "stock",
  recordOpeningStock: "stock",
  // الطلبات والعروض والزيارات
  saveOrder: "orders",
  deleteOrder: "orders",
  markOrderInvoiced: "orders",
  addWantedItem: "orders",
  setWantedStatus: "orders",
  saveQuotation: "orders",
  deleteQuotation: "orders",
  markQuotationInvoiced: "orders",
  addVisit: "visits",
  // الفريق
  setMemberRole: "users",
  removeMember: "users",
  transferOwnership: "users",
  setMemberTarget: "users",
  assignMemberBranch: "users",
  // الإعدادات والتنبيهات
  saveSettings: "settings",
  saveCompanyLogo: "settings",
  setNotifyThresholds: "settings",
  markNotificationsRead: "settings",
  // النسخ الاحتياطي
  restorePreview: "backup",
  // العملاء
  setPartyActive: "customers",
  // حسابات: حذف بياناتي/حسابي بيمشي بمسار تأكيد لوحده، مالوش مفتاح بيتوزّع.
  deleteMyData: null,
  deleteMyAccount: null,
  // العهدة والسلف: على مفتاح المخزون زي شاشتها.
  addAdvance: "stock",
  // أوامر الواجهة: مالهاش مفتاح — بتتفتح مع الشاشة اللي جواها.
  printDocument: null,
  sharePdf: null,
  shareWhatsapp: null,
  exportCsv: null,
};

/**
 * اسم كل أمر بالعربي للكشف. الأسماء هنا مش في الشاشة: الشاشة لو فيها أسماء الأوامر، البحث اللي
 * بيربط الأمر بالشاشات (`scripts/permission-catalog.mjs`) هيفتكر إن كل أمر بيتنادى من الكشف.
 */
export function commandLabel(id: string): string {
  return t(COMMAND_LABELS[id] ?? id);
}

export const COMMAND_LABELS: Record<string, string> = {
  saveInvoice: "حفظ فاتورة",
  saveInvoiceOnce: "حفظ فاتورة مرة واحدة",
  setInvoiceKind: "تغيير نوع الفاتورة",
  updateInvoice: "تعديل فاتورة",
  deleteInvoice: "حذف فاتورة",
  savePayment: "حفظ سند",
  updatePayment: "تعديل سند",
  savePaidParts: "حفظ أجزاء مدفوعة",
  saveCheque: "حفظ شيك",
  updateCheque: "تعديل شيك",
  collectCheque: "تحصيل شيك",
  deleteCheque: "حذف شيك",
  saveExpense: "حفظ مصروف",
  updateExpense: "تعديل مصروف",
  savePriceList: "حفظ قايمة أسعار",
  deletePriceList: "حذف قايمة أسعار",
  setDefaultPriceList: "تعيين القايمة الافتراضية",
  setListPrice: "تسعير قايمة",
  setCustomerPriceList: "قايمة أسعار عميل",
  savePartialList: "حفظ قايمة جزئية",
  updateSalePrices: "تحديث أسعار البيع",
  savePromotion: "حفظ عرض",
  deletePromotion: "حذف عرض",
  createProducts: "إضافة أصناف",
  setProductCategories: "تصنيفات الأصناف",
  deleteCategoryRow: "حذف تصنيف",
  setProductQty: "تعديل كمية صنف",
  setProductStopped: "إيقاف صنف",
  deleteRow: "حذف سطر",
  saveStockMovement: "حركة مخزون",
  transferStock: "تحويل مخزون",
  addWarehouse: "إضافة مخزن",
  removeWarehouse: "حذف مخزن",
  recordOpeningStock: "رصيد افتتاحي",
  saveOrder: "حفظ طلبية",
  deleteOrder: "حذف طلبية",
  markOrderInvoiced: "تحويل طلبية لفاتورة",
  addWantedItem: "إضافة صنف مطلوب",
  setWantedStatus: "حالة صنف مطلوب",
  saveQuotation: "حفظ عرض سعر",
  deleteQuotation: "حذف عرض سعر",
  markQuotationInvoiced: "تحويل عرض لفاتورة",
  addVisit: "تسجيل زيارة",
  setMemberRole: "تغيير دور عضو",
  removeMember: "إزالة عضو",
  transferOwnership: "نقل الملكية",
  setMemberTarget: "هدف عضو",
  assignMemberBranch: "فرع عضو",
  saveSettings: "حفظ الإعدادات",
  saveCompanyLogo: "حفظ شعار الشركة",
  setNotifyThresholds: "حدود التنبيه",
  markNotificationsRead: "تعليم التنبيهات مقروءة",
  restorePreview: "فحص نسخة للاسترجاع",
  setPartyActive: "إيقاف/تشغيل طرف",
  deleteMyData: "حذف بياناتي",
  deleteMyAccount: "حذف حسابي",
  addAdvance: "سلفة",
  printDocument: "طباعة",
  sharePdf: "مشاركة PDF",
  shareWhatsapp: "مشاركة واتساب",
  exportCsv: "تصدير CSV",
};
