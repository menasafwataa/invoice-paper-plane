import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AnyRouter } from "@tanstack/react-router";
import { appBuildId, preloadRouteChunks } from "./offline-routes";

/**
 * Every screen is its own hashed file, so the phone only had the screens that happened to be
 * opened. A rep in a street with no signal needs the ones he did not open yet.
 */
function fakeRouter() {
  const loaded: string[] = [];
  const route = (id: string, children: unknown[] = []) => ({ id, children });
  const tree = route("root", [
    route("/", [route("/orders"), route("/new-invoice")]),
    route("/parties"),
    route("/settings"),
  ]);
  const router = {
    routeTree: tree,
    loadRouteChunk: vi.fn(async (r: { id: string }) => {
      loaded.push(r.id);
    }),
  };
  return { router: router as unknown as AnyRouter, loaded, spy: router.loadRouteChunk };
}

function setEntry(src: string) {
  document.head.innerHTML = `<script type="module" src="${src}"></script>`;
}

describe("putting every screen's code on the phone", () => {
  beforeEach(() => {
    localStorage.clear();
    document.head.innerHTML = "";
  });

  it("asks the router for every route, not only the first one", async () => {
    setEntry("/assets/index-aaaa.js");
    const { router, loaded } = fakeRouter();

    const asked = await preloadRouteChunks(router);

    expect(asked).toBe(6);
    expect(loaded).toEqual(["root", "/", "/orders", "/new-invoice", "/parties", "/settings"]);
  });

  it("does the walk once per build", async () => {
    setEntry("/assets/index-aaaa.js");
    const first = fakeRouter();
    await preloadRouteChunks(first.router);

    const second = fakeRouter();
    expect(await preloadRouteChunks(second.router)).toBe(0);
    expect(second.spy).not.toHaveBeenCalled();

    // A new publish re-hashes the entry file, so the old note no longer covers it.
    setEntry("/assets/index-bbbb.js");
    const third = fakeRouter();
    expect(await preloadRouteChunks(third.router)).toBe(6);
  });

  it("leaves the build unmarked when a chunk does not come down, so the next start retries", async () => {
    setEntry("/assets/index-aaaa.js");
    const { router, spy } = fakeRouter();
    spy.mockImplementationOnce(async () => undefined);
    spy.mockRejectedValue(new Error("offline"));

    await preloadRouteChunks(router);

    const again = fakeRouter();
    expect(await preloadRouteChunks(again.router)).toBe(6);
  });

  it("does nothing with no connection", async () => {
    setEntry("/assets/index-aaaa.js");
    const { router, spy } = fakeRouter();
    const online = navigator.onLine;
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    try {
      expect(await preloadRouteChunks(router)).toBe(0);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(navigator, "onLine", { value: online, configurable: true });
    }
  });

  it("names the build by the entry file, which changes on every publish", () => {
    setEntry("/assets/index-cccc.js");
    expect(appBuildId()).toBe("/assets/index-cccc.js");
  });
});
