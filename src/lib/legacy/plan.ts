import { importNorm } from "../import-norm";
import { legacyUuid } from "./uuid";
import type { NormalizedImport, ImportedInvoice } from "./model";
import { round2 } from "../format";

/** Normalized Arabic name for matching (dedupe against existing rows). */
export function normalizeName(name: string): string {
  // نسخة `import_norm` في القاعدة بالحرف (شوف `import-norm.ts`).
  return importNorm(name);
}

export interface ExistingParty {
  id: string;
  kind: "customer" | "supplier";
  /** what the row already carries as an opening balance (may come from an earlier Excel import) */
  opening_balance: number;
}

export interface ExistingData {
  /** normalized product name -> product id */
  products: Map<string, string>;
  /**
   * match key -> every existing row with that name. More than one row of the same kind means the
   * name is ambiguous and nothing may be attached to a guess.
   */
  parties: Map<string, ExistingParty[]>;
}

/** Same normalization the SQL import uses (public.import_norm): no hamza forms, no taa marbuta. */
export function matchKey(name: string): string {
  // كانت بتحوّل ى لـا (والكومنت بيقول مطابق للقاعدة وهو مش): «مصطفى» عندها = «مصطفا»،
  // و«مصطفي» عند القاعدة. تطبيع واحد في كل حتة دلوقتي.
  return importNorm(name);
}

export interface PartyMatch {
  name: string;
  kind: "customer" | "supplier";
  state: "matched" | "new" | "conflict";
  /** why it could not be matched cleanly, when state is "conflict" */
  reason?: string;
  /** the existing row this party was matched to */
  existingId?: string;
  /** a balance already on the matched row that the imported ledger replaces */
  clearsBalance?: number;
}

export interface PlanContext {
  companyId: string;
  userId: string;
  existing: ExistingData;
}

export interface PlannedProduct {
  id: string;
  user_id: string;
  company_id: string;
  name: string;
  code: string | null;
  unit: string;
  cost_price: number;
  sale_price: number;
  qty: number;
  min_qty: number;
  unit2_name: null;
  unit2_factor: null;
  unit2_price: null;
}

export interface PlannedParty {
  id: string;
  user_id: string;
  company_id: string;
  name: string;
  phone: null;
  address: null;
  opening_balance: number;
}

export interface PlannedInvoiceRow {
  id: string;
  user_id: string;
  company_id: string;
  created_by: string;
  number: string;
  invoice_type: "cash_sale" | "credit_sale" | "purchase";
  party_id: string | null;
  party_name: string | null;
  party_phone: null;
  subtotal: number;
  discount: number;
  extra_charges: [];
  extra_total: number;
  total: number;
  paid_amount: number;
  notes: string | null;
  stock_applied: false;
  ref_invoice_id: null;
  warehouse_id: null;
  created_at: string;
}

export interface PlannedItemRow {
  id: string;
  user_id: string;
  company_id: string;
  created_by: string;
  invoice_id: string;
  product_id: string | null;
  product_name: string;
  unit: string;
  qty: number;
  price: number;
  total: number;
  discount: number;
  unit_factor: number;
  unit_cost: number;
  promo_id: null;
  promo_name: null;
  promo_kind: null;
  promo_discount: number;
  created_at: string;
}

export interface PlannedPaymentRow {
  id: string;
  user_id: string;
  company_id: string;
  created_by: string;
  party_type: "customer" | "supplier";
  party_id: string;
  party_name: string;
  amount: number;
  notes: string | null;
  created_at: string;
}

export interface ReconRow {
  name: string;
  kind: "customer" | "supplier";
  expected: number;
  computed: number;
  ok: boolean;
}

export interface ImportPlan {
  formatLabel: string;
  products: PlannedProduct[];
  customers: PlannedParty[];
  suppliers: PlannedParty[];
  invoices: PlannedInvoiceRow[];
  items: PlannedItemRow[];
  payments: PlannedPaymentRow[];
  recon: ReconRow[];
  /** how each source party landed: matched to an existing row, new, or a listed conflict */
  partyMatches: PartyMatch[];
  /** matched rows whose old opening balance the imported ledger replaces (zeroed in the commit) */
  zeroCustomers: string[];
  zeroSuppliers: string[];
  warnings: string[];
  /** فواتير اتستوردت بإجمالي وصفر بند — للعرض في شاشة الاستيراد (مفتاح محلي، مش عمود في القاعدة). */
  linesReview: Array<{ number: string | null; total: number; linesSum: number; type: string | null; at: string | null; from: "import" | "restore" }>;
  skipped: { ref: string; reason: string }[];
  stats: {
    productsNew: number;
    productsReused: number;
    /**
     * أصناف هتتستورد **برصيد صفر وعليها مبيعات في السجل**.
     *
     * الاستيراد مش بيكتب رصيد افتتاحي خالص (كل صنف `qty = 0`)، فالصنف بيوصل وعليه فواتير — وأول
     * بيع جديد بيخلّيه **سالب**. الشاشة بتقول العدد قبل الحفظ بدل ما تمرّره في صمت (٢٠ ديسمبر ٢٠٢٦).
     */
    zeroQtyWithSales: number;
    partiesNew: number;
    partiesReused: number;
    partiesMatched: number;
    partiesConflicts: number;
    balancesCleared: number;
    invoices: number;
    cashInvoices: number;
    creditInvoices: number;
    lines: number;
    vouchers: number;
    overpayPayments: number;
    salesTotal: number;
    purchasesTotal: number;
    paidWithInvoices: number;
    collectedTotal: number;
    paidOutTotal: number;
    dateFrom: string | null;
    dateTo: string | null;
  };
}

const RECON_TOLERANCE = 0.05;
const PREFIX = "ق-";

export function buildPlan(data: NormalizedImport, ctx: PlanContext): ImportPlan {
  const { companyId, userId, existing } = ctx;
  const warnings = [...data.warnings];

  // --- Parties: map every source party to an existing or new row.
  const partyIdByRef = new Map<string, { id: string; kind: "customer" | "supplier"; name: string }>();
  const customers: PlannedParty[] = [];
  const suppliers: PlannedParty[] = [];
  const partyMatches: PartyMatch[] = [];
  const zeroCustomers: string[] = [];
  const zeroSuppliers: string[] = [];
  // Parties whose name matches more than one row of the same kind in the app: their invoices and
  // vouchers are left out rather than attached to a guess.
  const ambiguousRefs = new Set<string>();
  let partiesReused = 0;
  let partiesConflicts = 0;
  let balancesCleared = 0;
  const kindAr = (k: "customer" | "supplier") => (k === "supplier" ? "مورد" : "عميل");

  for (const p of data.parties) {
    const rows = existing.parties.get(matchKey(p.name)) ?? [];
    const sameKind = rows.filter((r) => r.kind === p.kind);

    if (sameKind.length === 1) {
      const hit = sameKind[0]!;
      partyIdByRef.set(p.ref, { id: hit.id, kind: hit.kind, name: p.name });
      partiesReused++;
      const stale = round2(hit.opening_balance);
      if (Math.abs(stale) > 0.004) {
        // The ledger being imported is the whole history of this account, so a balance typed in
        // earlier (from the Excel import) would be counted twice. The commit zeroes it.
        (hit.kind === "supplier" ? zeroSuppliers : zeroCustomers).push(hit.id);
        balancesCleared++;
      }
      partyMatches.push({ name: p.name, kind: p.kind, state: "matched", existingId: hit.id, clearsBalance: stale });
      continue;
    }

    if (sameKind.length > 1) {
      ambiguousRefs.add(p.ref);
      partiesConflicts++;
      partyMatches.push({
        name: p.name,
        kind: p.kind,
        state: "conflict",
        reason: `الاسم متكرر ${sameKind.length} مرات في ${kindAr(p.kind) === "عميل" ? "العملاء" : "الموردين"} — فواتيره اتخطت لحد ما تتأكد مين الصح`,
      });
      continue;
    }

    const row: PlannedParty = {
      id: legacyUuid(`${companyId}|party:${p.ref}`),
      user_id: userId,
      company_id: companyId,
      name: p.name,
      phone: null,
      address: null,
      opening_balance: 0,
    };
    (p.kind === "supplier" ? suppliers : customers).push(row);
    partyIdByRef.set(p.ref, { id: row.id, kind: p.kind, name: p.name });

    if (rows.length > 0) {
      // Same name exists, but as the other kind: a customer and a supplier account are two
      // different ledgers, so it is created as new and listed for him to check.
      partiesConflicts++;
      partyMatches.push({
        name: p.name,
        kind: p.kind,
        state: "conflict",
        reason: `الاسم موجود في التطبيق كـ${rows[0]!.kind === "supplier" ? "مورد" : "عميل"} — هيتسجل هنا كـ${kindAr(p.kind)} جديد`,
      });
      continue;
    }

    partyMatches.push({ name: p.name, kind: p.kind, state: "new" });
  }

  // --- Latest sale price per item name (by invoice date).
  const dateByInvoiceRef = new Map<string, number>();
  for (const inv of data.invoices) dateByInvoiceRef.set(inv.ref, inv.dateMs);
  const latestPrice = new Map<string, { dateMs: number; price: number }>();
  for (const l of data.lines) {
    const d = dateByInvoiceRef.get(l.invoiceRef) ?? 0;
    const cur = latestPrice.get(l.itemName);
    if (!cur || d >= cur.dateMs) latestPrice.set(l.itemName, { dateMs: d, price: l.price });
  }

  // --- Products: source items plus any sold name missing from the item list.
  const productIdByName = new Map<string, string>();
  const products: PlannedProduct[] = [];
  let productsReused = 0;
  const seenNames = new Set<string>();
  const addProduct = (ref: string, name: string) => {
    const norm = normalizeName(name);
    if (seenNames.has(norm)) return;
    seenNames.add(norm);
    const hit = existing.products.get(norm);
    if (hit) {
      productIdByName.set(norm, hit);
      productsReused++;
      return;
    }
    const row: PlannedProduct = {
      id: legacyUuid(`${companyId}|product:${ref}`),
      user_id: userId,
      company_id: companyId,
      name,
      code: null,
      unit: "قطعة",
      cost_price: 0,
      sale_price: round2(latestPrice.get(name)?.price ?? 0),
      qty: 0,
      min_qty: 0,
      unit2_name: null,
      unit2_factor: null,
      unit2_price: null,
    };
    products.push(row);
    productIdByName.set(norm, row.id);
  };
  for (const it of data.items) addProduct(it.ref, it.name);
  for (const l of data.lines) addProduct(`sold:${l.itemName}`, l.itemName);

  // --- Invoices + lines + voucher payments, oldest first.
  const linesByInvoice = new Map<string, typeof data.lines>();
  for (const l of data.lines) {
    const arr = linesByInvoice.get(l.invoiceRef) ?? [];
    arr.push(l);
    linesByInvoice.set(l.invoiceRef, arr);
  }

  const invoices: PlannedInvoiceRow[] = [];
  const items: PlannedItemRow[] = [];
  const payments: PlannedPaymentRow[] = [];
  let overpayPayments = 0;
  let cashCount = 0;
  let salesInvoices = 0;
  // البيع حاجة والشراء حاجة: فاتورة المورد كانت بتتجمّع مع المبيعات، فشاشة المراجعة كانت بتقول
  // للمندوب إن مبيعاته أكبر باللي اشتراه.
  let salesTotal = 0;
  let purchasesTotal = 0;
  // الفلوس اللي دخلت مع الفواتير نفسها (المدفوع عليها)، مش السندات. الرقمين بيتعرضوا جنب بعض
  // باسمين مختلفين، عشان محدش يقرا واحد على إنه التاني.
  let paidWithInvoices = 0;

  const sorted = [...data.invoices].sort((a, b) => a.dateMs - b.dateMs || a.ref.localeCompare(b.ref));
  let seq = 0;
  let skippedAmbiguous = 0;
  // **فاتورة بدون تاريخ مش فاتورة في ١٩٧٠**: `new Date(0)` كانت بتعمل فاتورة بتاريخ ١٩٧٠
  // وتدخل في تقارير وأعمار ديون مالهاش معنى (١٨ ديسمبر ٢٠٢٦). بتتخطى وتتقال.
  let skippedNoDate = 0;
  /**
   * **فاتورة بلا بنود ما تتستوردش** (٢٨ ديسمبر ٢٠٢٦، مراجعة الفلوس: ٦٬٨٤٠ فاتورة إجماليها أكبر من
   * مجموع بنودها بفرق ٦٬٣٤٥٬٢٥٧٫٠٤). الاستيراد كان بيبني الفاتورة من `linesByInvoice.get(ref)`، ولو
   * الملف ما جابش بنود للفاتورة دي الفاتورة كانت بتدخل **بإجمالي وصفر بند** — والبرنامج يعرضها
   * كأنها فاتورة كاملة. الحارس هنا: الإجمالي الفرعي أكبر من صفر ومفيش بند ⇒ ما تتستوردش وتتقال.
   */
  let skippedNoLines = 0;
  let linesMismatch = 0;
  /** قايمة «محتاجة مراجعة بنود» — بتتخزن في مفتاح محلي بعد الاستيراد. */
  const linesReview: Array<{ number: string | null; total: number; linesSum: number; type: string | null; at: string | null; from: "import" | "restore" }> = [];
  for (const inv of sorted) {
    // A merchant whose name exists twice in the app: nothing is attached to a guess.
    if (inv.partyRef && ambiguousRefs.has(inv.partyRef)) {
      skippedAmbiguous++;
      continue;
    }
    if (!(inv.dateMs > 0)) {
      skippedNoDate++;
      continue;
    }
    seq++;
    const number = `${PREFIX}${String(seq).padStart(5, "0")}`;
    const party = inv.partyRef ? partyIdByRef.get(inv.partyRef) : null;
    const partyId = party?.id ?? null;
    const partyName = party?.name ?? inv.partyName ?? null;
    const net = round2(inv.subtotal - inv.discount);
    // **المدفوع على الفاتورة ما يزيدش عن إجماليها — نقدي أو آجل**. كان النقدي بيتثبت على الإجمالي
    // (`net`) والزيادة ما بتتبنهاش سند، ففاتورة ٢٠٠ مدفوعها ١٢٠٠ كانت تفقد ١٠٠٠ من رصيد العميل
    // والاستيراد يقول «تم» (١٨ ديسمبر ٢٠٢٦).
    const paidOnInvoice = Math.min(Math.max(round2(inv.paid), 0), net);
    const id = legacyUuid(`${companyId}|invoice:${inv.ref}`);
    const createdAt = new Date(inv.dateMs).toISOString();
    const ownLines = linesByInvoice.get(inv.ref) ?? [];
    /**
     * **المستند بيتكتب دايمًا، وبيتعلم إن بنوده ناقصة** (٢٨ ديسمبر ٢٠٢٦، تصحيح الوالد).
     *
     * الفاتورة بإجمالي وصفر بند بتأثر على رصيد العميل — فرمزها **تغيير في فلوسه**، مش تنضيف.
     * القاعدة: الرأس والإجمالي والطرف بيتكتبوا زي ما هما، ويتحط عليهم علم `lines_missing` مع
     * `expected_subtotal`، والفاتورة تدخل في تقرير واحد «محتاجة مراجعة بنود».
     */
    const missingLines = ownLines.length === 0 && round2(inv.subtotal) > 0;
    if (missingLines) {
      skippedNoLines++;
      /**
       * **مفيش تغيير في schema** (٢٨ ديسمبر ٢٠٢٦): العلم مش عمود على `invoices`، القايمة في مفتاح
       * محلي `lines-review-v1:<user>` (`lines-review.ts`). الشاشة بتقراها في أي وقت، وبتفضل بعد
       * إغلاق البرنامج، و«تم» بيقفلها من العرض بس.
       */
      linesReview.push({
        number,
        total: net,
        linesSum: 0,
        type: party?.kind === "supplier" ? "purchase" : inv.kind === "cash" ? "cash_sale" : "credit_sale",
        at: createdAt,
        from: "import",
      });
    }
    const linesSum = round2(ownLines.reduce((n, l) => n + round2(Number(l.qty) * Number(l.price)), 0));
    // مجموع البنود لازم يطابق الإجمالي الفرعي (فرق قرشين لكل بند للتقريب) — وإلا الملف نفسه ناقص.
    if (round2(inv.subtotal) > 0 && Math.abs(linesSum - round2(inv.subtotal)) > 0.02 * Math.max(1, ownLines.length)) {
      linesMismatch++;
    }
    invoices.push({
      id,
      user_id: userId,
      company_id: companyId,
      created_by: userId,
      number,
      // A bill belonging to a supplier is stock bought from them, not a sale: the app's supplier
      // balance and supplier aging only count purchase invoices, so mapping these to sales made
      // every supplier look settled (0 مستحقات) while the old app showed what was still owed.
      invoice_type: party?.kind === "supplier" ? "purchase" : inv.kind === "cash" ? "cash_sale" : "credit_sale",
      party_id: partyId,
      party_name: partyName,
      party_phone: null,
      subtotal: round2(inv.subtotal),
      discount: round2(inv.discount),
      extra_charges: [],
      extra_total: 0,
      total: net,
      paid_amount: paidOnInvoice,
      notes: inv.notes,
      stock_applied: false,
      ref_invoice_id: null,
      warehouse_id: null,
      created_at: createdAt,
    });
    // **المبيعات حاجة والمشتريات حاجة**: العدّاد كان بيعدّ فواتير المورد كمان، فالملخص يقول
    // «٢ نقدي» لبيع نقدي + شراء نقدي (١٨ ديسمبر ٢٠٢٦).
    if (inv.kind === "cash" && party?.kind !== "supplier") cashCount++;
    if (party?.kind === "supplier") {
      purchasesTotal = round2(purchasesTotal + net);
    } else {
      salesInvoices++;
      salesTotal = round2(salesTotal + net);
    }
    // **«مدفوع مع الفواتير» هو اللي على الفواتير نفسها — بيع وشراء.** الرقم كان بيتجمع جوه
    // فرع البيع بس، ففاتورة مورد مدفوع عليها ١٠٠٠ ما كانتش بتتحسب: الشاشة تقول ١٢٨٠ و`sum(paid_amount)`
    // في القاعدة ٢٢٨٠ (١٩ ديسمبر ٢٠٢٦). الرقم اللي على الشاشة لازم يكون اللي في القاعدة.
    paidWithInvoices = round2(paidWithInvoices + paidOnInvoice);

    for (const l of linesByInvoice.get(inv.ref) ?? []) {
      items.push({
        id: legacyUuid(`${companyId}|line:${l.ref}`),
        user_id: userId,
        company_id: companyId,
        created_by: userId,
        invoice_id: id,
        product_id: productIdByName.get(normalizeName(l.itemName)) ?? null,
        product_name: l.itemName,
        unit: "قطعة",
        qty: l.qty,
        price: l.price,
        total: round2(l.total),
        discount: 0,
        unit_factor: 1,
        unit_cost: 0,
        promo_id: null,
        promo_name: null,
        promo_kind: null,
        promo_discount: 0,
        created_at: createdAt,
      });
    }

    // Overpay with the invoice: the excess settles old debt, saved as a payment.
    const over = round2(inv.paid - net);
    // الزيادة بتتبني سند **لأي نوع فاتورة**، مش للآجل بس.
    if (over > RECON_TOLERANCE && partyId && party) {
      payments.push({
        id: legacyUuid(`${companyId}|overpay:${inv.ref}`),
        user_id: userId,
        company_id: companyId,
        created_by: userId,
        party_type: party.kind,
        party_id: partyId,
        party_name: party.name,
        amount: over,
        notes: `سداد زيادة مع فاتورة ${number}`,
        created_at: createdAt,
      });
      overpayPayments++;
    }
  }

  let collectedTotal = 0;
  let paidOutTotal = 0;
  for (const v of data.vouchers) {
    if (v.partyRef && ambiguousRefs.has(v.partyRef)) {
      skippedAmbiguous++;
      continue;
    }
    if (!(v.dateMs > 0)) {
      skippedNoDate++;
      continue;
    }
    const party = v.partyRef ? partyIdByRef.get(v.partyRef) : null;
    if (!party) {
      warnings.push(`سند بدون طرف معروف اتخطى (${Math.abs(v.amount)} ج)`);
      continue;
    }
    payments.push({
      id: legacyUuid(`${companyId}|voucher:${v.ref}`),
      user_id: userId,
      company_id: companyId,
      created_by: userId,
      party_type: party.kind,
      party_id: party.id,
      party_name: party.name,
      amount: round2(v.amount),
      notes: v.notes,
      created_at: new Date(v.dateMs).toISOString(),
    });
    if (v.amount >= 0) collectedTotal = round2(collectedTotal + v.amount);
    else paidOutTotal = round2(paidOutTotal - v.amount);
  }

  // --- Balance reconciliation per party against the source balances.
  /**
   * **المطابقة بتحسب اللي هيتكتب فعلاً، مش أرقام الملف الخام.**
   *
   * كانت بتجمع `subtotal − discount − paid` من الملف مباشرة، فأي حاجة الخطة بتغيّرها (مدفوع
   * مقيّد على الإجمالي، سند زيادة مابناش، سند اتخطى لطرف غامض) **مش بتبان** — والمطابقة تقول
   * «متطابقة» والرصيد بعد الاستيراد حاجة تانية خالص (١٨ ديسمبر ٢٠٢٦).
   */
  const refById = new Map<string, string>();
  for (const [ref, p] of partyIdByRef) refById.set(p.id, ref);
  const computed = new Map<string, number>();
  for (const inv of invoices) {
    const ref = inv.party_id ? refById.get(inv.party_id) : undefined;
    if (!ref || ambiguousRefs.has(ref)) continue;
    computed.set(ref, round2((computed.get(ref) ?? 0) + round2(Number(inv.total) - Number(inv.paid_amount))));
  }
  for (const pay of payments) {
    const ref = pay.party_id ? refById.get(pay.party_id) : undefined;
    if (!ref || ambiguousRefs.has(ref)) continue;
    computed.set(ref, round2((computed.get(ref) ?? 0) - Number(pay.amount)));
  }
  // Parties left out for an ambiguous name are listed separately and none of their rows are
  // imported, so they are not reconciled here either.
  const recon: ReconRow[] = data.parties
    .filter((p) => !ambiguousRefs.has(p.ref))
    .map((p) => {
      const c = round2(computed.get(p.ref) ?? 0);
      const expected = round2(p.balance);
      return { name: p.name, kind: p.kind, expected, computed: c, ok: Math.abs(c - expected) <= RECON_TOLERANCE };
    });
  if (skippedAmbiguous > 0) {
    warnings.push(`${skippedAmbiguous} حركة اتخطت لأن أصحابها أسماءهم متكررة في التطبيق — راجع قايمة «محتاج مراجعة»`);
  }
  if (skippedNoLines > 0) {
    warnings.push(
      `${skippedNoLines} فاتورة في الملف مالهاش بنود — اتستوردت بإجماليها وطرفها ومعلّمة «محتاجة مراجعة بنود». المستند ما بيتشالش، والرصيد ما بيتغيّرش`,
    );
  }
  if (linesMismatch > 0) {
    warnings.push(`${linesMismatch} فاتورة مجموع بنودها في الملف مش مطابق لإجماليها — راجعها في برنامجك القديم`);
  }
  if (skippedNoDate > 0) {
    warnings.push(`${skippedNoDate} فاتورة/سند اتخطى لأن تاريخه مش موجود أو مش صالح — مكانش هينفع يتسجل في 1970`);
  }
  const failed = recon.filter((r) => !r.ok);

  const dates = sorted.map((i) => i.dateMs).concat(data.vouchers.map((v) => v.dateMs)).filter(Boolean);
  return {
    formatLabel: data.formatLabel,
    products,
    customers,
    suppliers,
    invoices,
    items,
    payments,
    recon,
    partyMatches,
    zeroCustomers,
    zeroSuppliers,
    warnings,
    linesReview,
    skipped: data.skipped,
    stats: {
      productsNew: products.length,
      // صنف جديد رصيده صفر (كل الجاي من البرنامج القديم) وليه سطور بيع ⇒ أول بيع هيخلّيه سالب.
      zeroQtyWithSales: (() => {
        const sold = new Set(items.map((it) => it.product_id).filter((x): x is string => !!x));
        return products.filter((p) => (Number(p.qty) || 0) === 0 && sold.has(p.id)).length;
      })(),
      productsReused,
      partiesNew: customers.length + suppliers.length,
      partiesReused,
      partiesMatched: partiesReused,
      partiesConflicts,
      balancesCleared,
      invoices: invoices.length,
      cashInvoices: cashCount,
      creditInvoices: salesInvoices - cashCount,
      lines: items.length,
      // **عدد السندات = عدد صفوف `payments` اللي هتتكتب.** الرقم ده كان بيستثني سندات زيادة
      // السداد اللي بتتولّد من فاتورة مدفوع عليها أكتر من إجماليها، فالشاشة تقول «٢ سند» وجدول
      // `payments` فيه ٤ (١٩ ديسمبر ٢٠٢٦). `overpayPayments` فضل لوحده للتفصيل.
      vouchers: payments.length,
      overpayPayments,
      salesTotal,
      purchasesTotal,
      paidWithInvoices,
      collectedTotal,
      paidOutTotal,
      dateFrom: dates.length ? new Date(Math.min(...dates)).toISOString() : null,
      dateTo: dates.length ? new Date(Math.max(...dates)).toISOString() : null,
    },
  };
}

/** Recon gate: import may run only when every party reconciles. */
export function reconPassed(plan: ImportPlan): boolean {
  return plan.recon.every((r) => r.ok) && plan.invoices.length + plan.payments.length > 0;
}

export type { ImportedInvoice };
