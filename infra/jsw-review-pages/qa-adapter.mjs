import { randomBytes } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const origin = "https://dev.xn--oj4bo6fugp3an0c.com";
const methods = new Set(["GET", "HEAD"]);
const types = {
  ".js": "application/javascript", ".mjs": "application/javascript", ".css": "text/css",
  ".html": "text/html; charset=utf-8", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".avif": "image/avif",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".wasm": "application/wasm",
  ".pdf": "application/pdf", ".mp4": "video/mp4", ".txt": "text/plain",
};

function staticResponse(directory, request) {
  const url = new URL(request.url);
  if (!methods.has(request.method) || url.origin !== origin) return new Response(null, { status: 404 });
  const pathname = decodeURIComponent(url.pathname);
  const file = path.resolve(directory, "." + pathname);
  if (!file.startsWith(directory + path.sep) || /^\/_/.test(pathname) ||
      !statSync(file, { throwIfNoEntry: false })?.isFile()) return new Response(null, { status: 404 });
  return new Response(request.method === "HEAD" ? null : readFileSync(file), {
    headers: { "Content-Type": types[path.extname(file).toLowerCase()] || "application/octet-stream" },
  });
}

// The caller verifies the upload fingerprint and creates a fresh context with serviceWorkers: "block".
export async function installReviewPackage(context, distDirectory) {
  const directory = realpathSync(distDirectory);
  const worker = (await import(pathToFileURL(path.join(directory, "_worker.js")).href)).default;
  const env = {
    ACADEMY_APP_ASSET_SIGNING_KEY: randomBytes(32).toString("hex"),
    ASSETS: { fetch: request => staticResponse(directory, request) },
    JSW_REVIEW_API: { fetch(request) {
      const url = new URL(request.url);
      if (url.origin !== origin || request.method !== "GET" || url.search ||
          !["/api/v1/core/me/", "/api/v1/landing-public/videos/capabilities/"].includes(url.pathname) ||
          request.headers.get("X-Tenant-Code") !== "jeongseongwon-lab") return new Response(null, { status: 403 });
      return fetch(request, { redirect: "error", cache: "no-store" });
    } },
  };
  await context.route(origin + "/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || /^\/(api|media|review-media)(\/|$)/.test(url.pathname)) return route.fallback();
    const response = await worker.fetch(new Request(url, {
      method: request.method(), headers: await request.allHeaders(),
    }), env);
    return route.fulfill({
      status: response.status, headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
}
