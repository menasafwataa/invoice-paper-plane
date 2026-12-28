/**
 * سيرفر استاتيكي لبناء الـAPK (SPA): `.output/public` فيه قالب واحد `_shell.html`
 * وكل مسار بيرجّع نفس القالب — نفس اللي بيحصل على الموبايل لما التطبيق بيفتح من غير سيرفر.
 */
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const PORT = Number(process.env.SERVE_PORT || 8791);
const ROOT = process.env.SERVE_ROOT || ".output/public";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

const shell = await readFile(join(ROOT, "_shell.html"), "utf8").catch(() => null);
// عزل للمتصفح (اختياري): يخلي performance.measureUserAgentSpecificMemory متاح
const ISOLATE = process.env.GATE_ISOLATE === "1";
const ISOLATION_HEADERS = ISOLATE
  ? { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" }
  : {};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  const path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
  const file = join(ROOT, path);
  try {
    const info = await stat(file);
    if (info.isFile()) {
      const body = await readFile(file);
      res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", ...ISOLATION_HEADERS });
      return res.end(body);
    }
  } catch {
    /* مش ملف: نكمّل للقالب */
  }
  if (!shell) {
    res.writeHead(500, { "content-type": "text/plain" });
    return res.end("no _shell.html — ابنِ بـ APK_BUILD=1");
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...ISOLATION_HEADERS });
  res.end(shell);
});

server.listen(PORT, "127.0.0.1", () => console.error(`SERVE_READY ${PORT} root=${ROOT}`));
