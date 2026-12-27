import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

/**
 * **العدّاد بيعدّ قراءة مش رسم** (٢٤ ديسمبر ٢٠٢٦): قبل الإصلاح `noteMirrorRead` كانت في جسم الرندر،
 * فكل رسم كان بيزوّد الرقم. القياس هنا: ٥ رسمات متتالية على نفس البيانات لازم تسجّل **قراءة واحدة**.
 */
const reads: string[] = [];
vi.mock("@/lib/freeze-probe", () => ({ noteMirrorRead: (k: string) => reads.push(k) }));
vi.mock("@/lib/read-all", async () => {
  const actual = await vi.importActual<typeof import("@/lib/read-all")>("@/lib/read-all");
  return actual;
});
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

function Screen({ n }: { n: number }) {
  const rows = useReadAll("invoices");
  return <div data-testid="rows">{`${n}:${rows.length}`}</div>;
}

describe("عدّاد الميرور", () => {
  it("خمس رسمات على نفس البيانات = قراءة واحدة", async () => {
    reads.length = 0;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <Screen n={0} />
      </QueryClientProvider>,
    );
    for (let i = 1; i <= 5; i += 1) {
      rerender(
        <QueryClientProvider client={qc}>
          <Screen n={i} />
        </QueryClientProvider>,
      );
    }
    await new Promise((r) => setTimeout(r, 50));
    // eslint-disable-next-line no-console
    console.log(`COUNTER renders=6 reads=${reads.length}`);
    expect(reads.length).toBeLessThanOrEqual(1);
  });
});
