import type { Page, Route } from "@playwright/test";
import { createHash } from "node:crypto";

import { expect, test } from "../fixtures/strictTest";
import { installPreviewOrigin } from "../helpers/jeongseongwonPreviewOrigin";
import { guideRecording } from "../helpers/guideRecording";
import { applyHomeworkPreviewCsp, homeworkHeic, installHomeworkHeicPreview } from "../helpers/homeworkHeicFixture";
import { contrast } from "../../src/shared/theme/accent";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5173";
const HOMEWORK_ID = 8501;
const ENROLLMENT_ID = 8601;

for (const viewer of ["student", "parent"] as const) {
  test(`오답 번호를 구분해 제출하고 재조회한다 (${viewer})`, async ({ page }) => {
    await page.setViewportSize({ width: viewer === "student" ? 390 : 1366, height: 844 });
    await installApi(page, 0, viewer);
    const row = { lecture_id: 3, lecture_title: "국어", enrollment_id: 1, type: "exam", id: 12,
      title: "독해 시험", session_order: 1, question_numbers: [1, 2, 7, 8], version: "c".repeat(64),
      numbers: (viewer === "student" ? null : []) as number[] | null };
    const writes: number[][] = [];
    await page.route("**/api/v1/results/wrong-notes/my-reports/**", route => {
      const req = route.request();
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204 });
      if (viewer === "parent") expect(req.headers()["x-student-id"]).toBe("72");
      if (req.method() === "GET") return route.fulfill({ json: { results: [row], can_edit: viewer === "student" } });
      const body = req.postDataJSON();
      expect(req.method()).toBe("PUT");
      expect(body.expected_version).toBe(row.version);
      writes.push(body.numbers);
      row.numbers = body.numbers;
      row.version = writes.length === 1 ? "d".repeat(64) : "e".repeat(64);
      return route.fulfill({ json: { numbers: row.numbers, version: row.version } });
    });
    await page.goto(`${BASE}/student/submit/assignment`);
    await page.getByRole("link", { name: viewer === "student" ? "틀린 번호 제출" : "틀린 번호 확인" }).click();
    const item = page.locator("summary").filter({ hasText: "독해 시험" });
    await item.click();
    if (viewer === "student") {
      const send = page.getByRole("button", { name: "제출하기", exact: true });
      await expect(send).toBeDisabled();
      await page.getByRole("button", { name: "전부 정답" }).click();
      await send.click();
      await expect(page.getByText("제출 내역 · 전부 정답")).toBeVisible();
      await page.getByRole("button", { name: "7번", exact: true }).click();
      await page.getByRole("button", { name: "1번", exact: true }).click();
      await page.getByRole("button", { name: "수정 제출" }).click();
      await expect(page.getByText("제출 내역 · 오답 1, 7번")).toBeVisible();
      await page.reload();
      await item.click();
      await expect(page.getByRole("button", { name: "7번", exact: true })).toHaveAttribute("aria-pressed", "true");
      expect(writes).toEqual([[], [1, 7]]);
    } else {
      await expect(page.getByText("제출 내역 · 전부 정답")).toBeVisible();
      await expect(page.getByRole("button", { name: "수정 제출" })).toHaveCount(0);
      expect(writes).toHaveLength(0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

if (process.env.GUIDE_MEDIA_CAPTURE === "1") {
  test.use({ viewport: { width: 390, height: 844 }, video: { mode: "on", size: { width: 390, height: 844 } } });
  test.describe("과제 제출 시연", () => {
    test("@guide-recording 학생 과제 사진 제출", async ({ page }, info) => {
      const recording = await guideRecording(page, info, { id: "student-assignment", title: "학생 과제 사진 제출", topics: ["student/submit-assignment"] });
      const state = await installApi(page);
      const paper = await page.context().newPage();
      await paper.setViewportSize({ width: 640, height: 800 });
      await paper.setContent('<html lang="ko"><body style="margin:60px;font:24px sans-serif;color:#24364b"><p>과제 제출 예시</p><h1>도형 풀이</h1><hr><p>1. 삼각형의 넓이를 구하시오.</p><svg width="400" height="240"><path d="M40 210 L340 210 L210 30 Z" fill="#eaf2ff" stroke="#2563eb" stroke-width="4"/><text x="170" y="238">밑변 10 cm</text></svg><p>넓이 = 밑변 × 높이 ÷ 2</p><p>= 10 × 8 ÷ 2 = 40 cm²</p></body></html>');
      const sample = await paper.screenshot({ type: "png" });
      await paper.close();
      await page.goto(`${BASE}/student/submit/assignment`);
      const target = page.getByRole("button", { name: /도형 풀이 인증/ });
      await recording.screen("제출할 과제 선택", "과제·시험 제목과 강의·차시를 확인하고 제출할 항목을 누릅니다.", target);
      await target.click();
      await recording.screen("기존 제출 확인", "이미 올린 파일과 추가 제출 가능 상태를 먼저 확인합니다.", page.getByText("기존 제출.jpg", { exact: true }));
      await page.locator('input[type="file"]').setInputFiles([
        { name: "도형-풀이-1.png", mimeType: "image/png", buffer: sample },
        { name: "도형-풀이-2.png", mimeType: "image/png", buffer: sample },
      ]);
      await recording.screen("파일과 미리보기 확인", "사진·동영상을 고른 뒤 파일명·미리보기·파일 수가 맞는지 확인합니다.", page.getByRole("region", { name: "이번에 제출할 파일" }));
      const submit = page.getByRole("button", { name: "파일 2개 제출하기" });
      await recording.screen("선택한 파일 제출", "파일 제출 버튼을 누르고 파일별 완료·실패 표시를 확인합니다.", submit);
      await submit.click();
      await recording.screen("제출 완료 확인", "모두 제출했다는 안내를 확인합니다. 일부만 실패하면 성공 파일을 유지하고 실패한 파일만 다시 제출합니다.", page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true }));
      expect(state.getUploadAttempts()).toBe(2);
      await page.reload();
      await target.click();
      await recording.screen("다시 열어 파일 확인", "제출한 파일이 남아 있는지 확인합니다. 파일 제출 완료와 선생님의 평가 완료는 다릅니다.", page.getByText("도형-풀이-2.png", { exact: true }));
      await recording.finish();
    });
  });
}

test.use({ serviceWorkers: "block" });

function fakeJwt(tenantCode = "hakwonplus"): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 3600,
    tenant_code: tenantCode,
    user_id: 72,
  })}.sig`;
}

function multipartValue(body: string, field: string): string {
  return body.match(new RegExp(`name="${field}"\\r?\\n\\r?\\n([^\\r\\n]+)`))?.[1] ?? "";
}

function multipartFilename(body: string): string {
  return body.match(/filename="([^"]+)"/)?.[1] ?? "제출 파일";
}

type Media = Record<string, unknown>;
type Viewer = "student" | "parent";

async function installApi(
  page: Page,
  firstUploadDelayMs = 450,
  viewer: Viewer = "student",
  homeworkOverrides: Record<string, unknown> = {},
  reviewLockOnFirstUpload: boolean | number = false,
  backgroundMediaReadDelayMs = 0,
  positionRaceUploadAttempts: readonly number[] = [],
  academy?: { tenantCode: string; token: string; learningFeatures?: boolean; legacyMedia?: boolean },
) {
  test.skip(
    !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE),
    "과제 다건 업로드 route-mock 검증은 로컬 dev 서버 전용",
  );
  const programTenantCode = academy?.tenantCode ?? "hakwonplus";
  const token = academy?.token ?? fakeJwt();
  const files: Media[] = [{
    id: "801",
    legacy: true,
    client_file_id: null,
    upload_batch_id: null,
    position: 0,
    original_filename: "기존 제출.jpg",
    media_kind: "image",
    mime_type: "image/jpeg",
    file_size: 1400,
    status: "uploaded",
    error_message: "",
    upload_started_at: "2026-08-23T00:00:00Z",
    uploaded_at: "2026-08-23T00:00:01Z",
    failed_at: null,
    removed_at: null,
    created_at: "2026-08-23T00:00:00Z",
  }];
  const concurrentStudentUpload: Media = {
    ...files[0],
    id: "902",
    original_filename: "학생-POST직전-제출.png",
  };
  const failedClientIds = new Set<string>();
  const uploadClientIds: string[] = [];
  const studentScopedHeaders: Array<string | undefined> = [];
  const activityRequests: string[] = [];
  let uploadAttempts = 0;
  let mediaReadCount = 0;
  let homeworkActivityRequests = 0;
  let currentHomeworkOverrides = homeworkOverrides;
  let previewFailure: "api" | "media" | null = null;
  let loseNextUploadResponse = false;
  let previewUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=";
  const previewRequests: string[] = [];

  await page.addInitScript(({ jwt, tenant }) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
    localStorage.setItem("tenant_code", tenant);
    sessionStorage.setItem("tenantCode", tenant);
  }, { jwt: token, tenant: programTenantCode });

  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (value: unknown, status = 200) => route.fulfill({ status, json: value });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path.endsWith("/token/refresh/")) return json({ access: token, refresh: `${token}-refresh` });
    if (path.endsWith("/community/review-chat/rooms/")) return json({ rooms: [] });
    if (path.endsWith("/core/program/")) {
      return json({ tenantCode: programTenantCode, learning_features_enabled: academy?.learningFeatures, display_name: programTenantCode === "jeongseongwon-lab" ? "정성원영어" : "학원플러스", is_active: true, feature_flags: {}, ui_config: {} });
    }
    if (path.endsWith("/core/me/")) {
      return json(viewer === "parent"
        ? {
            id: 920,
            username: "parent-920",
            name: "김보호",
            is_staff: false,
            is_superuser: false,
            tenantRole: "parent",
            linkedStudents: [{ id: 72, name: "김하늘" }],
          }
        : { id: 72, username: "student-72", name: "김하늘", is_staff: false, is_superuser: false, tenantRole: "student", linkedStudents: [] });
    }
    if (path.endsWith("/student/me/")) {
      studentScopedHeaders.push(request.headers()["x-student-id"]);
      return json({
        id: 72,
        name: "김하늘",
        displayName: viewer === "parent" ? "김하늘 학생 학부모님" : "김하늘",
        is_student: true,
        isParentReadOnly: viewer === "parent",
      });
    }
    if (path.endsWith("/homeworks/weekly-omr/mine/")) return json([]);
    if (path.endsWith("/student/grades/")) {
      studentScopedHeaders.push(request.headers()["x-student-id"]);
      return json({
        exams: [],
        homeworks: [{
          homework_id: HOMEWORK_ID,
          enrollment_id: ENROLLMENT_ID,
          session_id: 8701,
          title: "도형 풀이 인증",
          score: null,
          max_score: 100,
          passed: false,
          achievement: "NOT_SUBMITTED",
          lecture_title: "고1 수학",
          ...currentHomeworkOverrides,
        }],
        exam_trend: [],
        exam_summary: {},
        lecture_options: [],
      });
    }
    if (path.includes(`/submissions/submissions/homework/${HOMEWORK_ID}/media/`) && path.endsWith("/preview/")) {
      studentScopedHeaders.push(request.headers()["x-student-id"]);
      previewRequests.push(path);
      if (previewFailure === "api") return json({ detail: "잠시 후 다시 시도해 주세요." }, 503);
      return json({ url: previewFailure === "media" ? "data:image/png;base64,broken"
        : previewUrl });
    }
    if (path.endsWith(`/submissions/submissions/homework/${HOMEWORK_ID}/media/`) && request.method() === "GET") {
      studentScopedHeaders.push(request.headers()["x-student-id"]);
      mediaReadCount += 1;
      if (mediaReadCount === 2 && backgroundMediaReadDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, backgroundMediaReadDelayMs));
      }
      return json({
        files,
        limits: {
          max_files: 20,
          ...(!academy?.legacyMedia && { max_pdf_size_bytes: 20 * 1024 * 1024, max_pdf_pages: 100 }),
          max_file_size_bytes: 100 * 1024 * 1024,
          max_total_size_bytes: 500 * 1024 * 1024,
        },
      });
    }
    if (path.endsWith(`/submissions/submissions/homework/${HOMEWORK_ID}/media/`) && request.method() === "POST") {
      studentScopedHeaders.push(request.headers()["x-student-id"]);
      uploadAttempts += 1;
      const body = request.postData() ?? "";
      const clientId = multipartValue(body, "client_file_id");
      uploadClientIds.push(clientId);
      if (reviewLockOnFirstUpload && uploadAttempts === (typeof reviewLockOnFirstUpload === "number" ? reviewLockOnFirstUpload : 1)) {
        currentHomeworkOverrides = {
          ...currentHomeworkOverrides,
          submission_media_locked: true,
        };
        return json({
          code: "HOMEWORK_MEDIA_REVIEWED",
          detail: "완료 또는 통과한 과제 파일은 변경할 수 없습니다.",
        }, 409);
      }
      const batchId = multipartValue(body, "upload_batch_id");
      const position = Number(multipartValue(body, "position"));
      const filename = multipartFilename(body);
      const isVideo = /\.mp4$/i.test(filename);
      if (positionRaceUploadAttempts.includes(uploadAttempts)) {
        files.push({
          ...concurrentStudentUpload,
          id: String(901 + uploadAttempts),
          position: uploadAttempts - 1,
          original_filename: uploadAttempts === 1
            ? "학생-POST직전-제출.png"
            : `학생-재시도직전-${uploadAttempts}.png`,
        });
      }
      const positionOccupied = files.some((file) => (
        Number(file.position) === position
        && file.client_file_id !== clientId
        && file.status !== "removed"
      ));
      if (positionOccupied) {
        return json({
          code: "HOMEWORK_MEDIA_POSITION_CONFLICT",
          detail: "다른 제출 파일과 순서가 겹칩니다. 목록을 새로 확인한 뒤 다시 시도해 주세요.",
        }, 409);
      }
      await new Promise((resolve) => setTimeout(resolve, uploadAttempts === 1 ? firstUploadDelayMs : 450));
      const payload: Media = {
        id: String(801 + files.length),
        legacy: false,
        client_file_id: clientId,
        upload_batch_id: batchId,
        position,
        original_filename: filename,
        media_kind: isVideo ? "video" : "image",
        mime_type: isVideo ? "video/mp4" : /\.pdf$/i.test(filename) ? "application/pdf" : "image/png",
        file_size: isVideo ? 2500 : 1800,
        status: "uploaded",
        error_message: "",
        upload_started_at: "2026-08-23T00:00:00Z",
        uploaded_at: "2026-08-23T00:00:01Z",
        failed_at: null,
        removed_at: null,
        created_at: "2026-08-23T00:00:00Z",
      };
      if (isVideo && !failedClientIds.has(clientId)) {
        failedClientIds.add(clientId);
        files.push({ ...payload, status: "failed", error_message: "파일 저장 실패", uploaded_at: null });
        return json({ code: "HOMEWORK_MEDIA_UPLOAD_FAILED", detail: "성공한 파일은 유지되며 이 파일만 다시 시도할 수 있습니다." }, 503);
      }
      const existingIndex = files.findIndex((file) => file.client_file_id === clientId);
      if (existingIndex >= 0) files[existingIndex] = payload;
      else files.push(payload);
      if (loseNextUploadResponse) {
        loseNextUploadResponse = false;
        return json({ detail: "저장은 끝났지만 중간 연결의 응답 제한 시간을 초과했습니다." }, 504);
      }
      return json(payload, 201);
    }
    if (path.endsWith("/students/me/activity/homework-open/")) {
      activityRequests.push(path);
      homeworkActivityRequests += 1;
      studentScopedHeaders.push(request.headers()["x-student-id"]);
      return viewer === "parent"
        ? json({ detail: "기록할 수 없는 학생 활동입니다." }, 403)
        : json({ accepted: true }, 202);
    }
    if (path.endsWith("/students/me/activity/")) {
      activityRequests.push(path);
      return viewer === "parent"
        ? json({ detail: "기록할 수 없는 학생 활동입니다." }, 403)
        : json({ accepted: true }, 202);
    }
    return json({ count: 0, results: [] });
  });

  return {
    files,
    getUploadAttempts: () => uploadAttempts,
    loseNextUploadResponse: () => { loseNextUploadResponse = true; },
    getUploadClientIds: () => [...uploadClientIds],
    getStudentScopedHeaders: () => [...studentScopedHeaders],
    getHomeworkActivityRequests: () => homeworkActivityRequests,
    getActivityRequests: () => [...activityRequests],
    reopenHomework: () => { currentHomeworkOverrides = { ...currentHomeworkOverrides, submission_media_locked: false }; },
    setPreviewFailure: (failure: "api" | "media" | null) => { previewFailure = failure; },
    setPreviewUrl: (url: string) => { previewUrl = url; },
    getPreviewRequests: () => [...previewRequests],
  };
}

const toHex = (color: string) => "#" + (color.match(/[\d.]+/g) ?? []).slice(0, 3)
  .map((value) => Math.round(Number(value) * (color.startsWith("color(srgb") ? 255 : 1)).toString(16).padStart(2, "0")).join("");

for (const width of [390, 1366]) {
  for (const dark of [false, true]) {
    test(`학생 제출 버튼은 모든 브랜드에서 읽히고 비활성을 유지한다 (${width}px ${dark ? "dark" : "light"})`, async ({ page }, info) => {
      const state = await installApi(page, 0);
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript((value) => localStorage.setItem("hakwonplus:student-theme-mode", value), dark ? "dark" : "light");
      await page.goto(`${BASE}/student/submit/assignment`);
      await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
      const app = page.locator('[data-app="student"]');
      const originalTheme = await app.getAttribute("data-student-theme");
      if (dark) await expect(app).toHaveAttribute("data-student-dark", "true");
      else await expect(app).not.toHaveAttribute("data-student-dark", "true");
      const submit = page.locator('[data-guide="submit-btn"]');
      const read = () => submit.evaluate((element) => {
        const style = getComputedStyle(element);
        return { background: style.backgroundColor, image: style.backgroundImage, color: style.color, filter: style.filter };
      });
      const themes = ["common", "tchul", "hakwonplus", "limglish", "ymath", "sswe", "dnb", "movementhui", "godmin", "parkhong"];
      // Exercise presentation tokens on the real form; the authenticated API tenant stays unchanged.
      for (const theme of themes) {
        await app.evaluate((element, value) => element.setAttribute("data-student-theme", value), theme);
        await submit.scrollIntoViewIfNeeded();
        await page.mouse.move(0, 0);
        await expect(submit).toBeDisabled();
        await submit.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
        const disabled = await read();
        const bounds = await submit.boundingBox();
        if (!bounds) throw new Error("Submission control is not rendered");
        await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
        await expect.poll(read, `${theme}: disabled hover`).toEqual(disabled);
        await submit.evaluate((element) => (element as HTMLButtonElement).click());
        expect(state.getUploadAttempts()).toBe(0);
      }
      await page.locator('input[type="file"]').setInputFiles({
        name: "contrast.png", mimeType: "image/png",
        buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=", "base64"),
      });
      await expect(submit).toBeEnabled();
      for (const theme of themes) {
        await app.evaluate((element, value) => element.setAttribute("data-student-theme", value), theme);
        for (const hovered of [false, true]) {
          if (hovered) await submit.hover();
          else await page.mouse.move(0, 0);
          await expect.poll(async () => {
            const colors = await read();
            return colors.image === "none" && colors.filter === "none"
              ? contrast(toHex(colors.color), toHex(colors.background)) : 0;
          }, `${theme} ${hovered ? "hover" : "default"} contrast`).toBeGreaterThanOrEqual(4.5);
        }
        if (theme === "hakwonplus") await submit.screenshot({ path: info.outputPath(`submit-hover-${width}-${dark}.png`) });
      }
      await app.evaluate((element, value) => value == null ? element.removeAttribute("data-student-theme") : element.setAttribute("data-student-theme", value), originalTheme);
      await submit.click();
      await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toBeVisible();
      expect(state.getUploadAttempts()).toBe(1);
      await page.reload();
      await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
      await expect(page.getByRole("region", { name: "이미 제출한 파일" }).getByText("contrast.png", { exact: true })).toBeVisible();
    });
  }
}

test("PDF는 사진으로 표시하지 않고 새로고침 후에도 원본을 확인한다", async ({ page }) => {
  const state = await installApi(page, 0);
  state.setPreviewUrl("https://example.test/submission.pdf");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/student/submit/assignment`);
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /PDF 선택/ }).click();
  const files = await chooser;
  expect(await files.element().getAttribute("accept")).toBe(".pdf,application/pdf");
  await files.setFiles({ name: "pages.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7") });
  await expect(page.getByText("pages.pdf", { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: "선택한 과제 사진 미리보기" })).toHaveCount(0);
  await page.getByRole("button", { name: "파일 1개 제출하기", exact: true }).click();
  await expect(page.getByText("선택한 파일을 모두 제출했습니다.")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await page.locator("[data-status]").filter({ hasText: "pages.pdf" }).getByRole("button", { name: "미리보기" }).click();
  await expect(page.getByRole("link", { name: "PDF 원본 열기" })).toHaveAttribute("href", "https://example.test/submission.pdf");
  state.setPreviewUrl("https://example.test/renewed.pdf");
  await page.getByRole("button", { name: "만료된 링크 갱신" }).click();
  await expect(page.getByRole("link", { name: "PDF 원본 열기" })).toHaveAttribute("href", "https://example.test/renewed.pdf");
  expect(state.getUploadAttempts()).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("HEIC 사진은 선택·제출·새로고침 후 열리고 실패한 미리보기도 복구한다", async ({ page }) => {
  const state = await installApi(page, 0);
  const remote = await installHomeworkHeicPreview(page);
  state.setPreviewUrl(remote.url);
  Object.assign(state.files[0], { original_filename: "camera-capture", mime_type: "image/heif" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/student/submit/assignment`);
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await applyHomeworkPreviewCsp(page);
  await page.getByRole("region", { name: "이미 제출한 파일" }).getByRole("button", { name: "미리보기", exact: true }).click();
  const existing = page.getByRole("img", { name: "camera-capture 제출 파일" });
  await expect.poll(() => existing.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(640);
  await page.getByRole("button", { name: "미리보기 닫기" }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: "phone.heic", mimeType: "image/heic", buffer: homeworkHeic });
  const localImage = page.getByRole("img", { name: "선택한 과제 사진 미리보기" });
  await expect.poll(() => localImage.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(384);
  await page.getByRole("button", { name: "파일 1개 제출하기", exact: true }).click();
  await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toBeVisible();
  expect(state.getUploadAttempts()).toBe(1);
  await page.reload();
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await applyHomeworkPreviewCsp(page);
  const saved = page.getByRole("region", { name: "이미 제출한 파일" });
  await saved.locator('[class*="persistedFile"]').filter({ hasText: "phone.heic" }).getByRole("button", { name: "미리보기", exact: true }).click();
  const image = page.getByRole("img", { name: "phone.heic 제출 파일" });
  await expect.poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(640);
  await page.getByRole("button", { name: "미리보기 닫기" }).click();
  remote.setBroken(true);
  await saved.locator('[class*="persistedFile"]').filter({ hasText: "phone.heic" }).getByRole("button", { name: "미리보기", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("제출된 파일은 유지됩니다");
  remote.setBroken(false);
  await page.getByRole("button", { name: "미리보기 다시 시도" }).click();
  await expect.poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(640);
  expect(state.getUploadAttempts()).toBe(1);
  expect(remote.headers.length).toBeGreaterThan(0);
  for (const headers of remote.headers) {
    expect(headers.authorization).toBeUndefined();
    expect(headers["x-tenant-code"]).toBeUndefined();
    expect(headers["x-student-id"]).toBeUndefined();
    expect(headers.cookie).toBeUndefined();
  }
});

test("HEIC 변환을 닫으면 작업이 취소되고 다음 사진을 바로 열 수 있다", async ({ page }) => {
  const state = await installApi(page, 0);
  const remote = await installHomeworkHeicPreview(page);
  state.setPreviewUrl(remote.url);
  Object.assign(state.files[0], { original_filename: "phone.heic", mime_type: "image/heic" });
  let workerRequests = 0;
  await page.route("**/vendor-heic-csp-worker.ts?worker_file**", (route) => {
    workerRequests += 1;
    return workerRequests === 1 ? route.fulfill({ contentType: "application/javascript", body: "self.onmessage = () => {};" }) : route.continue();
  });
  await page.goto(`${BASE}/student/submit/assignment`);
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await applyHomeworkPreviewCsp(page);
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  await expect.poll(() => workerRequests).toBe(1);
  await page.getByRole("button", { name: "미리보기 닫기" }).click();
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  const image = page.getByRole("img", { name: "phone.heic 제출 파일" });
  await expect.poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(640);
  expect(workerRequests).toBe(2);
  expect(state.getUploadAttempts()).toBe(0);
});

test("HEIC 변환 시간 초과 뒤 재시도하면 다음 작업이 정상 완료된다", async ({ page }) => {
  const state = await installApi(page, 0);
  const remote = await installHomeworkHeicPreview(page);
  state.setPreviewUrl(remote.url);
  Object.assign(state.files[0], { original_filename: "phone.heic", mime_type: "image/heic" });
  let workerRequests = 0;
  await page.route("**/vendor-heic-csp-worker.ts?worker_file**", (route) => {
    workerRequests += 1;
    return workerRequests === 1 ? route.fulfill({ contentType: "application/javascript", body: "self.onmessage = () => {};" }) : route.continue();
  });
  await page.goto(`${BASE}/student/submit/assignment`);
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await page.clock.install();
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  await expect.poll(() => workerRequests).toBe(1);
  await page.clock.fastForward(31_000);
  await expect(page.getByRole("alert")).toContainText("제출된 파일은 유지됩니다");
  await page.getByRole("button", { name: "미리보기 다시 시도" }).click();
  await expect.poll(() => page.getByRole("img", { name: "phone.heic 제출 파일" }).evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(640);
  expect(workerRequests).toBe(2);
});

type RestoreGateWindow = Window & {
  __qaHomeworkRestoreGate: { held: boolean; release: () => void };
};

async function holdNextHomeworkRestore(page: Page) {
  await page.evaluate(() => {
    const originalOpen = indexedDB.open.bind(indexedDB);
    let intercepted = false;
    let resume: (() => void) | null = null;
    const gate = {
      held: false,
      release: () => {
        if (!resume) throw new Error("The homework restore has not reached its barrier");
        indexedDB.open = originalOpen;
        const deliver = resume;
        resume = null;
        deliver();
      },
    };
    (window as RestoreGateWindow).__qaHomeworkRestoreGate = gate;
    indexedDB.open = (name, version) => {
      const request = version === undefined ? originalOpen(name) : originalOpen(name, version);
      if (name !== "academy-homework-drafts-v1" || intercepted) return request;
      intercepted = true;
      // Hold only the open success delivery, before the application creates any
      // transaction. Delaying a transaction callback would make IDB auto-commit.
      request.addEventListener("success", (event) => {
        event.stopImmediatePropagation();
        gate.held = true;
        resume = () => request.dispatchEvent(new Event("success"));
      }, { once: true });
      return request;
    };
  });
  return {
    wait: () => expect.poll(() => page.evaluate(() => (window as RestoreGateWindow).__qaHomeworkRestoreGate.held)).toBe(true),
    release: () => page.evaluate(() => (window as RestoreGateWindow).__qaHomeworkRestoreGate.release()),
  };
}

const RESTORE_RACE_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=", "base64");

async function returnNativeFileSelection(page: Page, name: string) {
  // A native chooser can return after the visible picker has become disabled.
  // Dispatch that already-chosen File explicitly; ordinary tests use the ready
  // visible picker boundary instead of bypassing its disabled state.
  await page.locator('input[type="file"]').evaluate((input, payload) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(payload.bytes)], payload.name, { type: "image/png" }));
    (input as HTMLInputElement).files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, { name, bytes: [...RESTORE_RACE_PNG] });
}

async function readOwnedHomeworkDraft(page: Page) {
  return page.evaluate(async () => {
    const url = "/src/shared/storage/homeworkDraftStorage.ts";
    const storage = await import(/* @vite-ignore */ url);
    const generation = localStorage.getItem("academy:auth-active-generation:v1")!;
    const key = JSON.stringify([generation, "hakwonplus", 72, 8501, 8601]);
    const { files } = await storage.loadHomeworkDraft(key, generation);
    return files.map((item: { file: File; clientFileId: string; position: number }) => ({
      name: item.file.name, clientFileId: item.clientFileId, position: item.position,
    }));
  });
}

async function expectPendingHomeworkHeicReady(page: Page, filename: string) {
  const image = page.getByRole("region", { name: "이번에 제출할 파일" })
    .locator("article").filter({ hasText: filename })
    .getByRole("img", { name: "선택한 과제 사진 미리보기" });
  await expect(image).toHaveJSProperty("naturalWidth", 384);
}

async function expectSavedHomeworkHeicReady(page: Page, filename: string) {
  await page.getByRole("region", { name: "이미 제출한 파일" })
    .locator('[class*="persistedFile"]').filter({ hasText: filename })
    .getByRole("button", { name: "미리보기", exact: true }).click();
  const image = page.getByRole("img", { name: `${filename} 제출 파일` });
  await expect(image).toHaveJSProperty("naturalWidth", 640);
  await page.getByRole("button", { name: "미리보기 닫기" }).click();
  await expect(image).toHaveCount(0);
}

for (const width of [1366, 390]) {
  test(`${width}px HEIC 임시 복원과 새 파일 선택이 겹쳐도 두 파일을 중복 없이 제출한다`, async ({ page }) => {
    test.setTimeout(90_000);
    const state = await installApi(page, 0);
    const remote = await installHomeworkHeicPreview(page);
    state.setPreviewUrl(remote.url);
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${BASE}/student/submit/assignment`);
    const target = page.getByRole("button", { name: /도형 풀이 인증/ });
    const picker = page.getByRole("button", { name: "사진·동영상 여러 개 선택" });
    const pending = page.getByRole("region", { name: "이번에 제출할 파일" });
    await expect(target).toBeVisible();
    await target.click();
    await expect(picker).toBeEnabled();
    await page.locator('input[type="file"]').setInputFiles({ name: "복원할-풀이.heic", mimeType: "image/heic", buffer: homeworkHeic });
    await expect(pending).toContainText("복원할-풀이.heic");
    await expect(page.getByText(/이 기기에 임시 보관했습니다/)).toBeVisible();

    // Finish the visible preview before leaving this document; the held IDB
    // restore below remains the intentional race under test.
    await expectPendingHomeworkHeicReady(page, "복원할-풀이.heic");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(target).toBeVisible();
    const gate = await holdNextHomeworkRestore(page);
    await target.click();
    await gate.wait();
    await expect(page.getByText("이전에 선택한 파일을 확인하는 중…", { exact: true })).toBeVisible();
    await expect(picker).toBeDisabled();
    await expect(page.locator('input[type="file"]')).toBeDisabled();
    await returnNativeFileSelection(page, "새로-선택한-풀이.png");
    // The actual IDB restore remains held while the change event is delivered.
    await expect(page.getByText("이전에 선택한 파일을 확인하는 중…", { exact: true })).toBeVisible();
    expect(state.getUploadAttempts()).toBe(0);
    await gate.release();

    await expect(pending.locator("article")).toHaveCount(2);
    await expect(pending).toContainText("복원할-풀이.heic");
    await expect(pending).toContainText("새로-선택한-풀이.png");
    await expect(page.getByText(/이 기기에 임시 보관했습니다/)).toBeVisible();
    const draft = await readOwnedHomeworkDraft(page);
    expect(draft.map((file: { name: string }) => file.name).sort()).toEqual(["복원할-풀이.heic", "새로-선택한-풀이.png"].sort());
    expect(draft.map((file: { position: number }) => file.position).sort()).toEqual([1, 2]);
    expect(new Set(draft.map((file: { clientFileId: string }) => file.clientFileId)).size).toBe(2);
    await expectPendingHomeworkHeicReady(page, "복원할-풀이.heic");

    await page.reload({ waitUntil: "domcontentloaded" });
    await target.click();
    await expect(pending.locator("article")).toHaveCount(2);
    await expect(pending).toContainText("복원할-풀이.heic");
    await expect(pending).toContainText("새로-선택한-풀이.png");
    await expectPendingHomeworkHeicReady(page, "복원할-풀이.heic");
    await page.getByRole("button", { name: "파일 2개 제출하기", exact: true }).click();
    await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toBeVisible();
    expect(state.getUploadAttempts()).toBe(2);
    expect(state.files.map((file) => file.position).sort()).toEqual([0, 1, 2]);
    expect(new Set(state.getUploadClientIds()).size).toBe(2);
    await expectSavedHomeworkHeicReady(page, "복원할-풀이.heic");
    await page.reload({ waitUntil: "domcontentloaded" });
    await target.click();
    await expect(picker).toBeEnabled();
    const saved = page.getByRole("region", { name: "이미 제출한 파일" });
    await expect(saved.locator('[data-status="uploaded"]')).toHaveCount(3);
    await expect(saved).toContainText("복원할-풀이.heic");
    await expect(saved).toContainText("새로-선택한-풀이.png");
    await expect(pending).toHaveCount(0);
    await expectSavedHomeworkHeicReady(page, "복원할-풀이.heic");
  });
}

test("HEIC 임시 복원 중 제출 화면을 떠나면 늦게 반환된 선택을 이전 과제에 추가하지 않는다", async ({ page }) => {
  const state = await installApi(page, 0);
  await page.goto(`${BASE}/student/submit/assignment`);
  const target = page.getByRole("button", { name: /도형 풀이 인증/ });
  const picker = page.getByRole("button", { name: "사진·동영상 여러 개 선택" });
  await expect(target).toBeVisible();
  await target.click();
  await expect(picker).toBeEnabled();
  await page.locator('input[type="file"]').setInputFiles({ name: "보존할-풀이.heic", mimeType: "image/heic", buffer: homeworkHeic });
  await expect(page.getByText(/이 기기에 임시 보관했습니다/)).toBeVisible();
  await expectPendingHomeworkHeicReady(page, "보존할-풀이.heic");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(target).toBeVisible();
  const gate = await holdNextHomeworkRestore(page);
  await target.click();
  await gate.wait();
  await returnNativeFileSelection(page, "취소할-풀이.png");
  // SPA navigation unmounts the owning scope without destroying the held
  // browser promise. Releasing it now must not transfer the incoming File.
  await page.getByRole("navigation", { name: "하단 메뉴" }).getByRole("link", { name: "홈", exact: true }).click();
  await expect(page).toHaveURL(/\/student\/dashboard(?:\?|$)/);
  await expect(page.getByRole("heading", { name: "과제 제출", exact: true })).toHaveCount(0);
  await gate.release();
  const draft = await readOwnedHomeworkDraft(page);
  expect(draft.map((file: { name: string }) => file.name)).toEqual(["보존할-풀이.heic"]);
  expect(state.getUploadAttempts()).toBe(0);
  await page.goto(`${BASE}/student/submit/assignment`);
  await target.click();
  await expect(picker).toBeEnabled();
  const pending = page.getByRole("region", { name: "이번에 제출할 파일" });
  await expect(pending.locator("article")).toHaveCount(1);
  await expect(pending).toContainText("보존할-풀이.heic");
  await expect(pending.getByText("취소할-풀이.png", { exact: true })).toHaveCount(0);
});


test("HEIC 임시 파일은 새로고침 후 복원되고 제출 뒤 기기 보관에서 지워진다", async ({ page }) => {
  const state = await installApi(page, 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/student/submit/assignment`);
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await page.getByRole("button", { name: "사진·동영상 여러 개 선택" }).waitFor();
  await expect(page.getByRole("button", { name: "사진·동영상 여러 개 선택" })).toBeEnabled();
  await page.locator('input[type="file"]').setInputFiles({ name: "restore.heic", mimeType: "image/heic", buffer: homeworkHeic });
  await expect(page.getByText(/이 기기에 임시 보관했습니다/)).toBeVisible();
  await expectPendingHomeworkHeicReady(page, "restore.heic");
  await page.reload();
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect(page.getByRole("region", { name: "이번에 제출할 파일" })).toContainText("restore.heic");
  await expect.poll(() => page.getByRole("img", { name: "선택한 과제 사진 미리보기" }).evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(384);
  await expect(page.locator("html")).toHaveJSProperty("scrollWidth", 390);
  await page.getByRole("button", { name: "파일 1개 제출하기", exact: true }).click();
  await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect(page.getByRole("region", { name: "이미 제출한 파일" })).toContainText("restore.heic");
  await expect(page.getByRole("region", { name: "이번에 제출할 파일" })).toHaveCount(0);
  expect(state.getUploadAttempts()).toBe(1);
});

test("HEIC 임시 보관은 다른 로그인에 노출되지 않고 이전 파일 조각도 정리된다", async ({ page }) => {
  await installApi(page, 0);
  await page.goto(`${BASE}/student/submit/assignment`);
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect(page.getByRole("button", { name: "사진·동영상 여러 개 선택" })).toBeEnabled();
  await page.locator('input[type="file"]').setInputFiles({ name: "private-draft.heic", mimeType: "image/heic", buffer: homeworkHeic });
  await expect(page.getByText(/이 기기에 임시 보관했습니다/)).toBeVisible();
  await expectPendingHomeworkHeicReady(page, "private-draft.heic");
  await page.evaluate(() => {
    const activeKey = "academy:auth-active-generation:v1";
    const oldGeneration = localStorage.getItem(activeKey)!;
    const envelope = JSON.parse(localStorage.getItem("academy:auth-tokens:v1:" + oldGeneration)!);
    envelope.generation = "qa-new-login";
    localStorage.setItem("academy:auth-tokens:v1:qa-new-login", JSON.stringify(envelope));
    localStorage.setItem(activeKey, "qa-new-login");
    localStorage.removeItem("academy:auth-tokens:v1:" + oldGeneration);
  });
  await page.reload();
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect(page.getByRole("button", { name: "사진·동영상 여러 개 선택" })).toBeEnabled();
  await expect(page.getByRole("region", { name: "이번에 제출할 파일" })).toHaveCount(0);
  expect(await page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open("academy-homework-drafts-v1");
    open.onsuccess = () => {
      const db = open.result;
      const request = db.transaction("chunks").objectStore("chunks").count();
      request.onsuccess = () => { db.close(); resolve(request.result); };
      request.onerror = () => reject(request.error);
    };
  }))).toBe(0);
});

test("HEIC·영상 임시 저장의 여러 조각이 새로고침 뒤 바이트 손실 없이 복원된다", async ({ page }) => {
  await installApi(page, 0);
  await page.goto(`${BASE}/student/submit/assignment`);
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect(page.getByRole("button", { name: "사진·동영상 여러 개 선택" })).toBeEnabled();
  const data = Buffer.alloc(9 * 1024 * 1024 + 13, 91);
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=", "base64").copy(data);
  await page.locator('input[type="file"]').setInputFiles({ name: "large-original.png", mimeType: "image/png", buffer: data });
  await expect(page.getByText(/이 기기에 임시 보관했습니다/)).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect(page.getByRole("region", { name: "이번에 제출할 파일" })).toContainText("large-original.png");
  const restored = await page.evaluate(async () => {
    const url = "/src/shared/storage/homeworkDraftStorage.ts";
    const storage = await import(/* @vite-ignore */ url);
    const generation = localStorage.getItem("academy:auth-active-generation:v1")!;
    const key = JSON.stringify([generation, "hakwonplus", 72, 8501, 8601]);
    const { files } = await storage.loadHomeworkDraft(key, generation);
    const bytes = new Uint8Array(await files[0].file.arrayBuffer());
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))).map((value) => value.toString(16).padStart(2, "0")).join("");
    return { size: bytes.length, digest };
  });
  expect(restored).toEqual({ size: data.length, digest: createHash("sha256").update(data).digest("hex") });
});

test("HEIC 임시 저장은 다른 탭의 추가 파일을 보존하고 삭제·만료 파일은 되살리지 않는다", async ({ page, context }) => {
  await installApi(page, 0);
  await page.goto(`${BASE}/student/submit/assignment`);
  const second = await context.newPage();
  await installApi(second, 0);
  await second.goto(`${BASE}/student/submit/assignment`);
  const save = async (target: Page, ids: string[], added: string[], removed: string[] = []) => target.evaluate(async ({ ids, added, removed }) => {
    const url = "/src/shared/storage/homeworkDraftStorage.ts";
    const storage = await import(/* @vite-ignore */ url);
    const generation = localStorage.getItem("academy:auth-active-generation:v1")!;
    const key = JSON.stringify([generation, "hakwonplus", 72, 8501, 8601]);
    await storage.saveHomeworkDraft(key, generation, ids.map((id, position) => ({ clientFileId: id, uploadBatchId: "batch", position,
      file: new File([id], id + ".png", { type: "image/png" }) })), removed, () => true, added);
  }, { ids, added, removed });
  const names = () => page.evaluate(async () => {
    const url = "/src/shared/storage/homeworkDraftStorage.ts";
    const storage = await import(/* @vite-ignore */ url);
    const generation = localStorage.getItem("academy:auth-active-generation:v1")!;
    const key = JSON.stringify([generation, "hakwonplus", 72, 8501, 8601]);
    return (await storage.loadHomeworkDraft(key, generation)).files.map((file: { clientFileId: string }) => file.clientFileId).sort();
  });
  await Promise.all([save(page, ["a"], ["a"]), save(second, ["b"], ["b"])]);
  expect(await names()).toEqual(["a", "b"]);
  await save(page, ["b"], [], ["a"]);
  await save(second, ["a", "b", "c"], ["c"]);
  expect(await names()).toEqual(["b", "c"]);
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("academy-homework-drafts-v1");
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("drafts", "readwrite");
      const cursor = tx.objectStore("drafts").openCursor();
      cursor.onsuccess = () => { const row = cursor.result; if (row) { row.update({ ...row.value, expires: Date.now() - 1 }); row.continue(); } };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }));
  await save(second, ["b", "c", "d"], ["d"]);
  expect(await names()).toEqual(["d"]);
  await second.close();
});

test("HEIC 기기 저장이 막혀도 원본 선택을 유지하고 정상 제출한다", async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(window, "indexedDB", { get: () => { throw new DOMException("Storage disabled", "SecurityError"); } }); });
  const state = await installApi(page, 0);
  await page.goto(`${BASE}/student/submit/assignment`);
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect(page.getByRole("button", { name: "사진·동영상 여러 개 선택" })).toBeEnabled();
  await page.locator('input[type="file"]').setInputFiles({ name: "no-storage.heic", mimeType: "image/heic", buffer: homeworkHeic });
  await expect(page.getByText(/이 기기에 임시 보관하지 못했습니다/)).toBeVisible();
  await expect(page.getByRole("region", { name: "이번에 제출할 파일" })).toContainText("no-storage.heic");
  await page.getByRole("button", { name: "파일 1개 제출하기", exact: true }).click();
  await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toBeVisible();
  expect(state.getUploadAttempts()).toBe(1);
});

test("HEIC 구형 Safari의 파일 읽기·canvas 대체 경로에서도 미리보기를 연다", async ({ page }) => {
  const state = await installApi(page, 0);
  const remote = await installHomeworkHeicPreview(page);
  state.setPreviewUrl(remote.url);
  Object.assign(state.files[0], { original_filename: "legacy.heic", mime_type: "image/heic" });
  await page.route("**/vendor-heic-csp-worker.ts?worker_file**", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: "self.OffscreenCanvas = undefined; self.Blob.prototype.arrayBuffer = undefined;\n" + await response.text() });
  });
  await page.goto(`${BASE}/student/submit/assignment`);
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await applyHomeworkPreviewCsp(page);
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  await expect.poll(() => page.getByRole("img", { name: "legacy.heic 제출 파일" }).evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBe(640);
});

test("서버 저장 뒤 응답이 끊겨도 재전송 없이 성공을 확인한다", async ({ page }) => {
  const state = await installApi(page, 0);
  state.loseNextUploadResponse();
  await page.goto(`${BASE}/student/submit/assignment`);
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect(page.getByRole("button", { name: "사진·동영상 여러 개 선택" })).toBeEnabled();
  await page.locator('input[type="file"]').setInputFiles({ name: "response-lost.heic", mimeType: "image/heic", buffer: homeworkHeic });
  await page.getByRole("button", { name: "파일 1개 제출하기", exact: true }).click();
  await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "이미 제출한 파일" })).toContainText("response-lost.heic");
  expect(state.getUploadAttempts()).toBe(1);
});

test("저장 중으로 남은 파일도 제한된 재조회 뒤 같은 식별자로 복구한다", async ({ page }) => {
  test.setTimeout(90_000);
  const state = await installApi(page, 0);
  await page.goto(`${BASE}/student/submit/assignment`);
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect(page.getByRole("button", { name: "사진·동영상 여러 개 선택" })).toBeEnabled();
  await page.locator('input[type="file"]').setInputFiles({ name: "interrupted.mp4", mimeType: "video/mp4", buffer: Buffer.from("synthetic-video") });
  await page.getByRole("button", { name: "파일 1개 제출하기", exact: true }).click();
  await expect.poll(state.getUploadAttempts).toBe(1);
  await expect(page.getByRole("alert")).toContainText("1개 파일을 올리지 못했습니다");
  const saved = state.files.find((file) => file.original_filename === "interrupted.mp4")!;
  const originalClientId = saved.client_file_id;
  saved.status = "uploading";
  saved.error_message = "";
  await page.reload();
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect(page.getByRole("region", { name: "이번에 제출할 파일" })).toContainText("interrupted.mp4");
  await page.getByRole("button", { name: "파일 1개 제출하기", exact: true }).click();
  await expect(page.getByText("전송 완료 · 서버에 저장 확인 중…", { exact: true })).toBeVisible();
  await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toBeVisible({ timeout: 45_000 });
  expect(state.getUploadAttempts()).toBe(2);
  expect(state.getUploadClientIds()).toEqual([originalClientId, originalClientId]);
  expect(state.files.filter((file) => file.original_filename === "interrupted.mp4")).toHaveLength(1);
  expect(state.files.find((file) => file.client_file_id === originalClientId)?.status).toBe("uploaded");
});

test("저장 확인 중 잠시 멈춘 뒤 reload하면 이미 저장된 파일은 다시 보내지 않는다", async ({ page }) => {
  const state = await installApi(page, 1800);
  await page.goto(`${BASE}/student/submit/assignment`);
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect(page.getByRole("button", { name: "사진·동영상 여러 개 선택" })).toBeEnabled();
  await page.locator('input[type="file"]').setInputFiles({ name: "paused.heic", mimeType: "image/heic", buffer: homeworkHeic });
  await expect(page.getByText(/이 기기에 임시 보관했습니다/)).toBeVisible();
  await page.getByRole("button", { name: "파일 1개 제출하기", exact: true }).click();
  await expect.poll(state.getUploadAttempts).toBe(1);
  await page.getByRole("button", { name: "잠시 멈추기", exact: true }).click();
  await expect(page.getByRole("button", { name: "남은 파일 1개 이어서 제출" })).toBeEnabled();
  await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toHaveCount(0);
  await expect.poll(() => state.files.filter((file) => file.original_filename === "paused.heic").length).toBe(1);
  await page.reload();
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect(page.getByRole("region", { name: "이미 제출한 파일" })).toContainText("paused.heic");
  await expect(page.getByRole("region", { name: "이번에 제출할 파일" })).toHaveCount(0);
  expect(state.getUploadAttempts()).toBe(1);
});

test("학부모가 선택 자녀의 과제를 제출하고 새로고침 뒤에도 같은 파일을 확인한다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await installApi(page, 0, "parent");
  await page.goto(`${BASE}/student/submit/assignment`, { waitUntil: "domcontentloaded", timeout: 45_000 });

  await expect(page.getByText("학부모 계정은 직접 제출할 수 없습니다.")).toHaveCount(0);
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await page.waitForLoadState("networkidle");
  expect(state.getHomeworkActivityRequests()).toBe(0);
  expect(state.getActivityRequests()).toEqual([]);
  await page.locator('input[type="file"]').setInputFiles({
    name: "학부모-대리제출.png",
    mimeType: "image/png",
    buffer: Buffer.from("parent-proxy-proof"),
  });
  await page.getByRole("button", { name: "파일 1개 제출하기", exact: true }).click();
  await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toBeVisible();

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect(page.getByRole("region", { name: "이미 제출한 파일" })
    .getByText("학부모-대리제출.png", { exact: true })).toBeVisible();
  expect(state.getStudentScopedHeaders().length).toBeGreaterThan(0);
  expect(state.getStudentScopedHeaders().every((value) => value === "72")).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem("parent_selected_student_id_hakwonplus_920"))).toBe("72");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test("학생 제출 후 검토 대기 중인 과제는 학부모의 파일 추가 대상으로 남는다", async ({ page }) => {
  const state = await installApi(page, 0, "parent", {
    score: null,
    passed: null,
    achievement: null,
    submission_state: "awaiting_review",
    lecture_active: true,
    submission_media_locked: false,
  });
  await page.goto(`${BASE}/student/submit/assignment`, { waitUntil: "domcontentloaded", timeout: 45_000 });

  await expect(page.getByRole("button", { name: /도형 풀이 인증/ })).toBeVisible();
  expect(state.getStudentScopedHeaders().length).toBeGreaterThan(0);
  expect(state.getStudentScopedHeaders().every((value) => value === "72")).toBe(true);
});

test("학생이 먼저 올린 직후 학부모는 백그라운드 재조회가 끝난 최신 순서로 제출한다", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await installApi(page, 0, "parent", {}, false, 1_500);
  const studentUpload = {
    ...state.files[0],
    id: "901",
    original_filename: "학생-먼저-제출.png",
  };
  state.files.splice(0);

  await page.goto(`${BASE}/student/submit/assignment`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect(page.getByText("0/20", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "홈", exact: true }).click();
  await expect(page).toHaveURL(/\/student\/dashboard$/);
  state.files.push(studentUpload);
  await page.goBack({ waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(/\/student\/submit\/assignment$/);
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();

  const fileChooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "사진·동영상 여러 개 선택", exact: true }).click();
  const fileChooser = await fileChooserPromise;
  await fileChooser.setFiles({
    name: "학부모-이어서-제출.png",
    mimeType: "image/png",
    buffer: Buffer.from("parent-after-student-proof"),
  });
  await page.getByRole("button", { name: "파일 1개 제출하기", exact: true }).click();

  await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(state.files.map((file) => file.position)).toEqual([0, 1]);
  expect(state.getStudentScopedHeaders().length).toBeGreaterThan(0);
  expect(state.getStudentScopedHeaders().every((value) => value === "72")).toBe(true);

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  const restored = page.getByRole("region", { name: "이미 제출한 파일" });
  await expect(restored.getByText("학생-먼저-제출.png", { exact: true })).toBeVisible();
  await expect(restored.getByText("학부모-이어서-제출.png", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("parent_selected_student_id_hakwonplus_920"))).toBe("72");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test("목록 조회 직후 학생이 순서를 선점해도 학부모 파일은 한 번 재배정해 제출한다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await installApi(page, 0, "parent", {}, false, 0, [1]);
  state.files.splice(0);

  await page.goto(`${BASE}/student/submit/assignment`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "학부모-POST직전-제출.png",
    mimeType: "image/png",
    buffer: Buffer.from("parent-post-race-proof"),
  });
  await page.getByRole("button", { name: "파일 1개 제출하기", exact: true }).click();

  await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(state.getUploadAttempts()).toBe(2);
  expect(state.files.map((file) => file.position)).toEqual([0, 1]);
  expect(state.getStudentScopedHeaders().length).toBeGreaterThan(0);
  expect(state.getStudentScopedHeaders().every((value) => value === "72")).toBe(true);

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  const restored = page.getByRole("region", { name: "이미 제출한 파일" });
  await expect(restored.getByText("학생-POST직전-제출.png", { exact: true })).toBeVisible();
  await expect(restored.getByText("학부모-POST직전-제출.png", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test("재배정 직전에도 순서가 선점되면 자동 재시도는 한 번에서 멈춘다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await installApi(page, 0, "parent", {}, false, 0, [1, 2]);
  state.files.splice(0);

  await page.goto(`${BASE}/student/submit/assignment`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "학부모-유한재시도.png",
    mimeType: "image/png",
    buffer: Buffer.from("bounded-position-retry"),
  });
  await page.getByRole("button", { name: "파일 1개 제출하기", exact: true }).click();

  await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("1개 파일을 올리지 못했습니다.");
  await expect(page.getByRole("button", { name: "실패한 파일 1개 다시 제출", exact: true })).toBeEnabled();
  expect(state.getUploadAttempts()).toBe(2);
  expect(state.files.map((file) => file.position)).toEqual([0, 1]);
});

test("재응시 통과로 제출 파일이 잠긴 과제는 1차 실패 성적이어도 제출 대상에서 제외한다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await installApi(page, 450, "student", {
    passed: false,
    achievement: "FAIL",
    retake_count: 2,
    submission_media_locked: true,
  });

  const gradesResponse = page.waitForResponse(
    (response) => new URL(response.url()).pathname.endsWith("/student/grades/"),
    { timeout: 45_000 },
  );
  await page.goto(`${BASE}/student/submit/assignment`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await gradesResponse;

  await expect(page.getByRole("button", { name: /도형 풀이 인증/ })).toHaveCount(0);
  await expect(page.getByText("제출할 미완료 과제·시험이 없습니다.", { exact: true })).toBeVisible();
  expect(state.getUploadAttempts()).toBe(0);
});

test("1차 통과 뒤 최신 재응시가 불합격이면 현재 잠금 값에 따라 보완 제출을 허용한다", async ({ page }) => {
  const state = await installApi(page, 450, "student", {
    passed: true,
    achievement: "PASS",
    retake_count: 2,
    submission_media_locked: false,
  });

  await page.goto(`${BASE}/student/submit/assignment`, { waitUntil: "domcontentloaded", timeout: 45_000 });

  await expect(page.getByRole("button", { name: /도형 풀이 인증/ })).toBeVisible();
  expect(state.getUploadAttempts()).toBe(0);
});

for (const width of [1366, 390]) {
test(`${width}px 교사 완료 경합은 미제출 파일을 보관하고 재개 후 같은 ID로 저장한다`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  const state = await installApi(page, 0, "student", {}, 2);
  await page.goto(`${BASE}/student/submit/assignment`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await page.locator('input[type="file"]').setInputFiles([{
    name: "먼저-저장된-사진.png", mimeType: "image/png", buffer: Buffer.from("first-photo"),
  }, {
    name: "확인-직전-사진.heic",
    mimeType: "image/heic",
    buffer: Buffer.from("mobile-photo"),
  }]);

  await page.getByRole("button", { name: "파일 2개 제출하기", exact: true }).click();

  await expect(page.getByRole("alert")).toContainText("아직 제출하지 못한 파일은 보관했습니다.");
  await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "이번에 제출할 파일" }).getByText("확인-직전-사진.heic")).toBeVisible();
  await expect(page.getByRole("region", { name: "이미 제출한 파일" }).getByText("먼저-저장된-사진.png")).toBeVisible();
  await expect(page.getByRole("button", { name: "선생님 확인으로 제출 잠김" })).toBeDisabled();
  await page.getByRole("button", { name: "제출 가능 상태 다시 확인" }).click();
  await expect(page.getByRole("alert")).toContainText("아직 선생님 확인 상태입니다.");
  await expect(page.getByRole("button", { name: /도형 풀이 인증/ })).toHaveCount(0);
  expect(state.getUploadAttempts()).toBe(2);
  state.reopenHomework();
  await page.getByRole("button", { name: "제출 가능 상태 다시 확인" }).click();
  await page.getByRole("button", { name: "파일 1개 제출하기", exact: true }).click();
  await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toBeVisible();
  expect(state.getUploadAttempts()).toBe(3);
  expect(state.getUploadClientIds()[2]).toBe(state.getUploadClientIds()[1]);
  expect(state.files.filter((file) => file.original_filename === "먼저-저장된-사진.png")).toHaveLength(1);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect(page.getByRole("region", { name: "이미 제출한 파일" }).getByText("확인-직전-사진.heic")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test(`${width}px 저장된 제출 파일은 미리보기 실패 후 재시도와 reload로 확인한다`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  const state = await installApi(page, 0, width === 390 ? "parent" : "student");
  state.setPreviewFailure(width === 390 ? "media" : "api");
  await page.goto(`${BASE}/student/submit/assignment`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  const preview = page.getByRole("region", { name: "제출 파일 미리보기" });
  await expect(preview.getByRole("alert")).toContainText("제출된 파일은 유지됩니다.");
  expect(state.files).toHaveLength(1);
  // The shared API client bounds transient 503 retries before surfacing failure.
  const failedAttempts = state.getPreviewRequests().length;
  expect(failedAttempts).toBeGreaterThan(0);
  state.setPreviewFailure(null);
  await preview.getByRole("button", { name: "미리보기 다시 시도" }).click();
  await expect(preview.getByRole("img", { name: "기존 제출.jpg 제출 파일" })).toBeVisible();
  await expect.poll(() => preview.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await preview.getByRole("button", { name: "미리보기 닫기" }).click();
  await expect(preview).toHaveCount(0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  await expect(preview.getByRole("img", { name: "기존 제출.jpg 제출 파일" })).toBeVisible();
  expect(state.getPreviewRequests()).toHaveLength(failedAttempts + 2);
  expect(state.getPreviewRequests().every((path) => path.endsWith(`/homework/${HOMEWORK_ID}/media/801/preview/`))).toBe(true);
  if (width === 390) expect(state.getStudentScopedHeaders().every((header) => header === "72")).toBe(true);
  expect(state.getUploadAttempts()).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
}

test("390px에서 사진·동영상을 다건 선택하고 부분 실패만 재시도한 뒤 새로고침해도 유지한다", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await installApi(page);
  await page.goto(`${BASE}/student/submit/assignment`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect.poll(() => state.getHomeworkActivityRequests()).toBe(1);
  await expect.poll(() => state.getActivityRequests()).toEqual([
    "/api/v1/students/me/activity/",
    "/api/v1/students/me/activity/homework-open/",
  ]);

  await expect(page.getByText("기존 제출.jpg", { exact: true })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles([
    { name: "풀이-1.png", mimeType: "image/png", buffer: Buffer.from("image-one") },
    { name: "설명-2.mp4", mimeType: "video/mp4", buffer: Buffer.from("video-two") },
  ]);
  await expect(page.getByText("풀이-1.png", { exact: true })).toBeVisible();
  await expect(page.getByText("설명-2.mp4", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "이번에 제출할 파일" }).locator("article")).toHaveCount(2);
  await expect(page.getByText("3/20", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "파일 2개 제출하기" }).click();
  await expect(page.getByRole("button", { name: "파일별로 제출 중…" })).toBeDisabled();
  await expect(page.getByRole("alert")).toContainText("1개는 제출됐고 1개는 실패했습니다.");
  await expect(page.getByText("풀이-1.png", { exact: true })).toBeVisible();
  await expect(page.getByText("설명-2.mp4", { exact: true })).toBeVisible();
  await expect(page.getByText(/성공한 파일은 유지되며 이 파일만 다시 시도/)).toBeVisible();
  await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "실패한 파일 1개 다시 제출" })).toBeEnabled();
  expect(state.getUploadAttempts()).toBe(2);
  const [imageClientId, videoClientId] = state.getUploadClientIds();
  expect(imageClientId).toBeTruthy();
  expect(videoClientId).toBeTruthy();
  expect(imageClientId).not.toBe(videoClientId);

  await page.getByRole("button", { name: "실패한 파일 1개 다시 제출" }).click();
  await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toBeVisible();
  expect(state.getUploadAttempts()).toBe(3);
  expect(state.getUploadClientIds()).toEqual([imageClientId, videoClientId, videoClientId]);
  expect(state.files).toHaveLength(3);
  expect(new Set(state.files.filter((file) => !file.legacy).map((file) => file.client_file_id))).toHaveProperty("size", 2);

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect(page.getByText("기존 제출.jpg", { exact: true })).toBeVisible();
  await expect(page.getByText("풀이-1.png", { exact: true })).toBeVisible();
  const restoredVideo = page.getByText("설명-2.mp4", { exact: true });
  await expect(restoredVideo).toBeVisible();
  await restoredVideo.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  const mobileScreenshot = testInfo.outputPath("student-homework-media-390.png");
  await page.screenshot({ path: mobileScreenshot, fullPage: true });
  await testInfo.attach("student-homework-media-390", { path: mobileScreenshot, contentType: "image/png" });
});

test("desktop에서 정상 파일은 유지하고 빈 파일·비지원 형식은 이유를 명시한다", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  const state = await installApi(page);
  await page.goto(`${BASE}/student/submit/assignment`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await expect(page.getByRole("button", { name: "사진·동영상 여러 개 선택" })).toBeEnabled();
  await page.locator('input[type="file"]').setInputFiles([
    { name: "정상-풀이.png", mimeType: "image/png", buffer: Buffer.from("valid-photo") },
    { name: "빈-사진.png", mimeType: "image/png", buffer: Buffer.alloc(0) },
    { name: "메모.txt", mimeType: "text/plain", buffer: Buffer.from("not-media") },
  ]);

  const pending = page.getByRole("region", { name: "이번에 제출할 파일" });
  await expect(pending.getByText("정상-풀이.png", { exact: true })).toBeVisible();
  await expect(pending.getByText("빈-사진.png", { exact: true })).toHaveCount(0);
  await expect(pending.getByText("메모.txt", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("빈-사진.png: 빈 파일");
  await expect(page.getByRole("alert")).toContainText("메모.txt: 지원하지 않는 형식");
  await expect(page.getByRole("button", { name: "파일 1개 제출하기", exact: true })).toBeEnabled();

  await page.getByRole("button", { name: "파일 1개 제출하기", exact: true }).click();
  await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toBeVisible();
  expect(state.getUploadAttempts()).toBe(1);
  expect(state.files).toHaveLength(2);

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  const restored = page.getByRole("region", { name: "이미 제출한 파일" });
  await expect(restored.getByText("정상-풀이.png", { exact: true })).toBeVisible();
  await expect(restored.locator('[data-status="uploaded"]')).toHaveCount(2);
});

for (const width of [390, 1366]) {
  test(`학생이 촬영 취소·재촬영과 갤러리 선택 후 확장자 없는 HEIC까지 제출하고 다시 확인한다 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = await installApi(page, 0);
    await page.goto(`${BASE}/student/submit/assignment`);
    await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
    const pending = page.getByRole("region", { name: "이번에 제출할 파일" });
    const choose = async (camera: boolean) => {
      const opened = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: camera ? "사진 찍기" : "사진·동영상 여러 개 선택", exact: true }).click();
      const chooser = await opened;
      expect(chooser.isMultiple()).toBe(!camera);
      expect(await chooser.element().getAttribute("capture")).toBe(camera ? "environment" : null);
      const accept = (await chooser.element().getAttribute("accept"))?.split(",");
      if (camera) expect(accept).toEqual(["image/*"]);
      else expect(accept).toEqual(expect.arrayContaining(["image/*", "video/*"]));
      return chooser;
    };
    await (await choose(true)).setFiles({ name: "first-shot.png", mimeType: "image/png", buffer: RESTORE_RACE_PNG });
    await expect(pending.getByText("first-shot.png", { exact: true })).toBeVisible();
    const cancelled = await choose(true);
    // A native camera cancellation returns to the page with no new file.
    await cancelled.element().dispatchEvent("cancel", { bubbles: true });
    await expect(pending.locator("article")).toHaveCount(1);
    await (await choose(false)).setFiles(["gallery-1.png", "gallery-2.png"].map(name => ({
      name, mimeType: "image/png", buffer: RESTORE_RACE_PNG,
    })));
    await expect(pending.locator("article")).toHaveCount(3);
    await pending.locator("article").filter({ hasText: "first-shot.png" }).getByRole("button", { name: "선택 취소" }).click();
    await (await choose(true)).setFiles({ name: "camera-capture", mimeType: "image/heic", buffer: homeworkHeic });
    await expect(pending.getByText("camera-capture", { exact: true })).toBeVisible();
    expect(state.getUploadAttempts()).toBe(0);
    await page.getByRole("button", { name: "파일 3개 제출하기", exact: true }).click();
    await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toBeVisible();
    expect(state.getUploadAttempts()).toBe(3);
    await page.reload();
    await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
    const saved = page.getByRole("region", { name: "이미 제출한 파일" });
    for (const filename of ["기존 제출.jpg", "gallery-1.png", "gallery-2.png", "camera-capture"]) {
      await expect(saved.getByText(filename, { exact: true })).toBeVisible();
    }
    await expect(saved.getByText("first-shot.png", { exact: true })).toHaveCount(0);
    expect(state.getUploadAttempts()).toBe(3);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `test-results/homework-camera-recovery-${width}.png`, fullPage: true });
  });
}

test("390px에서 20초 넘는 사진 업로드도 다건 제출과 새로고침까지 완료한다", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const state = await installApi(page, 22_000);
  await page.goto(`${BASE}/student/submit/assignment`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  await page.locator('input[type="file"]').setInputFiles([
    { name: "느린-사진.png", mimeType: "image/png", buffer: Buffer.from("slow-photo") },
    { name: "다음-사진.png", mimeType: "image/png", buffer: Buffer.from("next-photo") },
  ]);
  const pending = page.getByRole("region", { name: "이번에 제출할 파일" });
  await expect(pending.getByText("느린-사진.png", { exact: true })).toBeVisible();
  await expect(pending.getByText("다음-사진.png", { exact: true })).toBeVisible();
  await expect(pending.locator("article")).toHaveCount(2);

  await page.getByRole("button", { name: "파일 2개 제출하기", exact: true }).click();
  await expect(page.getByText("선택한 파일을 모두 제출했습니다.", { exact: true })).toBeVisible({ timeout: 45_000 });
  expect(state.getUploadAttempts()).toBe(2);
  expect(state.files).toHaveLength(3);
  expect(new Set(state.getUploadClientIds())).toHaveProperty("size", 2);
  await expect(page.getByRole("alert")).toHaveCount(0);

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
  const restored = page.getByRole("region", { name: "이미 제출한 파일" });
  await expect(restored.locator('[data-status="uploaded"]')).toHaveCount(3);
  await expect(restored.getByText("느린-사진.png", { exact: true })).toBeVisible();
  await expect(restored.getByText("다음-사진.png", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

for (const width of [1366, 390]) {
  test(`학원플러스 숙제 기본 단계·파일별 재시도·다시 열기 ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const academy = { tenantCode: "hakwonplus", token: fakeJwt(), learningFeatures: true };
    const origin = await installPreviewOrigin(page, BASE, "hakwonplus.com", { token: academy.token, role: "student" });
    const state = await installApi(page, 0, "student", {
      title: "도형 풀이 인증 · 문제별 보조선과 풀이 순서를 모두 작성하기", session_title: "4차시",
    }, false, 0, [], academy);
    await page.goto(`${origin}/student/submit/assignment`, { waitUntil: "domcontentloaded" });
    await expect(page.getByText("1. 제출 대상 선택")).toBeVisible();
    const target = page.getByRole("button", { name: /도형 풀이 인증/ });
    await target.click();
    await expect(target).toHaveAttribute("aria-pressed", "true");
    await expect(target).toHaveCSS("background-image", /linear-gradient/);
    await expect(page.getByText("2. 과제 파일 준비", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /PDF 선택/ })).toBeEnabled();
    await expect(page.getByText("기존 포함 1/20", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "사진 찍기" }).locator("svg")).toHaveCount(0);
    const saved = page.getByRole("region", { name: "이미 제출한 파일" });
    await expect(saved.getByText("기존 제출.jpg")).toBeVisible();
    // Measure after the 180ms translateY entrance. During the transition Chromium
    // can subtract fractional viewport coordinates into a 43.99997px box.
    await page.locator('[data-guide="submit-file"]').evaluate(async element => {
      await Promise.all(element.getAnimations().map(animation => animation.finished));
    });
    for (const name of ["미리보기", "빼기"]) {
      const action = await saved.getByRole("button", { name, exact: true }).boundingBox();
      expect(action!.width).toBeGreaterThanOrEqual(44);
      expect(action!.height).toBeGreaterThanOrEqual(44);
    }
    await expect(page.locator('[data-guide="submit-btn"]')).toHaveCount(0);
    const [targets, media] = await Promise.all(["submit-target", "submit-file"].map(key =>
      page.locator(`[data-guide="${key}"]`).boundingBox()));
    if (width === 390) expect(targets!.y + targets!.height).toBeLessThanOrEqual(media!.y);
    else expect(targets!.x + targets!.width).toBeLessThanOrEqual(media!.x);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath(`hakwonplus-assignment-${width}.png`), animations: "disabled", fullPage: true });
    await page.locator('input[type="file"]').setInputFiles([
      { name: "풀이-1.png", mimeType: "image/png", buffer: RESTORE_RACE_PNG },
      { name: "설명-2.mp4", mimeType: "video/mp4", buffer: Buffer.from("video-two") },
    ]);
    await expect(page.getByText(/아직 제출 전이에요/)).toBeVisible();
    await page.getByRole("button", { name: "파일 2개 제출하기" }).click();
    await page.getByRole("button", { name: "제출한 파일 보기" }).click();
    await expect(saved).toBeFocused();
    await expect(saved.getByText("풀이-1.png")).toHaveCount(1);
    await page.getByRole("button", { name: "실패한 파일 1개 다시 제출" }).click();
    await expect(page.getByText("선택한 파일을 모두 제출했습니다.")).toBeVisible();
    const [first, second] = state.getUploadClientIds();
    expect(state.getUploadClientIds()).toEqual([first, second, second]);
    await page.reload({ waitUntil: "domcontentloaded" });
    await target.click();
    await expect(saved.getByText("풀이-1.png")).toHaveCount(1);
    await expect(saved.getByText("설명-2.mp4")).toHaveCount(1);
  });

  test(`정성원영어 숙제 선택·일부 실패·재시도·재접속 ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const academy = { tenantCode: "jeongseongwon-lab", token: fakeJwt("jeongseongwon-lab") };
    const origin = await installPreviewOrigin(page, BASE, undefined, { token: academy.token, role: "student" });
    const state = await installApi(page, 50, "student", {
      title: "Unit 4 · 본문 해석과 어법 문제 풀이", lecture_title: "고2 영어 독해 심화반", session_title: "4차시",
    }, false, 0, [], academy);
    const capture = async (name: string) => {
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: info.outputPath(`assignment-${name}-${width}.png`), animations: "disabled", fullPage: true });
    };
    await page.goto(`${origin}/student/submit/assignment`, { waitUntil: "domcontentloaded" });
    const target = page.getByRole("button", { name: /Unit 4/ });
    await expect(target).toBeVisible();
    await capture("list");
    await target.click();
    const saved = page.getByRole("region", { name: "이미 제출한 파일" });
    await expect(saved.getByText("기존 제출.jpg")).toBeVisible();
    const pick = page.getByRole("button", { name: /사진·동영상 여러 개 선택/ });
    await expect(pick).toBeEnabled();
    await expect(target).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "새 파일을 선택해 주세요" })).toHaveCount(0);
    const camera = page.getByRole("button", { name: "사진 찍기", exact: true });
    await camera.hover();
    await expect.poll(async () => {
      const [ink, paper] = await camera.evaluate(el => {
        const style = getComputedStyle(el);
        return [style.color, style.backgroundColor];
      });
      return contrast(toHex(ink), toHex(paper));
    }).toBeGreaterThanOrEqual(4.5);
    await capture("ready");
    const sheet = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 300;
      canvas.height = 380;
      const pen = canvas.getContext("2d")!;
      pen.fillStyle = "#fbf8f0";
      pen.fillRect(0, 0, 300, 380);
      pen.fillStyle = "#26425d";
      pen.font = "bold 24px sans-serif";
      pen.fillText("UNIT 04", 24, 52);
      pen.font = "18px sans-serif";
      for (const [n, word] of ["compare", "translate", "return", "prepare", "complete"].entries()) {
        pen.fillText((n + 1) + ".  " + word, 28, 105 + 52 * n);
        pen.fillRect(24, 118 + 52 * n, 252, 1);
      }
      return canvas.toDataURL().split(",")[1];
    });
    const chooser = page.waitForEvent("filechooser");
    await pick.click();
    await (await chooser).setFiles([
      { name: "본문-01.png", mimeType: "image/png", buffer: Buffer.from(sheet, "base64") },
      { name: "풀이-02.mp4", mimeType: "video/mp4", buffer: Buffer.from("video-two") },
    ]);
    const submit = page.getByRole("button", { name: "파일 2개 제출하기" });
    await expect(submit).toBeEnabled();
    await expect(page.getByText(/아직 제출 전이에요/)).toBeVisible();
    const pending = page.getByRole("region", { name: "이번에 제출할 파일" });
    const tabBar = page.getByRole("navigation", { name: "하단 메뉴" });
    const assertSubmissionVisible = async () => {
      const action = page.locator('[data-guide="submit-btn"]');
      await expect(action).toBeInViewport({ ratio: 1 });
      const box = (await action.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.y + box.height).toBeLessThanOrEqual((await tabBar.boundingBox())!.y);
      expect((await pending.boundingBox())!.width).toBeGreaterThanOrEqual(320);
    };
    await expect(pending.getByRole("button", { name: "미리보기 재시도" })).toBeVisible();
    await assertSubmissionVisible();
    if (width === 390) {
      const cta = (await submit.boundingBox())!;
      expect((await tabBar.boundingBox())!.y - cta.y - cta.height).toBeLessThan(30);
    }
    const previewRetry = pending.getByRole("button", { name: "미리보기 재시도" });
    const aboveBar = async () => {
      const preview = (await previewRetry.boundingBox())!;
      return preview.y + preview.height <= (await page.locator('[data-guide="submit-btn"]').boundingBox())!.y - 8;
    };
    await expect.poll(aboveBar).toBe(true);
    await capture("files");
    await submit.click();
    const retry = page.getByRole("button", { name: "실패한 파일 1개 다시 제출" });
    await expect(retry).toBeEnabled();
    await expect(saved.getByText("본문-01.png")).toBeVisible();
    await expect(pending).not.toContainText("본문-01.png");
    await expect(page.getByRole("alert").filter({ hasText: "1개는 제출됐고 1개는 실패" })).toBeInViewport();
    await assertSubmissionVisible();
    await expect.poll(aboveBar).toBe(true);
    await capture("retry");
    await page.getByRole("button", { name: "제출한 파일 보기" }).click();
    await expect(saved).toBeFocused();
    await expect(saved.getByText("본문-01.png")).toBeInViewport();
    await retry.click();
    await expect(page.getByText("선택한 파일을 모두 제출했습니다.")).toBeVisible();
    await expect(saved.getByText("풀이-02.mp4")).toBeVisible();
    await capture("complete");
    expect(state.getUploadAttempts()).toBe(3);
    await page.reload({ waitUntil: "domcontentloaded" });
    await target.click();
    await expect(saved.getByText("본문-01.png")).toHaveCount(1);
    await expect(saved.getByText("풀이-02.mp4")).toHaveCount(1);
    await expect(page.getByRole("region", { name: "이번에 제출할 파일" })).toHaveCount(0);
  });
}

test("정성원영어 홈 지정 과제·다른 항목 선택·임시 파일 구분 (390px)", async ({ page }, info) => {
  const academy = { tenantCode: "jeongseongwon-lab", token: fakeJwt("jeongseongwon-lab") };
  const origin = await installPreviewOrigin(page, BASE, undefined, { token: academy.token, role: "student" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem("hakwonplus:student-theme-mode", "dark"));
  await installApi(page, 0, "student", {}, false, 0, [], academy);
  await page.route("**/api/v1/student/sessions/8701/", route => route.fulfill({ json: { id: 8701, title: "영어 4차시", exam_ids: [] } }));
  const base = { session_id: 8701, enrollment_id: ENROLLMENT_ID, passed: false, achievement: "NOT_SUBMITTED", lecture_title: "영어" };
  await page.route("**/api/v1/student/grades/**", route => route.request().method() === "OPTIONS" ? route.fulfill({ status: 204 }) : route.fulfill({ json: {
    exams: [], homeworks: [
      { ...base, homework_id: HOMEWORK_ID, title: "영어 독해 본문 해석 및 필수 어휘 정리와 예문 작성하기" },
      { ...base, homework_id: 8502, title: "추가 어법 연습" },
    ],
  } }));
  await page.route("**/api/v1/submissions/submissions/homework/8502/media/**", route => route.fulfill({ json: { files: [] } }));
  await page.goto(`${origin}/student/submit/assignment?sessionId=8701&homeworkId=8501`, { waitUntil: "domcontentloaded" });
  const first = page.getByRole("button", { name: /영어 독해 본문/ });
  await expect(page.locator("[data-jsw-student]")).toHaveAttribute("data-student-dark", "true");
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("기존 제출.jpg")).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({ name: "독해.png", mimeType: "image/png", buffer: RESTORE_RACE_PNG });
  await expect(page.getByText(/아직 제출 전이에요/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("assignment-dark-390.png"), animations: "disabled" });
  const toggle = page.getByRole("button", { name: "다른 항목 보기" });
  await toggle.click();
  const other = page.getByRole("button", { name: /추가 어법/ });
  await other.focus();
  await page.keyboard.press("Enter");
  await expect(other).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("독해.png")).toHaveCount(0);
  await expect(page.getByText("기존 제출.jpg")).toHaveCount(0);
  await toggle.click();
  await first.click();
  await expect(page.getByText("독해.png")).toBeVisible();
  await page.getByRole("button", { name: "선택 취소" }).click();
  await expect(page.locator('[data-guide="submit-btn"]')).toHaveCount(0);
});

for (const viewer of ["student", "parent"] as const) {
  test(`정성원영어 외부 학원 학생·정성원 학부모의 원래 제출 화면 유지 (${viewer})`, async ({ page }) => {
    const tenantCode = viewer === "student" ? "hakwonplus" : "jeongseongwon-lab";
    const academy = { tenantCode, token: fakeJwt(tenantCode), legacyMedia: true };
    const origin = await installPreviewOrigin(page, BASE, viewer === "student" ? "hakwonplus.com" : undefined, { token: academy.token, role: "student" });
    await installApi(page, 0, viewer, {}, false, 0, [], academy);
    await page.goto(`${origin}/student/submit/assignment`, { waitUntil: "domcontentloaded" });
    await expect(page.getByText("1. 제출 대상 선택")).toBeVisible();
    await page.getByRole("button", { name: /도형 풀이 인증/ }).click();
    await expect(page.getByText("기존 제출.jpg", { exact: true })).toBeVisible();
    await expect(page.getByText("2. 사진·동영상 준비")).toBeVisible();
    await expect(page.getByRole("button", { name: /PDF 선택/ })).toHaveCount(0);
    await expect(page.locator('[data-guide="submit-btn"]')).toBeDisabled();
  });
}
