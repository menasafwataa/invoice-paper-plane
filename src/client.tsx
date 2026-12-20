import { StrictMode, startTransition } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { StartClient } from "@tanstack/react-start/client";

/**
 * **الـAPK مابيعملش hydration خالص** (٢٠ ديسمبر ٢٠٢٦).
 *
 * بناء الـAPK بيطلع SPA، و`_shell.html` فيه **فاضي بالتصميم** (إصلاح `fix/spa-shell`): الصفحة
 * المحفوظة قالب بس من غير محتوى متعمول لمسار. أي hydration على `body` فاضي بيفشل بـ
 * `Minified React error #418` — يعني React بيرمي الشجرة كلها ويعيد رسمها من الأول، في كل مسار،
 * في كل فتحة. القياس (مراجعة ١): **١٧ من ١٧ مسار** فيهم #418، على `main` وعلى فرع الإصلاح كمان.
 *
 * ففي الـSPA بنعمل `createRoot` على حاوية فاضية بنعملها بنفسنا: مفيش HTML قديم يتطابق معاه،
 * ومفيش mismatch. الموقع المنشور (الويب، فيه SSR) بيفضل على `hydrateRoot` زي ما هو.
 */
const SPA = typeof __APK_SPA__ !== "undefined" && __APK_SPA__ === true;

function mount() {
  const app = (
    <StrictMode>
      <StartClient />
    </StrictMode>
  );
  if (!SPA) {
    hydrateRoot(document, app);
    return;
  }
  // حاوية خاصة بينا: `document.body` فيه سكربتات الصفحة، والرسم جواه بيمسحها.
  const existing = document.getElementById("app-root");
  const container = existing ?? document.createElement("div");
  if (!existing) {
    container.id = "app-root";
    container.style.minHeight = "100%";
    document.body.appendChild(container);
  }
  createRoot(container).render(app);
}

startTransition(mount);
