import { describe, expect, it } from "vitest";
import { servedCopiesSnapshot, notLoadedVersionSnapshot, lastLiveAtSnapshot } from "./offline-cache";
import { warmStateSnapshot } from "./warmup";
import { costBackfillSnapshot } from "./cost-backfill";
import { activeLicense, licenseHydrated } from "./license";
import { getLang } from "./i18n";

/**
 * **`getSnapshot` لازم يرجّع نفس المرجع لو مفيش تغيير** (١٩ ديسمبر ٢٠٢٦).
 *
 * `useSyncExternalStore` بيقارن نتيجة `getSnapshot` بمرجع (Object.is) بعد كل commit. لو الدالة
 * بترجّع مصفوفة/أوبجكت جديد كل نداء، React بيفتكر إن الحالة بتتغيّر كل رندر ⇒ رندر لا نهائي أو
 * `#310`/`#185` — وده بيبان في البناء الاستاتيكي ومش في الـdev.
 *
 * الحارس ده بيمسك أي snapshot بيبني مرجع جديد: كل واحدة بتتنادى مرتين بنفس الحالة ولازم ترجّع
 * **نفس المرجع**.
 */
describe("snapshots بتاعة useSyncExternalStore", () => {
  it("servedCopiesSnapshot بيرجّع نفس المصفوفة", () => {
    expect(servedCopiesSnapshot()).toBe(servedCopiesSnapshot());
  });

  it("القيم الأولية (رقم/بوليان/نص) مستقرة", () => {
    expect(notLoadedVersionSnapshot()).toBe(notLoadedVersionSnapshot());
    expect(lastLiveAtSnapshot()).toBe(lastLiveAtSnapshot());
    expect(licenseHydrated()).toBe(licenseHydrated());
    expect(getLang()).toBe(getLang());
  });

  it("warmStateSnapshot بيرجّع نفس الأوبجكت", () => {
    expect(warmStateSnapshot()).toBe(warmStateSnapshot());
  });

  it("costBackfillSnapshot بيرجّع نفس الأوبجكت", () => {
    expect(costBackfillSnapshot()).toBe(costBackfillSnapshot());
  });

  it("activeLicense بيرجّع نفس المرجع (أو null في الحالتين)", () => {
    expect(activeLicense()).toBe(activeLicense());
  });
});
