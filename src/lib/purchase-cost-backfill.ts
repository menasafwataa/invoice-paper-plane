import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { productsQuery } from "./data";
import { supabase } from "@/integrations/supabase/client";
import { t } from "./i18n";
import { storedUserId } from "./auth-session";
import type { Product } from "./types";
import { readAll } from "./read-all";
import { isLocalOnly } from "./local-only";
import { writeOrQueue } from "./write-queue";

/**
 * إرجاع سعر الشراء على كروت الأصناف من فواتير الشراء اللي اتنقلت مع الاستيراد — مرة واحدة، على الجهاز.
 *
 * الأصناف الجاية من البرنامج القديم بتوصل بـ`cost_price = 0` (`legacy/plan.ts:306`)، مع إن أسعار الشراء
 * الحقيقية موجودة في فواتير الموردين المستوردة (`BillItem.item_price`). القاعدة اللي ماشيين عليها:
 *   • صفر يعني «مفيش سعر» مش «سعر صفر» — فالصنف ده مرشّح للتصليح.
 *   • آخر فاتورة شراء (بالأحدث `created_at`) فيها الصنف بسعر بند فوق الصفر هي السعر.
 *   • السعر على الكارت بالوحدة الأساسية: سعر البند ÷ معامل الوحدة (نفس قاعدة السيرفر).
 *   • صنف عنده سعر بالفعل ما بيتلمسش أبداً، وما بيتكتبش صفر.
 *   • الشغل بيحصل بجلسة المستخدم من جوه البرنامج (مفيش سكربت على القاعدة، ومفيش مفتاح سيرفر).
 *   • مرة واحدة: بيعلّم نفسه إنه خلص، وما بيعملش أي حاجة لو مفيش أصناف محتاجة.
 * بنود فواتير البيع القديمة (`invoice_items.unit_cost`) **ما بتتلمسش** — قرار مينا، ١٦ ديسمبر ٢٠٢٦.
 */

export type PurchaseCostStatus = "done" | "empty" | "pending";

export interface PurchaseCostRun {
  status: PurchaseCostStatus;
  /** أصناف اتكتب عليها سعر شراء في الدورة دي. */
  fixed: number;
  /** أصناف لسه من غير سعر لأن مفيش فاتورة شراء فيها سعر. */
  missing: number;
}

export interface PurchaseCostDeps {
  products: Product[];
  /** سطور فواتير الشراء للأصناف دي. `null` معناها إن القراءة ما تمّتش (نت/صلاحية) — نجرب بعدين. */
  loadLines: (ids: string[]) => Promise<PurchaseLineForCost[] | null>;
  saveCost: (productId: string, cost: number) => Promise<void>;
  alreadyDone: () => boolean;
  markDone: () => void;
}

/** سطر فاتورة شراء كما بيقراه التصليح: الصنف، سعر البند، معامل الوحدة، خصمه، وتاريخ الفاتورة. */
export interface PurchaseLineForCost {
  product_id: string | null;
  price: number;
  unit_factor?: number | null;
  /** خصم السطر بالنسبة المئوية — جزء من التكلفة، زي ما السيرفر بيحسبها. */
  discount?: number | null;
  created_at: string;
}

/** نفس وصول data.ts للجداول اللي أعمدةها أحدث من الأنواع المولّدة. */
const fromAny = (table: string) => (supabase.from as unknown as (t: string) => any)(table);

/**
 * سطور فواتير الشراء لأصناف محددة، في طلب لكل شريحة — مش بنقرا كل بنود الشركة، بس الأصناف اللي
 * من غير سعر. `null` معناها إن القراءة ما تمّتش (نت أو صلاحية) فالبرنامج يجرب بعدين، بدل ما يعلّم
 * الشغل إنه خلص وهو ما اتعملش.
 */
/**
 * **سطور فواتير الشراء من الجهاز** (٢٦ ديسمبر ٢٠٢٦): التصليح كان بيقرا من `supabase` بس، وعلى جهاز
 * محلي بحت (وضع «الجهاز ده») مفيش سيرفر ⇒ القراءة تفشل أو ترجع فاضي، والأصناف تفضل من غير سعر.
 * الجهاز عنده الفواتير ببنودها (`readAll("invoices", { withDocuments: true })`)، فنقرا منها بنفس الشكل.
 */
export async function purchaseLinesFromDevice(wanted?: string[]): Promise<PurchaseLineForCost[] | null> {
  // من غير قايمة = كل سطور فواتير الشراء على الجهاز (شاشة الأصناف بتعرض سعر الشراء لكل صنف).
  const want = wanted ? new Set(wanted) : null;
  const invoices = (await readAll("invoices", { withDocuments: true }).catch(() => null)) as Array<Record<string, unknown>> | null;
  if (!invoices) return null;
  const out: PurchaseLineForCost[] = [];
  for (const inv of invoices) {
    // مرتجع الشراء مش سعر شراء — نفس قاعدة السيرفر.
    if (inv["invoice_type"] !== "purchase") continue;
    const items = Array.isArray(inv["invoice_items"]) ? (inv["invoice_items"] as Array<Record<string, unknown>>) : [];
    for (const it of items) {
      const pid = (it["product_id"] as string | null) ?? null;
      if (!pid || (want && !want.has(pid))) continue;
      const price = Number(it["price"]) || 0;
      if (!(price > 0)) continue;
      out.push({
        product_id: pid,
        price,
        unit_factor: (it["unit_factor"] as number | null) ?? 1,
        discount: (it["discount"] as number | null) ?? 0,
        created_at: String(inv["created_at"] ?? ""),
      });
    }
  }
  return out;
}

export async function purchaseLinesForProducts(ids: string[]): Promise<PurchaseLineForCost[] | null> {
  const wanted = [...new Set(ids.filter((id) => !!id))];
  if (wanted.length === 0) return [];
  // **الوضع المحلي: الجهاز هو المصدر** — مفيش سيرفر نسأله.
  if (isLocalOnly()) return purchaseLinesFromDevice(wanted);
  const out: PurchaseLineForCost[] = [];
  const chunk = 80;
  const pageSize = 1000;
  try {
    for (let start = 0; start < wanted.length; start += chunk) {
      const slice = wanted.slice(start, start + chunk);
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await fromAny("invoice_items")
          .select("product_id, price, unit_factor, discount, invoice:invoices(invoice_type, created_at)")
          .in("product_id", slice)
          .gt("price", 0)
          .order("id", { ascending: true })
          .range(from, from + pageSize - 1);
        if (error) return null;
        const rows = (data ?? []) as Array<Record<string, unknown> & { invoice?: Record<string, unknown> | null }>;
        for (const row of rows) {
          const head = row["invoice"] as Record<string, unknown> | null | undefined;
          // مرتجع الشراء مش سعر شراء: فواتير الشراء بس، زي قاعدة السيرفر.
          if (!head || head["invoice_type"] !== "purchase") continue;
          out.push({
            product_id: (row["product_id"] as string | null) ?? null,
            price: Number(row["price"]) || 0,
            unit_factor: (row["unit_factor"] as number | null) ?? 1,
            discount: (row["discount"] as number | null) ?? 0,
            created_at: String(head["created_at"] ?? ""),
          });
        }
        if (rows.length < pageSize) break;
      }
    }
  } catch {
    return null;
  }
  return out;
}

/**
 * بيكتب سعر الشراء على صنف **بس لو لسه من غير سعر**. الشرط في الاستعلام نفسه، عشان ما نكتبش فوق سعر
 * اتسجّل في الوقت اللي إحنا شغالين فيه. صفر يعني «مفيش سعر» مش «سعر صفر».
 */
export async function updateProductCost(productId: string, cost: number): Promise<void> {
  if (!(cost > 0)) return;
  /**
   * **الكتابة على الجهاز في الوضع المحلي** (٢٦ ديسمبر ٢٠٢٦): كان بيكتب على `products` في السيرفر
   * بس. على جهاز محلي مفيش سيرفر، فالسعر ما كانش بيتكتب خالص. دلوقتي بيمشي في نفس مسار حفظ الصنف
   * (`writeOrQueue` بعملية `product`) — أوفلاين، وبيظهر على الكارت فورًا.
   */
  if (isLocalOnly()) {
    const products = (await readAll("products").catch(() => [])) as Product[];
    const product = products.find((p) => p.id === productId);
    if (!product) throw new Error("no rows");
    // صفر يعني «مفيش سعر»: ما بنكتبش فوق سعر اتسجّل.
    if (Number(product.cost_price) > 0) return;
    await writeOrQueue({ op: "product", args: { id: productId, payload: { ...product, cost_price: cost } as never, qtyBefore: null } });
    return;
  }
  const { data, error } = await fromAny("products").update({ cost_price: cost }).eq("id", productId).lte("cost_price", 0).select("id");
  if (error) throw new Error(String(error.message ?? "cost not saved"));
  if (!data || (data as unknown[]).length === 0) throw new Error("no rows");
}

/** الأصناف اللي محتاجة سعر شراء: صفر أو أقل = «مفيش سعر». */
export function productsWithoutCost(products: Product[]): Product[] {
  return products.filter((p) => !(Number(p.cost_price) > 0));
}

/**
 * آخر سعر شراء لكل صنف من سطور فواتير الشراء: الأحدث هو اللي يكسب، والسعر بالوحدة الأساسية.
 * بند بسعر صفر مش سعر، وبند من غير صنف ما بيتحسبش.
 */
export function purchaseCostsFromLines(lines: PurchaseLineForCost[]): Map<string, number> {
  const newest = new Map<string, { at: string; cost: number }>();
  for (const l of lines) {
    const id = l.product_id;
    if (!id) continue;
    const price = Number(l.price) || 0;
    if (!(price > 0)) continue;
    const factor = Number(l.unit_factor) || 1;
    // **خصم السطر جزء من التكلفة**: السيرفر بيكتب `round(price * (1 - discount/100) / factor, 4)`.
    // التصليح كان بياخد السعر الخام، فشراء ١٠ كراتين × ٦٠٠ بخصم ١٠٪ كان بيسجّل ٥٠ للقطعة بدل ٤٥ —
    // وقيمة المخزون والربح على كل بيعة بعدها أعلى من الحقيقة (١٨ ديسمبر ٢٠٢٦).
    const disc = Math.min(Math.max(Number(l.discount) || 0, 0), 100);
    const net = price * (1 - disc / 100);
    const cost = Math.round((factor > 0 ? net / factor : net) * 10000) / 10000;
    const at = String(l.created_at ?? "");
    const prev = newest.get(id);
    if (!prev || at >= prev.at) newest.set(id, { at, cost });
  }
  return new Map([...newest].map(([id, v]) => [id, v.cost]));
}

/** الدورة الواحدة: بتقرا، بتحسب، بتكتب على اللي محتاج بس، وبعد النجاح بس بتعلّم نفسها إنها خلصت. */
export async function runPurchaseCostBackfill(deps: PurchaseCostDeps): Promise<PurchaseCostRun> {
  if (deps.alreadyDone()) return { status: "done", fixed: 0, missing: 0 };
  const need = productsWithoutCost(deps.products);
  if (need.length === 0) {
    deps.markDone();
    return { status: "empty", fixed: 0, missing: 0 };
  }
  const ids = need.map((p) => p.id);
  let lines: PurchaseLineForCost[] | null = null;
  try {
    lines = await deps.loadLines(ids);
  } catch {
    lines = null;
  }
  // ما وصلناش للسطور: ما بنعلّمش إننا خلصنا، عشان نجرب أول ما النت يرجع.
  if (!lines) return { status: "pending", fixed: 0, missing: ids.length };
  const costs = purchaseCostsFromLines(lines);
  let fixed = 0;
  for (const id of ids) {
    const cost = costs.get(id);
    if (cost === undefined) continue;
    try {
      await deps.saveCost(id, cost);
      fixed++;
    } catch {
      // الكتابة وقفت في النص: اللي اتكتب اتكتب، والباقي يتعاد بعدين.
      return { status: "pending", fixed, missing: ids.length - fixed };
    }
  }
  deps.markDone();
  return { status: "done", fixed, missing: ids.length - fixed };
}

const storageKey = (uid: string) => `purchase-cost-backfill-v1:${uid}`;

function doneAlready(uid: string): boolean {
  try {
    return localStorage.getItem(storageKey(uid)) === "1";
  } catch {
    return false;
  }
}

function markDoneFor(uid: string): void {
  try {
    localStorage.setItem(storageKey(uid), "1");
  } catch {
    /* private mode or full storage: the run just tries again next time, which is harmless */
  }
}

/**
 * التشغيل من الشاشة: بياخد الأصناف من الكاش (اللي الشاشة شايفاه)، بيقرا فواتير الشراء من السيرفر
 * بجلسة المستخدم، بيكتب السعر على الأصناف اللي من غير سعر، وبعد كده بيوري ملخص قصير.
 */
export async function startPurchaseCostBackfill(qc: QueryClient): Promise<PurchaseCostRun | null> {
  const uid = storedUserId();
  if (!uid) return null;
  const products = qc.getQueryData<Product[]>(productsQuery().queryKey);
  // الأصناف لسه ما وصلتش: ما بنعملش حاجة، والمرة الجاية اللي الشاشة تفتح فيها تبعت تاني.
  if (!products || products.length === 0) return null;
  const result = await runPurchaseCostBackfill({
    products,
    loadLines: (ids) => purchaseLinesForProducts(ids),
    saveCost: (id, cost) => updateProductCost(id, cost),
    alreadyDone: () => doneAlready(uid),
    markDone: () => markDoneFor(uid),
  });
  if (result.status === "pending" || (result.fixed === 0 && result.missing === 0)) return result;
  if (result.fixed > 0) {
    await qc.invalidateQueries({ queryKey: ["products"] });
    toast.success(
      t("رجّعنا سعر الشراء لـ{n} صنف من فواتير الشراء المحفوظة.", { n: String(result.fixed) }),
      { duration: 12_000 },
    );
  }
  if (result.missing > 0) {
    toast.message(
      t("{n} صنف لسه من غير سعر شراء — مفيش له فاتورة شراء بسعر. سجّل السعر من شاشة الأصناف.", { n: String(result.missing) }),
      { duration: 12_000 },
    );
  }
  return result;
}
