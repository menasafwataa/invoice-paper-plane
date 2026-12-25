// ملف مولّد — ما تتعدلش بإيد. `node scripts/permission-catalog.mjs` بيكتبه من الكود.
// كل شاشة هنا موجودة كملف في `src/routes/_authenticated/`، وكل أمر دالة كتابة في `data.ts`.

export interface ScreenEntry {
  /** اسم ملف الشاشة من غير `.tsx` — نفس معرّف المسار في الراوتر. */
  id: string;
  path: string;
  /** العنوان العربي اللي الشاشة بتقوله في `head()`. */
  title: string;
  /** مفتاح الصلاحية اللي بيقفل الشاشة كلها، أو null لو مفتوحة لكل مستخدم. */
  gate: string | null;
}

export interface CommandEntry {
  /** اسم دالة الكتابة في `data.ts`. */
  id: string;
  /** الشاشات اللي بتنادي الأمر ده. */
  screens: string[];
}

export const SCREENS: ScreenEntry[] = [
  { id: "about", path: "/about", title: "عن البرنامج", gate: null },
  { id: "accounts", path: "/accounts", title: "الحسابات", gate: "party_balances" },
  { id: "activation-requests", path: "/activation-requests", title: "طلبات التفعيل", gate: "activations" },
  { id: "activity", path: "/activity", title: "سجل النشاط", gate: null },
  { id: "backup", path: "/backup", title: "النسخ الاحتياطي", gate: "backup" },
  { id: "balance-audit", path: "/balance-audit", title: "فحص الأرصدة", gate: "party_balances" },
  { id: "cheques", path: "/cheques", title: "الشيكات", gate: "cheques" },
  { id: "collections", path: "/collections", title: "التحصيلات", gate: "collections" },
  { id: "companies", path: "/companies", title: "الشركات والفروع", gate: "settings" },
  { id: "custody", path: "/custody", title: "العهدة والسلف", gate: "stock" },
  { id: "expenses", path: "/expenses", title: "المصروفات", gate: "expenses" },
  { id: "import-legacy", path: "/import-legacy", title: "استيراد بيانات من برنامج تاني", gate: "settings" },
  { id: "import-sheet", path: "/import-sheet", title: "استيراد من إكسل", gate: "settings" },
  { id: "index", path: "/", title: "الرئيسية", gate: null },
  { id: "install-stats", path: "/install-stats", title: "الأجهزة", gate: null },
  { id: "inventory", path: "/inventory", title: "المخزون", gate: "stock" },
  { id: "invoice.$id", path: "/invoice.:id", title: "تفاصيل الفاتورة", gate: null },
  { id: "invoices", path: "/invoices", title: "الفواتير", gate: null },
  { id: "item-search", path: "/item-search", title: "بحث الأصناف", gate: null },
  { id: "new-invoice", path: "/new-invoice", title: "فاتورة جديدة", gate: "purchase_invoices" },
  { id: "new-order", path: "/new-order", title: "طلبية جديدة", gate: "orders" },
  { id: "notifications", path: "/notifications", title: "التنبيهات", gate: null },
  { id: "orders", path: "/orders", title: "طلبيات", gate: "orders" },
  { id: "parties", path: "/parties", title: "العملاء والموردين", gate: null },
  { id: "payments", path: "/payments", title: "السندات والمدفوعات", gate: "collections" },
  { id: "permission-report", path: "/permission-report", title: "كشف الصلاحيات", gate: "users" },
  { id: "permissions", path: "/permissions", title: "الصلاحيات", gate: "users" },
  { id: "price-lists", path: "/price-lists", title: "قوائم الأسعار", gate: "price_lists" },
  { id: "pricing", path: "/pricing", title: "ضبط سعر البيع", gate: "products" },
  { id: "product-movement", path: "/product-movement", title: "حركة الصنف", gate: "stock" },
  { id: "products", path: "/products", title: "الأصناف", gate: "products" },
  { id: "profit-rank", path: "/profit-rank", title: "الأعلى ربحاً", gate: "profits" },
  { id: "profits", path: "/profits", title: "الأرباح", gate: "profits" },
  { id: "promotions", path: "/promotions", title: "عروض الكميات", gate: "price_lists" },
  { id: "quotations", path: "/quotations", title: "عروض الأسعار", gate: "price_lists" },
  { id: "reminders", path: "/reminders", title: "تذكيرات النهاردة", gate: "collections" },
  { id: "reports", path: "/reports", title: "التقارير", gate: "reports" },
  { id: "settings", path: "/settings", title: "الإعدادات", gate: "settings" },
  { id: "statement.$kind.$id", path: "/statement.:kind.:id", title: "كشف حساب", gate: "party_balances" },
  { id: "uncosted", path: "/uncosted", title: "أصناف من غير تكلفة", gate: "purchase_cost" },
  { id: "visits", path: "/visits", title: "زيارات العملاء", gate: "visits" },
  { id: "warehouses", path: "/warehouses", title: "المخازن والتحويلات", gate: "stock" },
];

export const COMMANDS: CommandEntry[] = [
  { id: "savePartialList", screens: [] },
  { id: "saveCheque", screens: [] },
  { id: "updateCheque", screens: ["cheques"] },
  { id: "collectCheque", screens: [] },
  { id: "deleteCheque", screens: [] },
  { id: "markOrderInvoicedOnDevice", screens: ["new-invoice"] },
  { id: "saveListPriceOnDevice", screens: ["price-lists"] },
  { id: "savePriceList", screens: ["price-lists"] },
  { id: "deletePriceList", screens: [] },
  { id: "setDefaultPriceList", screens: [] },
  { id: "setListPrice", screens: [] },
  { id: "setCustomerPriceList", screens: [] },
  { id: "saveCompanyLogo", screens: ["settings"] },
  { id: "saveSettings", screens: ["settings"] },
  { id: "savePaidParts", screens: ["new-invoice"] },
  { id: "saveInvoice", screens: [] },
  { id: "saveInvoiceOnce", screens: ["new-invoice"] },
  { id: "restorePreview", screens: [] },
  { id: "setInvoiceKind", screens: [] },
  { id: "updateInvoice", screens: ["new-invoice"] },
  { id: "deleteInvoice", screens: [] },
  { id: "recordOpeningStock", screens: [] },
  { id: "createProducts", screens: [] },
  { id: "deleteCategoryRow", screens: [] },
  { id: "setProductCategories", screens: [] },
  { id: "deleteRow", screens: [] },
  { id: "setPartyActive", screens: ["parties"] },
  { id: "savePayment", screens: [] },
  { id: "updatePayment", screens: ["statement.$kind.$id"] },
  { id: "saveExpense", screens: [] },
  { id: "saveStockMovement", screens: [] },
  { id: "updateExpense", screens: [] },
  { id: "addWarehouse", screens: [] },
  { id: "setProductQty", screens: [] },
  { id: "setProductStopped", screens: [] },
  { id: "removeWarehouse", screens: [] },
  { id: "transferStock", screens: [] },
  { id: "markNotificationsRead", screens: ["notifications"] },
  { id: "setNotifyThresholds", screens: ["settings"] },
  { id: "updateSalePrices", screens: [] },
  { id: "saveQuotation", screens: [] },
  { id: "deleteQuotation", screens: [] },
  { id: "saveOrder", screens: [] },
  { id: "deleteOrder", screens: [] },
  { id: "markOrderInvoiced", screens: ["new-invoice"] },
  { id: "markQuotationInvoiced", screens: ["new-invoice"] },
  { id: "addWantedItem", screens: [] },
  { id: "setWantedStatus", screens: [] },
  { id: "addVisit", screens: [] },
  { id: "savePromotion", screens: ["promotions"] },
  { id: "deletePromotion", screens: [] },
  { id: "addAdvance", screens: [] },
  { id: "setMemberTarget", screens: [] },
  { id: "deleteMyData", screens: [] },
  { id: "setMemberRole", screens: [] },
  { id: "assignMemberBranch", screens: [] },
  { id: "removeMember", screens: [] },
  { id: "transferOwnership", screens: [] },
  { id: "deleteMyAccount", screens: ["settings"] },
];
