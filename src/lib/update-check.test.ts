import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkWebBuild, dismissUpdate, entryInHtml } from "./update-check";

/**
 * فحص التحديث اللي فاضل: نسخة المتصفح.
 *
 * النسخة المركّبة (APK) بتتحدّث من متجر أمازون، والمتجر بيتولّاها لوحده — فمفيش فحص ليها هنا خلاص.
 * الاختبارات دي بتحرس الطرف اللي لسه شغّال: صفحة بتتحدّث بإعادة تحميل، من غير أي ملف يتنزّل.
 */
describe("the web copy, which updates by reloading", () => {
  const ENTRY = "/assets/index-aaaa1111.js";
  const NEWER = "/assets/index-bbbb2222.js";
  const page = (entry: string) =>
    `<!doctype html><html><head><script type="module" crossorigin src="${entry}"></script></head><body></body></html>`;

  beforeEach(() => {
    sessionStorage.clear();
    document.head.innerHTML = `<script type="module" crossorigin src="${ENTRY}"></script>`;
  });
  afterEach(() => {
    document.head.innerHTML = "";
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reads the booting script out of a served page", () => {
    expect(entryInHtml(page(NEWER))).toBe(NEWER);
    expect(entryInHtml("<html><body>nothing</body></html>")).toBeNull();
  });

  it("says nothing when the site serves the same build", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, text: async () => page(ENTRY) }));
    expect(await checkWebBuild()).toBeNull();
  });

  it("knows the same file written with a host in front is not a new build", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        text: async () => page(`https://invoice-paper-plane.lovable.app${ENTRY}`),
      }),
    );
    expect(await checkWebBuild()).toBeNull();
  });

  it("announces the build the site serves when it is not the one running", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, text: async () => page(NEWER) }));
    const found = await checkWebBuild();
    expect(found?.build).toBe(NEWER);
  });

  it("stays quiet with no connection, and never asks", async () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    vi.stubGlobal("navigator", { onLine: false });
    expect(await checkWebBuild()).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it("silences that build for the rest of the session once dismissed", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, text: async () => page(NEWER) }));
    dismissUpdate(NEWER);
    expect(await checkWebBuild()).toBeNull();
  });

  it("says nothing on a page that cannot say which build it is", async () => {
    document.head.innerHTML = "";
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    expect(await checkWebBuild()).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
});
