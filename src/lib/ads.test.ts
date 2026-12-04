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

  it("is there on the list screens only", async () => {
    const ads = await freshAds();
    ads.setBannerScreen("/");
    expect(calls).toEqual(["AdMob.showBanner"]);
    // The other lists keep it up: it is already showing, so nothing is sent again.
    for (const p of ["/invoices", "/products", "/parties", "/reports", "/inventory", "/expenses", "/statement/customer/abc"]) {
      ads.setBannerScreen(p);
    }
    expect(calls).toEqual(["AdMob.showBanner"]);
    // A form, a single invoice, settings and the login screen take the whole height back.
    for (const p of ["/new-invoice", "/invoice/123", "/settings", "/auth"]) {
      calls.length = 0;
      ads.setBannerScreen(p);
      expect(calls).toEqual(["AdMob.hideBanner"]);
      ads.setBannerScreen("/products");
      calls.length = 0;
    }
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
