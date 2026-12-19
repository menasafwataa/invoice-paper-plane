import { nameKey } from "./name-match";

/**
 * الأمر الصوتي: «فاتورة لأحمد ٣ شاي» يتحوّل لطلب جاهز — العميل والأصناف والكميات.
 *
 * الكلام مش منظّم، فالمحلل بيدور على الحاجة اللي يعرفها: أسماء العملاء اللي عنده، وأسماء الأصناف
 * اللي في المخزن. أي كلمة تانية بتتجاهل (فاتورة، بيع، عايز…)، واللي فيه رقم ومالقاش صنف بيرجع في
 * `unmatched` عشان الشاشة تقوله «مش لاقي الصنف ده» بدل ما تبعته ناقص على الفاضي.
 */

export interface VoiceParty {
  id: string;
  name: string;
}

export interface VoiceProduct {
  id: string;
  name: string;
}

export interface VoiceItem {
  productId: string;
  name: string;
  qty: number;
}

export interface VoiceOrder {
  customerId: string | null;
  /** الاسم اللي اتقال لو مالوش عميل مسجل — الشاشة بتقدر تعمله عميل جديد. */
  customerName: string | null;
  payment: "cash" | "credit" | null;
  items: VoiceItem[];
  unmatched: string[];
}

/** الأرقام اللي بتتقال بالكلام. المفتاح بـ nameKey عشان «تلاتة» و«تلاته» واحد. */
const NUMBER_WORDS: Record<string, number> = {
  واحد: 1,
  واحده: 1,
  اتنين: 2,
  اثنين: 2,
  تلاته: 3,
  ثلاثه: 3,
  تلات: 3,
  ثلاث: 3,
  اربعه: 4,
  اربع: 4,
  خمسه: 5,
  خمس: 5,
  سته: 6,
  ست: 6,
  سبعه: 7,
  سبع: 7,
  تمانيه: 8,
  تماتيه: 8,
  ثمانيه: 8,
  تسعه: 9,
  تسع: 9,
  عشره: 10,
  عشر: 10,
  نص: 0.5,
  ربع: 0.25,
};

/** كلام مالوش لازمة في الطلب. */
const FILLER = new Set([
  "فاتوره",
  "فاتورة",
  "بيع",
  "طلب",
  "طلبية",
  "اوردر",
  "جديد",
  "جديده",
  "عايز",
  "اعمل",
  "اضف",
  "لي",
  "ل",
  "من",
  "علي",
  "مع",
  "ثم",
  "و",
  "في",
  "بـ",
  "ب",
  "كام",
  "قطعة",
  "قطعه",
  "علبة",
  "علبه",
  "كيس",
  "كرتونه",
  "كرتونة",
]);

/** الأرقام العربية والهندية والفارسية بتتحول لأرقام إنجليزية، والكلام بيتنضّف من الترقيم. */
export function normalizeSpeech(text: string): string {
  return (
    text
      .normalize("NFKC")
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      // **الفاصلة العشرية العربية** (٫) بتبقى نقطة، وفاصل الآلاف (٬) بيتشال — «١٫٥» كانت بتطلع ١
      // لأن ٫ ما كانش في قايمة الترقيم اللي بتتشال ولا في قايمة الأرقام (١٩ ديسمبر ٢٠٢٦).
      .replace(/\u066B/g, ".")
      .replace(/\u066C/g, "")
      .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
      // **النقطة بين رقمين بتتحفظ**: كانت الترقيم بيتشال كله، فـ«1.25» تبقى «1 25» = ٢٥ شاي بسعر
      // ١٠٠ = ٢٥٠٠ بدل ١٢٥ (١٩ ديسمبر ٢٠٢٦). الحفظ بمُعلِّم مؤقت، وبيرجع نقطة بعد التنضيف.
      .replace(/(\d)[.,](\d)/g, "$1\u0000$2")
      .replace(/[.,!?؟،؛:;'"()[\]{}«»]/g, " ")
      .replace(/\u0000/g, ".")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase()
  );
}

function tokensOf(text: string): string[] {
  return normalizeSpeech(text).split(" ").filter(Boolean);
}

/** الكلمة من غير «ل» أو «ب» أو «و» اللي بتتلزق في أولها في الكلام: «لأحمد» → «احمد». */
function bare(word: string): string {
  const key = nameKey(word);
  return key.replace(/^(ل|ب|و|ال)/, "");
}

function numberIn(word: string): number | null {
  const bareWord = bare(word);
  if (/^\d+(\.\d+)?$/.test(bareWord)) return Number(bareWord);
  const fromWords = NUMBER_WORDS[bareWord];
  return fromWords === undefined ? null : fromWords;
}

/** كل الأصناف اللي ممكن تتطابق مع كلمة واحدة: الصنف اللي أول كلمة في اسمه هي الكلمة دي. */
function byFirstWord(products: VoiceProduct[], word: string): VoiceProduct[] {
  const key = bare(word);
  if (!key) return [];
  return products.filter((p) => nameKey(p.name).split(" ")[0] === key);
}

/**
 * بيقرا الجملة ويرجّع الطلب. كل حاجة مش مفهومة بترجع في unmatched، والشاشة بتعرضها للمستخدم
 * بدل ما تسكت عنها.
 */
export function parseVoiceOrder(
  text: string,
  input: { parties: VoiceParty[]; products: VoiceProduct[] },
): VoiceOrder {
  const tokens = tokensOf(text);
  const used = new Array<boolean>(tokens.length).fill(false);

  let payment: VoiceOrder["payment"] = null;
  for (let i = 0; i < tokens.length; i++) {
    const key = nameKey(tokens[i] ?? "");
    // nameKey بتحوّل «آجل» و«اجل» لنفس المفتاح، فالمطابق بيقبل الشكلين: التحويل الصوتي بيوقع الهمزة.
    if (key === "اجل" || key === "تقسيط" || key === "دين") {
      payment = "credit";
      used[i] = true;
    } else if (key === "نقدي" || key === "كاش" || key === "فوري") {
      payment = "cash";
      used[i] = true;
    }
  }

  // العميل: أطول اسم عميل موجود في الكلام، عشان «أحمد سيد» ياخد الأولوية على «أحمد».
  let customerId: string | null = null;
  let customerName: string | null = null;
  const parties = [...input.parties].sort(
    (a, b) => nameKey(b.name).split(" ").length - nameKey(a.name).split(" ").length,
  );
  for (const party of parties) {
    const key = nameKey(party.name).split(" ").filter(Boolean);
    if (!key.length) continue;
    for (let start = 0; start + key.length <= tokens.length; start++) {
      if (used[start]) continue;
      let hit = true;
      for (let k = 0; k < key.length; k++) {
        if (used[start + k] || bare(tokens[start + k] ?? "") !== key[k]) {
          hit = false;
          break;
        }
      }
      if (!hit) continue;
      customerId = party.id;
      customerName = party.name;
      for (let k = 0; k < key.length; k++) used[start + k] = true;
      break;
    }
    if (customerId) break;
  }

  // الأصناف: أطول اسم صنف الأول، وبعده الكلمة الواحدة اللي هي أول كلمة في اسم صنف واحد بس.
  const found: Array<{ pos: number; item: VoiceItem }> = [];
  const products = [...input.products].sort(
    (a, b) => nameKey(b.name).split(" ").length - nameKey(a.name).split(" ").length,
  );
  const matched = new Set<string>();
  for (const product of products) {
    if (matched.has(product.id)) continue;
    const key = nameKey(product.name).split(" ").filter(Boolean);
    if (!key.length) continue;
    for (let start = 0; start + key.length <= tokens.length; start++) {
      let hit = true;
      for (let k = 0; k < key.length; k++) {
        if (used[start + k] || bare(tokens[start + k] ?? "") !== key[k]) {
          hit = false;
          break;
        }
      }
      if (!hit) continue;
      for (let k = 0; k < key.length; k++) used[start + k] = true;
      matched.add(product.id);
      found.push({
        pos: start,
        item: {
          productId: product.id,
          name: product.name,
          qty: takeQty(tokens, used, start, start + key.length),
        },
      });
      break;
    }
  }
  for (let i = 0; i < tokens.length; i++) {
    if (used[i]) continue;
    const candidates = byFirstWord(products, tokens[i] ?? "").filter((p) => !matched.has(p.id));
    if (candidates.length !== 1) continue;
    const product = candidates[0] as VoiceProduct;
    used[i] = true;
    matched.add(product.id);
    found.push({
      pos: i,
      item: { productId: product.id, name: product.name, qty: takeQty(tokens, used, i, i + 1) },
    });
  }

  // اللي فاضل: لو فيه رقم يبقى صنف مش موجود في المخزن، وإلا كلام عادي بيتجاهل.
  const unmatched: string[] = [];
  const leftover: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (used[i]) continue;
    const token = tokens[i] ?? "";
    if (numberIn(token) !== null) {
      if (leftover.length) unmatched.push(leftover.join(" "));
      leftover.length = 0;
      continue;
    }
    if (FILLER.has(nameKey(token)) || FILLER.has(bare(token))) continue;
    leftover.push(token);
  }
  if (leftover.length) unmatched.push(leftover.join(" "));

  // بترتيب الكلام، مش بترتيب البحث في المخزن.
  const items = found.sort((a, b) => a.pos - b.pos).map((f) => f.item);
  return { customerId, customerName, payment, items, unmatched };
}

/**
 * الكمية اللي جنب الصنف: الرقم اللي قبله (أقرب واحد) أو اللي بعده. لو مفيش، واحد.
 * «٣ شاي» و«شاي ٣» و«شاي» كلهم شغالين.
 */
function takeQty(tokens: string[], used: boolean[], from: number, to: number): number {
  for (let i = from - 1; i >= 0 && i >= from - 2; i--) {
    if (used[i]) continue;
    const n = numberIn(tokens[i] ?? "");
    if (n !== null) {
      used[i] = true;
      return n;
    }
  }
  for (let i = to; i < tokens.length && i < to + 2; i++) {
    if (used[i]) continue;
    const n = numberIn(tokens[i] ?? "");
    if (n !== null) {
      used[i] = true;
      return n;
    }
  }
  return 1;
}
