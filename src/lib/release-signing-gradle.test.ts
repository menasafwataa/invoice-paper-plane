import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The signing key only reaches Gradle through the environment. `android-apk/build.sh` fetches the
 * release key, reads its alias and both passwords out of the credentials file, and exports them as
 * PINNED_*. If Gradle names any of them itself — as it did with `keyAlias "androiddebugkey"` — the
 * release key is opened with the wrong alias and the build dies at the signing step, after the whole
 * build has already succeeded. This test keeps the four values coming from the environment.
 */
const gradle = readFileSync(resolve(process.cwd(), "android/app/build.gradle"), "utf8");

describe("Gradle takes the whole signing key from the environment", () => {
  for (const name of ["PINNED_KEYSTORE", "PINNED_STORE_PASSWORD", "PINNED_KEY_ALIAS", "PINNED_KEY_PASSWORD"]) {
    it(`reads ${name} from the environment`, () => {
      expect(gradle).toContain(`System.getenv("${name}")`);
    });
  }

  it("does not hard-code the debug alias over the release key", () => {
    // A bare `keyAlias "androiddebugkey"` line means the environment is ignored.
    expect(gradle).not.toMatch(/^\s*keyAlias\s+"androiddebugkey"\s*$/m);
    expect(gradle).not.toMatch(/^\s*storePassword\s+"android"\s*$/m);
    expect(gradle).not.toMatch(/^\s*keyPassword\s+"android"\s*$/m);
  });
});
