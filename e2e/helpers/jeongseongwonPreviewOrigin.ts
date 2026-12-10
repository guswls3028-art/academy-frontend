import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Page } from "@playwright/test";

const previewHost = "dev.xn--oj4bo6fugp3an0c.com";

/** Render the requested hostname in the browser using only a loopback frontend and mock APIs. */
export async function installPreviewOrigin(page: Page, base: string, hostname = previewHost, account?: { token: string; role: "teacher" | "student" }) {
  const local = new URL(base);
  if (local.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(local.hostname)) {
    throw new Error("The preview mock requires an HTTP loopback frontend.");
  }
  const origin = hostname === local.host ? local.origin : `https://${hostname}`;
  await page.context().routeWebSocket("**/*", () => { /* Local render has no live socket backend. */ });
  const packaged = process.env.JSW_PACKAGED_REVIEW === "1" && hostname === previewHost;
  if (packaged && !account) throw new Error("A verified fixture identity is required for the packaged review");
  const worker = packaged ? (await import(pathToFileURL(resolve("dist/_worker.js")).href)).default : null;
  const env = worker && {
    ACADEMY_APP_ASSET_SIGNING_KEY: randomBytes(32).toString("hex"),
    JSW_REVIEW_API: { fetch: (request: Request) => {
      if (request.url !== origin + "/api/v1/core/me/" || request.headers.get("X-Tenant-Code") !== "jeongseongwon-lab" ||
          request.headers.get("Authorization") !== "Bearer " + account!.token) return new Response(null, { status: 401 });
      return Response.json({ tenantRole: account!.role });
    } },
    ASSETS: { fetch: (request: Request) => {
      const url = new URL(request.url);
      return fetch(local.origin + url.pathname + url.search, { method: request.method, redirect: "error" });
    } },
  };
  await page.context().route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (worker && url.origin === origin && !url.pathname.startsWith("/api/")) {
      const response = await worker.fetch(new Request(request.url(), {
        method: request.method(), headers: await request.allHeaders(),
      }), env);
      const headers = Object.fromEntries(response.headers);
      // The loopback preview may compress static bytes. Node fetch decodes its body.
      delete headers["content-encoding"];
      delete headers["content-length"];
      return route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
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
