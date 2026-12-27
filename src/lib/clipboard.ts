/**
 * النسخ للحافظة، وبديله لما Clipboard API مش موجودة.
 *
 * خرجت من `share.ts` عشان الشاشات الخفيفة (زي «عن البرنامج») تنسخ رابط من غير ما تشيل jsPDF وصور
 * الـPDF معاها. المنطق زي ما هو بالحرف.
 */
export function legacyCopyText(text: string): boolean {
  if (typeof document === "undefined") return false;
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = typeof document.execCommand === "function" ? document.execCommand("copy") : false;
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* صلاحية مرفوضة أو صفحة مش آمنة: نجرب الطريق القديم */
  }
  return legacyCopyText(text);
}
