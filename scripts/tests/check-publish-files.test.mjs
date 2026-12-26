import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { assetAccessPlugin } from "../asset-access.mjs";
import { checkPublishFiles } from "../check-publish-files.mjs";

function fixture(t) {
  const dist = mkdtempSync(join(tmpdir(), "academy-publish-"));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  const policy = {};
  function put(name, body = "", role) {
    const file = join(dist, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
    if (role) policy["/" + name] = role;
  }
  put("index.html", "<!doctype html>");
  put("assets/app.js", 'const label = "sourceMappingURL";', 1);
  return { dist, policy, put, check: () => checkPublishFiles(dist, policy) };
}

test("Vite rejects source maps before emitting any files", () => {
  for (const sourcemap of [true, "inline", "hidden"]) {
    assert.throws(() => assetAccessPlugin().configResolved({ build: { sourcemap } }), /Source maps disabled/);
  }
});

test("ship modern, legacy, worker, OCR, static guide and service worker files", (t) => {
  const { put, check } = fixture(t);
  put("assets/app-legacy.css", "/* sourceMappingURL is only a label */", 2);
  put("assets/pdf.worker-a1xy.mjs", "", 4);
  put("assets/kor.traineddata-a1a_5-.gz", "", 2);
  put("assets/decoder.wasm", "", 2);
  put("guide-media/demo/captions.vtt");
  put("feature-guides/20260101/intro.pdf");
  put("tenants/example/icon.png");
  put("licenses/library-LICENSE.txt");
  put("student-sw.js");
  assert.equal(check(), 11);
});

test("reject source files, maps, archives and unapproved public paths even outside assets", (t) => {
  for (const name of [
    "source.tsx", "config.json", "app.js.map", ".env.local", "guide-media/clip.MAP",
    "tenants/demo/.history/logo.png", "src/home.js", "old.zip", "licenses/code.txt",
    "promo/backup.js", "assets/app.js.map", "assets/bundle.js.gz", "assets/debug.ts",
  ]) {
    const { put, check } = fixture(t);
    put(name, "private-content", name.startsWith("assets/") ? 2 : undefined);
    assert.throws(check, (error) => /^Unexpected /.test(error.message) && !error.message.includes("private-content"));
  }
  const { put, check } = fixture(t);
  put("assets/extra.js");
  assert.throws(check, /Unexpected build asset/);
});

test("the last check also catches a missing file or an empty access table", (t) => {
  const { policy, check } = fixture(t);
  delete policy["/assets/app.js"];
  assert.throws(check, /Missing asset policy/);
  policy["/assets/app.js"] = 1;
  policy["/assets/gone.js"] = 2;
  assert.throws(check, /Missing build asset/);
});

test("reject inline maps, map links in copied files and Pages headers without logging the URL", (t) => {
  for (const [name, body] of [
    ["assets/app.js", "x();//# sourceMappingURL=data:application/json;base64,private"],
    ["assets/staff-legacy.css", "/*# sourceMappingURL=private */"],
    ["assets/pdf.mjs", "//@ sourceMappingURL=private"],
    ["sw.js", "//# sourceMappingURL=private"],
    ["index.html", "<script>\n//# sourceMappingURL=private\n</script>"],
    ["_headers", "/assets/*\n  X-SourceMap: private"],
    ["_headers", "/assets/*\n  SourceMap: private"],
    ["manifest.json", JSON.stringify({ version: 3, mappings: "", sourcesContent: ["private"] })],
    ["version.json", JSON.stringify({ version: 3, sections: [] })],
  ]) {
    const { put, check } = fixture(t);
    put(name, body, name.startsWith("assets/") ? 2 : undefined);
    assert.throws(check, (error) => /^Source map/.test(error.message) && !error.message.includes("private"));
  }
});

test("do not follow links in publish directories", (t) => {
  const { dist, check } = fixture(t);
  symlinkSync(join(dist, "assets"), join(dist, "promo"), "junction");
  assert.throws(check, /Non-regular publish file/);
});
