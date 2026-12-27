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
vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = { readOfflineEntry: vi.fn(async () => []), lastUserId: vi.fn(async () => "u1") };
  return {
    ...__m,
    readOfflineEntryAnyName: async (name: string, uid?: string | null) => {
      const base = String(name).split(":")[0] ?? "";
      const aliases = base && base !== name ? [name, base] : [name];
      let first: unknown;
      let seen = false;
      for (const alias of aliases) {
        const row = await (__m as any).readOfflineEntry(alias, uid);
        if (row === undefined) continue;
        if (!seen) { first = row; seen = true; }
        if (!(Array.isArray(row) && row.length === 0)) return row;
      }
      return seen ? first : undefined;
    },
  };
})());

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
