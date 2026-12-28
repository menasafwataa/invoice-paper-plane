import type { Party } from "@/lib/types";

/**
 * A customer or supplier list, prepared once so searching it does not rebuild it on every keystroke.
 *
 * The name box used to lowercase every name and filter the whole list on every render — twice, for
 * the matches and for the exact match — while the list was also being fetched. With thousands of
 * customers on the phone that is the pause Mena felt when he opened an invoice and started typing.
 */
export interface PartyIndex {
  rows: Party[];
  /** الاسم بعد التوحيد، محسوب مرة واحدة لكل قايمة. */
  keys: string[];
  /** كلمات كل اسم، للاقتراح لما الاسم مكتوب ناقص أو غلط. */
  words: string[][];
}

/**
 * The name as it is compared: Arabic written the many ways it is written.
 *
 * «أحمد» و«احمد» اسم واحد، و«فاطمة» و«فاطمه» اسم واحد. The search used to compare the letters as
 * typed, so a rep who wrote the name without the hamza got «مفيش عميل» and the invoice created a
 * second customer with the same name. Normalising is a comparison only: the name saved and printed
 * is the one that was typed.
 */
export function normalizeArabicName(text: string): string {
  /**
   * **التوحيد ما بيرميش** (٢٨ ديسمبر ٢٠٢٦): الدالة دي بتتنادى على آلاف الأسماء في كل رسم، وأي شكل
   * غريب (Symbol، كائن بيتحوّل لنص بيرمي) كان بيوقع الشاشة كلها. الشكل اللي ما يتوحدش بيتعامل كاسم
   * فاضي، والصف بيفضل في القايمة — العرض أهم من التوحيد.
   */
  let raw: string;
  try {
    raw = String(text ?? "");
  } catch {
    return "";
  }
  return raw
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ئ/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function partyIndex(parties: Party[]): PartyIndex {
  /**
   * **صف بلا اسم ما يوقعش الشاشة** (٢٨ ديسمبر ٢٠٢٦، كونسول البوابة: `TypeError: Cannot read properties
   * of undefined (reading 'length')` جوه `party-search` على شاشة العملاء). `rows` كان بيرجع الصفوف
   * الخام زي ما هي، والترتيب في `nearPartyMatches` بيقرا `party.name.length` — صف واحد بلا `name`
   * (صف مستورد/قديم) كان بيكسر البحث كله، والشاشة تفضل على حالة قديمة.
   */
  const rows: Party[] = [];
  const keys: string[] = [];
  for (const p of Array.isArray(parties) ? parties : []) {
    if (!p || typeof p !== "object") continue;
    rows.push(p);
    keys.push(normalizeArabicName(String((p as { name?: string }).name ?? "")));
  }
  return { rows, keys, words: keys.map((k) => k.split(" ").filter(Boolean)) };
}

export interface PartyMatches {
  /** أول `limit` صف بيحتوي على اللي اتكتب. */
  rows: Party[];
  /** الصف اللي اسمه بالظبط هو اللي اتكتب — حتى لو كان بعد أول `limit`. */
  exact: Party | null;
  /** عدد المطابقات كلها، مش أول `limit` بس: السطر تحت الخانة بيعدّها. */
  count: number;
}

export function matchParties(index: PartyIndex, query: string, limit = 8): PartyMatches {
  /**
   * **الفهرس الناقص ما يوقعش الشاشة** (٢٨ ديسمبر ٢٠٢٦، كونسول البوابة: `TypeError: Cannot read
   * properties of undefined (reading 'length')` في `party-search` على شاشة العملاء). أي حد بينادي
   * الدالة دي بفهرس مش مبني بالكامل (أو بمصفوفة فاضية) كان بيوقع البحث كله؛ الدالتين بقوا ياخدوا
   * الافتراضي بدل ما يفترضوا الشكل.
   */
  const rows0 = Array.isArray(index?.rows) ? index.rows : [];
  const keys0 = Array.isArray(index?.keys) ? index.keys : [];
  const index0 = { rows: rows0, keys: keys0, words: Array.isArray(index?.words) ? index.words : [] };
  const q = normalizeArabicName(query);
  index = index0;
  if (!q) return { rows: index.rows.slice(0, limit), exact: null, count: index.rows.length };
  const rows: Party[] = [];
  let count = 0;
  let exact: Party | null = null;
  for (let i = 0; i < index.rows.length; i++) {
    const key = index.keys[i] ?? "";
    if (!key.includes(q)) continue;
    count += 1;
    if (!exact && key === q) exact = index.rows[i] ?? null;
    if (rows.length < limit) rows.push(index.rows[i]!);
  }
  return { rows, exact, count };
}

/**
 * Names close enough to what he typed that he probably meant one of them.
 *
 * Only used when nothing matches literally: a rep who writes «المزروه» for «المزالوة» gets
 * «مفيش عميل» today, saves, and the server creates a second customer with the same shop. These are
 * shown as suggestions he picks from — never selected for him, because the wrong customer is money
 * on the wrong account.
 */
export function nearPartyMatches(index: PartyIndex, query: string, limit = 3): Party[] {
  const rows0 = Array.isArray(index?.rows) ? index.rows : [];
  const keys0 = Array.isArray(index?.keys) ? index.keys : [];
  const index0 = { rows: rows0, keys: keys0, words: Array.isArray(index?.words) ? index.words : [] };
  const q = normalizeArabicName(query);
  index = index0;
  // Three letters is a word like «ابو» that sits inside half the list: too short to be a typo of one.
  if (q.length < 4) return [];
  const maxDistance = q.length <= 6 ? 1 : 2;
  const single = !q.includes(" ");
  const out: { party: Party; distance: number }[] = [];
  for (let i = 0; i < index.keys.length; i++) {
    const key = index.keys[i] ?? "";
    let best = key.length - q.length <= maxDistance + 1 && key[0] === q[0] ? editDistance(key, q, maxDistance) : maxDistance + 1;
    // He often types one word of a long name: «المزروه» for «ابناء ابو المكارم المزالوة». The word is
    // compared on its own, which is the difference between finding the shop and making a second one.
    if (single && best > maxDistance) {
      for (const word of index.words[i] ?? []) {
        if (Math.abs(word.length - q.length) > maxDistance + 1) continue;
        if (word[0] !== q[0]) continue;
        const d = editDistance(word, q, maxDistance);
        if (d < best) best = d;
        if (best === 0) break;
      }
    }
    if (best <= maxDistance) out.push({ party: index.rows[i]!, distance: best });
    if (out.length >= 40) break;
  }
  // الاسم ممكن يكون `undefined` في صف قديم — الترتيب ما يقراش عليه.
  const nameLen = (p: Party | undefined) => String((p as { name?: string } | undefined)?.name ?? "").length;
  out.sort((a, b) => a.distance - b.distance || nameLen(a.party) - nameLen(b.party));
  return out.slice(0, limit).map((x) => x.party);
}

/** Levenshtein distance, stopping as soon as it is certainly above `max`. */
function editDistance(a: string, b: string, max: number): number {
  if (a === b) return 0;
  const prev = new Array<number>(b.length + 1);
  const cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let best = cur[0]!;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (cur[j]! < best) best = cur[j]!;
    }
    if (best > max) return max + 1;
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j]!;
  }
  return prev[b.length]!;
}
