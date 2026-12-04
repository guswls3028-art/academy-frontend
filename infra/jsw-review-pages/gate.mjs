const origin = "https://dev.xn--oj4bo6fugp3an0c.com";
const excludedPaths = /^\/(?:api|media|review-media)(?:\/|$)/;

export function reviewPages(app) {
  return {
    async fetch(request, env, context) {
      const url = new URL(request.url);
      if (url.origin !== origin || excludedPaths.test(url.pathname)) {
        return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
      }
      if (url.pathname === "/robots.txt") {
        return new Response(request.method === "HEAD" ? null : "User-agent: *\nDisallow: /\n", {
          headers: { "Content-Type": "text/plain; charset=utf-8", "X-Robots-Tag": "noindex, nofollow" },
        });
      }
      const response = await app.fetch(request, env, context);
      const headers = new Headers(response.headers);
      headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    },
  };
}
