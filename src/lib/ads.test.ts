import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];

function installApp(): void {
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    nativePromise: (plugin: string, method: string) => {
      calls.push(`${plugin}.${method}`);
      return Promise.resolve({});
    },
  };
}

async function freshAds() {
  vi.resetModules();
  return await import("./ads");
}

describe("the ad banner follows the screen", () => {
  beforeEach(() => {
    calls.length = 0;
    installApp();
  });

  it("is there on every screen, and leaves only for the lock screen", async () => {
    const ads = await freshAds();
    ads.setBannerScreen("/");
    expect(calls).toEqual(["AdMob.showBanner"]);
    // Every other screen keeps it up: it is already showing, so nothing is sent again.
    for (const p of [
      "/invoices", "/products", "/parties", "/reports", "/inventory", "/expenses",
      "/statement/customer/abc", "/new-invoice", "/invoice/123", "/settings", "/backup",
      "/visits", "/custody", "/collections", "/profits", "/uncosted", "/quotations", "/pricing",
    ]) {
      ads.setBannerScreen(p);
    }
    expect(calls).toEqual(["AdMob.showBanner"]);
    // The lock screen has nothing to sell against.
    ads.setBannerScreen("");
    expect(calls).toEqual(["AdMob.showBanner", "AdMob.hideBanner"]);
  });

  it("goes away for a dialog or the keyboard, and comes back after", async () => {
    const ads = await freshAds();
    ads.setBannerScreen("/products");
    calls.length = 0;
    ads.setBannerBlocked(true);
    expect(calls).toEqual(["AdMob.hideBanner"]);
    ads.setBannerBlocked(true);
    expect(calls).toEqual(["AdMob.hideBanner"]);
    ads.setBannerBlocked(false);
    expect(calls).toEqual(["AdMob.hideBanner", "AdMob.showBanner"]);
  });

  it("does nothing in a browser", async () => {
    (window as unknown as { Capacitor?: unknown }).Capacitor = undefined;
    const ads = await freshAds();
    ads.setBannerScreen("/");
    ads.setBannerBlocked(false);
    ads.interstitialAtBreak();
    expect(calls).toEqual([]);
  });

  it("asks for one full-screen ad at a break", async () => {
    const ads = await freshAds();
    ads.interstitialAtBreak();
    expect(calls).toEqual(["AdMob.showInterstitial"]);
  });
});
