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
    const measure = () => {
      const el = anchor.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const area = visibleArea();
      setBox(
        sheetBox({
          anchorTop: r.top,
          anchorBottom: r.bottom,
          viewportTop: area.top,
          viewportHeight: area.height,
        }),
      );
    };
    measure();
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    vv?.addEventListener("resize", measure);
    vv?.addEventListener("scroll", measure);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
      vv?.removeEventListener("resize", measure);
      vv?.removeEventListener("scroll", measure);
    };
  }, [anchor, open]);
  return box;
}
