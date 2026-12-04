/**
 * The phone's own HTTP stack, used only when the WebView's request fails.
 *
 * Chrome on the same phone reaches the API and the WebView inside the app does not, with the same
 * network and the same account, so the difference is in the WebView itself: its engine, its cookies,
 * or the `https://localhost` origin it gives every request. Capacitor's HTTP plugin sends the same
 * request through Android instead, which is the stack Chrome is using when it works.
 *
 * It is a fallback, never the normal path: a request is attempted exactly as before, and only a
 * request that could not be made at all is repeated by the phone. Nothing that already works changes
 * behaviour, a JSON answer comes back as the response the caller expects, and a body that is not
 * JSON (a photo going up to storage) keeps its own path.
 */
type NativeResponse = { status: number; data?: unknown; headers?: Record<string, string> };

type NativeHttp = {
  request: (options: {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    data?: unknown;
    responseType?: string;
    connectTimeout?: number;
    readTimeout?: number;
  }) => Promise<NativeResponse>;
};

type CapacitorBridge = {
  isNativePlatform?: () => boolean;
  Plugins?: Record<string, unknown>;
};

function nativeHttp(): NativeHttp | null {
  if (typeof window === "undefined") return null;
  const cap = (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  const plugin = cap.Plugins?.["CapacitorHttp"] as NativeHttp | undefined;
  return plugin && typeof plugin.request === "function" ? plugin : null;
}

const API_ORIGIN = (() => {
  try {
    return new URL(String(import.meta.env["VITE_SUPABASE_URL"] ?? "")).origin;
  } catch {
    return "";
  }
})();

function headerRecord(headers: HeadersInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  new Headers(headers).forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

/** A JSON body is the only kind the phone's stack takes here; anything else keeps its own path. */
function jsonBody(body: BodyInit | null | undefined): { ok: boolean; data?: unknown } {
  if (body === undefined || body === null) return { ok: true };
  if (typeof body !== "string") return { ok: false };
  try {
    return { ok: true, data: JSON.parse(body) };
  } catch {
    return { ok: false };
  }
}

function toResponse(native: NativeResponse): Response {
  const status = Number(native?.status ?? 0);
  const headers = new Headers(native?.headers ?? {});
  const text =
    typeof native?.data === "string" ? native.data : native?.data == null ? "" : JSON.stringify(native.data);
  // 204, 205 and 304 must not carry a body.
  if (status === 204 || status === 205 || status === 304) return new Response(null, { status, headers });
  return new Response(text, { status, headers });
}

export function installNativeFetch(): void {
  if (typeof window === "undefined") return;
  const flag = window as unknown as { __phoneFetchFallback?: boolean };
  if (flag.__phoneFetchFallback) return;
  const http = nativeHttp();
  if (!http || !API_ORIGIN) return;
  flag.__phoneFetchFallback = true;

  const webviewFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    try {
      return await webviewFetch(input, init);
    } catch (failure) {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!url || !url.startsWith(`${API_ORIGIN}/`)) throw failure;
      const method = String(init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      const headers = headerRecord(init?.headers);
      const contentType = headers["content-type"] ?? headers["Content-Type"] ?? "";
      const body = jsonBody(init?.body ?? null);
      // Only what can be replayed exactly: JSON or nothing at all.
      if (!body.ok) throw failure;
      if (init?.body != null && !/json/i.test(contentType)) throw failure;
      try {
        const native = await http.request({
          url,
          method,
          headers,
          ...(body.data === undefined ? {} : { data: body.data }),
          responseType: "text",
          connectTimeout: 15000,
          readTimeout: 30000,
        });
        if (!native || !native.status) throw failure;
        return toResponse(native);
      } catch {
        throw failure;
      }
    }
  };
}
