/**
 * **أي مفتاح بيحكم أي أمر.** الكتالوج (`permission-catalog.generated.ts`) بيقول الأوامر اللي في
 * الكود؛ الملف ده بيقول مين المسؤول عن كل واحد. الأمر اللي مفتاحه `null` مفتوح لكل مستخدم — وده
 * مكتوب صريح في الكشف، عشان مينا يشوف الحاجات اللي لسه مالهاش مفتاح بدل ما تتخبّى.
 *
 * اختبار `permission-command-keys.test.ts` بيفشل لو أمر جديد ظهر في الكود وما لوش سطر هنا.
 */
import type { PermissionKey } from "./permissions";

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
};
