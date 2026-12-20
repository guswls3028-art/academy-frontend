import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

const source = readFileSync(new URL("../../e2e/helpers/releaseApiBoundary.ts", import.meta.url), "utf8");
const { releaseBoundaryFromEnv, installReleaseContextGuard, assertReleaseRequestSafe } = await import(
  `data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(source)).toString("base64")}`
);
const boundary = releaseBoundaryFromEnv({ E2E_RELEASE_API_MODE: "development", E2E_ALLOW_PRODUCTION_WRITES: "0",
  E2E_BASE_URL: "http://localhost:4173", E2E_API_URL: "http://127.0.0.1:18000",
  E2E_TENANT_CODE: "qa-ymath-realuse-community", E2E_OMR_R2_TENANT_ID: "352" });
const origin = "https://af4f2937d73db240e99864b8518265c5.r2.cloudflarestorage.com";
const query = new URLSearchParams({ "response-content-type": "image/png", "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
  "X-Amz-Credential": "UNITKEYUNITKEY123456/20260919/auto/s3/aws4_request", "X-Amz-Date": "20260919T010000Z",
  "X-Amz-Expires": "3600", "X-Amz-SignedHeaders": "host", "X-Amz-Signature": "a".repeat(64) });
const url = `${origin}/academy-development-artifacts/tenants/352/community/posts/123/uploads/0123456789abcdef0123456789abcdef/0_${"b".repeat(16)}_${"c".repeat(8)}_qa-problem.png?${query}`;
const signedDownload = new URL(url);
signedDownload.searchParams.set("response-content-disposition", 'attachment; filename="qa-problem.png"');
const downloadUrl = signedDownload.href;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=", "base64");

async function exercise(options = {}) {
  let handler;
  const context = { request: { fetch: async () => assert.fail("No direct API transport") },
    exposeBinding: async () => {}, addInitScript: async () => {}, on() {},
    route: async (_pattern, callback) => { handler = callback; } };
  const guard = await installReleaseContextGuard(context, options.boundary ?? boundary);
  if (options.register !== false) {
    const apiHeaders = { origin: boundary.webOrigin, authorization: "Bearer qa-token",
      "x-tenant-code": boundary.tenantCode, ...options.apiHeaders };
    const apiRequest = { url: () => `${boundary.apiOrigin}${options.apiPath ?? (options.list ? "/api/v1/community/posts/?page_size=200&post_type=qna" : "/api/v1/community/posts/123/")}`,
      method: () => options.apiMethod ?? "GET", resourceType: () => "fetch", allHeaders: async () => apiHeaders,
      headerValue: async (name) => apiHeaders[name] ?? null, postDataJSON: () => null, postDataBuffer: () => null };
    await handler({ request: () => apiRequest, abort: async () => {}, continue: async () => assert.fail("unguarded API"),
      fetch: async () => ({ status: () => options.apiStatus ?? 200,
        headers: () => ({ "content-type": "application/json", "access-control-allow-origin": options.corsOrigin ?? boundary.webOrigin,
          "access-control-allow-credentials": "true" }),
        json: async () => options.payload ?? (options.list ? [{ id: options.postId ?? 123, post_type: options.postType ?? "qna",
          attachments: options.attachments ?? [{ id: 456, original_name: "qa-problem.png",
            content_type: options.attachmentType ?? "image/png", download_url: options.registerUrl ?? url }] }]
          : { id: options.postId ?? 123, post_type: options.postType ?? "qna",
          attachments: options.attachments ?? [{ id: 456, content_type: options.attachmentType ?? "image/png",
            original_name: "qa-problem.png", download_url: options.registerUrl ?? url }] }) }), fulfill: async () => {} });
  }
  if (options.download) {
    const apiHeaders = { origin: boundary.webOrigin, authorization: "Bearer qa-token", "x-tenant-code": boundary.tenantCode,
      ...options.downloadHeaders };
    await handler({ request: () => ({ url: () => `${boundary.apiOrigin}${options.downloadPath ?? "/api/v1/community/posts/123/attachments/456/download/"}`,
      method: () => "GET", resourceType: () => "fetch", allHeaders: async () => apiHeaders,
      headerValue: async (name) => apiHeaders[name] ?? null, postDataJSON: () => null, postDataBuffer: () => null }),
    abort: async () => {}, continue: async () => assert.fail("unguarded download API"),
    fetch: async () => ({ status: () => options.downloadStatus ?? 200,
      headers: () => ({ "content-type": "application/json", "access-control-allow-origin": boundary.webOrigin,
        "access-control-allow-credentials": "true" }),
      json: async () => ({ url: options.downloadUrl ?? downloadUrl, original_name: options.downloadName ?? "qa-problem.png" }) }),
    fulfill: async () => {} });
  }
  const fetched = [], fulfilled = [];
  let aborted = 0;
  const imageHeaders = options.headers ?? { referer: `${boundary.webOrigin}/workspace/community/qna` };
  await handler({ request: () => ({ url: () => options.url ?? (options.download ? options.downloadUrl ?? downloadUrl : options.registerUrl ?? url),
    method: () => options.method ?? "GET", resourceType: () => options.resourceType ?? "image",
    allHeaders: async () => imageHeaders, headerValue: async (name) => imageHeaders[name] ?? null,
    postDataJSON: () => null, postDataBuffer: () => options.requestBody ?? null }),
  abort: async () => { aborted++; }, continue: async () => assert.fail("unguarded image"),
  fetch: async (settings) => { fetched.push(settings); if (options.fetchError) throw new Error("private signed URL");
    return { status: () => options.status ?? 200,
      headers: () => ({ "content-type": options.contentType ?? "image/png", "set-cookie": "private",
        ...(options.disposition ? { "content-disposition": options.disposition } : {}),
        ...(options.storageCors ? { "access-control-allow-origin": options.storageCors } : {}) }),
      body: async () => options.body ?? png }; }, fulfill: async (response) => fulfilled.push(response) });
  return { guard, fetched, fulfilled, aborted };
}

function rejected(result, fetches = 0) {
  assert.equal(result.fetched.length, fetches);
  assert.equal(result.fulfilled.length, 0);
  assert.equal(result.aborted, 1);
  assert.throws(() => result.guard.assertClean(), (error) => {
    assert.match(error.message, /Release API boundary failed/);
    for (const secret of ["X-Amz", "UNITKEY", "cloudflarestorage", "qa-token", "tenants/352", "private signed URL"]) {
      assert.equal(error.message.includes(secret), false);
    }
    return true;
  });
}

for (const kind of ["board", "reviews"]) test(`public ${kind} photos require exact authenticated tenant detail and signed development object`, async () => {
  const photoQuery = new URLSearchParams(query);
  photoQuery.delete("response-content-type");
  photoQuery.set("X-Amz-Expires", "604800");
  const photo = `${origin}/academy-development-artifacts/landing-public/reviews/352/users/12/${"b".repeat(64)}.png?${photoQuery}`;
  const defaults = { apiPath: `/api/v1/landing-public/${kind}/123/`, registerUrl: photo,
    payload: { id: 123, ...(kind === "board" ? { meta: { photos: [photo] } } : { photos: [photo] }) } };
  const accepted = await exercise(defaults);
  accepted.guard.assertClean();
  assert.deepEqual(accepted.fulfilled, [{ status: 200, headers: { "content-type": "image/png" }, body: png }]);
  for (const options of [
    { register: false }, { apiStatus: 403 }, { apiMethod: "POST" }, { apiHeaders: { authorization: "" } },
    { apiHeaders: { "x-tenant-code": "qa-ymath-realuse-other" } }, { payload: { id: 124, photos: [photo], meta: { photos: [photo] } } },
    { apiPath: `${defaults.apiPath}?extra=1` }, { headers: { authorization: "Bearer qa-token" } }, { status: 302 },
    { body: Buffer.from("not an image") }, { boundary: { ...boundary, mode: "readonly" } },
  ]) rejected(await exercise({ ...defaults, ...options }), options.status || options.body ? 1 : 0);
  for (const invalid of [photo.replace("/352/", "/353/"), photo.replace("academy-development-artifacts", "academy-admin"),
    photo.replace(origin, "https://foreign.invalid"), photo.replace("Expires=604800", "Expires=604801"),
    photo.replace("/users/12/", "/users/0/"), `${photo}&extra=1`, `${photo}#fragment`]) {
    rejected(await exercise({ ...defaults, registerUrl: invalid, payload: { id: 123, photos: [invalid], meta: { photos: [invalid] } } }));
  }
});

test("QnA image requires exact authenticated post response and preserves R2 PNG bytes", async () => {
  const result = await exercise();
  result.guard.assertClean();
  assert.equal(result.aborted, 0);
  assert.deepEqual(result.fetched, [{ url, method: "GET", headers: { accept: "image/png" }, maxRedirects: 0 }]);
  assert.deepEqual(result.fulfilled, [{ status: 200, headers: { "content-type": "image/png" }, body: png }]);
  rejected(await exercise({ register: false }));
  rejected(await exercise({ url: url.replace("a".repeat(64), "d".repeat(64)) }));
  assert.throws(() => assertReleaseRequestSafe(boundary, url, "GET"), /escaped/);
});


test("QnA reply photos require authenticated reply data and the exact scoped image", async () => {
  const replyUrl = url.replace("/uploads/", "/reply-uploads/").replace("qa-problem.png?", "photo.png?");
  const photo = { id: 22, size_bytes: png.length, content_type: "image/png", download_url: replyUrl };
  const reply = { id: 21, post: 123, question: 123, author_role: "staff", attachments: [photo] };
  const options = { registerUrl: replyUrl, apiPath: "/api/v1/community/posts/123/replies/", payload: [reply] };

  const result = await exercise(options);
  result.guard.assertClean();
  assert.deepEqual(result.fulfilled, [{ status: 200, headers: { "content-type": "image/png" }, body: png }]);
  rejected(await exercise({ ...options, apiPath: "/api/v1/community/posts/123/replies/?unexpected=1" }));
  rejected(await exercise({ ...options, apiHeaders: { authorization: undefined } }));
  rejected(await exercise({ ...options, payload: [{ ...reply, post: 124 }] }));
  rejected(await exercise({ ...options, payload: [{ ...reply, author_role: "student" }] }));
  rejected(await exercise({ ...options, payload: [{ ...reply, attachments: [{ ...photo, size_bytes: png.length + 1 }] }] }), 1);
  rejected(await exercise({ ...options, apiPath: "/api/v1/community/posts/124/replies/" }));
  rejected(await exercise({ ...options, apiPath: "/api/v1/community/posts/123/", payload: { id: 123, post_type: "qna", attachments: [photo] } }));
});

test("QnA HEIC decoding reads exact scoped bytes with real storage CORS and no app credentials", async () => {
  const body = readFileSync(new URL("../../e2e/fixtures/files/homework.heic", import.meta.url));
  const heicUrl = new URL(url.replace("qa-problem.png?", "qa-problem.heic?"));
  heicUrl.searchParams.set("response-content-type", "image/heic");
  const attachment = { id: 456, original_name: "qa-problem.heic", content_type: "image/heic",
    size_bytes: body.length, download_url: heicUrl.href };
  const options = { resourceType: "xhr", registerUrl: heicUrl.href, contentType: "image/heic",
    attachments: [attachment], body, storageCors: boundary.webOrigin };
  const result = await exercise(options);
  result.guard.assertClean();
  assert.deepEqual(result.fetched, [{ url: heicUrl.href, method: "GET",
    headers: { accept: "image/heic", origin: boundary.webOrigin }, maxRedirects: 0 }]);
  assert.deepEqual(result.fulfilled, [{ status: 200, headers: { "content-type": "image/heic",
    "access-control-allow-origin": boundary.webOrigin }, body }]);
  for (const invalid of [
    { register: false }, { resourceType: "fetch" }, { method: "POST" }, { headers: { authorization: "Bearer qa-token" } },
    { attachments: [{ ...attachment, size_bytes: 5 * 1024 * 1024 + 1 }] },
    { url: heicUrl.href.replace("/tenants/352/", "/tenants/353/") },
  ]) rejected(await exercise({ ...options, ...invalid }));
  for (const invalid of [
    { body: Buffer.alloc(body.length) }, { body: body.subarray(0, body.length - 1) },
    { storageCors: undefined }, { storageCors: "https://foreign.invalid" }, { status: 302 },
  ]) rejected(await exercise({ ...options, ...invalid }), 1);
});

test("student QnA list binds attachment ID to an exact authorized download URL", async () => {
  const result = await exercise({ list: true, download: true });
  result.guard.assertClean();
  assert.equal(result.aborted, 0);
  assert.deepEqual(result.fetched, [{ url: downloadUrl, method: "GET", headers: { accept: "image/png" }, maxRedirects: 0 }]);
  assert.deepEqual(result.fulfilled, [{ status: 200, headers: { "content-type": "image/png" }, body: png }]);
  for (const options of [
    { register: false }, { postType: "notice" }, { postId: 124 }, { downloadStatus: 403 },
    { downloadPath: "/api/v1/community/posts/123/attachments/457/download/" },
    { downloadPath: "/api/v1/community/posts/124/attachments/456/download/" },
    { downloadName: "other.png" }, { downloadHeaders: { authorization: "" } },
    { downloadUrl: downloadUrl.replace("tenants/352/", "tenants/353/") },
    { downloadUrl: downloadUrl.replace("response-content-disposition=", "other=") },
  ]) rejected(await exercise({ list: true, download: true, ...options }));
});

test("notice detail binds saved photos and refreshed student download URLs", async () => {
  for (const download of [false, true]) {
    const result = await exercise({ postType: "notice", download });
    result.guard.assertClean();
    assert.equal(result.aborted, 0);
    assert.deepEqual(result.fetched, [{ url: download ? downloadUrl : url, method: "GET", headers: { accept: "image/png" }, maxRedirects: 0 }]);
    assert.deepEqual(result.fulfilled, [{ status: 200, headers: { "content-type": "image/png" }, body: png }]);
  }
});

test("teacher notice list binds each preview to exact authenticated metadata and object bytes", async () => {
  const apiPath = "/api/v1/community/posts/?post_type=notice&page_size=50&ordering=-created_at";
  const attachment = { id: 456, original_name: "qa-problem.png", content_type: "image/png",
    size_bytes: png.length, download_url: url };
  const options = { apiPath, list: true, postType: "notice", attachments: [attachment] };
  const result = await exercise({ ...options, payload: { results: [{ id: 123, post_type: "notice", attachments: [attachment] }] } });
  result.guard.assertClean();
  assert.deepEqual(result.fetched, [{ url, method: "GET", headers: { accept: "image/png" }, maxRedirects: 0 }]);
  assert.deepEqual(result.fulfilled, [{ status: 200, headers: { "content-type": "image/png" }, body: png }]);

  for (const invalid of [
    { apiPath: apiPath.replace("&ordering=-created_at", "") }, { apiPath: apiPath.replace("=-created_at", "=created_at") },
    { apiPath: apiPath.replace("page_size=50", "page_size=51") }, { apiPath: apiPath.replace("post_type=notice", "post_type=board") },
    { apiPath: apiPath + "&post_type=notice" }, { apiPath: apiPath + "&q=photo" },
    { register: false }, { apiStatus: 403 }, { apiHeaders: { authorization: "" } },
    { apiHeaders: { "x-tenant-code": "qa-ymath-realuse-other" } },
    { postType: "qna" }, { postId: 124 }, { attachments: [{ ...attachment, id: 0 }] },
    { payload: { results: Array.from({ length: 51 }, () => ({ id: 123, post_type: "notice", attachments: [attachment] })) } },
    ...[undefined, 0, -1, 1.5, 5 * 1024 * 1024 + 1].map((size_bytes) => ({ attachments: [{ ...attachment, size_bytes }] })),
    ...[
      url.replace("tenants/352/", "tenants/353/"), url.replace("posts/123/", "posts/124/"),
      url.replace("academy-development-artifacts", "academy-production-artifacts"),
      url.replace("Expires=3600", "Expires=3601"), url + "&extra=1",
    ].map((download_url) => ({ attachments: [{ ...attachment, download_url }], url: download_url })),
    { headers: { authorization: "Bearer qa-token" } }, { headers: { cookie: "private" } },
    { url: url.replace("a".repeat(64), "d".repeat(64)) }, { method: "HEAD" }, { resourceType: "fetch" },
  ]) rejected(await exercise({ ...options, ...invalid }));
  for (const invalid of [{ status: 302 }, { status: 403 }, { contentType: "image/jpeg" },
    { body: Buffer.alloc(png.length) }, { body: Buffer.concat([png, Buffer.from([0])]) }]) {
    rejected(await exercise({ ...options, ...invalid }), 1);
  }
});

for (const postType of ["qna", "notice", "board", "materials", "counsel"]) test(`${postType} registration rejects foreign API responses and loose R2 URL scopes`, async () => {
  const accepted = await exercise({ postType });
  accepted.guard.assertClean();
  assert.equal(accepted.fulfilled.length, 1);
  for (const options of [
    { apiStatus: 403 }, { apiStatus: 302 }, { apiMethod: "POST" },
    { apiHeaders: { authorization: "" } }, { apiHeaders: { "x-tenant-code": "qa-ymath-realuse-other" } },
    { corsOrigin: "https://foreign.invalid" }, { apiPath: "/api/v1/community/posts/124/" },
    { apiPath: "/api/v1/community/posts/123/?extra=1" }, { postId: 124 }, { postType: "private" }, { postType: ["notice"] },
    { attachments: Array.from({ length: 11 }, () => ({ content_type: "image/png", download_url: url })) },
    { boundary: { ...boundary, mode: "readonly" } }, { boundary: { ...boundary, omrR2TenantId: undefined } },
    ...[
      url.replace("tenants/352/", "tenants/353/"), url.replace("posts/123/", "posts/124/"),
      url.replace("academy-development-artifacts", "academy-production-artifacts"),
      url.replace(origin, "https://foreign.invalid"), url.replace(".png?", ".pdf?"),
      url.replace("Expires=3600", "Expires=3601"), url.replace("response-content-type=image%2Fpng", "response-content-type=image%2Fjpeg"),
      `${url}&extra=1`, `${url}#fragment`, url.replace("tenants/352/", "tenants/353/../352/"),
    ].map((registerUrl) => ({ registerUrl })),
  ]) rejected(await exercise({ postType, ...options }));
});

test("QnA signed image rejects credentials, mutation, non-image use and invalid R2 responses", async () => {
  for (const options of [
    { method: "POST" }, { method: "HEAD" }, { resourceType: "fetch" }, { resourceType: "document" },
    { requestBody: Buffer.from("private") },
    ...["authorization", "proxy-authorization", "cookie", "x-tenant-code", "x-student-id", "x-api-key"]
      .map((key) => ({ headers: { [key]: "private" } })),
  ]) rejected(await exercise(options));
  for (const options of [{ status: 302 }, { status: 403 }, { contentType: "image/jpeg" },
    { body: Buffer.from("not png") }, { body: png.subarray(0, 4) }, { fetchError: true }]) {
    rejected(await exercise(options), 1);
  }
});

for (const postType of ["qna", "notice", "board", "materials", "counsel"]) test(`${postType} file downloads require bound metadata and exact development bytes`, async () => {
  for (const [extension, contentType, body, unicodeName] of [
    ["txt", "text/plain", Buffer.from("QA attachment\n")],
    ["pdf", "application/pdf", Buffer.from("%PDF-1.4\n%%EOF")],
    ["txt", "text/plain", Buffer.from("QA unicode attachment\n"), "qa-질문-추가-학습자료.txt"],
  ]) {
    const name = unicodeName ?? `qa-problem.${extension}`;
    const disposition = unicodeName
      ? `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(name)}`
      : `attachment; filename="${name}"`;
    const fileUrl = new URL(downloadUrl.replace("qa-problem.png?", `${name}?`));
    fileUrl.searchParams.set("response-content-type", contentType);
    fileUrl.searchParams.set("response-content-disposition", disposition);
    const attachments = [{ id: 456, original_name: name, content_type: contentType, size_bytes: body.length }];
    const options = { postType, download: true, downloadUrl: fileUrl.href, downloadName: name, resourceType: "document",
      attachments, body, contentType, disposition };
    const result = await exercise(options);
    result.guard.assertClean();
    assert.deepEqual(result.fetched, [{ url: fileUrl.href, method: "GET", headers: { accept: contentType }, maxRedirects: 0 }]);
    assert.deepEqual(result.fulfilled, [{ status: 200, headers: { "content-type": contentType, "content-disposition": disposition }, body }]);
    for (const invalid of [
      { register: false }, { downloadStatus: 403 }, { postId: 124 }, { postType: "private" },
      { downloadPath: "/api/v1/community/posts/123/attachments/457/download/" },
      { downloadHeaders: { authorization: "" } }, { downloadName: "another.txt" },
      { downloadUrl: fileUrl.href.replace("tenants/352/", "tenants/353/") },
      { downloadUrl: fileUrl.href.replace("academy-development-artifacts", "academy-production-artifacts") },
      { downloadUrl: fileUrl.href.replace("Expires=3600", "Expires=3601") },
      { downloadUrl: fileUrl.href + "&extra=1" },
      { url: fileUrl.href.replace("a".repeat(64), "d".repeat(64)) },
      { method: "POST" }, { method: "HEAD" }, { resourceType: "fetch" }, { resourceType: "image" },
      { requestBody: Buffer.from("private") }, { boundary: { ...boundary, mode: "readonly" } },
      ...[0, -1, 1.5, 50 * 1024 * 1024 + 1, undefined].map((size_bytes) => ({ attachments: [{ ...attachments[0], size_bytes }] })),
      ...["authorization", "proxy-authorization", "cookie", "x-tenant-code", "x-student-id", "x-api-key"]
        .map((key) => ({ headers: { [key]: "private" } })),
    ]) rejected(await exercise({ ...options, ...invalid }));
    for (const invalid of [{ status: 302 }, { status: 403 }, { disposition: undefined },
      { disposition: "inline" }, { contentType: "text/html" }, { body: body.subarray(1) }, { fetchError: true }]) {
      rejected(await exercise({ ...options, ...invalid }), 1);
    }
    if (extension === "pdf") rejected(await exercise({ ...options, body: Buffer.alloc(body.length, 32) }), 1);
  }
});

test("landing editor PNG needs a matching authenticated upload and exact disposable tenant object", async () => {
  const signature = new URLSearchParams(query);
  signature.delete("response-content-type");
  signature.set("X-Amz-Expires", "604800");
  const key = "landing/352/assets/" + "b".repeat(32) + ".png";
  const photo = origin + "/academy-development-artifacts/" + key + "?" + signature;
  const defaults = { apiPath: "/api/v1/core/landing/upload-image/", apiMethod: "POST", registerUrl: photo,
    payload: { key, url: photo, field: "asset" } };
  const ok = await exercise(defaults);
  ok.guard.assertClean();
  assert.deepEqual(ok.fulfilled, [{ status: 200, headers: { "content-type": "image/png" }, body: png }]);
  for (const options of [
    { register: false }, { apiStatus: 403 }, { apiMethod: "GET" }, { apiHeaders: { authorization: "" } },
    { apiHeaders: { "x-tenant-code": "qa-ymath-realuse-other" } },
    { payload: { ...defaults.payload, field: "hero" } }, { payload: { ...defaults.payload, key: "other" } },
    { apiMethod: "GET", apiPath: "/api/v1/core/landing/public/", payload: { has_landing: true, config: { hero_image_url: photo } } },
    { apiPath: defaults.apiPath + "?extra=1" }, { headers: { authorization: "Bearer qa-token" } }, { status: 302 },
    { body: Buffer.from("not an image") }, { boundary: { ...boundary, mode: "readonly" } },
  ]) rejected(await exercise({ ...defaults, ...options }), options.status || options.body ? 1 : 0);
  for (const invalid of [photo.replace("/352/", "/353/"), photo.replace("academy-development-artifacts", "academy-admin"),
    photo.replace(origin, "https://foreign.invalid"), photo.replace("Expires=604800", "Expires=604801"),
    photo.replace("/assets/", "/other/"), photo + "&extra=1", photo + "#fragment"]) {
    rejected(await exercise({ ...defaults, registerUrl: invalid, payload: { ...defaults.payload,
      key: new URL(invalid).pathname.split("/").slice(2).join("/"), url: invalid } }));
  }
});
