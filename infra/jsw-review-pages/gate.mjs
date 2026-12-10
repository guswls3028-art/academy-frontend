import { assetAccess, SESSION_PATH } from "../../edge/asset-access.mjs";

export const origin = "https://dev.xn--oj4bo6fugp3an0c.com";
const tenantCode = "jeongseongwon-lab";
const excludedPaths = /^\/(?:api|media|review-media)(?:\/|$)/;

function optionsFor(env) {
  function verify(path, token) {
    return env.JSW_REVIEW_API.fetch(new Request(origin + "/api/v1/" + path, {
      headers: { Accept: "application/json", Authorization: "Bearer " + token, "X-Tenant-Code": tenantCode },
      redirect: "manual",
    }));
  }
  return {
    secret: env.ACADEMY_APP_ASSET_SIGNING_KEY,
    asset: request => env.ASSETS.fetch(request),
    tenantAllowed: (host, tenant) => host === new URL(origin).hostname && tenant === tenantCode,
    identity: token => verify("core/me/", token),
    async publisher(token) {
      const response = await verify("landing-public/videos/capabilities/", token);
      if (!response.ok && ![401, 403, 404].includes(response.status)) throw new Error("Review API unavailable");
      return response.ok && (await response.json()).can_publish === true;
    },
  };
}

export function reviewPages(app, manifest) {
  if (!manifest || !Object.keys(manifest).length) throw new Error("Missing review asset manifest");
  return {
    async fetch(request, env, context) {
      const url = new URL(request.url);
      if (url.origin !== origin || excludedPaths.test(url.pathname)) {
        return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
      }
      if (request.method !== "GET" && request.method !== "HEAD" &&
          !(request.method === "POST" && url.pathname === SESSION_PATH)) {
        return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
      }
      if (url.pathname === "/robots.txt") {
        return new Response(request.method === "HEAD" ? null : "User-agent: *\nDisallow: /\n", {
          headers: { "Content-Type": "text/plain; charset=utf-8", "X-Robots-Tag": "noindex, nofollow" },
        });
      }
      const guarded = await assetAccess(request, manifest, optionsFor(env));
      const response = guarded ?? await app.fetch(request, env, context);
      const headers = new Headers(response.headers);
      if (!guarded && response.ok && Object.hasOwn(manifest, url.pathname) && (manifest[url.pathname] & 1))
        headers.set("Cache-Control", "public, max-age=31536000, immutable");
      headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    },
  };
}
