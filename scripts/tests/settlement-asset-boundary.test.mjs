import assert from "node:assert/strict";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { settlementAssetBoundary } from "../asset-release-boundary.mjs";

async function listen(t, handler) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return "http://127.0.0.1:" + server.address().port;
}

test("settlement preview issues an artifact grant only for its verified Django fixture actor", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "settlement-preview-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dist = join(root, "dist");
  const work = "/assets/staff.js", dev = "/assets/dev.js";
  await mkdir(join(dist, "assets"), { recursive: true });
  await mkdir(join(root, "generated"));
  await cp(new URL("../../edge/", import.meta.url), join(root, "edge"), { recursive: true });
  await writeFile(join(root, "generated/asset-access.json"), JSON.stringify({ [work]: 2, [dev]: 8 }));
  await writeFile(join(dist, work), "workspace");
  await writeFile(join(dist, dev), "console");
  const tenant = "qa-ymath-realuse-bank-0123456789-none";
  const token = "fixture." + Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 300 })).toString("base64url") + ".signed";
  let user = { id: 8, tenantRole: "owner", is_superuser: false };
  const api = await listen(t, (req, res) => {
    if (req.url !== "/api/v1/core/me/" || req.headers["x-tenant-code"] !== tenant ||
        req.headers.authorization !== "Bearer " + token) return res.writeHead(401).end();
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(user));
  });
  const actors = new Map();
  await assert.rejects(settlementAssetBoundary(dist, "https://example.org", actors), /Invalid settlement/);
  const protect = await settlementAssetBoundary(dist, api, actors);
  const origin = await listen(t, async (req, res) => {
    if (!(await protect(req, res))) res.writeHead(404).end();
  });
  const binding = "academy-app-id=fixture-session";
  const issue = (overrides) => fetch(origin + "/__app-session", {
    method: "POST",
    headers: { Origin: origin, Authorization: "Bearer " + token, "X-Tenant-Code": tenant, Cookie: binding, ...overrides },
  });
  assert.equal((await fetch(origin + work)).status, 403);
  assert.equal((await issue()).status, 403);
  actors.set(tenant, 8);
  assert.equal((await issue({ Authorization: "Bearer other" })).status, 401);
  assert.equal((await issue({ "X-Tenant-Code": "9999" })).status, 403);
  for (const candidate of [
    { id: 9, tenantRole: "owner", is_superuser: false },
    { id: 8, tenantRole: "student", is_superuser: false },
    { id: 8, tenantRole: "owner", is_superuser: true },
  ]) {
    user = candidate;
    assert.equal((await issue()).status, 403);
  }
  user = { id: 8, tenantRole: "owner", is_superuser: false };
  const granted = await issue();
  assert.equal(granted.status, 200);
  const cookie = binding + "; " + granted.headers.getSetCookie()[0].split(";")[0];
  const served = await fetch(origin + work, { headers: { Cookie: cookie } });
  assert.equal(served.status, 200);
  assert.equal(served.headers.get("cache-control"), "private, no-store");
  assert.equal(await served.text(), "workspace");
  assert.equal((await fetch(origin + dev, { headers: { Cookie: cookie } })).status, 403);
});
