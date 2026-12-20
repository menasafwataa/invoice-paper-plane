// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLocalDbClient } from "./local-db-client";

class SilentWorker {
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  onmessageerror: ((e: Event) => void) | null = null;
  postMessage(): void {}
  terminate(): void {}
}

class BrokenWorker extends SilentWorker {
  override postMessage(): void {
    setTimeout(() => this.onerror?.(new Event("error")), 0);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("قاعدة الجهاز لما تفشل: البرنامج ما بيعلّقش", () => {
  it("عامل بيموت: التهيئة بترجع بخطأ بدل ما تفضل معلّقة", async () => {
    vi.stubGlobal("Worker", BrokenWorker);
    const client = createLocalDbClient({ initTimeoutMs: 1_000 });
    await expect(client.init({})).rejects.toThrow();
  });

  it("عامل ما بيردش خالص: المهلة بتقفل الانتظار", async () => {
    vi.stubGlobal("Worker", SilentWorker);
    const client = createLocalDbClient({ initTimeoutMs: 60 });
    await expect(client.init({})).rejects.toThrow(/timeout/);
  });
});
