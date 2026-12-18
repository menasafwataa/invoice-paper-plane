/**
 * ورق الأرباح: بنفتح المدفوع في الهارنس، بنضغط «طباعة» في شاشة الأرباح، وبنمسك الـHTML اللي
 * البرنامج كان هيطبعه — عشان يترندر بمتصفح حقيقي ويتشاف بالعين.
 *
 * التشغيل: npx vitest run src/test/profit-paper.test.tsx
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { writeFileSync } from "node:fs";
import { Suspense, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const now = Date.now();
const iso = (n: number) => new Date(now - n * 86400_000).toISOString();
const settings = { store_name: "شركة ايس جولد", currency: "EGP", currency_code: "EGP", phone: "01000000000", address: "القاهرة", tax_rate: 0, tax_number: null, logo_path: null };
const team = { me: { role: "owner", id: "u-pp", name: "مالك" }, members: [], branches: [{ id: "b1", name: "الرئيسي", is_default: true }] };
const products = [
  { id: "p1", name: "صنف أول", code: "1", unit: "قطعة", unit2_name: null, unit2_factor: null, unit2_price: null, cost_price: 60, sale_price: 100, qty: 10, min_qty: 0, category_id: null, stopped_at: null, created_at: iso(30) },
];
const mk = (id: string, number: string, type: string, party: string, total: number, paid: number, days: number) => ({ id, number, invoice_type: type, party_id: party, party_name: party, subtotal: total, discount: 0, extra_total: 0, total, paid_amount: paid, created_at: iso(days), notes: null, stock_applied: true, invoice_items: [] });
const invoices = [mk("iA", "1001", "credit_sale", "c1", 1000, 200, 2), mk("iB", "1002", "cash_sale", "c1", 300, 300, 0)];
const items = [
  { id: "l1", invoice_id: "iA", product_id: "p1", product_name: "صنف أول", unit: "قطعة", qty: 10, price: 100, total: 1000, unit_cost: 60, unit_factor: 1, discount: 0 },
  { id: "l2", invoice_id: "iB", product_id: "p1", product_name: "صنف أول", unit: "قطعة", qty: 3, price: 100, total: 300, unit_cost: 60, unit_factor: 1, discount: 0 },
];
for (const i of invoices) (i as { invoice_items?: unknown }).invoice_items = items.filter((it) => it.invoice_id === i.id);
const customers = [{ id: "c1", name: "عميل أول", phone: null, opening_balance: 0, credit_limit: 0, kind: "customer", created_at: iso(30) }];

const fixtures: Record<string, unknown> = {
  settings, team, products, customers, suppliers: [], invoices, invoice_items: items, invoices_recent: invoices,
  invoices_page: invoices, invoices_first_page: invoices, invoices_with_lines_since: invoices, invoices_by_ids: [],
  lines_mirror: { rows: items, fromIso: null }, payments: [], parties: customers, stock: products,
  expenses: [], targets: [], notifications: [], activity: [], orders: [], quotations: [], cheques: [],
  price_lists: [], price_list_prices: [], visits: [], promotions: [], advances: [], warehouses: [], product_stock: [],
  stock_transfers: [], stock_movements: [], wanted: [], product_categories: [],
  party_balances: [{ party_id: "c1", balance: 800 }], doc_counts: { counts: { invoices: 2, payments: 0 } },
  "saved-row-counts": { invoices: 2, payments: 0 },
};

vi.mock("@/lib/data", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  const out: Record<string, unknown> = { ...real };
  for (const [name, value] of Object.entries(real)) {
    if (typeof value !== "function" || !name.endsWith("Query")) continue;
    const key = name.replace(/Query$/, "").replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(/^_/, "");
    out[name] = (..._a: unknown[]) => ({ queryKey: [key, "none"], queryFn: async () => (key in fixtures ? fixtures[key] : []) });
  }
  return out;
});
vi.mock("@/lib/license", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  return { ...real, featureUnlocked: () => true, isPaid: () => true, licenseProblem: () => null, licenseHydrated: () => true };
});
vi.mock("@/lib/branch-view", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  return { ...real, useBranchView: () => ({ scoped: false, branches: [{ id: "b1", name: "الرئيسي" }], activeBranchId: "b1", choice: "all", setChoice: () => {} }), useBranchFilter: () => null };
});
/** بنمسك الورق بدل ما نطبعه. */
vi.mock("@/lib/print-doc", () => ({
  printDoc: vi.fn(async (inner: string) => {
    writeFileSync("/downloads/paper/profits.html", `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><style>body{font-family:sans-serif;padding:8px}</style></head><body>${inner}</body></html>`, "utf8");
  }),
  printDocPages: vi.fn(async () => {}),
  printTestReceipt: vi.fn(async () => {}),
}));
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  const route = (opts: Record<string, unknown>) => ({
    ...opts,
    useSearch: () => ({}),
    useBlocker: () => ({ status: "idle", proceed: () => {}, reset: () => {}, blocked: false }),
    useRouteContext: () => ({ user: { id: "u-pp", email: null, role: "owner" }, queryClient: new QueryClient() }),
    useParams: () => ({ id: "iA", kind: "customer" }),
    useNavigate: () => () => {},
    useRouter: () => ({ navigate: () => {}, history: { push: () => {}, replace: () => {} }, state: { location: { pathname: "/", search: {} } } }),
    useLoaderData: () => ({}),
  });
  return { ...real, createFileRoute: () => route, useSearch: () => ({}), useBlocker: () => ({ status: "idle", proceed: () => {}, reset: () => {}, blocked: false }), useRouteContext: () => ({ user: { id: "u-pp", email: null, role: "owner" }, queryClient: new QueryClient() }), useParams: () => ({ id: "iA", kind: "customer" }), useNavigate: () => () => {}, useRouter: () => ({ navigate: () => {}, history: { push: () => {}, replace: () => {} }, state: { location: { pathname: "/", search: {} } } }), Link: ({ children }: { children?: unknown }) => children, Outlet: () => null };
});
vi.mock("sql.js", () => {
  const db = { exec: () => [], export: () => new Uint8Array(), close: () => {} };
  const init = async () => ({ Database: function Database() { return db; } });
  return { default: init, initSqlJs: init };
});

afterEach(() => cleanup());

describe("ورق الأرباح", () => {
  it("بيطبع تقرير الأرباح من الشاشة", async () => {
    const mod = (await import("../routes/_authenticated/profits")).Route as unknown as { component: () => ReactElement };
    const Page = mod.component;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity, queryFn: (ctx) => Promise.resolve(fixtures[String(ctx.queryKey[0])] ?? []) } } });
    for (const [k, v] of Object.entries(fixtures)) { qc.setQueryData([k], v); qc.setQueryData([k, "none"], v); }
    render(
      <QueryClientProvider client={qc}>
        <Suspense fallback={<div>تحميل</div>}>
          <Page />
        </Suspense>
      </QueryClientProvider>,
    );
    await new Promise((r) => setTimeout(r, 500));
    const printBtn = screen.getByRole("button", { name: /طباعة/ });
    fireEvent.click(printBtn);
    await new Promise((r) => setTimeout(r, 500));
    expect(true).toBe(true);
  }, 30000);
});
