import { proxyReviewMedia } from "../../functions/review-media/[[path]]";
import { JEONGSEONGWON_PREVIEW_HOST } from "../../src/shared/tenant/tenants/jeongseongwon-lab";

const publicOrigin = `https://${JEONGSEONGWON_PREVIEW_HOST}`;
const origin = "https://origin-jsw-review.xn--oj4bo6fugp3an0c.com";
const tenant = "jeongseongwon-lab";
const secretHeader = "X-Jsw-Review-Origin-Token";
const cookies = new Set(["__Host-academy-review-session", "__Host-academy-review-csrf"]);
const privateHeaders = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

type Env = { JSW_ORIGIN_TOKEN?: string; JSW_R2_HOST?: string };

const requestHeaders = [
  "Accept", "Accept-Language", "Authorization", "Content-Type", "Content-Encoding", "Content-Range",
  "Range", "If-Range", "If-Match", "If-None-Match", "If-Modified-Since", "Idempotency-Key",
  "X-CSRFToken", "X-Client", "X-Client-Version", "X-Score-Editor-Client", "X-Score-Session-Id",
  "X-Expected-Updated-At", "X-Student-Id", "X-Requested-With",
];
const responseHeaders = [
  "Content-Type", "Content-Disposition", "Content-Encoding", "Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified",
  "Retry-After", "WWW-Authenticate", "Allow", "X-Tenant-Id", "X-Tenant-Code", "X-Request-Id",
  "X-Problem-Studio-Document-Count", "X-Problem-Studio-Ocr-Candidate-Count", "X-Problem-Studio-Quality-Level",
  "X-Problem-Studio-Review-File-Count", "X-Problem-Studio-Structured-Item-Count", "X-Problem-Studio-Warning-Count",
];

function failure(status: number) {
  return new Response(null, { status, headers: privateHeaders });
}

function copyHeaders(from: Headers, names: string[]) {
  const result = new Headers();
  for (const name of names) {
    const value = from.get(name);
    if (value !== null) result.set(name, value);
  }
  return result;
}

function apiPath(path: string) {
  if (!path.startsWith("/api/v1/") || path.includes("//")) return false;
  try {
    const decoded = path.split("/").map(decodeURIComponent);
    if (decoded.some(segment => segment === "." || segment === ".." || /[/%\\]/.test(segment)
      || Array.from(segment).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127))) return false;
    return !/^\/api\/v1\/(?:billing|internal|core\/(?:dev|tenants))(?:\/|$)/.test(decoded.join("/"));
  } catch {
    return false;
  }
}

function validBrowserSource(headers: Headers) {
  const originHeader = headers.get("Origin");
  const referer = headers.get("Referer");
  if (originHeader && originHeader !== publicOrigin) return false;
  if (!referer) return true;
  try {
    return new URL(referer).origin === publicOrigin;
  } catch {
    return false;
  }
}

function matchesTenant(url: URL) {
  return ["tenant", "tenant_code"].every(key => url.searchParams.getAll(key).every(value => value === tenant))
    && url.searchParams.getAll("tenant_id").every(value => value === "12");
}

function requestToOrigin(url: URL, request: Request, token: string) {
  const headers = copyHeaders(request.headers, requestHeaders);
  const allowedCookies = (request.headers.get("Cookie") || "").split(";").map(part => part.trim())
    .filter(part => cookies.has(part.slice(0, part.indexOf("="))));
  if (allowedCookies.length) headers.set("Cookie", allowedCookies.join("; "));
  if (request.headers.has("Origin")) headers.set("Origin", publicOrigin);
  if (request.headers.has("Referer")) headers.set("Referer", publicOrigin + "/");
  headers.set("X-Tenant-Code", tenant);
  headers.set(secretHeader, token);
  const target = new URL(origin);
  target.pathname = url.pathname;
  target.search = url.search;
  return fetch(target, {
    method: request.method, headers, body: request.body, redirect: "manual", cache: "no-store",
  });
}

function safeCookies(from: Headers, dest: Headers) {
  const header = from as Headers & { getAll?: (name: string) => string[]; getSetCookie?: () => string[] };
  const values = header.getSetCookie?.() ?? header.getAll?.("Set-Cookie") ?? [];
  for (const value of values) {
    const [pair, ...attrs] = value.split(";").map(part => part.trim());
    const paths = attrs.filter(attr => /^path\s*=/i.test(attr));
    if (cookies.has(pair.slice(0, pair.indexOf("="))) && attrs.some(attr => /^secure$/i.test(attr))
        && paths.length === 1 && /^path\s*=\s*\/$/i.test(paths[0])
        && !attrs.some(attr => /^domain\s*=/i.test(attr))) dest.append("Set-Cookie", value);
  }
}

async function apiResponse(upstream: Response, url: URL, method: string) {
  const headers = copyHeaders(upstream.headers, responseHeaders);
  for (const [key, value] of Object.entries(privateHeaders)) headers.set(key, value);
  if (upstream.status >= 300 && upstream.status < 400 && upstream.status !== 304) {
    const location = upstream.headers.get("Location");
    if (!location) return failure(502);
    let redirect: URL;
    try { redirect = new URL(location, url); } catch { return failure(502); }
    if ((redirect.origin !== origin && redirect.origin !== publicOrigin) || redirect.username || redirect.password
        || !apiPath(redirect.pathname) || !matchesTenant(redirect)) return failure(502);
    headers.set("Location", publicOrigin + redirect.pathname + redirect.search);
    safeCookies(upstream.headers, headers);
    headers.delete("Content-Encoding");
    headers.delete("Content-Length");
    await upstream.body?.cancel();
    return new Response(null, { status: upstream.status, headers });
  }
  if (/^(?:text\/html|application\/xhtml\+xml)\b/i.test(headers.get("Content-Type") || "")) return failure(502);
  safeCookies(upstream.headers, headers);
  return new Response(method === "HEAD" ? null : upstream.body, { status: upstream.status, headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.origin !== publicOrigin || url.username || url.password) return failure(404);
    if (!apiPath(url.pathname) && !url.pathname.startsWith("/review-media/")) return failure(404);
    if (!validBrowserSource(request.headers)) return failure(403);
    if ((request.headers.has("X-Tenant-Code") && request.headers.get("X-Tenant-Code") !== tenant)
        || !matchesTenant(url)) return failure(404);
    const token = env.JSW_ORIGIN_TOKEN;
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return failure(503);

    try {
      if (url.pathname.startsWith("/review-media/")) {
        const r2Host = env.JSW_R2_HOST || "";
        if (!/^[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(r2Host)) return failure(503);
        return await proxyReviewMedia(request, async (input, init) => {
          const next = new Request(input, init);
          const target = new URL(next.url);
          if (target.origin === publicOrigin && target.pathname.startsWith("/api/v1/media/review-stream/") && apiPath(target.pathname)) {
            // Admission receives only the headers prepared by proxyReviewMedia. Its 302 is consumed inside that handler.
            return requestToOrigin(target, next, token);
          }
          if (target.origin !== "https://" + r2Host || target.username || target.password
              || !target.pathname.startsWith("/academy-development-jsw-review/tenants/12/video/hls/")) return failure(502);
          return fetch(target, { method: "GET", headers: copyHeaders(next.headers, ["Range"]), redirect: "manual", cache: "no-store" });
        });
      }
      if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(request.method)) return failure(405);
      const upstream = await requestToOrigin(url, request, token);
      return await apiResponse(upstream, url, request.method);
    } catch {
      return failure(502);
    }
  },
};
