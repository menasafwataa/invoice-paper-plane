import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Suspense, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **الشرايح بتملا الحقل، والرفض بيسمّي الحقل الناقص** (٣١ ديسمبر ٢٠٢٦، بلاغ من الشاشة نفسها).
 *
 * مينا: شرايح «٥ قطعة» و«٥٪» في فورم عرض الكميات مش بتكتب في «أقل كمية» و«النسبة ٪»، فبيضطر
 * يكتب الأرقام بإيده؛ ولما الحقول تفضل فاضية، «إضافة العرض» بيفشل وبيقول «اختار الصنف» — وهو
 * صنف مختار أصلًا — والحقل الناقص الحقيقي عمره ما بيتسمّى.
 *
 * الحارسان هنا: الشريحة بتكتب في الحقل اللي جنبها، والرسالة بتسمّي اللي ناقص فعلًا.
 */
const toasts: Array<{ kind: string; message: string }> = [];
vi.mock("sonner", () => ({
  toast: {
    error: (m: string) => void toasts.push({ kind: "error", message: m }),
    success: (m: string) => void toasts.push({ kind: "success", message: m }),
  },
}));

const writes: Array<Record<string, unknown>> = [];
vi.mock("@/lib/write-queue", () => ({
  writeOrQueue: vi.fn(async (w: Record<string, unknown>) => {
    writes.push(w);
    return "queued";
  }),
}));

vi.mock("@/lib/pending", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/pending")>();
  return { ...real, usePendingWrites: () => [] };
});

vi.mock("@/lib/data", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/data")>();
  return {
    ...real,
    productsQuery: () => ({
      queryKey: ["products"],
      queryFn: async () => [{ id: "p-1", name: "شامبو", price: 100, stock: 5, unit: "قطعة", active: true }],
    }),
    promotionsQuery: () => ({ queryKey: ["promotions"], queryFn: async () => [] }),
    teamQuery: () => ({
      queryKey: ["team"],
      queryFn: async () => ({ me: { role: "owner", user_id: "u1" }, members: [] }),
    }),
  };
});

vi.mock("@/components/app/NotAllowed", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/components/app/NotAllowed")>();
  return { ...real, useDenied: () => null };
});

vi.mock("@/lib/offline-status", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/offline-status")>();
  return { ...real, useNotLoaded: () => false };
});

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const real = await importOriginal<typeof import("@tanstack/react-router")>();
  const React = await import("react");
  const Link = (props: { to?: unknown; children?: React.ReactNode } & Record<string, unknown>) => {
    const { to, children, ...rest } = props;
    return React.createElement("a", { href: String(to ?? "#"), ...rest }, children as React.ReactNode);
  };
  return {
    ...real,
    Link,
    useRouter: () => ({ navigate: () => {}, state: { location: { pathname: "/promotions", search: {} } } }),
    useNavigate: () => () => {},
    createFileRoute: () => (opts: Record<string, unknown>) => ({ ...opts, useSearch: () => ({}) }),
  };
});

const { Route } = await import("./promotions");
const Page = (Route as unknown as { component: () => ReactElement }).component;

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(["products"], [{ id: "p-1", name: "شامبو", price: 100, stock: 5, unit: "قطعة", active: true }]);
  qc.setQueryData(["promotions"], []);
  qc.setQueryData(["team"], { me: { role: "owner", user_id: "u1" }, members: [] });
  return render(
    <QueryClientProvider client={qc}>
      <Suspense fallback={<span>…</span>}>
        <Page />
      </Suspense>
    </QueryClientProvider>,
  );
}

/** يختار الصنف من نتايج البحث — نفس اللي بيعمله المندوب. */
async function pickProduct() {
  const search = await screen.findByPlaceholderText("ابحث عن الصنف");
  fireEvent.change(search, { target: { value: "شامبو" } });
  const hit = await screen.findByRole("button", { name: "شامبو" });
  fireEvent.click(hit);
}

const qtyBox = () => screen.getByPlaceholderText("أقل كمية (مثال 10)") as HTMLInputElement;

beforeEach(() => {
  toasts.length = 0;
  writes.length = 0;
});

describe("فورم عرض الكميات", () => {
  it("شريحة «٥ قطعة» بتكتب ٥ في «أقل كمية»", async () => {
    renderPage();
    await pickProduct();
    expect(qtyBox().value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: /^5 قطعة$/ }));
    await waitFor(() => expect(qtyBox().value).toBe("5"));
  });

  it("شريحة «١٠٪» بتكتب ١٠ في «النسبة ٪»", async () => {
    renderPage();
    await pickProduct();
    const pct = screen.getByPlaceholderText("النسبة ٪") as HTMLInputElement;
    expect(pct.value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: /^10٪$/ }));
    await waitFor(() => expect(pct.value).toBe("10"));
  });

  it("الشريحة بتكتب فوق رقم مكتوب بالإيد", async () => {
    renderPage();
    await pickProduct();
    fireEvent.change(qtyBox(), { target: { value: "3" } });
    expect(qtyBox().value).toBe("3");
    fireEvent.click(screen.getByRole("button", { name: /^5 قطعة$/ }));
    await waitFor(() => expect(qtyBox().value).toBe("5"));
  });

  it("شريحة النوع مش بتكتب رقم — والعنوان بيقول إنها نوع", async () => {
    renderPage();
    await pickProduct();
    const pct = screen.getByPlaceholderText("النسبة ٪") as HTMLInputElement;
    // «خصم نسبة» بتغيّر النوع بس؛ الحقل بيفضل فاضي زي ما هو.
    fireEvent.click(screen.getByRole("button", { name: "خصم نسبة" }));
    expect(pct.value).toBe("");
    // والعنوان فوقها بيقول إنها نوع العرض، مش رقم.
    expect(screen.getByText("نوع العرض")).toBeTruthy();
  });

  it("الرفض بيسمّي الحقل الناقص، مش الصنف اللي اتختار", async () => {
    renderPage();
    await pickProduct();
    fireEvent.click(screen.getByRole("button", { name: "إضافة العرض" }));
    await waitFor(() => expect(toasts).toHaveLength(1));
    expect(toasts[0]?.kind).toBe("error");
    expect(toasts[0]?.message).toContain("أقل كمية");
    expect(toasts[0]?.message).not.toContain("اختار الصنف");
    expect(writes).toHaveLength(0);
  });

  it("الاسم المكتوب في البحث من غير اختيار بيقول اختار من القايمة", async () => {
    renderPage();
    const search = await screen.findByPlaceholderText("ابحث عن الصنف");
    fireEvent.change(search, { target: { value: "شامبو" } });
    await screen.findByRole("button", { name: "شامبو" });
    // الاسم مكتوب والصنف مش مختار: الرسالة بتقول فين يختار، مش «اختار الصنف» وخلاص.
    fireEvent.click(screen.getByRole("button", { name: "إضافة العرض" }));
    await waitFor(() => expect(toasts).toHaveLength(1));
    expect(toasts[0]?.message).toContain("من القايمة");
  });

  it("الكمية اتكتبت والنسبة فاضية: الرسالة بتسمّي النسبة", async () => {
    renderPage();
    await pickProduct();
    fireEvent.click(screen.getByRole("button", { name: /^5 قطعة$/ }));
    fireEvent.click(screen.getByRole("button", { name: "إضافة العرض" }));
    await waitFor(() => expect(toasts).toHaveLength(1));
    expect(toasts[0]?.message).toBe("اكتب النسبة ٪");
    expect(writes).toHaveLength(0);
  });
});
