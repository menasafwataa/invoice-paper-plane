/**
 * قفل الجهاز لما الإعدادات ترجع للقيمة الافتراضية.
 *
 * `settingsQuery` ما بقاش يرمي أوفلاين (م٤): لما مفيش نسخة إعدادات على الجهاز بيرجّع
 * `EMPTY_SETTINGS`. بس القيمة دي بصمة PIN فاضية، و`route.tsx` بيقرأ `hasPin` منها — يعني القفل
 * كان هيتفتح. هنا بنتذكّر آخر قفل حقيقي على الجهاز، فالافتراضي ما بيفتحش البرنامج على حد.
 *
 * البصمة أصلاً متخزّنة على الجهاز في نسخة الإعدادات؛ ده تذكير صغير في مكان تاني عشان ما يضيعش
 * لما النسخة نفسها ما تكونش موجودة.
 */
export interface LockMemory {
  hash: string | null;
  timeout: number;
  pinForDelete: boolean;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const KEY = "device-lock-v1";

const store = (): Store | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

const DEFAULT: LockMemory = { hash: null, timeout: -1, pinForDelete: false };

/** بيتنادى لما الإعدادات الحقيقية توصل (من السيرفر أو من نسخة الجهاز). */
export function rememberLock(lock: LockMemory, storage: Store | null = store()): void {
  try {
    if (!storage) return;
    if (!lock.hash) storage.removeItem(KEY);
    else storage.setItem(KEY, JSON.stringify(lock));
  } catch {
    /* تخزين مقفول: القفل يفضل زي ما هو في الإعدادات نفسها */
  }
}

/** القفل اللي على الجهاز، للاستخدام لما الإعدادات ترجع لقيمة افتراضية. */
export function rememberedLock(storage: Store | null = store()): LockMemory {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return { ...DEFAULT };
    const v = JSON.parse(raw) as Partial<LockMemory>;
    return {
      hash: typeof v.hash === "string" && v.hash ? v.hash : null,
      timeout: Number.isFinite(Number(v.timeout)) ? Number(v.timeout) : -1,
      pinForDelete: !!v.pinForDelete,
    };
  } catch {
    return { ...DEFAULT };
  }
}
