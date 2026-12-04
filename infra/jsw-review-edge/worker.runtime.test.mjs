import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const wrangler = process.env.PATH.split(delimiter).map(bin => resolve(bin, "../wrangler/package.json"))
  .find(file => existsSync(file) && JSON.parse(readFileSync(file, "utf8")).version === "4.93.1");
assert.ok(wrangler, "Run via npm exec --package=wrangler@4.93.1 as described in README.md");
const { Miniflare } = createRequire(wrangler)("miniflare");
const config = readFileSync(new URL("./wrangler.toml", import.meta.url), "utf8");
const [, compatibilityDate] = config.match(/^compatibility_date = "(\d{4}-\d{2}-\d{2})"$/m);

test("workerd accepts the deploy configuration and proxies authentication and a scoped media fragment", async () => {
  const site = "https://dev.xn--oj4bo6fugp3an0c.com";
  const origin = "https://origin-jsw-review.xn--oj4bo6fugp3an0c.com";
  const tenant = "jeongseongwon-lab";
  const token = "aa".repeat(32);
  const r2Host = "1".repeat(32) + ".r2.cloudflarestorage.com";
  const stream = "11111111-1111-4111-8111-111111111111";
  const media = stream + "/part.ts?tenant=" + tenant;
  const fragment = "/academy-development-jsw-review/tenants/12/video/hls/8/part.ts?X-Amz-Signature=synthetic";
  const visits = [];
  async function outboundService(request) {
    visits.push(request.url);
    if (request.url === origin + "/api/v1/token/") {
      assert.equal(request.method, "POST");
      assert.equal(request.headers.get("x-jsw-review-origin-token"), token);
      assert.equal(request.headers.get("authorization"), "Bearer synthetic");
      assert.equal(request.headers.get("x-tenant-code"), tenant);
      assert.deepEqual(await request.json(), { synthetic: true });
      return new Response('{"ok":true}', { status: 201, headers: { "content-type": "application/json",
        "set-cookie": "__Host-academy-review-session=demo; Path=/; Secure; HttpOnly" } });
    }
    if (request.url === origin + "/api/v1/media/review-stream/" + media) {
      assert.equal(request.headers.get("x-jsw-review-origin-token"), token);
      assert.equal(request.headers.get("authorization"), null);
      return new Response(null, { status: 302, headers: { location: "https://" + r2Host + fragment } });
    }
    assert.equal(request.url, "https://" + r2Host + fragment);
    assert.equal(request.method, "GET");
    assert.equal(request.headers.get("range"), "bytes=0-1");
    for (const name of ["x-jsw-review-origin-token", "cookie", "authorization"]) assert.equal(request.headers.get(name), null);
    return new Response("ab", { status: 206, headers: { "content-range": "bytes 0-1/3" } });
  }
  const runtime = new Miniflare({
    modules: true, compatibilityDate, scriptPath: fileURLToPath(new URL("./dist/worker.js", import.meta.url)),
    bindings: { JSW_ORIGIN_TOKEN: token, JSW_R2_HOST: r2Host }, outboundService, cf: false,
  });
  try {
    const login = await runtime.dispatchFetch(site + "/api/v1/token/", {
      method: "POST", body: '{"synthetic":true}', headers: { authorization: "Bearer synthetic",
        "x-jsw-review-origin-token": "forged", "content-type": "application/json" },
    });
    assert.equal(login.status, 201);
    assert.deepEqual(await login.json(), { ok: true });
    assert.match(login.headers.get("Set-Cookie"), /__Host-academy-review-session=demo/);
    const video = await runtime.dispatchFetch(site + "/review-media/" + media, { headers: { Range: "bytes=0-1" } });
    assert.equal(video.status, 206);
    assert.equal(video.headers.get("Content-Range"), "bytes 0-1/3");
    assert.equal(await video.text(), "ab");
    assert.equal((await runtime.dispatchFetch("https://unregistered.invalid/api/v1/token/")).status, 404);
    assert.equal(visits.length, 3);
  } finally {
    await runtime.dispose();
  }
});
