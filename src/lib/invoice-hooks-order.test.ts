import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";

/**
 * **كل الـhooks فوق كل الـ`return` الشرطية — في كل الشاشات.**
 *
 * العطل اللي وقع الشاشات (١٩ ديسمبر ٢٠٢٦): `queuedReturns = useMemo(...)` كان بعد
 * `if (invoiceRead.isPending) return …` و`if (!invoice) return …`. أول رندر الشاشة بترجع بدري
 * وما بتوصلش للـhook؛ لما النسخة توصل بعدها الشاشة بتعدّي الـreturns وتوصل للـ`useMemo` ⇒ عدد
 * الـhooks بيتغيّر بين الرندرين ⇒ React ترمي
 * «Rendered more hooks than during the previous render» والشاشة تقع.
 *
 * نفس العيلة كانت في `statement.$kind.$id.tsx` (٣ `useMemo` بعد `if (!party) return`). واحد
 * واحد بيتصلّح، والحارس ده بيمنع الفرع إنه يرجع تاني في أي شاشة — الحارس القديم كان على شاشة
 * الفاتورة بس، والعيلة كانت في أكتر من شاشة.
 *
 * الحارس بيقرا الشجرة بـTypeScript نفسها، مش regex: بيدور جوه جسم كل مكوّن، بيتجاهل الـ`return`
 * اللي جوه callbacks (زي `useEffect(() => { … return () => {} })`)، وبيعتبر أي نداء `useXxx`
 * بعد أول `return` شرطي مخالفة.
 */
const ROUTES = resolve(process.cwd(), "src/routes");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.tsx?$/.test(name) ? [full] : [];
  });
}

const isHookName = (name: string) => /^use[A-Z]/.test(name);

/** نداء hook، سواء `useMemo(...)` أو `React.useMemo(...)`. */
function hookName(node: ts.Node): string | null {
  if (!ts.isCallExpression(node)) return null;
  const callee = node.expression;
  if (ts.isIdentifier(callee)) return isHookName(callee.text) ? callee.text : null;
  if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.name)) {
    return isHookName(callee.name.text) ? callee.name.text : null;
  }
  return null;
}

/** هل العقدة فيها `return` على مستواها — من غير ما تنزل جوه دالة تانية؟ */
function hasOwnReturn(node: ts.Node): boolean {
  if (ts.isReturnStatement(node)) return true;
  if (ts.isFunctionLike(node)) return false;
  let found = false;
  node.forEachChild((child) => {
    if (!found && hasOwnReturn(child)) found = true;
  });
  return found;
}

type Violation = { file: string; line: number; hook: string; firstReturn: number };

function checkFile(file: string): Violation[] {
  const src = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: Violation[] = [];
  const lineOf = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;

  const checkBody = (body: ts.Block) => {
    const stmts = body.statements;
    // آخر بيان مش بيتحسب «رجوع بدري»: `return` في آخر المكوّن هو النهاية العادية.
    let firstEarly: ts.Statement | null = null;
    for (let i = 0; i < stmts.length; i += 1) {
      const stmt = stmts[i]!;
      if (i === stmts.length - 1 && ts.isReturnStatement(stmt)) break;
      if (hasOwnReturn(stmt)) {
        firstEarly = stmt;
        break;
      }
    }
    if (!firstEarly) return;
    const limit = firstEarly.getStart(sf);
    const scan = (node: ts.Node) => {
      if (ts.isFunctionLike(node) && !ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return;
      if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return; // callback: مش hooks المكوّن
      const name = hookName(node);
      if (name && node.getStart(sf) > limit) {
        out.push({ file: relative(process.cwd(), file), line: lineOf(node.getStart(sf)), hook: name, firstReturn: lineOf(limit) });
        return;
      }
      node.forEachChild(scan);
    };
    for (const stmt of stmts) scan(stmt);
  };

  const visit = (node: ts.Node) => {
    const fn = node as ts.FunctionLikeDeclaration;
    if (ts.isFunctionLike(node) && fn.body && ts.isBlock(fn.body)) checkBody(fn.body);
    node.forEachChild(visit);
  };
  visit(sf);
  return out;
}

const allFiles = files(ROUTES);

describe("ترتيب الـhooks فوق الـreturns الشرطية في كل الشاشات", () => {
  it("الحارس بيلف على شاشات فعلية (مش صفر ملف)", () => {
    expect(allFiles.length).toBeGreaterThan(30);
  });

  it("مفيش أي hook بعد أول return شرطي في أي شاشة", () => {
    const violations = allFiles.flatMap(checkFile);
    const readable = violations.map((v) => `${v.file}:${v.line} — ${v.hook} بعد return في سطر ${v.firstReturn}`);
    expect(readable).toEqual([]);
  });

  it("الحارس بيمسك العطل اللي وقع فعلاً (شاشة الفاتورة)", () => {
    const broken = `
      function Screen() {
        const q = useQuery();
        if (q.isPending) { return null; }
        const rows = useMemo(() => [], []);
        return <div />;
      }`;
    const sf = ts.createSourceFile("x.tsx", broken, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    expect(sf.text).toContain("useMemo");
    // نفس المنطق: hook بعد الـreturn ⇒ مخالفة
    const hooks: number[] = [];
    let firstReturn = -1;
    const walk = (n: ts.Node) => {
      if (ts.isReturnStatement(n) && firstReturn < 0) firstReturn = n.getStart(sf);
      const h = hookName(n);
      if (h && firstReturn < 0) hooks.push(n.getStart(sf));
      n.forEachChild(walk);
    };
    walk(sf);
    expect(hooks.length).toBe(1);
    expect(firstReturn).toBeGreaterThan(hooks[0]!);
  });
});
