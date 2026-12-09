import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The reports batch, checked on the source itself.
 *
 * Three of these are about a number or a control that could quietly go missing again: the publish
 * step that decides whether any phone is ever told there is an update, the discount figures on the
 * profit report, and the sort controls the other lists already had.
 */

const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

describe("publishing the APK", () => {
  const build = read("android-apk/build.sh");

  it("keeps the workflow's debug build off the asset the updater installs", () => {
    // The app downloads app-release.apk and hands it to Android, which refuses any copy signed with
    // a key other than the installed app's. The build this workflow signs is debug-signed, so it
    // goes to its own prerelease tag under its own name; app-release.apk only ever comes from the
    // release-signed handoff.
    expect(build).toContain('DEBUG_TAG="debug-vc${VERSION_CODE}"');
    expect(build).toContain(
      '--repo menasafwataa/Almandoub-app --tag "${DEBUG_TAG}" --asset app-debug.apk --create --prerelease',
    );
  });

  it("checks the certificate of the asset the updater serves before the run can pass", () => {
    expect(build).toContain('UPDATER_TAG="vc${VERSION_CODE}-release"');
    expect(build).toContain("android-apk/verify-release-asset.sh");
  });

  it("no longer publishes the download page copy to the old fixed tag", () => {
    expect(build).not.toContain("--repo menasafwataa/Almandoub-app --tag v1.0.0");
  });

  it("reads the version code out of the android project rather than guessing one", () => {
    expect(build).toContain("android/app/build.gradle");
  });
});

describe("discounts on the profit report", () => {
  const profits = read("src/routes/_authenticated/profits.tsx");

  it("takes the discount figures from the same function the sales report uses", () => {
    expect(profits).toContain("buildReport(");
  });

  it("shows each discount on the screen and in the printed report", () => {
    for (const label of ["خصم البنود", "منه: عروض الكميات", "بونص مجاني (بقيمة البيع)", "خصم الفاتورة"]) {
      expect(profits).toContain(label);
    }
    expect(profits).toMatch(/discountRows\.map\(\(\[label, value\]\) => `\\n\$\{label\}/);
  });
});

describe("the sort controls the other lists already had", () => {
  const screens: Array<[string, string]> = [
    ["src/routes/_authenticated/products.tsx", "PRODUCT_SORTS"],
    ["src/routes/_authenticated/orders.tsx", "ORDER_SORTS"],
    ["src/routes/_authenticated/uncosted.tsx", "UNCOSTED_SORTS"],
  ];

  for (const [path, name] of screens) {
    it(`${path} sorts by name and by amount`, () => {
      const text = read(path);
      expect(text).toContain(`const ${name}`);
      expect(text).toContain("أبجدي");
      // The control has to reach the list it sorts, not just sit on the screen.
      expect(text).toMatch(/sort\w*\(/);
    });
  }
});
