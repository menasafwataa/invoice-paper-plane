import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";

/**
 * **hook جوه شرط = `React error #310`** («Rendered more hooks than during the previous render»).
 *
 * الحارس القديم (`invoice-hooks-order`) بيغطي الـ`return` الشرطي في الشاشات. ده بيكمل الشجرة كلها:
 * أي hook بيتنادى جوه `if`/`for`/`while`/`switch`/`&&`/`?:` أو بعد `return` شرطي، في أي مكوّن أو
 * `use*` في `src/` — لأن ده اللي بيوقّع الشاشة في البناء الاستاتيكي (الترتيب بيتغيّر مع hydration)
 * وبيسيب الـSSR يفتح عادي.
 *
 * الاستثناء الوحيد: hook جوه `useEffect`/`useMemo`/`useCallback`/`useState` **الاستدعاء نفسه** —
 * اللي بيتحسب هو مكان الاستدعاء، مش اللي جوه الـcallback.
 */
const ROOT = resolve(process.cwd(), "src");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

const isHook = (node: ts.Node): string | null => {
  if (!ts.isCallExpression(node)) return null;
  const callee = node.expression;
  if (ts.isIdentifier(callee)) return /^use[A-Z]/.test(callee.text) ? callee.text : null;
  if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.name)) {
    return /^use[A-Z]/.test(callee.name.text) ? callee.name.text : null;
  }
  return null;
};

/** بيئة تنفيذ الـhook: هل هو جوه فرع شرطي؟ */
type Ctx = { conditional: boolean; afterReturn: boolean };

function scanFunction(file: string, sf: ts.SourceFile, fn: ts.SignatureDeclaration, out: string[]) {
  const name = (fn as { name?: ts.Identifier }).name?.text ?? "<anonymous>";
  if (!/^use[A-Z]/.test(name) && !/^[A-Z]/.test(name)) return; // مش مكوّن ولا custom hook
  const body = (fn as ts.FunctionLikeDeclaration).body;
  if (!body || !ts.isBlock(body)) return;

  const lineOf = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;

  const branch = (n: ts.Node, ctx: Ctx) => walk(n, { ...ctx, conditional: true });
  const walk = (node: ts.Node, ctx: Ctx) => {
    // الـcallbacks بتاعة الـhooks مش جزء من جسم المكوّن
    if (ts.isFunctionLike(node) && node !== fn) return;
    const hook = isHook(node);
    if (hook && (ctx.conditional || ctx.afterReturn)) {
      out.push(`${relative(process.cwd(), file)}:${lineOf(node.getStart(sf))} — ${hook} في ${name}${ctx.conditional ? " جوه شرط" : " بعد return"}`);
    }
    // الفروع بس هي الشرطية — الشرط نفسه (وشمال `&&`) بيتنفّذ دايماً.
    if (ts.isIfStatement(node)) {
      walk(node.expression, ctx);
      branch(node.thenStatement, ctx);
      if (node.elseStatement) branch(node.elseStatement, ctx);
      return;
    }
    if (ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node) || ts.isWhileStatement(node) || ts.isDoStatement(node) || ts.isSwitchStatement(node)) {
      node.forEachChild((c) => branch(c, ctx));
      return;
    }
    if (ts.isConditionalExpression(node)) {
      walk(node.condition, ctx);
      branch(node.whenTrue, ctx);
      branch(node.whenFalse, ctx);
      return;
    }
    if (ts.isBinaryExpression(node)) {
      const k = node.operatorToken.kind;
      walk(node.left, ctx);
      if (k === ts.SyntaxKind.AmpersandAmpersandToken || k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.QuestionQuestionToken) {
        branch(node.right, ctx);
      } else {
        walk(node.right, ctx);
      }
      return;
    }
    node.forEachChild((c) => walk(c, ctx));
  };

  // البلوكات: أي hook بعد return في نفس البلوك
  const walkBlock = (block: ts.Block) => {
    let seenReturn = false;
    for (const stmt of block.statements) {
      walk(stmt, { conditional: false, afterReturn: seenReturn });
      if (ts.isReturnStatement(stmt)) seenReturn = true;
      // البلوكات الداخلية: نفس القاعدة
      stmt.forEachChild((c) => {
        if (ts.isBlock(c)) walkBlock(c);
      });
    }
  };
  walkBlock(body);
}

const allFiles = files(ROOT);

describe("hooks في الشجرة كلها", () => {
  it("مفيش hook جوه شرط ولا بعد return في أي مكوّن", () => {
    const out: string[] = [];
    for (const file of allFiles) {
      const src = readFileSync(file, "utf8");
      const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const visit = (node: ts.Node) => {
        if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node)) {
          scanFunction(file, sf, node as ts.SignatureDeclaration, out);
        }
        node.forEachChild(visit);
      };
      visit(sf);
    }
    expect(out).toEqual([]);
  });
});
