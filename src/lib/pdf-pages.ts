/**
 * Where a printed sheet ends.
 *
 * An A4 PDF is one tall picture of the document, cut into page-sized pieces. Cutting at a fixed
 * height cut through whatever was there: an item row, the account block, half a line of money. A
 * cut belongs on the edge of a row, and a block that reads as one thing — the summary — belongs on
 * one sheet.
 */
export type PdfPage = {
  /** First pixel row of the picture on this sheet. */
  from: number;
  /** One past the last pixel row. */
  to: number;
  /** Whether the document header is drawn again at the top of this sheet. */
  header: boolean;
};

export type PaginateInput = {
  /** Height of the whole picture, in pixels. */
  total: number;
  /** How much of the picture one sheet holds, in pixels. */
  page: number;
  /** Height of the document header, redrawn on every sheet after the first. */
  header?: number;
  /** Pixel rows a cut may land on: the bottom edge of each row, in any order. */
  cuts?: number[];
  /** Ranges that must not be cut, such as the summary block. */
  atoms?: Array<[number, number]>;
  /** How much of a sheet must be filled before a cut is allowed to end it early. */
  minFill?: number;
};

const lastAtMost = (sorted: number[], limit: number): number => {
  let found = -1;
  for (const value of sorted) {
    if (value > limit) break;
    found = value;
  }
  return found;
};

export function paginate({ total, page, header = 0, cuts = [], atoms = [], minFill = 0.35 }: PaginateInput): PdfPage[] {
  const height = Math.max(1, Math.round(total));
  const sheet = Math.max(1, Math.round(page));
  const head = header > 0 && header < sheet * 0.6 ? Math.round(header) : 0;
  const edges = [...new Set(cuts.map((c) => Math.round(c)))].filter((c) => c > 0 && c < height).sort((a, b) => a - b);
  const blocks = atoms.filter(([a, b]) => b > a).map(([a, b]) => [Math.round(a), Math.round(b)] as [number, number]);

  const pages: PdfPage[] = [];
  let from = 0;
  let first = true;
  // A document of a few hundred rows is a few pages; the bound only stops a bad input from looping.
  for (let guard = 0; guard < 500 && from < height - 1; guard++) {
    const room = first ? sheet : Math.max(1, sheet - head);
    const limit = from + room;
    if (limit >= height - 1) {
      pages.push({ from, to: height, header: !first });
      break;
    }
    // A block that reads as one thing keeps its sheet: move the cut to its top edge, unless that
    // would leave the sheet almost empty — a block taller than the sheet has to be cut somewhere.
    const block = blocks.find(([a, b]) => limit > a && limit < b);
    let to = limit;
    if (block && block[0] > from + room * 0.1) {
      to = block[0];
    } else {
      // الحد اللي بنختاره لازم يكون **بره** كل بلوك: كان ممكن يقع جوّه بلوك فيقطّع الحساب بين
      // صفحتين ويسيب صفحة ٥٩px في الآخر (١٨ ديسمبر ٢٠٢٦).
      const safeEdges = edges.filter((e) => !blocks.some(([a, b]) => e > a && e < b));
      const edge = lastAtMost(safeEdges, limit);
      if (edge > from + room * minFill) to = edge;
    }
    pages.push({ from, to: Math.min(to, height), header: !first });
    from = to;
    first = false;
  }
  return pages.length ? pages : [{ from: 0, to: height, header: false }];
}
