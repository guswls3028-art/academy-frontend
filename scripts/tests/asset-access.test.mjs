import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { assetAccess } from "../../edge/asset-access.mjs";
import { assetAuthority } from "../../edge/asset-authority.mjs";

const host = "https://school.example";
const manifest = {
  "/assets/public.js": 1,
  "/assets/work.js": 2,
  "/assets/workbookHangul.worker-a1example.js": 2,
  "/assets/schoolReportOcr.worker-a1example.js": 4,
  "/assets/pupil.css": 4,
  "/assets/shared.js": 6,
  "/assets/editor.js": 16,
  "/assets/console.js": 8,
};
const secret = randomBytes(32).toString("hex");
const token =
  "header." +
  Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 600 }),
  ).toString("base64url") +
  ".signature";
const bind = "__Host-academy-app-id=principal-1";
const base = {
  secret,
  tenantAllowed: async (h, t) => h === "school.example" && t === "school",
  identity: async () => Response.json({ tenantRole: "student" }),
  publisher: async () => false,
  asset: async (req) => {
    assert.equal(req.headers.get("Cookie"), null);
    return new Response(req.method === "HEAD" ? null : "screen", {
      headers: {
        "Content-Type": "application/javascript",
        "Cache-Control": "public, immutable",
      },
    });
  },
};
const fetchAsset = (path, cookie = "", options = base, method = "GET") =>
  assetAccess(
    new Request(host + path, { method, headers: { Cookie: cookie } }),
    manifest,
    options,
  );
const exchange = (options = base, headers = {}) =>
  assetAccess(
    new Request(host + "/__app-session", {
      method: "POST",
      headers: {
        Origin: host,
        Authorization: "Bearer " + token,
        "X-Tenant-Code": "school",
        Cookie: bind,
        ...headers,
      },
    }),
    manifest,
    options,
  );
test("Pages can exchange a grant without following redirects on any authority request", async (t) => {
  const authority = assetAuthority({ secret, asset: base.asset });
  const responses = new Map([
    ["/api/v1/core/og-meta/", { tenant_code: "school" }],
    ["/api/v1/core/me/", { tenantRole: "teacher" }],
    ["/api/v1/landing-public/videos/capabilities/", { can_publish: true }],
  ]);
  let redirectPath;
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const { pathname } = new URL(url);
    calls.push([pathname, init.redirect]);
    if (pathname === redirectPath) return Response.redirect("https://other.example/", 307);
    return Response.json(responses.get(pathname));
  });
  const headers = { "X-App-Publisher": "1" };
  const issued = await exchange(authority, headers);
  assert.equal(issued.status, 200);
  assert.equal((await issued.json()).publisher, true);
  assert.deepEqual(calls, [...responses.keys()].map((path) => [path, "manual"]));

  for (const path of responses.keys()) {
    redirectPath = path;
    const denied = await exchange(authority, headers);
    assert.equal(denied.status, path === "/api/v1/core/og-meta/" ? 403 : 503);
    assert.equal(denied.headers.has("Set-Cookie"), false);
  }
});

test("exact known filename requires the applicable signed grant, including HEAD", async () => {
  for (const filename of [
    "work.js",
    "pupil.css",
    "shared.js",
    "editor.js",
    "console.js",
  ])
    for (const method of ["GET", "HEAD"])
      assert.equal(
        (await fetchAsset("/assets/" + filename, bind, base, method)).status,
        403,
      );
  assert.equal(await fetchAsset("/assets/public.js"), null);
  assert.equal((await fetchAsset("/assets/retired.js")).status, 404);
  assert.equal((await fetchAsset("/%61ssets/work.js")).status, 404);
});
test("two roles can share common modules and cannot retrieve the other app, including after cache warmup", async () => {
  for (const [role, own, other] of [
    ["student", "pupil.css", "work.js"],
    ["teacher", "work.js", "pupil.css"],
    ["parent", "pupil.css", "work.js"],
  ]) {
    const r = await exchange({
      ...base,
      identity: async () => Response.json({ tenantRole: role }),
    });
    assert.equal(r.status, 200);
    const grant = r.headers.get("set-cookie").split(";")[0],
      cookie = bind + "; " + grant;
    for (const file of [own, "shared.js"]) {
      const asset = await fetchAsset("/assets/" + file, cookie);
      assert.equal(await asset.text(), "screen");
      assert.match(asset.headers.get("Cache-Control"), /no-store/);
    }
    for (const file of [other, "console.js", "editor.js"])
      assert.equal((await fetchAsset("/assets/" + file, cookie)).status, 403);
    assert.equal((await fetchAsset("/assets/" + own, grant)).status, 403);
    assert.equal(
      (
        await fetchAsset(
          "/assets/" + own,
          cookie.replace("principal-1", "principal-2"),
        )
      ).status,
      403,
    );
    assert.equal(
      (await fetchAsset("/assets/" + own, bind + "; " + grant.slice(0, -8)))
        .status,
      403,
    );
  }
});
test("membership, publisher authority and tenant are checked at the API before issue", async () => {
  assert.equal(
    (
      await exchange({
        ...base,
        identity: async () => new Response(null, { status: 401 }),
      })
    ).status,
    401,
  );
  assert.equal(
    (await exchange(base, { "X-Tenant-Code": "other" })).status,
    403,
  );
  assert.equal(
    (await exchange(base, { Origin: "https://other.example" })).status,
    403,
  );
  assert.equal((await exchange({ ...base, secret: undefined })).status, 503);
  const r = await exchange(
    { ...base, publisher: async () => true },
    { "X-App-Publisher": "1" },
  );
  const cookie = bind + "; " + r.headers.get("set-cookie").split(";")[0];
  assert.equal((await fetchAsset("/assets/editor.js", cookie)).status, 200);
  assert.equal((await fetchAsset("/assets/work.js", cookie)).status, 403);
});

test("grants expire, stay on their issuing host and cannot outlive the API token", async () => {
  const expires = Math.floor(Date.now() / 1000) + 7;
  const access = "head." + Buffer.from(JSON.stringify({exp: expires})).toString("base64url") + ".sig";
  const issued = await exchange(base, {Authorization: "Bearer " + access});
  assert.equal((await issued.json()).expiresAt, expires * 1000);
  const cookie = bind + "; " + issued.headers.get("Set-Cookie").split(";")[0];
  const wrongHost = new Request("https://other.example/assets/pupil.css", {headers:{Cookie:cookie}});
  assert.equal((await assetAccess(wrongHost, manifest, base)).status, 403);
  const now = Date.now;
  try {
    Date.now = () => expires * 1000;
    assert.equal((await fetchAsset("/assets/pupil.css", cookie)).status, 403);
  } finally { Date.now = now; }
});
test("delegated student support closes independently of the staff session", async () => {
  const normal = await exchange({...base, identity: async () => Response.json({tenantRole:"staff"})});
  const supportBind = "__Host-academy-support-id=support-window";
  const supportToken = "head." + Buffer.from(JSON.stringify({exp: Math.floor(Date.now()/1000)+70, support_session_id:"session"})).toString("base64url") + ".sig";
  const support = await exchange(base, {Authorization:"Bearer "+supportToken, Cookie:bind+"; "+supportBind});
  const grants = [bind, normal.headers.get("Set-Cookie").split(";")[0], support.headers.get("Set-Cookie").split(";")[0]].join("; ");
  assert.equal((await fetchAsset("/assets/pupil.css",grants+"; "+supportBind)).status,200);
  assert.equal((await fetchAsset("/assets/work.js",grants)).status,200);
  assert.equal((await fetchAsset("/assets/pupil.css",grants)).status,403);
});

test("preview waits for both private assets before checking session denial exactly once", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/quality-gate.yml", import.meta.url), "utf8").replaceAll("\r", "");
  const probe = workflow.match(/^          for ROLE_MASK in 2 4; do$[\s\S]*?(?=^          OMR=)/m)?.[0];
  assert.ok(probe);
  function run(first, second, session = "403", cookie = "", get = "405", getCookie = "") {
    return spawnSync("bash", ["-c", `
      set -euo pipefail
      PREVIEW_URL=https://preview.invalid
      trap 'if [[ -n "$SESSION_HEADERS" ]]; then rm -f -- "$SESSION_HEADERS"; fi' EXIT
      SESSION_HEADERS=""
      jq() { echo "/assets/$ROLE_MASK.js"; }
      sleep() { :; }
      curl() {
        if [[ "\${!#}" == "$PREVIEW_URL/__app-session" && " $* " == *" --request GET "* ]]; then
          [[ " $* " == *" Origin: $PREVIEW_URL "* && " $* " != *"Authorization:"* ]] || return 3
          echo "GET \${!#}" >&2
          echo "$GET_COOKIE" > "$SESSION_HEADERS"
          [[ "$GET" != timeout ]] || return 28
          if [[ "$GET" == delayed ]]; then
            if (( ATTEMPT == 1 )); then echo 404; else echo 405; fi
          else echo "$GET"; fi
          return
        fi
        echo "\${!#}" >&2
        if [[ "\${!#}" == "$PREVIEW_URL/__app-session" ]]; then
          [[ " $* " == *" --request POST "* ]] || return 3
          [[ "$SESSION" != timeout ]] || return 28
          echo "$COOKIE" > "$SESSION_HEADERS"
          echo "$SESSION"
        elif [[ "$ROLE_MASK" == 4 ]]; then echo "$SECOND"
        elif (( ATTEMPT == 1 )); then echo "$FIRST"
        else echo 403; fi
      }
      ${probe}
    `], { encoding: "utf8", env: { ...process.env, FIRST: first, SECOND: second, SESSION: session, COOKIE: cookie, GET: get, GET_COOKIE: getCookie } });
  }
  const role = mask => `https://preview.invalid/assets/${mask}.js\n`;
  const post = "https://preview.invalid/__app-session\n";
  const get = "GET " + post;
  const assets = role(2) + role(4);
  const ready = run("403", "403");
  assert.equal(ready.status, 0, ready.stderr);
  assert.equal(ready.stderr, assets + get + post);
  const delayed = run("404", "403");
  assert.equal(delayed.status, 0, delayed.stderr);
  assert.equal(delayed.stderr, role(2) + assets + get + post);
  const lateRoute = run("403", "403", "403", "", "delayed");
  assert.equal(lateRoute.status, 0, lateRoute.stderr);
  assert.equal(lateRoute.stderr, assets + get.repeat(2) + post);
  for (const code of ["404", "200", "302", "401", "403", "503", "timeout"]) {
    const rejected = run("403", "403", "403", "", code);
    assert.equal(rejected.status, code === "timeout" ? 28 : 1);
    assert.equal(rejected.stderr, assets + get.repeat(code === "404" ? 12 : 1));
  }
  for (const code of ["405", "delayed"]) {
    const leaked = run("403", "403", "403", "", code, "Set-Cookie: __Host-academy-app=unexpected");
    assert.equal(leaked.status, 1);
    assert.equal(leaked.stderr, assets + get);
  }
  for (const code of ["404", "200", "302", "401", "503", "timeout"]) {
    const rejected = run("403", "403", code);
    assert.equal(rejected.status, code === "timeout" ? 28 : 1);
    assert.equal(rejected.stderr, ready.stderr);
  }
  const granted = run("403", "403", "403", "Set-Cookie: __Host-academy-app=unexpected");
  assert.equal(granted.status, 1);
  assert.equal(granted.stderr, ready.stderr);
  const missing = run("403", "404");
  assert.equal(missing.status, 1);
  assert.equal(missing.stderr, role(2) + role(4).repeat(12));
  for (const code of ["200", "302", "401", "500", "000"]) {
    const unsafe = run(code, "403");
    assert.equal(unsafe.status, 1);
    assert.equal(unsafe.stderr, role(2));
  }
});

test("document readers receive WASM only for their intended role", async () => {
  const target = "/assets/workbookHangul.worker-a1example.js";
  for (const role of ["student", "teacher"]) {
    const response = await exchange({ ...base, identity: async () => Response.json({ tenantRole: role }) });
    const cookie = bind + "; " + response.headers.get("set-cookie").split(";")[0];
    const worker = await fetchAsset(target, cookie);
    assert.equal(worker.status, role === "teacher" ? 200 : 403);
    assert.equal(Boolean(worker.headers.get("Content-Security-Policy")?.includes("wasm-unsafe-eval")), role === "teacher");
    const reader = await fetchAsset("/assets/schoolReportOcr.worker-a1example.js", cookie);
    assert.equal(reader.status, role === "student" ? 200 : 403);
    assert.equal(Boolean(reader.headers.get("Content-Security-Policy")?.includes("wasm-unsafe-eval")), role === "student");
    const standard = await fetchAsset("/assets/work.js", cookie);
    assert.ok(!standard.headers.get("Content-Security-Policy")?.includes("wasm-unsafe-eval"));
  }
});
