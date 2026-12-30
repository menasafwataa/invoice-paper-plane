import { useEffect, useState } from "react";

/**
 * **مكان قايمة اقتراحات الأصناف: فوق الكيبورد، مش تحت الشاشة** (٣٠ ديسمبر ٢٠٢٦).
 *
 * الشيت كان `relative` في تدفّق الصفحة (تعليقه بيقول `fixed` والكود مش كده). في فاتورة البيع الصفحة
 * أطول منها في الشراء، فالقايمة كانت بتقع تحت الشاشة أو ورا الكيبورد — والمستخدم يكتب اسم الصنف
 * كامل وما يشوفش ولا اقتراح. الحساب هنا واحد ومقيس: القايمة تبدأ تحت الخانة، وتاخد المساحة الفاضلة
 * **فوق الكيبورد**، ولو الخانة قريبة من آخر الشاشة تتحرك لفوق الخانة بدل ما تختفي.
 */

export interface SheetBox {
  /** المسافة من أعلى الشاشة (بالبكسل) — بتتحط على عنصر `position: fixed`. */
  top: number;
  /** أقصى ارتفاع للشيت؛ اللي جواه بيتزحزح (`overflow-y: auto`). */
  maxHeight: number;
  /** فوق الخانة ولا تحتها — بيتسجل عشان يتقاس ويتقال. */
  side: "below" | "above";
}

const MARGIN = 8;
const GAP = 4;
/** أقل ارتفاع ينفع يبان فيه اقتراحين — أقل من كده الشيت بيتحرك فوق الخانة. */
export const SHEET_MIN_HEIGHT = 120;
/** أقل ارتفاع مريح: تحته بنقارن المساحة فوق وتحت ونختار الأوسع. */
export const COMFORTABLE_HEIGHT = 220;

export function sheetBox(o: {
  /** أعلى الخانة وأسفلها بالبكسل من أعلى الشاشة. */
  anchorTop: number;
  anchorBottom: number;
  /** حدود المساحة اللي بتتشاف فعلًا: بترجع من `visualViewport` (بتقصر لما الكيبورد يفتح). */
  viewportTop: number;
  viewportHeight: number;
  minHeight?: number;
}): SheetBox {
  const minHeight = o.minHeight ?? SHEET_MIN_HEIGHT;
  const visibleBottom = o.viewportTop + o.viewportHeight - MARGIN;
  const below = Math.floor(visibleBottom - (o.anchorBottom + GAP));
  const above = Math.floor(o.anchorTop - GAP - (o.viewportTop + MARGIN));
  /**
   * **مش «تحت» على طول**: على تليفون صغير والكيبورد مفتوح، المساحة تحت الخانة بتبقى ١٢٠ بكسل
   * (اقتراح ونص) واللي فوقها أكتر. القاعدة: تحت لو المساحة مريحة، وإلا **الأوسع** من الاتنين،
   * وبعدها الأصغر لو الاتنين ضيّقين.
   */
  if (below >= COMFORTABLE_HEIGHT) return { top: Math.round(o.anchorBottom + GAP), maxHeight: below, side: "below" };
  if (above > below) return { top: Math.round(o.anchorTop - GAP - above), maxHeight: above, side: "above" };
  if (below >= minHeight) return { top: Math.round(o.anchorBottom + GAP), maxHeight: below, side: "below" };
  const height = Math.max(above, 0);
  return { top: Math.round(o.anchorTop - GAP - height), maxHeight: height, side: "above" };
}

/** حدود المساحة اللي بتتشاف دلوقتي (الكيبورد بيفتح بيقصّرها على أندرويد). */
export function visibleArea(): { top: number; height: number } {
  if (typeof window === "undefined") return { top: 0, height: 0 };
  const vv = window.visualViewport;
  if (vv && Number.isFinite(vv.height) && vv.height > 0) return { top: vv.offsetTop || 0, height: vv.height };
  return { top: 0, height: window.innerHeight || 0 };
}

/**
 * الستايل اللي بيتحط على الشيت. بيتحدّث لما الكيبورد يفتح/يقفل، ولما الصفحة تتزحزح، ولما الشاشة تدور.
 */
/** نفس المكان بالحرف؟ الأرقام اللي بتترسم هي دي بس. */
export function sameSheetBox(a: SheetBox | undefined, b: SheetBox): boolean {
  return !!a && a.top === b.top && a.maxHeight === b.maxHeight && a.side === b.side;
}

/**
 * **التجميد: الهوك كان بيغذّي نفسه** (٣٠ ديسمبر ٢٠٢٦، مينا: «تجميد» والقايمة مفتوحة على فاتورة شراء).
 *
 * الهوك بيسمع `scroll` بالكابتشر، يعني بيشوف سكرول **جوه القايمة نفسها** كمان (هي `overflow-y: auto`)،
 * وكان بينادي `setBox` بأوبجكت جديد كل مرة — حتى لو الأرقام هي هي. أوبجكت جديد = رياكت ما بيهربش
 * من الرندر، والشيت `fixed` فمكانه بيتغيّر، والحركة بتولّد حدث سكرول تاني… دوامة ما بتقفش،
 * و`scrollIntoView({behavior:"smooth"})` اللي في الشاشة بيولّد عشرات الأحداث في الثانية ويغذيها.
 *
 * القاعدة دلوقتي: **الحالة بتتغيّر لما المكان يتغيّر فعلًا** (مقارنة أرقام، مش مرجع)، والقياس
 * بيتجمّع في `requestAnimationFrame` واحد لكل فريم بدل سِت لكل حدث.
 */
export function useSuggestSheetStyle(
  anchor: { current: HTMLElement | null } | null,
  open: boolean,
): SheetBox | undefined {
  const [box, setBox] = useState<SheetBox | undefined>(undefined);
  useEffect(() => {
    if (!open || !anchor?.current) {
      setBox(undefined);
      return undefined;
    }
    let frame = 0;
    const apply = () => {
      frame = 0;
      const el = anchor.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const area = visibleArea();
      const next = sheetBox({
        anchorTop: r.top,
        anchorBottom: r.bottom,
        viewportTop: area.top,
        viewportHeight: area.height,
      });
      // نفس المكان ⇒ نفس الأوبجكت ⇒ رياكت بيوقف الرندر (وإلا الحلقة بتكمل).
      setBox((cur) => (sameSheetBox(cur, next) ? cur : next));
    };
    const measure = () => {
      if (frame) return;
      if (typeof requestAnimationFrame !== "function") {
        apply();
        return;
      }
      frame = requestAnimationFrame(apply);
    };
    measure();
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    vv?.addEventListener("resize", measure);
    vv?.addEventListener("scroll", measure);
    return () => {
      if (frame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
      frame = 0;
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
      vv?.removeEventListener("resize", measure);
      vv?.removeEventListener("scroll", measure);
    };
  }, [anchor, open]);
  return box;
}
