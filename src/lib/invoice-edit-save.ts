/**
 * What an edit is allowed to change, and what it must leave alone.
 *
 * Correcting an invoice rewrites its lines and its totals. The money already recorded — how much
 * was paid and by which methods — belongs to the receipts, not to the correction. The screen used
 * to send whatever the payment dialog held, so saving a fixed line could quietly restate what the
 * customer had paid. Money moves only through «دفع», which writes a real receipt on the party's
 * statement; saving an edit sends the invoice's own figures back unchanged.
 */

import { paidOnInvoice } from "./accounting";

/** نقدي or آجل, the way the screen offers it. */
export type PayKind = "cash" | "credit";

/** What a نقدي invoice is paid: all of it. آجل owes the whole total, so nothing is paid. */
export function paidForKind(kind: PayKind, total: number): number {
  return kind === "cash" ? Math.max(Number(total) || 0, 0) : 0;
}

/**
 * The نقدي/آجل an invoice is stored as. A sale says it with its own type; a purchase has one type in
 * the database, so it is read from what was paid (paid in full is نقدي, anything less is آجل).
 */
export function storedKindOf(
  inv: { invoice_type?: string | null; paid_amount?: number | string | null } | null,
  total = 0,
): PayKind | null {
  if (!inv) return null;
  if (inv.invoice_type === "cash_sale") return "cash";
  if (inv.invoice_type === "credit_sale") return "credit";
  if (inv.invoice_type === "purchase") {
    const all = Number(total) || 0;
    return all > 0 && (Number(inv.paid_amount) || 0) >= all - 0.004 ? "cash" : "credit";
  }
  return null;
}

/**
 * Whether a نقدي/آجل change has to wait.
 *
 * Changing the kind rewrites the paid amount by definition: to آجل it becomes zero, to نقدي it becomes
 * the whole total. Either way a paid figure that is already above the total would be thrown away with
 * it — money that moved, erased by a tap. So the switch waits until the paid amount fits inside the
 * invoice again, and the screen says so in one line.
 */
export function kindSwitchBlocked(input: {
  stored: PayKind | null;
  kind?: PayKind;
  paid: number;
  total: number;
}): boolean {
  if (!input.stored || !input.kind || input.kind === input.stored) return false;
  return (Number(input.paid) || 0) > (Number(input.total) || 0) + 0.004;
}

/**
 * The paid amount an edit sends: the invoice's own figure, never the form's — unless the screen
 * changed نقدي/آجل, and then the money follows the choice, in full, both ways.
 */
export function paidAmountOnSave(input: {
  isReturn: boolean;
  editing:
    | {
        paid_amount?: number | string | null;
        invoice_type?: string | null;
        payment_recorded?: boolean | null;
        total?: number | string | null;
      }
    | null;
  paidNow: number;
  /** The choice on the screen now, when the screen offers one. */
  kind?: PayKind;
  total?: number;
  /**
   * What he typed in the «المدفوع» box of the edit, or null when he left it alone. This is the
   * invoice's own paid figure, the one the balance and the paper both read, so a figure typed here
   * replaces it; it never adds to it, and it is held between nothing and the total.
   */
  editedPaid?: number | null;
  /** الإجمالي **قبل** التعديل: بيه بنعرف الفاتورة كانت مدفوعة بالكامل ولا جزئيًا. */
  editingTotal?: number | null;
  /**
   * **المدفوع المحفوظ ما يتغيّرش** (٢٨ ديسمبر ٧٠٧٢، قاعدة الوالد بعد قياس البوابة: L-CR-66729 كانت
   * ٦٬٨٨٧ ← بقت ٤٨٠/٤٨٠، وق-55074 ٤٥/٤٥ ← ١٥٠/١٥٠).
   *
   * قاعدة «النقدي مدفوعة بالكامل» بتحرّك المدفوع مع الإجمالي الجديد. في مسار **إعادة إدخال بنود
   * فاتورة كانت محفوظة بلا بنود** ده مرفوض: الرقم اللي اتحصّل فعلًا ما يتغيّرش لمجرد إن حد كتب بنود.
   * اللي يغيّره بإيده في خانة «المدفوع» لسه بيكسب (`editedPaid` بيتحاسب قبل الشرط ده).
   */
  freezePaid?: boolean;
}): number {
  if (input.isReturn) return 0;
  if (input.editing && input.editedPaid != null && Number.isFinite(input.editedPaid)) {
    // Kept as typed, above the total as well: the paid figure is money that actually moved, and the
    // part above the invoice comes off the party's previous balance (Mena, 10 December 2026).
    return Math.round(Math.max(input.editedPaid, 0) * 100) / 100;
  }
  /**
   * **التجميد بعد كتابة المستخدم، مش قبلها** (٢٨ ديسمبر ٢٠٢٦): أول نسخة حطّت الشرط فوق فكان بيلغي
   * المدفوع اللي بيكتبه بإيده (التست: ٣٠٠ طلعت ٦٬٨٨٧). الترتيب الصح: اللي كتبه بإيده ← التجميد ←
   * قواعد النوع.
   */
  /**
   * **التجميد بياخد المدفوع بالقاعدة اللي القارئ بيستخدمها، مش العمود الخام** (٢٩ ديسمبر ٢٠٢٦، مينا:
   * «بحفظ ويقولي اتحفظت، والرصيد رجع زي ما هو»).
   *
   * التجميد كان بيرجّع `Number(editing.paid_amount) || 0` — وده **صفر** على فاتورة نقدي مستوردة مالهاش
   * `payment_recorded`، مع إن القارئ (`paidOnInvoice`) بيحسبها مدفوعة بالإجمالي. فالتعديل كان بيحوّل
   * كل فاتورة نقدي مستوردة إلى مديونية كاملة، والرصيد يزيد بمقدار المدفوع بالظبط. دلوقتي التجميد
   * بيرجّع نفس رقم القارئ: القديم يفضل زي ما هو، والنقدي المستورد يفضل مدفوع.
   */
  if (input.freezePaid) {
    /**
     * **القارئ محتاج الإجمالي** (٢٩ ديسمبر ٢٠٢٦): `paidOnInvoice` على فاتورة نقدي مستوردة بترجّع
     * `paid || total` — و`editing` مفيش فيه `total`، فكانت بترجّع صفر. بنمرّر الإجمالي القديم (أو
     * الحالي لو القديم مش معروف) عشان القاعدة تشتغل زي ما القارئ بيشتغل بالحرف.
     */
    const readerTotal = input.editingTotal ?? input.total ?? input.editing?.total ?? 0;
    return Math.round(Math.max(paidOnInvoice({ ...(input.editing ?? {}), total: readerTotal }), 0) * 100) / 100;
  }
  if (input.editing) {
    const stored = storedKindOf(input.editing, input.total);
    const all = Math.max(Number(input.total) || 0, 0);
    if (input.kind && stored && input.kind !== stored) {
      // Mena's rule, 10 December 2026: switching a نقدي invoice to آجل means the customer has not
      // paid, and only what was actually paid counts — so the invoice owes its whole total again.
      // The device sends 0 and the server ends up there too: `update_invoice` keys the paid amount on
      // the type the row already had, then `updateInvoice` moves the type in a second call
      // (`setInvoiceKind`), which writes paid = 0 for آجل. Sending anything else here only made the
      // invoice look paid on the screen until the queue finished.
      return paidForKind(input.kind, all);
    }
    const kindNow = input.kind ?? stored;
    const recorded = Math.max(Number(input.editing.paid_amount) || 0, 0);
    if (kindNow === "cash") {
      /**
       * **التعديل ما بيمسّش المدفوع** (٢٣ ديسمبر ٢٠٢٦، ٢٩٦): كان النقدي بيرجّع الإجمالي الجديد، فعميل
       * دفع ١٠ من ٢٤، ولما اتضاف صنف بقى الإجمالي ٣٦، المدفوع اتحوّل ٣٦ والباقي صفر — ولو الإجمالي
       * قلّ عن المدفوع تطلع «زيادة على الحساب» وهمية. المدفوع فلوس اتحصّلت، مش نسبة من الإجمالي.
       * الصفر بس هو اللي بيرجع للإجمالي (فواتير قديمة مسجّلة نقدي بمدفوع صفر).
       */
      /**
       * **الفاتورة النقدي مدفوعة بالكامل** — قاعدة مينا (٢٥ ديسمبر ٢٠٢٦): «الفاتورة النقدي تتكتب
       * أوتوماتيك بنفس القيمة علشان نقدي دي مدفوعة بالكامل». القياس على vc292: فاتورة نقدي ٥٠ مدفوعة،
       * اتعدّل بند فبقى الإجمالي ٧٠ ⇒ المدفوع فضل ٥٠ والباقي ٢٠ اتحمّل على العميل — مخالفة للقاعدة.
       *
       * **تعارض مسجّل:** تعديل ٢٣ ديسمبر ٢٠٢٦ (عيب ٢٩٦) كان بيمنع ده عشان حالة «عميل دفع ١٠ من ٢٤»
       * — ودي حالة نقدي مدفوعة جزئيًا، واللي بيحكم عليها القاعدة نفسها: نقدي = مدفوع بالكامل.
       * فالرقم بقى `max(المسجّل، الإجمالي)`: بيتحرّك مع الإجمالي لفوق، و**الزيادة المسجّلة بتفضل
       * زيادة** (فلوس اتحصّلت فعلًا) — مش بنمسحها.
       */
      /**
       * **مدفوعة بالكامل تفضل مدفوعة بالكامل · وجزئيًا تفضل جزئيًا** (مينا، ٢٥ ديسمبر ٢٠٢٦):
       * - نقدي ٥٠ مدفوعة ٥٠ → الإجمالي ٧٠ ⇒ المدفوع ٧٠ (الباقي صفر).
       * - نقدي ٢٤ مدفوعة ١٠ → الإجمالي ٣٠ ⇒ المدفوع ١٠ (الباقي ٢٠) — مفيش فلوس اتولدت.
       * الحكم على **الإجمالي القديم**: مسجّل ≥ القديم − ٠٫٠٠٤ ⇒ كانت بالكامل.
       */
      const oldTotal = Math.max(Number(input.editingTotal) || 0, 0);
      /**
       * **النقدي القديم اللي مالهاش `payment_recorded` مدفوعة بالكامل** (٣٠ ديسمبر ٢٠٢٦، مراجعة ١٠٠٠):
       * القارئ (`paidOnInvoice`) بيحسب `paid || total` للفاتورة النقدية القديمة، فلو التعديل كتب صفر
       * في العمود، الصف بيفضل مقروء كمدفوع — لحد ما حد يكتب `payment_recorded = true` يوم، وساعتها
       * الفاتورة تتحوّل دين كامل بلا سبب. التعديل بيكتب نفس اللي القارئ بيقراه: الإجمالي.
       */
      const legacyUnrecorded = input.editing.payment_recorded !== true && recorded <= 0;
      const wasFullyPaid = (oldTotal > 0 && recorded >= oldTotal - 0.004) || legacyUnrecorded;
      return Math.round(Math.max(wasFullyPaid ? all : recorded, 0) * 100) / 100;
    }
    // آجل: the invoice's own paid figure, held only at zero from below. An edit that lowers the
    // total under it keeps the money as it was recorded: the difference is a credit on the party's
    // account, which is what the balance, the statement and the printed «الحساب الحالي» line show.
    return recorded;
  }
  return Math.max(Number(input.paidNow) || 0, 0);
}

/**
 * The party's balance after an edit. The balance on the screen already holds the invoice as it is
 * stored, so the edit takes its old effect out and puts the new one in: a نقدي invoice adds nothing,
 * an آجل one adds what is still owed. Without this the line kept showing the invoice twice.
 */
export function balanceAfterEdit(input: {
  balance: number;
  stored: {
    invoice_type?: string | null;
    total?: number | string | null;
    paid_amount?: number | string | null;
  };
  next: {
    isReturn: boolean;
    total: number;
    paid: number;
    /**
     * الجزء اللي بيرجع كاش من الخزنة على المرتجع. الكاش **مش** بيقلّل رصيد العميل: الفلوس خرجت من
     * الدرج مش من حسابه. من غير الرقم ده المعاينة كانت بتقول ١٨٠ بدل ٢٨٠ على مرتجع ١٠٠ «ردّ كاش»
     * من فاتورة ٤٠٠ متحصّل منها ١٢٠ — المعاينة كانت بتحسبه إشعار دائن (١٩ ديسمبر ٢٠٢٦).
     */
    refundCash?: number;
  };
}): number {
  const storedTotal = Number(input.stored.total) || 0;
  const storedPaid = Number(input.stored.paid_amount) || 0;
  const storedReturn =
    input.stored.invoice_type === "sale_return" || input.stored.invoice_type === "purchase_return";
  // Signed, not clamped at zero: an invoice paid above its total lowers the balance, and clamping
  // here made the line he reads before saving disagree with the balance it leaves behind.
  const before = storedReturn ? -storedTotal : storedTotal - storedPaid;
  const cashBack = Math.max(Number(input.next.refundCash) || 0, 0);
  // المرتجع بيقلّل الرصيد بالجزء اللي فضل عليه بس (الإجمالي ناقص الكاش اللي اترد).
  const after = input.next.isReturn
    ? -(Math.max(input.next.total - cashBack, 0))
    : input.next.total - input.next.paid;
  return Math.round((input.balance - before + after) * 100) / 100;
}

/**
 * Whether «دفع» is offered on an edited invoice: a named party, and money still owed on it.
 * A cash sale is paid in full by definition, and a return owes nothing in this direction.
 */
export function collectibleOnEdit(
  inv: {
    invoice_type?: string | null;
    party_id?: string | null;
    total?: number | string | null;
    paid_amount?: number | string | null;
  } | null,
  /**
   * اللي اتحصّل على الفاتورة بسند قبض مربوط بيها (`payments.invoice_id`). الباقي على الفاتورة
   * هو `total − paid − linked`، زي `invoiceBalance.remaining` وقايمة الفواتير بالحرف — والزرار
   * كان بيسأل عن `total − paid` بس، ففاتورة ١٠٠٠ عليها سند ٤٠٠ كان «دفع» بيفتح على ١٠٠٠
   * (عيب ١٢، ١٨ ديسمبر ٢٠٢٦).
   */
  linkedPaid = 0,
): boolean {
  if (!inv || !inv.party_id) return false;
  const type = inv.invoice_type ?? "";
  if (type !== "credit_sale" && type !== "purchase") return false;
  const remaining = (Number(inv.total) || 0) - (Number(inv.paid_amount) || 0) - (Number(linkedPaid) || 0);
  return remaining > 0.005;
}

/**
 * Whether the balance row may still say «الرصيد زي ما هو». Only when this save cannot move the
 * balance: a نقدي invoice that was already نقدي, with no excess going onto the account. A credit
 * invoice switched to نقدي pays the balance down, and an excess lowers it further — both make the
 * claim false, and a row that contradicts itself is how he learns not to trust the other numbers.
 */
export function balanceStaysPut(input: {
  cashMode: boolean;
  extraPaid: number;
  stored: {
    invoice_type?: string | null;
    paid_amount?: number | string | null;
    total?: number | string | null;
  } | null;
}): boolean {
  if (!input.cashMode) return false;
  if ((Number(input.extraPaid) || 0) !== 0) return false;
  if (!input.stored) return true;
  return storedKindOf(input.stored, Number(input.stored.total) || 0) === "cash";
}

/** A form is dirty only against a known clean copy; before that it is still settling. */
export function formIsDirty(clean: string | null, current: string): boolean {
  return clean !== null && current !== clean;
}

/**
 * **بوابة الحفظ في التعديل** (٢٥ ديسمبر ٢٠٢٦، مراجع الفلوس على vc306).
 *
 * شاشة تعديل فاتورة **آجل** كانت بتفتح كأنها **نقدي** لحد ما الفاتورة توصل، لأن نوع الشاشة
 * `useState` بيتقرا من `editing` وهي لسه `undefined` فأخد الافتراضي «نقدي». دوسة حفظ في التانية دي
 * بتحوّل الفاتورة نقدي وتسمح الدين من رصيد العميل.
 *
 * البوابة كانت `!!edit && !!editing && (...)`: **لما `editing` مش موجودة الشرط بيبقى false —
 * أي الحفظ مفتوح بالظبط في اللحظة اللي فيها الخطر**.
 */
export function editSaveGate(input: {
  editRequested: boolean;
  loaded: boolean;
  missingParty: boolean;
  missingItems: boolean;
  /**
   * **المستخدم قرر يعيد إدخال بنود فاتورة محفوظة من غير بنود** (٢٨ ديسمبر ٢٠٢٦). في ملف مينا ٣٧٥
   * فاتورة كده، والحفظ عليها كان مقفول للأبد — يعني مفيش طريقة يصلّحها من البرنامج.
   *
   * ده **مش** تخفيف للقاعدة: القفل اتعمل عشان ما يتمسحش شغل موجود. والبنود هنا مش موجودة أصلًا،
   * فمفيش حاجة تتمعس. الشرط إن المستخدم قالها صراحةً بعد ما شاف الأرقام (الإجمالي الحالي والمدفوع
   * والمقترح من بنوده الجديدة)، مش إن الشاشة قررت عنه.
   */
  linesRebuilt?: boolean;
}): { blocked: boolean; why: "loading" | "party" | "items" | null } {
  if (!input.editRequested) return { blocked: false, why: null };
  if (!input.loaded) return { blocked: true, why: "loading" };
  if (input.missingParty) return { blocked: true, why: "party" };
  if (input.missingItems && !input.linesRebuilt) return { blocked: true, why: "items" };
  return { blocked: false, why: null };
}

/**
 * **أرقام شاشة إعادة إدخال البنود** (٢٨ ديسمبر ٢٠٢٦): الإجمالي اللي على الفاتورة، والمدفوع اللي
 * عليها، والإجمالي المقترح من البنود اللي بيكتبها، والفرق. مفيش رقم بيتغيّر قبل ما يدوس تأكيد.
 */
export function rebuildLinesSummary(input: {
  currentTotal: number;
  currentPaid: number;
  proposedTotal: number;
}): { currentTotal: number; currentPaid: number; proposedTotal: number; difference: number; remaining: number } {
  const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
  const currentTotal = round2(input.currentTotal);
  const currentPaid = round2(input.currentPaid);
  const proposedTotal = round2(input.proposedTotal);
  return {
    currentTotal,
    currentPaid,
    proposedTotal,
    difference: round2(proposedTotal - currentTotal),
    remaining: round2(proposedTotal - currentPaid),
  };
}

/**
 * **المخزون عند إعادة إدخال بنود فاتورة قديمة** (٢٨ ديسمبر ٢٠٢٦): لو الحركة اتسجلت قبل كده على
 * الفاتورة دي (`stock_applied`)، البنود الجديدة **ما بتحرّكش المخزون تاني** — وإلا الكمية تتحرك
 * مرتين على نفس الفاتورة. الحالة العادية (فاتورة بلا حركة مسجّلة): البنود بتحرّك المخزون مرة واحدة،
 * وده اللي بيتقال للمستخدم قبل ما يأكّد.
 */
export function rebuildStockEffect(input: {
  stockApplied: boolean;
  units: number;
}): { movesStock: boolean; units: number; why: "applied-before" | "not-certain" | "no-units" } {
  const units = Math.round((Number(input.units) || 0) * 100) / 100;
  if (input.stockApplied) return { movesStock: false, units, why: "applied-before" };
  if (units === 0) return { movesStock: false, units, why: "no-units" };
  /**
   * **مفيش علامة مؤكدة تفرّق بين المستورد والمصنوع في البرنامج** (٢٨ ديسمبر ٢٠٢٦، قياس البوابة: كل
   * الـ٣٧٥ فاتورة عندها `stock_applied: false`، والحفظ مش بيحرّك الكمية، وصفر حركة).
   *
   * `accounting.ts:1408-1420` بتقول الحكاية: `stock_applied: false` معناها «الحركة مش مسجّلة»، بس
   * كمان «الحركة مش مسجّلة» هي حال كل فاتورة اتحفظت والبرنامج مش بيطبّق المخزون على الحفظ. فالفواتير
   * المستوردة (كمياتها محسوبة أصلًا في الرقم المخزّن) والمصنوعة في البرنامج (كمياتها ما اتحركتش) ليهم
   * **نفس العلامة**. فالقرار: **ما بنحركش حاجة** من إعادة الإدخال، وبنقولها للمستخدم بالنص بدل ما
   * نخمّن حركة على ٣٧٥ فاتورة.
   */
  return { movesStock: false, units, why: "not-certain" };
}

/**
 * **فاتورة نقدي من غير عميل لازم تندفع بالكامل** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع على vc306).
 *
 * بيع سريع بدون عميل: صنف ٣٠٠، مدفوع ١٠٠. صفحة الفاتورة قالت «الباقي ٢٠٠ والرصيد بعد الفاتورة ٢٠٠»،
 * بس `partyBalance` بتتخطى أي فاتورة بلا `party_id`، فالـ٢٠٠ مش موجودين في أي حساب — لا مستحقات
 * العملاء ولا آجل مستحق. رقم على شاشة واحدة وبس، والعميل اسمه «نقدي» وهو مش عميل.
 *
 * القرار: «نقدي» مش طرف. إما تدفعها كاملة، أو تختار عميل يتحمّل الباقي عليه.
 */
export function cashWithoutPartyRefusal(input: {
  invoiceType: string;
  hasParty: boolean;
  total: number;
  paid: number;
}): string | null {
  if (input.hasParty) return null;
  if (input.invoiceType !== "cash_sale") return null;
  const total = Number(input.total) || 0;
  const paid = Number(input.paid) || 0;
  if (paid >= total - 0.004) return null;
  return "فاتورة نقدي من غير عميل لازم تندفع بالكامل — أو اختار عميل عشان الباقي يتحسب عليه";
}

/**
 * **فاتورة عليها مرتجع ما تتعدلش — والمنع من الجهاز كمان** (٣٠ ديسمبر ٢٠٢٦، مراجعة ١٠٠٠).
 *
 * السيرفر بيرفض التعديل (`invoice has returns and cannot be edited`) وزر «تعديل» بيتخفي لما الشاشة
 * تعرف إن فيه مرتجع. لكن الشاشة بتعرف من قايمة المرتجعات اللي على الجهاز: مندوب أوفلاين ما نزّلش
 * المرتجعات، أو فتح شاشة التعديل من رابط/رجوع، بيعدّل فاتورة عليها مرتجع — الحفظ بينجح محليًا
 * ويتبعت في الطابور، والسيرفر يرفضه بعد كده، فالتعديل يضيع بعد ما صاحبه افتكره اتحفظ.
 *
 * الحارس هنا بيقرا **مستندات الجهاز نفسها** (`ref_invoice_id`)، مش قايمة منفصلة.
 */
export function returnsOfInvoiceRows<
  T extends { id?: string | null; ref_invoice_id?: string | null; invoice_type?: string | null },
>(invoices: readonly T[], invoiceId: string | null | undefined): T[] {
  if (!invoiceId) return [];
  return invoices.filter((i) => i && i.ref_invoice_id === invoiceId && i.id !== invoiceId);
}

export function returnsOfInvoice(
  invoices: readonly { id?: string | null; ref_invoice_id?: string | null; invoice_type?: string | null }[],
  invoiceId: string | null | undefined,
): number {
  // العدد والسطور من نفس الدالة، عشان ما يختلفوش يوم (قاعدة «مصدر واحد للرقم»).
  return returnsOfInvoiceRows(invoices, invoiceId).length;
}
