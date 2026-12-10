import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import worker from "../../dist/_worker.js";
import { origin } from "./gate.mjs";

const files = JSON.parse(readFileSync(new URL("../../generated/asset-access.json", import.meta.url)));
const tenant = "jeongseongwon-lab";
const binding = "__Host-academy-app-id=review-principal";

function locate(label, audience, legacy = false) {
  const entry = Object.keys(files).find(path =>
    path.startsWith("/assets/" + label + "-") && path.includes("-legacy-") === legacy &&
    path.endsWith(".js") && files[path] === audience);
  assert.ok(entry, "Missing exact compiled " + label);
  return entry;
}

test("direct-upload worker serves the branded app only on its review host, including public, private and unknown files", async () => {
  const routes = JSON.parse(readFileSync(new URL("../../dist/_routes.json", import.meta.url)));
  assert.deepEqual(routes, { version: 1, include: ["/*"], exclude: [] });
  const modern = { staff: locate("AdminRouter", 2), student: locate("StudentRouter", 4) };
  const legacy = { staff: locate("AdminRouter", 2, true), student: locate("StudentRouter", 4, true) };
  const entry = Object.keys(files).find(path => path.startsWith("/assets/index-") && files[path] === 1 && path.endsWith(".js"));
  assert.ok(entry);
  const testTokens = new Map(["owner", "teacher", "student", "parent"].map(role => {
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 300, tag: role })).toString("base64url");
    return [role, "header." + payload + ".synthetic"];
  }));
  let identityRequests = 0;
  let canPublish = false;
  const env = {
    ACADEMY_APP_ASSET_SIGNING_KEY: randomBytes(32).toString("hex"),
    JSW_REVIEW_API: { async fetch(request) {
      assert.equal(request.headers.get("X-Tenant-Code"), tenant);
      if (request.url === origin + "/api/v1/landing-public/videos/capabilities/") {
        assert.equal(request.headers.get("Authorization"), "Bearer " + testTokens.get("owner"));
        return Response.json({ can_publish: canPublish });
      }
      assert.equal(request.url, origin + "/api/v1/core/me/");
      assert.equal(request.headers.get("cookie"), null);
      identityRequests++;
      const role = [...testTokens].find(([, token]) => request.headers.get("Authorization") === "Bearer " + token)?.[0];
      return role ? Response.json({ tenantRole: role }) : new Response(null, { status: 401 });
    } },
    ASSETS: { async fetch(request) {
      const path = new URL(request.url).pathname;
      if ([modern.staff, modern.student, legacy.staff, legacy.student].includes(path)) {
        assert.equal(request.headers.get("Cookie"), null);
        assert.equal(request.headers.get("Authorization"), null);
      }
      return new Response(request.method === "HEAD" ? null : readFileSync(new URL("../../dist" + path, import.meta.url)), {
        headers: { "Content-Type": "application/javascript" },
      });
    } },
  };
  const requestFile = (path, method = "GET", cookie = "") => worker.fetch(
    new Request(origin + path, { method, headers: { Cookie: cookie } }), env);
  const issue = (token, overrides = {}, options = env) => worker.fetch(new Request(origin + "/__app-session", {
    method: "POST", headers: {
      Origin: origin, Authorization: "Bearer " + token, "X-Tenant-Code": tenant, Cookie: binding, ...overrides,
    },
  }), options);
  assert.equal((await requestFile(entry)).status, 200);
  assert.match((await requestFile(entry)).headers.get("cache-control"), /public/);
  assert.equal((await requestFile("/assets/unknown.js")).status, 404);
  for (const host of ["https://academy-jsw-review.pages.dev", "https://preview.academy-jsw-review.pages.dev", "https://xn--oj4bo6fugp3an0c.com"]) {
    assert.equal((await worker.fetch(new Request(host + modern.staff), env)).status, 404);
  }
  for (const path of ["/api/v1/core/me/", "/review-media/fixture", "/media/fixture"])
    assert.equal((await requestFile(path)).status, 404);
  for (const path of [...Object.values(modern), ...Object.values(legacy)]) {
    assert.equal((await requestFile(path)).status, 403);
    assert.equal((await requestFile(path, "HEAD")).status, 403);
  }
  assert.equal((await issue("invalid", { "X-Tenant-Code": "other" })).status, 403);
  assert.equal((await issue("invalid", { Origin: "https://another.example" })).status, 403);
  assert.equal(identityRequests, 0);
  assert.equal((await issue("invalid")).status, 401);
  const owner = testTokens.get("owner");
  assert.equal((await issue(owner, {}, { ...env, JSW_REVIEW_API: undefined })).status, 503);
  assert.equal((await issue(owner, {}, { ...env, ACADEMY_APP_ASSET_SIGNING_KEY: undefined })).status, 503);
  for (const [role, token] of testTokens) {
    const grant = await issue(token);
    assert.equal(grant.status, 200);
    const { role: returned } = await grant.json();
    assert.equal(returned, role);
    const cookie = binding + "; " + grant.headers.getSetCookie()[0].split(";")[0];
    assert.equal((await requestFile(locate("DevAppRouter", 8), "GET", cookie)).status, 403);
    const staff = ["owner", "teacher"].includes(role);
    for (const pair of [modern, legacy]) {
      const own = staff ? pair.staff : pair.student;
      const other = staff ? pair.student : pair.staff;
      const response = await requestFile(own, "GET", cookie);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Cache-Control"), "private, no-store");
      assert.equal(await response.text(), readFileSync(new URL("../../dist" + own, import.meta.url), "utf8"));
      assert.equal((await requestFile(other, "HEAD", cookie)).status, 403);
      assert.equal((await requestFile(own, "GET", cookie.replace("review-principal", "logged-out"))).status, 403);
    }
  }
  for (canPublish of [false, true]) {
    const grant = await issue(owner, { "X-App-Publisher": "1" });
    assert.equal((await grant.json()).publisher, canPublish);
    const cookie = binding + "; " + grant.headers.getSetCookie()[0].split(";")[0];
    assert.equal((await requestFile(locate("VideoStudioPage", 16), "HEAD", cookie)).status, canPublish ? 200 : 403);
  }
});

test("the pre-upload browser adapter preserves real API and media routes and forwards identity only to the review host", async t => {
  const { installReviewPackage } = await import("./qa-adapter.mjs");
  const verify = t.mock.method(globalThis, "fetch", async request => {
    assert.equal(request.url, origin + "/api/v1/core/me/");
    assert.equal(request.headers.get("X-Tenant-Code"), tenant);
    return Response.json({ tenantRole: "teacher" });
  });
  let intercept;
  await installReviewPackage({ route(pattern, handler) {
    assert.equal(pattern, origin + "/**");
    intercept = handler;
  } }, "dist");
  const visit = (path, method = "GET", headers = {}) => intercept({
    request: () => ({ url: () => origin + path, method: () => method, allHeaders: async () => headers }),
    fallback: () => "pass",
    fulfill: response => response,
  });
  for (const path of ["/api/v1/token/", "/media/fixture", "/review-media/fixture"]) assert.equal(await visit(path), "pass");
  const login = await visit("/login/jeongseongwon-lab");
  assert.equal(login.status, 200);
  assert.match(login.body.toString(), /정성원영어/);
  const asset = locate("AdminRouter", 2);
  assert.equal((await visit(asset)).status, 403);
  assert.equal(verify.mock.calls.length, 0);
  const token = "a." + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 300 })).toString("base64url") + ".b";
  const issued = await visit("/__app-session", "POST", {
    Origin: origin, Authorization: "Bearer " + token, "X-Tenant-Code": tenant, Cookie: binding,
  });
  assert.equal(issued.status, 200);
  assert.equal(verify.mock.calls.length, 1);
  const cookie = binding + "; " + issued.headers["set-cookie"].split(";")[0];
  assert.equal((await visit(asset, "GET", { Cookie: cookie })).status, 200);
  assert.equal((await visit(locate("StudentRouter", 4), "GET", { Cookie: cookie })).status, 403);
});
