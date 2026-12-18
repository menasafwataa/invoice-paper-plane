/**
 * حفظ تفاعلي: حذف صنف من الشاشة — بيتحفظ على الجهاز (writeOrQueue) مش بيروح للسيرفر مباشرة.
 * نمط التست ده زي src/routes/_authenticated/-expenses.test.tsx.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Suspense, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const writes: Array<{ op: string; args: unknown }> = [];

vi.mock("@/lib/write-queue", () => ({
  writeOrQueue: vi.fn(async (w: { op: string; args: unknown }) => {
    writes.push(w);
    return "queued";
  }),
}));

const iso = new Date().toISOString();
const products = [{ id: "p1", name: "صنف أول", code: "1", unit: "قطعة", unit2_name: null, unit2_factor: null, unit2_price: null, cost_price: 60, sale_price: 100, qty: 10, min_qty: 0, category_id: null, stopped_at: null, created_at: iso }];
const settings = { store_name: "شركة", currency: "EGP", currency_code: "EGP", phone: null, address: null, logo_path: null };
const team = { me: { role: "owner" }, members: [], branches: [] };

const fixtures: Record<string, unknown> = {
  products, stock: products, product_categories: [], settings, team,
  customers: [], suppliers: [], parties: [], invoices: [], invoice_items: [], payments: [],
  expenses: [], targets: [], notifications: [], activity: [], orders: [], quotations: [], cheques: [],
  price_lists: [], price_list_prices: [], visits: [], promotions: [], advances: [], warehouses: [],
  product_stock: [], stock_transfers: [], stock_movements: [], wanted: [], invoices_page: [], invoices_recent: [],
  party_balances: [], doc_counts: { counts: { invoices: 0, payments: 0 } }, "saved-row-counts": { invoices: 0, payments: 0 },
  invoices_with_lines_since: [], lines_mirror: { rows: [], fromIso: null }, invoices_by_ids: [],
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
vi.mock("@/lib/branch-view", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  return { ...real, useBranchView: () => ({ scoped: false, branches: [{ id: "b1", name: "الرئيسي" }], activeBranchId: "b1", choice: "all", setChoice: () => {} }), useBranchFilter: () => null };
});
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  const route = (opts: Record<string, unknown>) => ({ ...opts, useSearch: () => ({}), useBlocker: () => ({ status: "idle", proceed: () => {}, reset: () => {}, blocked: false }), useRouteContext: () => ({ user: { id: "u-del", email: null, role: "owner" }, queryClient: new QueryClient() }), useParams: () => ({}), useNavigate: () => () => {}, useRouter: () => ({ navigate: () => {}, history: { push: () => {}, replace: () => {} }, state: { location: { pathname: "/", search: {} } } }), useLoaderData: () => ({}) });
  return { ...real, createFileRoute: () => route, useSearch: () => ({}), useBlocker: () => ({ status: "idle", proceed: () => {}, reset: () => {}, blocked: false }), useRouteContext: () => ({ user: { id: "u-del", email: null, role: "owner" }, queryClient: new QueryClient() }), useParams: () => ({}), useNavigate: () => () => {}, useRouter: () => ({ navigate: () => {}, history: { push: () => {}, replace: () => {} }, state: { location: { pathname: "/", search: {} } } }), Link: ({ children }: { children?: unknown }) => children, Outlet: () => null };
});
vi.mock("sql.js", () => {
  const db = { exec: () => [], export: () => new Uint8Array(), close: () => {} };
  const init = async () => ({ Database: function Database() { return db; } });
  return { default: init, initSqlJs: init };
});

afterEach(() => cleanup());

describe("حفظ صنف تفاعلي", () => {
  it("حذف صنف بيمشي على الطابور", async () => {
    writes.length = 0;
    const mod = (await import("../routes/_authenticated/products")).Route as unknown as { component: () => ReactElement };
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
    await new Promise((r) => setTimeout(r, 400));
    // الأول إيقاف الصنف (زر مباشر)، وبعدين الحذف (له حوار) — الترتيب مهم لأن الحوار بيغطي الشاشة.
    const stop = screen.getAllByRole("button", { name: "إيقاف الصنف" })[0]!;
    fireEvent.click(stop);
    await waitFor(() => expect(writes.some((w) => w.op === "product_stop")).toBe(true), { timeout: 3000 });

    const trash = screen.getAllByRole("button", { name: "حذف" })[0]!;
    fireEvent.click(trash);
    await new Promise((r) => setTimeout(r, 200));
    const confirm = screen.getAllByRole("button", { name: "حذف" }).at(-1)!;
    fireEvent.click(confirm);
    await waitFor(() => expect(writes.some((w) => w.op === "product_delete")).toBe(true), { timeout: 3000 });
    expect(writes.find((w) => w.op === "product_delete")?.args).toEqual({ id: "p1" });


  }, 30000);
});
