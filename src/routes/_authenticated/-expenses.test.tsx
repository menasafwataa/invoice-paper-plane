import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { Suspense, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { QueuedWrite } from "@/lib/write-queue";

/**
 * One expense saved with no connection used to read twice on the screen, and the total with it:
 * the screen put the new row in the cache itself while the queued write already drew it. A 250
 * expense read 500 until the connection came back. The screen now draws the queued write alone.
 */

const queued: QueuedWrite[] = [];

vi.mock("@/lib/write-queue", () => ({
  writeOrQueue: vi.fn(async (w: object) => {
    const write = { ...w, qid: "q-1", clientId: "q-1", createdAt: Date.now(), attempts: 0, branchId: null };
    queued.push(write as unknown as QueuedWrite);
    return "queued";
  }),
}));

vi.mock("@/lib/pending", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/pending")>();
  const { useQueryClient } = await import("@tanstack/react-query");
  // The real composition: the rows the screen holds, plus what is still queued here.
  //
  // الرقم بيتقري من كاش الاستعلام مش من `@/lib/data`: الاستيراد جوه المصنع ده كان بيعمل دايرة
  // (pending → data → … → pending) وكل مصنع مستني `importOriginal` بتاع التاني، فالملف كان
  // بيعلّق في مرحلة التحميل و`npm test` ما بيخلصش خالص.
  return {
    ...real,
    usePendingWrites: () => [...queued],
    useExpensesWithPending: () => {
      const data = (useQueryClient().getQueryData(["expenses"]) as Parameters<typeof real.applyQueuedExpenseWrites>[0]) ?? [];
      return real.applyQueuedExpenseWrites(data, [...queued]);
    },
  };
});

vi.mock("@/lib/data", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/data")>();
  return {
    ...real,
    expensesQuery: () => ({ queryKey: ["expenses"], queryFn: async () => [] }),
    settingsQuery: () => ({
      queryKey: ["settings"],
      queryFn: async () => ({ store_name: "شركة", currency_code: "EGP", logo_path: null, phone: null, address: null }),
    }),
  };
});

// Which branch the screen is narrowed to: the page asks the team first, and this test is about the
// expense row itself.
// الشاشة محجوبة ببوابة صلاحيات على الجهاز، والتست ده عن سطر المصروف نفسه مش عن الصلاحيات.
vi.mock("@/components/app/NotAllowed", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/components/app/NotAllowed")>();
  return { ...real, useDenied: () => null, useAllowed: () => true };
});

vi.mock("@/lib/branch-view", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/branch-view")>();
  return { ...real, useBranchView: () => "all" };
});

// The page asks the route for its search params; without a router in this test the route object
// answers with none.
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const real = await importOriginal<typeof import("@tanstack/react-router")>();
  const React = await import("react");
  // الصفحة نفسها مابتستعملش راوتر، بس الكروت اللي جواها بترسم `Link` وبتسأل `useRouter` — من غير
  // راوتر حقيقي في التست دي بتقع (`reading 'isServer'`)، فبتترسم هنا كوصلة عادية.
  const Link = (props: { to?: unknown; children?: React.ReactNode } & Record<string, unknown>) => {
    const { to, children, ...rest } = props;
    return React.createElement("a", { href: String(to ?? "#"), ...rest }, children as React.ReactNode);
  };
  return {
    ...real,
    Link,
    useRouter: () => ({ navigate: () => {}, state: { location: { pathname: "/expenses", search: {} } } }),
    useNavigate: () => () => {},
    createFileRoute: () => (opts: Record<string, unknown>) => ({ ...opts, useSearch: () => ({}) }),
  };
});

const { Route } = await import("./expenses");
const Page = (Route as unknown as { component: () => ReactElement }).component;

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(["expenses"], []);
  qc.setQueryData(["settings"], { store_name: "شركة", currency_code: "EGP", logo_path: null, phone: null, address: null });
  return render(
    <QueryClientProvider client={qc}>
      <Suspense fallback={<span>…</span>}>
        <Page />
      </Suspense>
    </QueryClientProvider>,
  );
}

describe("an expense saved with no connection", () => {
  beforeEach(() => {
    queued.length = 0;
  });

  it("reads once on the screen and the total is its own amount", async () => {
    renderPage();
    const desc = await screen.findByPlaceholderText("مثال: مغسلة");
    const { fireEvent } = await import("@testing-library/react");
    fireEvent.change(desc, { target: { value: "كهربا" } });
    // The amount box opens empty: a ready zero reads as an amount already entered.
    fireEvent.change(screen.getByPlaceholderText("مثلاً قيمة المصروف"), { target: { value: "250" } });
    // The category is picked from the shop's own list now («عام» is always in it).
    fireEvent.change(screen.getByLabelText("التصنيف"), { target: { value: "عام" } });
    fireEvent.click(screen.getByRole("button", { name: /إضافة مصروف/ }));

    await waitFor(() => expect(queued).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    await waitFor(() => {
      // One row, and the total above it is that row's own amount - not twice it.
      expect(screen.getAllByText("كهربا")).toHaveLength(1);
      // The total carries its unit now: «250 ج.م», never a bare number and never «undefined».
      expect(document.querySelector(".font-display")?.textContent).toBe("250 ج.م");
    });
  });
});
