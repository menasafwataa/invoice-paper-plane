import { render, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

/**
 * **`staleTime` بيمنع إعادة القراءة بلا سبب** (٢٤ ديسمبر ٢٠٢٦): قبل الإصلاح كان `0`، فكل تنقلة
 * وكل رجوع للتاب بيعيد قراءة ميرور الجهاز كامل. القياس: فتح الشاشة، قفلها، فتحها تاني — القراءة
 * بتحصل مرة واحدة بس طول ما البيانات طازة.
 */
const reads: string[] = [];
vi.mock("@/lib/freeze-probe", () => ({ noteMirrorRead: (k: string) => reads.push(k) }));
vi.mock("@/lib/offline-cache", () => ({ readOfflineEntry: vi.fn(async () => []), lastUserId: vi.fn(async () => "u1") }));

const { useReadAll } = await import("@/lib/read-all");

function Screen() {
  const rows = useReadAll("invoices");
  return <div>{rows.length}</div>;
}

const mount = (qc: QueryClient) =>
  render(
    <QueryClientProvider client={qc}>
      <Screen />
    </QueryClientProvider>,
  );

describe("staleTime في useReadAll", () => {
  it("فتح وقفل وفتح تاني = قراءة واحدة", async () => {
    reads.length = 0;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mount(qc);
    await new Promise((r) => setTimeout(r, 30));
    cleanup();
    mount(qc);
    await new Promise((r) => setTimeout(r, 30));
    // eslint-disable-next-line no-console
    console.log(`STALE mounts=2 reads=${reads.length}`);
    expect(reads.length).toBe(1);
  });
});
