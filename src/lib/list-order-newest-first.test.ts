import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * P55: every list that has a date is newest first by default.
 *
 * Mena's rule: the default order of a list is the date of its own document — the invoice, the
 * movement, the voucher — newest on top, and an account nothing has happened on yet counts from the
 * day it was opened. What he picks himself (الأقدم، المبلغ الأكثر، أبجدي) stays exactly as it is,
 * the statement stays a running sequence (oldest first), and the home screen keeps its newest
 * invoices.
 *
 * Most lists already arrived newest first (`false` is descending to `fetchAllRows`); these tests pin
 * that, and pin the lists that used to open on a name instead of a date, so a later change cannot
 * quietly put the oldest row back at the top.
 */

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

/** One exported query's body from data.ts, from its name to the next export. */
function queryBody(name: string): string {
  const src = read("src/lib/data.ts");
  const start = src.indexOf(`export const ${name} = `);
  expect(start, `${name} is not in data.ts`).toBeGreaterThan(-1);
  const end = src.indexOf("\nexport ", start + 10);
  return src.slice(start, end === -1 ? undefined : end);
}

/** One helper function's body from data.ts, from its declaration to its closing brace. */
function fnBody(name: string): string {
  const src = read("src/lib/data.ts");
  const plain = src.indexOf(`function ${name}(`);
  const asyncAt = src.indexOf(`async function ${name}(`);
  const start = plain !== -1 ? plain : asyncAt;
  expect(start, `${name} is not in data.ts`).toBeGreaterThan(-1);
  const end = src.indexOf("\n}\n", start);
  return src.slice(start, end === -1 ? undefined : end);
}

/**
 * The lists read through `fetchAllRows`, where the fourth argument is `ascending`: `false` is the
 * newest row first. A list that asks for `true` here opens on its oldest document.
 */
const NEWEST_FIRST_READS: Array<[string, string]> = [
  ["invoicesQuery", "created_at"],
  ["paymentsQuery", "created_at"],
  ["expensesQuery", "created_at"],
  ["ordersQuery", "created_at"],
  ["quotationsQuery", "created_at"],
  ["visitsQuery", "visited_at"],
  ["promotionsQuery", "created_at"],
  ["advancesQuery", "created_at"],
];

describe("the lists that arrive from the server arrive newest first", () => {
  for (const [name, column] of NEWEST_FIRST_READS) {
    it(`${name} asks for the newest row first`, () => {
      // **الكويري بيسلّم القراءة لدالة** (٣٠ ديسمبر ٢٠٢٦): `invoicesQuery`/`paymentsQuery` بقوا
      // `queryFn: readInvoiceRowsForQuery`، فالترتيب مكتوب في الدالة اللي بتقرا مش في بلوك الكويري.
      // الشرط زي ما هو: القايمة بتطلب أحدث صف أولًا — بس بنقرا المكان اللي فيه الطلب فعلًا.
      const own = queryBody(name);
      const delegates = [...own.matchAll(/\b(read[A-Za-z0-9_]+ForQuery)\b/g)].map((m) => m[1]!);
      const body = [own, ...delegates.map((fn) => fnBody(fn))].join("\n");
      // الترتيب بيتكتب على سطرين لما النداء بياخد أكثر من أرجومنت (created_at ثم false)،
      // فالمطابقة بقت على النص مع سماح بسطر جديد — الشرط نفسه ما اتغيّرش: أحدث أولًا.
      expect(body, `${name} does not read ${column} newest first`).toMatch(new RegExp(`"${column}",\\s*false`));
      expect(body, `${name} reads ${column} oldest first`).not.toMatch(new RegExp(`"${column}",\\s*true`));
    });
  }

  it("the activity log, the alerts and the transfer log stay newest first", () => {
    for (const name of ["activityQuery", "notificationsQuery", "transfersQuery", "stockMovementsQuery"]) {
      expect(queryBody(name), `${name} is not newest first`).toMatch(
        /\.order\("[a-z_]+", \{ ascending: false \}\)/,
      );
    }
  });

  it("the home screen still lists the newest invoices", () => {
    expect(queryBody("recentInvoicesQuery")).toContain('.order("created_at", { ascending: false })');
    expect(queryBody("invoicesFirstPageQuery")).toContain('.order("created_at", { ascending: false })');
  });

  it("a price list is listed newest first, with the default one always on top", () => {
    const body = queryBody("priceListsQuery");
    const def = body.indexOf('.order("is_default", { ascending: false })');
    const newest = body.indexOf('.order("created_at", { ascending: false })');
    expect(def, "the default list is not kept on top").toBeGreaterThan(-1);
    expect(newest, "the lists are not newest first").toBeGreaterThan(-1);
    // «تجزئة» is the list he sells by every day: it stays first, the rest are newest first.
    expect(def).toBeLessThan(newest);
  });
});

describe("the statement stays a running sequence", () => {
  it("a party's invoices and vouchers are still read oldest first", () => {
    // The statement adds each row to the balance above it: read newest first, every «الرصيد» line
    // on it would be wrong.
    expect(fnBody("fetchPartyInvoices")).toContain('.order("created_at", { ascending: true })');
    expect(fnBody("fetchPartyPayments")).toContain('.order("created_at", { ascending: true })');
  });

  it("the statement rows are still sorted oldest first", () => {
    const src = read("src/lib/accounting.ts");
    expect(src).toMatch(/rows\.sort\(\(a, b\) => new Date\(a\.date\)\.getTime\(\) - new Date\(b\.date\)\.getTime\(\)\)/);
  });
});

describe("the screens open on the newest row", () => {
  it("customers and suppliers open on «الأحدث»", () => {
    const screen = read("src/routes/_authenticated/parties.tsx");
    expect(screen).toContain('useState<PartySort>("recent")');
    expect(screen).toContain('["recent", "الأحدث"]');
  });

  it("an account with no movement yet counts from the day it was opened", () => {
    // A customer added a minute ago is the newest account there is: it must not sink to the bottom
    // of the list because no invoice has been written on it yet.
    const screen = read("src/routes/_authenticated/parties.tsx");
    const at = screen.indexOf("const whenById = useMemo(");
    expect(at).toBeGreaterThan(-1);
    const body = screen.slice(at, screen.indexOf("const sorted =", at));
    expect(body).toContain("lastAt.get(p.id) ?? 0");
    expect(body).toContain("p.created_at");
    // ...and the «الأحدث» order reads that map, not the movements alone.
    const recent = screen.slice(screen.indexOf('if (sort === "recent")'), screen.indexOf('if (sort === "owedDesc")'));
    expect(recent).toContain("whenById.get(b.id)");
  });

  it("the items and the stock open on «الأحدث»", () => {
    const items = read("src/routes/_authenticated/products.tsx");
    expect(items).toContain('useState<ProductSort>("newest")');
    expect(items).toContain('["newest", "الأحدث"]');
    const stock = read("src/routes/_authenticated/inventory.tsx");
    expect(stock).toContain('useState<StockSort>("newest")');
    expect(stock).toContain('["newest", "الأحدث"]');
  });

  it("«الأحدث» for an item is its own date, then its id, and the newer one is first", () => {
    for (const file of ["src/routes/_authenticated/products.tsx", "src/routes/_authenticated/inventory.tsx"]) {
      const src = read(file);
      const at = src.indexOf('if (sort === "newest")');
      expect(at, `${file} has no newest order`).toBeGreaterThan(-1);
      const body = src.slice(at, at + 400);
      expect(body).toContain("return at < bt ? 1 : -1");
      expect(body).toContain("return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;");
    }
  });

  it("the visits list puts the customer visited last on top", () => {
    /**
     * **الترتيب اتنقل للموديل** (٣٠ ديسمبر ٢٠٢٦): الشاشة مابقتش بتفرز بنفسها — `visits.tsx` بتاخد
     * `model.done` و`model.lastVisitById` من `visitsScreenModel`، والفرز بقى جوه `visits-screen.ts`.
     * الحارس القديم كان بيدوّر على الفرز في الشاشة فبقى أحمر والترتيب سليم. الشرط زي ما هو:
     * آخر زيارة فوق — `b` قبل `a`.
     */
    const model = read("src/lib/visits-screen.ts");
    const at = model.indexOf("const lastVisitById = new Map<string, string>()");
    expect(at, "the last-visit map is not in visits-screen.ts").toBeGreaterThan(-1);
    const body = model.slice(at, model.indexOf("\n  return", at));
    expect(body).toContain('(lastVisitById.get(b.id) ?? "").localeCompare(lastVisitById.get(a.id)');
  });

  it("the lists he can order himself keep every order he can pick", () => {
    // Nothing was taken away: the newest order was added, the rest are where they were.
    const invoices = read("src/routes/_authenticated/invoices.tsx");
    expect(invoices).toContain('["oldest", "الأقدم"]');
    // السندات: صف الفلاتر اتوحّد في مكوّن لوحده (٢٧ ديسمبر ٢٠٢٦)، والترتيب مكانه ما اتغيّرش.
    const payments =
      read("src/routes/_authenticated/payments.tsx") + read("src/components/app/PaymentsFilters.tsx");
    expect(payments).toContain('["oldest", "الأقدم"]');
    const orders = read("src/routes/_authenticated/orders.tsx");
    expect(orders).toContain('["oldest", "الأقدم"]');
    const parties = read("src/routes/_authenticated/parties.tsx");
    expect(parties).toContain('["name", "أبجدي"]');
    const items = read("src/routes/_authenticated/products.tsx");
    expect(items).toContain('["name", "أبجدي"]');
  });
});
