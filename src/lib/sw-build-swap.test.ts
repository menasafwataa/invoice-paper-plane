import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * التحديث ذرّي: البناء الجديد بيتنزّل كامل في كاش لوحده، والقديم بيفضل شغال لحد ما يخلص (٢٠ ديسمبر ٢٠٢٦).
 *
 * كان كاش واحد باسم ثابت: البناء الجديد بيتكتب فوق القديم. لو التطبيق اتقفل أو النت قطع في نص
 * التنزيل، الصفحة المحفوظة بتبقى من البناء الجديد وملفاته ناقصة، أو خليط من بناءين — وده بيفسّر
 * «بترجع تقولي اتصلح والبرنامج زي ما هو» وأخطاء زي #310.
 *
 * الحارس بيشغّل `public/sw.js` الحقيقي على كاش وهمي، ويقتل التنزيل في نصه.
 */
type FakeRes = { ok: boolean; text: () => Promise<string>; clone: () => FakeRes };

const res = (body: string, ok = true): FakeRes => ({
  ok,
  text: async () => body,
  clone() {
    return this;
  },
});

class FakeCache {
  store = new Map<string, FakeRes>();
  async put(key: string, value: FakeRes) {
    this.store.set(key, value);
  }
  async match(key: string) {
    return this.store.get(key);
  }
  async delete(key: string) {
    this.store.delete(key);
    return true;
  }
  async keys() {
    return [...this.store.keys()].map((path) => ({ url: `https://app.test${path}` }));
  }
}

const bootWorker = (opts: {
  html: string;
  files: Record<string, string>;
  failOn?: string;
  stores: Map<string, FakeCache>;
}) => {
  const listeners: Record<string, (event: unknown) => void> = {};
  const caches = {
    open: async (name: string) => {
      if (!opts.stores.has(name)) opts.stores.set(name, new FakeCache());
      return opts.stores.get(name)!;
    },
    keys: async () => [...opts.stores.keys()],
    delete: async (name: string) => opts.stores.delete(name),
    match: async () => undefined,
  };
  const fetch = async (url: string) => {
    if (url === "/") return res(opts.html);
    if (url === opts.failOn) throw new Error("network died");
    const body = opts.files[url];
    if (body === undefined) return res("", false);
    return res(body);
  };
  const self = {
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      listeners[type] = fn;
    },
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
    location: { origin: "https://app.test" },
  };
  const src = readFileSync(resolve(process.cwd(), "public/sw.js"), "utf8");
  new Function("self", "caches", "fetch", "Response", "URL", "location", src)(
    self,
    caches,
    fetch,
    class {
      constructor(public body: string) {}
      async text() {
        return this.body;
      }
    },
    URL,
    self.location,
  );
  return listeners;
};

const precache = async (listeners: Record<string, (event: unknown) => void>, build?: string) => {
  let done: Promise<unknown> = Promise.resolve();
  listeners["message"]!({
    data: build ? { type: "precache", build } : { type: "precache" },
    waitUntil: (p: Promise<unknown>) => {
      done = p;
    },
  });
  await done;
};

const A = {
  html: '<script type="module" src="/assets/index-A.js"></script>',
  files: { "/assets/index-A.js": 'import "./chunk-A.js";' },
};
const B = {
  html: '<script type="module" src="/assets/index-B.js"></script>',
  files: { "/assets/index-B.js": 'import "./chunk-B.js";' },
};

const complete = async (stores: Map<string, FakeCache>) =>
  [...stores.entries()].filter(([, c]) => c.store.has("/complete")).map(([n]) => n);

describe("تبديل البناء في الـservice worker", () => {
  it("البناء الجديد ينزل كامل ⇒ القديم بيتشال والجديد هو اللي بيخدم", async () => {
    const stores = new Map<string, FakeCache>();
    await precache(bootWorker({ ...A, stores }), "a1");
    expect(await complete(stores)).toHaveLength(1);

    await precache(bootWorker({ ...B, stores }), "b2");
    const done = await complete(stores);
    expect(done).toHaveLength(1);
    expect(done[0]!).toContain("b2");
    const active = stores.get(done[0]!)!;
    expect([...active.store.keys()]).toContain("/assets/index-B.js");
    expect(await (await active.match("/"))!.text()).toContain("index-B.js");
  });

  it("التنزيل اتقتل في النص ⇒ البناء القديم كامل وشغال، ومفيش بناء نصّه نازل", async () => {
    const stores = new Map<string, FakeCache>();
    await precache(bootWorker({ ...A, stores }), "a1");

    await precache(bootWorker({ ...B, stores, failOn: "/assets/index-B.js" }), "b2");

    const done = await complete(stores);
    expect(done).toHaveLength(1);
    expect(done[0]!).toContain("a1");
    const active = stores.get(done[0]!)!;
    // الصفحة المحفوظة والملف اللي بتشاور عليه موجودين — الجهاز بيفتح أوفلاين.
    const html = await (await active.match("/"))!.text();
    expect(html).toContain("index-A.js");
    expect([...active.store.keys()]).toContain("/assets/index-A.js");
  });

  it("بناء ناقص ما بيعلنش عن نفسه أبدًا", async () => {
    const stores = new Map<string, FakeCache>();
    await precache(bootWorker({ ...B, stores, failOn: "/assets/index-B.js" }), "b2");
    expect(await complete(stores)).toEqual([]);
  });
});
