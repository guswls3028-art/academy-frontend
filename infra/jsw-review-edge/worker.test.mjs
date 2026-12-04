import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import edge from "./dist/worker.js";

const site = "https://dev.xn--oj4bo6fugp3an0c.com";
const origin = "https://origin-jsw-review.xn--oj4bo6fugp3an0c.com";
const tenant = "jeongseongwon-lab";
const serviceHeader = "X-Jsw-Review-Origin-Token";
const env = { JSW_ORIGIN_TOKEN: "0123456789abcdef".repeat(4), JSW_R2_HOST: "1".repeat(32) + ".r2.cloudflarestorage.com" };
const stream = "11111111-1111-4111-8111-111111111111";
const fragment = "/academy-development-jsw-review/tenants/12/video/hls/8/part.ts";
const fragmentUrl = "https://" + env.JSW_R2_HOST + fragment + "?X-Amz-Signature=synthetic";
const mediaPath = (asset) => "/review-media/" + stream + "/" + asset + "?tenant=" + tenant;
const call = (path, init, bindings = env) => edge.fetch(new Request(new URL(path, site), init), bindings);

function upstream(t, handler) {
  return t.mock.method(globalThis, "fetch", (url, init) => handler(new Request(url, { ...init, duplex: "half" })));
}

test("only the review API and review-media routes are published, without public previews", async () => {
  const config = await readFile(new URL("./wrangler.toml", import.meta.url), "utf8");
  assert.match(config, /^workers_dev = false$/m);
  assert.match(config, /^preview_urls = false$/m);
  assert.deepEqual([...config.matchAll(/^pattern = "(.*)"/gm)].map(match => match[1]), [
    new URL(site).hostname + "/api/*", new URL(site).hostname + "/review-media/*",
  ]);
});

test("forwards multipart data, JWT and review cookies to the fixed origin and filters response cookies", async t => {
  const body = new FormData();
  body.append("file", new Blob([new Uint8Array([0, 17, 222])], { type: "image/png" }), "synthetic.png");
  const session = "__Host-academy-review-session=value";
  const csrf = "__Host-academy-review-csrf=csrf";
  const cookieHeaders = [session + "; Path=/; Secure; HttpOnly; SameSite=Lax", csrf + "; Path=/; Secure; SameSite=Lax"];
  const mock = upstream(t, async request => {
    assert.equal(request.url, origin + "/api/v1/homework/?tenant_id=12");
    assert.equal(request.method, "POST");
    assert.equal(request.redirect, "manual");
    assert.equal(request.cache, "no-store");
    assert.equal(request.headers.get(serviceHeader), env.JSW_ORIGIN_TOKEN);
    assert.equal(request.headers.get("Authorization"), "Bearer synthetic");
    assert.equal(request.headers.get("Cookie"), session + "; " + csrf);
    assert.equal(request.headers.get("Origin"), site);
    assert.equal(request.headers.get("Referer"), site + "/");
    assert.equal(request.headers.get("X-Tenant-Code"), tenant);
    assert.equal(request.headers.get("X-CSRFToken"), "csrf");
    for (const name of ["Host", "Forwarded", "X-Forwarded-Proto", "X-Forwarded-Host", "X-Forwarded-For", "CF-Access-Client-Secret"]) {
      assert.equal(request.headers.get(name), null, name);
    }
    const form = await request.formData();
    assert.deepEqual(new Uint8Array(await form.get("file").arrayBuffer()), new Uint8Array([0, 17, 222]));
    const headers = new Headers({ "Content-Type": "application/json", ETag: '"v1"', [serviceHeader]: "private", Server: "internal" });
    for (const cookie of [...cookieHeaders, session + "; Secure; Path=/; Domain =example.test",
      session + "; Secure; Path=/; Path=/other", csrf + "; Path=/", "shared=value; Secure; Path=/"]) headers.append("Set-Cookie", cookie);
    return new Response('{"saved":true}', { status: 201, headers });
  });
  const response = await call("/api/v1/homework/?tenant_id=12", { method: "POST", body, headers: {
    Origin: site, Referer: site + "/admin/?private=value", "X-CSRFToken": "csrf", Authorization: "Bearer synthetic",
    Cookie: session + "; shared=private; " + csrf, Host: "other.test", Forwarded: "for=forged",
    "X-Forwarded-Host": "other.test", "X-Forwarded-Proto": "http", "X-Forwarded-For": "127.0.0.1",
    "CF-Access-Client-Secret": "forged", [serviceHeader]: "forged",
  } });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { saved: true });
  assert.equal(mock.mock.callCount(), 1);
  assert.deepEqual(response.headers.getSetCookie(), cookieHeaders);
  assert.equal(response.headers.get("ETag"), '"v1"');
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  for (const name of [serviceHeader, "Server", "Access-Control-Allow-Origin"]) assert.equal(response.headers.get(name), null);
});

test("rejects unregistered origins, disabled namespaces, conflicting tenant and cross-site requests before network I/O", async t => {
  const mock = upstream(t, () => new Response("unexpected"));
  for (const path of ["https://xn--oj4bo6fugp3an0c.com/api/v1/core/program/", "https://example.pages.dev/api/v1/",
    "https://test.workers.dev/api/v1/", origin + "/api/v1/", site.replace("https:", "http:") + "/api/v1/",
    "/admin", "/media/tenants/12/video/hls/8/index.m3u8", "/api/legacy", "/api/v1/internal/test/", "/api/v1/billing/",
    "/api/v1/core/dev/", "/api/v1/core/tenants/", "/api/v1/%62illing/", "/api/v1/%252fadmin/", "/api/v1/a%2Fb/",
    "/api/v1//internal", "/api/v1/test/?tenant_id=12&tenant_id=13", "/api/v1/test/?tenant_code=other"]) {
    assert.equal((await call(path)).status, 404, path);
  }
  assert.equal((await call("/api/v1/test/", { headers: { "X-Tenant-Code": "other" } })).status, 404);
  for (const headers of [{ Origin: "https://other.test" }, { Referer: "https://other.test/path" }, { Origin: "null" }]) {
    assert.equal((await call("/api/v1/test/", { headers })).status, 403);
  }
  for (const value of ["", "too-short", "x".repeat(64)]) {
    assert.equal((await call("/api/v1/test/", {}, { ...env, JSW_ORIGIN_TOKEN: value })).status, 503);
  }
  assert.equal((await call(mediaPath("index.m3u8"), {}, { ...env, JSW_R2_HOST: "example.test" })).status, 503);
  assert.equal(mock.mock.callCount(), 0);
});

test("allows only redirects to reviewed API paths and preserves separate host-only cookie removals", async t => {
  let location = origin + "/api/v1/login/next/?a=1";
  const clear = "__Host-academy-review-session=; Max-Age=0; Path=/; Secure; HttpOnly";
  const mock = upstream(t, () => new Response("internal redirect", {
    status: 307, headers: { Location: location, "Content-Length": "17", "Set-Cookie": clear },
  }));
  let response = await call("/api/v1/login/");
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("Location"), site + "/api/v1/login/next/?a=1");
  assert.deepEqual(response.headers.getSetCookie(), [clear]);
  assert.equal(response.headers.get("Content-Length"), null);
  assert.equal(await response.text(), "");
  const denied = ["https://example.test/path", "//example.test/path", "/admin/",
    "/api/v1/core/dev/", "/api/v1/test/?tenant_id=13", "https://user@" + new URL(origin).host + "/api/v1/"];
  for (location of denied) {
    response = await call("/api/v1/login/");
    assert.equal(response.status, 502, location);
    assert.equal(response.headers.get("Location"), null);
    assert.deepEqual(response.headers.getSetCookie(), []);
    assert.equal(await response.text(), "");
  }
  assert.equal(mock.mock.callCount(), 1 + denied.length);
});

test("retains Django errors and empty responses but suppresses proxy HTML and connection failures", async t => {
  let reply = () => new Response('{"detail":"denied"}', { status: 403, headers: { "Content-Type": "application/json" } });
  upstream(t, () => reply());
  let response = await call("/api/v1/protected/");
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { detail: "denied" });
  for (const mime of ["text/html; charset=utf-8", "application/xhtml+xml"]) {
    reply = () => new Response("internal HTML", { headers: { "Content-Type": mime } });
    response = await call("/api/v1/protected/");
    assert.equal(response.status, 502);
    assert.equal(await response.text(), "");
  }
  reply = () => { throw new Error("upstream failed"); };
  assert.equal((await call("/api/v1/protected/")).status, 502);
  for (const status of [204, 304]) {
    reply = () => new Response(null, { status });
    assert.equal((await call("/api/v1/protected/")).status, status);
  }
  reply = () => new Response('{"online":true}');
  response = await call("/api/v1/protected/", { method: "HEAD" });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "");
});

test("review playlist admission uses the isolated origin, without forwarding browser credentials", async t => {
  let mime = "application/vnd.apple.mpegurl";
  const mock = upstream(t, request => {
    assert.equal(request.url, origin + "/api/v1/media/review-stream/" + stream + "/index.m3u8?tenant=" + tenant);
    assert.equal(request.headers.get(serviceHeader), env.JSW_ORIGIN_TOKEN);
    assert.equal(request.headers.get("Authorization"), null);
    assert.equal(request.headers.get("Cookie"), null);
    return new Response("#EXTM3U", { headers: { "Content-Type": mime } });
  });
  const response = await call(mediaPath("index.m3u8"), { headers: { Authorization: "Bearer synthetic", Cookie: "__Host-academy-review-session=value" } });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "#EXTM3U");
  mime = "text/html";
  assert.equal((await call(mediaPath("index.m3u8"))).status, 502);
  assert.equal(mock.mock.callCount(), 2);
});

test("only admitted signed fragments from the pinned R2 account and tenant stream to the browser", async t => {
  let signed = fragmentUrl;
  let storageStatus = 206;
  let reads = 0;
  upstream(t, request => {
    if (new URL(request.url).origin === origin) {
      assert.equal(request.headers.get(serviceHeader), env.JSW_ORIGIN_TOKEN);
      return new Response(null, { status: 302, headers: { Location: signed } });
    }
    reads++;
    assert.equal(request.url, fragmentUrl);
    assert.equal(request.method, "GET");
    assert.equal(request.redirect, "manual");
    assert.deepEqual([...request.headers], [["range", "bytes=0-1"]]);
    return new Response(new Uint8Array([1, 2]), { status: storageStatus, headers: {
      "Content-Range": "bytes 0-1/3", "Content-Type": "video/mp2t", Location: "https://unexpected.test/",
    } });
  });
  const get = () => call(mediaPath("part.ts"), { headers: { Range: "bytes=0-1", Authorization: "Bearer synthetic", [serviceHeader]: "forged" } });
  const response = await get();
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("Content-Range"), "bytes 0-1/3");
  assert.equal(response.headers.get("Location"), null);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array([1, 2]));
  for (signed of [fragmentUrl.replace(env.JSW_R2_HOST, "2".repeat(32) + ".r2.cloudflarestorage.com"),
    fragmentUrl.replace("academy-development-jsw-review", "unrelated-bucket"), fragmentUrl.replace("/12/", "/13/"),
    fragmentUrl.split("?")[0], fragmentUrl.replace("https:", "http:")]) assert.equal((await get()).status, 502, signed);
  assert.equal(reads, 1);
  signed = fragmentUrl;
  storageStatus = 302;
  assert.equal((await get()).status, 502);
  assert.equal(reads, 2);
});
