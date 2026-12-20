import type { Page } from "@playwright/test";

const previewHost = "xn--oj4bo6fugp3an0c.com";

/** Render the requested hostname in the browser using only a loopback frontend and mock APIs. */
export async function installPreviewOrigin(page: Page, base: string, hostname = previewHost, account?: { token: string; role: "teacher" | "student" }) {
  const local = new URL(base);
  if (local.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(local.hostname)) {
    throw new Error("The preview mock requires an HTTP loopback frontend.");
  }
  const origin = hostname === local.host ? local.origin : `https://${hostname}`;
  await page.context().routeWebSocket("**/*", () => { /* Local render has no live socket backend. */ });
  await page.context().route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin && url.pathname === "/__app-session" && request.method() === "POST") {
      const headers = request.headers();
      if (!headers.authorization?.startsWith("Bearer ") || (account && headers.authorization !== "Bearer " + account.token)) {
        return route.fulfill({status:401});
      }
      return route.fulfill({json: {role: account?.role ?? "teacher", expiresAt: Date.now() + 600000, publisher: false}});
    }
    if (![origin, local.origin].includes(url.origin) || url.pathname.startsWith("/api/") ||
        !["GET", "HEAD"].includes(request.method())) {
      return route.abort("blockedbyclient");
    }
    const target = new URL(local.origin);
    target.pathname = url.pathname;
    target.search = url.search;
    // Serve copied loopback bytes. A navigation may close its Playwright API response
    // while the intercepted browser request is still being fulfilled.
    const asset = await fetch(target, { method: request.method(), redirect: "error" });
    await route.fulfill({
      status: asset.status,
      contentType: asset.headers.get("content-type") ?? "application/octet-stream",
      body: Buffer.from(await asset.arrayBuffer()),
    });
  });
  return origin;
}
