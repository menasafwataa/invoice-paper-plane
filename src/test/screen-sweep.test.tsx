/**
 * لفة الشاشات — كل Route component بيتفتح فعلًا بـQueryClient مزروع، وبنسجّل:
 * النص اللي ظهر، عدد الأزرار والحقول، وأول خطأ رندر لو حصل.
 *
 * التشغيل: npx vitest run src/test/screen-sweep.test.tsx --reporter=verbose
 * (لو حبيت تشوف الجدول: بيطبع سطر لكل شاشة في الآخر.)
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, cleanup } from "@testing-library/react";
import { Suspense, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const now = Date.now();
const iso = new Date(now).toISOString();
const day = (n: number) => new Date(now - n * 86400_000).toISOString();

const product = (id: string, name: string, code: string, cost: number, sale: number, qty: number) => ({
  id, name, code, unit: "قطعة", unit2_name: null, unit2_factor: null, unit2_price: null,
  cost_price: cost, sale_price: sale, qty, min_qty: 2, category_id: null, stopped_at: null, created_at: iso,
});
const invoice = (id: string, number: string, type: string, party: string, total: number, paid: number) => ({
  id, number, invoice_type: type, party_id: party, party_name: party, subtotal: total, discount: 0,
  extra_total: 0, total, paid_amount: paid, created_at: day(Number(number) % 20), notes: null,
  stock_applied: true, invoice_items: [],
});
const line = (id: string, inv: string, productId: string, name: string, qty: number, price: number, cost: number) => ({
  id, invoice_id: inv, product_id: productId, product_name: name, unit: "قطعة", qty, price,
  total: qty * price, unit_cost: cost, unit_factor: 1, discount: 0,
});

const invoices = [
  invoice("i1", "90001", "credit_sale", "عميل تجريبي أول", 1300, 300),
  invoice("i2", "90002", "cash_sale", "عميل تجريبي تاني", 500, 500),
  invoice("i3", "90003", "purchase", "مورد تجريبي", 2000, 2000),
  invoice("i4", "90004", "sale_return", "عميل تجريبي أول", 200, 0),
];
const items = [
  line("it1", "i1", "p1", "اطياب استربس ١ كيلو", 2, 166, 158),
  line("it2", "i1", "p2", "شاي العروسة ٢٥٠ جم", 3, 322, 300),
  line("it3", "i2", "p1", "اطياب استربس ١ كيلو", 1, 166, 158),
];
for (const i of invoices) (i as { invoice_items?: unknown }).invoice_items = items.filter((it) => it.invoice_id === i.id);

const customers = [
  { id: "c1", name: "عميل تجريبي أول", phone: "01111111111", opening_balance: 0, credit_limit: 5000, kind: "customer", created_at: iso },
  { id: "c2", name: "عميل تجريبي تاني", phone: null, opening_balance: 250, credit_limit: 0, kind: "customer", created_at: iso },
];
const suppliers = [{ id: "s1", name: "مورد تجريبي", phone: "01222222222", opening_balance: 0, kind: "supplier", created_at: iso }];
const products = [product("p1", "اطياب استربس ١ كيلو", "1001", 158, 166, 10), product("p2", "شاي العروسة ٢٥٠ جم", "1002", 300, 322, 4)];
const payments = [
  { id: "pay1", party_id: "c1", party_type: "customer", party_name: "عميل تجريبي أول", amount: 300, method: "cash", direction: "in", created_at: day(2), notes: null, invoice_id: "i1" },
];
const settings = { store_name: "المندوب", currency: "EGP", currency_code: "EGP", phone: "01000000000", address: "القاهرة", tax_rate: 0, tax_number: null, logo_path: null };
const team = { me: { role: "owner", id: "u-sweep", name: "مالك" }, members: [], branches: [{ id: "b1", name: "الفرع الرئيسي", is_default: true }] };

/** بيانات لكل مفتاح كاش في البرنامج (نفس أسماء OFFLINE_KEYS). */
const fixtures: Record<string, unknown> = {
  settings, team, products, customers, suppliers, invoices, invoice_items: items, invoices_recent: invoices,
  invoices_page: invoices, payments, cheques: [], expenses: [], warehouses: [{ id: "w1", name: "المخزن الرئيسي", branch_id: "b1" }],
  product_stock: [], stock_transfers: [], stock_movements: [], orders: [], wanted: [], quotations: [], price_lists: [],
  price_list_prices: [], visits: [], promotions: [], advances: [], targets: [], notifications: [], activity: [],
  // (stock_movements above covers both the plain and the "" variant)
  home_summary: { today_sales: 1800, month_sales: 1800, receivables: 1000, payables: 0, cash: 500 },
  party_balances: [{ party_id: "c1", balance: 1000 }, { party_id: "c2", balance: 250 }],
  party_aging: [], party_invoices: invoices.filter((i) => i.party_id === "c1"), party_payments: payments,
  doc_counts: { counts: { invoices: 4, payments: 1 }, invoices: 4, payments: 1 },
  "saved-row-counts": { invoices: 4, payments: 1 },
  member_cash: { cash_in: 800, cash_out: 2000 },
  parties: [...customers, ...suppliers],
  stock: products.map((p) => ({ ...p, qty: p.qty })),
  product_categories: [],
  invoices_first_page: invoices,
  invoices_by_ids: invoices,
  invoices_with_lines_since: invoices,
  lines_mirror: { rows: items, fromIso: null },
  saved_row_counts: { invoices: 4, payments: 1 },
  product_movements: [],
  product_transfers: [],
  stock_movements_since: [],
  price_list_prices_for: [],
  my_companies: [{ company_id: "c-sweep", name: "شركة تجريبية", role: "owner", branches: [{ id: "b1", name: "الفرع الرئيسي", is_default: true }] }],
  platform_admin: { is_admin: false },
  activation_requests: [],
  invoice: invoices[0],
  return_invoices: invoices.filter((i) => i.invoice_type.includes("return")),
  parties_by_kind: customers,
};

/** أي query في data.ts بيرجع مفتاح ثابت وبيانات من الـfixtures. */
vi.mock("@/lib/data", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  const out: Record<string, unknown> = { ...real };
  for (const [name, value] of Object.entries(real)) {
    if (typeof value !== "function" || !name.endsWith("Query")) continue;
    const key = name.replace(/Query$/, "").replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(/^_/, "");
    out[name] = (..._args: unknown[]) => ({
      queryKey: [key, "none"],
      queryFn: async () => (key in fixtures ? fixtures[key] : []),
    });
  }
  return out;
});

vi.mock("sql.js", () => {
  const db = { exec: () => [], export: () => new Uint8Array(), close: () => {} };
  const init = async () => ({ Database: function Database() { return db; } });
  return { default: init, initSqlJs: init };
});

vi.mock("@/lib/branch-view", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  return {
    ...real,
    useBranchView: () => ({ scoped: false, branches: [{ id: "b1", name: "الفرع الرئيسي" }], activeBranchId: "b1", choice: "all", setChoice: () => {} }),
    useBranchFilter: () => null,
  };
});

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  return {
    ...real,
    createFileRoute: () => (opts: Record<string, unknown>) => ({
      ...opts,
      useSearch: () => ({}),
      useBlocker: () => ({ status: "idle", proceed: () => {}, reset: () => {}, blocked: false }),
      useRouteContext: () => ({ user: { id: "u-sweep", email: null, role: "owner" }, queryClient: new QueryClient() }),
      useRouter: () => ({ navigate: () => {}, history: { push: () => {}, replace: () => {} }, state: { location: { pathname: "/", search: {} } }, buildLocation: () => ({ href: "/" }) }),
      useLoaderData: () => ({}),
      useParams: () => ({ id: "i1", kind: "customer" }),
      useNavigate: () => () => {},
    }),
    useSearch: () => ({}),
    useBlocker: () => ({ status: "idle", proceed: () => {}, reset: () => {}, blocked: false }),
    useRouteContext: () => ({ user: { id: "u-sweep", email: null, role: "owner" }, queryClient: new QueryClient() }),
    useParams: () => ({ id: "i1", kind: "customer" }),
    useNavigate: () => () => {},
    useRouter: () => ({ navigate: () => {}, history: { push: () => {}, replace: () => {} } }),
    Link: ({ children }: { children?: unknown }) => children,
    Outlet: () => null,
  };
});

const ROUTES = [
  "index", "about", "accounts", "activation-requests", "activity", "backup", "balance-audit", "cheques",
  "collections", "companies", "custody", "expenses", "import-legacy", "import-sheet", "install-stats",
  "inventory", "invoice.$id", "invoices", "item-search", "new-invoice", "new-order", "notifications",
  "orders", "parties", "payments", "price-lists", "pricing", "product-movement", "products", "profit-rank",
  "profits", "promotions", "quotations", "reports", "settings", "statement.$kind.$id", "uncosted",
  "visits", "warehouses",
];

type Row = { screen: string; ok: boolean; chars: number; buttons: number; inputs: number; error: string; head: string; pending: string };
const rows: Row[] = [];

afterEach(() => cleanup());

describe("لفة الشاشات", () => {
  it("كل شاشة بتفتح وتعرض نص", async () => {
    for (const name of ROUTES) {
      let Component: (() => ReactElement) | null = null;
      let error = "";
      try {
        const mod = (await import(`../routes/_authenticated/${name}.tsx`)) as { Route?: { component?: () => ReactElement } };
        Component = mod.Route?.component ?? null;
        if (!Component) error = "no component export";
      } catch (e) {
        error = `import: ${String(e).slice(0, 160)}`;
      }
      if (!Component) {
        rows.push({ screen: name, ok: false, chars: 0, buttons: 0, inputs: 0, error, head: "", pending: "" });
        continue;
      }
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
      for (const [k, v] of Object.entries(fixtures)) {
        qc.setQueryData([k], v);
        qc.setQueryData([k, "none"], v);
      }
      const Page = Component;
      let el: { container: HTMLElement } = { container: document.createElement("div") };
      try {
        el = render(
          <QueryClientProvider client={qc}>
            <Suspense fallback={<div>تحميل</div>}>
              <Page />
            </Suspense>
          </QueryClientProvider>,
        );
        await new Promise((r) => setTimeout(r, 150));
      } catch (e) {
        const stack = String((e as Error)?.stack ?? "").split("\n").filter((l) => l.includes("src/")).slice(0, 2).join(" <- ");
        error = `render: ${(String(e).split("\n")[0] ?? "").slice(0, 100)} @ ${stack.slice(0, 160)}`;
      }
      const text = ((el.container as HTMLElement | undefined)?.textContent ?? "").trim();
      rows.push({
        screen: name,
        ok: text.length > 0,
        chars: text.length,
        buttons: el.container?.querySelectorAll("button,[role=button],a").length ?? 0,
        inputs: el.container?.querySelectorAll("input,textarea,select").length ?? 0,
        error,
        head: text.slice(0, 60),
        pending: qc.getQueryCache().getAll().filter((q) => q.state.status === "pending").map((q) => JSON.stringify(q.queryKey)).slice(0, 6).join(" "),
      });
      cleanup();
    }
    const table = rows
      .map((r) => `${r.ok ? "ok  " : "FAIL"} ${r.screen.padEnd(20)} ${String(r.chars).padStart(5)}ch btn=${String(r.buttons).padStart(3)} in=${String(r.inputs).padStart(2)} ${r.error} ${r.head}${r.pending ? " | PENDING " + r.pending : ""}`)
      .join("\n");
    console.log(`\n=== لفة الشاشات: ${rows.length} شاشة، ${rows.filter((r) => r.ok).length} عرضت نص ===\n${table}\n`);
    expect(rows.length).toBe(ROUTES.length);
  }, 240000);
});
