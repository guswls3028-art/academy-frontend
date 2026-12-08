import assert from 'node:assert/strict';
import test from 'node:test';
import { harness, settle } from './helpers/playback-lifecycle-harness.mjs';

test('Hls.js media errors allow engine recovery, then surface persistent failures once at the saved position', () => {
  const h = harness();
  const failures = [];
  const saved = [];
  const ctrl = h.controller('hls', 'student-fixture', {
    reviewStream: 'synthetic-review', policy: { monitoring_enabled: false },
    onFatal: (message) => failures.push(message), onLeaveProgress: (progress) => saved.push(progress),
  });
  const el = ctrl.el = Object.assign(new EventTarget(), {
    currentTime: 0, duration: 120, playbackRate: 1, paused: false, readyState: 4,
    HAVE_FUTURE_DATA: 3, error: null, getAttribute() { return null; },
  });
  ctrl.hls = { loadSource() {}, destroy() {} };
  ctrl.bindVideoEvents();
  el.dispatchEvent(new Event('loadedmetadata'));
  el.dispatchEvent(new Event('play'));
  el.currentTime = 45;
  el.dispatchEvent(new Event('timeupdate'));
  const mediaError = () => {
    el.error = { code: 3, message: 'Synthetic decoder error' };
    el.dispatchEvent(new Event('error'));
  };
  mediaError();
  assert.equal(ctrl.getState().buffering, true, 'review accounting stops even without a waiting event');
  h.advance(4_000);
  el.error = null;
  el.currentTime = 46;
  el.dispatchEvent(new Event('timeupdate'));
  h.advance(6_000); h.fireDueTimers();
  assert.deepEqual(failures, []);
  assert.equal(ctrl.getState().buffering, false);

  mediaError();
  el.currentTime = 0; el.duration = NaN; el.paused = true;
  h.advance(8_000); h.fireDueTimers();
  mediaError();
  h.advance(1_000); h.fireDueTimers();
  ctrl.setSource('https://unit.invalid/renewed.m3u8');
  assert.deepEqual(failures, []);
  h.advance(1_000); h.fireDueTimers();
  assert.match(failures[0] ?? '', /다시 시도/);
  assert.equal(saved.at(-1)?.last_position, 46);
  ctrl.dispose();
  mediaError();
  h.advance(20_000); h.fireDueTimers();
  assert.equal(failures.length, 1);
  assert.equal(saved.length, 1);
});

test('a definitive Hls.js response takes precedence over the pending media error', () => {
  const h = harness();
  const failures = [];
  const ctrl = h.controller('hls', 'student-fixture', {
    reviewStream: 'synthetic-review', policy: { monitoring_enabled: false },
    onFatal: (message) => failures.push(message),
  });
  const callbacks = new Map();
  class Engine {
    static Events = { ERROR: 'error', MANIFEST_PARSED: 'manifest', FRAG_BUFFERED: 'buffer', LEVEL_SWITCHED: 'level' };
    static ErrorTypes = { NETWORK_ERROR: 'network', MEDIA_ERROR: 'media' };
    on(event, handler) { callbacks.set(event, handler); }
    loadSource() {}
    attachMedia() {}
    destroy() {}
  }
  const el = ctrl.el = Object.assign(new EventTarget(), { error: { code: 3 }, getAttribute() { return null; } });
  ctrl.attachHls(Engine, el, 'https://unit.invalid/master.m3u8');
  ctrl.bindVideoEvents();
  el.dispatchEvent(new Event('error'));
  h.advance(3_000);
  callbacks.get('error')('error', { type: 'network', fatal: true, response: { code: 403 } });
  h.advance(20_000); h.fireDueTimers();
  assert.deepEqual(failures, ['영상 서비스 인증에 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.']);
});

test('native HLS seeking notifications cannot postpone recovery while the playhead is stuck', async () => {
  const h = harness();
  const errors = [];
  const loaded = [];
  const playUrl = 'https://unit.invalid/master.m3u8';
  const controller = h.controller('hls', 'student-fixture', {
    playUrl, policy: { monitoring_enabled: false, allow_seek: true },
    onFatal: (error) => errors.push(error),
  });
  const el = Object.assign(new EventTarget(), {
    currentTime: 45, duration: 600, readyState: 4, HAVE_FUTURE_DATA: 3,
    paused: true, seeking: false, playbackRate: 1, volume: 0.5, muted: false, error: null,
    canPlayType: () => 'probably',
    async play() { this.paused = false; this.dispatchEvent(new Event('play')); },
    pause() { this.paused = true; },
    getAttribute() { return this.src ?? null; },
    removeAttribute() { this.src = null; },
    load() { loaded.push(this.src); },
  });
  await controller.attach(el);
  el.dispatchEvent(new Event('loadedmetadata'));
  await el.play();
  h.sampleIntervals(1_000);
  for (let sample = 1; sample <= 11; sample++) {
    h.advance(1_000);
    el.seeking = true;
    el.currentTime = sample % 2 ? 45.25 : 45;
    el.dispatchEvent(new Event('seeking'));
    el.seeking = false;
    h.sampleIntervals(1_000);
  }
  assert.deepEqual(loaded, [playUrl], 'seeking and playhead jitter still allow one source reload');
  assert.deepEqual(errors, []);
  el.seeking = false;
  el.dispatchEvent(new Event('loadedmetadata'));
  h.sampleIntervals(1_000);
  el.currentTime = 46;
  el.dispatchEvent(new Event('timeupdate'));
  h.advance(1_000);
  h.sampleIntervals(1_000);
  assert.equal(el.paused, false);
  assert.equal(controller.getState().reconnecting, false);
  controller.dispose();
});

test('a native seeking notification at the allowed position does not seek again', async () => {
  const h = harness();
  const controller = h.controller('hls', 'student-fixture', {
    playUrl: 'https://unit.invalid/master.m3u8',
    policy: { monitoring_enabled: false, allow_seek: false, seek: { mode: 'blocked' } },
  });
  let position = 43;
  const seeks = [];
  const el = Object.assign(new EventTarget(), {
    duration: 600, paused: true, playbackRate: 1, error: null,
    canPlayType: () => 'probably', pause() {},
    getAttribute() { return this.src ?? null; },
    removeAttribute() { this.src = null; },
    load() {},
  });
  Object.defineProperty(el, 'currentTime', {
    get: () => position,
    set: (value) => { seeks.push(value); position = value; },
  });
  await controller.attach(el);
  el.dispatchEvent(new Event('timeupdate'));
  el.dispatchEvent(new Event('seeking'));
  assert.deepEqual(seeks, []);
  position = 55;
  el.dispatchEvent(new Event('seeking'));
  el.dispatchEvent(new Event('seeking'));
  assert.deepEqual(seeks, [43], 'the disallowed jump is still corrected once');
  controller.dispose();
});

test('native HLS restores playback after a network error and saves the resumed position', async () => {
  const h = harness();
  const saved = [];
  const errors = [];
  const controller = h.controller('hls', 'student-fixture', {
    playUrl: 'https://unit.invalid/master.m3u8', policy: { monitoring_enabled: false },
    onFatal: (error) => errors.push(error), onLeaveProgress: (progress) => saved.push(progress),
  });
  let loads = 0;
  const el = Object.assign(new EventTarget(), {
    currentTime: 0, duration: 600, readyState: 4, HAVE_FUTURE_DATA: 3,
    paused: true, playbackRate: 1, volume: 0.5, muted: false, error: null,
    canPlayType: () => 'probably',
    async play() { this.paused = false; this.dispatchEvent(new Event('play')); },
    pause() { this.paused = true; },
    getAttribute() { return this.src ?? null; },
    removeAttribute() { this.src = null; },
    load() { if (this.src) loads++; this.currentTime = 0; this.error = null; },
  });
  await controller.attach(el);
  el.dispatchEvent(new Event('loadedmetadata'));
  await el.play();
  el.currentTime = 123;
  el.dispatchEvent(new Event('timeupdate'));
  el.error = { code: 2 };
  el.paused = true;
  el.dispatchEvent(new Event('error'));
  assert.equal(loads, 1);
  assert.equal(controller.getState().reconnecting, true);
  assert.deepEqual(errors, []);

  el.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(el.currentTime, 123);
  assert.equal(el.paused, false);
  el.currentTime = 124;
  el.dispatchEvent(new Event('timeupdate'));
  h.fireTimers();
  assert.equal(controller.getState().reconnecting, false);
  assert.deepEqual(errors, []);

  el.error = { code: 2 };
  el.dispatchEvent(new Event('error'));
  h.fireTimers();
  assert.equal(loads, 2, 'a second source load is not attempted when the retry itself stalls');
  assert.equal(errors.length, 1);
  assert.equal(el.src, null, 'a failed native source is released before the error UI unmounts it');
  assert.equal(el.currentTime, 0, 'source release resets the native media element');
  controller.setSource('https://unit.invalid/late-renewal.m3u8');
  assert.equal(el.src, null, 'a late renewal cannot restart a terminal player');
  controller.dispose();
  assert.equal(saved.at(-1)?.last_position, 124);
});

test('a late HLS import failure cannot reinitialize a disposed player', async () => {
  const h = harness();
  const controller = h.controller('hls', 'student-fixture', {
    playUrl: 'https://unit.invalid/master.m3u8', policy: { monitoring_enabled: false },
  });
  const el = Object.assign(new EventTarget(), {
    src: null, currentTime: 0, duration: NaN, canPlayType: () => '',
    pause() {}, load() {},
    getAttribute() { return this.src; },
    removeAttribute() { this.src = null; },
  });

  // The harness rejects its unmocked hls.js import on the next microtask.
  const attaching = controller.attach(el);
  controller.dispose();
  await attaching;

  assert.equal(el.src, null);
  assert.equal(controller.videoListeners.length, 0);
  assert.equal(controller.docCleanups.length, 0);
  assert.equal(controller.intervals.length, 0);
});

test('a native source error that clears media metadata does not erase the saved playhead', async () => {
  const h = harness();
  const saved = [];
  const errors = [];
  const controller = h.controller('hls', 'student-fixture', {
    playUrl: 'https://unit.invalid/master.m3u8', policy: { monitoring_enabled: false },
    onFatal: (error) => errors.push(error), onLeaveProgress: (progress) => saved.push(progress),
  });
  const el = Object.assign(new EventTarget(), {
    currentTime: 0, duration: 600, paused: true, playbackRate: 1, error: null,
    canPlayType: () => 'probably', pause() {},
    getAttribute() { return this.src ?? null; },
    removeAttribute() { this.src = null; },
    load() {},
  });
  await controller.attach(el);
  el.dispatchEvent(new Event('loadedmetadata'));
  el.paused = false;
  el.currentTime = 123;
  el.dispatchEvent(new Event('timeupdate'));
  Object.assign(el, { currentTime: 0, duration: NaN, error: { code: 4 } });
  el.dispatchEvent(new Event('error'));
  await settle();
  assert.equal(errors.length, 1);
  controller.dispose();
  assert.equal(saved.at(-1)?.last_position, 123);
  assert.equal(saved.at(-1)?.completed, false);
});

for (const outcome of ['resumes', 'times out silently', 'times out after retry', 'fails twice']) {
  test(`a renewed native HLS grant uses its own bounded recovery window: ${outcome}`, async () => {
    const h = harness();
    const errors = [];
    const loaded = [];
    const oldUrl = 'https://unit.invalid/master.m3u8?grant=old';
    const newUrl = 'https://unit.invalid/master.m3u8?grant=new';
    const controller = h.controller('hls', 'student-fixture', {
      playUrl: oldUrl, policy: { monitoring_enabled: false },
      onFatal: (error) => errors.push(error),
    });
    const el = Object.assign(new EventTarget(), {
      currentTime: 0, duration: 600, readyState: 4, HAVE_FUTURE_DATA: 3,
      paused: true, playbackRate: 1, volume: 0.5, error: null,
      canPlayType: () => 'probably',
      async play() { this.paused = false; this.dispatchEvent(new Event('play')); },
      pause() { this.paused = true; },
      getAttribute() { return this.src ?? null; },
      removeAttribute() { this.src = null; },
      load() { loaded.push(this.src); this.currentTime = 0; this.error = null; },
    });
    const networkError = () => {
      el.error = { code: 2, message: '' };
      el.dispatchEvent(new Event('error'));
    };
    await controller.attach(el);
    el.dispatchEvent(new Event('loadedmetadata'));
    await el.play();
    el.currentTime = 123;
    el.dispatchEvent(new Event('timeupdate'));
    networkError();
    h.advance(9_000);
    controller.setSource(newUrl);
    h.advance(1_000);
    h.fireDueTimers();
    el.dispatchEvent(new Event('error'));
    assert.equal(el.src, newUrl, 'a stale deadline or media event cannot discard the new grant');
    assert.deepEqual(errors, []);

    if (outcome === 'resumes') {
      el.dispatchEvent(new Event('loadedmetadata'));
      assert.equal(el.currentTime, 123);
      el.currentTime = 124;
      el.dispatchEvent(new Event('timeupdate'));
      h.advance(9_000);
      h.fireDueTimers();
      assert.deepEqual(errors, []);
      assert.equal(controller.getState().reconnecting, false);
    } else {
      if (outcome !== 'times out silently') {
        networkError();
        assert.deepEqual(loaded, [oldUrl, newUrl, newUrl], 'the renewed grant gets one retry');
      }
      if (outcome !== 'fails twice') {
        h.advance(8_999);
        h.fireDueTimers();
        assert.deepEqual(errors, []);
        h.advance(1);
        h.fireDueTimers();
      } else {
        networkError();
      }
      assert.equal(errors.length, 1);
      assert.equal(el.src, null);
    }
    controller.dispose();
  });
}

test('native HLS releases the previous source once when its controller is disposed', async () => {
  const h = harness();
  const calls = [];
  const oldUrl = 'https://unit.invalid/old/master.m3u8';
  const nextUrl = 'https://unit.invalid/next/master.m3u8';
  const first = h.controller('hls', 'student-fixture', { playUrl: oldUrl });
  const el = Object.assign(new EventTarget(), {
    canPlayType: () => 'probably',
    getAttribute() { return this.src ?? null; },
    pause() { calls.push('pause'); },
    removeAttribute() { this.src = null; calls.push('clear'); },
    load() { calls.push(this.src ?? 'reset'); },
  });
  await first.attach(el);
  assert.equal(el.src, oldUrl);
  calls.length = 0;

  first.dispose();
  assert.deepEqual(calls, ['pause', 'clear', 'reset']);
  assert.equal(el.src, null);

  const next = h.controller('hls', 'student-fixture', { playUrl: nextUrl });
  await next.attach(el);
  first.dispose();
  assert.equal(el.src, nextUrl);
  next.dispose();
});

test('paused YouTube rewinds stack and persist while the iframe still reports the old playhead', () => {
  const h = harness();
  let reported = 45;
  const targets = [];
  const saved = [];
  const controller = h.controller('youtube', '', {
    initialProgress: 45,
    policy: { access_mode: 'FREE_REVIEW', monitoring_enabled: false, allow_seek: true },
    onLeaveProgress: (value) => saved.push(value),
  });
  controller.player = {
    getCurrentTime: () => reported, getDuration: () => 100, getPlayerState: () => 2,
    seekTo: (target) => targets.push(target), destroy() {},
  };
  controller.startIntervals();
  h.sampleIntervals(500);
  const deltas = [];
  for (let tap = 0; tap < 5; tap++) {
    deltas.push(controller.seek(controller.getSeekPosition() - 10));
  }
  assert.deepEqual(targets, [35, 25, 15, 5, 0]);
  assert.deepEqual(deltas, [-10, -10, -10, -10, -5]);
  h.advance(500);
  h.sampleIntervals(500);
  h.document.hidden = true;
  h.document.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual([controller.getState().current, saved.at(-1)?.last_position, saved.at(-1)?.progress],
    [0, 0, 45], 'poll and exit keep the accepted rewind and existing watched progress');

  reported = 0;
  h.sampleIntervals(500);
  reported = 2;
  h.sampleIntervals(500);
  assert.equal(controller.getState().current, 2, 'the iframe supplies the clock again after catching up');
  controller.dispose();
  assert.equal(saved.at(-1)?.last_position, 2);
});

for (const kind of ['hls', 'youtube']) {
  test(`${kind}: completed replay progress and disposal never announce a new playback end`, async () => {
    const h = harness();
    const controller = h.controller(kind);
    const saved = [];
    let ended = 0;
    Object.assign(controller.opts, { initialProgress: 100,
      onLeaveProgress: (value) => saved.push(value), onEnded: () => ended++ });
    if (kind === 'hls') {
      controller.el = Object.assign(new EventTarget(), { currentTime: 30, duration: 600, playbackRate: 1,
        paused: false, pause() {}, removeAttribute() {}, load() {} });
      controller.bindVideoEvents();
      controller.el.dispatchEvent(new Event('timeupdate'));
    } else {
      controller.player = { getCurrentTime: () => 30, getDuration: () => 600, destroy() {} };
    }
    controller.maxWatchedRef = 30;
    h.document.hidden = true;
    h.document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(saved.at(-1).completed, true);
    assert.equal(saved.at(-1).last_position, 30);
    assert.equal(ended, 0);
    controller.dispose();
    await settle();
    assert.equal(ended, 0);
  });

  test(`${kind}: actual media end immediately saves completion and announces next-video eligibility`, async () => {
    const h = harness();
    const controller = h.controller(kind);
    const saved = [];
    let ended = 0;
    Object.assign(controller.opts, { onLeaveProgress: (value) => saved.push(value), onEnded: () => ended++ });
    let el;
    if (kind === 'hls') {
      el = Object.assign(new EventTarget(), { currentTime: 600, duration: 600, playbackRate: 1,
        pause() {}, removeAttribute() {}, load() {} });
      controller.el = el;
      controller.bindVideoEvents();
      el.dispatchEvent(new Event('ended'));
    } else {
      controller.player = { getCurrentTime: () => 600, getDuration: () => 600, destroy() {} };
      controller.onStateChange(0);
    }
    assert.equal(saved.at(-1)?.completed, true);
    assert.equal(saved.at(-1)?.last_position, 600);
    assert.equal(ended, 1);
    controller.dispose();
    await settle();
    if (kind === 'hls') el.dispatchEvent(new Event('ended'));
    else controller.onStateChange(0);
    assert.equal(ended, 1, 'disposed playback must never advance the next video');
  });
}
