import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import test from "node:test";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import http from "node:http";
import { chromium, expect } from "@playwright/test";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { EventEmitter } from "node:events";
import { developmentRealUseCases } from "../../e2e/suites.mjs";
import { assertReleaseSummary, assertCleanup, assertManifest, assertActiveInstance, assertReadOnlyAssessmentSource, observeReleaseTestResult } from "../run-development-release-canary.mjs";
import * as runner from "../run-development-release-canary.mjs";
import "./release-video-scope.test.mjs";
import "./release-native-keepalive.test.mjs";
import "./release-omr-image-boundary.test.mjs";
import "./release-homework-image-boundary.test.mjs";
import "./release-community-image-boundary.test.mjs";
import "./release-resource-download-boundary.test.mjs";
import "./release-public-video-boundary.test.mjs";
import "./binary-safe-ssm.test.mjs";
import "./development-qa-operations.test.mjs";
import "./development-account-probe.test.mjs";
import "./release-canary-progress.test.mjs";
import "./development-backend-readiness.test.mjs";
import "./development-host-iam.test.mjs";
import "./release-governance-metadata.test.mjs";
import "./release-flow-failure.test.mjs";
import "./homework-criteria-row-projection.test.mjs";

const policySource = readFileSync(new URL("../../e2e/helpers/releaseApiBoundary.ts", import.meta.url), "utf8");
const policyModule = await import(`data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(policySource)).toString("base64")}`);
const {
  assertReleaseRequestSafe,
  releaseBoundaryFromEnv,
  installReleaseRequestGuard,
  installReleaseContextGuard: installReleaseContextGuardUnderTest,
  probeDevelopmentCrossTenantDenial,
} = policyModule;
function installReleaseContextGuard(context, boundary) {
  // Route-only unit doubles do not execute a browser init script. Real contexts
  // retain their native methods and are covered by release-native-keepalive.
  context.exposeBinding ??= async () => {};
  context.addInitScript ??= async () => {};
  context.on ??= () => {};
  return installReleaseContextGuardUnderTest(context, boundary);
}
const production = releaseBoundaryFromEnv({
  E2E_RELEASE_API_MODE: "readonly", E2E_ALLOW_PRODUCTION_WRITES: "0",
  E2E_BASE_URL: "https://hakwonplus.com", E2E_API_URL: "https://api.hakwonplus.com",
  E2E_TENANT_CODE: "hakwonplus",
});
const development = releaseBoundaryFromEnv({
  E2E_RELEASE_API_MODE: "development", E2E_ALLOW_PRODUCTION_WRITES: "0",
  E2E_BASE_URL: "http://localhost:4173", E2E_API_URL: "http://127.0.0.1:18000",
  E2E_TENANT_CODE: "qa-ymath-realuse-release-unit",
});

test("transport truth classifies serialized native messages without inventing a native code", () => {
  for (const [message, kind] of [["route.fetch: socket hang up", "socket-hang-up"],
    ["route.fetch: aborted", "response-aborted"], ["route.fetch: failed to decompress 'gzip' encoding: invalid data", "decompression"]]) {
    const error = new Error(`${message}\nCall log:\nhttps://private.invalid/?token=secret-token`);
    assert.equal(policyModule.safeNativeTransportKind(error), kind);
    assert.equal(policyModule.safeNativeTransportCode(error), "other", "message signatures must not fabricate ECONNRESET");
  }
  assert.equal(policyModule.safeNativeTransportKind(new Error("private-user socket hang up private-token")), "other");
  assert.equal(policyModule.safeNativeTransportKind({ message: "socket hang up", code: "private-token" }), "other");
});

test("transport truth keeps request timing and document counters through the official sanitizer", async () => {
  let handler;
  const page = {};
  const context = { request: { fetch: async () => {} }, route: async (_pattern, callback) => { handler = callback; } };
  const guard = await installReleaseContextGuard(context, development);
  guard.observation.setPageState(page, { pageOrdinal: 1, documentLoadOrdinal: 1, navigationOrdinal: 1 });
  let attempts = 0;
  const request = {
    url: () => "https://api.hakwonplus.com/api/v1/media/playback/events/?token=secret-token", method: () => "POST",
    frame: () => ({ page: () => page }), postDataJSON: () => ({ token: "secret-token" }),
    headerValue: async () => development.tenantCode,
    allHeaders: async () => ({ origin: development.webOrigin, authorization: "Bearer secret-token" }),
  };
  await handler({ request: () => request, fetch: async () => {
    attempts++;
    guard.observation.setPageState(page, { pageOrdinal: 1, documentLoadOrdinal: 2, navigationOrdinal: 2 });
    throw new Error("route.fetch: socket hang up\nCall log: Bearer secret-token");
  }, abort: async () => {}, fulfill: async () => assert.fail("no synthetic success"), continue: async () => assert.fail("no escape") });
  // /api/v1/media/playback/events/ is a replay-safe mutation template (append-only,
  // canary asserts a lower bound only) — a persistent socket-hang-up still replays
  // once before failing terminally, same as a safe read.
  assert.equal(attempts, 2);
  assert.throws(() => guard.assertClean(), /fetch-transport/);
  const report = contextReport([{ releaseContextObservation: guard.observation.snapshot() }]);
  const observed = observeReleaseTestResult(JSON.stringify(report));
  const events = observed.contextObservations[0].events;
  assert.deepEqual(events.map((event) => event.stage), ["initial", "retry", "terminal"]);
  for (const event of events) {
    assert.equal(event.pathTemplate, "/api/v1/media/playback/events/");
    assert.equal(event.nativeKind, "socket-hang-up");
    assert.equal(event.nativeCode, "other");
    assert.equal(event.requestOrdinal, 1);
    assert.equal(event.pageOrdinal, 1);
    assert.equal(event.startDocumentLoadOrdinal, 1);
    assert.equal(event.endDocumentLoadOrdinal, 2);
    assert.equal(event.startNavigationOrdinal, 1);
    assert.equal(event.endNavigationOrdinal, 2);
    assert.ok(Number.isSafeInteger(event.requestStartedElapsedMs));
    assert.ok(Number.isSafeInteger(event.attemptDurationMs));
  }
  assert.doesNotMatch(JSON.stringify(observed), /secret-token|Bearer/);
  assert.throws(() => assertReleaseSummary(report), /./, "diagnostics cannot turn a failed report into PASS");
});

test("transport truth records the original video failure before an unchanged close failure replaces it", async () => {
  const source = readFileSync(new URL("../../e2e/student/video-playback-renewal.realuse.spec.ts", import.meta.url), "utf8");
  const normalized = source.replaceAll("\r\n", "\n");
  const start = normalized.indexOf("  try {\n    const outcomes = await Promise.allSettled");
  assert.ok(start > 0);
  const body = stripTypeScriptTypes(normalized.slice(start, normalized.indexOf("\n  const states =", start)));
  const primary = new Error("expect(received).toBe(expected)\nExpected: 403\nReceived: 401\nprivate-user secret-token");
  const teardown = new Error("Release API boundary failed: retained defect");
  const logs = [];
  const run = new Function("runs", "finishStudent", "captureFailureContext", "emitReleaseTestFailure", "console",
    `return async () => { const videoId = 1, hlsPath = '', runReloadProof = null; ${body} };`)(
    [{ page: {}, state: {}, context: { close: async () => { throw teardown; } } }],
    async () => { throw primary; }, async () => ({}),
    (error, phase) => policyModule.emitReleaseTestFailure(error, phase, (value) => logs.push(value)),
    { log: () => {} });
  await assert.rejects(run(), (error) => error === teardown, "existing throw/close ordering is unchanged");
  assert.equal(logs.length, 1);
  assert.equal(logs[0].releaseTestFailure.phase, "video-primary");
  assert.equal(logs[0].releaseTestFailure.kind, "assertion");
  assert.equal(logs[0].releaseTestFailure.expectedStatus, null, "arbitrary matcher numbers are not HTTP status");
  assert.equal(logs[0].releaseTestFailure.receivedStatus, null);
  assert.doesNotMatch(JSON.stringify(logs), /private-user|secret-token|403|401/);
  const observed = observeReleaseTestResult(JSON.stringify(contextReport(logs, "video-playback-renewal.realuse.spec.ts")));
  assert.equal(observed.testFailureObservations[0].phase, "video-primary");
});

test("transport truth captures exact cross-tenant status without reading the response body", async () => {
  const keys = { E2E_RELEASE_API_MODE: "development", E2E_ALLOW_PRODUCTION_WRITES: "0",
    E2E_BASE_URL: development.webOrigin, E2E_API_URL: development.apiOrigin, E2E_TENANT_CODE: development.tenantCode };
  const previous = Object.fromEntries(Object.keys(keys).map((key) => [key, process.env[key]]));
  const fetch = globalThis.fetch;
  const log = console.log;
  const logs = [];
  let cancelled = 0;
  Object.assign(process.env, keys);
  console.log = (line) => logs.push(JSON.parse(line));
  globalThis.fetch = async () => ({ status: 401, body: { cancel: async () => { cancelled++; } },
    json: async () => assert.fail("response body is not collected") });
  try {
    assert.equal(await probeDevelopmentCrossTenantDenial({ accessToken: "secret-token", participantId: 987654,
      targetTenantCode: "qa-ymath-realuse-foreign-unit" }), 401, "403 assertion is not broadened or normalized");
  } finally {
    globalThis.fetch = fetch; console.log = log;
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
  assert.equal(cancelled, 1);
  assert.deepEqual(logs, [{ crossTenantDenialProbe: { schema: "release-cross-tenant-denial/v1", status: 401, errorCode: null } }]);
  const observed = observeReleaseTestResult(JSON.stringify(contextReport(logs, "clinic-roundtrip.spec.ts")));
  assert.equal(observed.crossTenantDenialProbes[0].status, 401);
  assert.doesNotMatch(JSON.stringify(observed), /secret-token|987654|foreign-unit/);
});

test("transport truth keeps OMR cleanup status at the actual failure without changing cleanup", async () => {
  const source = readFileSync(new URL("../../e2e/admin/omr-review-realuse.spec.ts", import.meta.url), "utf8");
  const body = stripTypeScriptTypes(source.slice(source.indexOf("async function cleanup("), source.indexOf("test.describe.serial(")));
  const logs = [];
  const calls = [];
  const created = { adminAccess: "secret-token", submissionIds: [987654], sessionEnrollmentIds: [] };
  const cleanup = new Function("created", "apiFetch", "console", "emitOmrCleanupStatus", "safeLectureSessionDeleteBlocker",
    `${body}; return cleanup;`)(created,
    async (_request, method) => { calls.push(method); return { status: method === "DELETE" ? 502 : 404, body: { detail: "private-user secret-token" } }; },
    { log: () => {} }, (...args) => policyModule.emitOmrCleanupStatus(...args, (value) => logs.push(value)),
    policyModule.safeLectureSessionDeleteBlocker);
  await assert.rejects(cleanup({}), /OMR production fixture cleanup failed/);
  assert.deepEqual(calls, ["DELETE", "GET"], "original removal and readback remain mandatory");
  assert.equal(logs[0].omrCleanupStatus.stage, "remove");
  assert.equal(logs[0].omrCleanupStatus.receivedStatus, 502);
  assert.deepEqual(logs[0].omrCleanupStatus.expectedStatuses, [200, 202, 204, 404]);
  assert.equal(logs[0].omrCleanupStatus.blocker, null, "an unrecognized detail message is not published");
  const observed = observeReleaseTestResult(JSON.stringify(contextReport(logs, "omr-review-realuse.spec.ts")));
  assert.equal(observed.omrCleanupStatuses[0].receivedStatus, 502);
  assert.equal(observed.rejectedFailureObservationCount, 0);
  assert.doesNotMatch(JSON.stringify(observed), /private-user|secret-token|987654/);
});

test("transport truth publishes only the closed lecture/session delete blocker vocabulary", async () => {
  const source = readFileSync(new URL("../../e2e/admin/omr-review-realuse.spec.ts", import.meta.url), "utf8");
  const body = stripTypeScriptTypes(source.slice(source.indexOf("async function cleanup("), source.indexOf("test.describe.serial(")));
  const logs = [];
  const calls = [];
  const created = { adminAccess: "secret-token", submissionIds: [987654], sessionEnrollmentIds: [] };
  const cleanup = new Function("created", "apiFetch", "console", "emitOmrCleanupStatus", "safeLectureSessionDeleteBlocker",
    `${body}; return cleanup;`)(created,
    async (_request, method) => {
      calls.push(method);
      if (method === "DELETE" && calls.filter((call) => call === "DELETE").length === 1) {
        return { status: 403, body: { detail: "This session has exams and cannot be deleted." } };
      }
      return { status: 404, body: null };
    },
    { log: () => {} }, (...args) => policyModule.emitOmrCleanupStatus(...args, (value) => logs.push(value)),
    policyModule.safeLectureSessionDeleteBlocker);
  await assert.rejects(cleanup({}), /OMR production fixture cleanup failed/);
  assert.equal(logs[0].omrCleanupStatus.receivedStatus, 403);
  assert.equal(logs[0].omrCleanupStatus.blocker, "exams");
  const observed = observeReleaseTestResult(JSON.stringify(contextReport(logs, "omr-review-realuse.spec.ts")));
  assert.equal(observed.omrCleanupStatuses[0].blocker, "exams");
  assert.equal(observed.rejectedFailureObservationCount, 0);
});

test("transport truth OMR verification transport keeps the stage and the identical thrown error", async () => {
  const source = readFileSync(new URL("../../e2e/admin/omr-review-realuse.spec.ts", import.meta.url), "utf8");
  const body = stripTypeScriptTypes(source.slice(source.indexOf("async function cleanup("), source.indexOf("test.describe.serial(")));
  const logs = [];
  const failure = new Error("unit verification transport private-token");
  const created = { adminAccess: "secret-token", submissionIds: [987654], sessionEnrollmentIds: [] };
  const cleanup = new Function("created", "apiFetch", "console", "emitOmrCleanupStatus", "safeLectureSessionDeleteBlocker",
    `${body}; return cleanup;`)(created,
    async (_request, method) => { if (method === "GET") throw failure; return { status: 204, body: null }; },
    { log: () => {} }, (...args) => policyModule.emitOmrCleanupStatus(...args, (value) => logs.push(value)),
    policyModule.safeLectureSessionDeleteBlocker);
  await assert.rejects(cleanup({}), (error) => error === failure);
  assert.deepEqual(logs, [{ omrCleanupStatus: { schema: "release-omr-cleanup-status/v1", stage: "verify-absent",
    expectedStatuses: [404], receivedStatus: null, blocker: null } }]);
});

function loadAttachStrictBrowserGuards() {
  const source = readFileSync(new URL("../../e2e/helpers/strictBrowser.ts", import.meta.url), "utf8");
  const stripped = stripTypeScriptTypes(source);
  const body = stripped.slice(stripped.indexOf("const DEFAULT_IGNORE"))
    .replace("export function attachStrictBrowserGuards", "function attachStrictBrowserGuards");
  const stubExpect = (actual, message) => ({
    toEqual(expected) {
      if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(message || "expect failed");
    },
  });
  const stubBaseTest = { info: () => ({ annotations: { push: () => {} } }) };
  return new Function("expect", "baseTest", `${body}\nreturn attachStrictBrowserGuards;`)(stubExpect, stubBaseTest);
}

function fakePage(url) {
  const handlers = {};
  return {
    on(event, handler) { (handlers[event] ??= []).push(handler); },
    url() { return url; },
    __emit(event, ...args) { for (const handler of handlers[event] || []) handler(...args); },
  };
}

test("strict browser guard classifies a recovered-transport console error as net-err/api, never the raw message", () => {
  const attachStrictBrowserGuards = loadAttachStrictBrowserGuards();
  const logs = [];
  const page = fakePage("http://localhost:4173/workspace/clinic/operations");
  const guard = attachStrictBrowserGuards(page, {
    apiOrigin: "http://127.0.0.1:18000",
    emit: (value) => logs.push(value),
  });
  page.__emit("console", {
    type: () => "error",
    text: () => "Failed to load resource: net::ERR_FAILED",
    location: () => ({ url: "http://127.0.0.1:18000/api/v1/clinic/participants/?tenant=secret-token&student=private-user" }),
  });
  assert.throws(() => guard.assertZeroDefects(), /브라우저 결함/);
  assert.deepEqual(logs, [{ releaseStrictBrowserDefect: {
    schema: "strict-browser-defect/v1", category: "net-err", source: "api", count: 1,
  } }]);
  assert.doesNotMatch(JSON.stringify(logs), /secret-token|private-user|participants/);
});

test("strict browser guard classifies a same-origin runtime pageerror as runtime/local and counts duplicates once", () => {
  const attachStrictBrowserGuards = loadAttachStrictBrowserGuards();
  const logs = [];
  const page = fakePage("http://localhost:4173/workspace/clinic/operations");
  const guard = attachStrictBrowserGuards(page, {
    apiOrigin: "http://127.0.0.1:18000",
    emit: (value) => logs.push(value),
  });
  page.__emit("pageerror", { message: "TypeError: Cannot read properties of undefined (reading 'secret-token')" });
  page.__emit("pageerror", { message: "TypeError: another undefined access private-user" });
  assert.throws(() => guard.assertZeroDefects());
  assert.deepEqual(logs, [{ releaseStrictBrowserDefect: {
    schema: "strict-browser-defect/v1", category: "runtime", source: "unknown", count: 2,
  } }]);
});

test("strict browser guard report mode still emits classification without failing the test", () => {
  const previous = process.env.E2E_STRICT;
  process.env.E2E_STRICT = "report";
  try {
    const attachStrictBrowserGuards = loadAttachStrictBrowserGuards();
    const logs = [];
    const page = fakePage("http://localhost:4173/");
    const guard = attachStrictBrowserGuards(page, { emit: (value) => logs.push(value) });
    page.__emit("console", { type: () => "error", text: () => "net::ERR_CONNECTION_RESET", location: () => null });
    assert.doesNotThrow(() => guard.assertZeroDefects());
    assert.deepEqual(logs, [{ releaseStrictBrowserDefect: {
      schema: "strict-browser-defect/v1", category: "net-err", source: "unknown", count: 1,
    } }]);
  } finally {
    if (previous === undefined) delete process.env.E2E_STRICT; else process.env.E2E_STRICT = previous;
  }
});

function emitNetErrApiConsoleErrors(page, count) {
  for (let index = 0; index < count; index++) {
    page.__emit("console", {
      type: () => "error", text: () => "Failed to load resource: net::ERR_FAILED",
      location: () => ({ url: "http://127.0.0.1:18000/api/v1/clinic/participants/" }),
    });
  }
}

test("strict browser guard suppresses net-err/api defects up to the harness's own recovered-transport count", () => {
  const attachStrictBrowserGuards = loadAttachStrictBrowserGuards();
  const logs = [];
  const page = fakePage("http://localhost:4173/");
  const guard = attachStrictBrowserGuards(page, {
    apiOrigin: "http://127.0.0.1:18000", emit: (value) => logs.push(value),
    recoveredTransportCount: () => 4,
  });
  emitNetErrApiConsoleErrors(page, 4);
  assert.doesNotThrow(() => guard.assertZeroDefects());
  assert.deepEqual(logs, [
    { releaseStrictBrowserDefect: { schema: "strict-browser-defect/v1", category: "net-err", source: "api", count: 4 } },
    { releaseStrictBrowserSuppression: { schema: "strict-browser-suppression/v1", suppressedNetErrDefects: 4, recoveredTransportCount: 4, closingAbortCount: 0 } },
  ]);
});

test("strict browser guard still fails on net-err/api defects beyond the recovered-transport cap", () => {
  const attachStrictBrowserGuards = loadAttachStrictBrowserGuards();
  const logs = [];
  const page = fakePage("http://localhost:4173/");
  const guard = attachStrictBrowserGuards(page, {
    apiOrigin: "http://127.0.0.1:18000", emit: (value) => logs.push(value),
    recoveredTransportCount: () => 2,
  });
  emitNetErrApiConsoleErrors(page, 5);
  assert.throws(() => guard.assertZeroDefects(), /브라우저 결함/);
  const suppression = logs.find((entry) => entry.releaseStrictBrowserSuppression);
  assert.deepEqual(suppression, { releaseStrictBrowserSuppression: {
    schema: "strict-browser-suppression/v1", suppressedNetErrDefects: 2, recoveredTransportCount: 2, closingAbortCount: 0 } });
});

test("strict browser guard extends the cap by closing-teardown aborts, on top of recovered transport", () => {
  const attachStrictBrowserGuards = loadAttachStrictBrowserGuards();
  const logs = [];
  const page = fakePage("http://localhost:4173/");
  const guard = attachStrictBrowserGuards(page, {
    apiOrigin: "http://127.0.0.1:18000", emit: (value) => logs.push(value),
    recoveredTransportCount: () => 3, closingAbortCount: () => 1,
  });
  emitNetErrApiConsoleErrors(page, 4);
  assert.doesNotThrow(() => guard.assertZeroDefects(),
    "3 recovered + 1 closing-teardown abort covers all 4 observed net-err/api defects");
  assert.deepEqual(logs, [
    { releaseStrictBrowserDefect: { schema: "strict-browser-defect/v1", category: "net-err", source: "api", count: 4 } },
    { releaseStrictBrowserSuppression: { schema: "strict-browser-suppression/v1", suppressedNetErrDefects: 4, recoveredTransportCount: 3, closingAbortCount: 1 } },
  ]);
});

test("strict browser guard never suppresses a net-err defect from a non-api source", () => {
  const attachStrictBrowserGuards = loadAttachStrictBrowserGuards();
  const logs = [];
  const page = fakePage("http://localhost:4173/");
  const guard = attachStrictBrowserGuards(page, {
    apiOrigin: "http://127.0.0.1:18000", emit: (value) => logs.push(value),
    recoveredTransportCount: () => 10,
  });
  page.__emit("console", { type: () => "error", text: () => "Failed to load resource: net::ERR_FAILED",
    location: () => ({ url: "https://static.cloudflareinsights.com/beacon.min.js" }) });
  assert.throws(() => guard.assertZeroDefects());
  assert.deepEqual(logs, [
    { releaseStrictBrowserDefect: { schema: "strict-browser-defect/v1", category: "net-err", source: "vendor", count: 1,
      vendorDiagnostic: { eventKind: "console-error", providerClass: "other", errorFamily: "other" } } },
    { releaseStrictBrowserSuppression: { schema: "strict-browser-suppression/v1", suppressedNetErrDefects: 0, recoveredTransportCount: 10, closingAbortCount: 0 } },
  ]);
});

test("strict browser guard never suppresses a non-net-err defect even with a positive recovered-transport count", () => {
  const attachStrictBrowserGuards = loadAttachStrictBrowserGuards();
  const logs = [];
  const page = fakePage("http://localhost:4173/");
  const guard = attachStrictBrowserGuards(page, {
    apiOrigin: "http://127.0.0.1:18000", emit: (value) => logs.push(value),
    recoveredTransportCount: () => 10,
  });
  page.__emit("console", { type: () => "error", text: () => "TypeError: something undefined",
    location: () => ({ url: "http://127.0.0.1:18000/api/v1/clinic/participants/" }) });
  assert.throws(() => guard.assertZeroDefects());
  assert.deepEqual(logs, [
    { releaseStrictBrowserDefect: { schema: "strict-browser-defect/v1", category: "runtime", source: "api", count: 1 } },
    { releaseStrictBrowserSuppression: { schema: "strict-browser-suppression/v1", suppressedNetErrDefects: 0, recoveredTransportCount: 10, closingAbortCount: 0 } },
  ]);
});

test("strict browser guard suppresses nothing when the recovered-transport count is zero", () => {
  const attachStrictBrowserGuards = loadAttachStrictBrowserGuards();
  const logs = [];
  const page = fakePage("http://localhost:4173/");
  const guard = attachStrictBrowserGuards(page, {
    apiOrigin: "http://127.0.0.1:18000", emit: (value) => logs.push(value),
    recoveredTransportCount: () => 0,
  });
  emitNetErrApiConsoleErrors(page, 1);
  assert.throws(() => guard.assertZeroDefects());
  assert.equal(logs.some((entry) => entry.releaseStrictBrowserSuppression), false,
    "a zero cap publishes no suppression record -- nothing was absorbed");
});

test("canary collector accepts a strict-browser defect only from a recognized release flow, in its closed vocabulary", () => {
  const valid = contextReport([{ releaseApiMode: "development",
    releaseStrictBrowserDefect: { schema: "strict-browser-defect/v1", category: "net-err", source: "api", count: 2 } }]);
  const observedValid = observeReleaseTestResult(JSON.stringify(valid));
  assert.deepEqual(observedValid.strictBrowserDefects, [{
    specFile: "notice-roundtrip.spec.ts", resultOrdinal: 1,
    schema: "strict-browser-defect/v1", category: "net-err", source: "api", count: 2,
  }]);
  assert.equal(observedValid.rejectedFailureObservationCount, 0);

  const unrecognizedSpec = contextReport([{ releaseApiMode: "development",
    releaseStrictBrowserDefect: { schema: "strict-browser-defect/v1", category: "net-err", source: "api", count: 1 } }],
    "not-a-release-flow.spec.ts");
  const observedUnrecognized = observeReleaseTestResult(JSON.stringify(unrecognizedSpec));
  assert.deepEqual(observedUnrecognized.strictBrowserDefects, []);
  assert.equal(observedUnrecognized.rejectedFailureObservationCount, 1);

  const badCategory = contextReport([{ releaseApiMode: "development",
    releaseStrictBrowserDefect: { schema: "strict-browser-defect/v1", category: "network", source: "api", count: 1 } }]);
  const observedBadCategory = observeReleaseTestResult(JSON.stringify(badCategory));
  assert.deepEqual(observedBadCategory.strictBrowserDefects, []);
  assert.equal(observedBadCategory.rejectedFailureObservationCount, 1);
});

test("canary collector accepts a strict-browser suppression only when the audit invariant (suppressed <= recovered + closing-abort cap) holds", () => {
  const valid = contextReport([{ releaseApiMode: "development",
    releaseStrictBrowserSuppression: { schema: "strict-browser-suppression/v1",
      suppressedNetErrDefects: 4, recoveredTransportCount: 3, closingAbortCount: 1 } }]);
  const observedValid = observeReleaseTestResult(JSON.stringify(valid));
  assert.deepEqual(observedValid.strictBrowserSuppressions, [{
    specFile: "notice-roundtrip.spec.ts", resultOrdinal: 1,
    schema: "strict-browser-suppression/v1", suppressedNetErrDefects: 4, recoveredTransportCount: 3, closingAbortCount: 1,
  }]);
  assert.equal(observedValid.rejectedFailureObservationCount, 0);

  const impossible = contextReport([{ releaseApiMode: "development",
    releaseStrictBrowserSuppression: { schema: "strict-browser-suppression/v1",
      suppressedNetErrDefects: 5, recoveredTransportCount: 3, closingAbortCount: 1 } }]);
  const observedImpossible = observeReleaseTestResult(JSON.stringify(impossible));
  assert.deepEqual(observedImpossible.strictBrowserSuppressions, [],
    "suppressed count can never exceed the harness's own recovered-transport + closing-abort cap");
  assert.equal(observedImpossible.rejectedFailureObservationCount, 1);
});

test("clinic timings preserve both owning flows and require one observation per action", () => {
  const collect = (action, file) => observeReleaseTestResult(JSON.stringify(contextReport([
    { clinicInteractionTiming: { schema: "release-clinic-interaction/v1", action, viewport: 390, responseMs: 410, listVisibleMs: 560 } },
  ], file))).clinicInteractionTimings;
  const add = collect("manual-add", "clinic-roundtrip.spec.ts");
  const pass = collect("manual-pass", "student-clinic-required-cancel-realuse.spec.ts");
  assert.equal(add.length, 1);
  assert.equal(pass.length, 1);
  assert.equal(add[0].responseMs, 410);
  assert.equal(pass[0].listVisibleMs, 560);
  assert.doesNotThrow(() => runner.assertClinicInteractionTimings({ clinicInteractionTimings: [...add, ...pass] }));
  for (const incomplete of [[], add, pass, [...add, ...add, ...pass]]) {
    assert.throws(() => runner.assertClinicInteractionTimings({ clinicInteractionTimings: incomplete }), /missing or duplicated/);
  }
});

test("clinic timings reject private fields, wrong owners and invalid elapsed measurements", () => {
  const marker = { schema: "release-clinic-interaction/v1", action: "manual-add", viewport: 390, responseMs: 400, listVisibleMs: 500 };
  const invalid = [
    { ...marker, student: "private-user" }, { ...marker, action: "secret-token" },
    { ...marker, schema: "private-user" }, { ...marker, viewport: 999 },
    { ...marker, responseMs: -1 }, { ...marker, responseMs: 0.5 },
    { ...marker, responseMs: "secret-token" }, { ...marker, responseMs: Infinity },
    { ...marker, listVisibleMs: 399 }, { ...marker, listVisibleMs: 7_200_001 },
    { ...marker, listVisibleMs: null },
  ];
  for (const [file, values] of [["clinic-roundtrip.spec.ts", invalid],
    ["student-clinic-required-cancel-realuse.spec.ts", [marker]], ["notice-roundtrip.spec.ts", [marker]]]) {
    const observed = observeReleaseTestResult(JSON.stringify(contextReport(values.map((value) => ({ clinicInteractionTiming: value })), file)));
    assert.deepEqual(observed.clinicInteractionTimings, []);
    assert.equal(observed.rejectedFailureObservationCount, values.length);
    assert.doesNotMatch(JSON.stringify(observed), /private-user|secret-token/);
  }
  const bounded = observeReleaseTestResult(JSON.stringify(contextReport(
    Array.from({ length: 129 }, () => ({ clinicInteractionTiming: marker })), "clinic-roundtrip.spec.ts")));
  assert.equal(bounded.clinicInteractionTimings.length, 128);
  assert.equal(bounded.droppedFailureObservationCount, 1);
  assert.throws(() => runner.assertClinicInteractionTimings(bounded), /missing or duplicated/);
});

test("transport truth preserves ordered reported errors but never interprets arbitrary scores as status", () => {
  const report = contextReport([]);
  report.suites[0].specs[0].tests[0].results[0].errors = [
    { message: "expect(received).toBe(expected)\nExpected: 403\nReceived: 401\nsecret-token", location: { file: "C:/private/video-playback-renewal.realuse.spec.ts", line: 750, column: 5 } },
    { message: "Release API boundary failed: secret-token", location: { file: "C:/private/releaseApiBoundary.ts", line: 647, column: 33 } },
    { message: "GET /api/v1/clinic/sessions/ returned 502: private-user", location: { file: "C:/private/strictTest.ts", line: 1, column: 1 } },
    { message: "Test timeout of 660000ms exceeded.\nprivate-user" },
    { message: 'Tearing down "private-fixture" exceeded the test timeout of 660000ms.' },
  ];
  const observed = observeReleaseTestResult(JSON.stringify(report));
  assert.deepEqual(observed.reportedTestErrors.map((item) => [item.errorOrdinal, item.kind, item.expectedStatus, item.receivedStatus]),
    [[1, "assertion", null, null], [2, "boundary", null, null], [3, "http-status", null, 502],
      [4, "test-timeout", null, null], [5, "test-timeout", null, null]]);
  assert.doesNotMatch(JSON.stringify(observed), /secret-token|private-user|private-fixture|C:\/private|403|401/);
  assert.throws(() => assertReleaseSummary(report), /./);
});

test("fixture API failures preserve status while dropping bodies and unknown paths", () => {
  const report = contextReport([], "omr-review-realuse.spec.ts");
  report.suites[0].specs[0].tests[0].results[0].errors = [
    { message: "POST /api/v1/token/ returned 401: secret-body" },
    { message: "POST /lectures/sessions/?private=secret-query returned 400: secret-body" },
    { message: "POST /students/ returned 400: secret-body" },
    { message: "POST /students/registration_requests/ returned 429: private-family secret-body" },
    { message: "POST /private-account/ returned 403: secret-body" },
  ];
  const observed = observeReleaseTestResult(JSON.stringify(report));
  assert.deepEqual(observed.reportedTestErrors.map((item) => item.receivedStatus), [401, 400, 400, 429, null]);
  assert.deepEqual(observed.failureDiagnostics.map((item) => [item.pathTemplate, item.status]), [
    ["/api/v1/token/", 401], ["/lectures/sessions/", 400], ["/students/", 400], ["/students/registration_requests/", 429],
  ]);
  assert.doesNotMatch(JSON.stringify(observed), /secret-body|secret-query|private-account|private-family/);
  assert.throws(() => assertReleaseSummary(report), /./);
});

test("assessment copy failure observations keep only reviewed phases and source", () => {
  const outputs = [];
  for (const phase of ["assessment-copy", "assessment-copy-cleanup"]) {
    policyModule.emitReleaseTestFailure(new Error("private-user secret-token"), phase, (value) => outputs.push(value));
  }
  const observed = observeReleaseTestResult(JSON.stringify(contextReport(outputs, "student-parent-assessment-realuse.spec.ts")));
  assert.deepEqual(observed.testFailureObservations.map((item) => item.phase), ["assessment-copy", "assessment-copy-cleanup"]);
  assert.equal(observed.rejectedFailureObservationCount, 0);
  assert.doesNotMatch(JSON.stringify(observed), /private-user|secret-token/);
  const wrongSpec = observeReleaseTestResult(JSON.stringify(contextReport(outputs, "notice-roundtrip.spec.ts")));
  assert.equal(wrongSpec.testFailureObservations.length, 0);
  assert.equal(wrongSpec.rejectedFailureObservationCount, 2);
});

test("assessment schedule failures preserve sanitized source and closed phases for the owning spec", () => {
  const phases = ["setup-roster", "initial-create", "admin-attendance", "admin-scores", "student-projection",
    "transfer", "conflict-removal", "cleanup"].map(phase => `assessment-schedule-${phase}`);
  const outputs = [];
  for (const phase of phases) {
    policyModule.emitReleaseTestFailure(new Error("expect(received) private-user secret-token"), phase, value => outputs.push(value));
  }
  const valid = outputs[0].releaseTestFailure;
  outputs.push({ releaseTestFailure: { ...valid, phase: "assessment-schedule-private-user" } },
    { releaseTestFailure: { ...valid, detail: "secret-token" } });
  const report = contextReport(outputs, "student-parent-assessment-realuse.spec.ts");
  report.suites[0].specs[0].tests[0].results[0].errors = [{
    message: "expect(received) private-user secret-token",
    location: { file: "C:/private/verifySessionSchedules.ts", line: 125, column: 5 },
  }];
  const observed = observeReleaseTestResult(JSON.stringify(report));
  assert.deepEqual(observed.testFailureObservations.map(item => item.phase), phases);
  assert.equal(observed.rejectedFailureObservationCount, 2);
  assert.deepEqual(observed.failureLocations, [{
    specFile: "student-parent-assessment-realuse.spec.ts", sourceFile: "verifySessionSchedules.ts", line: 125, column: 5,
  }]);
  assert.doesNotMatch(JSON.stringify(observed), /C:\/private|private-user|secret-token/);

  const wrongSpec = observeReleaseTestResult(JSON.stringify(contextReport(outputs, "notice-roundtrip.spec.ts")));
  assert.deepEqual(wrongSpec.testFailureObservations, []);
  assert.equal(wrongSpec.rejectedFailureObservationCount, outputs.length);
});

test("student exam entry diagnostics keep only closed fields from the assessment spec", () => {
  const specFile = "student-parent-assessment-realuse.spec.ts";
  const entry = { issue: "detail", detailStatus: 100, listStatus: 599, sessionCount: 0, listCount: 99,
    targetInSession: false, targetListed: true, identityMatches: null };
  const empty = Object.fromEntries(Object.keys(entry).map(key => [key, null]));
  const valid = ["detail", "identity", "target-in-session", "list", "target-in-list", "link", "selection"]
    .map((issue, index) => ({ ...(index ? empty : entry), issue }));
  const marker = value => ({ releaseStudentExamEntry: value });
  const invalid = [
    null, [], { ...entry, issue: "private-user" }, { ...entry, raw: "secret-token" },
    ...Object.keys(entry).map(key => Object.fromEntries(Object.entries(entry).filter(([name]) => name !== key))),
    ...["detailStatus", "listStatus"].flatMap(key => [99, 600, 200.5, "200"].map(value => ({ ...entry, [key]: value }))),
    ...["sessionCount", "listCount"].flatMap(key => [-1, 100, 1.5, "2"].map(value => ({ ...entry, [key]: value }))),
    ...["targetInSession", "targetListed", "identityMatches"].map(key => ({ ...entry, [key]: 1 })),
  ].map(marker);
  invalid.push({ ...marker(entry), extra: "secret-token" });
  const report = contextReport([...valid.map(marker), ...invalid], specFile);
  const observed = observeReleaseTestResult(JSON.stringify(report));
  assert.deepEqual(observed.studentExamEntryObservations, valid.map(value => ({ specFile, resultOrdinal: 1, ...value })));
  assert.equal(observed.rejectedFailureObservationCount, invalid.length);
  assert.doesNotMatch(JSON.stringify(observed), /private-user|secret-token/);
  assert.throws(() => assertReleaseSummary(report));
  const wrongSpec = observeReleaseTestResult(JSON.stringify(contextReport([marker(entry)], "notice-roundtrip.spec.ts")));
  assert.deepEqual(wrongSpec.studentExamEntryObservations, []);
  assert.equal(wrongSpec.rejectedFailureObservationCount, 1);
});

for (const [owner, sourceFile] of [
  ["student-parent-assessment-realuse.spec.ts", "verifySubmissionInbox.ts"],
  ["student-parent-learning-realuse.spec.ts", "firstLessonRecoveryRealuse.ts"],
]) {
  test(`only ${owner} reports the source location of ${sourceFile}`, () => {
    for (const specFile of [owner, "notice-roundtrip.spec.ts"]) {
      const report = contextReport([], specFile);
      report.suites[0].specs[0].tests[0].results[0].errors = [{
        message: "locator.click: Timeout 8000ms exceeded while waiting for private-link",
        location: { file: `/private-path/${sourceFile}`, line: 66, column: 7 },
      }];
      const observed = observeReleaseTestResult(JSON.stringify(report));
      const ownSpec = specFile === owner;
      assert.deepEqual(observed.failureLocations, ownSpec ? [{ specFile, sourceFile, line: 66, column: 7 }] : []);
      assert.equal(observed.reportedTestErrors[0].sourceFile, ownSpec ? sourceFile : null);
      assert.doesNotMatch(JSON.stringify(observed), /private-link|private-path/);
    }
  });
}

test("assessment copy and template retry cleanup removes owned rows and verifies absence", async () => {
  const source = readFileSync(new URL("../../e2e/student/student-parent-assessment-realuse.spec.ts", import.meta.url), "utf8");
  const body = stripTypeScriptTypes(source.slice(source.indexOf("async function cleanup("), source.indexOf("async function seedAssessment(")));
  const calls = [];
  const created = { adminAccess: "secret-token", submissionIds: [], messageTemplateRetryIds: [31, 32], attendanceIds: [9], sessionEnrollmentIds: [], enrollmentIds: [11], copySessionIds: [22] };
  let enrollmentRemoved = false;
  let retainedTemplate = false;
  const api = async (_request, method, endpoint) => {
    calls.push([method, endpoint]);
    if (method === "GET") return { status: retainedTemplate && endpoint === "/messaging/templates/32/" ? 200 : 404 };
    if (endpoint === "/enrollments/11/") enrollmentRemoved = true;
    if (endpoint === "/lectures/sessions/22/" && !enrollmentRemoved) return { status: 403 };
    return { status: 204 };
  };
  const cleanup = new Function("api", "cleanupQaFamily", "created", `${body}; return cleanup;`)(api, async () => {}, created);
  await cleanup({});
  assert.deepEqual(calls, [
    ["DELETE", "/messaging/templates/31/"], ["DELETE", "/messaging/templates/32/"],
    ["DELETE", "/lectures/attendance/9/"], ["DELETE", "/enrollments/11/"],
    ["DELETE", "/lectures/sessions/22/"], ["GET", "/lectures/sessions/22/"],
    ["GET", "/messaging/templates/31/"], ["GET", "/messaging/templates/32/"],
  ]);
  retainedTemplate = true;
  await assert.rejects(cleanup({}), /verify retry message template 32 absent -> 200/);
});

test("transport truth rejects unsafe markers and accepts old snapshots without guessing missing counters", () => {
  const marker = { schema: "release-test-failure/v1", phase: "video-primary", kind: "assertion", expectedStatus: null, receivedStatus: null };
  const invalid = [
    { releaseTestFailure: { ...marker, rawError: "secret-token" } },
    { releaseTestFailure: { ...marker, phase: "private-user" } },
    { releaseTestFailure: { ...marker, kind: "secret-token" } },
    { releaseTestFailure: { ...marker, receivedStatus: 401 } },
    { omrCleanupStatus: { schema: "release-omr-cleanup-status/v1", stage: "remove", expectedStatuses: [200], receivedStatus: "secret-token" } },
    { crossTenantDenialProbe: { schema: "release-cross-tenant-denial/v1", status: 401, errorCode: "private-user" } },
  ];
  const report = contextReport(invalid, "video-playback-renewal.realuse.spec.ts");
  const observed = observeReleaseTestResult(JSON.stringify(report));
  assert.equal(observed.rejectedFailureObservationCount, invalid.length);
  assert.deepEqual(observed.testFailureObservations, []);
  assert.deepEqual(observed.omrCleanupStatuses, []);
  assert.deepEqual(observed.crossTenantDenialProbes, []);
  assert.throws(() => assertReleaseSummary(report), /./);
  assert.doesNotMatch(JSON.stringify(observed), /secret-token|private-user/);
  for (const payload of invalid) {
    const file = Object.hasOwn(payload, "omrCleanupStatus") ? "omr-review-realuse.spec.ts"
      : Object.hasOwn(payload, "crossTenantDenialProbe") ? "clinic-roundtrip.spec.ts" : "video-playback-renewal.realuse.spec.ts";
    const rejected = observeReleaseTestResult(JSON.stringify(contextReport([payload], file)));
    assert.equal(rejected.rejectedFailureObservationCount, 1, "the payload itself must be rejected even under its owning spec");
    assert.doesNotMatch(JSON.stringify(rejected), /secret-token|private-user/);
  }
  const bounded = observeReleaseTestResult(JSON.stringify(contextReport(Array.from({ length: 129 }, () => (
    { releaseTestFailure: { ...marker, phase: "context-check" } }
  )))));
  assert.equal(bounded.testFailureObservations.length, 128);
  assert.equal(bounded.droppedFailureObservationCount, 1);
  const old = policyModule.createReleaseContextObservation(null);
  old.record({ phase: "route-fetch", stage: "terminal", method: "POST", pathTemplate: null, nativeCode: "other" });
  const legacy = observeReleaseTestResult(JSON.stringify(contextReport([{ releaseContextObservation: old.snapshot() }])));
  assert.equal(Object.hasOwn(legacy.contextObservations[0].events[0], "pageOrdinal"), false);
  for (const field of ["nativeKind", "attemptDurationMs", "startDocumentLoadOrdinal"]) {
    const unsafe = old.snapshot();
    unsafe.events[0][field] = "secret-token";
    const rejected = observeReleaseTestResult(JSON.stringify(contextReport([{ releaseContextObservation: unsafe }])));
    assert.equal(rejected.rejectedContextObservationCount, 1);
    assert.deepEqual(rejected.contextObservations, []);
    assert.doesNotMatch(JSON.stringify(rejected), /secret-token/);
  }
});

test("transport truth page counters observe only main navigation and loaded documents and release listeners", async () => {
  const previousStrict = process.env.E2E_STRICT;
  const previousLog = console.log;
  process.env.E2E_STRICT = "strict";
  console.log = () => {};
  const page = new EventEmitter();
  const frame = { page: () => page };
  page.mainFrame = () => frame;
  const request = { frame: () => frame, isNavigationRequest: () => true };
  const observation = policyModule.createReleaseContextObservation(1);
  const guard = { observation, authentication: {}, observations: {}, transport: {}, requestTransportDiagnostics: [],
    beginClose: async () => {}, assertClean: () => {} };
  const context = Object.assign(new EventEmitter(), { request: {}, close: async () => context.emit("close") });
  const browser = Object.assign(new EventEmitter(), { newContext: async () => context });
  try {
    await releaseFixtureOptions(guard).browser[0]({ browser }, async () => {
      await browser.newContext(); context.emit("page", page);
      assert.deepEqual(observation.requestPageState(request), { pageOrdinal: 1, documentLoadOrdinal: 0, navigationOrdinal: 0 });
      page.emit("request", request); page.emit("domcontentloaded");
      page.emit("request", { ...request, isNavigationRequest: () => false });
      page.emit("request", { ...request, frame: () => ({}) });
      assert.deepEqual(observation.requestPageState(request), { pageOrdinal: 1, documentLoadOrdinal: 1, navigationOrdinal: 1 });
      page.emit("request", request);
      assert.equal(observation.requestPageState(request).documentLoadOrdinal, 1, "pending reload is not falsely counted as a loaded document");
      page.emit("domcontentloaded");
      assert.deepEqual(observation.requestPageState(request), { pageOrdinal: 1, documentLoadOrdinal: 2, navigationOrdinal: 2 });
      await context.close();
    });
  } finally {
    console.log = previousLog;
    if (previousStrict === undefined) delete process.env.E2E_STRICT; else process.env.E2E_STRICT = previousStrict;
  }
  assert.equal(page.listenerCount("request"), 0);
  assert.equal(page.listenerCount("domcontentloaded"), 0);
  assert.equal(browser.listenerCount("disconnected"), 0);
  assert.equal(observation.requestPageState({ frame: () => { throw new Error("closed"); } }), null);
});

test("transport truth exact playback endpoint templates survive without granting a request", async () => {
  for (const endpoint of ["events", "heartbeat", "refresh", "start", "renew", "end"]) {
    let handler;
    const context = { request: { fetch: async () => {} }, route: async (_pattern, callback) => { handler = callback; } };
    const guard = await installReleaseContextGuard(context, development);
    let attempts = 0;
    const url = `https://api.hakwonplus.com/api/v1/media/playback/${endpoint}/?token=secret-token`;
    await handler({ request: () => ({ url: () => url, method: () => "POST", postDataJSON: () => undefined,
      headerValue: async () => development.tenantCode, allHeaders: async () => ({ origin: development.webOrigin }) }),
    fetch: async () => { attempts++; throw new Error("route.fetch: aborted"); }, abort: async () => {},
    fulfill: async () => assert.fail("no synthetic success"), continue: async () => assert.fail("no escape") });
    assert.equal(attempts, 1); assert.throws(() => guard.assertClean(), /fetch-transport/);
    assert.throws(() => assertReleaseRequestSafe(production, url, "POST", production.tenantCode), /mutation refused/);
    const observed = observeReleaseTestResult(JSON.stringify(contextReport([{ releaseContextObservation: guard.observation.snapshot() }])));
    assert.equal(observed.contextObservations[0].events[0].pathTemplate, `/api/v1/media/playback/${endpoint}/`);
    assert.equal(observed.contextObservations[0].events[0].pageOrdinal, null);
    assert.equal(observed.contextObservations[0].events[0].nativeKind, "response-aborted");
    assert.doesNotMatch(JSON.stringify(observed), /secret-token/);
  }
});

test("release-aware browser worker fixture outlives the 690-second playback proof", () => {
  const source = readFileSync(new URL("../../e2e/fixtures/strictTest.ts", import.meta.url), "utf8");
  assert.match(source, /scope:\s*["']worker["'][^}\]]*timeout:\s*20\s*\*\s*60_000/s);
});

function releaseFixtureOptions(guard) {
  const source = readFileSync(new URL("../../e2e/fixtures/strictTest.ts", import.meta.url), "utf8");
  const fixtureSource = stripTypeScriptTypes(source)
    .replace(/^import[\s\S]*?;\r?$/gm, "")
    .replace("export const test =", "const test =")
    .replace(/^export \{ expect \};\r?$/m, "");
  const dependencies = { ...policyModule, base: { extend: (value) => value }, expect: assert,
    installAccountNotificationGuard: () => {}, attachStrictBrowserGuards: () => ({ assertZeroDefects() {} }),
    installReleaseContextGuard: typeof guard === "function" ? guard : async () => guard, releaseBoundaryFromEnv: () => development };
  return new Function(...Object.keys(dependencies), `${fixtureSource}\nreturn test;`)(...Object.values(dependencies));
}

test("release-aware browser fixture emits evidence once before close and teardown assertions", async () => {
  const previousStrict = process.env.E2E_STRICT;
  process.env.E2E_STRICT = "strict";
  try {
    for (const explicitClose of [false, true]) {
      for (const failed of [false, true]) {
        const evidence = [];
        let closed = 0;
        let assertions = 0;
        const failure = new Error("Release API boundary failed: retained transport defect");
        const boundaryGuard = {
          authentication: { attempted: 0, accepted: 0 }, observations: { attempted: 0, accepted: 0 },
          transport: { readFetchRetries: 0 },
          requestTransportDiagnostics: [{ method: "POST", pathTemplate: "/api/v1/students/me/activity/",
            requestKind: "mutation", stage: "initial", transportCode: "transport" }],
          observation: policyModule.createReleaseContextObservation(1),
          beginClose: async () => {},
          assertClean() {
            assertions += 1;
            assert.equal(evidence.filter((line) => line.releaseApiMode).length, 1, "diagnostics must be emitted before any failing assertion");
            if (failed) throw failure;
          },
        };
        const options = releaseFixtureOptions(boundaryGuard);
        const originalNewContext = async () => {
          const context = new EventEmitter();
          context.request = {};
          context.close = async () => { closed += 1; context.emit("close"); };
          return context;
        };
        const browser = Object.assign(new EventEmitter(), { newContext: originalNewContext });
        const previousLog = console.log;
        console.log = (line) => evidence.push(JSON.parse(line));
        try {
          const running = options.browser[0]({ browser }, async (provided) => {
            const context = await provided.newContext();
            if (explicitClose) await context.close();
          });
          if (failed) await assert.rejects(running, (error) => error === failure);
          else await running;
        } finally { console.log = previousLog; }
        assert.equal(evidence.filter((line) => line.releaseApiMode).length, 1, "explicit close followed by worker teardown must not duplicate counters");
        const snapshots = evidence.filter((line) => line.releaseContextObservation).map((line) => line.releaseContextObservation);
        assert.equal(evidence.filter((line) => line.releaseTestFailure?.phase === "context-check").length, failed ? 1 : 0);
        assert.deepEqual(snapshots.map((item) => item.snapshotSequence), explicitClose ? [1, 2, 3] : [1]);
        assert.equal(browser.listenerCount("disconnected"), 0, "fixture releases its observation listeners even without explicit close");
        assert.deepEqual(evidence[0].requestTransportDiagnostics, boundaryGuard.requestTransportDiagnostics);
        assert.equal(evidence[0].releaseApiMode, "development");
        assert.equal(closed, explicitClose ? 1 : 0);
        assert.equal(assertions, explicitClose && !failed ? 2 : 1);
      }
    }
  } finally {
    if (previousStrict === undefined) delete process.env.E2E_STRICT;
    else process.env.E2E_STRICT = previousStrict;
  }
});

test("worker teardown emits every context before the first failing assertion", async () => {
  const previousStrict = process.env.E2E_STRICT;
  const previousLog = console.log;
  process.env.E2E_STRICT = "strict";
  const evidence = [];
  const assertionCounts = [0, 0];
  const failure = new Error("first context retained failure");
  const guards = [0, 1].map((index) => ({
    observation: policyModule.createReleaseContextObservation(index + 1),
    authentication: {}, observations: {}, transport: { readFetchRetries: index }, requestTransportDiagnostics: [],
    beginClose: async () => {},
    assertClean() { assertionCounts[index]++; if (index === 0) throw failure; },
  }));
  guards[1].observation.record({ phase: "route-fetch", stage: "terminal", method: "POST", pathTemplate: null, nativeCode: "EPIPE" });
  const browser = Object.assign(new EventEmitter(), {
    newContext: async () => Object.assign(new EventEmitter(), { request: {}, close: async () => {} }),
  });
  let index = 0;
  console.log = (line) => evidence.push(JSON.parse(line));
  try {
    await assert.rejects(releaseFixtureOptions(async () => guards[index++]).browser[0]({ browser }, async () => {
      await browser.newContext(); await browser.newContext();
    }), (error) => error === failure);
  } finally {
    console.log = previousLog;
    if (previousStrict === undefined) delete process.env.E2E_STRICT;
    else process.env.E2E_STRICT = previousStrict;
  }
  assert.equal(evidence.length, 3, "both context snapshots and the first check failure are retained");
  assert.deepEqual(evidence.filter((line) => line.releaseContextObservation).map((line) => line.releaseContextObservation.contextOrdinal), [1, 2]);
  assert.equal(evidence[2].releaseTestFailure.phase, "context-check");
  assert.equal(evidence[1].releaseContextObservation.events[0].nativeCode, "EPIPE");
  assert.deepEqual(assertionCounts, [1, 0], "existing fail-fast assertion ordering is unchanged");
  assert.equal(browser.listenerCount("disconnected"), 0);
});

test("late route rejection after close and disconnect is retained in the final snapshot", async () => {
  const previousStrict = process.env.E2E_STRICT;
  const previousLog = console.log;
  process.env.E2E_STRICT = "strict";
  const evidence = [];
  let handleRoute;
  let boundaryGuard;
  let rejectFetch;
  let fetchStarted;
  const started = new Promise((resolve) => { fetchStarted = resolve; });
  const context = Object.assign(new EventEmitter(), {
    request: { fetch: async () => assert.fail("no direct request is expected") },
    route: async (_pattern, handler) => { handleRoute = handler; }, close: async () => {},
  });
  const browser = Object.assign(new EventEmitter(), { newContext: async () => context });
  const options = releaseFixtureOptions(async () => {
    boundaryGuard = await installReleaseContextGuard(context, development);
    return boundaryGuard;
  });
  console.log = (line) => evidence.push(JSON.parse(line));
  try {
    await assert.rejects(options.browser[0]({ browser }, async () => {
      await browser.newContext();
      const handling = handleRoute({
        request: () => ({
          url: () => "https://api.hakwonplus.com/api/v1/clinic/participants/", method: () => "POST",
          postDataJSON: () => undefined, headerValue: async () => development.tenantCode,
          allHeaders: async () => ({ origin: development.webOrigin, "x-tenant-code": development.tenantCode }),
        }),
        fetch: () => { fetchStarted(); return new Promise((_resolve, reject) => { rejectFetch = reject; }); },
        abort: async () => {}, fulfill: async () => assert.fail("failed transport cannot fulfill"),
        continue: async () => assert.fail("API requests cannot escape the proxy"),
      });
      await started;
      context.emit("close"); browser.emit("disconnected");
      rejectFetch(new Error("route.fetch: Request context disposed."));
      await handling;
    }), /Release request rejected \[context-disposed\]/);
  } finally {
    console.log = previousLog;
    if (previousStrict === undefined) delete process.env.E2E_STRICT;
    else process.env.E2E_STRICT = previousStrict;
  }
  assert.equal(boundaryGuard.transport.readFetchRetries, 0);
  assert.equal(boundaryGuard.observation.data.events.at(-1).stage, "terminal");
  assert.equal(evidence.filter((line) => line.releaseApiMode).length, 1);
  const snapshots = evidence.filter((line) => line.releaseContextObservation).map((line) => line.releaseContextObservation);
  assert.deepEqual(snapshots.map((item) => item.snapshotSequence), [1, 2, 3]);
  assert.equal(snapshots.at(-1).events.at(-1).phase, "route-fetch");
  assert.equal(snapshots.at(-1).events.at(-1).stage, "terminal");
  assert.equal(evidence.at(-1).releaseTestFailure.phase, "context-check");
  assert.equal(browser.listenerCount("disconnected"), 0);
});

test("release lifecycle snapshots retain disconnect after context close and detach their listeners", async () => {
  const previousStrict = process.env.E2E_STRICT;
  process.env.E2E_STRICT = "strict";
  try {
    for (const order of ["disconnect-first", "context-first"]) {
      const observation = policyModule.createReleaseContextObservation(1);
      const guard = { observation, authentication: {}, observations: {}, transport: { readFetchRetries: 1 },
        requestTransportDiagnostics: [], beginClose: async () => {}, assertClean() {} };
      const context = Object.assign(new EventEmitter(), { request: {}, close: async () => {} });
      const page = new EventEmitter();
      const browser = Object.assign(new EventEmitter(), { newContext: async () => context });
      const evidence = [];
      const previousLog = console.log;
      console.log = (line) => evidence.push(JSON.parse(line));
      try {
        await releaseFixtureOptions(guard).browser[0]({ browser }, async () => {
          await browser.newContext(); context.emit("page", page);
          page.emit("console", { type: () => "error", text: () => "net::ERR_FAILED secret-token",
            location: () => ({ url: "https://api.hakwonplus.com/api/v1/parents/secret?token=hidden" }) });
          page.emit("pageerror", new TypeError("secret-name private-url"));
          page.emit("crash"); page.emit("close");
          if (order === "context-first") context.emit("close");
          browser.emit("disconnected");
          if (order === "disconnect-first") context.emit("close");
          context.emit("close"); browser.emit("disconnected");
        });
      } finally { console.log = previousLog; }
      const snapshots = evidence.map((line) => line.releaseContextObservation);
      const final = snapshots.at(-1);
      for (const phase of ["browser-console", "browser-pageerror", "page-crash", "page-close", "context-close", "browser-disconnected"]) {
        assert.equal(final.events.filter((event) => event.phase === phase).length, 1, `${order}: ${phase} recorded once`);
      }
      assert.deepEqual(final.events.slice(0, 2).map(({ category, sourceKind }) => ({ category, sourceKind })),
        [{ category: "network", sourceKind: "api" }, { category: "runtime", sourceKind: "unknown" }]);
      assert.equal(evidence.filter((line) => line.releaseApiMode).length, 1);
      assert.equal(browser.listenerCount("disconnected"), 0);
      assert.equal(context.listenerCount("page"), 0);
      for (const event of ["console", "pageerror", "crash", "close"]) assert.equal(page.listenerCount(event), 0);
      assert.doesNotMatch(JSON.stringify(evidence), /secret-token|secret-name|private-url|parents\/secret|hidden/);
    }
  } finally {
    if (previousStrict === undefined) delete process.env.E2E_STRICT;
    else process.env.E2E_STRICT = previousStrict;
  }
});

test("student-parent real-use creation follows mandatory account notice policy", () => {
  const source = readFileSync(new URL("../../e2e/helpers/qaStudentParentScenario.ts", import.meta.url), "utf8");
  assert.match(source, /initial_password:\s*QA_STUDENT_PASSWORD/);
  assert.doesNotMatch(source, /send_welcome_message:\s*false/);
  assert.doesNotMatch(source, /core\/change-password/);
  assert.match(source, /await loginApi\(request, student\.ps_number, student\.password\)/);
  assert.match(source, /parent_initial_password_mode:\s*"phone_last4"/);
  assert.match(source, /const parentPassword = parentPhone\.slice\(-4\)/);
  assert.match(source, /await loginApi\(request, parentPhone, parentPassword\)/);
});

test("student-parent real-use selects the intended child and uses supported clinic cleanup", () => {
  const scenarioSource = readFileSync(new URL("../../e2e/helpers/qaStudentParentScenario.ts", import.meta.url), "utf8");
  const clinicSource = readFileSync(new URL("../../e2e/student/student-parent-clinic-realuse.spec.ts", import.meta.url), "utf8");
  const childScopedSpecs = ["assessment", "community", "learning", "storage"].map((name) => (
    readFileSync(new URL(`../../e2e/student/student-parent-${name}-realuse.spec.ts`, import.meta.url), "utf8")
  ));

  assert.match(scenarioSource, /export async function selectParentStudentThroughUi/);
  assert.match(scenarioSource, /withStudentPhones\?: boolean/);
  for (const source of childScopedSpecs) {
    assert.match(source, /selectParentStudentThroughUi\(page,/);
  }
  assert.match(clinicSource, /createQaFamily\([^;]+\{ withStudentPhones: true \}\)/s);
  assert.match(clinicSource, /remove\(`\/clinic\/sessions\/\$\{sessionId\}\/`\)/);
  assert.doesNotMatch(clinicSource, /remove\(`\/clinic\/participants\//);
  assert.match(clinicSource, /verify clinic participant \$\{participantId\} absent/);
});

test("student-parent cleanup seals hard-delete storage cleanup before reporting success", () => {
  const source = readFileSync(new URL("../../e2e/helpers/qaStudentParentScenario.ts", import.meta.url), "utf8");

  assert.match(source, /export type QaFamilyCleanupResult/);
  assert.match(source, /expect\(deletion\.deleted\)\.toBe\(ids\.length\)/);
  assert.match(source, /expect\(deletion\.storage_cleanup\)\.toEqual\(\{ pending: 0, failed: 0 \}\)/);
  assert.match(source, /return deletion;/);
});

test("multipart diagnostic is dispatch-only and requires matching browser and sealed storage receipts", () => {
  const scope = "video-multipart-storage";
  const env = { ACADEMY_RELEASE_DIAGNOSTIC_SCOPE: scope, ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE: "1" };
  assert.throws(() => runner.readDiagnosticScope({ ...env, GITHUB_EVENT_NAME: "push" }));
  assert.throws(() => runner.readDiagnosticScope({ ...env, GITHUB_EVENT_NAME: "workflow_dispatch", ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE: "0" }));
  assert.equal(runner.readDiagnosticScope({ ...env, GITHUB_EVENT_NAME: "workflow_dispatch" }), scope);
  assert.equal(developmentRealUseCases[runner.VIDEO_MULTIPART_STORAGE_SPEC], undefined);
  const source = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");
  assert.match(source, /E2E_VIDEO_MULTIPART_SESSION_ID: multipartOnly \? String\(multipartStorage\.setup\.session_id\) : undefined/);
  assert.match(source, /E2E_VIDEO_MULTIPART_LECTURE_ID: multipartOnly \? String\(multipartStorage\.setup\.lecture_id\) : undefined/);
  const file = runner.VIDEO_MULTIPART_STORAGE_SPEC;
  const payload = {
    status: "YMATH_REALUSE_SCENARIO_READY", r2_scope_proven: true,
    synthetic_multipart_video: { session_id: 12, lecture_id: 4, objects: 0, uploads: 0 },
  };
  const sealed = runner.assertMultipartSetup(payload);
  assert.throws(() => runner.assertMultipartSetup({ ...payload, synthetic_multipart_video: { ...sealed, uploads: 1 } }));
  const browser = {
    schema: "development-video-multipart-browser/v2", uploadedPartCount: 2, expectedBytes: 105906176,
    ackLossCount: 1, samePartRetried: true, successfulPutCount: 3,
    completionStatus: 503, persistedStatus: "FAILED",
  };
  const report = (body, projectName = "chromium") => ({
    errors: [], stats: { expected: 1, unexpected: 0, flaky: 0, skipped: 0 },
    suites: [{ specs: [{ file, tests: [{
      expectedStatus: "passed", status: "expected", projectName, results: [{
        status: "passed", attachments: [{ name: "multipart-storage-browser", contentType: "application/json",
          body: Buffer.from(JSON.stringify(body)).toString("base64") }],
      }],
    }] }] }],
  });
  assert.deepEqual(runner.assertMultipartBrowserReport(report(browser)).browser, browser);
  assert.throws(() => runner.assertMultipartBrowserReport(report({ ...browser, persistedStatus: "UPLOADED" })));
  for (const mismatch of [{ ackLossCount: 0 }, { samePartRetried: false }, { successfulPutCount: 2 }, { unexpected: true }]) {
    assert.throws(() => runner.assertMultipartBrowserReport(report({ ...browser, ...mismatch })));
  }
  assert.throws(() => runner.assertMultipartBrowserReport(report(browser, "webkit")));
  const stored = { session_id: 12, objects: 1, uploads: 0, content_length: 105906176, batch_submitted: false, status: "FAILED" };
  assert.deepEqual(runner.assertMultipartReadback({ synthetic_multipart_video: stored }, sealed, browser), stored);
  for (const mismatch of [{ uploads: 1 }, { session_id: 13 }, { content_length: 105906175 }, { batch_submitted: true }]) {
    assert.throws(() => runner.assertMultipartReadback({ synthetic_multipart_video: { ...stored, ...mismatch } }, sealed, browser));
  }
  assert.throws(() => runner.assertMultipartReadback({ synthetic_multipart_video: stored }, sealed));
  const empty = { session_id: 12, objects: 0, uploads: 0 };
  assert.deepEqual(runner.assertMultipartReadback({ synthetic_multipart_video: empty }, sealed), empty);
});

test("development canary seals required-student two-slot self-cancellation and mock delivery", () => {
  const specName = "student-clinic-required-cancel-realuse.spec.ts";
  const spec = readFileSync(new URL(`../../e2e/student/${specName}`, import.meta.url), "utf8");
  const config = readFileSync(new URL("../../playwright.development-release.config.ts", import.meta.url), "utf8");
  const runnerSource = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");

  assert.match(config, /testMatch: diagnosticScope === "video-multipart-storage" \? \[VIDEO_MULTIPART_STORAGE_SPEC\]/);
  assert.match(config, /: diagnosticScope === "excel-learning-homework" \? \[\.\.\.EXCEL_LEARNING_HOMEWORK_SPECS\] : Object\.keys\(developmentRealUseCases\)/);
  assert.match(runnerSource, /Object\.entries\(developmentRealUseCases\)/);
  assert.equal(developmentRealUseCases[`student/${specName}`], 1);
  for (const required of [
    "/student/exams/${created.examId}/submit/",
    "/results/admin/clinic-targets/",
    "/clinic/participants/bulk-create/",
    "/set_status/",
    "/messaging/log/?scope=clinic&status=success&origin_id_prefix=",
    "provider_message_id",
    "mock-",
  ]) {
    assert.ok(spec.includes(required), `missing required clinic cancellation evidence: ${required}`);
  }
  assert.match(spec, /requested:\s*2/);
  assert.match(spec, /failed:\s*0/);
  assert.match(spec, /send_to:\s*"both"/);
  assert.doesNotMatch(spec, /\/messaging\/scheduled\//);
  assert.match(spec, /expect\(deliveryRows\)\.toHaveLength\(2\)/);
  assert.match(spec, /target_type\)\.sort\(\)\)\.toEqual\(\["parent", "student"\]\)/);
  assert.doesNotMatch(spec, /recipient_summary\)\)\.size\)\.toBe\(2\)/);
  assert.match(spec, /recipient_summary\.length > 0/);
  assert.match(spec, /template_summary\)\)\.size\)\.toBe\(1\)/);
  assert.match(spec, /template_summary\.length > 0/);
  const cleanupSource = spec.slice(
    spec.indexOf("async function cleanup("),
    spec.indexOf("test.describe.serial("),
  );
  const familyCleanupIndex = cleanupSource.indexOf("cleanupQaFamily(");
  const sessionCleanupIndex = cleanupSource.indexOf("created.clinicSessionIds");
  assert.ok(familyCleanupIndex >= 0 && sessionCleanupIndex > familyCleanupIndex,
    "family cleanup must remove participants before clinic session deletion");
  const chipLabel = spec.match(/chip_label:\s*"([^"]+)"/)?.[1] ?? "";
  assert.ok(chipLabel.length > 0 && [...chipLabel].length <= 2, "clinic chip_label must satisfy backend max_length=2");
  for (const createPath of [
    "/lectures/lectures/",
    "/lectures/sessions/",
    "/enrollments/session-enrollments/bulk_create/",
    "/clinic/sessions/",
  ]) {
    const escapedPath = createPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(spec, new RegExp(`${escapedPath}.*?\\}, \\[201\\]\\);`, "s"));
  }
});

test("student-parent real-use awaits and dismisses the actual initial-account prompts", () => {
  const promptSource = readFileSync(new URL("../../e2e/helpers/firstLoginGuide.ts", import.meta.url), "utf8");
  const scenarioSource = readFileSync(new URL("../../e2e/helpers/qaStudentParentScenario.ts", import.meta.url), "utf8");
  const accountSource = readFileSync(new URL("../../e2e/student/student-parent-account-realuse.spec.ts", import.meta.url), "utf8");
  const learningSource = readFileSync(new URL("../../e2e/student/student-parent-learning-realuse.spec.ts", import.meta.url), "utf8");
  const runnerSource = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");

  assert.match(promptSource, /getByRole\("dialog", \{ name: "비밀번호 변경 권장" \}\)/);
  assert.match(promptSource, /waitFor\(\{ state: "visible", timeout: 5_000 \}\)/);
  assert.match(promptSource, /getByRole\("button", \{ name: "위험을 이해했고 나중에", exact: true \}\)/);
  assert.doesNotMatch(promptSource, /isVisible\(\{ timeout:/);
  assert.match(scenarioSource, /await acknowledgeInitialAccountPromptsIfVisible\(page\);/);
  assert.match(scenarioSource, /export async function reloadStudentApp/);
  assert.match(accountSource, /gotoAndSettle\(page, `\$\{QA_BASE\}\/student\/profile`/);
  assert.doesNotMatch(accountSource, /loginThroughUi\(page, student\.ps_number, student\.password\);\s*await expect\(page\.locator\("\.stu-topbar__name"\)\)/s);
  assert.match(learningSource, /if \(!created\.videoId && created\.sessionId\)/);
  assert.match(learningSource, /if \(!created\.videoId && created\.lectureId\)/);
  assert.match(runnerSource, /"firstLoginGuide\.ts"/);
});

test("parent reset receipt uses the phone-free target and always restores the QA password", () => {
  const source = readFileSync(new URL("../../e2e/student/student-parent-account-realuse.spec.ts", import.meta.url), "utf8");

  assert.match(source, /target_id: `parent:\$\{student\.id\}`/);
  assert.doesNotMatch(source, /target_id: `parent:\$\{student\.id\}:\$\{family\.parentPhone\}`/);
  assert.match(source, /try \{[\s\S]*temp_password: staffParentPassword[\s\S]*\} finally \{[\s\S]*temp_password: family\.parentPassword/);
});

test("long-video proof propagates strict context teardown failures", () => {
  const source = readFileSync(new URL("../../e2e/student/video-playback-renewal.realuse.spec.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /Promise\.allSettled\(runs\.map\(\(\{ context \}\) => context\.close\(\)\)\)/);
  assert.match(source, /await Promise\.all\(runs\.map\(\(\{ context \}\) => context\.close\(\)\)\)/);
  assert.match(source, /const bootstrap = state\.bootstraps\.at\(-1\);/);
  assert.doesNotMatch(source, /const bootstrap = state\.bootstraps\[0\];/);
});

test("long-video proof serializes the reload and exit burst after concurrent playback", async () => {
  const source = readFileSync(new URL("../../e2e/student/video-playback-renewal.realuse.spec.ts", import.meta.url), "utf8");
  const gateSource = readFileSync(new URL("../../e2e/helpers/serialProofGate.ts", import.meta.url), "utf8");
  const gateModule = await import(
    `data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(gateSource)).toString("base64")}`
  );
  assert.match(source, /import \{ createSerialProofGate \} from "\.\.\/helpers\/serialProofGate"/);
  assert.doesNotMatch(source, /function createSerialProofGate/);
  assert.match(source, /const runReloadProof = createSerialProofGate\(\);/);
  assert.match(source, /await runReloadProof\(async \(\) => \{/);
  assert.match(source, /await page\.waitForLoadState\("networkidle", \{ timeout: 10_000 \}\);\s*await emitPagehideListenerSnapshot\(page, state\.viewport, "before-reload"\);\s*await page\.reload/s);
  assert.match(source, /finishStudent\(page, state, videoId, hlsPath, runReloadProof\)/);

  const events = [];
  const gate = gateModule.createSerialProofGate();
  const first = gate(async () => {
    events.push("first-start");
    throw new Error("first-failure");
  });
  const second = gate(async () => {
    events.push("second-start");
  });
  const outcomes = await Promise.allSettled([first, second]);
  assert.deepEqual(events, ["first-start"]);
  assert.deepEqual(outcomes.map((outcome) => outcome.status), ["rejected", "rejected"]);
});

test("pagehide diagnostic init script counts only pagehide add/remove calls and always delegates", () => {
  const source = readFileSync(new URL("../../e2e/student/video-playback-renewal.realuse.spec.ts", import.meta.url), "utf8");
  const marker = "await page.addInitScript(() => {";
  const start = source.indexOf(marker) + marker.length;
  const end = source.indexOf('\n  });\n  page.on("console"', start);
  assert.ok(start > marker.length - 1 && end > start, "pagehide diagnostic init script markers not found");
  const body = stripTypeScriptTypes(source.slice(start, end));

  const calls = [];
  const fakeWindow = {
    addEventListener(type) { calls.push(["add", type]); },
    removeEventListener(type) { calls.push(["remove", type]); },
  };
  new Function("window", body)(fakeWindow);

  fakeWindow.addEventListener("pagehide", () => {});
  fakeWindow.addEventListener("visibilitychange", () => {});
  fakeWindow.removeEventListener("pagehide", () => {});
  fakeWindow.removeEventListener("click", () => {});
  fakeWindow.addEventListener("pagehide", () => {});

  assert.deepEqual(fakeWindow.__pagehideDiag, { added: 2, removed: 1 },
    "only pagehide add/remove calls are counted, every other event type is ignored");
  assert.deepEqual(calls, [
    ["add", "pagehide"], ["add", "visibilitychange"], ["remove", "pagehide"], ["remove", "click"], ["add", "pagehide"],
  ], "the wrapper must always delegate to the real implementation, for every event type, unchanged");
});

test("each run has an independent non-published ownership capability", () => {
  assert.equal(typeof runner.createRunOwnership, "function");
  const env = { GITHUB_RUN_ID: "123", GITHUB_RUN_ATTEMPT: "1" };
  const first = runner.createRunOwnership(env);
  const second = runner.createRunOwnership(env);
  assert.match(first.capability, /^[a-f0-9]{64}$/);
  assert.notEqual(first.capability, second.capability);
  assert.notEqual(first.tenant, second.tenant);
  assert.throws(() => runner.createRunOwnership({ ...env, GITHUB_RUN_ID: "123-other" }));
  const source = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");
  assert.match(source, /OwnershipCapability: \[ownerCapability\]/);
  assert.match(source, /\{ tenant: crossTenant, capability: crossCapability \} = createRunOwnership/);
  assert.match(source, /writeEvidence\(false, \["development attempt unfinished; cleanup not proven"\]\)/);
  assert.match(source, /process\.on\("SIGTERM", interrupt\)/);
});

test("every pre-Inspect failure persists an allowlisted PII-free preflight bucket", async () => {
  assert.equal(typeof runner.runPreflightStages, "function");
  const names = ["process", "bundle", "governance", "iam", "document", "host", "ssm"];
  for (const failedStage of names) {
    const snapshots = [];
    const stages = names.map((name) => [name, async () => {
      if (name === failedStage) {
        throw new Error("C:/secret/path arn:secret principal-secret session-secret capability-secret password-secret student-name");
      }
    }]);
    await assert.rejects(() => runner.runPreflightStages(stages,
      (evidence) => snapshots.push(structuredClone(evidence)), "a".repeat(40)));
    const evidence = snapshots.at(-1);
    assert.equal(evidence.preflightStage, failedStage);
    assert.equal(evidence.terminalOutcome, "preflight_failed");
    assert.equal(evidence.passed, false);
    assert.deepEqual(evidence.failures, ["development preflight unfinished; cleanup not proven"]);
    assert.deepEqual(Object.keys(evidence.preflightChecks), names.slice(1));
    for (const [name, passed] of Object.entries(evidence.preflightChecks)) {
      assert.equal(passed, names.indexOf(name) < names.indexOf(failedStage));
    }
    const published = JSON.stringify(evidence);
    for (const forbidden of ["C:/secret/path", "arn:secret", "principal-secret", "session-secret",
      "capability-secret", "password-secret", "student-name"]) {
      assert.doesNotMatch(published, new RegExp(forbidden));
    }
  }
});

test("preflight writes an inert envelope before checks and marks only reviewed prerequisites", async () => {
  const snapshots = [];
  const names = ["process", "bundle", "governance", "iam", "document", "host", "ssm"];
  const evidence = await runner.runPreflightStages(names.map((name) => [name, async () => {}]),
    (current) => snapshots.push(structuredClone(current)), "not-a-reviewed-sha secret-path");
  assert.deepEqual(snapshots[0], {
    frontendSha: null,
    diagnosticOnly: false,
    diagnosticScope: "full-suite",
    selectedSpecs: null,
    backendGovernanceSha: null,
    backendReleaseId: null,
    apiDigest: null,
    instanceId: null,
    tenantCode: null,
    artifactSha256: null,
    cases: null,
    documentSha256: {},
    cleanup: null,
    crossTenantCleanup: null,
    crossPostCleanupInspectObservation: null,
    operationObservation: null,
    cleanupObservation: null,
    inspectObservation: null,
    postCleanupInspectOperationObservation: null,
    postCleanupInspectObservation: null,
    realUseObservation: null,
    realUseProcessObservation: null,
    apiTunnelProcessObservation: null,
    videoRuntimeObservation: null,
    postPlaybackInspectObservation: null,
    preflightStage: "process",
    preflightChecks: { bundle: false, governance: false, iam: false, document: false, host: false, ssm: false },
    terminalOutcome: "preflight_running",
    passed: false,
    failures: ["development preflight unfinished; cleanup not proven"],
  });
  assert.equal(evidence.preflightStage, "complete");
  assert.deepEqual(evidence.preflightChecks,
    { bundle: true, governance: true, iam: true, document: true, host: true, ssm: true });
  assert.equal(evidence.terminalOutcome, "qa_running");
  assert.doesNotMatch(JSON.stringify(snapshots), /not-a-reviewed-sha|secret-path/);
});

const targetedDiagnosticSpecs = [
  "student/student-parent-assessment-realuse.spec.ts",
  "student/student-parent-learning-realuse.spec.ts",
  "student/student-parent-homework-realuse.spec.ts",
];

function runtimeEvidenceFixture(untilInitialWriteOnly, diagnosticOnly = false, diagnosticScope = "full-suite") {
  const source = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");
  const start = source.indexOf("  const ownerParameters =");
  const end = untilInitialWriteOnly ? source.indexOf('  process.on("SIGINT", interrupt);', start)
    : source.indexOf('\n}\n\nif (process.argv[1]', start);
  assert.ok(start > 0 && end > start, "execute the unchanged post-preflight run body");
  const snapshots = [];
  const portChecks = [];
  const signals = [];
  let externalCalls = 0;
  const forbidden = () => { externalCalls++; assert.fail("runtime evidence test attempted external work"); };
  const deps = {
    diagnosticOnly, diagnosticScope,
    selectedSpecs: diagnosticScope === "excel-learning-homework" ? targetedDiagnosticSpecs
      : diagnosticScope === "video-multipart-storage" ? [runner.VIDEO_MULTIPART_STORAGE_SPEC] : null,
    assert, createFixedQaRunner: runner.createFixedQaRunner, cleanupEvidence: runner.cleanupEvidence,
    evidence: { preflightStage: "complete", passed: false },
    manifest: { releaseImageTag: "unit-release", images: { "academy-api": { digest: "unit-digest" } } },
    revision: "b".repeat(40), instanceId: "unit-instance", tenant: "qa-unit-primary", crossTenant: "qa-unit-cross",
    capability: "a".repeat(64), crossCapability: "b".repeat(64),
    bundle: "unit-bundle", fingerprint: "c".repeat(64), expectedDocuments: new Map([["unit-document", "unit-content"]]),
    sha: (value) => { assert.equal(value, "unit-content"); return "d".repeat(64); },
    process: { env: { GITHUB_SHA: "a".repeat(40) }, on: (name) => signals.push(`on:${name}`), off: (name) => signals.push(`off:${name}`) },
    persistEvidence: (value) => snapshots.push(JSON.parse(JSON.stringify(value))),
    artifactFingerprint: (value) => { assert.equal(value, "unit-bundle"); return "c".repeat(64); },
    assertFreePort: async (port) => { portChecks.push(port); throw new Error("private-controlled-pre-Setup-failure"); },
    aws: forbidden, ownedProcess: forbidden, serveArtifact: forbidden,
  };
  const terminalStart = source.indexOf('    process.off("SIGTERM", interrupt);', start);
  const terminalEnd = source.indexOf('\n  }\n}', terminalStart);
  assert.ok(terminalStart > start && terminalEnd > terminalStart);
  const terminalBody = source.slice(source.indexOf("\n", terminalStart) + 1, terminalEnd);
  const tail = untilInitialWriteOnly ? `return {
    writeEvidence, setCrossObservation(value) { crossPostCleanupInspectObservation = value; },
    finalize(values) {
      counts = values.counts; cleanup = values.cleanup; crossTenantCleanup = values.crossTenantCleanup;
      scenarioTenantId = values.scenarioTenantId ?? scenarioTenantId;
      crossScenarioTenantId = values.crossScenarioTenantId ?? crossScenarioTenantId;
      postCleanupInspectObservation = values.postCleanupInspectObservation;
      crossPostCleanupInspectObservation = values.crossPostCleanupInspectObservation;
      realUseObservation = values.realUseObservation; videoRuntimeObservation = values.videoRuntimeObservation;
      Object.assign(multipartStorage, values.multipartStorage);
      failures.push(...(values.failures || []));
      ${terminalBody}
    }
  };` : "";
  const execute = new Function(...Object.keys(deps), `"use strict"; return async () => {\n${source.slice(start, end)}\n${tail}\n};`)(...Object.values(deps));
  return { execute, snapshots, portChecks, signals, externalCalls: () => externalCalls };
}

test("actual runtime finalization requires both zero-residue receipts for the non-promotable multipart diagnostic", async () => {
  for (const missingPostCleanup of [false, true]) {
    const fixture = runtimeEvidenceFixture(true, true, "video-multipart-storage");
    const runtime = await fixture.execute();
    const empty = { session_id: 12, objects: 0, uploads: 0 };
    const finalize = () => runtime.finalize({
      counts: { expected: 1, unexpected: 0, flaky: 0, skipped: 0 },
      postCleanupInspectObservation: { proven: true },
      multipartStorage: {
        setup: { ...empty, lecture_id: 4 },
        browser: { uploadedPartCount: 2, expectedBytes: 105906176, ackLossCount: 1, samePartRetried: true, successfulPutCount: 3 },
        inspect: { session_id: 12, objects: 1, uploads: 0, content_length: 105906176, batch_submitted: false },
        cleanup: empty,
        postCleanup: missingPostCleanup ? null : empty,
      },
    });
    if (missingPostCleanup) assert.throws(finalize, /Development release gate failed/);
    else assert.doesNotThrow(finalize);
    assert.equal(fixture.snapshots.at(-1).terminalOutcome, missingPostCleanup ? "qa_failed" : "diagnostic_passed");
    assert.equal(fixture.snapshots.at(-1).passed, false);
    assert.equal(fixture.externalCalls(), 0);
  }
});

test("diagnostic full-suite mode accepts only the exact opt-in on workflow_dispatch", () => {
  assert.equal(typeof runner.readDiagnosticFullSuiteMode, "function");
  for (const event of [undefined, "push", "workflow_dispatch"]) {
    for (const flag of [undefined, "0"]) {
      assert.equal(runner.readDiagnosticFullSuiteMode({ GITHUB_EVENT_NAME: event,
        ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE: flag }), false);
    }
  }
  assert.equal(runner.readDiagnosticFullSuiteMode({ GITHUB_EVENT_NAME: "workflow_dispatch",
    ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE: "1" }), true);
  for (const flag of ["", "true", "false", "01", " 1", "1 ", "private-flag", true, 1, null]) {
    assert.throws(() => runner.readDiagnosticFullSuiteMode({ GITHUB_EVENT_NAME: "workflow_dispatch",
      ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE: flag }), { message: "Invalid development diagnostic full-suite flag" });
  }
  for (const event of [undefined, "push", "pull_request", "private-event"]) {
    assert.throws(() => runner.readDiagnosticFullSuiteMode({ GITHUB_EVENT_NAME: event,
      ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE: "1" }), { message: "Development diagnostic full suite requires workflow_dispatch" });
  }
});

test("diagnostic scope is closed and targeted scope requires the diagnostic dispatch opt-in", () => {
  assert.equal(typeof runner.readDiagnosticScope, "function");
  assert.deepEqual(runner.EXCEL_LEARNING_HOMEWORK_SPECS, targetedDiagnosticSpecs);
  assert.equal(Object.isFrozen(runner.EXCEL_LEARNING_HOMEWORK_SPECS), true);
  for (const scope of [undefined, "full-suite"]) {
    assert.equal(runner.readDiagnosticScope({ ACADEMY_RELEASE_DIAGNOSTIC_SCOPE: scope }), "full-suite");
  }
  const valid = { ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE: "1", GITHUB_EVENT_NAME: "workflow_dispatch" };
  assert.equal(runner.readDiagnosticScope({ ...valid, ACADEMY_RELEASE_DIAGNOSTIC_SCOPE: "excel-learning-homework" }), "excel-learning-homework");
  for (const scope of ["", "full-suite ", "private-scope", true, 1, null, {}, []]) {
    assert.throws(() => runner.readDiagnosticScope({ ...valid, ACADEMY_RELEASE_DIAGNOSTIC_SCOPE: scope }),
      { message: "Invalid development diagnostic scope" });
  }
  for (const flag of [undefined, "0", "private-flag"]) {
    assert.throws(() => runner.readDiagnosticScope({ ...valid,
      ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE: flag, ACADEMY_RELEASE_DIAGNOSTIC_SCOPE: "excel-learning-homework" }),
    /Targeted development diagnostics require diagnostic mode|Invalid development diagnostic full-suite flag/);
  }
  assert.throws(() => runner.readDiagnosticScope({ ...valid, GITHUB_EVENT_NAME: "push",
    ACADEMY_RELEASE_DIAGNOSTIC_SCOPE: "excel-learning-homework" }), /requires workflow_dispatch/);
});

test("diagnostic validation in the actual run preserves initial evidence before rejecting any external work", async () => {
  const source = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");
  const start = source.indexOf("export async function run() {") + "export async function run() {".length;
  const end = source.indexOf("  const ownerParameters =", start);
  assert.ok(start > 0 && end > start);
  for (const env of [
    { ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE: "private-flag", GITHUB_EVENT_NAME: "workflow_dispatch" },
    { ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE: "1", GITHUB_EVENT_NAME: "private-event" },
    ...["0", "1"].flatMap(flag => ["", "private-scope", null].map(scope => ({ ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE: flag,
      GITHUB_EVENT_NAME: "workflow_dispatch", ACADEMY_RELEASE_DIAGNOSTIC_SCOPE: scope }))),
    { ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE: "0", GITHUB_EVENT_NAME: "workflow_dispatch",
      ACADEMY_RELEASE_DIAGNOSTIC_SCOPE: "excel-learning-homework" },
    { ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE: "1", GITHUB_EVENT_NAME: "push",
      ACADEMY_RELEASE_DIAGNOSTIC_SCOPE: "excel-learning-homework" },
  ]) {
    const snapshots = [];
    let externalCalls = 0;
    const forbidden = () => { externalCalls++; assert.fail("diagnostic validation attempted external work"); };
    const deps = {
      path: { join: () => "unit-evidence", dirname: () => "unit-artifact" }, ROOT: "unit-root", fs: { mkdirSync() {} },
      writeQaCheckpoint: (_path, value) => snapshots.push(structuredClone(value)),
      // Execute the real run prelude and real preflight implementation, with only effects intercepted.
      runPreflightStages: runner.runPreflightStages, process: { env },
      assertOfficialReleaseContext: forbidden, aws: forbidden, binarySafeSsmEnvironment: forbidden,
    };
    const execute = new Function(...Object.keys(deps), `return async () => {${source.slice(start, end)}};`)(...Object.values(deps));
    await assert.rejects(execute(), /Invalid development diagnostic full-suite flag|requires workflow_dispatch|Invalid development diagnostic scope|Targeted development diagnostics require diagnostic mode/);
    assert.equal(externalCalls, 0);
    assert.equal(snapshots[0].terminalOutcome, "preflight_running");
    const final = snapshots.at(-1);
    assert.equal(final.terminalOutcome, "preflight_failed");
    for (const snapshot of snapshots) {
      assert.equal(snapshot.diagnosticOnly, env.ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE === "1");
      const requestedScope = env.ACADEMY_RELEASE_DIAGNOSTIC_SCOPE;
      assert.equal(snapshot.diagnosticScope, requestedScope === undefined ? "full-suite"
        : requestedScope === "excel-learning-homework" ? requestedScope : null);
      assert.deepEqual(snapshot.selectedSpecs, requestedScope === "excel-learning-homework" ? targetedDiagnosticSpecs : null);
      assert.equal(snapshot.passed, false);
      for (const key of ["frontendSha", "cases", "cleanup", "crossTenantCleanup", "realUseObservation"]) assert.equal(snapshot[key], null);
      assert.ok(Object.values(snapshot.preflightChecks).every((passed) => passed === false));
    }
    assert.doesNotMatch(JSON.stringify(snapshots), /private-flag|private-event|private-scope/);
  }
});

test("diagnostic preflight retains its closed mode through every stage without executing QA", async () => {
  const names = ["process", "bundle", "governance", "iam", "document", "host", "ssm"];
  for (const scope of ["full-suite", "excel-learning-homework"]) {
    const snapshots = [];
    const evidence = await runner.runPreflightStages(names.map((name) => [name, async () => {}]),
      (value) => snapshots.push(structuredClone(value)), "a".repeat(40),
      { ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE: "1", GITHUB_EVENT_NAME: "workflow_dispatch", ACADEMY_RELEASE_DIAGNOSTIC_SCOPE: scope });
    assert.equal(evidence.terminalOutcome, "qa_running");
    assert.ok(snapshots.every((value) => value.diagnosticOnly === true && value.passed === false));
    for (const value of snapshots) {
      assert.equal(value.diagnosticScope, scope);
      assert.deepEqual(value.selectedSpecs, scope === "excel-learning-homework" ? targetedDiagnosticSpecs : null);
    }
    assert.ok(snapshots.every((value) => value.failures.includes("diagnostic full suite is non-promotable; normal release gate remains required")));
  }
});

test("diagnostic finalization and CLI fail closed even when all 47 cases and cleanup otherwise pass", async () => {
  const source = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");
  const cliCatch = source.split("\n").find((line) => line.trim().startsWith("run().catch("));
  assert.ok(cliCatch, "execute the real CLI failure exit path");
  const report = completeFlowReport();
  const successful = {
    counts: assertReleaseSummary(report), cleanup: { remaining: { tenants: 0, users: 0 } },
    crossTenantCleanup: { remaining: { tenants: 0, users: 0 } },
    postCleanupInspectObservation: { tenantRemainingZero: true, userRemainingZero: true },
    crossPostCleanupInspectObservation: { tenantRemainingZero: true, userRemainingZero: true },
    realUseObservation: { stats: report.stats, longVideo: { verified: true } },
    videoRuntimeObservation: { verified: true },
  };
  for (const diagnosticOnly of [false, true]) {
    const fixture = runtimeEvidenceFixture(true, diagnosticOnly);
    const state = await fixture.execute();
    const processResult = { exitCode: 0 };
    const errors = [];
    await new Function("run", "process", "console", `return ${cliCatch.trim()}`)(
      async () => state.finalize(successful), processResult, { error: (value) => errors.push(value) });
    const terminal = fixture.snapshots.at(-1);
    assert.equal(terminal.diagnosticOnly, diagnosticOnly);
    assert.equal(terminal.diagnosticScope, "full-suite");
    assert.equal(terminal.selectedSpecs, null);
    assert.equal(terminal.passed, !diagnosticOnly);
    assert.equal(terminal.terminalOutcome, diagnosticOnly ? "qa_failed" : "passed");
    assert.equal(processResult.exitCode, diagnosticOnly ? 1 : 0);
    assert.equal(errors.length, diagnosticOnly ? 1 : 0);
    assert.deepEqual(terminal.cases, successful.counts);
    assert.deepEqual(terminal.realUseObservation, successful.realUseObservation);
    assert.deepEqual(terminal.cleanup.remaining, successful.cleanup.remaining);
    assert.deepEqual(terminal.crossTenantCleanup.remaining, successful.crossTenantCleanup.remaining);
    assert.deepEqual(terminal.failures, diagnosticOnly
      ? ["diagnostic full suite is non-promotable; normal release gate remains required"] : []);
    assert.equal(fixture.externalCalls(), 0);
  }
});

test("diagnostic targeted all-three-pass results retain truthful stats and cleanup but the actual CLI still exits one", async () => {
  const report = completeFlowReport();
  const selected = targetedDiagnosticSpecs.map(file => file.split("/").at(-1));
  report.suites = report.suites.filter(suite => selected.includes(suite.file));
  report.stats = { expected: 3, unexpected: 0, skipped: 0, flaky: 0 };
  assert.throws(() => assertReleaseSummary(report), "targeted success cannot satisfy the required 44-case release gate");
  const observation = runner.observeReleaseTestResult(JSON.stringify(report));
  assert.deepEqual(observation.stats, report.stats);
  const fixture = runtimeEvidenceFixture(true, true, "excel-learning-homework");
  const state = await fixture.execute();
  state.writeEvidence(true);
  assert.equal(fixture.snapshots.at(-1).passed, false);
  const source = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");
  const cliCatch = source.split("\n").find(line => line.trim().startsWith("run().catch("));
  assert.ok(cliCatch);
  const processResult = { exitCode: 0 };
  await new Function("run", "process", "console", `return ${cliCatch.trim()}`)(
    async () => state.finalize({ counts: null, realUseObservation: observation,
      cleanup: { remaining: { tenants: 0, users: 0 } }, crossTenantCleanup: { remaining: { tenants: 0, users: 0 } },
      postCleanupInspectObservation: { tenantRemainingZero: true, userRemainingZero: true },
      crossPostCleanupInspectObservation: { tenantRemainingZero: true, userRemainingZero: true },
      failures: ["development identity/setup/real-use failed"],
    }), processResult, { error() {} });
  const terminal = fixture.snapshots.at(-1);
  assert.equal(processResult.exitCode, 1);
  assert.equal(terminal.diagnosticOnly, true);
  assert.equal(terminal.diagnosticScope, "excel-learning-homework");
  assert.deepEqual(terminal.selectedSpecs, targetedDiagnosticSpecs);
  assert.equal(terminal.passed, false);
  assert.equal(terminal.terminalOutcome, "qa_failed");
  assert.equal(terminal.cases, null);
  assert.deepEqual(terminal.realUseObservation.stats, report.stats);
  assert.deepEqual(terminal.cleanup.remaining, { tenants: 0, users: 0 });
  assert.deepEqual(terminal.crossTenantCleanup.remaining, { tenants: 0, users: 0 });
  assert.deepEqual(terminal.failures, ["development identity/setup/real-use failed",
    "diagnostic full suite is non-promotable; normal release gate remains required"]);
  assert.equal(fixture.externalCalls(), 0);
});

test("diagnostic evidence preserves actual failure counts and cleanup without accepting a passing write", async () => {
  const fixture = runtimeEvidenceFixture(true, true);
  const state = await fixture.execute();
  state.writeEvidence(true);
  assert.equal(fixture.snapshots.at(-1).passed, false);
  const stats = { expected: 7, unexpected: 1, skipped: 33, flaky: 0 };
  assert.throws(() => state.finalize({ counts: null,
    cleanup: { remaining: { tenants: 0, users: 0 } }, crossTenantCleanup: { remaining: { tenants: 0, users: 0 } },
    realUseObservation: { stats }, failures: ["development identity/setup/real-use failed"],
  }), /Development release gate failed/);
  const terminal = fixture.snapshots.at(-1);
  assert.deepEqual(terminal.realUseObservation.stats, stats);
  assert.equal(terminal.cases, null);
  assert.deepEqual(terminal.failures, ["development identity/setup/real-use failed",
    "diagnostic full suite is non-promotable; normal release gate remains required"]);
  assert.deepEqual(terminal.cleanup.remaining, { tenants: 0, users: 0 });
  assert.deepEqual(terminal.crossTenantCleanup.remaining, { tenants: 0, users: 0 });
  assert.equal(fixture.externalCalls(), 0);
});

test("initial runtime evidence executes with null cross cleanup and retains later observation", async () => {
  const fixture = runtimeEvidenceFixture(true);
  const state = await fixture.execute();
  assert.equal(fixture.snapshots.length, 1);
  const initial = fixture.snapshots[0];
  assert.equal(initial.crossPostCleanupInspectObservation, null);
  assert.equal(initial.crossTenantCleanup, null);
  assert.equal(initial.postCleanupInspectObservation, null);
  assert.equal(initial.cases, null);
  assert.equal(initial.passed, false);
  assert.equal(initial.terminalOutcome, "qa_running");
  assert.deepEqual(initial.failures, ["development attempt unfinished; cleanup not proven"]);
  const observed = { tenantIdMatches: true, tenantRemainingZero: true, userRemainingZero: true };
  state.setCrossObservation(observed);
  state.writeEvidence(false);
  assert.deepEqual(fixture.snapshots[1].crossPostCleanupInspectObservation, observed);
  assert.equal(fixture.snapshots[1].passed, false);
  assert.equal(fixture.externalCalls(), 0);
  assert.deepEqual(fixture.signals, []);
  assert.doesNotMatch(JSON.stringify(fixture.snapshots), /private-/);
});

test("runtime evidence survives a controlled pre-Setup failure through the actual finally body", async () => {
  const fixture = runtimeEvidenceFixture(false);
  await assert.rejects(fixture.execute(), /Development release gate failed; see PII-free evidence/);
  assert.equal(fixture.snapshots.length, 2, "initial runtime and terminal failure must both persist");
  assert.deepEqual(fixture.portChecks, [18000]);
  assert.equal(fixture.externalCalls(), 0, "no AWS, Setup, process, or server call is permitted");
  assert.deepEqual(fixture.signals, ["on:SIGINT", "on:SIGTERM", "off:SIGINT", "off:SIGTERM"]);
  const terminal = fixture.snapshots[1];
  assert.equal(terminal.terminalOutcome, "qa_failed");
  assert.equal(terminal.passed, false);
  for (const key of ["cleanup", "crossTenantCleanup", "postCleanupInspectObservation", "crossPostCleanupInspectObservation", "realUseObservation"]) {
    assert.equal(terminal[key], null, `${key} must not invent completion before Setup`);
  }
  assert.deepEqual(terminal.failures, ["development identity/setup/real-use failed"]);
  assert.doesNotMatch(JSON.stringify(fixture.snapshots), /private-/);
});

test("fixed-document operation failures expose only allowlisted PII-free observations", () => {
  assert.equal(typeof runner.observeFixedOperationResult, "function");
  const sessionId = "session-secret-123";
  const result = runner.observeFixedOperationResult("Inspect", {
    code: 1,
    stdout: [
      `Starting session with SessionId: ${sessionId}`,
      JSON.stringify({
        status: "DEVELOPMENT_QA_FAILED",
        error_type: "AssertionError",
        failure_stage: "inspect_residue",
        tenant_id: 72,
        residue: { activity_audits: 1, outstanding_tokens: 2, listeners: 3, processes: 4, r2_objects: 5, ai_jobs: 6, ai_results: 6, ai_redis_keys: 24 },
      }),
      "raw-output-secret student-name token-secret capability-secret password-secret",
    ].join("\n"),
  });

  assert.deepEqual(result.observation, {
    action: "Inspect",
    exitCode: 1,
    jsonLineCount: 1,
    sessionIdObserved: true,
    payloadStatus: "DEVELOPMENT_QA_FAILED",
    errorType: "AssertionError",
    failureStage: "inspect_residue",
    tenantId: 72,
    residue: { activity_audits: 1, outstanding_tokens: 2, listeners: 3, processes: 4, r2_objects: 5, ai_jobs: 6, ai_results: 6, ai_redis_keys: 24 },
  });
  const published = JSON.stringify(result.observation);
  for (const forbidden of [sessionId, "student-name", "token-secret", "capability-secret", "password-secret", "raw-output-secret"]) {
    assert.doesNotMatch(published, new RegExp(forbidden));
  }
});

test("fixed-document operation observation preserves malformed and multiple JSON fail-closed signals", () => {
  const malformed = runner.observeFixedOperationResult("Setup", { code: 0, stdout: "{malformed" });
  assert.deepEqual(malformed.observation, {
    action: "Setup",
    exitCode: 0,
    jsonLineCount: 1,
    sessionIdObserved: false,
    payloadStatus: null,
    errorType: null,
    failureStage: null,
    tenantId: null,
    residue: null,
  });
  assert.ok(malformed.parseError);
  assert.equal(malformed.payload, null);

  const multiple = runner.observeFixedOperationResult("Cleanup", {
    code: 0,
    stdout: '{"status":"YMATH_REALUSE_SCENARIO_DESTROYED"}\n{"status":"DEVELOPMENT_QA_FAILED"}',
  });
  assert.equal(multiple.observation.jsonLineCount, 2);
  assert.equal(multiple.payload, null);
  assert.equal(multiple.parseError, null);
});

test("fixed-document operation observation rejects unreviewed values", () => {
  const result = runner.observeFixedOperationResult("DeleteEverything", {
    code: 999,
    stdout: JSON.stringify({ status: "student-name", error_type: "SecretProviderError" }),
  });
  assert.deepEqual(result.observation, {
    action: null,
    exitCode: null,
    jsonLineCount: 1,
    sessionIdObserved: false,
    payloadStatus: null,
    errorType: null,
    failureStage: null,
    tenantId: null,
    residue: null,
  });
  assert.doesNotMatch(JSON.stringify(result.observation), /DeleteEverything|student-name|SecretProviderError/);
});

test("Cleanup and post-cleanup Inspect failures retain only exact safe stage, tenant id, and numeric residue", () => {
  const residue = { activity_audits: 0, outstanding_tokens: 1, listeners: 0, processes: 0, r2_objects: 2, ai_jobs: 1, ai_results: 1, ai_redis_keys: 4 };
  const payload = {
    status: "DEVELOPMENT_QA_FAILED", error_type: "AssertionError",
    failure_stage: "cleanup_r2", tenant_id: 72, residue,
  };
  for (const action of ["Cleanup", "Inspect"]) {
    const observed = runner.observeFixedOperationResult(action, { code: 1, stdout: JSON.stringify(payload) });
    assert.deepEqual(observed.observation, {
      action, exitCode: 1, jsonLineCount: 1, sessionIdObserved: false,
      payloadStatus: "DEVELOPMENT_QA_FAILED", errorType: "AssertionError",
      failureStage: "cleanup_r2", tenantId: 72, residue,
    });
    if (action === "Cleanup") assert.throws(() => assertCleanup(observed.payload, "qa-safe", 72));
    else assert.throws(() => runner.assertPostCleanupInspect(observed.payload, "qa-safe", 72, {
      releaseImageTag: "release", images: { "academy-api": { digest: "sha256:digest" } },
    }));
    assert.equal(observed.observation.failureStage, "cleanup_r2", "throwing assertion must not erase diagnostics");
  }
  const preIdentityFailure = runner.observeFixedOperationResult("Inspect", { code: 1, stdout: JSON.stringify({
    ...payload, error_type: "PrivateProviderError", failure_stage: "bootstrap", tenant_id: 0,
  }) }).observation;
  assert.equal(preIdentityFailure.tenantId, 0, "pre-identity failures preserve the exact zero tenant id");
  assert.equal(preIdentityFailure.errorType, "OtherError", "unreviewed error classes are generalized");
  assert.doesNotMatch(JSON.stringify(preIdentityFailure), /PrivateProviderError/);

  for (const invalid of [
    { ...payload, failure_stage: "private-provider-stage" },
    { ...payload, tenant_id: -1 },
    { ...payload, tenant_id: Number.MAX_SAFE_INTEGER + 1 },
    { ...payload, residue: { ...residue, r2_objects: "2" } },
    { ...payload, residue: Object.fromEntries(Object.entries(residue).filter(([key]) => key !== "r2_objects")) },
    { ...payload, residue: { ...residue, private_count: 1 } },
    { ...payload, provider_error: "student-name token-secret" },
  ]) {
    const observation = runner.observeFixedOperationResult("Cleanup", { code: 1, stdout: JSON.stringify(invalid) }).observation;
    assert.equal(observation.payloadStatus, null);
    assert.equal(observation.errorType, null);
    assert.equal(observation.failureStage, null);
    assert.equal(observation.tenantId, null);
    assert.equal(observation.residue, null);
    assert.doesNotMatch(JSON.stringify(observation), /private-provider|student-name|token-secret/);
  }

  const source = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");
  assert.ok(source.indexOf("cleanupObservation = observed.observation") < source.indexOf("assert.equal(result.code"));
  assert.match(source, /postCleanupInspectOperationObservation, postCleanupInspectObservation/);
});

test("failed Setup captures only an exact positive safe-schema tenant id for final cleanup", () => {
  const residue = { activity_audits: 0, outstanding_tokens: 0, listeners: 0, processes: 0, r2_objects: 0,
    ai_jobs: 0, ai_results: 0, ai_redis_keys: 0 };
  const validFailure = runner.observeFixedOperationResult("Setup", { code: 1, stdout: JSON.stringify({
    status: "DEVELOPMENT_QA_FAILED", error_type: "AssertionError",
    failure_stage: "setup_readback", tenant_id: 73, residue,
  }) });
  assert.equal(runner.setupTenantIdFromOperation("Setup", validFailure, "qa-safe"), 73);
  const validSuccess = runner.observeFixedOperationResult("Setup", { code: 0, stdout: JSON.stringify({
    status: "YMATH_REALUSE_SCENARIO_READY", tenant_code: "qa-safe", tenant_id: 74,
  }) });
  assert.equal(runner.setupTenantIdFromOperation("Setup", validSuccess, "qa-safe"), 74);

  for (const [action, payload] of [
    ["Setup", { ...validFailure.payload, tenant_id: 0 }],
    ["Setup", { ...validFailure.payload, tenant_id: -1 }],
    ["Setup", { ...validFailure.payload, tenant_code: "qa-safe" }],
    ["Cleanup", validFailure.payload],
    ["Inspect", validFailure.payload],
  ]) {
    const observed = runner.observeFixedOperationResult(action, { code: 1, stdout: JSON.stringify(payload) });
    assert.equal(runner.setupTenantIdFromOperation(action, observed, "qa-safe"), null);
  }

  const source = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");
  assert.ok(source.indexOf("scenarioTenantId = capturedSetupTenantId") < source.indexOf("assert.equal(result.code"));
  assert.match(source, /operation\("Cleanup",\s*scenarioTenantId\)/);
  assert.match(source, /operation\("Inspect",\s*scenarioTenantId,\s*"post-cleanup"\)/);
});

test("Inspect match evidence records booleans without publishing compared values", () => {
  assert.equal(typeof runner.inspectMatchObservation, "function");
  const manifest = { releaseImageTag: "release-secret", images: { "academy-api": { digest: "sha256:digest-secret" } } };
  const inspected = {
    status: "DEVELOPMENT_QA_IDENTITY_PASS",
    remaining: { tenants: 0, users: 0 },
    release_id: manifest.releaseImageTag,
    digest: manifest.images["academy-api"].digest,
  };
  assert.deepEqual(runner.inspectMatchObservation(inspected, manifest), {
    statusMatches: true,
    remainingZero: true,
    releaseMatches: true,
    digestMatches: true,
  });
  const invalid = [
    [{ ...inspected, status: "DEVELOPMENT_QA_FAILED" }, "statusMatches"],
    [{ ...inspected, remaining: { tenants: 0, users: 1 } }, "remainingZero"],
    [{ ...inspected, release_id: "other-release" }, "releaseMatches"],
    [{ ...inspected, digest: "sha256:other-digest" }, "digestMatches"],
  ];
  for (const [payload, expectedFalse] of invalid) {
    const observation = runner.inspectMatchObservation(payload, manifest);
    assert.equal(observation[expectedFalse], false);
    assert.equal(Object.values(observation).filter((value) => value === false).length, 1);
    assert.doesNotMatch(JSON.stringify(observation), /release-secret|digest-secret|other-release|other-digest/);
  }
});

test("development Playwright arguments bound only the owned child and preserve all CLI inputs", () => {
  const input = ["fixture-cli.js", "test", "--config=fixture.config.cjs", "--project=api-only"];
  assert.deepEqual(runner.developmentPlaywrightNodeArgs(input), ["--max-http-header-size=65536", ...input]);
  assert.deepEqual(input, ["fixture-cli.js", "test", "--config=fixture.config.cjs", "--project=api-only"]);
  const source = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");
  assert.match(source, /tests = ownedProcess\(process\.execPath, developmentPlaywrightNodeArgs\(\[path\.join\(ROOT, "node_modules\/@playwright\/test\/cli\.js"\), "test", "--config=playwright\.development-release\.config\.ts"\]\),/);
  assert.doesNotMatch(source, /NODE_OPTIONS|insecureHTTPParser|insecure-http-parser/);
});

test("actual Playwright API-only worker inherits the bounded header cap: loopback 32KiB fails default, passes 64KiB, and 80KiB fails", { timeout: 45_000 }, async () => {
  const temporaryRoot = realpathSync(tmpdir());
  const directory = mkdtempSync(join(temporaryRoot, "academy-header-cap-"));
  const config = join(directory, "playwright.config.cjs");
  const playwright = createRequire(import.meta.url).resolve("@playwright/test");
  const guardPath = fileURLToPath(new URL("../../e2e/helpers/releaseApiBoundary.ts", import.meta.url));
  const cli = fileURLToPath(new URL("../../node_modules/@playwright/test/cli.js", import.meta.url));
  let requests = 0, active;
  const server = http.createServer((request, response) => {
    requests++;
    const size = request.url === "/bytes/32768" ? 32768 : request.url === "/bytes/81920" ? 81920 : 0;
    if (!size) { response.writeHead(400); response.end(); return; }
    response.writeHead(200, { "x-synthetic-padding": "x".repeat(size), "content-type": "text/plain", connection: "close" });
    response.end("ok");
  });
  try {
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    writeFileSync(join(directory, "header-cap.spec.cjs"), `
const { test, expect } = require(${JSON.stringify(playwright)});
const http = require('node:http');
const { readFileSync } = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');
test('bounded real API transport in the Playwright worker', async ({ request }, testInfo) => {
  const source = stripTypeScriptTypes(readFileSync(${JSON.stringify(guardPath)}, 'utf8'));
  const policy = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  const metadata = testInfo.config.metadata;
  let status = null, bodyBytes = null, nativeKind = null;
  try {
    const response = await request.get(metadata.url, { maxRedirects: 0, maxRetries: 0, timeout: 5000 });
    status = response.status(); bodyBytes = (await response.body()).length;
  } catch (error) { nativeKind = policy.safeNativeTransportKind(error); }
  const probe = { maxHeaderBytes: http.maxHeaderSize, status, bodyBytes, nativeKind };
  console.log(JSON.stringify({ headerCapProbe: probe }));
  expect(probe).toEqual(metadata.expected);
});
`);
    for (const [headerBytes, raised, expected] of [
      [32768, false, { maxHeaderBytes: 16384, status: null, bodyBytes: null, nativeKind: "http-header-overflow" }],
      [32768, true, { maxHeaderBytes: 65536, status: 200, bodyBytes: 2, nativeKind: null }],
      [81920, true, { maxHeaderBytes: 65536, status: null, bodyBytes: null, nativeKind: "http-header-overflow" }],
    ]) {
      writeFileSync(config, "module.exports = " + JSON.stringify({ testDir: directory, testMatch: "header-cap.spec.cjs",
        outputDir: join(directory, "results"), retries: 0, workers: 1, timeout: 10_000, reporter: [["json"]],
        use: { trace: "off", screenshot: "off", video: "off" },
        metadata: { url: `http://127.0.0.1:${server.address().port}/bytes/${headerBytes}`, expected } }) + ";\n");
      const args = [cli, "test", `--config=${config}`];
      active = runner.ownedProcess(process.execPath, raised ? runner.developmentPlaywrightNodeArgs(args) : args, {}, 10_000, 1000);
      const result = await active.done;
      const report = JSON.parse(result.stdout);
      const output = report.suites[0].specs[0].tests[0].results[0].stdout;
      const probe = output.map(entry => JSON.parse(entry.text)).find(value => value.headerCapProbe)?.headerCapProbe;
      assert.deepEqual(probe, expected);
      assert.equal(result.code, 0);
      assert.equal(report.stats.expected, 1);
      assert.equal(report.stats.unexpected, 0);
      console.log(JSON.stringify({ loopbackHeaderCap: { syntheticHeaderBytes: headerBytes, ...probe } }));
    }
    assert.equal(requests, 3, "no redirect, retry or mutation replay");
  } finally {
    if (active) { active.stop(); await active.done; }
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    assert.equal(dirname(realpathSync(directory)), temporaryRoot, "remove only the owned temporary fixture directory");
    rmSync(directory, { recursive: true, force: true });
  }
});

test("header-overflow classification and official evidence preserve only the closed kind", () => {
  const observer = policyModule.createReleaseContextObservation(1);
  for (const error of [new Error("Parse Error: Header overflow"),
    new Error("route.fetch: Parse Error: Header overflow\nCall log:\nhttps://private.invalid/?token=private-secret"),
    new Error("apiRequestContext.get: Parse Error: Header overflow\nAuthorization: private-secret"),
    Object.assign(new Error("private-secret"), { code: "HPE_HEADER_OVERFLOW" })]) {
    const nativeKind = policyModule.safeNativeTransportKind(error);
    assert.equal(nativeKind, "http-header-overflow");
    observer.record({ phase: "route-handler", stage: "terminal", method: "GET", pathTemplate: null, nativeKind,
      nativeCode: policyModule.safeNativeTransportCode(error),
      publicProvider: { providerClass: "youtube.com", resourceKind: "embed", operation: "fetch", httpStatus: null } });
  }
  const observe = payload => observeReleaseTestResult(JSON.stringify(contextReport([{ releaseContextObservation: payload }], "public-video-realuse.spec.ts")));
  const snapshot = observer.snapshot();
  const observed = observe(snapshot);
  assert.equal(observed.rejectedContextObservationCount, 0);
  assert.equal(observed.contextObservations[0].events.length, 4);
  assert.ok(observed.contextObservations[0].events.every(event => event.nativeKind === "http-header-overflow" && event.nativeCode === "other"));
  assert.doesNotMatch(JSON.stringify(observed), /private-secret|private\.invalid|Authorization|HPE_HEADER_OVERFLOW/);
  for (const error of [new Error("private-secret Header overflow"), new Error("Parse Error: Header overflow private-secret"),
    new Error("unknown error\nCall log: Parse Error: Header overflow"), { code: "HPE_HEADER_OVERFLOW private-secret" }]) {
    assert.equal(policyModule.safeNativeTransportKind(error), "other");
  }
  for (const patch of [{ nativeKind: "HPE_HEADER_OVERFLOW private-secret" }, { rawPacket: "private-secret" }, { reason: "private-secret" }]) {
    const payload = structuredClone(snapshot);
    Object.assign(payload.events[0], patch);
    const rejected = observe(payload);
    assert.equal(rejected.rejectedContextObservationCount, 1);
    assert.deepEqual(rejected.contextObservations, []);
    assert.doesNotMatch(JSON.stringify(rejected), /private-secret/);
  }
});

test("fixed SSM sessions keep stdin open until delayed JSON readback closes the client", async () => {
  const syntheticClient = [
    'process.stdout.write("\\nStarting session with SessionId: academy-fe-qa-unit-safe\\n");',
    'process.stdin.once("end", () => process.exit(0));',
    "process.stdin.resume();",
    'setTimeout(() => { process.stdout.write(\'{"status":"DEVELOPMENT_QA_IDENTITY_PASS"}\\n\'); process.exit(0); }, 100);',
  ].join("\n");
  const closedInput = runner.ownedProcess(process.execPath, ["-e", syntheticClient]);
  const keptOpen = runner.ownedProcess(process.execPath, ["-e", syntheticClient],
    { stdio: ["pipe", "pipe", "pipe"] });
  const [closedResult, openResult] = await Promise.all([closedInput.done, keptOpen.done]);
  assert.deepEqual(runner.observeFixedOperationResult("Inspect", closedResult).observation, {
    action: "Inspect", exitCode: 0, jsonLineCount: 0, sessionIdObserved: true,
    payloadStatus: null, errorType: null, failureStage: null, tenantId: null, residue: null,
  });
  assert.deepEqual(runner.observeFixedOperationResult("Inspect", openResult).observation, {
    action: "Inspect", exitCode: 0, jsonLineCount: 1, sessionIdObserved: true,
    payloadStatus: "DEVELOPMENT_QA_IDENTITY_PASS", errorType: null,
    failureStage: null, tenantId: null, residue: null,
  });
  const source = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");
  assert.match(source,
    /"--parameters", JSON\.stringify\(parameters\)\],\s*\{ stdio: \["pipe", "pipe", "pipe"\], \.\.\.\(name === PORT_DOCUMENT \? \{ env: portTransport\.env \} : \{\}\) \},/);
});

test("a timed-out owned process with held-open stdin is killed and reaped", { timeout: 10_000 }, async () => {
  assert.equal(typeof runner.ownedProcess, "function");
  const child = runner.ownedProcess(process.execPath, ["-e",
    'process.on("SIGTERM", () => {}); process.stdin.resume(); process.stdout.write("ready"); setInterval(() => {}, 10);'],
  { stdio: ["pipe", "pipe", "pipe"] }, 1_000, 100);
  try {
    const result = await child.done;
    assert.equal(result.code, -1);
    assert.equal(result.stopReason, "timeout");
    assert.match(result.signal || "", /^SIG(?:TERM|KILL)$/);
    assert.ok(result.durationMs >= 1_000 && result.durationMs < 10_000);
    assert.match(result.stdout, /ready/);
    assert.throws(() => process.kill(child.child.pid, 0));
  } finally { child.stop(); }
});

test("owned process observation exposes only allowlisted termination facts", () => {
  assert.deepEqual(runner.observeOwnedProcessResult({
    code: -1,
    signal: "SIGTERM",
    stopReason: "external-signal",
    durationMs: 600_123,
    stdout: "secret-token student-name",
    pid: 12345,
  }), {
    exitCode: -1,
    signal: "SIGTERM",
    stopReason: "external-signal",
    durationMs: 600_123,
  });
  const published = JSON.stringify(runner.observeOwnedProcessResult({
    code: "secret-token",
    signal: "student-name",
    stopReason: "C:/secret/path",
    durationMs: Number.POSITIVE_INFINITY,
  }));
  assert.deepEqual(JSON.parse(published), {
    exitCode: null,
    signal: null,
    stopReason: null,
    durationMs: null,
  });
  assert.doesNotMatch(published, /secret-token|student-name|secret\/path/);
});

test("API tunnel termination records safe facts without rewriting gate evidence", async () => {
  const source = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");
  const start = source.indexOf("    const tunnel = session(PORT_DOCUMENT);");
  const end = source.indexOf("    await waitPort(18000", start);
  assert.ok(start > 0 && end > start);
  let finish;
  const done = new Promise((resolve) => { finish = resolve; });
  const execute = new Function("session", "PORT_DOCUMENT", "observeOwnedProcessResult",
    `let apiTunnelProcessObservation;\n${source.slice(start, end)}\nreturn () => apiTunnelProcessObservation;`);
  const read = execute((name) => {
    assert.equal(name, "unit-port");
    return { done };
  }, "unit-port", runner.observeOwnedProcessResult);
  assert.equal(read(), undefined);
  finish({ code: 1, signal: null, stopReason: "exited", durationMs: 1234,
    stdout: "private-session student-name", stderr: "private-token" });
  await done;
  assert.deepEqual(read(), { exitCode: 1, signal: null, stopReason: "exited", durationMs: 1234 });
  assert.doesNotMatch(JSON.stringify(read()), /private-|student-name/);
});

const workflow = readFileSync(new URL("../../.github/workflows/quality-gate.yml", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const job = (name) => workflow.match(new RegExp(`^  ${name}:\\n[\\s\\S]*?(?=^  [a-z][a-z0-9-]*:|$(?![\\s\\S]))`, "m"))?.[0] ?? "";

test("production promotion requires the non-skipped isolated development canary", () => {
  const development = job("development-canary");
  assert.ok(development, "missing mandatory development canary");
  assert.match(development, /name: deploy-bundle/);
  assert.match(development, /node scripts\/run-development-release-canary\.mjs/);
  assert.doesNotMatch(development, /continue-on-error: true|pnpm build|pnpm dev/);
  assert.match(job("deploy"), /needs: \[quality-check, hangul-companion-check, candidate-preview, development-canary\]/);
  assert.match(job("deploy"), /needs\.development-canary\.result == 'success'/);
});

test("expanded development real-use suite keeps time to report and clean up", () => {
  const runner = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");
  const suiteMinutes = Number(runner.match(/const REAL_USE_SUITE_TIMEOUT_MS = (\d+) \* 60_000;/)?.[1]);
  const tunnelMargin = Number(runner.match(/const TUNNEL_TIMEOUT_MS = REAL_USE_SUITE_TIMEOUT_MS \+ (\d+) \* 60_000;/)?.[1]);
  const jobMinutes = Number(job("development-canary").match(/timeout-minutes: (\d+)/)?.[1]);
  const credentialSeconds = Number(job("development-canary").match(/role-duration-seconds: (\d+)/)?.[1]);
  assert.equal(suiteMinutes, 105);
  assert.equal(tunnelMargin, 5);
  assert.equal(jobMinutes - suiteMinutes - tunnelMargin, 20);
  assert.equal(credentialSeconds, jobMinutes * 60);
  assert.match(runner, /}, REAL_USE_SUITE_TIMEOUT_MS\);/);
});

test("the SSM tunnel outlives the real-use suite it serves", () => {
  // A tunnel killed while tests are still in flight surfaces as
  // unexplained transport failures indistinguishable from a stale-socket
  // drop -- this guards the relationship, not just each literal, so the
  // two can't silently drift apart again in a future edit.
  const runner = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");
  assert.match(runner, /const TUNNEL_TIMEOUT_MS = REAL_USE_SUITE_TIMEOUT_MS \+ 5 \* 60_000;/);
  assert.match(runner, /name === PORT_DOCUMENT \? TUNNEL_TIMEOUT_MS : 240_000/);
  assert.match(runner, /assert\.equal\(expected\.inputs\?\.maxSessionDuration, String\(TUNNEL_TIMEOUT_MS \/ 60_000\),/);
});

test("production canary cannot create temporary business rows", () => {
  const production = job("e2e-roundtrip");
  assert.match(production, /E2E_ALLOW_PRODUCTION_WRITES: "0"/);
  assert.match(production, /E2E_RELEASE_API_MODE: readonly/);
  assert.doesNotMatch(production, /notice-roundtrip|qna-roundtrip|clinic-roundtrip/);
  assert.match(production, /session-assessment-realuse\.spec\.ts/);
  assert.match(production, /pnpm test:e2e:canary/);
  assert.match(production, /pnpm verify:tenant-availability/);
  assert.match(production, /ENTRY_ASSETS/);
  assert.match(job("rollback-on-e2e-failure"), /needs\.e2e-roundtrip\.result == 'failure'/);
});

test("development CI never borrows the backend production role or production credentials", () => {
  const development = job("development-canary");
  assert.match(development, /id-token: write/);
  assert.match(development, /role\/academy-frontend-development-qa/);
  assert.doesNotMatch(development, /academy-gha-ecr-build|secrets\.E2E_|environment: production|AWS_ACCESS_KEY_ID/);
});

test("binary-safe SSM is built before credentials and used only by the port session", () => {
  const quality = job("quality-check");
  const development = job("development-canary");
  assert.match(quality, /node scripts\/binary-safe-ssm\.mjs/);
  assert.match(quality, /go-version: "1\.26\.8"/);
  assert.match(quality, /name: binary-safe-ssm/);
  assert.doesNotMatch(quality, /aws-actions\/configure-aws-credentials|id-token: write/);
  const artifact = development.indexOf("name: binary-safe-ssm");
  assert.ok(artifact >= 0 && artifact < development.indexOf("Assume frontend development QA role"));
  assert.match(development, /chmod 0755 .*\/bin\/session-manager-plugin/);
  assert.doesNotMatch(development, /run-id:|repository:|github-token:/);
  assert.match(development, /ACADEMY_SSM_TOOLCHAIN_DIR:/);
  const source = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");
  assert.match(source, /name === PORT_DOCUMENT \? \{ env: portTransport\.env \} : \{\}/);
  assert.match(source, /evidence\.binarySafePortTransport = portTransport\.manifest/);
  assert.ok(source.indexOf("portTransport = binarySafeSsmEnvironment(") < source.indexOf('identity = aws(["sts"'));
});

test("assessment classification fails if a business write or skip is introduced", () => {
  const source = readFileSync(new URL("../../e2e/admin/session-assessment-realuse.spec.ts", import.meta.url), "utf8");
  assert.doesNotThrow(() => assertReadOnlyAssessmentSource(source));
  for (const change of ['await request.post("/api/v1/exams/")', 'apiCall(page, "POST", "/exams/")',
    'apiCall(page, "PATCH", "/homework/1/")', 'test.skip(true)', 'productionWriteOptInSkipReason()']) {
    assert.throws(() => assertReadOnlyAssessmentSource(`${source}\n${change}`));
  }
  assert.throws(() => assertReadOnlyAssessmentSource(source.replace("../fixtures/strictTest", "@playwright/test")));
});

function completeFlowReport() {
  return { errors: [], stats: { expected: 47, skipped: 0, unexpected: 0, flaky: 0 }, suites: [
    ...Object.entries({ "notice-roundtrip.spec.ts": 3, "qna-roundtrip.spec.ts": 4, "clinic-roundtrip.spec.ts": 4,
      "student-parent-account-realuse.spec.ts": 1, "student-parent-assessment-realuse.spec.ts": 1,
      "student-parent-registration-realuse.spec.ts": 8,
      "ppt-generation-realuse.spec.ts": 2,
      "teacher-score-parent-realuse.spec.ts": 1, "weekly-class-guide.realuse.spec.ts": 1, "lecture-range-wrong-notes.realuse.spec.ts": 1,
      "survey-collection.realuse.spec.ts": 1,
      "student-parent-clinic-realuse.spec.ts": 1, "student-parent-community-realuse.spec.ts": 1,
      "student-clinic-required-cancel-realuse.spec.ts": 1,
      "student-parent-homework-realuse.spec.ts": 1,
      "student-parent-learning-realuse.spec.ts": 1, "student-parent-storage-realuse.spec.ts": 1,
      "omr-review-realuse.spec.ts": 3,
      "app-asset-access.realuse.spec.ts": 1,
      "fees-overdue-realuse.spec.ts": 1,
      "staff-payroll-realuse.spec.ts": 1,
      "alimtalk-withdrawal-realuse.spec.ts": 1,
      "public-resource-realuse.spec.ts": 2,
      "public-video-realuse.spec.ts": 1,
      "board-attachments-realuse.spec.ts": 2,
      "problem-conversion-realuse.spec.ts": 1,
      "video-playback-renewal.realuse.spec.ts": 1 }).map(([file, count]) => ({
      file, specs: Array.from({ length: count }, () => ({ file, tests: [{ expectedStatus: "passed", status: "expected", results: [{ status: "passed" }] }] })),
    })),
  ] };
}

test("long-video result observation preserves only allowlisted execution facts", () => {
  const report = completeFlowReport();
  report.config = {
    projects: [{ timeout: 17 * 60_000 }],
    metadata: { credential: "secret-token" },
  };
  const videoTest = report.suites.at(-1).specs[0].tests[0];
  videoTest.status = "unexpected";
  videoTest.results[0] = {
    status: "interrupted",
    duration: 600_123,
    error: { message: "worker died with secret-token student-name" },
  };
  report.stats.expected = 10;
  report.stats.unexpected = 1;
  const observed = observeReleaseTestResult(JSON.stringify(report));
  assert.deepEqual(observed.longVideoResult, {
    configuredTimeoutMs: 17 * 60_000,
    expectedStatus: "passed",
    testStatus: "unexpected",
    resultCount: 1,
    resultStatus: "interrupted",
    durationMs: 600_123,
    errorCount: 1,
  });
  assert.doesNotMatch(JSON.stringify(observed), /secret-token|student-name/);
});

test("QR failure observation retains safe helper locations without raw locator or credentials", () => {
  const report = completeFlowReport();
  const suite = report.suites.find(value => value.specs[0].file.endsWith("student-parent-clinic-realuse.spec.ts"));
  const failed = suite.specs[0].tests[0];
  failed.status = "unexpected";
  failed.results[0] = { status: "failed", errors: [
    { message: "locator.fill: Timeout secret-token student-name", location: { file: "/private/path/qrAttendanceRealuse.ts", line: 33, column: 70 } },
    { message: "private camera details", location: { file: "/private/path/qrCameraInput.ts", line: 61, column: 9 } },
    { message: "private file", location: { file: "/private/path/secret-token.ts", line: 1, column: 1 } },
  ] };
  const observed = observeReleaseTestResult(JSON.stringify(report));
  assert.deepEqual(observed.failureLocations, [
    { specFile: "student-parent-clinic-realuse.spec.ts", sourceFile: "qrAttendanceRealuse.ts", line: 33, column: 70 },
    { specFile: "student-parent-clinic-realuse.spec.ts", sourceFile: "qrCameraInput.ts", line: 61, column: 9 },
  ]);
  assert.equal(observed.reportedTestErrors[0].kind, "locator-timeout");
  assert.equal(observed.reportedTestErrors[2].sourceFile, null);
  assert.doesNotMatch(JSON.stringify(observed), /secret-token|student-name|private|locator\.fill/);
});

test("long-video response capture failures are explicitly joined instead of becoming unhandled", () => {
  const source = readFileSync(new URL("../../e2e/student/video-playback-renewal.realuse.spec.ts", import.meta.url), "utf8");
  assert.match(source, /responseFailure:\s*Promise<unknown>/);
  assert.match(source, /await Promise\.race\(\[playbackProof,\s*state\.responseFailure\.then/s);
  assert.match(
    source,
    /\.catch\(\(error\) => \{\s*state\.responseFailureKind \?\?= captureKind;\s*state\.responseFailureCode \?\?= responseFailureCode\(error\);\s*state\.responseError/s,
  );
});

test("real-use failure observation publishes only allowlisted endpoint templates, status, and boundary codes", () => {
  const report = completeFlowReport();
  const failed = report.suites[0].specs[0].tests[0];
  failed.status = "unexpected";
  failed.results[0] = {
    status: "failed",
    errors: [{
      message: "Release request rejected [tenant] GET /api/v1/student/video/sessions/123/videos/ secret-token student-name",
      location: { file: "C:/secret/qaStudentParentScenario.ts", line: 122, column: 9 },
    }, {
      message: "POST /students/bulk_permanent_delete/?ids=secret-token returned 409: student-name",
      location: { file: "C:/secret/qaStudentParentScenario.ts", line: 136, column: 5 },
    }, {
      message: "GET /api/v1/parents/by-login/qaStudentName123/ returned 404: student-name",
    }, {
      message: "GET /api/v1/files/018f8e2a-7abc-7def-8123-0123456789ab/ returned 404: uuid-v7",
    }, {
      message: "GET /api/v1/files/01JQ3Z7VB8J7MQ19AY7WQ4F8NN/ returned 404: ulid",
    }, {
      message: "GET /api/v1/r2/tenantAlpha/objectHashABC123/ returned 404: object-key",
    }],
    stdout: [{ text: `${JSON.stringify({ releaseApiMode: "development", transport: {
      readFetchRetries: 1, suppressedAnalyticsBatches: 2,
      suppressedAnalyticsEvents: 3, suppressedCloudflareBeacons: 4,
    }, requestTransportDiagnostics: [{
      method: "GET", pathTemplate: "/api/v1/core/tenant/by-host/", requestKind: "read",
      stage: "initial", transportCode: "timeout",
    }, {
      method: "GET", pathTemplate: "/api/v1/parents/by-login/secret/", requestKind: "read",
      stage: "retry", transportCode: "transport",
    }], ignored: "safe" })}\n` }],
  };
  report.errors.push({ message: "Release request rejected [cors] C:/secret/path" });
  report.stats.unexpected = 1;
  report.stats.expected = 10;
  assert.deepEqual(observeReleaseTestResult(JSON.stringify(report)), {
    reportStatus: "parsed",
    clinicInteractionTimings: [],
    stats: { expected: 10, skipped: 0, unexpected: 1, flaky: 0 },
    failedFiles: ["notice-roundtrip.spec.ts"],
    failureLocations: [{
      specFile: "notice-roundtrip.spec.ts",
      sourceFile: "qaStudentParentScenario.ts",
      line: 122,
      column: 9,
    }, {
      specFile: "notice-roundtrip.spec.ts",
      sourceFile: "qaStudentParentScenario.ts",
      line: 136,
      column: 5,
    }],
    boundaryCodes: ["cors", "tenant"],
    failureDiagnostics: [{
      code: "api-status",
      boundaryCode: null,
      method: "POST",
      pathTemplate: "/students/bulk_permanent_delete/",
      queryKeys: ["ids"],
      status: 409,
    }, {
      code: "boundary",
      boundaryCode: "tenant",
      method: "GET",
      pathTemplate: "/api/v1/student/video/sessions/:id/videos/",
      queryKeys: [],
      status: null,
    }],
    runnerErrorCount: 1,
    readFetchRetries: 1,
    mutationReplays: null,
    suppressedAnalyticsBatches: 2,
    suppressedAnalyticsEvents: 3,
    suppressedCloudflareBeacons: 4,
    requestTransportDiagnostics: [{
      method: "GET",
      pathTemplate: "/api/v1/core/tenant/by-host/",
      requestKind: "read",
      stage: "initial",
      transportCode: "timeout",
    }],
    contextObservations: [], rejectedContextObservationCount: 0, droppedContextObservationCount: 0,
    reportedTestErrors: Array.from({ length: 6 }, (_, index) => ({
      specFile: "notice-roundtrip.spec.ts", resultOrdinal: 1, errorOrdinal: index + 1,
      sourceFile: index < 2 ? "qaStudentParentScenario.ts" : null,
      kind: index === 0 ? "boundary" : index === 1 ? "http-status" : "other",
      expectedStatus: null, receivedStatus: index === 1 ? 409 : null,
    })),
    testFailureObservations: [], omrCleanupStatuses: [], crossTenantDenialProbes: [],
    learningFlowFailures: [], homeworkFlowFailures: [], studentExamEntryObservations: [],
    strictBrowserDefects: [], strictBrowserSuppressions: [],
    publicVideoAvailability: [], rejectedPublicVideoAvailabilityCount: 0,
    rejectedFailureObservationCount: 0, droppedFailureObservationCount: 0,
    longVideo: null,
    longVideoFailure: null,
    longVideoErrorCodes: [],
    longVideoResult: null,
    longVideoCheckpoint: { desktop: null, mobile: null },
    longVideoPagehideListener: {
      desktop: { "playback-running": null, "before-reload": null },
      mobile: { "playback-running": null, "before-reload": null },
    },
  });
  const published = JSON.stringify(observeReleaseTestResult(JSON.stringify(report)));
  assert.doesNotMatch(
    published,
    /secret-token|student-name|C:\/secret\/path|qaStudentName123|018f8e2a-7abc-7def-8123-0123456789ab|01JQ3Z7VB8J7MQ19AY7WQ4F8NN|tenantAlpha|objectHashABC123/,
  );
  assert.deepEqual(observeReleaseTestResult("not-json secret-token"), {
    reportStatus: "unparsed",
    clinicInteractionTimings: [],
    stats: { expected: null, skipped: null, unexpected: null, flaky: null },
    failedFiles: [], failureLocations: [], boundaryCodes: [], failureDiagnostics: [], runnerErrorCount: null,
    readFetchRetries: null, mutationReplays: null, suppressedAnalyticsBatches: null,
    suppressedAnalyticsEvents: null, suppressedCloudflareBeacons: null,
    requestTransportDiagnostics: [],
    contextObservations: [], rejectedContextObservationCount: 0, droppedContextObservationCount: 0,
    reportedTestErrors: [], testFailureObservations: [], omrCleanupStatuses: [], crossTenantDenialProbes: [],
    learningFlowFailures: [], homeworkFlowFailures: [], studentExamEntryObservations: [],
    strictBrowserDefects: [], strictBrowserSuppressions: [],
    publicVideoAvailability: [], rejectedPublicVideoAvailabilityCount: 0,
    rejectedFailureObservationCount: 0, droppedFailureObservationCount: 0,
    longVideo: null,
    longVideoFailure: null,
    longVideoErrorCodes: [],
    longVideoResult: null,
    longVideoCheckpoint: { desktop: null, mobile: null },
    longVideoPagehideListener: {
      desktop: { "playback-running": null, "before-reload": null },
      mobile: { "playback-running": null, "before-reload": null },
    },
  });
});

function contextReport(outputs, specFile) {
  const report = completeFlowReport();
  if (specFile) report.suites[0].specs[0].file = specFile;
  const failed = report.suites[0].specs[0].tests[0];
  failed.status = "unexpected";
  failed.results[0] = { status: "failed", workerIndex: 0,
    errors: [{ message: "Release request rejected [fetch-transport] OPTIONS /api/v1/clinic/participants/4321/set_status/?token=secret" },
      { message: "Release request rejected [fetch-transport] POST /api/v1/clinic/participants/:id/" }],
    stdout: outputs.map((value) => ({ text: `${JSON.stringify(value)}\n` })) };
  report.stats.expected -= 1; report.stats.unexpected = 1;
  return report;
}

test("official failed artifact retains only the latest bounded context snapshot and clinic OPTIONS diagnostic", () => {
  const observation = policyModule.createReleaseContextObservation(1);
  observation.record({ phase: "route-fetch", stage: "initial", method: "OPTIONS",
    pathTemplate: "/api/v1/clinic/participants/:id/set_status/", nativeCode: "ECONNRESET" });
  const initial = observation.snapshot();
  observation.record({ phase: "route-fetch", stage: "recovered", method: "OPTIONS",
    pathTemplate: "/api/v1/clinic/participants/:id/set_status/" });
  observation.record({ phase: "context-close", stage: "terminal" });
  const final = observation.snapshot();
  const report = contextReport([
    { releaseApiMode: "development", transport: { readFetchRetries: 1 }, releaseContextObservation: initial,
      requestTransportDiagnostics: [{ method: "OPTIONS", pathTemplate: "/api/v1/clinic/participants/:id/set_status/",
        requestKind: "read", stage: "initial", transportCode: "transport" }] },
    { releaseContextObservation: final }, { releaseContextObservation: initial }, { releaseContextObservation: final },
  ]);
  const realUseObservation = observeReleaseTestResult(JSON.stringify(report));
  const artifact = JSON.parse(JSON.stringify({ realUseObservation, passed: false }));
  assert.equal(artifact.passed, false);
  assert.equal(realUseObservation.readFetchRetries, 1, "snapshot replacement never re-adds inherited counters");
  assert.deepEqual(realUseObservation.contextObservations, [{ emittingSpecFile: "notice-roundtrip.spec.ts", workerIndex: 0, ...final }]);
  assert.equal(realUseObservation.rejectedContextObservationCount, 0);
  assert.equal(realUseObservation.droppedContextObservationCount, 0);
  assert.equal(realUseObservation.requestTransportDiagnostics[0].method, "OPTIONS");
  assert.equal(realUseObservation.failureDiagnostics[0].pathTemplate, "/api/v1/clinic/participants/:id/set_status/");
  assert.equal(realUseObservation.failureDiagnostics[1].pathTemplate, "/api/v1/clinic/participants/:id/", "already-redacted guard paths survive the report parser");
  assert.doesNotMatch(JSON.stringify(artifact), /4321|secret/);
});

test("cross-file snapshots identify the latest emitting file without claiming origin attribution", () => {
  const observer = policyModule.createReleaseContextObservation(1);
  const initial = observer.snapshot();
  observer.record({ phase: "context-close", stage: "terminal" });
  const final = observer.snapshot();
  const report = contextReport([{ releaseContextObservation: initial }]);
  report.suites.push({ file: "clinic-roundtrip.spec.ts", specs: [{ file: "clinic-roundtrip.spec.ts", tests: [{
    expectedStatus: "passed", status: "expected", results: [{ status: "passed", workerIndex: 0,
      stdout: [{ text: JSON.stringify({ releaseContextObservation: final }) }] }],
  }] }] });
  const observed = observeReleaseTestResult(JSON.stringify(report));
  assert.deepEqual(observed.contextObservations, [{ emittingSpecFile: "clinic-roundtrip.spec.ts", workerIndex: 0, ...final }]);
  assert.equal(Object.hasOwn(observed.contextObservations[0], "specFile"), false);
});

test("official evidence keeps terminal handler failures and fixed resource causes without raw data", () => {
  const observer = policyModule.createReleaseContextObservation(1);
  observer.record({ phase: "route-handler", stage: "terminal", method: "GET", pathTemplate: null, nativeCode: "other" });
  const report = contextReport([{ releaseContextObservation: observer.snapshot() }], "public-resource-realuse.spec.ts");
  report.suites[0].specs[0].tests[0].results[0].errors = [{ message: "Release request rejected [resource-type] GET" }];
  const observed = observeReleaseTestResult(JSON.stringify(report));
  assert.deepEqual(observed.boundaryCodes, ["resource-type"]);
  assert.equal(observed.contextObservations[0].events[0].phase, "route-handler");
  assert.equal(observed.rejectedContextObservationCount, 0);
  for (const patch of [{ stage: "retry" }, { rawError: "private-token" }, { nativeCode: "private-token" }]) {
    const payload = observer.snapshot();
    Object.assign(payload.events[0], patch);
    const invalid = observeReleaseTestResult(JSON.stringify(contextReport([{ releaseContextObservation: payload }])));
    assert.deepEqual(invalid.contextObservations, []);
    assert.equal(invalid.rejectedContextObservationCount, 1);
    assert.doesNotMatch(JSON.stringify(invalid), /private-token/);
  }
});

test("official context observation sanitizer rejects unsafe fields and bounds context count", () => {
  const observer = policyModule.createReleaseContextObservation(null);
  observer.record({ phase: "api-request", stage: "terminal", method: "POST", pathTemplate: null, nativeCode: "other" });
  const safe = observer.snapshot();
  const invalid = [
    { ...safe, rawError: "secret" },
    { ...safe, contextOrdinal: "student-name" },
    { ...safe, events: [{ ...safe.events[0], rawUrl: "https://secret.invalid" }] },
    { ...safe, events: [{ ...safe.events[0], pathTemplate: "/api/v1/clinic/participants/4321/" }] },
    { ...safe, events: [{ ...safe.events[0], pathTemplate: "/api/v1/clinic/sessions/?token=secret" }] },
    { ...safe, events: [{ ...safe.events[0], nativeCode: "raw secret" }] },
    { ...safe, events: [{ ...safe.events[0], sourceKind: "student-name" }] },
    { ...safe, events: Array(129).fill(safe.events[0]) },
    { ...safe, droppedEventCount: -1 },
    { ...safe, unknownPathEventCounts: { ...safe.unknownPathEventCounts, secret: 1 } },
  ];
  const rejected = observeReleaseTestResult(JSON.stringify(contextReport(invalid.map((releaseContextObservation) => ({ releaseContextObservation })))));
  assert.deepEqual(rejected.contextObservations, []);
  assert.equal(rejected.rejectedContextObservationCount, invalid.length);
  assert.doesNotMatch(JSON.stringify(rejected), /student-name|secret\.invalid|raw secret/);
  const outputs = Array.from({ length: 129 }, (_, index) => ({ releaseContextObservation: { ...safe, observationOrdinal: index + 1 } }));
  const bounded = observeReleaseTestResult(JSON.stringify(contextReport(outputs)));
  assert.equal(bounded.contextObservations.length, 128);
  assert.equal(bounded.droppedContextObservationCount, 1);
  assert.equal(bounded.contextObservations[0].events[0].pathTemplate, null);
  assert.equal(bounded.contextObservations[0].unknownPathEventCounts["api-request"], 1);
});

test("all thirty-seven real-use cases are mandatory; missing, skip, failure, retry and global errors fail closed", () => {
  assert.doesNotThrow(() => assertReleaseSummary(completeFlowReport()));
  const corrupt = [
    (report) => report.suites.pop(),
    (report) => report.suites[0].specs.pop(),
    (report) => { report.suites[0].specs[0].tests[0].expectedStatus = "skipped"; },
    (report) => { report.suites[0].specs[0].tests[0].results[0].status = "skipped"; },
    (report) => { report.suites[0].specs[0].tests[0].results[0].status = "failed"; },
    (report) => report.suites[0].specs[0].tests[0].results.push({ status: "passed" }),
    (report) => report.errors.push({ message: "afterAll cleanup failed" }),
    (report) => { report.stats.flaky = 1; },
  ];
  for (const mutate of corrupt) { const report = completeFlowReport(); mutate(report); assert.throws(() => assertReleaseSummary(report)); }
});

test("clinic calendar student management is a mandatory real backend and cleanup-zero contract", () => {
  const source = readFileSync(new URL("../../e2e/flows/clinic-roundtrip.spec.ts", import.meta.url), "utf8");
  const runnerSource = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");

  for (const required of [
    "clinic-console__schedule-trigger",
    "날짜·수업 선택",
    "배정 학생 관리",
    "/clinic/participants/bulk-create/",
    "/set_status/",
    ".reload",
    "width: 390",
    "날짜와 클리닉 수업",
    "E2E_STUDENT2_USER",
    "probeDevelopmentCrossTenantDenial",
  ]) {
    assert.match(source, new RegExp(required.replaceAll("/", "\\/")));
  }
  assert.doesNotMatch(source, /workspace\/clinic\/operations\?[^`"']*session=/);
  assert.match(runnerSource, /E2E_CROSS_TENANT_CODE:/);
  assert.match(runnerSource, /crossTenantCleanup/);
  assert.match(runnerSource, /assertCleanup\(crossTenantCleanup, crossTenant, crossScenarioTenantId\)/);
  assert.match(runnerSource, /assertPostCleanupInspect\([\s\S]*crossTenant[\s\S]*crossScenarioTenantId/);
});

test("clinic feature receipts verify log details and expose only the recipient role and mock provider", async () => {
  const source = readFileSync(new URL("../../e2e/helpers/clinicBookingCutoffRealuse.ts", import.meta.url), "utf8");
  const body = stripTypeScriptTypes(source.slice(source.indexOf("async function verifyDeliveries("),
    source.indexOf("export async function verifyClinicCutoffRealuse(")));
  for (const roles of [["parent", "student", "clinic_teacher"], ["parent", "student"]]) {
    const recipients = roles.map((type, i) => ({ type, id: i + 10, phone: "0109800000" + i }));
    const rows = recipients.map((r, i) => ({
      id: i + 700, target_type: r.type, target_id: String(r.id), origin_id: "owned-booking",
      notification_type: "clinic_reservation_created", success: true, message_mode: "alimtalk",
      recipient_summary: "0109****", current_recipient_phone: r.phone, provider_message_id: "mock-private",
    }));
    const details = [];
    const expectApi = async (_request, method, path) => {
      assert.equal(method, "GET");
      if (path.startsWith("/messaging/log/?")) return { results: rows };
      details.push(path);
      return { message_body: "synthetic memo" };
    };
    const verify = new Function("expect", "waitForCondition", "expectApi", `${body}; return verifyDeliveries;`)(
      expect, async (ready) => assert.equal(await ready(), true), expectApi);
    assert.deepEqual(await verify({}, "test", "owned-booking", recipients, "synthetic memo"),
      roles.map((role) => ({ role, provider: "mock" })));
    assert.deepEqual(details, rows.map((r) => `/messaging/log/${r.id}/`));
  }
});

test("cleanup reports retain only each tenant's optional clinic receipt deletion count", async () => {
  const primary = "qa-unit-primary";
  const secondary = "qa-unit-cross";
  const remaining = { tenants: 0, users: 0 };
  const payload = (tenant_code, tenant_id, deleted) => ({
    tenant_code, tenant_id, deleted, remaining, status: "YMATH_REALUSE_SCENARIO_DESTROYED",
    ai_scope_proven: true, residue: { ai_jobs: 0, ai_results: 0, ai_redis_keys: 0 },
  });
  const first = payload(primary, 10, { clinic_mock_receipts: 7, ids: [54321], phone: "private-contact" });
  const second = payload(secondary, 20, { clinic_mock_receipts: 0, raw: "private-receipt" });
  assert.doesNotThrow(() => assertCleanup(first, primary, 10));
  assert.doesNotThrow(() => assertCleanup(second, secondary, 20));
  const fixture = runtimeEvidenceFixture(true);
  const runtime = await fixture.execute();
  runtime.finalize({
    counts: assertReleaseSummary(completeFlowReport()), cleanup: first, scenarioTenantId: 10,
    crossTenantCleanup: second, crossScenarioTenantId: 20,
    postCleanupInspectObservation: { proven: true }, crossPostCleanupInspectObservation: { proven: true },
    realUseObservation: { longVideo: { verified: true } }, videoRuntimeObservation: { verified: true },
  });
  const final = fixture.snapshots.at(-1);
  assert.deepEqual(final.cleanup, { tenantCode: primary, remaining, deleted: { clinic_mock_receipts: 7 } });
  assert.deepEqual(final.crossTenantCleanup, { tenantCode: secondary, tenantId: 20, remaining, deleted: { clinic_mock_receipts: 0 } });
  assert.doesNotMatch(JSON.stringify(fixture.snapshots), /54321|private-contact|private-receipt/);
  assert.equal(fixture.externalCalls(), 0);

  for (const deleted of [undefined, {}, { private: "private-receipt" }]) {
    const old = payload(primary, 10, deleted);
    assert.doesNotThrow(() => assertCleanup(old, primary, 10));
    assert.deepEqual(runner.cleanupEvidence(old, primary, 10), { tenantCode: primary, remaining });
  }
  for (const invalid of [null, false, -1, 0.5, "7", Number.MAX_SAFE_INTEGER + 1, { ids: [54321] }]) {
    const bad = payload(primary, 10, { clinic_mock_receipts: invalid });
    assert.throws(() => assertCleanup(bad, primary, 10), { message: "Invalid clinic mock receipt deletion count" });
    assert.deepEqual(runner.cleanupEvidence(bad, primary, 10), { tenantCode: primary, remaining });
  }
  assert.deepEqual(runner.cleanupEvidence(first, secondary, 20, true), { tenantCode: secondary, tenantId: 20, remaining });
});

test("cleanup requires the exact owned tenant and numeric zero tenant/user residue", () => {
  const tenant = "qa-ymath-realuse-fe-123-1-abcdef123456";
  const tenantId = 91;
  const valid = { tenant_code: tenant, tenant_id: tenantId, status: "YMATH_REALUSE_SCENARIO_DESTROYED", remaining: { tenants: 0, users: 0 },
    ai_scope_proven: true, residue: { ai_jobs: 0, ai_results: 0, ai_redis_keys: 0 } };
  assert.doesNotThrow(() => assertCleanup(valid, tenant, tenantId));
  for (const invalid of [{ ...valid, tenant_code: `${tenant}-foreign` }, { ...valid, remaining: { tenants: 0, users: 1 } },
    { ...valid, tenant_id: tenantId + 1 }, { ...valid, remaining: { tenants: "0", users: 0 } },
    { ...valid, status: "YMATH_REALUSE_SCENARIO_READY" }]) {
    assert.throws(() => assertCleanup(invalid, tenant, tenantId));
  }
});

test("cleanup and post-cleanup Inspect bind the exact Setup tenant id and require full zero residue", () => {
  const tenant = "qa-ymath-realuse-fe-123-1-abcdef123456";
  const tenantId = 91;
  const common = {
    TenantCode: [tenant], OwnershipCapability: ["a".repeat(64)],
    ReleaseId: [`sha-${"b".repeat(40)}-run-123-1`], ApiDigest: [`sha256:${"c".repeat(64)}`],
    SyntheticLongVideo: ["true"],
  };
  assert.deepEqual(runner.fixedOperationParameters(common, "Inspect"), { ...common, Action: ["Inspect"] });
  assert.deepEqual(runner.fixedOperationParameters(common, "Setup"), { ...common, Action: ["Setup"] });
  assert.deepEqual(runner.fixedOperationParameters(common, "Cleanup", tenantId), {
    ...common, Action: ["Cleanup"], TenantId: ["91"],
  });
  assert.deepEqual(runner.fixedOperationParameters(common, "Inspect", tenantId), {
    ...common, Action: ["Inspect"], TenantId: ["91"],
  });
  for (const invalid of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "91", null]) {
    assert.throws(() => runner.fixedOperationParameters(common, "Cleanup", invalid));
  }
  assert.throws(() => runner.fixedOperationParameters(common, "Setup", tenantId));

  const manifest = {
    releaseImageTag: common.ReleaseId[0], images: { "academy-api": { digest: common.ApiDigest[0] } },
  };
  const valid = {
    status: "DEVELOPMENT_QA_IDENTITY_PASS", tenant_code: tenant, tenant_id: tenantId,
    release_id: manifest.releaseImageTag, digest: manifest.images["academy-api"].digest,
    r2_scope_proven: true, ai_scope_proven: true,
    remaining: { tenants: 0, users: 0 },
    residue: { activity_audits: 0, outstanding_tokens: 0, r2_objects: 0, processes: 0, listeners: 0, ai_jobs: 0, ai_results: 0, ai_redis_keys: 0 },
  };
  assert.deepEqual(runner.assertPostCleanupInspect(valid, tenant, tenantId, manifest), {
    statusMatches: true, tenantIdMatches: true, tenantRemainingZero: true, userRemainingZero: true,
    r2ScopeProven: true, r2ObjectsZero: true, processesZero: true, listenersZero: true,
    aiScopeProven: true, aiJobsZero: true, aiResultsZero: true, aiRedisKeysZero: true,
    activityAuditsZero: true, outstandingTokensZero: true,
    releaseMatches: true, digestMatches: true,
  });
  for (const invalid of [
    { ...valid, tenant_id: tenantId + 1 },
    { ...valid, remaining: { ...valid.remaining, tenants: 1 } },
    { ...valid, remaining: { ...valid.remaining, users: 1 } },
    { ...valid, r2_scope_proven: false },
    Object.fromEntries(Object.entries(valid).filter(([key]) => key !== "r2_scope_proven")),
    { ...valid, residue: { ...valid.residue, r2_objects: 1 } },
    { ...valid, residue: { ...valid.residue, processes: 1 } },
    { ...valid, residue: { ...valid.residue, listeners: 1 } },
  ]) assert.throws(() => runner.assertPostCleanupInspect(invalid, tenant, tenantId, manifest));

  for (const field of ["ai_jobs", "ai_results", "ai_redis_keys"]) {
    for (const value of [undefined, null, "0", -1, 1]) {
      const invalid = { ...valid, residue: { ...valid.residue, [field]: value } };
      assert.throws(() => runner.assertPostCleanupInspect(invalid, tenant, tenantId, manifest));
      assert.throws(() => assertCleanup({ ...invalid, status: "YMATH_REALUSE_SCENARIO_DESTROYED" }, tenant, tenantId));
    }
  }
  for (const ai_scope_proven of [undefined, false, "true"]) {
    assert.throws(() => runner.assertPostCleanupInspect({ ...valid, ai_scope_proven }, tenant, tenantId, manifest));
    assert.throws(() => assertCleanup({ ...valid, ai_scope_proven, status: "YMATH_REALUSE_SCENARIO_ABSENT" }, tenant, tenantId));
  }
  for (const failure_stage of ["cleanup_ai", "inspect_ai"]) {
    const failure = runner.observeFixedOperationResult("Cleanup", { code: 1, stdout: JSON.stringify({
      status: "DEVELOPMENT_QA_FAILED", error_type: "PermissionError", failure_stage,
      tenant_id: tenantId, residue: { ...valid.residue, ai_jobs: 1 },
    }) });
    assert.equal(failure.observation.failureStage, failure_stage);
    assert.equal(failure.observation.residue.ai_jobs, 1);
  }
  const runnerSource = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");
  assert.match(runnerSource, /postCleanupInspectObservation/);
  assert.match(runnerSource, /operation\("Cleanup",\s*scenarioTenantId\)/);
  assert.match(runnerSource, /operation\("Inspect",\s*scenarioTenantId,\s*"post-cleanup"\)/);
});

test("strict browser fixture emits safe route diagnostics before an unrecovered transport fails the test", { timeout: 30_000 }, () => {
  const result = spawnSync(process.execPath, ["node_modules/@playwright/test/cli.js", "test",
    "release-transport-diagnostic.fixture.ts", "--grep=unrecovered route transport",
    "--config=scripts/tests/fixtures/playwright.release-transport-diagnostic.config.ts"], {
    cwd: fileURLToPath(new URL("../../", import.meta.url)), encoding: "utf8", timeout: 25_000,
    env: { ...process.env,
      E2E_RELEASE_API_MODE: "development", E2E_ALLOW_PRODUCTION_WRITES: "0", E2E_STRICT: "strict",
      E2E_API_URL: "http://127.0.0.1:1", E2E_BASE_URL: "http://localhost:4173",
      E2E_TENANT_CODE: "qa-ymath-realuse-fixture-transport",
    },
  });
  const output = `${result.stdout || ""}\n${result.stderr || ""}`;
  assert.notEqual(result.status, 0, "unrecovered route transport must fail closed");
  assert.match(output, /Release API boundary failed: Release request rejected \[fetch-transport\] GET \/api\/v1\/student\/video\/sessions\/:id\/videos\/; Release request rejected \[fetch-transport\] GET/);
  assert.match(output, /"requestTransportDiagnostics":\[\{"method":"GET","pathTemplate":"\/api\/v1\/student\/video\/sessions\/:id\/videos\/","requestKind":"read","stage":"initial","transportCode":"transport"\},\{"method":"GET","pathTemplate":"\/api\/v1\/student\/video\/sessions\/:id\/videos\/","requestKind":"read","stage":"retry","transportCode":"transport"\}\]/);
  assert.doesNotMatch(output, /987654321|secret-student-name-839201|fixture-secret-query|fixture-secret-header/);
});

test("direct APIRequestContext mutation refusal stays path-safe and never reaches network", { timeout: 30_000 }, () => {
  const result = spawnSync(process.execPath, ["node_modules/@playwright/test/cli.js", "test",
    "release-transport-diagnostic.fixture.ts", "--grep=direct APIRequestContext mutations",
    "--config=scripts/tests/fixtures/playwright.release-transport-diagnostic.config.ts"], {
    cwd: fileURLToPath(new URL("../../", import.meta.url)), encoding: "utf8", timeout: 25_000,
    env: { ...process.env, E2E_RELEASE_API_MODE: "", E2E_ALLOW_PRODUCTION_WRITES: "", E2E_STRICT: "" },
  });
  const output = `${result.stdout || ""}\n${result.stderr || ""}`;
  assert.notEqual(result.status, 0, "direct business mutations must fail closed");
  assert.match(output, /\{"networkCalls":0,"violations":2\}/);
  assert.match(output, /Direct APIRequestContext fail-closed: Production release business mutation refused: POST \/api\/v1\/student\/video\/videos\/:id\/progress\/; Production release business mutation refused: PUT/);
  assert.doesNotMatch(output, /987654321|secret-student-name-839201|fixture-direct-secret-query|fixture-direct-secret-header/);
});

test("owned SSM cleanup accepts only exact terminalized history with zero active sessions", () => {
  const sessionId = "academy-fe-qa-unit-safe";
  const target = "i-0123456789abcdef0";
  const terminal = (Status) => ({ SessionId: sessionId, Target: target, Status, EndDate: "2026-09-07T01:57:58+09:00" });
  for (const status of ["Terminated", "Terminating"]) {
    assert.equal(runner.isOwnedSessionTerminal([], [terminal(status)], sessionId, target), true);
  }
  const invalid = [
    [[terminal("Connected")], [terminal("Terminating")]],
    [[], []],
    [[], [terminal("Terminated"), terminal("Terminated")]],
    [[], [{ ...terminal("Terminated"), SessionId: `${sessionId}-foreign` }]],
    [[], [{ ...terminal("Terminated"), Target: "i-foreign" }]],
    [[], [{ ...terminal("Terminated"), EndDate: null }]],
    ...["Connected", "Connecting", "Disconnected", "Failed"].map((Status) => [[], [terminal(Status)]]),
  ];
  for (const [active, history] of invalid) {
    assert.equal(runner.isOwnedSessionTerminal(active, history, sessionId, target), false);
  }
});

test("manifest and instance identity must match uniquely before setup", () => {
  const revision = "a".repeat(40);
  const release = `sha-${revision}-run-123-1`;
  const manifest = { schemaVersion: 1, status: "successful", complete: true, gitSha: revision,
    releaseImageTag: release, images: { "academy-api": { digest: `sha256:${"b".repeat(64)}` } } };
  const instance = { InstanceId: "i-0123456789abcdef0", State: { Name: "running" },
    IamInstanceProfile: { Arn: "arn:aws:iam::809466760795:instance-profile/academy-api-development" },
    Tags: Object.entries({ Name: "academy-v1-api-development", ManagedBy: "academy-api-development", Environment: "development",
      Lifecycle: "active", ReleaseId: release, VerifiedReleaseId: release }).map(([Key, Value]) => ({ Key, Value })) };
  assert.doesNotThrow(() => assertActiveInstance([instance], manifest));
  for (const invalid of [[], [instance, instance], [{ ...instance, IamInstanceProfile: { Arn: "production" } }],
    [{ ...instance, Tags: instance.Tags.filter((tag) => tag.Key !== "VerifiedReleaseId") }]]) {
    assert.throws(() => assertActiveInstance(invalid, manifest));
  }
  for (const invalid of [{ ...manifest, complete: false }, { ...manifest, status: "failed" }, { ...manifest, gitSha: "main" }]) {
    assert.throws(() => assertManifest(invalid));
  }
});

test("development config discovers every required case in normal and diagnostic modes without executing any API test", () => {
  const cwd = new URL("../../", import.meta.url);
  const targetInventory = Object.fromEntries(targetedDiagnosticSpecs.map(file => [file, 1]));
  assert.equal(Object.values(developmentRealUseCases).reduce((sum, count) => sum + count, 0), 47);
  for (const [flag, event, scope, maxFailures, inventory] of [
    ["0", "push", undefined, 1, developmentRealUseCases],
    ["1", "workflow_dispatch", "full-suite", 0, developmentRealUseCases],
    ["1", "workflow_dispatch", "excel-learning-homework", 0, targetInventory],
  ]) {
    const output = execFileSync(process.execPath, ["node_modules/@playwright/test/cli.js", "test",
      "--config=playwright.development-release.config.ts", "--list"], {
      cwd, encoding: "utf8", env: { ...process.env,
        ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE: flag, GITHUB_EVENT_NAME: event,
        ACADEMY_RELEASE_DIAGNOSTIC_SCOPE: scope,
        E2E_API_URL: "http://127.0.0.1:18000", E2E_BASE_URL: "http://localhost:4173",
        E2E_TENANT_CODE: "qa-ymath-realuse-fe-123-1-abcdef123456",
        E2E_RELEASE_API_MODE: "development", E2E_ALLOW_PRODUCTION_WRITES: "0", E2E_STRICT: "strict",
        E2E_STUDENT_PARENT_REALUSE: "1", E2E_ALLOW_REAL_ALIMTALK: "0",
        E2E_STUDENT_PASS: "development-discovery-only" },
    });
    const report = JSON.parse(output);
    assert.equal(report.config.maxFailures, maxFailures, "only the opted-in diagnostic dispatch continues after failures");
    assert.equal(report.config.workers, 1);
    assert.equal(report.config.forbidOnly, true);
    assert.ok(report.config.projects.every((project) => project.retries === 0));
    let discovered = 0;
    const counts = {};
    const visit = (suite) => {
      for (const spec of suite.specs || []) for (const test of spec.tests) {
        assert.equal(test.expectedStatus, "passed");
        assert.ok(!test.annotations?.some((annotation) => annotation.type === "skip"));
        assert.deepEqual(test.results, [], "--list must not run synthetic API scenarios");
        discovered += 1;
        const file = String(spec.file || suite.file).split(/[\\/]/).at(-1);
        counts[file] = (counts[file] || 0) + 1;
      }
      for (const child of suite.suites || []) visit(child);
    };
    visit(report);
    assert.equal(discovered, Object.values(inventory).reduce((sum, count) => sum + count, 0));
    assert.deepEqual(counts, Object.fromEntries(Object.entries(inventory)
      .map(([file, count]) => [file.split("/").at(-1), count])), "collection must match the same release inventory by file");
    // Playwright's --list reporter counts all unexecuted cases as skipped. These
    // are discovery-only, never accepted by assertReleaseSummary as real-use proof.
    assert.equal(report.stats.expected, 0);
    assert.throws(() => assertReleaseSummary(report));
  }
});

test("OMR archive cleanup verifies the retained inactive exam before fixed runner cleanup", () => {
  const source = readFileSync(new URL("../../e2e/admin/omr-review-realuse.spec.ts", import.meta.url), "utf8");
  assert.match(source, /\/exams\/\$\{created\.examId\}\/\?include_inactive=true/);
  assert.match(source, /Number\(retained\.body\?\.id\) !== created\.examId/);
  assert.match(source, /retained\.body\?\.title !== EXAM_TITLE/);
  assert.match(source, /retained\.body\?\.is_active !== false/);
  assert.match(source, /fixed SSM Cleanup for the exact Setup tenant/);
  assert.match(source, /post-cleanup Inspect zero/);
  assert.doesNotMatch(source, /cleanup_e2e_residue exact-token execution is required/);
});

test("long-video setup, runtime and PII-free browser evidence fail closed", () => {
  assert.equal(typeof runner.assertLongVideoSetup, "function");
  assert.equal(typeof runner.observeLongVideoRuntime, "function");
  assert.equal(typeof runner.syntheticLongVideoAsset, "function");

  const setup = {
    status: "YMATH_REALUSE_SCENARIO_READY",
    tenant_id: 91,
    student_ids: [101, 102],
    session_ids: [201, 202],
    synthetic_long_video: {
      access_mode: "PROCTORED_CLASS",
      duration_seconds: 900,
      hls_path: "qa-fixtures/video-long/master.m3u8",
      video_accesses: 2,
      video_id: 301,
    },
  };
  assert.doesNotThrow(() => runner.assertLongVideoSetup(setup));
  for (const invalid of [
    { ...setup, tenant_id: 0 },
    { ...setup, tenant_id: Number.MAX_SAFE_INTEGER + 1 },
    { ...setup, student_ids: [101] },
    { ...setup, session_ids: [201] },
    { ...setup, session_ids: [201, 202, 203] },
    { ...setup, session_ids: [201, 0] },
    { ...setup, synthetic_long_video: { ...setup.synthetic_long_video, duration_seconds: 899 } },
    { ...setup, synthetic_long_video: { ...setup.synthetic_long_video, hls_path: "foreign/master.m3u8" } },
    { ...setup, synthetic_long_video: { ...setup.synthetic_long_video, video_accesses: 1 } },
    { ...setup, synthetic_long_video: { ...setup.synthetic_long_video, video_id: Number.MAX_SAFE_INTEGER + 1 } },
  ]) assert.throws(() => runner.assertLongVideoSetup(invalid));

  const runtime = {
    videos: 1, video_accesses: 2, proctored_video_accesses: 2, video_progresses: 2,
    playback_sessions: 4, active_playback_sessions: 0, playback_events: 20,
    player_errors: 0, violated_events: 0,
  };
  assert.deepEqual(runner.observeLongVideoRuntime(runtime), {
    videoCount: 1, videoAccessCount: 2, progressCount: 2, playbackSessionCount: 4,
    activePlaybackSessionCount: 0, playbackEventCount: 20, playerErrorCount: 0,
    violatedEventCount: 0,
  });
  for (const invalid of [
    { ...runtime, videos: 0 }, { ...runtime, video_progresses: 1 },
    { ...runtime, active_playback_sessions: 1 }, { ...runtime, player_errors: 1 },
    { ...runtime, violated_events: 1 },
  ]) assert.throws(() => runner.observeLongVideoRuntime(invalid));
  // Exiting both players must close all four pre/post-reload sessions.
  for (const invalid of [
    { ...runtime, active_playback_sessions: 2 },
    { ...runtime, active_playback_sessions: 5 },
    { ...runtime, active_playback_sessions: -1 },
    { ...runtime, active_playback_sessions: 1.5 },
  ]) assert.throws(() => runner.observeLongVideoRuntime(invalid));

  const master = runner.syntheticLongVideoAsset("/__qa__/video-long/master.m3u8");
  assert.equal(master.contentType, "application/vnd.apple.mpegurl");
  assert.match(master.body.toString(), /#EXTINF:900\.0,/);
  assert.ok(runner.syntheticLongVideoAsset("/__qa__/video-long/init.mp4").body.length > 0);
  assert.ok(runner.syntheticLongVideoAsset("/__qa__/video-long/media.m4s").body.length > 0);
  assert.throws(() => runner.syntheticLongVideoAsset("/__qa__/video-long/foreign.m4s"));

  const report = completeFlowReport();
  const longResult = report.suites.at(-1).specs[0].tests[0].results[0];
  longResult.stdout = [{ text: `${JSON.stringify({ longVideoRealUse: {
    schema: "student-video-renewal/v1", contexts: 2, desktop: 1, mobile: 1,
    minimumPlaybackSeconds: 690, minimumWallSeconds: 690,
    bootstrapCount: 2, renewCount: 2, endBeforeRenewCount: 0,
    initialMasterLoadCount: 2, initialMediaLoadCount: 4,
    posterLoadCount: 2,
    minimumRenewalAdvanceSeconds: 5, sourceReloadCount: 0,
    sameDomCount: 2, sameSessionCount: 2, tokenRotationCount: 2,
    progressPersistedCount: 2, maxReloadDriftSeconds: 2,
    consoleErrorCount: 0, pageErrorCount: 0, requestErrorCount: 0,
    horizontalOverflowCount: 0,
    bootstrapPolicyObservedCount: 2, bootstrapPolicyMonitoringTrueCount: 2, bootstrapPolicyProctoredCount: 2,
  } })}\n${JSON.stringify({ longVideoCheckpoint: {
    schema: "student-video-renewal-checkpoint/v1", viewport: "desktop", stage: "playback-started",
  } })}\n${JSON.stringify({ longVideoCheckpoint: {
    schema: "student-video-renewal-checkpoint/v1", viewport: "mobile", stage: "navigated",
  } })}\n${JSON.stringify({ longVideoPagehideListener: {
    schema: "student-video-renewal-pagehide-listener/v1", viewport: "desktop", stage: "playback-running",
    added: 1, removed: 0, live: 1,
  } })}\n${JSON.stringify({ longVideoPagehideListener: {
    schema: "student-video-renewal-pagehide-listener/v1", viewport: "desktop", stage: "before-reload",
    added: 1, removed: 1, live: 0,
  } })}\n${JSON.stringify({ longVideoPagehideListener: {
    schema: "student-video-renewal-pagehide-listener/v1", viewport: "mobile", stage: "playback-running",
    added: 1, removed: 0, live: 1,
  } })}\n${JSON.stringify({ longVideoPagehideListener: {
    // Inconsistent live (should be added-removed = 1, not 0) -- must be rejected, not silently accepted.
    schema: "student-video-renewal-pagehide-listener/v1", viewport: "mobile", stage: "before-reload",
    added: 1, removed: 0, live: 0,
  } })}\n` }];
  assert.deepEqual(runner.observeReleaseTestResult(JSON.stringify(report)).longVideoCheckpoint, {
    desktop: "playback-started", mobile: "navigated",
  });
  assert.deepEqual(runner.observeReleaseTestResult(JSON.stringify(report)).longVideoPagehideListener, {
    desktop: { "playback-running": { added: 1, removed: 0, live: 1 }, "before-reload": { added: 1, removed: 1, live: 0 } },
    mobile: { "playback-running": { added: 1, removed: 0, live: 1 }, "before-reload": null },
  }, "an inconsistent live value is dropped, not silently accepted -- the rest of the valid payloads still parse");
  assert.deepEqual(runner.observeReleaseTestResult(JSON.stringify(report)).longVideo, {
    schemaMatches: true, contextCount: 2, desktopCount: 1, mobileCount: 1,
    minimumPlaybackSeconds: 690, minimumWallSeconds: 690,
    bootstrapCount: 2, renewCount: 2, endBeforeRenewCount: 0,
    initialMasterLoadCount: 2, initialMediaLoadCount: 4,
    posterLoadCount: 2,
    minimumRenewalAdvanceSeconds: 5, sourceReloadCount: 0,
    sameDomCount: 2, sameSessionCount: 2, tokenRotationCount: 2,
    progressPersistedCount: 2, maxReloadDriftSeconds: 2,
    consoleErrorCount: 0, pageErrorCount: 0, requestErrorCount: 0,
    horizontalOverflowCount: 0,
    bootstrapPolicyObservedCount: 2, bootstrapPolicyMonitoringTrueCount: 2, bootstrapPolicyProctoredCount: 2,
  });
  longResult.stdout[0].text += `${JSON.stringify({ longVideoFailure: {
    schema: "student-video-renewal-failure/v1",
    contexts: ["desktop", "mobile"].map((viewport) => ({
      viewport, videoMounted: true, currentTime: 675, duration: 900, wallSeconds: 690,
      paused: false, ended: false, readyState: 4, networkState: 1,
      bootstrapCount: 1, renewCount: 1, progressCount: 24, latestProgress: 674,
      accessCheckCount: 24, masterLoads: 1, mediaLoads: 2,
      consoleErrorCount: 0, pageErrorCount: 0, requestErrorCount: 0,
      responseFailureKind: viewport === "desktop" ? "video-home" : "access",
      responseFailureCode: "api-origin",
    })),
  } })}\n`;
  assert.deepEqual(runner.observeReleaseTestResult(JSON.stringify(report)).longVideoFailure, {
    schemaMatches: true,
    contexts: ["desktop", "mobile"].map((viewport) => ({
      accessCheckCount: 24, bootstrapCount: 1, consoleErrorCount: 0, currentTime: 675,
      duration: 900, ended: false, latestProgress: 674, masterLoads: 1, mediaLoads: 2,
      networkState: 1, pageErrorCount: 0, paused: false, progressCount: 24, readyState: 4,
      renewCount: 1, requestErrorCount: 0,
      responseFailureKind: viewport === "desktop" ? "video-home" : "access",
      responseFailureCode: "api-origin",
      videoMounted: true, viewport, wallSeconds: 690,
    })),
  });
  const unsafeFailureReport = structuredClone(report);
  const unsafeFailureResult = unsafeFailureReport.suites.at(-1).specs[0].tests[0].results[0];
  unsafeFailureResult.stdout = [{ text: JSON.stringify({ longVideoFailure: {
    schema: "student-video-renewal-failure/v1",
    contexts: [{
      viewport: "desktop", videoMounted: false, currentTime: null, duration: null, wallSeconds: 0,
      paused: null, ended: null, readyState: null, networkState: null,
      bootstrapCount: 0, renewCount: 0, progressCount: 0, latestProgress: null,
      accessCheckCount: 0, masterLoads: 0, mediaLoads: 0,
      consoleErrorCount: 0, pageErrorCount: 0, requestErrorCount: 0,
      responseFailureKind: null,
      responseFailureCode: null,
      studentName: "must-not-publish",
    }],
  } }) }];
  const unsafeFailureObservation = runner.observeReleaseTestResult(JSON.stringify(unsafeFailureReport));
  assert.equal(unsafeFailureObservation.longVideoFailure, null);
  assert.doesNotMatch(JSON.stringify(unsafeFailureObservation), /must-not-publish/);
  const codedFailureReport = completeFlowReport();
  const codedFailure = codedFailureReport.suites.at(-1).specs[0].tests[0];
  codedFailure.status = "unexpected";
  codedFailure.results[0] = { status: "failed", errors: [{
    message: "locator.evaluate: Target page, context or browser has been closed\n"
      + "expect(received).toBeGreaterThanOrEqual(expected)\nExpected: >= 690\nsecret-token",
  }] };
  const codedObservation = runner.observeReleaseTestResult(JSON.stringify(codedFailureReport));
  assert.deepEqual(codedObservation.longVideoErrorCodes, [
    "context-closed", "playback-below-690", "video-evaluate-failed",
  ]);
  assert.doesNotMatch(JSON.stringify(codedObservation), /secret-token/);
  const playwrightErrorShapeReport = completeFlowReport();
  const playwrightErrorShape = playwrightErrorShapeReport.suites.at(-1).specs[0].tests[0];
  playwrightErrorShape.status = "unexpected";
  playwrightErrorShape.results[0] = {
    status: "failed",
    errors: [],
    error: {
      message: "locator.evaluate: Target page, context or browser has been closed\nsecret-token",
    },
  };
  const playwrightErrorShapeObservation = runner.observeReleaseTestResult(JSON.stringify(playwrightErrorShapeReport));
  assert.deepEqual(playwrightErrorShapeObservation.longVideoErrorCodes, [
    "context-closed", "video-evaluate-failed",
  ]);
  assert.doesNotMatch(JSON.stringify(playwrightErrorShapeObservation), /secret-token/);
  for (const invalidEvidence of [
    { sourceReloadCount: 1 },
    { minimumRenewalAdvanceSeconds: 4 },
    { initialMasterLoadCount: 1 },
    { initialMediaLoadCount: 3 },
    { posterLoadCount: 1 },
  ]) {
    const invalidReport = completeFlowReport();
    invalidReport.suites.at(-1).specs[0].tests[0].results[0].stdout = [{ text: `${JSON.stringify({ longVideoRealUse: {
      schema: "student-video-renewal/v1", contexts: 2, desktop: 1, mobile: 1,
      minimumPlaybackSeconds: 690, minimumWallSeconds: 690,
      bootstrapCount: 2, renewCount: 2, endBeforeRenewCount: 0,
      initialMasterLoadCount: 2, initialMediaLoadCount: 4,
      posterLoadCount: 2,
      minimumRenewalAdvanceSeconds: 5, sourceReloadCount: 0,
      sameDomCount: 2, sameSessionCount: 2, tokenRotationCount: 2,
      progressPersistedCount: 2, maxReloadDriftSeconds: 2,
      consoleErrorCount: 0, pageErrorCount: 0, requestErrorCount: 0,
      horizontalOverflowCount: 0, ...invalidEvidence,
    } })}\n` }];
    assert.equal(runner.observeReleaseTestResult(JSON.stringify(invalidReport)).longVideo, null);
  }
  longResult.stdout[0].text = `${JSON.stringify({ longVideoRealUse: {
    schema: "student-video-renewal/v1", contexts: 2, studentName: "must-not-publish",
  } })}\n`;
  assert.equal(runner.observeReleaseTestResult(JSON.stringify(report)).longVideo, null);
  longResult.stdout[0].text = `${JSON.stringify({ longVideoCheckpoint: {
    schema: "student-video-renewal-checkpoint/v1", viewport: "desktop",
    stage: "playback-started", studentName: "must-not-publish",
  } })}\n`;
  assert.deepEqual(runner.observeReleaseTestResult(JSON.stringify(report)).longVideoCheckpoint, {
    desktop: null, mobile: null,
  });
});

test("long-video bootstrap policy counters reject a missing field and an impossible count, never silently clamp", () => {
  const validPayload = {
    schema: "student-video-renewal/v1", contexts: 2, desktop: 1, mobile: 1,
    minimumPlaybackSeconds: 690, minimumWallSeconds: 690,
    bootstrapCount: 2, renewCount: 2, endBeforeRenewCount: 0,
    initialMasterLoadCount: 2, initialMediaLoadCount: 4, posterLoadCount: 2,
    minimumRenewalAdvanceSeconds: 5, sourceReloadCount: 0,
    sameDomCount: 2, sameSessionCount: 2, tokenRotationCount: 2,
    progressPersistedCount: 2, maxReloadDriftSeconds: 2,
    consoleErrorCount: 0, pageErrorCount: 0, requestErrorCount: 0, horizontalOverflowCount: 0,
    bootstrapPolicyObservedCount: 4, bootstrapPolicyMonitoringTrueCount: 2, bootstrapPolicyProctoredCount: 2,
  };
  const report = completeFlowReport();
  const longResult = report.suites.at(-1).specs[0].tests[0].results[0];
  const withStdout = (payload) => { longResult.stdout = [{ text: `${JSON.stringify({ longVideoRealUse: payload })}\n` }]; };

  withStdout(validPayload);
  assert.ok(runner.observeReleaseTestResult(JSON.stringify(report)).longVideo);

  const { bootstrapPolicyObservedCount: _omit, ...missingField } = validPayload;
  withStdout(missingField);
  assert.equal(runner.observeReleaseTestResult(JSON.stringify(report)).longVideo, null,
    "an omitted bootstrap-policy counter is rejected, not defaulted");

  withStdout({ ...validPayload, bootstrapPolicyMonitoringTrueCount: 5 });
  assert.equal(runner.observeReleaseTestResult(JSON.stringify(report)).longVideo, null,
    "monitoring-true count cannot exceed the observed bootstrap count -- reject, never clamp");

  withStdout({ ...validPayload, bootstrapPolicyProctoredCount: 5 });
  assert.equal(runner.observeReleaseTestResult(JSON.stringify(report)).longVideo, null,
    "proctored count cannot exceed the observed bootstrap count -- reject, never clamp");
});

test("synthetic 900-second HLS fixture decodes and advances in real Chromium", { timeout: 15_000 }, async () => {
  const server = http.createServer((request, response) => {
    try {
      const pathname = new URL(request.url, "http://unit").pathname;
      if (pathname === "/") {
        response.writeHead(200, { "content-type": "text/html" });
        response.end('<!doctype html><video muted playsinline></video>');
        return;
      }
      const asset = runner.syntheticLongVideoAsset(pathname);
      response.writeHead(200, { "content-type": asset.contentType, "cache-control": "no-store" });
      response.end(asset.body);
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.addScriptTag({ path: fileURLToPath(new URL("../../node_modules/hls.js/dist/hls.min.js", import.meta.url)) });
    await page.evaluate(() => {
      const video = document.querySelector("video");
      const hls = new window.Hls({ lowLatencyMode: false });
      window.__unitHls = hls;
      hls.loadSource("/__qa__/video-long/master.m3u8");
      hls.attachMedia(video);
    });
    await assert.doesNotReject(async () => {
      await page.waitForFunction(() => document.querySelector("video")?.duration === 900);
      await page.evaluate(() => document.querySelector("video").play());
      await page.waitForFunction(() => document.querySelector("video")?.currentTime >= 1);
    });
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("official runner opts into two-student long-video setup without publishing credentials", async () => {
  const runnerSource = readFileSync(new URL("../run-development-release-canary.mjs", import.meta.url), "utf8");
  const configSource = readFileSync(new URL("../../playwright.development-release.config.ts", import.meta.url), "utf8");
  const specSource = readFileSync(new URL("../../e2e/student/video-playback-renewal.realuse.spec.ts", import.meta.url), "utf8");
  const posterBridgeSource = readFileSync(new URL("../../e2e/helpers/syntheticVideoPosterBridge.ts", import.meta.url), "utf8");
  const responseKindSource = readFileSync(new URL("../../e2e/helpers/videoPlaybackResponseKind.ts", import.meta.url), "utf8");
  const playerSource = readFileSync(new URL("../../src/app_student/domains/video/playback/player/StudentVideoPlayer.tsx", import.meta.url), "utf8");
  const playerCssSource = readFileSync(new URL("../../src/app_student/domains/video/playback/player/player.css", import.meta.url), "utf8");
  assert.match(runnerSource, /SyntheticLongVideo: \[syntheticLongVideo \? "true" : "false"\]/);
  assert.match(runnerSource, /scenario = await operation\("Setup"\)/);
  assert.match(runnerSource, /E2E_STUDENT2_USER: "ymath-qa-student-02"/);
  assert.match(runnerSource, /const longVideo = multipartOnly \? null : assertLongVideoSetup\(scenario\)/);
  assert.match(runnerSource, /E2E_LONG_VIDEO_ID: longVideo \? String\(longVideo\.video_id\) : ""/);
  assert.match(runnerSource, /E2E_LONG_VIDEO_TENANT_ID: String\(scenario\.tenant_id\)/);
  assert.equal(developmentRealUseCases["student/video-playback-renewal.realuse.spec.ts"], 1);
  assert.match(configSource, /timeout: 17 \* 60_000/);
  for (const required of ["690", "390", "500", "1366", "390", "reload", "playback/end/", "media/playback/renew/"]) {
    assert.match(specSource, new RegExp(required.replace("/", "\\/")));
  }
  assert.match(specSource, /bootstrapCountBeforeRenewal/);
  assert.doesNotMatch(specSource, /bootstrapCount:\s*states\.reduce\(\(total\) => total \+ 1/);
  assert.match(specSource, /toBeGreaterThan\(MINIMUM_PLAYBACK_SECONDS\)/);
  assert.match(specSource, /sourceReloadCount/);
  assert.match(specSource, /expect\(payload\.play_url == null\)\.toBe\(true\)/);
  assert.match(specSource, /state\.allowedMasterUrls\.size\)\.toBe\(2\)/);
  assert.match(specSource, /installSyntheticVideoPosterBridge/);
  assert.match(specSource, /classifyVideoPlaybackResponse/);
  assert.match(specSource, /if \(response\.request\(\)\.method\(\) === "OPTIONS"\) return;/);
  assert.ok(specSource.indexOf('response.request().method() === "OPTIONS"')
    < specSource.indexOf("const playbackResponseKind = classifyVideoPlaybackResponse"));
  assert.match(specSource, /state\.accessCheckCount\)\.toBeGreaterThanOrEqual\(1\)/);
  assert.match(specSource, /longVideoCheckpoint/);
  assert.match(runnerSource, /longVideoCheckpoint/);
  assert.match(specSource, /const pausedBeforeStart = await video\.evaluate/);
  assert.match(specSource, /if \(pausedBeforeStart\)/);
  assert.doesNotMatch(specSource, /await page\.locator\("button\.svpBigPlay"\)\.click\(\);/);
  assert.match(playerSource, /className="svpPlayScrim"/);
  const bigPlayRule = playerCssSource.match(/\.svpBigPlay\s*\{(?<body>[\s\S]*?)\}/)?.groups?.body || "";
  assert.doesNotMatch(bigPlayRule, /inset:\s*0/);
  assert.match(bigPlayRule, /width:\s*88px/);
  assert.match(bigPlayRule, /height:\s*88px/);
  assert.match(bigPlayRule, /z-index:\s*21/);
  const responseKindModule = await import(
    `data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(responseKindSource)).toString("base64")}`
  );
  const playbackPath = "https://api.example.test/api/v1/student/video/videos/17/playback/";
  assert.equal(responseKindModule.classifyVideoPlaybackResponse(playbackPath, "POST", 17), "bootstrap");
  assert.equal(responseKindModule.classifyVideoPlaybackResponse(`${playbackPath}?enrollment=23`, "POST", 17), "bootstrap");
  assert.equal(responseKindModule.classifyVideoPlaybackResponse(`${playbackPath}?access_check=1`, "GET", 17), "access");
  assert.equal(responseKindModule.classifyVideoPlaybackResponse(`${playbackPath}?access_check=1&enrollment=23`, "GET", 17), "access");
  for (const [url, method] of [
    [playbackPath, "GET"],
    [`${playbackPath}?access_check=1`, "POST"],
    [`${playbackPath}?enrollment=0`, "POST"],
    [`${playbackPath}?enrollment=23&enrollment=24`, "POST"],
    [`${playbackPath}?enrollment=23&extra=1`, "POST"],
    [`${playbackPath}?access_check=1&access_check=1`, "GET"],
    [`${playbackPath}?access_check=1&enrollment=0`, "GET"],
    [`${playbackPath}?access_check=1&extra=1`, "GET"],
  ]) {
    assert.equal(responseKindModule.classifyVideoPlaybackResponse(url, method, 17), "invalid");
  }
  assert.equal(responseKindModule.classifyVideoPlaybackResponse(
    "https://api.example.test/api/v1/student/video/videos/18/playback/", "POST", 17,
  ), "other");
  assert.match(specSource, /isSessionVideoList\(url\.pathname\)/);
  assert.match(specSource, /item\.id === videoId && item\.session_id === sessionId/);
  assert.match(specSource, /state\.sessionPosterCaptureCount \+= 1/);
  assert.match(specSource, /state\.sessionPosterCaptureCount\)\.toBeGreaterThan\(sessionPosterCapturesBeforeReload\)/);
  assert.match(specSource, /url\.pathname === "\/api\/v1\/student\/video\/me\/"/);
  assert.match(specSource, /lecture\.sessions\.some\(\(session\) => session\.id === sessionId\)/);
  assert.match(specSource, /state\.homePosterCaptureCount \+= 1/);
  assert.match(specSource, /state\.homePosterCaptureCount\)\.toBeGreaterThan\(homePosterCapturesBeforeExit\)/);
  assert.match(specSource, /expect\(state\.requestErrorCount\)\.toBe\(0\);\s*expect\(state\.bootstraps\)/s);
  assert.match(posterBridgeSource, /state\.allowedPosterUrls\.has\(rawUrl\)/);
  assert.match(posterBridgeSource, /for \(let attempt = 0; attempt < 60; attempt \+= 1\)/);
  assert.match(posterBridgeSource, /await route\.fallback\(\)/);
  assert.ok(posterBridgeSource.indexOf("await route.fulfill")
    < posterBridgeSource.indexOf("state.posterLoads += 1"));
  assert.doesNotMatch(specSource, /state\.masterLoads\)\.toBeGreaterThanOrEqual\(2\)/);
  assert.doesNotMatch(specSource, /state\.mediaLoads\)\.toBeGreaterThanOrEqual\(4\)/);
});

const posterBridgeSource = readFileSync(new URL("../../e2e/helpers/syntheticVideoPosterBridge.ts", import.meta.url), "utf8");
const { installSyntheticVideoPosterBridge } = await import(
  `data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(posterBridgeSource)).toString("base64")}`
);

test("real Chromium bridges only exact response-derived posters and HLS origin", { timeout: 45_000 }, async () => {
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<!doctype html><main>release boundary fixture</main>");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const webOrigin = `http://127.0.0.1:${server.address().port}`;
  const mediaOrigin = "https://media.fixture.invalid";
  const expiresAt = Math.floor(Date.now() / 1_000) + 1_500;
  const signature = "a".repeat(43);
  const masterUrl = `${mediaOrigin}/qa-fixtures/video-long/master.m3u8?exp=${expiresAt}&kid=v1&sig=${signature}&uid=11`;
  const posterPath = "/tenants/7/video/hls/77/thumbnail.jpg";
  const version = Math.floor(Date.now() / 1_000);
  const posterQuery = `v=${version}&exp=${expiresAt}&sig=${signature}&kid=v1`;
  const posterUrl = `${mediaOrigin}${posterPath}?${posterQuery}`;
  const sessionPosterUrl = `${mediaOrigin}${posterPath}?v=${version}&exp=${expiresAt + 1}&sig=${"b".repeat(43)}&kid=v1`;
  const delayedSessionPosterUrl = `${mediaOrigin}${posterPath}?v=${version}&exp=${expiresAt + 2}&sig=${"c".repeat(43)}&kid=v1`;
  const clockSkewPosterUrl = `${mediaOrigin}${posterPath}?v=${version}&exp=${Math.floor(Date.now() / 1_000) + 21_630}&sig=${"d".repeat(43)}&kid=v1`;
  const supportExpiry = Math.floor(Date.now() / 1_000) + 600;
  const supportPosterUrl = `${mediaOrigin}${posterPath}?v=${version}&exp=${supportExpiry}&sig=${"e".repeat(43)}&kid=v1`;
  let browser;
  try {
    browser = await chromium.launch();
    const context = await browser.newContext();
    const guard = await installReleaseContextGuard(context, {
      mode: "development", webOrigin, apiOrigin: "http://127.0.0.1:1", tenantCode: "qa-ymath-realuse-unit",
    });
    await context.route("**/qa-fixtures/video-long/**", async (route) => {
      if (route.request().url() !== masterUrl) {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/vnd.apple.mpegurl",
        headers: { "access-control-allow-origin": webOrigin },
        body: "#EXTM3U\n#EXT-X-ENDLIST\n",
      });
    });
    const state = {
      responseChain: Promise.resolve(),
      allowedMasterUrls: new Set([masterUrl]),
      allowedPosterUrls: new Set([posterUrl, sessionPosterUrl, clockSkewPosterUrl, supportPosterUrl]),
      supportPosterExpiries: new Map([[supportPosterUrl, supportExpiry]]),
      posterLoads: 0,
    };
    await installSyntheticVideoPosterBridge(context, state, 7, 77);
    const page = await context.newPage();
    await page.goto(webOrigin);
    assert.equal(await page.evaluate(async (url) => (await fetch(url)).status, masterUrl), 200);
    assert.equal(await page.evaluate((url) => new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
      image.src = url;
    }), posterUrl), true);
    assert.equal(await page.evaluate((url) => new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
      image.src = url;
    }), sessionPosterUrl), true);
    setTimeout(() => {
      state.responseChain = state.responseChain.then(async () => {
        state.allowedPosterUrls.add(delayedSessionPosterUrl);
      });
    }, 100);
    assert.equal(await page.evaluate((url) => new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
      image.src = url;
    }), delayedSessionPosterUrl), true);
    assert.equal(await page.evaluate((url) => new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
      image.src = url;
    }), clockSkewPosterUrl), true);
    assert.equal(await page.evaluate((url) => new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
      image.src = url;
    }), supportPosterUrl), true);
    assert.equal(state.posterLoads, 5);
    assert.doesNotThrow(() => guard.assertClean());
    await context.close();

    const rejected = [
      {
        url: `${mediaOrigin}${posterPath}?v=${version}&exp=${expiresAt + 2}&sig=${"c".repeat(43)}&kid=v1`,
        kind: "poster",
        responseDerived: false,
      },
      { url: `https://foreign.fixture.invalid${posterPath}?${posterQuery}`, kind: "poster" },
      { url: `${mediaOrigin}/tenants/8/video/hls/77/thumbnail.jpg?${posterQuery}`, kind: "poster" },
      { url: `${mediaOrigin}/tenants/7/video/hls/78/thumbnail.jpg?${posterQuery}`, kind: "poster" },
      { url: `${mediaOrigin}${posterPath}?v=${version}&exp=${expiresAt}&kid=v1`, kind: "poster" },
      { url: `${posterUrl}&uid=11`, kind: "poster" },
      { url: `${mediaOrigin}${posterPath}?v=${version}&exp=${expiresAt + 21_600}&sig=${signature}&kid=v1`, kind: "poster" },
      { url: `${mediaOrigin}${posterPath}?v=${version}&exp=${Math.floor(Date.now() / 1_000) + 21_720}&sig=${signature}&kid=v1`, kind: "poster" },
      { url: `${mediaOrigin}${posterPath}?v=1e3&exp=${expiresAt}&sig=${signature}&kid=v1`, kind: "poster" },
      { url: `${mediaOrigin}${posterPath}?v=0${version}&exp=${expiresAt}&sig=${signature}&kid=v1`, kind: "poster" },
      { url: masterUrl.replace("&uid=11", ""), kind: "hls" },
      { url: supportPosterUrl, kind: "poster" },
      { url: supportPosterUrl, kind: "poster", supportExpiry: supportExpiry + 1 },
      { url: supportPosterUrl, kind: "poster", supportExpiry, responseDerived: false },
      { url: supportPosterUrl.replace(mediaOrigin, "https://foreign.fixture.invalid"), kind: "poster", supportExpiry },
      { url: supportPosterUrl.replace(`exp=${supportExpiry}`, `exp=${version - 1}`), kind: "poster", supportExpiry: version - 1 },
    ];
    for (const { url: candidate, kind, responseDerived = true, supportExpiry: boundExpiry } of rejected) {
      const rejectedContext = await browser.newContext();
      const rejectedGuard = await installReleaseContextGuard(rejectedContext, {
        mode: "development", webOrigin, apiOrigin: "http://127.0.0.1:1", tenantCode: "qa-ymath-realuse-unit",
      });
      const rejectedState = {
        responseChain: Promise.resolve(),
        allowedMasterUrls: new Set([masterUrl]),
        allowedPosterUrls: new Set(responseDerived ? [candidate] : [posterUrl]),
        supportPosterExpiries: new Map(boundExpiry === undefined ? [] : [[candidate, boundExpiry]]),
        posterLoads: 0,
      };
      await rejectedContext.route("**/qa-fixtures/video-long/**", async (route) => {
        if (route.request().url() === masterUrl) {
          await route.fulfill({ status: 200, contentType: "application/vnd.apple.mpegurl", body: "#EXTM3U\n" });
          return;
        }
        await route.fallback();
      });
      await installSyntheticVideoPosterBridge(rejectedContext, rejectedState, 7, 77);
      const rejectedPage = await rejectedContext.newPage();
      await rejectedPage.goto(webOrigin);
      if (kind === "hls") {
        await rejectedPage.evaluate((url) => fetch(url).then(() => undefined).catch(() => undefined), candidate);
      } else {
        await rejectedPage.evaluate((url) => new Promise((resolve) => {
          const image = new Image();
          image.onload = image.onerror = () => resolve(undefined);
          image.src = url;
        }), candidate);
      }
      assert.throws(() => rejectedGuard.assertClean(), /Release request rejected \[origin\]/);
      assert.equal(rejectedState.posterLoads, 0);
      await rejectedContext.close();
    }
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("review poster fixture requires a class-bound origin and exact response", { timeout: 30_000 }, async () => {
  const source = readFileSync(new URL("../../e2e/helpers/videoStabilityProbe.ts", import.meta.url), "utf8");
  const start = source.indexOf("async function mediaBridge(");
  const end = source.indexOf("\nexport async function runVideoStabilityProbe", start);
  assert.ok(start >= 0 && end > start);
  const mediaBridge = new Function("expect", "installSyntheticVideoPosterBridge",
    `${stripTypeScriptTypes(source.slice(start, end))}; return mediaBridge;`)(expect, installSyntheticVideoPosterBridge);
  const server = http.createServer((request, response) => {
    const media = request.url === "/__qa__/video-long/master.m3u8";
    response.writeHead(200, { "content-type": media ? "application/vnd.apple.mpegurl" : "text/html" });
    response.end(media ? "#EXTM3U\n#EXT-X-ENDLIST\n" : "<!doctype html><main>review fixture</main>");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const webOrigin = `http://127.0.0.1:${server.address().port}`;
  const expiresAt = Math.floor(Date.now() / 1_000) + 1_500;
  const signature = "a".repeat(43);
  const mediaOrigin = "https://media.fixture.invalid";
  const master = `${mediaOrigin}/qa-fixtures/video-long/master.m3u8?exp=${expiresAt}&kid=v1&sig=${signature}&uid=11`;
  const posterPath = `/tenants/7/video/hls/77/thumbnail.jpg?v=1&exp=${expiresAt}&kid=v1&sig=${signature}`;
  const reviewPath = "/api/v1/media/review-stream/11111111-1111-4111-8111-111111111111/master.m3u8";
  let browser;
  try {
    browser = await chromium.launch();
    for (const scenario of [
      { bound: false, origin: mediaOrigin, admitted: false },
      { bound: true, origin: mediaOrigin, admitted: true },
      { bound: true, origin: "https://foreign.fixture.invalid", admitted: false },
    ]) {
      const context = await browser.newContext();
      const guard = await installReleaseContextGuard(context, {
        mode: "development", webOrigin, apiOrigin: "http://127.0.0.1:1", tenantCode: "qa-ymath-realuse-unit",
      });
      const bridge = await mediaBridge(context, webOrigin, webOrigin, 7, 77, scenario.bound ? master : undefined);
      const poster = scenario.origin + posterPath;
      await context.route("**/api/v1/student/video/videos/77/playback/", route => route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ play_url: reviewPath, video: { id: 77, thumbnail_url: poster } }),
      }));
      const page = await context.newPage();
      await page.goto(webOrigin);
      await page.evaluate(async () => {
        const response = await fetch("/api/v1/student/video/videos/77/playback/", { method: "POST" });
        await response.json();
      });
      assert.equal(await page.evaluate(url => new Promise(resolve => {
        const image = new Image();
        image.onload = () => resolve(true);
        image.onerror = () => resolve(false);
        image.src = url;
      }), poster), scenario.admitted);
      if (scenario.admitted) {
        assert.equal(await page.evaluate(async url => (await fetch(url)).text(),
          reviewPath.replace("/api/v1/media/review-stream/", "/review-media/")), "#EXTM3U\n#EXT-X-ENDLIST\n");
        await bridge.verify();
        assert.doesNotThrow(() => guard.assertClean());
      } else {
        assert.throws(() => guard.assertClean(), /Release request rejected \[origin\]/);
      }
      await context.close();
    }
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test("production permits reads and exact token authentication only", () => {
  assert.doesNotThrow(() => assertReleaseRequestSafe(production, "https://api.hakwonplus.com/healthz", "GET"));
  assert.doesNotThrow(() => assertReleaseRequestSafe(production, "https://api.hakwonplus.com/api/v1/token/", "POST", production.tenantCode));
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    assert.throws(() => assertReleaseRequestSafe(production, "https://api.hakwonplus.com/api/v1/community/posts/", method, production.tenantCode), /mutation refused/);
  }
  assert.throws(() => assertReleaseRequestSafe(production, "https://api.hakwonplus.com/api/v1/token/other/", "POST", production.tenantCode), /mutation refused/);
});

test("development requests require exact identity and cannot escape to production", () => {
  assert.doesNotThrow(() => assertReleaseRequestSafe(development, "http://127.0.0.1:18000/api/v1/community/posts/", "POST", development.tenantCode));
  for (const tenant of [undefined, "hakwonplus", `${development.tenantCode}-other`]) {
    assert.throws(() => assertReleaseRequestSafe(development, "http://127.0.0.1:18000/api/v1/community/posts/", "POST", tenant), /QA tenant/);
  }
  assert.throws(() => assertReleaseRequestSafe(development, "https://api.hakwonplus.com/api/v1/community/posts/", "GET", development.tenantCode), /escaped/);
});

test("only the exact public tenant metadata read may omit the tenant header", () => {
  assert.equal(assertReleaseRequestSafe(
    development,
    "http://127.0.0.1:18000/api/v1/core/og-meta/?hostname=localhost",
    "GET",
  ), "read");
  assert.equal(assertReleaseRequestSafe(
    production,
    "https://api.hakwonplus.com/api/v1/core/og-meta/?hostname=hakwonplus.com",
    "GET",
  ), "read");
  for (const url of [
    "http://127.0.0.1:18000/api/v1/core/og-meta/?hostname=hakwonplus.com",
    "http://127.0.0.1:18000/api/v1/core/og-meta/?hostname=localhost&extra=1",
    "http://127.0.0.1:18000/api/v1/core/og-meta/?hostname=localhost&hostname=localhost",
    "http://127.0.0.1:18000/api/v1/community/posts/",
  ]) {
    assert.throws(() => assertReleaseRequestSafe(development, url, "GET"), /QA tenant/);
  }
  assert.throws(() => assertReleaseRequestSafe(
    development,
    "http://127.0.0.1:18000/api/v1/core/og-meta/?hostname=localhost",
    "POST",
  ), /QA tenant/);
});

test("missing/unsafe release configuration fails before creating a scenario", () => {
  for (const overrides of [{}, { E2E_ALLOW_PRODUCTION_WRITES: "1" }, { E2E_API_URL: "https://api.hakwonplus.com" }]) {
    assert.throws(() => releaseBoundaryFromEnv({ E2E_RELEASE_API_MODE: "development", ...overrides }));
  }
});

test("cross-tenant denial probe reaches only an existing sibling qa tenant with a read-only loopback request", async () => {
  const names = [
    "E2E_RELEASE_API_MODE",
    "E2E_ALLOW_PRODUCTION_WRITES",
    "E2E_API_URL",
    "E2E_BASE_URL",
    "E2E_TENANT_CODE",
  ];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  const calls = [];
  Object.assign(process.env, {
    E2E_RELEASE_API_MODE: "development",
    E2E_ALLOW_PRODUCTION_WRITES: "0",
    E2E_API_URL: "http://127.0.0.1:18000",
    E2E_BASE_URL: "http://localhost:4173",
    E2E_TENANT_CODE: "qa-ymath-realuse-fe-123-1-primary000001",
  });
  globalThis.fetch = async (...args) => {
    calls.push(args);
    return new Response(null, { status: 401 });
  };
  try {
    assert.equal(await probeDevelopmentCrossTenantDenial({
      accessToken: "unit-token",
      participantId: 71,
      targetTenantCode: "qa-ymath-realuse-fe-123-1-sibling000001",
    }), 401);
    assert.equal(String(calls[0][0]), "http://127.0.0.1:18000/api/v1/clinic/participants/71/");
    assert.equal(calls[0][1].method, "GET");
    assert.equal(calls[0][1].redirect, "manual");
    assert.equal(calls[0][1].headers["X-Tenant-Code"], "qa-ymath-realuse-fe-123-1-sibling000001");
    await assert.rejects(() => probeDevelopmentCrossTenantDenial({
      accessToken: "unit-token",
      participantId: 71,
      targetTenantCode: process.env.E2E_TENANT_CODE,
    }), /distinct disposable QA tenant/);
    await assert.rejects(() => probeDevelopmentCrossTenantDenial({
      accessToken: "unit-token",
      participantId: 0,
      targetTenantCode: "qa-ymath-realuse-fe-123-1-sibling000001",
    }), /exact participant/);
    assert.equal(calls.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});

test("APIRequestContext mutation methods are rejected before network and redirects are disabled", async () => {
  const calls = [];
  const request = Object.fromEntries(["fetch", "get", "head", "post", "put", "patch", "delete"].map((verb) => [verb, async (...args) => { calls.push([verb, ...args]); return { status: () => 200, ok: () => true }; }]));
  installReleaseRequestGuard(request, production);
  const headers = { "x-tenant-code": production.tenantCode };
  assert.throws(() => request.post("https://api.hakwonplus.com/api/v1/community/posts/", { headers }), /mutation refused/);
  assert.throws(() => request.fetch("https://api.hakwonplus.com/api/v1/community/posts/1/", { method: "DELETE", headers }), /mutation refused/);
  assert.equal(calls.length, 0);
  await request.get("https://api.hakwonplus.com/healthz");
  assert.equal(calls[0][2].maxRedirects, 0);
  assert.throws(() => request.get("https://external.example/healthz", { headers: { authorization: "Bearer unit" } }), /escaped/);
});

test("APIRequestContext retries one transport rejection only for GET/HEAD and records safe diagnostics", async () => {
  const install = (failures, diagnostics, transport, onViolation = () => {}) => {
    const attempts = [];
    const request = Object.fromEntries(["fetch", "get", "head", "post", "put", "patch", "delete"].map((verb) => [verb, async (url, options = {}) => {
      const method = verb === "fetch" ? String(options.method || "GET").toUpperCase() : verb.toUpperCase();
      attempts.push({ method, url });
      const key = `${method} ${new URL(url).pathname}`;
      if ((failures.get(key) || 0) > 0) {
        failures.set(key, failures.get(key) - 1);
        throw new Error(`socket failed for student-secret at ${url}`);
      }
      return { status: () => 200, ok: () => true };
    }]));
    installReleaseRequestGuard(request, development, undefined, undefined, onViolation, transport,
      (diagnostic) => diagnostics.push(diagnostic));
    return { request, attempts };
  };

  const diagnostics = [];
  const transport = { readFetchRetries: 0 };
  let violations = 0;
  const failures = new Map([
    ["GET /api/v1/core/tenant/by-host/", 1],
    ["HEAD /api/v1/core/tenant/by-host/", 2],
    ["POST /api/v1/token/", 1],
    ["PUT /api/v1/core/tenant/by-host/", 1],
    ["PATCH /api/v1/core/tenant/by-host/", 1],
    ["DELETE /api/v1/core/tenant/by-host/", 1],
    ["GET /api/v1/parents/by-login/student-secret/", 2],
  ]);
  const { request, attempts } = install(failures, diagnostics, transport, () => { violations += 1; });
  const headers = { "x-tenant-code": development.tenantCode };

  await request.get(`${development.apiOrigin}/api/v1/core/tenant/by-host/`, { headers });
  await assert.rejects(() => request.head(`${development.apiOrigin}/api/v1/core/tenant/by-host/`, { headers }),
    /Release APIRequestContext transport rejected/);
  await assert.rejects(() => request.post(`${development.apiOrigin}/api/v1/token/`, { headers }),
    /Release APIRequestContext transport rejected/);
  for (const method of ["put", "patch", "delete"]) {
    await assert.rejects(() => request[method](`${development.apiOrigin}/api/v1/core/tenant/by-host/`, { headers }),
      /Release APIRequestContext transport rejected/);
  }
  await assert.rejects(() => request.get(`${development.apiOrigin}/api/v1/parents/by-login/student-secret/`, { headers }),
    /Release APIRequestContext transport rejected/);

  assert.equal(attempts.filter(({ method }) => method === "GET").length, 4);
  assert.equal(attempts.filter(({ method }) => method === "HEAD").length, 2);
  assert.equal(attempts.filter(({ method }) => method === "POST").length, 1, "mutation transport is never replayed");
  for (const method of ["PUT", "PATCH", "DELETE"]) {
    assert.equal(attempts.filter((attempt) => attempt.method === method).length, 1, `${method} transport is never replayed`);
  }
  assert.equal(transport.readFetchRetries, 3, "each GET/HEAD call gets at most one retry");
  assert.equal(violations, 6, "only unrecovered transports fail the boundary");
  assert.deepEqual(diagnostics, [
    { method: "GET", pathTemplate: "/api/v1/core/tenant/by-host/", requestKind: "read", stage: "initial", transportCode: "transport" },
    { method: "HEAD", pathTemplate: "/api/v1/core/tenant/by-host/", requestKind: "read", stage: "initial", transportCode: "transport" },
    { method: "HEAD", pathTemplate: "/api/v1/core/tenant/by-host/", requestKind: "read", stage: "retry", transportCode: "transport" },
    { method: "POST", pathTemplate: "/api/v1/token/", requestKind: "mutation", stage: "initial", transportCode: "transport" },
    { method: "PUT", pathTemplate: "/api/v1/core/tenant/by-host/", requestKind: "mutation", stage: "initial", transportCode: "transport" },
    { method: "PATCH", pathTemplate: "/api/v1/core/tenant/by-host/", requestKind: "mutation", stage: "initial", transportCode: "transport" },
    { method: "DELETE", pathTemplate: "/api/v1/core/tenant/by-host/", requestKind: "mutation", stage: "initial", transportCode: "transport" },
  ]);
  assert.doesNotMatch(JSON.stringify(diagnostics), /student-secret|parents\/by-login/);
});

test("only the reviewed canary screen observation schemas are permitted", () => {
  const url = "https://api.hakwonplus.com/api/v1/students/me/activity/";
  for (const screen_id of ["student.dashboard.home", "student.session.list", "student.grades.home", "student.exam.list", "student.video.home", "student.clinic.home", "student.guide.home", "student.assignment.submit"]) {
    for (const device_class of ["desktop", "tablet", "mobile"]) {
      const valid = { screen_id, device_class };
      assert.equal(assertReleaseRequestSafe(production, url, "POST", production.tenantCode, valid), "observation");
      for (const data of [undefined, {}, [], { ...valid, score: 100 }, { ...valid, homework_id: 1 }, { ...valid, screen_id: "student.video.player" }, { ...valid, screen_id: "student.exam.result" }, { ...valid, screen_id: "student.session.detail" }, { ...valid, screen_id: "student.grades.unknown" }, { ...valid, screen_id: "student.guide.unknown" }, { ...valid, screen_id: [screen_id] }, { ...valid, device_class: "unknown" }, { ...valid, device_class: [device_class] }]) {
        assert.throws(() => assertReleaseRequestSafe(production, url, "POST", production.tenantCode, data), /observation payload/);
      }
      for (const tenant of [undefined, "foreign-tenant"]) {
        assert.throws(() => assertReleaseRequestSafe(production, url, "POST", tenant, valid), /missing or foreign QA tenant/);
      }
      for (const method of ["PUT", "PATCH", "DELETE"]) {
        assert.throws(() => assertReleaseRequestSafe(production, url, method, production.tenantCode, valid), /mutation refused/);
      }
      assert.throws(() => assertReleaseRequestSafe(production, `${url}homework-open/`, "POST", production.tenantCode, { homework_id: 1 }), /mutation refused/);
      assert.throws(() => assertReleaseRequestSafe(production, `${production.apiOrigin}/api/v1/clinic/participants/bulk-create/`,
        "POST", production.tenantCode, { session_ids: [1] }), /mutation refused/);
    }
  }
});

test("same-artifact proxy preserves the real response and never sends credentials to an external origin", async () => {
  let handler;
  const calls = [];
  const context = {
    on() {}, route: async (_pattern, callback) => { handler = callback; },
    request: Object.fromEntries(["fetch", "get", "head", "post", "put", "patch", "delete"].map((verb) => [verb, async () => {}])),
  };
  const guard = await installReleaseContextGuard(context, development);
  const upstreamResponse = { status: () => 201, headers: () => ({ "access-control-allow-origin": development.webOrigin, "access-control-allow-credentials": "true" }) };
  const route = (url, tenant = development.tenantCode, response = upstreamResponse) => ({
    request: () => ({ url: () => url, method: () => "POST", postDataJSON: () => ({ title: "unit" }),
      headerValue: async () => tenant, allHeaders: async () => ({ origin: development.webOrigin, authorization: "Bearer unit-only", "x-tenant-code": tenant, host: "api.hakwonplus.com" }) }),
    fetch: async (options) => { calls.push({ operation: "upstream", options }); return response; },
    fulfill: async (options) => { calls.push({ operation: "fulfill", options }); },
    abort: async () => { calls.push({ operation: "abort" }); },
    continue: async () => { calls.push({ operation: "continue" }); },
  });
  await handler(route("https://api.hakwonplus.com/api/v1/community/posts/"));
  assert.equal(calls[0].options.url, "http://127.0.0.1:18000/api/v1/community/posts/");
  assert.equal(calls[0].options.headers.host, undefined);
  assert.equal(calls[0].options.maxRedirects, 0);
  assert.equal(calls[1].options.response, upstreamResponse);
  guard.assertClean();
  for (const url of ["https://foreign.example/api/v1/community/posts/", "https://api.hakwonplus.com.attacker.test/api/v1/community/posts/"]) {
    const before = calls.length;
    await handler(route(url));
    assert.deepEqual(calls.slice(before), [{ operation: "abort" }]);
  }
  const before = calls.length;
  await handler(route("https://api.hakwonplus.com/api/v1/community/posts/", "foreign-tenant"));
  assert.deepEqual(calls.slice(before), [{ operation: "abort" }]);
  await handler(route("https://api.hakwonplus.com/api/v1/community/posts/", development.tenantCode, { status: () => 302 }));
  assert.equal(calls.at(-1).operation, "abort");
  for (const cors of [{}, { "access-control-allow-origin": "https://foreign.example", "access-control-allow-credentials": "true" }]) {
    const before = calls.length;
    await handler(route("https://api.hakwonplus.com/api/v1/community/posts/", development.tenantCode, { status: () => 201, headers: () => cors }));
    assert.deepEqual(calls.slice(before).map((call) => call.operation), ["upstream", "abort"]);
  }
  assert.throws(() => guard.assertClean(), /Release API boundary failed/);
});

test("the verified student's profile visit is answered locally and never forwarded in production", async () => {
  let handle;
  const context = { route: async (_, handler) => { handle = handler; },
    request: { fetch: async () => assert.fail("direct API call") } };
  const guard = await installReleaseContextGuard(context, production);
  const activity = "/api/v1/students/me/activity/";
  const identity = "/api/v1/core/me/";
  const payload = { screen_id: "student.profile.home", device_class: "desktop" };
  const headers = { origin: production.webOrigin, "x-tenant-code": production.tenantCode,
    authorization: "Bearer synthetic-student", "content-type": "application/json" };
  const network = [];
  async function visit(path, { method = "POST", data = payload, overrides = {}, role = "student", status = 200 } = {}) {
    const requestHeaders = { ...headers, ...overrides };
    let result;
    await handle({
      request: () => ({ url: () => production.apiOrigin + path, method: () => method,
        postDataJSON: () => data, headerValue: async key => requestHeaders[key], allHeaders: async () => ({ ...requestHeaders }) }),
      fetch: async () => {
        network.push(path);
        return { status: () => status, headers: () => ({ "content-type": "application/json",
          "access-control-allow-origin": production.webOrigin, "access-control-allow-credentials": "true" }),
          json: async () => ({ tenantRole: role }) };
      },
      abort: async () => { result = "rejected"; },
      fulfill: async options => { result = options; },
    });
    return result;
  }
  assert.equal(await visit(activity), "rejected");
  for (const role of ["parent", "teacher", "admin"]) {
    await visit(identity, { method: "GET", role });
    assert.equal(await visit(activity), "rejected");
  }
  await visit(identity, { method: "GET" });
  for (const device_class of ["desktop", "mobile"]) {
    const local = await visit(activity, { data: { ...payload, device_class } });
    assert.equal(local.status, 202);
    assert.deepEqual(JSON.parse(local.body), { accepted: false, ignored: "release_readonly" });
  }
  for (const options of [
    { data: { ...payload, device_class: "tablet" } }, { data: { ...payload, score: 80 } },
    { data: { ...payload, screen_id: "student.profile.unknown" } }, { method: "PUT" },
    { overrides: { authorization: "" } }, { overrides: { authorization: "Bearer other-account" } },
    { overrides: { "x-tenant-code": "other" } }, { overrides: { "x-student-id": "11" } },
    { overrides: { origin: "https://example.invalid" } }, { overrides: { "content-type": "text/plain" } },
  ]) assert.equal(await visit(activity, options), "rejected");
  assert.equal(await visit(activity + "?extra=1"), "rejected");
  await visit(identity, { method: "GET", status: 401 });
  assert.equal(await visit(activity), "rejected");
  assert.deepEqual(network, Array(5).fill(identity));
  assert.deepEqual(guard.observations, { attempted: 0, accepted: 0 });
  assert.throws(() => assertReleaseRequestSafe(production, production.apiOrigin + activity, "POST", production.tenantCode, payload),
    /observation payload/);
});

test("same BrowserContext reuses one release guard and one diagnostic stream", async () => {
  const handlers = [];
  const context = {
    on() {},
    route: async (_pattern, callback) => { handlers.push(callback); },
    request: Object.fromEntries(["fetch", "get", "head", "post", "put", "patch", "delete"].map((verb) => [verb, async () => {}])),
  };

  const first = await installReleaseContextGuard(context, development);
  const second = await installReleaseContextGuard(context, development);

  assert.strictEqual(second, first, "fixture and scenario helper must share the same context guard");
  assert.equal(handlers.length, 1, "a BrowserContext must have exactly one release route boundary");

  let mutationAttempts = 0;
  await handlers[0]({
    request: () => ({
      url: () => "https://api.hakwonplus.com/api/v1/students/me/activity/",
      method: () => "POST",
      postDataJSON: () => ({ screen_id: "student.dashboard.home", device_class: "desktop" }),
      headerValue: async () => development.tenantCode,
      allHeaders: async () => ({ origin: development.webOrigin, "x-tenant-code": development.tenantCode }),
    }),
    fetch: async () => {
      mutationAttempts += 1;
      throw new Error("unit mutation fetch interruption");
    },
    fulfill: async () => {},
    abort: async () => {},
    continue: async () => {},
  });

  assert.equal(mutationAttempts, 1, "mutation transport is never replayed");
  assert.deepEqual(first.requestTransportDiagnostics, [{
    method: "POST", pathTemplate: "/api/v1/students/me/activity/", requestKind: "mutation",
    stage: "initial", transportCode: "transport",
  }]);
  assert.strictEqual(second.requestTransportDiagnostics, first.requestTransportDiagnostics);
  assert.throws(() => first.assertClean(), /Release request rejected \[fetch-transport\]/);
  assert.throws(() => second.assertClean(), /Release request rejected \[fetch-transport\]/);
});

test("same BrowserContext refuses a different release boundary without reinstalling", async () => {
  const handlers = [];
  const context = {
    on() {},
    route: async (_pattern, callback) => { handlers.push(callback); },
    request: Object.fromEntries(["fetch", "get", "head", "post", "put", "patch", "delete"].map((verb) => [verb, async () => {}])),
  };
  const originalBoundary = { ...development };
  const first = await installReleaseContextGuard(context, originalBoundary);
  for (const changed of [
    { mode: "readonly" },
    { apiOrigin: "http://127.0.0.1:18001" },
    { webOrigin: "http://localhost:4174" },
    { tenantCode: "qa-ymath-realuse-foreign-unit" },
  ]) {
    await assert.rejects(installReleaseContextGuard(context, { ...development, ...changed }), /Release context boundary mismatch/);
  }
  originalBoundary.tenantCode = "qa-ymath-realuse-mutated-unit";
  await assert.rejects(installReleaseContextGuard(context, originalBoundary), /Release context boundary mismatch/);
  assert.strictEqual(await installReleaseContextGuard(context, { ...development }), first);
  assert.equal(handlers.length, 1);
});

test("concurrent BrowserContext guard installation waits for one completed route registration", async () => {
  let completeRegistration;
  let registrations = 0;
  const registered = new Promise((resolve) => { completeRegistration = resolve; });
  const context = {
    on() {},
    route: async () => { registrations += 1; await registered; },
    request: Object.fromEntries(["fetch", "get", "head", "post", "put", "patch", "delete"].map((verb) => [verb, async () => {}])),
  };
  let secondReady = false;
  const first = installReleaseContextGuard(context, development);
  const second = installReleaseContextGuard(context, { ...development }).then((guard) => { secondReady = true; return guard; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(secondReady, false, "no caller may use a context before its route boundary is installed");
  await assert.rejects(installReleaseContextGuard(context, { ...development, mode: "readonly" }), /Release context boundary mismatch/);
  completeRegistration();
  assert.strictEqual(await first, await second);
  assert.equal(registrations, 1);
});

test("failed BrowserContext route installation rejects every caller without leaving a reusable guard", async () => {
  let failRegistration;
  let registrations = 0;
  const registered = new Promise((_resolve, reject) => { failRegistration = reject; });
  const context = {
    on() {},
    route: async () => { registrations += 1; await registered; },
    request: Object.fromEntries(["fetch", "get", "head", "post", "put", "patch", "delete"].map((verb) => [verb, async () => {}])),
  };
  const first = installReleaseContextGuard(context, development);
  const second = installReleaseContextGuard(context, { ...development });
  const results = Promise.allSettled([first, second]);
  const failure = new Error("unit route registration failed");
  failRegistration(failure);
  assert.deepEqual(await results, [
    { status: "rejected", reason: failure },
    { status: "rejected", reason: failure },
  ]);
  await assert.rejects(installReleaseContextGuard(context, development), (error) => error === failure);
  assert.equal(registrations, 1, "a partially wrapped failed context must be discarded instead of reinstalled");
});

test("same-artifact proxy retries only safe read fetch transport and identifies the failing stage", async () => {
  const install = async () => {
    let handler;
    const context = {
      on() {}, route: async (_pattern, callback) => { handler = callback; },
      request: Object.fromEntries(["fetch", "get", "head", "post", "put", "patch", "delete"].map((verb) => [verb, async () => {}])),
    };
    return { guard: await installReleaseContextGuard(context, development), handler };
  };
  const response = { status: () => 200, ok: () => true, headers: () => ({
    "access-control-allow-origin": development.webOrigin,
    "access-control-allow-credentials": "true",
  }) };
  const makeRoute = (method, fetch, fulfill = async () => {}) => ({
    request: () => ({
      url: () => method === "POST"
        ? "https://api.hakwonplus.com/api/v1/students/me/activity/"
        : "https://api.hakwonplus.com/api/v1/core/tenant/by-host/",
      method: () => method,
      postDataJSON: () => undefined,
      headerValue: async () => development.tenantCode,
      allHeaders: async () => ({ origin: development.webOrigin, "x-tenant-code": development.tenantCode }),
    }),
    fetch,
    fulfill,
    abort: async () => {},
    continue: async () => {},
  });

  const safeRead = await install();
  let readAttempts = 0;
  let fulfillments = 0;
  await safeRead.handler(makeRoute("GET", async () => {
    readAttempts += 1;
    if (readAttempts < 2) throw new Error("unit loopback fetch interruption");
    return response;
  }, async () => { fulfillments += 1; }));
  assert.equal(readAttempts, 2);
  assert.equal(fulfillments, 1);
  assert.deepEqual(safeRead.guard.transport, {
    readFetchRetries: 1,
    mutationReplays: 0,
    suppressedAnalyticsBatches: 0,
    suppressedAnalyticsEvents: 0,
    suppressedCloudflareBeacons: 0,
    closingAborts: 0,
  });
  assert.deepEqual(safeRead.guard.requestTransportDiagnostics, [{
    method: "GET", pathTemplate: "/api/v1/core/tenant/by-host/", requestKind: "read",
    stage: "initial", transportCode: "transport",
  }]);
  assert.doesNotThrow(() => safeRead.guard.assertClean());

  const mutation = await install();
  let mutationAttempts = 0;
  await mutation.handler(makeRoute("POST", async () => {
    mutationAttempts += 1;
    throw new Error("unit mutation fetch interruption");
  }));
  assert.equal(mutationAttempts, 1, "a non-socket-hang-up mutation failure is never replayed");
  assert.deepEqual(mutation.guard.requestTransportDiagnostics, [{
    method: "POST", pathTemplate: "/api/v1/students/me/activity/", requestKind: "mutation",
    stage: "initial", transportCode: "transport",
  }]);
  assert.throws(() => mutation.guard.assertClean(), /Release request rejected \[fetch-transport\]/);

  const makeRouteAt = (url, method, fetch) => ({
    request: () => ({
      url: () => url,
      method: () => method,
      postDataJSON: () => undefined,
      headerValue: async () => development.tenantCode,
      allHeaders: async () => ({ origin: development.webOrigin, "x-tenant-code": development.tenantCode }),
    }),
    fetch,
    fulfill: async () => {},
    abort: async () => {},
    continue: async () => {},
  });

  // A replay-safe mutation template (append-only endpoint, canary asserts a
  // lower bound only) recovers from exactly one stale-socket hang-up, same as
  // a safe read.
  const replaySafeMutation = await install();
  let replaySafeAttempts = 0;
  await replaySafeMutation.handler(makeRouteAt(
    "https://api.hakwonplus.com/api/v1/media/playback/events/", "POST", async () => {
      replaySafeAttempts += 1;
      if (replaySafeAttempts < 2) throw new Error("socket hang up");
      return response;
    }));
  assert.equal(replaySafeAttempts, 2);
  assert.equal(replaySafeMutation.guard.transport.mutationReplays, 1);
  assert.doesNotThrow(() => replaySafeMutation.guard.assertClean());

  // The same signature on a non-whitelisted mutation (creates a playback
  // session; the canary asserts an exact session count) is never replayed.
  const unsafeMutation = await install();
  let unsafeAttempts = 0;
  await unsafeMutation.handler(makeRouteAt(
    "https://api.hakwonplus.com/api/v1/student/video/videos/123/playback/", "POST", async () => {
      unsafeAttempts += 1;
      throw new Error("socket hang up");
    }));
  assert.equal(unsafeAttempts, 1, "a non-whitelisted mutation endpoint is never replayed");
  assert.equal(unsafeMutation.guard.transport.mutationReplays, 0);
  assert.throws(() => unsafeMutation.guard.assertClean(), /Release request rejected \[fetch-transport\]/);

  // A degrading tunnel still fails the gate: the replay budget is capped
  // across the whole guard session, not granted per request.
  const exhausted = await install();
  for (let i = 0; i < 3; i += 1) {
    await exhausted.handler(makeRouteAt(
      "https://api.hakwonplus.com/api/v1/media/playback/events/", "POST", async () => {
        throw new Error("socket hang up");
      }));
  }
  assert.equal(exhausted.guard.transport.mutationReplays, 3);
  let fourthAttempts = 0;
  await exhausted.handler(makeRouteAt(
    "https://api.hakwonplus.com/api/v1/media/playback/events/", "POST", async () => {
      fourthAttempts += 1;
      throw new Error("socket hang up");
    }));
  assert.equal(fourthAttempts, 1, "the fourth failure in one session exceeds the replay cap and is terminal");
  assert.equal(exhausted.guard.transport.mutationReplays, 3, "the cap is not exceeded");

  const delivery = await install();
  let deliveryFetches = 0;
  await delivery.handler(makeRoute("GET", async () => {
    deliveryFetches += 1;
    return response;
  }, async () => { throw new Error("unit browser delivery interruption"); }));
  assert.equal(deliveryFetches, 1, "browser delivery failure must not replay upstream transport");
  assert.throws(() => delivery.guard.assertClean(), /Release request rejected \[fulfill-transport\]/);
});

test("route-fetch never reuses a pooled connection, and its stale-socket retry delay stays short", async () => {
  let handler;
  const context = {
    on() {}, route: async (_pattern, callback) => { handler = callback; },
    request: Object.fromEntries(["fetch", "get", "head", "post", "put", "patch", "delete"].map((verb) => [verb, async () => {}])),
  };
  const guard = await installReleaseContextGuard(context, development);
  const response = { status: () => 200, ok: () => true, headers: () => ({
    "access-control-allow-origin": development.webOrigin,
    "access-control-allow-credentials": "true",
  }) };
  const fetchCalls = [];
  const route = {
    request: () => ({
      url: () => "https://api.hakwonplus.com/api/v1/core/tenant/by-host/",
      method: () => "GET",
      postDataJSON: () => undefined,
      headerValue: async () => development.tenantCode,
      allHeaders: async () => ({ origin: development.webOrigin, "x-tenant-code": development.tenantCode }),
    }),
    fetch: async (options) => {
      fetchCalls.push(options);
      if (fetchCalls.length < 2) throw new Error("unit loopback fetch interruption");
      return response;
    },
    fulfill: async () => {},
    abort: async () => {},
    continue: async () => {},
  };
  const startedAt = Date.now();
  await handler(route);
  const elapsedMs = Date.now() - startedAt;
  assert.equal(fetchCalls.length, 2);
  assert.equal(fetchCalls[0].headers.connection, "close",
    "every attempt must refuse a pooled connection -- that reuse is the stale-socket root cause");
  assert.equal(fetchCalls[1].headers.connection, "close");
  assert.ok(elapsedMs < 300, `stale-socket retry delay must stay short (took ${elapsedMs}ms)`);
});

test("context teardown counts an aborted in-flight API request as closingAborts, never a web-origin one", async () => {
  const install = async () => {
    let handler;
    const context = {
      on() {}, route: async (_pattern, callback) => { handler = callback; },
      request: Object.fromEntries(["fetch", "get", "head", "post", "put", "patch", "delete"].map((verb) => [verb, async () => {}])),
    };
    return { guard: await installReleaseContextGuard(context, development), handler };
  };
  const makeInFlightRoute = (url) => {
    let aborted = null;
    return {
      route: {
        request: () => ({ url: () => url }),
        abort: async (reason) => { aborted = reason; },
        fetch: async () => { throw new Error("must not be called while closing"); },
        fulfill: async () => { throw new Error("must not be called while closing"); },
        continue: async () => { throw new Error("must not be called while closing"); },
      },
      wasAborted: () => aborted,
    };
  };

  const teardown = await install();
  await teardown.guard.beginClose();
  const apiRequest = makeInFlightRoute(`${development.apiOrigin}/api/v1/core/tenant/by-host/`);
  await teardown.handler(apiRequest.route);
  assert.equal(apiRequest.wasAborted(), "aborted");
  assert.equal(teardown.guard.transport.closingAborts, 1);

  const webRequest = makeInFlightRoute(`${development.webOrigin}/favicon.ico`);
  await teardown.handler(webRequest.route);
  assert.equal(webRequest.wasAborted(), "aborted", "a non-API request is still aborted on teardown");
  assert.equal(teardown.guard.transport.closingAborts, 1, "but only an API-origin abort extends the strict-browser suppression cap");
});

test("production browser guard relays only signed JPEGs found in the authenticated video catalog", async () => {
  const production = releaseBoundaryFromEnv({ E2E_RELEASE_API_MODE: "readonly", E2E_ALLOW_PRODUCTION_WRITES: "0",
    E2E_BASE_URL: "https://hakwonplus.com", E2E_API_URL: "https://api.hakwonplus.com", E2E_TENANT_CODE: "hakwonplus" });
  const catalogUrl = `${production.apiOrigin}/api/v1/student/video/me/`;
  const thumbnail = `https://cdn.hakwonplus.com/tenants/1/video/hls/20/thumbnail.jpg?v=10&exp=2000000000&sig=${"a".repeat(43)}&kid=v1`;
  const fixture = async ({ catalogThumbnail = thumbnail, register = true, search = "" } = {}) => {
    let handler;
    const guard = await installReleaseContextGuard({
      request: Object.fromEntries(["fetch", "get", "head", "post", "put", "patch", "delete"].map((verb) => [verb, async () => {}])),
      on() {}, route: async (_pattern, next) => { handler = next; },
    }, production);
    const makeRequest = ({ url, method = "GET", resourceType = "image", headers = {}, frame = `${production.webOrigin}/student/video`,
      status = 200, contentType = "image/jpeg", catalog } = {}) => {
      const fetched = [], fulfilled = [], aborted = [];
      const response = { status: () => status, headers: () => ({ "content-type": contentType,
        "access-control-allow-origin": production.webOrigin, "access-control-allow-credentials": "true" }), json: async () => catalog };
      return { fetched, fulfilled, aborted, value: {
        request: () => ({ url: () => url, method: () => method, resourceType: () => resourceType,
          frame: () => ({ url: () => frame }), postDataJSON: () => null,
          allHeaders: async () => ({ ...headers }), headerValue: async (name) => headers[name] }),
        fetch: async (options) => { fetched.push(options); return response; },
        fulfill: async (options) => { fulfilled.push(options); },
        abort: async (reason) => { aborted.push(reason); },
      } };
    };
    if (register) {
      const listing = makeRequest({ url: catalogUrl + search, resourceType: "xhr", contentType: "application/json",
        headers: { origin: production.webOrigin, "x-tenant-code": production.tenantCode, authorization: "Bearer fixture" },
        catalog: { public: null, lectures: [{ thumbnail_url: catalogThumbnail }] } });
      await handler(listing.value);
      assert.equal(listing.fulfilled.length, 1);
    }
    return { handler, guard, makeRequest };
  };

  for (const search of ["", "?include_watch_requests=1"]) {
    const { handler, guard, makeRequest } = await fixture({ search });
    const image = makeRequest({ url: thumbnail });
    await handler(image.value);
    assert.deepEqual(image.fetched, [{ maxRedirects: 0, timeout: 15_000, headers: { accept: "image/jpeg" } }]);
    assert.equal(image.fulfilled.length, 1);
    assert.doesNotThrow(() => guard.assertClean());
  }

  for (const { options, change, code, reachedCdn = false } of [
    { options: { register: false }, change: {}, code: "origin" },
    ...[
      "?include_watch_requests=0",
      "?include_watch_requests=1&include_watch_requests=1",
      "?include_watch_requests=1&extra=1",
      "?extra=1",
      "?include_watch_requests=%31",
    ].map((search) => ({ options: { search }, change: {}, code: "origin" })),
    { options: { search: "?include_watch_requests=1" }, change: { url: thumbnail.replace("/20/", "/21/") }, code: "origin" },
    { change: { url: thumbnail.replace("/20/", "/21/") }, code: "origin" },
    { options: { catalogThumbnail: `${thumbnail}&v=20` }, change: { url: `${thumbnail}&v=20` }, code: "origin" },
    { options: { catalogThumbnail: thumbnail.replace("cdn.hakwonplus.com", "example.org") },
      change: { url: thumbnail.replace("cdn.hakwonplus.com", "example.org") }, code: "origin" },
    { change: { resourceType: "document" }, code: "origin" },
    { change: { method: "POST" }, code: "origin" },
    { change: { frame: `${production.webOrigin}/student/grades` }, code: "origin" },
    { change: { headers: { authorization: "Bearer blocked" } }, code: "credentials" },
    { change: { headers: { cookie: "blocked" } }, code: "credentials" },
    { change: { status: 302 }, code: "catalog-thumbnail-response", reachedCdn: true },
    { change: { status: 403 }, code: "catalog-thumbnail-response", reachedCdn: true },
    { change: { contentType: "text/html" }, code: "catalog-thumbnail-response", reachedCdn: true },
  ]) {
    const invalid = await fixture(options);
    const request = invalid.makeRequest({ url: thumbnail, ...change });
    await invalid.handler(request.value);
    assert.equal(request.fetched.length, reachedCdn ? 1 : 0);
    assert.deepEqual(request.fulfilled, []);
    assert.deepEqual(request.aborted, ["blockedbyclient"]);
    assert.throws(() => invalid.guard.assertClean(), new RegExp(`Release request rejected \\[${code}\\]`));
  }
});

test("production browser guard locally neutralizes only exact non-business telemetry", async () => {
  const install = async () => {
    let handler;
    const context = {
      on() {}, route: async (_pattern, callback) => { handler = callback; },
      request: Object.fromEntries(["fetch", "get", "head", "post", "put", "patch", "delete"].map((verb) => [verb, async () => {}])),
    };
    return { guard: await installReleaseContextGuard(context, production), handler };
  };
  const analyticsPayload = {
    schema_version: 1,
    events: [{
      event_id: "11111111-1111-4111-8111-111111111111",
      event_type: "screen_view",
      occurred_at: new Date().toISOString(),
      session_id: "22222222-2222-4222-8222-222222222222",
      view_id: "33333333-3333-4333-8333-333333333333",
      feature_id: "students.directory",
      screen_id: "student.dashboard.home",
      surface: "student",
      route_template: "/student/dashboard",
      device_class: "mobile",
      client_release: "a15dd0f95192cc907e6a418d6d1a0faf652cfe99",
      catalog_version: "2026-07-29",
      synthetic: false,
    }],
  };
  const route = ({
    url = "https://api.hakwonplus.com/api/v1/core/product-analytics/events/batch/",
    method = "POST",
    tenant = production.tenantCode,
    data = analyticsPayload,
    headers = { origin: production.webOrigin, "x-tenant-code": tenant },
    bodyBytes,
  } = {}) => {
    const operations = [];
    return { operations, value: {
      request: () => ({
        url: () => url,
        method: () => method,
        postDataJSON: () => data,
        postDataBuffer: () => bodyBytes === undefined ? undefined : new Uint8Array(bodyBytes),
        headerValue: async () => tenant,
        allHeaders: async () => headers,
      }),
      fetch: async () => { operations.push("fetch"); throw new Error("must not reach network"); },
      fulfill: async (options) => { operations.push({ fulfill: options }); },
      abort: async () => { operations.push("abort"); },
      continue: async () => { operations.push("continue"); },
    } };
  };

  const analytics = await install();
  const exact = route();
  await analytics.handler(exact.value);
  assert.equal(exact.operations.length, 1);
  assert.equal(exact.operations[0].fulfill.status, 202);
  assert.deepEqual(analytics.guard.transport, {
    readFetchRetries: 0,
    mutationReplays: 0,
    suppressedAnalyticsBatches: 1,
    suppressedAnalyticsEvents: 1,
    suppressedCloudflareBeacons: 0,
    closingAborts: 0,
  });
  assert.doesNotThrow(() => analytics.guard.assertClean());

  const event = analyticsPayload.events[0];
  const schemaFailures = [
    { data: { ...analyticsPayload, extra: true } },
    { data: { ...analyticsPayload, events: [] } },
    { data: { ...analyticsPayload, events: Array.from({ length: 21 }, () => event) } },
    { data: { ...analyticsPayload, events: [{ ...event, student_name: "must-not-pass" }] } },
    { data: { ...analyticsPayload, events: [{ ...event, event_type: "unknown" }] } },
    { data: { ...analyticsPayload, events: [{ ...event, event_id: "not-a-uuid" }] } },
    { data: { ...analyticsPayload, events: [{ ...event, occurred_at: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString() }] } },
    { data: { ...analyticsPayload, events: [{ ...event, route_template: "/student/123" }] } },
    { data: { ...analyticsPayload, events: [{ ...event, event_type: "task_start" }] } },
    { bodyBytes: 64 * 1024 + 1 },
  ];
  for (const change of schemaFailures) {
    const invalid = await install();
    const unsafe = route(change);
    await invalid.handler(unsafe.value);
    assert.deepEqual(unsafe.operations, ["abort"]);
    assert.throws(() => invalid.guard.assertClean(), /Release request rejected \[observation-schema\]/);
  }
  for (const change of [
    { tenant: "foreign", headers: { origin: production.webOrigin, "x-tenant-code": "foreign" }, expected: "tenant" },
    { url: "https://api.hakwonplus.com/api/v1/core/product-analytics/events/other/", expected: "mutation" },
    { method: "PUT", expected: "mutation" },
    { headers: { origin: "https://foreign.example", "x-tenant-code": production.tenantCode }, expected: "cors" },
  ]) {
    const invalid = await install();
    const unsafe = route(change);
    await invalid.handler(unsafe.value);
    assert.deepEqual(unsafe.operations, ["abort"]);
    assert.throws(() => invalid.guard.assertClean(), new RegExp(`Release request rejected \\[${change.expected}\\]`));
  }

  const beacon = await install();
  const cloudflare = route({
    url: "https://static.cloudflareinsights.com/beacon.min.js/v31edd6df95cf4e85bb4c19e7a9bdbcba1788362987495",
    method: "GET",
    tenant: null,
    data: null,
  });
  await beacon.handler(cloudflare.value);
  assert.equal(cloudflare.operations.length, 1);
  assert.equal(cloudflare.operations[0].fulfill.status, 200);
  assert.equal(cloudflare.operations[0].fulfill.contentType, "application/javascript; charset=utf-8");
  assert.deepEqual(beacon.guard.transport, {
    readFetchRetries: 0,
    mutationReplays: 0,
    suppressedAnalyticsBatches: 0,
    suppressedAnalyticsEvents: 0,
    closingAborts: 0,
    suppressedCloudflareBeacons: 1,
  });
  assert.doesNotThrow(() => beacon.guard.assertClean());

  for (const change of [
    { url: "https://static.cloudflareinsights.com/beacon.min.js/v31edd6df95cf4e85bb4c19e7a9bdbcba1788362987495?extra=1" },
    { url: "https://static.cloudflareinsights.com/other.js" },
    { url: "https://static.cloudflareinsights.com/beacon.min.js/vnot-a-valid-version" },
    { method: "POST" },
  ]) {
    const rejected = await install();
    const candidate = route({
      url: "https://static.cloudflareinsights.com/beacon.min.js/v31edd6df95cf4e85bb4c19e7a9bdbcba1788362987495",
      method: "GET",
      tenant: null,
      data: null,
      headers: { origin: production.webOrigin },
      ...change,
    });
    await rejected.handler(candidate.value);
    assert.deepEqual(candidate.operations, ["abort"]);
    assert.throws(() => rejected.guard.assertClean(), /Release request rejected \[origin\]/);
  }
  for (const headers of [{ authorization: "Bearer must-not-pass" }, { cookie: "session=must-not-pass" }]) {
    const rejected = await install();
    const candidate = route({
      url: "https://static.cloudflareinsights.com/beacon.min.js/v31edd6df95cf4e85bb4c19e7a9bdbcba1788362987495",
      method: "GET",
      tenant: null,
      data: null,
      headers,
    });
    await rejected.handler(candidate.value);
    assert.deepEqual(candidate.operations, ["abort"]);
    assert.throws(() => rejected.guard.assertClean(), /Release request rejected \[credentials\]/);
  }

  const foreign = await install();
  const other = route({ url: "https://foreign.example/script.js", method: "GET", tenant: undefined, data: undefined });
  await foreign.handler(other.value);
  assert.deepEqual(other.operations, ["abort"]);
  assert.throws(() => foreign.guard.assertClean(), /Release request rejected \[origin\]/);
});

test("intentional context close drains active requests and blocks new teardown traffic", async () => {
  const makeGuard = async (message) => {
    let handler;
    const context = {
      on() {}, route: async (_pattern, callback) => { handler = callback; },
      request: Object.fromEntries(["fetch", "get", "head", "post", "put", "patch", "delete"].map((verb) => [verb, async () => {}])),
    };
    const guard = await installReleaseContextGuard(context, development);
    const route = {
      request: () => ({
        url: () => "https://api.hakwonplus.com/api/v1/core/program/",
        method: () => "GET",
        postDataJSON: () => undefined,
        headerValue: async () => development.tenantCode,
        allHeaders: async () => ({ origin: development.webOrigin, "x-tenant-code": development.tenantCode }),
      }),
      fetch: async () => { throw new Error(message); },
      abort: async () => {},
      continue: async () => {},
    };
    return { guard, handler, route };
  };

  const beforeClose = await makeGuard("route.fetch: Request context disposed.");
  await beforeClose.handler(beforeClose.route);
  assert.throws(() => beforeClose.guard.assertClean(), /Release request rejected \[context-disposed\]/);

  let resolveFetch;
  let markFetchStarted;
  const fetchStarted = new Promise((resolve) => { markFetchStarted = resolve; });
  const active = await makeGuard("unused");
  let activeFetches = 0;
  active.route.fetch = async () => {
    activeFetches += 1;
    markFetchStarted();
    return new Promise((resolve) => { resolveFetch = resolve; });
  };
  active.route.fulfill = async () => {};
  const handling = active.handler(active.route);
  await fetchStarted;
  let drained = false;
  const draining = Promise.resolve(active.guard.beginClose()).then(() => { drained = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(drained, false, "close must wait for the already-started inspected request");
  resolveFetch({ status: () => 200, headers: () => ({
    "access-control-allow-origin": development.webOrigin,
    "access-control-allow-credentials": "true",
  }) });
  await Promise.all([handling, draining]);
  assert.doesNotThrow(() => active.guard.assertClean());

  await active.handler(active.route);
  assert.equal(activeFetches, 1, "new traffic after close begins must be aborted before transport");
  assert.doesNotThrow(() => active.guard.assertClean());

  let rejectFetch;
  let markFailureStarted;
  let activeFailureFetches = 0;
  const failureStarted = new Promise((resolve) => { markFailureStarted = resolve; });
  const activeFailure = await makeGuard("unused");
  activeFailure.route.fetch = async () => {
    activeFailureFetches += 1;
    if (activeFailureFetches > 1) throw new Error("unit transport still unavailable");
    markFailureStarted();
    return new Promise((_resolve, reject) => { rejectFetch = reject; });
  };
  const failingHandling = activeFailure.handler(activeFailure.route);
  await failureStarted;
  const failingDrain = activeFailure.guard.beginClose();
  rejectFetch(new Error("unit transport unavailable"));
  await Promise.all([failingHandling, failingDrain]);
  assert.equal(activeFailureFetches, 2);
  assert.throws(() => activeFailure.guard.assertClean(), /Release request rejected \[fetch-transport\]/);

  const realFailure = await makeGuard("unused");
  realFailure.route.fetch = async () => ({ status: () => 200, headers: () => ({}) });
  await realFailure.handler(realFailure.route);
  assert.throws(() => realFailure.guard.assertClean(), /Release request rejected \[cors\]/);
});

test("real Chromium close cancels late traffic without an error document and preserves policy failures", async () => {
  const bounded = async (promise) => {
    let timer;
    try {
      return await Promise.race([promise, new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("Local close-boundary state was not observed")), 10_000);
      })]);
    } finally { clearTimeout(timer); }
  };
  const received = [];
  let heldResponse;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  let webOrigin;
  const api = http.createServer((request, response) => {
    received.push(request.url);
    if (request.url === "/api/v1/core/program/") {
      heldResponse = response;
      markStarted();
    } else { response.writeHead(500); response.end("unexpected"); }
  });
  const web = http.createServer((request, response) => {
    received.push(request.url);
    response.setHeader("content-type", "text/html");
    response.end("<!doctype html><link rel='icon' href='data:,'><title>Close boundary</title>");
  });
  await Promise.all([api, web].map((server) => new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))));
  webOrigin = `http://127.0.0.1:${web.address().port}`;
  const boundary = { ...production, webOrigin, apiOrigin: `http://127.0.0.1:${api.address().port}` };
  let browser;
  try {
    browser = await chromium.launch();
    const context = await browser.newContext({ serviceWorkers: "block" });
    const guard = await installReleaseContextGuard(context, boundary);
    await context.addInitScript(() => localStorage.setItem("close-contract", "ready"));
    const page = await context.newPage();
    const browserErrors = [];
    page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
    page.on("pageerror", (error) => browserErrors.push(error.message));
    await page.goto(webOrigin);
    const active = page.evaluate(async ({ apiOrigin, tenantCode }) => {
      const response = await fetch(`${apiOrigin}/api/v1/core/program/`, { headers: { "x-tenant-code": tenantCode } });
      return { status: response.status, body: await response.json() };
    }, boundary);
    await bounded(Promise.race([started, active.then(() => { throw new Error("Inspected request was not held"); })]));
    let drained = false;
    const draining = guard.beginClose().then(() => { drained = true; });
    const lateFailed = [];
    page.on("requestfailed", (request) => lateFailed.push(request.failure().errorText));
    await bounded(page.evaluate(async ({ apiOrigin, tenantCode }) => {
      const api = fetch(`${apiOrigin}/api/v1/student/grades/`, { headers: { "x-tenant-code": tenantCode } })
        .then(() => { throw new Error("Late API escaped"); }, () => undefined);
      const script = new Promise((resolve, reject) => {
        const element = document.createElement("script");
        element.src = "/late-script.js";
        element.onload = () => reject(new Error("Late script escaped"));
        element.onerror = resolve;
        document.head.append(element);
      });
      await Promise.all([api, script]);
    }, boundary));
    await assert.rejects(page.goto(`${webOrigin}/late-navigation`), /net::ERR_ABORTED/);
    assert.equal(page.url(), `${webOrigin}/`, "cancelled navigation must retain the valid document");
    assert.equal(await page.evaluate(() => localStorage.getItem("close-contract")), "ready");
    assert.equal(drained, false, "late traffic must not discard the inspected request");
    heldResponse.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": webOrigin,
      "access-control-allow-credentials": "true" });
    heldResponse.end('{"ready":true}');
    assert.deepEqual(await bounded(active), { status: 200, body: { ready: true } });
    await bounded(draining);
    assert.deepEqual(lateFailed, ["net::ERR_ABORTED", "net::ERR_ABORTED", "net::ERR_ABORTED"]);
    assert.deepEqual(received, ["/", "/api/v1/core/program/"], "no late request reaches either upstream");
    guard.assertClean();
    assert.deepEqual(browserErrors, [], "strict browser observation stays enabled until close");
    await context.close();

    const rejectedContext = await browser.newContext({ serviceWorkers: "block" });
    const rejectedGuard = await installReleaseContextGuard(rejectedContext, boundary);
    const rejectedPage = await rejectedContext.newPage();
    await rejectedPage.goto(webOrigin);
    const rejected = rejectedPage.waitForEvent("requestfailed");
    await rejectedPage.evaluate(async ({ apiOrigin, tenantCode }) => {
      await fetch(`${apiOrigin}/api/v1/community/posts/`, { method: "POST", headers: { "x-tenant-code": tenantCode } })
        .then(() => { throw new Error("Production mutation escaped"); }, () => undefined);
    }, boundary);
    assert.match((await rejected).failure().errorText, /ERR_BLOCKED_BY_CLIENT/);
    assert.throws(() => rejectedGuard.assertClean(), /Release API boundary failed/);
    assert.deepEqual(received, ["/", "/api/v1/core/program/", "/"]);
    await rejectedContext.close();
  } finally {
    await browser?.close();
    for (const server of [api, web]) server.closeAllConnections();
    await Promise.all([api, web].map((server) => new Promise((resolve) => server.close(resolve))));
  }
});

test("real Chromium receives the unmodified loopback HTTP response through the transport boundary", async () => {
  const observed = [];
  let webOrigin;
  const api = http.createServer((request, response) => {
    observed.push({ path: request.url, tenant: request.headers["x-tenant-code"], authorization: request.headers.authorization });
    response.writeHead(201, { "content-type": "application/json", "x-real-upstream": "loopback",
      "access-control-allow-origin": webOrigin, "access-control-allow-credentials": "true" });
    response.end(JSON.stringify({ real: true }));
  });
  const web = http.createServer((_request, response) => { response.end("<!doctype html><title>Local transport contract</title>"); });
  const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  await Promise.all([listen(api), listen(web)]);
  const boundary = { ...development, apiOrigin: `http://127.0.0.1:${api.address().port}`, webOrigin: `http://localhost:${web.address().port}` };
  webOrigin = boundary.webOrigin;
  let browser;
  try {
    browser = await chromium.launch();
    const context = await browser.newContext({ serviceWorkers: "block" });
    const guard = await installReleaseContextGuard(context, boundary);
    const page = await context.newPage();
    await page.goto(boundary.webOrigin);
    const responseReceived = page.waitForResponse("https://api.hakwonplus.com/api/v1/community/posts/");
    const result = await page.evaluate(async (tenant) => {
      const response = await fetch("https://api.hakwonplus.com/api/v1/community/posts/", {
        method: "POST", headers: { "x-tenant-code": tenant, authorization: "Bearer local-contract-only", "content-type": "application/json" },
        body: JSON.stringify({ title: "transport contract only" }),
      });
      return { status: response.status, header: response.headers.get("x-real-upstream"), body: await response.json() };
    }, boundary.tenantCode);
    // Browser JS keeps normal CORS header visibility; the network response is
    // byte-preserved and no Access-Control-* header is fabricated by the proxy.
    assert.deepEqual(result, { status: 201, header: null, body: { real: true } });
    assert.equal((await responseReceived).headers()["x-real-upstream"], "loopback");
    assert.equal((await responseReceived).headers()["access-control-allow-origin"], webOrigin);
    assert.deepEqual(observed, [{ path: "/api/v1/community/posts/", tenant: boundary.tenantCode, authorization: "Bearer local-contract-only" }]);
    guard.assertClean();
  } finally {
    await browser?.close();
    await Promise.all([api, web].map((server) => new Promise((resolve) => server.close(resolve))));
  }
});

test("real 307/308 authentication redirects never forward the credential body to another origin", async () => {
  let foreignRequests = 0;
  let authRequests = 0;
  const foreign = http.createServer((_request, response) => { foreignRequests += 1; response.end("unexpected"); });
  const web = http.createServer((_request, response) => response.end("<!doctype html><title>Redirect boundary</title>"));
  let foreignUrl;
  const api = http.createServer((request, response) => {
    authRequests += 1;
    response.writeHead(Number(new URL(request.url, "http://unit").searchParams.get("status")), { location: foreignUrl });
    response.end();
  });
  await Promise.all([foreign, web, api].map((server) => new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))));
  foreignUrl = `http://127.0.0.1:${foreign.address().port}/received`;
  const boundary = { ...production, apiOrigin: `http://127.0.0.1:${api.address().port}`, webOrigin: `http://localhost:${web.address().port}` };
  let browser;
  try {
    browser = await chromium.launch();
    const context = await browser.newContext({ serviceWorkers: "block" });
    const guard = await installReleaseContextGuard(context, boundary);
    const page = await context.newPage();
    await page.goto(boundary.webOrigin);
    for (const status of [307, 308]) {
      const rejected = await page.evaluate(async ({ api, tenant, status }) => {
        try {
          await fetch(`${api}/api/v1/token/?status=${status}`, { method: "POST",
            headers: { "content-type": "application/json", "x-tenant-code": tenant },
            body: JSON.stringify({ username: "local-contract-only", password: "local-contract-only" }) });
          return false;
        } catch { return true; }
      }, { api: boundary.apiOrigin, tenant: boundary.tenantCode, status });
      assert.equal(rejected, true);
    }
    assert.equal(authRequests, 2);
    assert.equal(foreignRequests, 0);
    assert.deepEqual(guard.authentication, { attempted: 2, accepted: 0 });
    assert.throws(() => guard.assertClean(), /Release API boundary failed/);
  } finally {
    await browser?.close();
    await Promise.all([foreign, web, api].map((server) => new Promise((resolve) => server.close(resolve))));
  }
});

function tokenWaitSource(scenario) {
  return stripTypeScriptTypes(scenario.slice(scenario.indexOf("function loginRetryDelayMs("), scenario.indexOf("export async function loginApi(")));
}

test("isolated API sign-in honors one exact throttle delay without replaying transport failures", async () => {
  const source = readFileSync(new URL("../../e2e/helpers/qaStudentParentScenario.ts", import.meta.url), "utf8");
  const body = stripTypeScriptTypes(source.slice(source.indexOf("async function loginApi("), source.indexOf("export async function loginAdmin(")));
  const code = tokenWaitSource(source) + "\n" + body + "\nreturn loginApi;";
  const success = { status: () => 200, json: async () => ({ authenticated: true }) };
  const rejected = (seconds, status = 429) => ({
    status: () => status, headers: () => ({ "retry-after": seconds }), text: async () => "private error 5초",
  });
  const lost = new Error("connection interrupted");
  async function check(replies, expectedWait, failure) {
    const waits = [];
    const submit = new Function("QA_API", "QA_TENANT", "headers", "setTimeout", code)(
      "https://qa.invalid", "qa-test", () => ({ "X-Tenant-Code": "qa-test" }),
      (resolve, ms) => { waits.push(ms); resolve(); },
    );
    const request = { post: async (url, options) => {
      assert.equal(url, "https://qa.invalid/api/v1/token/");
      assert.deepEqual(options.headers, { "X-Tenant-Code": "qa-test", Connection: "close" });
      assert.deepEqual(options.data, { username: "example", password: "synthetic", tenant_code: "qa-test" });
      assert.equal(options.timeout, 60_000);
      const next = replies.shift();
      assert.ok(next, "no extra login request");
      if (next instanceof Error) throw next;
      return next;
    } };
    const result = submit(request, "example", "synthetic");
    if (failure === lost) await assert.rejects(result, error => error === lost);
    else if (failure) await assert.rejects(result, { message: "POST /api/v1/token/ returned " + failure + ": synthetic account login failed" });
    else assert.deepEqual(await result, { authenticated: true });
    assert.equal(replies.length, 0);
    assert.deepEqual(waits, expectedWait);
  }
  await check([success], []);
  for (const seconds of [1, 75, 185, 300]) await check([rejected(String(seconds)), success], [(seconds + 1) * 1000]);
  for (const value of [undefined, "", "0", "-1", "1.5", "301", "5 seconds"]) await check([rejected(value)], [], 429);
  for (const status of [400, 401, 403, 500]) await check([rejected("5", status)], [], status);
  await check([rejected("185"), rejected("10")], [186000], 429);
  await check([lost], [], lost);
  await check([rejected("185"), lost], [186000], lost);
});

test("registration staff UI login preserves the real throttle window and rejects other failures", async (t) => {
  const source = readFileSync(new URL("../../e2e/student/student-parent-registration-realuse.spec.ts", import.meta.url), "utf8");
  const body = stripTypeScriptTypes(source.slice(source.indexOf("async function staffLogin("), source.indexOf("async function openRegistration(")));
  const scenario = readFileSync(new URL("../../e2e/helpers/qaStudentParentScenario.ts", import.meta.url), "utf8");
  const submitForm = tokenWaitSource(scenario) + "\n" + stripTypeScriptTypes(scenario.slice(scenario.indexOf("async function submitQaLoginForm("), scenario.indexOf("export async function loginThroughUi(")));
  assert.match(body, /await submitQaLoginForm\(page\)/);
  function harness(replies, redirect = true) {
    const state = { clicks: 0, waits: [], acknowledged: 0, url: "/login/qa-registration" };
    let pending;
    let lastResponse;
    const response = (status = 200, retryAfter = "", url = "https://api.hakwonplus.com/api/v1/token/", method = "POST") => ({
      status: () => status, headers: () => ({ "retry-after": retryAfter }), url: () => url,
      request: () => ({ method: () => method }),
    });
    const page = {
      getByTestId: (id) => ({
        fill: async () => assert.ok(["login-username", "login-password"].includes(id)),
        click: async () => {
          assert.equal(id, "login-submit");
          assert.ok(pending, "response observation must precede the UI click");
          const reply = replies[state.clicks++];
          assert.ok(reply, "unexpected extra login submission");
          if (reply.clickError) {
            const reject = pending.reject;
            queueMicrotask(() => reject(new Error("response closed after click failure")));
            pending = null;
            throw new Error("login button unavailable");
          }
          if (reply instanceof Error) pending.reject(reply);
          else {
            if (reply[0] === 200 && redirect) state.url = "/workspace";
            lastResponse = response(...reply);
            pending.resolve(lastResponse);
          }
          pending = null;
        },
      }),
      waitForResponse: (predicate, options) => {
        assert.equal(options.timeout, 60_000);
        assert.equal(predicate(response()), true);
        assert.equal(predicate(response(200, "", "http://127.0.0.1:18000/api/v1/token/")), true);
        for (const [url, method] of [
          ["https://foreign.invalid/api/v1/token/", "POST"],
          ["https://api.hakwonplus.com/api/v1/token/?other=1", "POST"],
          ["https://api.hakwonplus.com/api/v1/token/refresh/", "POST"],
          ["https://api.hakwonplus.com/api/v1/token/", "GET"],
        ]) assert.equal(predicate(response(200, "", url, method)), false);
        return new Promise((resolve, reject) => { pending = { resolve, reject }; });
      },
    };
    const expectUi = (value, message) => ({
      toBe: (expected) => assert.equal(value, expected, message),
      toHaveURL: async (pattern, options) => {
        assert.equal(value, page);
        assert.equal(options.timeout, 45_000);
        assert.match(state.url, pattern, "workspace entry remains mandatory");
      },
    });
    const run = new Function("gotoAndSettle", "QA_BASE", "QA_TENANT", "QA_API", "QA_ADMIN_USER", "QA_ADMIN_PASSWORD",
      "expect", "acknowledgeInitialAccountPromptsIfVisible", "setTimeout", `${submitForm}\n${body}; return { staffLogin, submitQaLoginForm };`)(
      async () => {}, "http://localhost:4173", "qa-registration", "http://127.0.0.1:18000", "synthetic", "synthetic",
      expectUi, async () => { state.acknowledged++; }, (resolve, ms) => { state.waits.push(ms); resolve(); });
    return { state, run: () => run.staffLogin(page), submit: () => run.submitQaLoginForm(page), lastResponse: () => lastResponse };
  }
  await t.test("successful login enters the workspace without waiting or retrying", async () => {
    const h = harness([[200]]);
    await h.run();
    assert.deepEqual(h.state, { clicks: 1, waits: [], acknowledged: 1, url: "/workspace" });
  });
  for (const seconds of [1, 124, 300]) await t.test(`429 honors all ${seconds} server seconds before one successful UI retry`, async () => {
    const h = harness([[429, String(seconds)], [200]]);
    await h.run();
    assert.equal(h.state.clicks, 2);
    assert.deepEqual(h.state.waits, [(seconds + 1) * 1000]);
    assert.equal(h.state.acknowledged, 1);
  });
  for (const status of [401, 403, 500]) await t.test(`${status} is never retried`, async () => {
    const h = harness([[status, "2"]]);
    await assert.rejects(h.run(), new RegExp(`POST /api/v1/token/ returned ${status}`));
    assert.equal(h.state.clicks, 1);
    assert.deepEqual(h.state.waits, []);
  });
  for (const header of ["", "0", "-1", "1.5", "301", "2 seconds"]) await t.test(`invalid Retry-After ${JSON.stringify(header)} fails closed`, async () => {
    const h = harness([[429, header]]);
    await assert.rejects(h.run(), /POST \/api\/v1\/token\/ returned 429/);
    assert.equal(h.state.clicks, 1);
    assert.deepEqual(h.state.waits, []);
  });
  await t.test("a second throttle is a failure with no third submission", async () => {
    const h = harness([[429, "2"], [429, "2"]]);
    await assert.rejects(h.run(), /POST \/api\/v1\/token\/ returned 429/);
    assert.equal(h.state.clicks, 2);
    assert.deepEqual(h.state.waits, [3000]);
  });
  await t.test("publisher callers receive the original final response for status checks and cleanup credentials", async () => {
    for (const status of [200, 429, 503]) {
      const h = harness([[429, "1"], [status, "1"]]);
      const result = await h.submit();
      assert.equal(result, h.lastResponse());
      assert.equal(result.status(), status);
      assert.equal(h.state.clicks, 2);
      assert.deepEqual(h.state.waits, [2000]);
    }
  });
  await t.test("transport, click and workspace failures cannot be retried into success", async () => {
    for (const [replies, redirect, error] of [
      [[new Error("response timed out")], true, /response timed out/],
      [[{ clickError: true }], true, /login button unavailable/],
      [[[200]], false, /workspace entry remains mandatory/],
    ]) {
      const h = harness(replies, redirect);
      await assert.rejects(h.run(), error);
      assert.equal(h.state.clicks, 1);
      assert.deepEqual(h.state.waits, []);
      assert.equal(h.state.acknowledged, 0);
    }
  });
});

test("both public publisher journeys submit the filled login form and require HTTP 200 before reading its token", () => {
  for (const kind of ["resource", "video"]) {
    const source = readFileSync(new URL(`../../e2e/admin/public-${kind}-realuse.spec.ts`, import.meta.url), "utf8");
    assert.match(source, /getByTestId\("login-password"\)\.fill\([^;]+;\s*const loginResponse = await submitQaLoginForm\(page\);\s*expect\(loginResponse\.status\(\), [^\n]+\)\.toBe\(200\);/);
    assert.match(source, /const tokens = await loginResponse\.json\(\)/);
  }
});

test("official evidence retains closed external origin causes and rejects arbitrary host or raw fields", () => {
  const observer = policyModule.createReleaseContextObservation(1);
  const externalOrigin = { providerClass: "youtube.com", resourceType: "fetch", frameExists: true,
    frameAdmitted: false, frameExactEmbed: true, trustedAncestor: false, frameDetached: false,
    protocol: "https", hasPort: false, hasHash: false, hasCredentials: false };
  observer.record({ phase: "route-handler", stage: "terminal", method: "POST", pathTemplate: null, externalOrigin });
  const snapshot = observer.snapshot();
  const observe = payload => observeReleaseTestResult(JSON.stringify(contextReport([{ releaseContextObservation: payload }])));
  assert.deepEqual(observe(snapshot).contextObservations[0].events[0].externalOrigin, externalOrigin);
  for (const patch of [{ providerClass: "private.example" }, { rawUrl: "https://private.example/?token=secret" },
    { frameExists: "secret" }, { resourceType: "private-path" }, { protocol: "secret" }, { frameDetached: 3 }]) {
    const payload = structuredClone(snapshot);
    Object.assign(payload.events[0].externalOrigin, patch);
    const observed = observe(payload);
    assert.equal(observed.rejectedContextObservationCount, 1);
    assert.deepEqual(observed.contextObservations, []);
    assert.doesNotMatch(JSON.stringify(observed), /private\.example|token=secret|private-path/);
  }
});

test("official evidence admits only closed public-provider failure operations and actual HTTP statuses", () => {
  const observer = policyModule.createReleaseContextObservation(1);
  for (const [operation, httpStatus] of [["headers", null], ["fetch", null], ["redirect", 302], ["fulfill", 503]]) {
    observer.record({ phase: "route-handler", stage: "terminal", method: "GET", pathTemplate: null,
      publicProvider: { providerClass: "youtube.com", resourceKind: "embed", operation, httpStatus } });
  }
  const snapshot = observer.snapshot();
  const observe = payload => observeReleaseTestResult(JSON.stringify(contextReport([{ releaseContextObservation: payload }], "public-video-realuse.spec.ts")));
  assert.deepEqual(observe(snapshot).contextObservations[0].events.map(event => event.publicProvider), snapshot.events.map(event => event.publicProvider));
  for (const patch of [{ providerClass: "private-secret.invalid" }, { resourceKind: "private-secret" },
    { operation: "private-secret" }, { httpStatus: "503 private-secret" }, { httpStatus: 200 },
    { rawUrl: "https://private-secret.invalid/?token=secret" }, { headers: { authorization: "private-secret" } },
    { body: "private-secret" }, { frameURL: "private-secret" }, { message: "private-secret" }]) {
    const payload = structuredClone(snapshot);
    Object.assign(payload.events[0].publicProvider, patch);
    const observed = observe(payload);
    assert.equal(observed.rejectedContextObservationCount, 1);
    assert.deepEqual(observed.contextObservations, []);
    assert.doesNotMatch(JSON.stringify(observed), /private-secret|token=secret/);
  }
  for (const [operation, httpStatus] of [["redirect", null], ["redirect", 200], ["redirect", 400],
    ["fulfill", null], ["fulfill", 99], ["fulfill", 600], ["fulfill", 200.5], ["fetch", 200]]) {
    const payload = structuredClone(snapshot);
    Object.assign(payload.events[0].publicProvider, { operation, httpStatus });
    assert.equal(observe(payload).rejectedContextObservationCount, 1);
  }
  for (const patch of [{ phase: "browser-console" }, { stage: "initial" }, { externalOrigin: {} }]) {
    const payload = structuredClone(snapshot);
    Object.assign(payload.events[0], patch);
    assert.equal(observe(payload).rejectedContextObservationCount, 1);
  }
});

function publicEmbedIdentitySnapshot() {
  return { schema: "release-context-observation/v1", observationOrdinal: 1, contextOrdinal: 1, snapshotSequence: 1,
    events: [{ phase: "public-embed-request-identity", stage: "initial", elapsedMs: 1, closing: false, activeRouteCount: 1,
      requestOrdinal: 2, publicEmbedRequestIdentity: { refererPresent: true, refererMatchesEmbeddingOrigin: true, originParamMatches: true } }],
    droppedEventCount: 0, droppedRequestTransportDiagnosticCount: 0,
    unknownPathEventCounts: { "route-fetch": 0, "route-fulfill": 0, "api-request": 0 } };
}

test("public embed identity decoder retains repeated snapshots in an otherwise passing full report", () => {
  const report = completeFlowReport();
  const result = report.suites.find(suite => suite.file === "public-video-realuse.spec.ts").specs[0].tests[0].results[0];
  result.workerIndex = 0;
  const first = publicEmbedIdentitySnapshot();
  const second = structuredClone(first); second.snapshotSequence = 2;
  second.events.push({ ...structuredClone(second.events[0]), requestOrdinal: 3,
    publicEmbedRequestIdentity: { refererPresent: false, refererMatchesEmbeddingOrigin: false, originParamMatches: true } });
  const closed = structuredClone(second); closed.snapshotSequence = 3;
  closed.events.push({ phase: "context-close", stage: "terminal", elapsedMs: 2, closing: true, activeRouteCount: 0 });
  result.stdout = [first, second, closed, first, closed].map(value => ({ text: JSON.stringify({ releaseContextObservation: value }) }));
  const observed = observeReleaseTestResult(JSON.stringify(report));
  assert.equal(observed.rejectedContextObservationCount, 0); assert.equal(observed.contextObservations.length, 1);
  assert.deepEqual(observed.contextObservations[0].events, closed.events);
  assert.deepEqual(observed.failedFiles, []); assert.deepEqual(observed.boundaryCodes, []);
  assert.deepEqual(observed.failureDiagnostics, []); assert.deepEqual(observed.testFailureObservations, []);
  assert.deepEqual(observed.stats, report.stats); assert.doesNotThrow(() => assertReleaseSummary(report));
});

test("public embed identity decoder independently rejects extra data, invalid booleans, phases and spec bindings", () => {
  const observe = (snapshot, file = "public-video-realuse.spec.ts") => observeReleaseTestResult(JSON.stringify(
    contextReport([{ releaseContextObservation: snapshot }], file)));
  for (const mutate of [
    value => { value.events[0].publicEmbedRequestIdentity = null; },
    value => { value.events[0].publicEmbedRequestIdentity = []; },
    ...["refererPresent", "refererMatchesEmbeddingOrigin", "originParamMatches"].flatMap(key => [
      value => { value.events[0].publicEmbedRequestIdentity[key] = "identity-secret"; },
      value => { delete value.events[0].publicEmbedRequestIdentity[key]; },
    ]),
    value => { value.events[0].publicEmbedRequestIdentity.refererPresent = false; },
    value => { value.events[0].publicEmbedRequestIdentity.originParamMatches = false; },
    ...["referer", "origin", "url", "headers", "body", "frameURL"].flatMap(key => [
      value => { value.events[0].publicEmbedRequestIdentity[key] = "identity-secret"; },
      value => { value.events[0][key] = "identity-secret"; },
    ]),
    value => { delete value.events[0].publicEmbedRequestIdentity; },
    value => { value.events[0].phase = "route-handler"; },
    value => { value.events[0].stage = "terminal"; },
    value => { value.events[0].method = "GET"; },
    value => { value.events[0].publicProvider = { providerClass: "youtube.com", resourceKind: "embed", operation: "fetch", httpStatus: 200 }; },
    value => { value.events[0].requestOrdinal = 0; },
    value => { value.events[0].requestOrdinal = 0.5; },
    value => { delete value.events[0].requestOrdinal; },
    value => { value.contextOrdinal = null; },
    value => { value.events.push(structuredClone(value.events[0])); },
    value => { value.events.push(...[3, 4].map(requestOrdinal => ({ ...structuredClone(value.events[0]), requestOrdinal }))); },
  ]) {
    const snapshot = publicEmbedIdentitySnapshot(); mutate(snapshot);
    const rejected = observe(snapshot);
    assert.equal(rejected.rejectedContextObservationCount, 1); assert.deepEqual(rejected.contextObservations, []);
    assert.doesNotMatch(JSON.stringify(rejected), /identity-secret/);
  }
  for (const file of ["student-parent-learning-realuse.spec.ts", "video-playback-renewal.realuse.spec.ts", "identity-secret.spec.ts"]) {
    const rejected = observe(publicEmbedIdentitySnapshot(), file);
    assert.equal(rejected.rejectedContextObservationCount, 1); assert.deepEqual(rejected.contextObservations, []);
    assert.doesNotMatch(JSON.stringify(rejected), /identity-secret/);
  }
});

test("public embed identity decoder preserves old snapshots and counts each context independently", () => {
  const first = publicEmbedIdentitySnapshot();
  first.events.push({ ...structuredClone(first.events[0]), requestOrdinal: 3 });
  const second = structuredClone(first); second.observationOrdinal = 2; second.contextOrdinal = 2;
  const old = structuredClone(first); old.observationOrdinal = 3; old.contextOrdinal = 3;
  old.events = [{ phase: "context-close", stage: "terminal", elapsedMs: 0, closing: true, activeRouteCount: 0 }];
  const outputs = [first, second, old].map(releaseContextObservation => ({ releaseContextObservation }));
  const observed = observeReleaseTestResult(JSON.stringify(contextReport(outputs, "public-video-realuse.spec.ts")));
  assert.equal(observed.rejectedContextObservationCount, 0); assert.equal(observed.contextObservations.length, 3);
  assert.deepEqual(observed.contextObservations.map(value => value.events), [first.events, second.events, old.events]);
  const legacy = observeReleaseTestResult(JSON.stringify(contextReport([outputs[2]], "student-parent-learning-realuse.spec.ts")));
  assert.equal(legacy.rejectedContextObservationCount, 0); assert.deepEqual(legacy.contextObservations[0].events, old.events);
});

test("public-provider response observations accept only actual HTTP errors and bounded response durations", () => {
  const observer = policyModule.createReleaseContextObservation(1);
  observer.record({ phase: "route-fetch", stage: "terminal", method: "GET", pathTemplate: null,
    publicProvider: { providerClass: "googlevideo.com", resourceKind: "player", operation: "fetch", httpStatus: 403, fetchDurationMs: 30000 } });
  const snapshot = observer.snapshot();
  const observe = value => observeReleaseTestResult(JSON.stringify(contextReport([{ releaseContextObservation: value }], "public-video-realuse.spec.ts")));
  assert.equal(observe(snapshot).contextObservations[0].events[0].publicProvider.fetchDurationMs, 30000);
  const withoutDuration = structuredClone(snapshot);
  delete withoutDuration.events[0].publicProvider.fetchDurationMs;
  assert.equal(observe(withoutDuration).rejectedContextObservationCount, 0);
  for (const patch of [{ httpStatus: null }, { httpStatus: 200 }, { httpStatus: 399 }, { httpStatus: 600 }, { httpStatus: 403.1 },
    { operation: "fulfill" }, { operation: "headers" }, { fetchDurationMs: -1 }, { fetchDurationMs: 30001 },
    { fetchDurationMs: 0.5 }, { fetchDurationMs: "private-secret" }, { rawUrl: "private-secret" }]) {
    const value = structuredClone(snapshot); Object.assign(value.events[0].publicProvider, patch);
    const rejected = observe(value);
    assert.equal(rejected.rejectedContextObservationCount, 1); assert.deepEqual(rejected.contextObservations, []);
    assert.doesNotMatch(JSON.stringify(rejected), /private-secret/);
  }
  const fakeResponse = structuredClone(snapshot);
  fakeResponse.events[0].phase = "route-handler";
  fakeResponse.events[0].publicProvider.httpStatus = null;
  assert.equal(observe(fakeResponse).rejectedContextObservationCount, 1, "duration must not imply a response after a transport failure");
});

test("optional public-video playback is fully validated, stage-bound and backward compatible", () => {
  const playback = { paused: false, ended: false, readyState: 4, networkState: 1, width: 1280, height: 720,
    currentTime: 28.157, initialTime: 0, duration: 716, mediaError: null, adShowing: false, adInterrupting: false,
    playerState: 1, identityMatches: true, errorVisible: false, errorClass: "none" };
  const emit = (value, stage = "player-playing", phase = "public-video-primary") => {
    const output = [];
    policyModule.emitReleaseTestFailure(new Error("private-secret"), phase, item => output.push(item), stage, value);
    return output;
  };
  const observe = (output, file = "public-video-realuse.spec.ts") => observeReleaseTestResult(JSON.stringify(contextReport(output, file)));
  for (const stage of ["player-playing", "player-paused"]) {
    for (const patch of [{}, { paused: true, currentTime: null, initialTime: null, duration: null, playerState: null, identityMatches: null },
      { width: 0, height: 16384, readyState: 0, networkState: 3, currentTime: 604800, duration: 604800, mediaError: 4, playerState: -1, errorClass: "bot-check" }]) {
      const value = { ...playback, ...patch };
      assert.deepEqual(observe(emit(value, stage)).testFailureObservations[0].playback, value);
    }
  }
  const invalid = [{ paused: 1 }, { ended: null }, { readyState: -1 }, { readyState: 5 }, { readyState: 1.5 },
    { networkState: 4 }, { width: 16385 }, { height: -1 }, { height: 720.5 }, { width: "private-secret" },
    { currentTime: -1 }, { currentTime: 604801 }, { initialTime: -1 }, { duration: 604801 }, { duration: "private-secret" },
    { mediaError: 0 }, { mediaError: 5 }, { adShowing: 1 }, { adInterrupting: null }, { playerState: 4 },
    { playerState: "private-secret" }, { identityMatches: "private-secret" }, { errorVisible: 1 }, { errorClass: "private-secret" },
    { url: "private-secret" }, { frameURL: "private-secret" }, { videoId: "private-secret" }, { errorText: "private-secret" },
    { headers: { authorization: "private-secret" } }, { body: "private-secret" }];
  const marker = emit(playback)[0].releaseTestFailure;
  for (const patch of invalid) {
    const value = { ...playback, ...patch };
    assert.equal(Object.hasOwn(emit(value)[0].releaseTestFailure, "playback"), false);
    const rejected = observe([{ releaseTestFailure: { ...marker, playback: value } }]);
    assert.equal(rejected.rejectedFailureObservationCount, 1); assert.deepEqual(rejected.testFailureObservations, []);
    assert.doesNotMatch(JSON.stringify(rejected), /private-secret/);
  }
  const missing = { ...playback }; delete missing.width;
  for (const value of [null, [], "private-secret", missing, { ...playback, currentTime: NaN }, { ...playback, duration: Infinity }]) {
    const output = emit(value);
    assert.equal(Object.hasOwn(output[0].releaseTestFailure, "playback"), false);
    assert.doesNotMatch(JSON.stringify(output), /private-secret/);
    assert.equal(observe(output).rejectedFailureObservationCount, 0, "invalid optional sample leaves the old primary marker intact");
  }
  assert.equal(observe(emit(undefined)).testFailureObservations.length, 1);
  assert.equal(Object.hasOwn(emit(playback, "player-ready")[0].releaseTestFailure, "playback"), false);
  assert.equal(Object.hasOwn(emit(playback, "player-playing", "video-primary")[0].releaseTestFailure, "playback"), false);
  for (const [file, patch] of [["notice-roundtrip.spec.ts", {}], ["video-playback-renewal.realuse.spec.ts", { phase: "video-primary" }],
    ["public-video-realuse.spec.ts", { journeyStage: "player-ready" }], ["public-video-realuse.spec.ts", { playback: null }]]) {
    const rejected = observe([{ releaseTestFailure: { ...marker, ...patch } }], file);
    assert.equal(rejected.rejectedFailureObservationCount, 1); assert.deepEqual(rejected.testFailureObservations, []);
  }
});

test("actual public-video primary markers retain closed journey stages only for the exact public-video spec", () => {
  const outputs = [];
  for (const stage of ["publisher-login", "showcase-edit", "video-register", "video-publish", "public-catalog", "public-detail",
    "player-ready", "player-playing", "player-paused", "video-edit", "video-hide", "video-delete", "video-reregister"]) {
    policyModule.emitReleaseTestFailure(new Error("locator.waitFor: Timeout private-secret https://private.invalid/?token=secret"),
      "public-video-primary", value => outputs.push(value), stage);
  }
  const observe = (values, file = "public-video-realuse.spec.ts") => observeReleaseTestResult(JSON.stringify(contextReport(values, file)));
  const observed = observe(outputs);
  assert.equal(observed.testFailureObservations.length, outputs.length);
  assert.deepEqual(observed.testFailureObservations.map(({ specFile, resultOrdinal, ...value }) => {
    assert.equal(specFile, "public-video-realuse.spec.ts"); assert.equal(resultOrdinal, 1); return value;
  }), outputs.map(value => value.releaseTestFailure));
  assert.doesNotMatch(JSON.stringify(observed), /private-secret|private\.invalid|token=secret/);
  const marker = outputs[0].releaseTestFailure;
  for (const file of ["video-playback-renewal.realuse.spec.ts", "notice-roundtrip.spec.ts", "private-secret.spec.ts"]) {
    const rejected = observe(outputs, file);
    assert.deepEqual(rejected.testFailureObservations, []);
    assert.doesNotMatch(JSON.stringify(rejected), /private-secret/);
  }
  for (const patch of [{ phase: "video-primary" }, { phase: "private-secret" }, { journeyStage: "private-secret" },
    { journeyStage: undefined }, { journeyStage: 42 }, { rawStack: "private-secret" }, { receivedStatus: 500 }]) {
    const rejected = observe([{ releaseTestFailure: { ...marker, ...patch } }]);
    assert.equal(rejected.rejectedFailureObservationCount, 1);
    assert.deepEqual(rejected.testFailureObservations, []);
    assert.doesNotMatch(JSON.stringify(rejected), /private-secret/);
  }
  const invalidStage = [];
  policyModule.emitReleaseTestFailure(new Error("private-secret"), "public-video-primary", value => invalidStage.push(value), "private-secret");
  assert.doesNotMatch(JSON.stringify(invalidStage), /private-secret/);
  assert.equal(observe(invalidStage).rejectedFailureObservationCount, 1);
  const legacy = [];
  policyModule.emitReleaseTestFailure(new Error("private-secret"), "video-primary", value => legacy.push(value));
  assert.equal(observe(legacy, "video-playback-renewal.realuse.spec.ts").testFailureObservations.length, 1);
  assert.deepEqual(observe(legacy).testFailureObservations, [], "the original video-primary binding stays narrow");
});


test("vendor console diagnostics are closed classifications and never weaken strict failure", () => {
  const attach = loadAttachStrictBrowserGuards();
  const scenarios = [
    ["Failed to execute 'postMessage' on 'DOMWindow': The target origin 'https://private.example' does not match the recipient window's origin", "postmessage-origin"],
    ["Permissions policy violation: private-feature is not allowed", "permissions-policy"],
    ["play() failed because the user didn't interact with the document first", "autoplay-policy"],
    ["YouTube player error private-user token=secret", "player-error"],
    ["arbitrary private-user https://private.example/?token=secret", "other"],
  ];
  for (const [text, errorFamily] of scenarios) {
    const logs = [];
    const page = fakePage("http://localhost:4173/");
    const guard = attach(page, { emit: value => logs.push(value), recoveredTransportCount: () => 10 });
    page.__emit("console", { type: () => "error", text: () => text,
      location: () => ({ url: "https://www.youtube.com/player/private-id?token=secret" }) });
    assert.throws(() => guard.assertZeroDefects(), /브라우저 결함/);
    assert.deepEqual(logs[0].releaseStrictBrowserDefect.vendorDiagnostic,
      { eventKind: "console-error", providerClass: "youtube.com", errorFamily });
    assert.equal(logs.at(-1).releaseStrictBrowserSuppression.suppressedNetErrDefects, 0);
    assert.doesNotMatch(JSON.stringify(logs), /private-user|private-id|private\.example|token=secret|private-feature/);
  }
  const logs = [];
  const page = fakePage("http://localhost:4173/");
  const guard = attach(page, { emit: value => logs.push(value) });
  page.__emit("console", { type: () => "error", text: () => "private-secret",
    location: () => ({ url: "https://www.youtube.com.private.example/path?token=secret" }) });
  assert.throws(() => guard.assertZeroDefects());
  assert.deepEqual(logs[0].releaseStrictBrowserDefect.vendorDiagnostic,
    { eventKind: "console-error", providerClass: "other", errorFamily: "other" });
  assert.doesNotMatch(JSON.stringify(logs), /private|secret/);
});

test("vendor diagnostic evidence accepts v1 compatibility and rejects malformed sensitive additions", () => {
  const base = { schema: "strict-browser-defect/v1", category: "other", source: "vendor", count: 1 };
  const diagnostic = { eventKind: "console-error", providerClass: "youtube.com", errorFamily: "postmessage-origin" };
  const observe = value => observeReleaseTestResult(JSON.stringify(contextReport([{ releaseStrictBrowserDefect: value }])));
  assert.equal(observe(base).strictBrowserDefects.length, 1);
  assert.deepEqual(observe({ ...base, vendorDiagnostic: diagnostic }).strictBrowserDefects[0].vendorDiagnostic, diagnostic);
  const invalid = [
    { ...base, source: "api", vendorDiagnostic: diagnostic },
    ...[{ eventKind: "pageerror" }, { providerClass: "private.example" }, { errorFamily: "private-secret" },
      { rawUrl: "https://private.example/?token=secret" }, { stack: "private-secret" }]
      .map(patch => ({ ...base, vendorDiagnostic: { ...diagnostic, ...patch } })),
    { ...base, count: 0, vendorDiagnostic: diagnostic }, { ...base, vendorDiagnostic: null },
  ];
  for (const value of invalid) {
    const observed = observe(value);
    assert.equal(observed.rejectedFailureObservationCount, 1);
    assert.deepEqual(observed.strictBrowserDefects, []);
    assert.doesNotMatch(JSON.stringify(observed), /private\.example|private-secret|token=secret/);
  }
});
