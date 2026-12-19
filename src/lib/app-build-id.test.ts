import { describe, expect, it, vi } from "vitest";

/**
 * معرّف البناء لازم يتغيّر مع كل بناء — ده اللي بيخلّي كاش الـSW يتبدّل (٢٠ ديسمبر ٢٠٢٦).
 *
 * الـSW بيفتح كاش باسم `runtime-mandoub-v2-<build>`، والبناء الجديد ما بيتعلنش عنه إلا لما ينزل
 * كامل. لو المعرّف ده ثابت، كل بناء بيتكتب في نفس الكاش ويرجع نفس عيب «خليط بناءين». المعرّف
 * بياخده من اسم ملف الدخول (اللي بيتغيّر مع كل بناء)، وبيرجع لكوميت البناء في الـAPK لو مفيش
 * سكربت في الصفحة.
 */
vi.mock("./build-info", () => ({ buildInfo: () => ({ commit: "abc1234", builtAt: 1 }) }));

import { appBuildId } from "./offline-routes";

const withEntry = (src: string | null) => {
  document.head.innerHTML = src ? `<script type="module" src="${src}"></script>` : "";
};

describe("معرّف البناء", () => {
  it("بياخد اسم ملف الدخول، وبيتغيّر لما البناء يتغيّر", () => {
    withEntry("/assets/index-AAA.js");
    expect(appBuildId()).toBe("/assets/index-AAA.js");
    withEntry("/assets/index-BBB.js");
    expect(appBuildId()).toBe("/assets/index-BBB.js");
  });

  it("بيدعم المسار النسبي (شكل الـAPK)", () => {
    withEntry("./assets/index-CCC.js");
    expect(appBuildId()).toBe("./assets/index-CCC.js");
  });

  it("مفيش سكربت في الصفحة ⇒ كوميت البناء", () => {
    withEntry(null);
    expect(appBuildId()).toBe("abc1234");
  });

});
