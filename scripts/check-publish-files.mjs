import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Pages publishes the whole dist tree, including public/ copies outside Vite's graph.
const rootFiles = new Set([
  "_headers", "_redirects", "_routes.json", "index.html", "version.json",
  "manifest.json", "dev-manifest.json", "student-manifest.json", "teacher-manifest.json",
  "sw.js", "student-sw.js", "teacher-sw.js", "pwa-navigation.js",
  "robots.txt", "sitemap.xml", "omr-default-logo.svg", "omr-sheet.html", "vite.svg",
]);
const publicMedia = new Map([
  ["feature-guides", /\.(?:jpg|webp|pdf)$/],
  ["guide-media", /\.(?:jpg|mp4|vtt)$/],
  ["licenses", /-(?:LICENSE|NOTICE)\.txt$/],
  ["promo", /\.(?:jpg|png|svg|webp)$/],
  ["teacher-icons", /\.svg$/],
  ["tenants", /\.(?:png|svg|webp)$/],
]);
const bundled = /^assets\/[^/]+\.(?:js|mjs|css|wasm|jpg|png|svg|pdf)$/;
// The only compressed output needed by the app is OCR language data.
const ocr = /^assets\/(?:eng|kor)\.traineddata-a1[\w-]+\.gz$/;
const mapDirective = /(?:\/\/|\/\*)[#@]\s*sourceMappingURL\s*=/i;

export function checkPublishFiles(dist, policy) {
  if (!lstatSync(dist).isDirectory()) throw new Error("Expected a dist directory");
  const pending = new Set(Object.keys(policy));
  if (!pending.size) throw new Error("Missing asset policy");
  let count = 0;

  function visit(prefix) {
    for (const entry of readdirSync(join(dist, prefix), { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (entry.name.startsWith(".") || entry.name.includes("\\")) {
        throw new Error("Unexpected publish path: " + name);
      }
      if (entry.isDirectory()) {
        visit(name + "/");
        continue;
      }
      if (!entry.isFile()) throw new Error("Non-regular publish file: " + name);

      if (name.startsWith("assets/")) {
        if (!(bundled.test(name) || ocr.test(name)) || !pending.delete("/" + name)) {
          throw new Error("Unexpected build asset: " + name);
        }
      } else if (!rootFiles.has(name) && !publicMedia.get(name.split("/")[0])?.test(name)) {
        throw new Error("Unexpected public file: " + name);
      }

      if (/\.(?:m?js|css|html|svg)$/.test(name) && mapDirective.test(readFileSync(join(dist, name), "utf8"))) {
        throw new Error("Source map directive in " + name);
      }
      if (name === "_headers" && /^\s*(?:x-)?sourcemap\s*:/im.test(readFileSync(join(dist, name), "utf8"))) {
        throw new Error("Source map header in _headers");
      }
      if (name.endsWith(".json")) {
        let data;
        try {
          data = JSON.parse(readFileSync(join(dist, name), "utf8"));
        } catch {
          throw new Error("Invalid publish JSON: " + name);
        }
        if (data?.version === 3 && ("mappings" in data || "sections" in data)) {
          throw new Error("Source map in " + name);
        }
      }
      count++;
    }
  }

  visit("");
  if (pending.size) throw new Error("Missing build asset: " + pending.values().next().value);
  return count;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const policy = JSON.parse(readFileSync("generated/asset-access.json", "utf8"));
  console.log("Checked publish files:", checkPublishFiles("dist", policy));
}
