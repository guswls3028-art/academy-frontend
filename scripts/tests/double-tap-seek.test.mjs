import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { createContext, SourceTextModule, SyntheticModule } from "node:vm";

const source = stripTypeScriptTypes(readFileSync(new URL(
  "../../src/app_student/domains/video/playback/player/gesture/useDoubleTapSeek.ts", import.meta.url,
), "utf8"));

async function mount(t, onSeek, allowSeek = true) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000 });
  const context = createContext({ Date, setTimeout, clearTimeout });
  const overlays = [];
  const singles = [];
  const cleanups = [];
  const hooks = {
    useState: (value) => [value, (next) => overlays.push(next)],
    useRef: (value) => ({ current: value }),
    useCallback: (value) => value,
    useEffect: (effect) => cleanups.push(effect()),
  };
  const module = new SourceTextModule(source, { context });
  await module.link((specifier) => {
    assert.equal(specifier, "react");
    return new SyntheticModule(Object.keys(hooks), function () {
      for (const [name, value] of Object.entries(hooks)) this.setExport(name, value);
    }, { context });
  });
  await module.evaluate();
  const player = module.namespace.useDoubleTapSeek({
    getRect: () => ({ left: 0, right: 100, width: 100 }),
    allowSeek,
    onSeek,
    onSingleTap: (zone) => singles.push(zone),
    shouldIgnorePointer: () => false,
  });
  function pointer(type, x) {
    player[type]({ pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: 20 });
  }
  function tap(x) { pointer("onPointerDown", x); pointer("onPointerUp", x); }
  return {
    overlays, singles, pointer, tap,
    tick: (ms) => t.mock.timers.tick(ms),
    unmount: () => cleanups.forEach((cleanup) => cleanup()),
  };
}

test("rewind and stacked taps show the total confirmed distance, including a partial last step", async (t) => {
  const requests = [];
  const h = await mount(t, (delta) => {
    requests.push(delta);
    return requests.length === 1 ? -10 : -3;
  });
  h.tap(20); h.tap(20);
  await Promise.resolve();
  h.tick(450);
  h.tap(20);
  await Promise.resolve();
  assert.deepEqual(requests, [-10, -10]);
  assert.deepEqual(h.overlays.map(({ side, delta }) => [side, delta]), [["left", 10], ["left", 13]]);
  h.tick(800);
  assert.equal(h.overlays.at(-1), null);
  h.tap(20); h.tap(20);
  assert.equal(requests.length, 2, "the 400 ms cooldown still applies");
  h.tick(400);
  h.tap(20); h.tap(20);
  assert.equal(requests.length, 3);
});

test("pending, zero and rejected grants produce no success feedback and allow another gesture", async (t) => {
  let finish;
  const requests = [];
  const h = await mount(t, (delta) => {
    requests.push(delta);
    if (requests.length === 1) return new Promise((resolve) => { finish = resolve; });
    if (requests.length === 2) return Promise.reject(new Error("grant denied"));
    return 4;
  });
  h.tap(80); h.tap(80);
  assert.equal(h.overlays.length, 0);
  finish(0);
  await new Promise(setImmediate);
  h.tap(80); h.tap(80);
  await new Promise(setImmediate);
  assert.equal(h.overlays.length, 0);
  h.tap(80); h.tap(80);
  await Promise.resolve();
  assert.deepEqual(requests, [10, 10, 10]);
  assert.deepEqual(h.overlays.map(({ side, delta }) => [side, delta]), [["right", 4]]);
});

test("a delayed approval cannot replace a newer gesture or display after unmount", async (t) => {
  const approvals = [];
  const h = await mount(t, () => new Promise((resolve) => approvals.push(resolve)));
  h.tap(80); h.tap(80);
  h.pointer("onPointerDown", 20);
  approvals[0](10);
  await new Promise(setImmediate);
  assert.equal(h.overlays.length, 0, "a stale result cannot interrupt a touch already in progress");
  h.pointer("onPointerUp", 20);
  h.tap(20);
  approvals[1](-8);
  await new Promise(setImmediate);
  assert.deepEqual(h.overlays.map(({ side, delta }) => [side, delta]), [["left", 8]]);
  h.tap(20);
  h.unmount();
  approvals[2](-2);
  await new Promise(setImmediate);
  h.tick(1_500);
  assert.equal(h.overlays.length, 1);
});

test("different zones remain separate taps, and dragging away and back or cancelling never seeks", async (t) => {
  const requests = [];
  const h = await mount(t, (delta) => { requests.push(delta); return delta; });
  h.tap(20); h.tap(80);
  h.tick(300);
  assert.deepEqual(h.singles, [0, 2]);
  h.pointer("onPointerDown", 20);
  h.pointer("onPointerMove", 47);
  h.pointer("onPointerMove", 20);
  h.pointer("onPointerUp", 20);
  h.pointer("onPointerDown", 20);
  h.pointer("onPointerCancel", 20);
  h.pointer("onPointerUp", 20);
  h.tap(20);
  h.tick(300);
  assert.deepEqual(h.singles, [0, 2, 0]);
  assert.deepEqual(requests, []);
});

test("blocked side double-taps and center double-taps keep the single-tap action", async (t) => {
  const h = await mount(t, () => assert.fail("seeking is blocked"), false);
  h.tap(20); h.tap(20);
  h.tap(50); h.tap(50);
  assert.deepEqual(h.singles, [0, 1]);
  assert.equal(h.overlays.filter(Boolean).length, 0);
});
