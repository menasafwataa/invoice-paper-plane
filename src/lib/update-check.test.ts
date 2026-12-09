import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkForUpdate,
  checkWebBuild,
  clearInstallStarted,
  declaredBuild,
  dismissUpdate,
  entryInHtml,
  installOutcome,
  installRefusal,
  installVerdict,
  newestRelease,
  noteInstallStarted,
  unfinishedInstall,
  versionCodeOf,
} from "./update-check";

const RELEASE = {
  tag_name: "v2.0.0",
  name: "المندوب 2",
  html_url: "https://github.com/menasafwataa/Almandoub-app/releases/tag/v2.0.0",
  published_at: "2026-12-01T10:00:00Z",
  draft: false,
  prerelease: false,
  assets: [
    { name: "app-release.apk", browser_download_url: "https://github.com/dl/app-release.apk" },
  ],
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
    vi.stubGlobal(
      "fetch",
      answer({
        ...RELEASE,
        published_at: "2025-12-01T10:00:00Z",
        body: "build: 2025-12-01T09:00:00Z",
      }),
    );
    expect(await checkForUpdate()).toBeNull();
  });

  it("announces a release whose notes declare a build after this copy was built", async () => {
    vi.stubGlobal(
      "fetch",
      answer({ ...RELEASE, body: "build: 2026-12-04T14:11:28Z\ncommit: 210f344" }),
    );
    const found = await checkForUpdate();
    expect(found?.tag).toBe("v2.0.0");
    expect(found?.url).toBe("https://github.com/dl/app-release.apk");
  });

  it("stays quiet with no connection, and never asks", async () => {
    const spy = answer(RELEASE);
    vi.stubGlobal("fetch", spy);
    vi.stubGlobal("navigator", { onLine: false });
    expect(await checkForUpdate()).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it("silences this session once dismissed", async () => {
    vi.stubGlobal(
      "fetch",
      answer({ ...RELEASE, body: "build: 2026-12-04T14:11:28Z\ncommit: 210f344" }),
    );
    const found = await checkForUpdate();
    expect(found?.tag).toBe("v2.0.0");
    dismissUpdate(found!.build);
    expect(await checkForUpdate()).toBeNull();
  });

  it("asks again for a newer build even though the tag never changes", async () => {
    vi.stubGlobal(
      "fetch",
      answer({ ...RELEASE, body: "build: 2026-12-04T14:11:28Z\ncommit: 210f344" }),
    );
    dismissUpdate((await checkForUpdate())!.build);
    vi.stubGlobal(
      "fetch",
      answer({ ...RELEASE, body: "build: 2026-12-05T09:00:00Z\ncommit: bbbbbbb" }),
    );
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
    expect(
      declaredBuild("آخر نسخة من برنامج المندوب.\n\nbuild: 2026-12-04T14:11:28Z\ncommit: 210f344"),
    ).toBe(Date.parse("2026-12-04T14:11:28Z"));
    expect(Number.isNaN(declaredBuild("آخر نسخة، مبنية من الكود"))).toBe(true);
    expect(Number.isNaN(declaredBuild(undefined))).toBe(true);
  });

  it("compares against the declared build, not the day the release was first published", async () => {
    // The download page is one release whose APK is replaced: its publish date never moves, so a
    // copy built after the build it offers must stay quiet even though the release looks old.
    vi.stubGlobal(
      "fetch",
      answer({
        ...RELEASE,
        published_at: "2026-12-01T10:00:00Z",
        body: "build: 2025-11-01T09:00:00Z\ncommit: aaaaaaa",
      }),
    );
    expect(await checkForUpdate()).toBeNull();
  });

  it("announces the release when its notes declare a build newer than this copy", async () => {
    vi.stubGlobal(
      "fetch",
      answer({
        ...RELEASE,
        published_at: "2025-12-01T10:00:00Z",
        body: "build: 2026-12-04T14:11:28Z\ncommit: 210f344",
      }),
    );
    const found = await checkForUpdate();
    expect(found?.tag).toBe("v2.0.0");
    expect(found?.url).toBe("https://github.com/dl/app-release.apk");
  });

  it("says nothing at all for a build that does not know when it was made", async () => {
    vi.stubEnv("VITE_BUILD_TIME", "");
    const spy = answer(RELEASE);
    vi.stubGlobal("fetch", spy);
    expect(await checkForUpdate()).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("which release is the newest", () => {
  const release = (tag: string, body: string, published: string) => ({
    ...RELEASE,
    tag_name: tag,
    body,
    published_at: published,
  });

  it("takes the newest build, not the order GitHub happens to return", () => {
    const picked = newestRelease([
      release("vc9-release", "build: 2026-12-06T07:44:26Z", "2026-12-06T07:46:28Z"),
      release("vc10-release", "build: 2026-12-08T10:59:41Z", "2026-12-07T22:13:24Z"),
      release("vc11-release", "build: 2026-12-08T12:30:00Z", "2026-12-08T12:30:00Z"),
    ]);
    expect(picked?.tag_name).toBe("vc11-release");
  });

  it("follows the newest build even when an older tag holds a higher version code", () => {
    // The download page reuses one version code while a release is being fixed; the build stamp is
    // what says which copy is the current one.
    const picked = newestRelease([
      release("vc12-release", "build: 2026-12-08T10:00:00Z", "2026-12-08T10:05:00Z"),
      release("vc10-release", "build: 2026-12-08T13:40:00Z", "2026-12-08T13:45:00Z"),
    ]);
    expect(picked?.tag_name).toBe("vc10-release");
  });

  it("reads the version code out of the tag, and knows a tag that carries none", () => {
    expect(versionCodeOf("vc11-release")).toBe(11);
    expect(versionCodeOf("v1.0.0-amazon")).toBe(-1);
    expect(versionCodeOf(undefined)).toBe(-1);
  });

  it("skips a release that does not say which build it holds, even when it is the newest", () => {
    const picked = newestRelease([
      release("vc11-release", "", "2026-12-08T12:30:00Z"),
      release("vc10-release", "build: 2026-12-08T10:59:41Z", "2026-12-07T22:13:24Z"),
    ]);
    expect(picked?.tag_name).toBe("vc10-release");
  });

  it("skips a release carrying only a debug-signed APK, because Android would refuse to install it", () => {
    const picked = newestRelease([
      {
        ...release("vc13-release", "build: 2026-12-08T21:45:00Z", "2026-12-08T21:48:10Z"),
        assets: [
          { name: "app-debug.apk", browser_download_url: "https://github.com/dl/app-debug.apk" },
        ],
      },
      release("vc12-release", "build: 2026-12-08T20:00:00Z", "2026-12-08T20:02:00Z"),
    ]);
    expect(picked?.tag_name).toBe("vc12-release");
  });

  it("never falls back to the release page when the updater asset is missing", () => {
    const picked = newestRelease([
      {
        ...release("vc13-release", "build: 2026-12-08T21:45:00Z", "2026-12-08T21:48:10Z"),
        assets: [],
      },
    ]);
    expect(picked).toBeNull();
  });

  it("answers with the newest build from the list the API returns", async () => {
    vi.stubEnv("VITE_BUILD_TIME", "2026-01-01T00:00:00Z");
    vi.stubGlobal(
      "fetch",
      answer([
        release("vc9-release", "build: 2026-12-06T07:44:26Z", "2026-12-06T07:46:28Z"),
        release("vc11-release", "build: 2026-12-08T12:30:00Z", "2026-12-08T12:30:00Z"),
      ]),
    );
    const found = await checkForUpdate();
    expect(found?.versionCode).toBe(11);
    expect(found?.channel).toBe("app");
  });
});

describe("the web copy, which updates by reloading", () => {
  const ENTRY = "/assets/index-aaaa1111.js";
  const NEWER = "/assets/index-bbbb2222.js";
  const page = (entry: string) =>
    `<!doctype html><html><head><script type="module" crossorigin src="${entry}"></script></head><body></body></html>`;

  beforeEach(() => {
    document.head.innerHTML = `<script type="module" crossorigin src="${ENTRY}"></script>`;
  });
  afterEach(() => {
    document.head.innerHTML = "";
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
      vi
        .fn()
        .mockResolvedValue({
          ok: true,
          text: async () => page(`https://invoice-paper-plane.lovable.app${ENTRY}`),
        }),
    );
    expect(await checkWebBuild()).toBeNull();
  });

  it("announces the build the site serves when it is not the one running", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, text: async () => page(NEWER) }));
    const found = await checkWebBuild();
    expect(found?.channel).toBe("web");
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

describe("an install the phone will not take", () => {
  beforeEach(() => sessionStorage.clear());

  it("reads the app's answer as Android's one absolute refusal", () => {
    expect(installRefusal({ signingMismatch: true })).toBe("signature");
  });

  it("says nothing when the installer opened", () => {
    expect(installRefusal({ started: true })).toBeNull();
    expect(installRefusal({})).toBeNull();
    expect(installRefusal(null)).toBeNull();
  });

  it("remembers an install that was handed over, with the copy Android had at that moment", () => {
    expect(unfinishedInstall()).toBeNull();
    noteInstallStarted("2026-12-08T11:29:10.000Z", 1_700_000_000_000);
    expect(unfinishedInstall()).toEqual({
      build: "2026-12-08T11:29:10.000Z",
      installedAt: 1_700_000_000_000,
    });
    clearInstallStarted();
    expect(unfinishedInstall()).toBeNull();
  });

  it("counts a replaced copy as an install that landed, whatever the app process did", () => {
    const attempt = { build: "b", installedAt: 1_700_000_000_000 };
    expect(installOutcome(attempt, { lastUpdateTime: 1_700_000_000_001 })).toBe("installed");
  });

  it("counts an unchanged copy as an install that did not happen", () => {
    const attempt = { build: "b", installedAt: 1_700_000_000_000 };
    expect(installOutcome(attempt, { lastUpdateTime: 1_700_000_000_000 })).toBe("notinstalled");
  });

  it("stays quiet when the copy cannot be read, instead of naming a cause it has not seen", () => {
    const attempt = { build: "b", installedAt: 1_700_000_000_000 };
    expect(installOutcome(attempt, null)).toBe("unknown");
    expect(installOutcome(attempt, {})).toBe("unknown");
    expect(installOutcome(null, { lastUpdateTime: 5 })).toBe("unknown");
  });
});

describe("what Android's own status adds", () => {
  const attempt = { build: "b", installedAt: 1_700_000_000_000 };
  const unchanged = { lastUpdateTime: 1_700_000_000_000 };
  const replaced = { lastUpdateTime: 1_700_000_000_001 };

  it("names the signing refusal from Android instead of guessing it", () => {
    expect(installVerdict(attempt, { status: "incompatible", code: -25 }, replaced)).toBe("signature");
  });

  it("takes success as success", () => {
    expect(installVerdict(attempt, { status: "success" }, unchanged)).toBe("installed");
  });

  it("treats a cancel as a plain install that did not happen", () => {
    expect(installVerdict(attempt, { status: "aborted" }, unchanged)).toBe("notinstalled");
  });

  it("still answers when the copy cannot be read but Android named a failure", () => {
    expect(installVerdict(attempt, { status: "blocked" }, null)).toBe("notinstalled");
  });

  it("stays quiet when neither Android nor the copy says anything", () => {
    expect(installVerdict(attempt, { status: "pending" }, null)).toBe("unknown");
    expect(installVerdict(attempt, { status: "none" }, {})).toBe("unknown");
    expect(installVerdict(attempt, null, null)).toBe("unknown");
  });

  it("lets the copy decide when Android only says the sheet is up", () => {
    expect(installVerdict(attempt, { status: "pending" }, replaced)).toBe("installed");
    expect(installVerdict(attempt, { status: "pending" }, unchanged)).toBe("notinstalled");
  });
});
