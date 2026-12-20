import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");

function token(name: string, block: string): [number, number, number] {
  const scope = block === "dark" ? css.slice(css.indexOf(".dark {")) : css;
  const m = new RegExp(`--${name}:\\s*oklch\\(([^)]+)\\)`).exec(scope);
  if (!m) throw new Error(`token ${name} not found`);
  const [l, c, h] = m[1]!.trim().split(/\s+/).map(Number);
  return [l!, c!, h!];
}

function toRgb([L, C, hDeg]: [number, number, number]): [number, number, number] {
  const h = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const enc = (x: number) => {
    const v = x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(Math.max(x, 0), 1 / 2.4) - 0.055;
    return Math.min(1, Math.max(0, v));
  };
  return [
    enc(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    enc(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    enc(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const lum = ([r, g, b]: [number, number, number]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
function contrast(fg: [number, number, number], bg: [number, number, number]): number {
  const a = lum(fg);
  const b = lum(bg);
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

describe("ألوان الرصيد التلاتة: تباين فوق ٤٫٥ على الخلفية الفاتحة", () => {
  for (const name of ["tone-owed", "tone-credit", "tone-zero"]) {
    it(`${name}`, () => {
      const ratio = contrast(toRgb(token(name, "light")), toRgb(token("card", "light")));
      expect(Number(ratio.toFixed(2))).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("التمييز على الرقم مش على خلفية كاملة: التلاتة ألوان مختلفة", () => {
    const owed = toRgb(token("tone-owed", "light"));
    const credit = toRgb(token("tone-credit", "light"));
    const zero = toRgb(token("tone-zero", "light"));
    expect(owed).not.toEqual(credit);
    expect(owed).not.toEqual(zero);
    expect(credit).not.toEqual(zero);
  });
});
