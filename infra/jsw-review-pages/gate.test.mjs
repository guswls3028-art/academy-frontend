import assert from "node:assert/strict";
import test from "node:test";
import { reviewPages } from "./gate.mjs";

const dev = "https://dev.xn--oj4bo6fugp3an0c.com";
const app = reviewPages({ fetch: () => new Response("asset", { headers: { "Content-Type": "text/javascript" } }) }, { "/assets/review.js": 1 });

test("serve the existing Pages application on the review host", async () => {
  const response = await app.fetch(new Request(dev + "/assets/review.js"), {});
  assert.equal(response.headers.get("Content-Type"), "text/javascript");
  assert.match(response.headers.get("X-Robots-Tag"), /noindex/);
  assert.equal(await response.text(), "asset");
});

test("keep project aliases and API or media misses out of the static application", async () => {
  for (const url of ["https://preview.example.pages.dev/", "https://xn--oj4bo6fugp3an0c.com/",
    dev + "/api/v1/core/me/", dev + "/media/a", dev + "/review-media/b"]) {
    assert.equal((await app.fetch(new Request(url))).status, 404);
  }
  assert.equal((await app.fetch(new Request(dev, { method: "POST" }))).status, 405);
  assert.match(await (await app.fetch(new Request(dev + "/robots.txt"))).text(), /Disallow: \//);
});

test("a stale packager cannot serve files without the review manifest", () => {
  assert.throws(() => reviewPages({}), /Missing review asset manifest/);
  assert.throws(() => reviewPages({}, {}), /Missing review asset manifest/);
});
