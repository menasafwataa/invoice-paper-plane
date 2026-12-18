import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The A4/PDF path renders the document to a picture, exactly like the thermal receipt. A picture the
 * canvas cannot read is dropped from the shot, so the logo has to be inside the document before the
 * capture — that is what `inlineImages` does, and the PDF path used to skip it.
 */
let captured = "";
vi.mock("html-to-image", () => ({
  toJpeg: vi.fn(async (node: HTMLElement) => {
    captured = node.innerHTML;
    return "data:image/jpeg;base64,AAAA";
  }),
}));

class FakeImage {
  width = 100;
  height = 200;
  src = "";
  decode = async () => undefined;
}

const png = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: "image/png" });

afterEach(() => {
  vi.unstubAllGlobals();
  captured = "";
});

describe("renderDocImage and the logo", () => {
  it("puts the logo's bytes into the document before the shot", async () => {
    const { renderDocImage } = await import("./share");
    vi.stubGlobal("Image", FakeImage);
    // jsdom never loads a picture, and the capture waits for one; a loaded one is what a phone has.
    Object.defineProperty(HTMLImageElement.prototype, "complete", {
      configurable: true,
      get: () => true,
    });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, blob: async () => png })));
    await renderDocImage('<div class="hd"><img src="https://example.test/logo.png" alt="" /></div>');
    expect(captured).toContain("data:image/png;base64,");
    expect(captured).not.toContain("https://example.test/logo.png");
  });

  it("drops a logo it can neither download nor find on the phone", async () => {
    const { renderDocImage } = await import("./share");
    vi.stubGlobal("Image", FakeImage);
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404, blob: async () => new Blob([]) })));
    await renderDocImage('<div class="hd"><img src="https://example.test/missing.png" alt="" /></div>');
    expect(captured).not.toContain("missing.png");
  });
});
