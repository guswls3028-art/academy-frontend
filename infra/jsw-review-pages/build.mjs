import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { build } from "vite";
import { origin } from "./gate.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dist = path.join(root, "dist");
const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
assert.match(revision, /^[0-9a-f]{40}$/);
execFileSync(process.execPath, [process.env.npm_execpath, "run", "build"], {
  cwd: root, stdio: "inherit", env: {
    ...process.env, CF_PAGES_COMMIT_SHA: revision, GITHUB_SHA: revision,
    VITE_API_BASE_URL: origin, VITE_MEDIA_CDN_BASE: origin + "/media",
  },
});
assert.equal(JSON.parse(readFileSync(path.join(dist, "version.json"))).version, revision);
const manifest = JSON.parse(readFileSync(path.join(root, "generated/asset-access.json")));
const files = readdirSync(path.join(dist, "assets"), { recursive: true, withFileTypes: true })
  .filter(file => file.isFile())
  .map(file => "/" + path.relative(dist, path.join(file.parentPath, file.name)).split(path.sep).join("/"));
assert.deepEqual(Object.keys(manifest).sort(), files.sort());
for (const mask of [1, 2, 4]) assert.ok(Object.values(manifest).includes(mask), "Missing audience " + mask);

await build({
  configFile: false, root, publicDir: false, envDir: false,
  build: {
    outDir: dist, emptyOutDir: false, target: "es2022",
    lib: { entry: path.join(root, "infra/jsw-review-pages/worker.ts"), formats: ["es"], fileName: () => "_worker.js" },
  },
});
writeFileSync(path.join(dist, "_routes.json"), JSON.stringify({ version: 1, include: ["/*"], exclude: [] }) + "\n");
console.log("Packaged review", revision, files.length, "classified assets");
