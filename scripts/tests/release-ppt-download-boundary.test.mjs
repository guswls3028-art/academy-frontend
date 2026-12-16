import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

const source = readFileSync(new URL("../../e2e/helpers/releaseApiBoundary.ts", import.meta.url), "utf8");
const { releaseBoundaryFromEnv, installReleaseContextGuard, assertReleaseRequestSafe } = await import(
  "data:text/javascript;base64," + Buffer.from(stripTypeScriptTypes(source)).toString("base64")
);
const boundary = releaseBoundaryFromEnv({ E2E_RELEASE_API_MODE: "development", E2E_ALLOW_PRODUCTION_WRITES: "0",
  E2E_BASE_URL: "http://localhost:4173", E2E_API_URL: "http://127.0.0.1:18000",
  E2E_TENANT_CODE: "qa-ymath-realuse-ppt", E2E_OMR_R2_TENANT_ID: "352" });
const origin = "https://af4f2937d73db240e99864b8518265c5.r2.cloudflarestorage.com";
const jobId = "11111111-1111-4111-8111-111111111111";
const objectId = "abcdef123456";
const filename = "presentation_" + objectId + ".pptx";
const mime = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const disposition = 'attachment; filename="' + filename + '"';
const query = new URLSearchParams({ "response-content-type": mime, "response-content-disposition": disposition,
  "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
  "X-Amz-Credential": "UNITKEYUNITKEY123456/20260919/auto/s3/aws4_request",
  "X-Amz-Date": "20260919T010000Z", "X-Amz-Expires": "3600",
  "X-Amz-SignedHeaders": "host", "X-Amz-Signature": "a".repeat(64) });
const signedUrl = origin + "/academy-development-artifacts/tenants/352/tools/ppt/" + objectId
  + ".pptx?" + query;
const pptxBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x50, 0x50, 0x54, 0x58]);

async function exercise(options = {}) {
  let handler;
  const context = { request: { fetch: async () => assert.fail("No direct API transport") },
    exposeBinding: async () => {}, addInitScript: async () => {}, on() {},
    route: async (_pattern, callback) => { handler = callback; } };
  const guard = await installReleaseContextGuard(context, options.boundary ?? boundary);
  const apiHeaders = { origin: boundary.webOrigin, authorization: "Bearer qa-token",
    "x-tenant-code": boundary.tenantCode, ...options.apiHeaders };
  const api = async (path, method, payload, status = 200, body = null) => {
    await handler({ request: () => ({
      url: () => boundary.apiOrigin + path, method: () => method, resourceType: () => "fetch",
      allHeaders: async () => apiHeaders, headerValue: async (name) => apiHeaders[name] ?? null,
      postDataJSON: () => body, postDataBuffer: () => null,
    }), abort: async () => {}, continue: async () => assert.fail("unguarded API"),
    fetch: async () => ({ status: () => status,
      headers: () => ({ "content-type": "application/json", "access-control-allow-origin": boundary.webOrigin,
        "access-control-allow-credentials": "true" }), json: async () => payload }),
    fulfill: async () => {} });
  };
  if (options.batch) {
    const first = "22222222-2222-4222-8222-222222222222";
    const second = "33333333-3333-4333-8333-333333333333";
    const base = "/api/v1/tools/ppt/batches/";
    if (options.upload !== false) {
      await api(base + "uploads/", "POST", { token: options.firstToken ?? first }, options.uploadStatus ?? 201);
      await api(base + "uploads/", "POST", { token: second }, 201);
    }
    if (options.submit !== false) await api(base, "POST", { id: jobId,
      items: [{ id: options.returnedId ?? first, filename: options.source ?? "qa-first.pdf" }, { id: second, filename: "qa-second.pdf" }] },
      options.submitStatus ?? 201, { request_id: jobId, items: [{ token: first }, { token: second }] });
    await api(base + (options.batchId ?? jobId) + "/items/" + (options.itemId ?? first) + "/download/", "GET",
      { filename: options.filename ?? "qa-first.pptx", download_url: options.registerUrl }, options.apiStatus ?? 200);
  } else if (options.submit !== false) {
    await api("/api/v1/tools/ppt/generate/", "POST", { job_id: options.submittedJobId ?? jobId },
      options.submitStatus ?? 201);
  }
  if (!options.batch && options.statusRead !== false) {
    await api("/api/v1/jobs/" + (options.statusJobId ?? jobId) + (options.detail ? "/" : "/progress/"),
      "GET", { job_id: options.payloadJobId ?? jobId, job_type: options.jobType ?? "ppt_generation",
        status: options.jobStatus ?? "DONE", result: { download_url: options.registerUrl ?? signedUrl,
          filename: options.filename ?? filename } }, options.apiStatus ?? 200);
  }
  const fetched = [], fulfilled = [];
  let aborted = 0;
  const requestHeaders = options.headers ?? { referer: boundary.webOrigin + "/workspace/tools/ppt" };
  await handler({ request: () => ({
    url: () => options.url ?? options.registerUrl ?? signedUrl,
    method: () => options.method ?? "GET", resourceType: () => options.resourceType ?? "document",
    allHeaders: async () => requestHeaders, headerValue: async (name) => requestHeaders[name] ?? null,
    postDataJSON: () => null, postDataBuffer: () => options.requestBody ?? null,
  }), abort: async () => { aborted++; }, continue: async () => assert.fail("unguarded download"),
  fetch: async (settings) => { fetched.push(settings);
    if (options.fetchError) throw new Error("private signed URL");
    return { status: () => options.status ?? 200,
      headers: () => ({ "content-type": options.contentType ?? mime,
        "content-disposition": options.disposition ?? disposition, location: "https://foreign.invalid" }),
      body: async () => options.body ?? pptxBytes };
  }, fulfill: async (response) => fulfilled.push(response) });
  return { guard, fetched, fulfilled, aborted };
}

function rejected(result, fetches = 0) {
  assert.equal(result.fetched.length, fetches);
  assert.equal(result.fulfilled.length, 0);
  assert.equal(result.aborted, 1);
  assert.throws(() => result.guard.assertClean(), (error) => {
    assert.match(error.message, /Release API boundary failed/);
    for (const secret of ["X-Amz", "UNITKEY", "cloudflarestorage", "qa-token", "tenants/352",
      "private signed URL"]) assert.equal(error.message.includes(secret), false);
    return true;
  });
}

test("exact accepted PPT job response permits a real binary download with stripped headers", async () => {
  const result = await exercise();
  result.guard.assertClean();
  assert.equal(result.aborted, 0);
  assert.deepEqual(result.fetched, [{ url: signedUrl, method: "GET",
    headers: { accept: mime }, maxRedirects: 0 }]);
  assert.deepEqual(result.fulfilled, [{ status: 200,
    headers: { "content-type": mime, "content-disposition": disposition }, body: pptxBytes }]);
  const recovery = await exercise({ detail: true, resourceType: "other" });
  recovery.guard.assertClean();
  assert.equal(recovery.fulfilled.length, 1);
  rejected(await exercise({ submit: false }));
  assert.throws(() => assertReleaseRequestSafe(boundary, signedUrl, "GET"), /escaped/);
});

test("PPT batch downloads require the exact accepted synthetic item and development signature", async () => {
  const registerUrl = signedUrl.replace(filename, "qa-first.pptx");
  const options = { batch: true, registerUrl, disposition: 'attachment; filename="qa-first.pptx"' };
  const result = await exercise(options);
  result.guard.assertClean();
  assert.equal(result.fulfilled.length, 1);
  for (const invalid of [
    { upload: false }, { uploadStatus: 403 }, { returnedId: jobId }, { firstToken: jobId }, { firstToken: "33333333-3333-4333-8333-333333333333" },
    { submit: false }, { submitStatus: 400 }, { source: "other.pdf" }, { batchId: "other" },
    { itemId: "33333333-3333-4333-8333-333333333333" }, { apiStatus: 404 }, { filename: "qa-second.pptx" },
    { registerUrl: signedUrl }, { registerUrl: registerUrl.replace("352/", "353/") },
    { apiHeaders: { "x-student-id": "1" } }, { apiHeaders: { authorization: "" } },
    { apiHeaders: { "x-tenant-code": "qa-ymath-realuse-foreign" } }, { boundary: { ...boundary, mode: "readonly" } },
  ]) rejected(await exercise({ ...options, ...invalid }));
});

test("PPT URL registration remains bound to accepted job, development tenant and exact signed object", async () => {
  for (const options of [
    { submitStatus: 400 }, { submittedJobId: "22222222-2222-4222-8222-222222222222" },
    { apiStatus: 403 }, { statusJobId: "22222222-2222-4222-8222-222222222222" },
    { payloadJobId: "22222222-2222-4222-8222-222222222222" }, { jobType: "matchup_analysis" },
    { jobStatus: "RUNNING" }, { apiHeaders: { authorization: "" } },
    { apiHeaders: { "x-tenant-code": "qa-ymath-realuse-foreign" } },
    { boundary: { ...boundary, mode: "readonly" } },
    { boundary: { ...boundary, omrR2TenantId: undefined } },
    ...[
      signedUrl.replace("tenants/352/", "tenants/353/"),
      signedUrl.replace("academy-development-artifacts", "academy-production-artifacts"),
      signedUrl.replace(origin, "https://foreign.invalid"),
      signedUrl.replace("https://", "https://user:password@"),
      signedUrl.replace(".pptx?", ".pdf?"),
      signedUrl.replace("Expires=3600", "Expires=3601"),
      signedUrl.replace("response-content-type=", "other="),
      signedUrl.replace("response-content-disposition=", "other="),
      signedUrl.replace("presentation_", "other_"),
      signedUrl + "&extra=1", signedUrl + "#fragment",
      signedUrl.replace("/tenants/352/", "/tenants/353/../352/"),
    ].map((registerUrl) => ({ registerUrl })),
  ]) rejected(await exercise(options));
});

test("registered PPT download rejects changed URL, app credentials, mutation and invalid R2 bytes", async () => {
  for (const options of [
    { url: signedUrl.replace("a".repeat(64), "b".repeat(64)) },
    { method: "POST" }, { method: "HEAD" }, { resourceType: "fetch" }, { resourceType: "image" },
    { requestBody: Buffer.from("private") },
    ...["authorization", "proxy-authorization", "cookie", "x-tenant-code", "x-student-id", "x-api-key"]
      .map((key) => ({ headers: { [key]: "private" } })),
  ]) rejected(await exercise(options));
  for (const options of [
    { status: 302 }, { status: 403 }, { contentType: "application/octet-stream" },
    { disposition: 'attachment; filename="foreign.pptx"' }, { body: Buffer.from("not pptx") },
    { body: pptxBytes.subarray(0, 2) }, { fetchError: true },
  ]) rejected(await exercise(options), 1);
});
