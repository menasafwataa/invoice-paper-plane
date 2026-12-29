import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **«لسه بنجهّز الشاشة…» بتفضل بدل المحتوى على /uncosted** (٢٧ ديسمبر ٢٠٢٦، مراجعة بناء ٧).
 *
 * السبب: اللودر بيرجع وعد، وأي لودر بيرجع وعد بيخلي الراوتر يرسم `PendingScreen` («لسه بنجهّز
 * الشاشة…») لحد ما يخلص — والشاشة دي بتقرا كل صفوف المستندات، فالمدة مش مضمونة. وبعد كده الشاشة
 * نفسها كانت بتفضل هيكل مؤقت لحد ما القراءة تخلص.
 *
 * القاعدة اللي التست بيثبّتها: **مفيش انتظار مفتوح**. اللودر ما بيوقفش الشاشة، وبعد ثانيتين الشاشة
 * بتعرض اللي عندها (حالة فاضية واضحة) وسطر بيقول إن الباقي لسين بينزل، وزرار إعادة محاولة.
 */

// قراءة ما بتخلصش أبدًا: أسوأ حالة، وهي اللي كانت بتسيب الشاشة على الهيكل المؤقت.
const never = () => new Promise<never>(() => {});

vi.mock("@/lib/data", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/data")>();
  return {
    ...real,
    invoicesWithLinesSinceQuery: () => ({ queryKey: ["invoices-with-lines"], queryFn: never }),
    productsQuery: () => ({ queryKey: ["products"], queryFn: async () => [] }),
    settingsQuery: () => ({
      queryKey: ["settings"],
      queryFn: async () => ({
        store_name: "شركة",
        currency_code: "EGP",
        logo_path: null,
        phone: null,
        address: null,
      }),
    }),
  };
});

vi.mock("@/components/app/NotAllowed", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/components/app/NotAllowed")>();
  return { ...real, useDenied: () => null, useAllowed: () => true };
});

vi.mock("@/lib/branch-view", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/branch-view")>();
  return { ...real, useBranchView: () => "all", useBranchStock: () => null };
});

vi.mock("@/lib/cost-backfill", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/cost-backfill")>();
  return { ...real, useCostBackfill: () => ({ status: "idle", remaining: 0 }) };
});

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const real = await importOriginal<typeof import("@tanstack/react-router")>();
  const React = await import("react");
  const Link = (props: { to?: unknown; children?: React.ReactNode } & Record<string, unknown>) => {
    const { to, children, ...rest } = props;
    return React.createElement(
      "a",
      { href: String(to ?? "#"), ...rest },
      children as React.ReactNode,
    );
  };
  return {
    ...real,
    Link,
    useRouter: () => ({
      navigate: () => {},
      state: { location: { pathname: "/uncosted", search: {} } },
    }),
    useNavigate: () => () => {},
    createFileRoute: () => (opts: Record<string, unknown>) => ({ ...opts, useSearch: () => ({}) }),
  };
});

const { Route } = await import("./uncosted");
const Page = (Route as unknown as { component: () => ReactElement }).component;
const opts = Route as unknown as { loader?: unknown };

function renderPage() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <Page />
    </QueryClientProvider>,
  );
}

describe("/uncosted", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("اللودر ما بيوقفش الشاشة (مفيش شاشة انتظار بتمنع الدخول)", () => {
    // اللودر بيرجع `undefined` مش وعد: الراوتر بيرسم الشاشة على طول.
    const loader = opts.loader as ((args: unknown) => unknown) | undefined;
    if (!loader) return; // مفيش لودر خالص = الشاشة بتفتح فورًا، وده المطلوب برضه
    const out = loader({
      context: {
        queryClient: {
          ensureQueryData: () => never(),
        },
      },
      deps: { range: "month" },
    });
    expect(out).toBeUndefined();
  });

  it("ما بتعرضش أي حالة انتظار — لا هيكل مؤقت ولا سطر ولا زرار", () => {
    const { container } = renderPage();
    // **صفر حالات انتظار** (٢٩ ديسمبر ٢٠٢٦، مينا): الهيكل المؤقت اتشال، والشاشة ما بترسمش أي حاجة
    // بتقول «لسه» — لا من أول لحظة ولا بعد ثانيتين ونص.
    expect(container.querySelectorAll(".animate-pulse").length).toBe(0);
    expect(screen.queryByText(/البنود لسه بتنزل على الجهاز/)).toBeNull();
    expect(screen.queryByText("إعادة المحاولة")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(container.querySelectorAll(".animate-pulse").length).toBe(0);
    expect(screen.queryByText(/البنود لسه بتنزل على الجهاز/)).toBeNull();
    expect(screen.queryByText("إعادة المحاولة")).toBeNull();
  });

  it("ما بتقولش «لسه بنجهّز الشاشة» في أي لحظة", () => {
    renderPage();
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(document.body.textContent).not.toContain("لسه بنجهّز الشاشة");
  });
});
