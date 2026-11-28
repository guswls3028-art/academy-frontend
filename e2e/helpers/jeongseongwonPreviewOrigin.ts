import type { Page } from "@playwright/test";

const previewHost = "dev.xn--oj4bo6fugp3an0c.com";

/** Render the requested hostname in the browser using only a loopback frontend and mock APIs. */
export async function installPreviewOrigin(page: Page, base: string, hostname = previewHost) {
  const local = new URL(base);
  if (local.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(local.hostname)) {
    throw new Error("The preview mock requires an HTTP loopback frontend.");
  }
  const origin = hostname === local.host ? local.origin : `https://${hostname}`;
  await page.context().routeWebSocket("**/*", () => { /* Local render has no live socket backend. */ });
  await page.context().route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (![origin, local.origin].includes(url.origin) || url.pathname.startsWith("/api/") ||
        !["GET", "HEAD"].includes(request.method())) {
      return route.abort("blockedbyclient");
    }
    const target = new URL(local.origin);
    target.pathname = url.pathname;
    target.search = url.search;
    // The context owns these local responses and releases them when the test closes it.
    const asset = await page.request.get(target.href, { maxRedirects: 0, maxRetries: 2 });
    if (asset.status() >= 300 && asset.status() < 400) throw new Error("Unexpected local asset redirect");
    await route.fulfill({ response: asset });
  });
  return origin;
}
