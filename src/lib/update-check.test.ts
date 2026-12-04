import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkForUpdate, declaredBuild, dismissUpdate } from "./update-check";

const RELEASE = {
  tag_name: "v2.0.0",
  name: "المندوب 2",
  html_url: "https://github.com/menasafwataa/Almandoub-app/releases/tag/v2.0.0",
  published_at: "2026-12-01T10:00:00Z",
  draft: false,
  prerelease: false,
  assets: [{ name: "app-debug.apk", browser_download_url: "https://github.com/dl/app-debug.apk" }],
};

const answer = (body: unknown, ok = true) =>
  vi.fn().mockResolvedValue({ ok, json: async () => body } as unknown as Response);

describe("update check", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.stubEnv("VITE_BUILD_TIME", "2026-01-01T00:00:00Z");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("says nothing when the release is older than this copy", async () => {
    vi.stubGlobal("fetch", answer({ ...RELEASE, published_at: "2025-12-01T10:00:00Z", body: "build: 2025-12-01T09:00:00Z" }));
    expect(await checkForUpdate()).toBeNull();
  });

  it("announces a release whose notes declare a build after this copy was built", async () => {
    vi.stubGlobal("fetch", answer({ ...RELEASE, body: "build: 2026-12-04T14:11:28Z\ncommit: 210f344" }));
    const found = await checkForUpdate();
    expect(found?.tag).toBe("v2.0.0");
    expect(found?.url).toBe("https://github.com/dl/app-debug.apk");
  });

  it("stays quiet with no connection, and never asks", async () => {
    const spy = answer(RELEASE);
    vi.stubGlobal("fetch", spy);
    vi.stubGlobal("navigator", { onLine: false });
    expect(await checkForUpdate()).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it("silences this session once dismissed", async () => {
    vi.stubGlobal("fetch", answer({ ...RELEASE, body: "build: 2026-12-04T14:11:28Z\ncommit: 210f344" }));
    const found = await checkForUpdate();
    expect(found?.tag).toBe("v2.0.0");
    dismissUpdate(found!.build);
    expect(await checkForUpdate()).toBeNull();
  });

  it("asks again for a newer build even though the tag never changes", async () => {
    vi.stubGlobal("fetch", answer({ ...RELEASE, body: "build: 2026-12-04T14:11:28Z\ncommit: 210f344" }));
    dismissUpdate((await checkForUpdate())!.build);
    vi.stubGlobal("fetch", answer({ ...RELEASE, body: "build: 2026-12-05T09:00:00Z\ncommit: bbbbbbb" }));
    expect((await checkForUpdate())?.build).toBe("2026-12-05T09:00:00.000Z");
  });

  it("says nothing for a release that does not declare a build, whatever its publish date", async () => {
    vi.stubGlobal("fetch", answer({ ...RELEASE, published_at: "2026-12-04T16:30:00Z", body: "" }));
    expect(await checkForUpdate()).toBeNull();
  });

  it("asks again on the next launch, so a phone that is behind is told every time", async () => {
    const spy = answer({ ...RELEASE, body: "build: 2026-12-04T14:11:28Z\ncommit: 210f344" });
    vi.stubGlobal("fetch", spy);
    expect((await checkForUpdate())?.tag).toBe("v2.0.0");
    // Nothing is remembered between launches: the next one asks the page again.
    expect(localStorage.getItem("update-check:v2")).toBeNull();
    expect((await checkForUpdate())?.tag).toBe("v2.0.0");
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("reads the build stamp the release notes declare", () => {
    expect(declaredBuild("آخر نسخة من برنامج المندوب.\n\nbuild: 2026-12-04T14:11:28Z\ncommit: 210f344")).toBe(
      Date.parse("2026-12-04T14:11:28Z"),
    );
    expect(Number.isNaN(declaredBuild("آخر نسخة، مبنية من الكود"))).toBe(true);
    expect(Number.isNaN(declaredBuild(undefined))).toBe(true);
  });

  it("compares against the declared build, not the day the release was first published", async () => {
    // The download page is one release whose APK is replaced: its publish date never moves, so a
    // copy built after the build it offers must stay quiet even though the release looks old.
    vi.stubGlobal(
      "fetch",
      answer({ ...RELEASE, published_at: "2026-12-01T10:00:00Z", body: "build: 2025-11-01T09:00:00Z\ncommit: aaaaaaa" }),
    );
    expect(await checkForUpdate()).toBeNull();
  });

  it("announces the release when its notes declare a build newer than this copy", async () => {
    vi.stubGlobal(
      "fetch",
      answer({ ...RELEASE, published_at: "2025-12-01T10:00:00Z", body: "build: 2026-12-04T14:11:28Z\ncommit: 210f344" }),
    );
    const found = await checkForUpdate();
    expect(found?.tag).toBe("v2.0.0");
    expect(found?.url).toBe("https://github.com/dl/app-debug.apk");
  });

  it("says nothing at all for a build that does not know when it was made", async () => {
    vi.stubEnv("VITE_BUILD_TIME", "");
    const spy = answer(RELEASE);
    vi.stubGlobal("fetch", spy);
    expect(await checkForUpdate()).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
});
