import { openAssessmentWorkAction } from "../helpers/openAssessmentWorkAction";
import type { Page, Route } from "@playwright/test";
import { readFileSync } from "node:fs";

import { expect, test } from "../fixtures/strictTest";
import { acknowledgeInitialAccountPromptsIfVisible } from "../helpers/firstLoginGuide";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { applyHomeworkPreviewCsp, installHomeworkHeicPreview } from "../helpers/homeworkHeicFixture";
import { waitForRenderSettled } from "../helpers/wait";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const LECTURE_ID = 8801;
const SESSION_ID = 8802;
const HOMEWORK_ID = 8803;

test.use({ serviceWorkers: "block" });

function fakeJwt(): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 3600,
    tenant_code: "hakwonplus",
    user_id: 12,
  })}.sig`;
}

type ReviewMockOptions = {
  resultMode?: "SCORE" | "COMPLETION";
  resultScores?: Array<number | null>;
  resultTitles?: { lecture: string; session: string; homework: string };
  resultNames?: string[];
  workbook?: boolean;
  olderSubmission?: boolean;
  reviewImagesOnly?: boolean;
  reviewPdf?: boolean;
  scoreLocked?: boolean;
  failFirstReview?: boolean;
  failFirstImage?: boolean;
  heic?: boolean;
};

async function installApi(page: Page, submissionStatus = "submitted", newAssistant = false, options: ReviewMockOptions = {}) {
  const heicPreview = options.heic ? await installHomeworkHeicPreview(page) : null;
  const olderSubmission = options.olderSubmission ?? false;
  test.skip(
    !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE),
    "과제 파일 검수 route-mock 검증은 로컬 dev 서버 전용",
  );
  await installTenantOneInitScript(page);
  const token = fakeJwt();
  let firstLoginGuideRequired = newAssistant;
  let reviewed = false;
  let reviewUpdatedAt: string | null = null;
  let scoreLocked = options.scoreLocked ?? false;
  let reviewPosts = 0;
  let lastReviewPayload: Record<string, unknown> | null = null;
  let imagePreviews = 0;
  let mediaFingerprint = "a".repeat(64);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, token);

  const session = {
    id: SESSION_ID,
    lecture: LECTURE_ID,
    title: options.resultTitles?.session ?? "3차시",
    display_label: "3차시",
    order: 3,
    regular_order: 3,
    session_type: "REGULAR",
    date: "2026-08-23",
    section: null,
  };
  const homework = {
    id: HOMEWORK_ID,
    session: SESSION_ID,
    session_id: SESSION_ID,
    homework_type: "regular",
    title: options.resultTitles?.homework ?? "도형 풀이 인증",
    grade_scale: null,
    grading_mode: options.resultMode ?? "SCORE",
    max_score: options.resultMode === "COMPLETION" ? 1 : 100,
    cutline_mode: "PERCENT",
    cutline_value: 80,
    round_unit_percent: 5,
    effective_cutline_mode: options.resultMode === "COMPLETION" ? "COUNT" : "PERCENT",
    effective_cutline_value: options.resultMode === "COMPLETION" ? 1 : 80,
    effective_round_unit_percent: 5,
    uses_session_cutline_default: false,
    source_status: options.workbook ? "ready" : "none",
    meta: {},
    created_at: "2026-08-23T00:00:00Z",
    updated_at: "2026-08-23T00:00:00Z",
  };

  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const json = (value: unknown, status = 200) => route.fulfill({ status, json: value });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/core/program/") {
      return json({ tenantCode: "hakwonplus", isPlatformAdmin: true, display_name: "학원플러스", feature_flags: {}, is_active: true });
    }
    if (path === "/core/me/") {
      return json({ id: 12, username: "teacher", name: "김선생", is_staff: true, is_superuser: false, tenantRole: newAssistant ? "staff" : "teacher", must_change_password: false, first_login_guide_required: firstLoginGuideRequired });
    }
    if (path === "/core/me/first-login-guide/complete/" && request.method() === "POST") {
      firstLoginGuideRequired = false;
      return json({ ok: true });
    }
    if (path === `/lectures/lectures/${LECTURE_ID}/`) {
      return json({ id: LECTURE_ID, title: options.resultTitles?.lecture ?? "고1 수학", name: "김선생", subject: "수학", is_active: true });
    }
    if (path === "/lectures/lectures/") return json([{ id: LECTURE_ID, title: options.resultTitles?.lecture ?? "고1 수학", is_active: true }]);
    if (path === "/lectures/sessions/") return json([session]);
    if (path === `/lectures/sessions/${SESSION_ID}/`) return json(session);
    if (path === `/lectures/sessions/${SESSION_ID}/schedules/` && request.method() === "GET") {
      return json({
        version: `homework-review-session-${SESSION_ID}-unconfigured`,
        schedules: [], roster: [], unassigned_enrollment_ids: [],
      });
    }
    if (path === "/lectures/sections/") return json([]);
    if (path === "/homeworks/") return json({ count: 1, results: [homework] });
    if (path === `/homeworks/${HOMEWORK_ID}/`) return json(homework);
    if (path === "/homework/assignments/") return json({ items: [] });
    if (path === `/results/admin/sessions/${SESSION_ID}/scores/`) {
      if (options.resultMode) return json({ meta: { exams: [], homeworks: [] }, rows: (options.resultScores ?? []).map((score, index) => ({
        enrollment_id: 9902 + index, student_id: 9950 + index, student_name: options.resultNames?.[index] ?? `결과학생${index + 1}`,
        lecture_title: options.resultTitles?.lecture,
        homeworks: [{ homework_id: HOMEWORK_ID, block: { score, max_score: options.resultMode === "COMPLETION" ? 1 : 100,
          passed: score == null ? null : score >= (options.resultMode === "COMPLETION" ? 1 : 80),
          clinic_required: score != null && score < (options.resultMode === "COMPLETION" ? 1 : 80),
          meta: { status: score == null && index === 3 ? "NOT_SUBMITTED" : null } } }], exams: [],
      })) });
      return json({
        meta: { exams: [], homeworks: [] },
        rows: [{ enrollment_id: 9902, student_name: "김하늘", exams: [], homeworks: scoreLocked ? [{ homework_id: HOMEWORK_ID, attempt_count: 1, block: { score: 0 } }] : [], updated_at: "2026-08-23T03:20:00Z" }],
      });
    }
    if (path === `/results/admin/sessions/${SESSION_ID}/score-correction/` && request.method() === "PATCH") {
      reviewPosts += 1;
      lastReviewPayload = request.postDataJSON() as Record<string, unknown>;
      if (options.failFirstReview && reviewPosts === 1) {
        reviewUpdatedAt = "2026-08-23T03:25:00Z";
        return json({ detail: "다른 화면에서 판정이 변경되었습니다. 새로고침 후 다시 확인해 주세요.", code: "ASSESSMENT_CORRECTION_CONFLICT" }, 409);
      }
      if (lastReviewPayload.expected_updated_at !== reviewUpdatedAt) {
        return json({ detail: "판정 시각이 맞지 않습니다." }, 409);
      }
      reviewed = lastReviewPayload.completed === true;
      reviewUpdatedAt = reviewPosts === 1 ? "2026-08-23T03:30:00Z" : "2026-08-23T03:35:00Z";
      return json({ correction_status: reviewed ? "completed" : "pending", correction_updated_at: reviewUpdatedAt });
    }
    if (path === `/submissions/submissions/homework/${HOMEWORK_ID}/`) {
      const submission = {
        id: 9901,
        enrollment_id: 9902,
        student_id: 9903,
        student_name: "김하늘",
        profile_photo_url: null,
        status: submissionStatus,
        source: "homework_media",
        file_type: "image/jpeg",
        file_size: 1800,
        lecture_title: "고1 수학",
        lecture_color: "#2563eb",
        lecture_chip_label: "수",
        name_highlight_clinic_target: false,
        teacher_reviewed: reviewed,
        teacher_review_source: reviewed ? "manual" : null,
        teacher_review_note: reviewed ? "제출 파일 직접 확인" : "",
        teacher_reviewed_at: reviewed ? "2026-08-23T03:30:00Z" : null,
        teacher_review_updated_at: reviewUpdatedAt,
        media_set_fingerprint: mediaFingerprint,
        created_at: "2026-08-23T03:20:00Z",
        files: [
          {
            id: "9911",
            legacy: false,
            position: 0,
            original_filename: options.heic ? "phone.heic" : "풀이 앞면.jpg",
            media_kind: "image",
            mime_type: options.heic ? "image/heic" : "image/jpeg",
            file_size: 1800,
            status: "uploaded",
            error_message: "",
            uploaded_at: "2026-08-23T03:20:02Z",
            failed_at: null,
            removed_at: null,
            created_at: "2026-08-23T03:20:00Z",
          },
          {
            id: "9912",
            legacy: options.reviewPdf ?? false,
            position: 1,
            original_filename: options.reviewPdf ? "풀이 자료.pdf" : options.reviewImagesOnly ? "풀이 뒷면.jpg" : "풀이 설명.mp4",
            media_kind: options.reviewImagesOnly || options.reviewPdf ? "image" : "video",
            mime_type: options.reviewPdf ? "application/pdf" : options.reviewImagesOnly ? "image/jpeg" : "video/mp4",
            file_size: 3500000,
            status: "uploaded",
            error_message: "",
            uploaded_at: "2026-08-23T03:20:10Z",
            failed_at: null,
            removed_at: null,
            created_at: "2026-08-23T03:20:03Z",
          },
          {
            id: "9913",
            legacy: false,
            position: 2,
            original_filename: "흐린 사진.png",
            media_kind: "image",
            mime_type: "image/png",
            file_size: 900,
            status: "failed",
            error_message: "파일 저장 실패",
            uploaded_at: null,
            failed_at: "2026-08-23T03:20:12Z",
            removed_at: null,
            created_at: "2026-08-23T03:20:11Z",
          },
        ],
      };
      if (!olderSubmission) return json([submission]);
      const pageNumber = Number(url.searchParams.get("page") || 1);
      return json({
        count: 201,
        next: pageNumber === 1 ? `${url.origin}${url.pathname}?page=2&page_size=200` : null,
        previous: pageNumber === 2 ? `${url.origin}${url.pathname}?page=1&page_size=200` : null,
        results: pageNumber === 1 ? Array.from({ length: 200 }, (_, index) => ({
          ...submission,
          id: 20_000 - index,
          enrollment_id: 30_000 + index,
          student_id: 40_000 + index,
          student_name: `최근 제출 ${index + 1}`,
          files: [],
        })) : [submission],
      });
    }
    if (path === `/submissions/submissions/homework/${HOMEWORK_ID}/media/9911/preview/`) {
      imagePreviews += 1;
      const svg = encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#eef2ff"/><text x="400" y="300" text-anchor="middle" font-size="38">homework preview</text></svg>');
      return json({
        url: options.failFirstImage && imagePreviews === 1 ? "data:image/png;base64,invalid" : heicPreview?.url ?? `data:image/svg+xml,${svg}`,
        media_kind: "image",
        mime_type: "image/jpeg",
        original_filename: "풀이 앞면.jpg",
        expires_in: 600,
      });
    }
    if (path === `/submissions/submissions/homework/${HOMEWORK_ID}/media/9912/preview/` && options.reviewImagesOnly) {
      const svg = encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#dcfce7"/></svg>');
      return json({ url: `data:image/svg+xml,${svg}`, media_kind: "image", mime_type: "image/jpeg", original_filename: "풀이 뒷면.jpg", expires_in: 600 });
    }
    if (path === `/submissions/submissions/homework/${HOMEWORK_ID}/media/9912/preview/` && options.reviewPdf) {
      return json({ url: `${BASE}/__homework_pdf_fixture.pdf`, media_kind: "image", mime_type: "application/pdf", original_filename: "풀이 자료.pdf", expires_in: 600 });
    }
    if (path === "/enrollments/" || path === "/enrollments/session-enrollments/") return json([]);
    if (path === "/staffs/currently-working/") return json([]);
    return json({ count: 0, results: [] });
  });
  return {
    reviewPosts: () => reviewPosts,
    imagePreviews: () => imagePreviews,
    changeMediaFingerprint: () => { mediaFingerprint = "b".repeat(64); },
    lastReviewPayload: () => lastReviewPayload,
    setScoreLocked: (value: boolean) => { scoreLocked = value; },
  };
}

async function openSubmissionReview(page: Page) {
  await page.goto(
    `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/assignments?assessment=homework%3A${HOMEWORK_ID}`,
    { waitUntil: "domcontentloaded", timeout: 90_000 },
  );
  await expect(page.getByRole("heading", { name: "도형 풀이 인증", exact: true })).toBeVisible({ timeout: 30_000 });
  await openAssessmentWorkAction(page, "submissions", "submissions");
  await expect(page.getByRole("heading", { name: "과제 제출 검수" })).toBeVisible({ timeout: 30_000 });
}

for (const width of [1366, 390]) {
  test(`${width}px 영상 메타데이터만으로 확인 처리하지 않고 호환 영상의 실제 프레임 뒤 검수한다`, async ({ page }) => {
    const api = await installApi(page);
    await page.setViewportSize({ width, height: 900 });
    const original = readFileSync(new URL("../fixtures/files/homework-audio-only.mp4", import.meta.url));
    const compatible = readFileSync(new URL("../fixtures/files/homework-video.mp4", import.meta.url));
    let prepared = false;
    let ready = false;
    let preparePosts = 0;
    await page.route("**/media/9912/preview/", (route) => route.fulfill({ json: { url: `${BASE}/__homework_audio.mp4`, media_kind: "video", mime_type: "video/mp4" } }));
    await page.route(`${BASE}/__homework_audio.mp4`, (route) => route.fulfill({ body: original, contentType: "video/mp4" }));
    await page.route(`${BASE}/__homework_compatible.mp4`, (route) => route.fulfill({ body: compatible, contentType: "video/mp4" }));
    await page.route("**/media/9912/preview/compatible/", (route) => {
      if (route.request().method() === "POST") { prepared = true; preparePosts += 1; }
      return route.fulfill({ json: { status: ready ? "ready" : prepared ? "queued" : "not_requested", ...(ready ? { url: `${BASE}/__homework_compatible.mp4` } : {}) } });
    });
    await openSubmissionReview(page);
    await page.locator('[class*="fileRow"]').filter({ hasText: "풀이 앞면.jpg" }).getByRole("button", { name: "미리보기" }).click();
    await expect(page.getByRole("dialog").getByRole("img", { name: /과제 제출 미리보기/ })).toBeVisible();
    await page.getByRole("button", { name: "닫기", exact: true }).click();
    await page.locator('[class*="fileRow"]').filter({ hasText: "풀이 설명.mp4" }).getByRole("button", { name: "미리보기" }).click();
    await expect(page.getByRole("dialog").getByRole("status")).toContainText("이 기기에서 재생할 영상을 준비");
    await expect.poll(() => preparePosts).toBe(1);
    await page.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(page.getByText("제출 파일 1/2개를 열었습니다.")).toBeVisible();
    await expect(page.getByRole("button", { name: "직접 확인 완료" })).toBeDisabled();
    ready = true;
    await page.locator('[class*="fileRow"]').filter({ hasText: "풀이 설명.mp4" }).getByRole("button", { name: "미리보기" }).click();
    const video = page.getByRole("dialog").locator("video");
    await expect.poll(() => video.evaluate((element) => (element as HTMLVideoElement).videoWidth)).toBe(256);
    await video.evaluate(async (element) => { const player = element as HTMLVideoElement; player.muted = true; await player.play(); });
    await expect.poll(() => video.evaluate((element) => (element as HTMLVideoElement).currentTime)).toBeGreaterThan(0);
    await page.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(page.getByText("제출 파일 2/2개를 열었습니다.")).toBeVisible();
    await page.getByRole("button", { name: "직접 확인 완료" }).click();
    await page.getByRole("button", { name: "확인 완료", exact: true }).click();
    await expect(page.getByRole("button", { name: "확인 완료 취소" })).toBeEnabled();
    expect(api.reviewPosts()).toBe(1);
    expect(preparePosts).toBe(1);
    await page.reload();
    await openAssessmentWorkAction(page, "submissions", "submissions");
    await expect(page.getByRole("button", { name: "확인 완료 취소" })).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

for (const width of [1366, 390]) {
  test(`${width}px HEIC가 섞인 기존 제출도 모든 파일을 열고 검수를 완료한다`, async ({ page }) => {
    const api = await installApi(page, "submitted", false, { heic: true, reviewImagesOnly: true });
    await page.setViewportSize({ width, height: 900 });
    if (width === 390) await page.emulateMedia({ reducedMotion: "reduce" });
    await openSubmissionReview(page);
    await applyHomeworkPreviewCsp(page);
    for (const filename of ["phone.heic", "풀이 뒷면.jpg"]) {
      const preview = page.locator('[class*="fileRow"]').filter({ hasText: filename }).getByRole("button", { name: "미리보기" });
      await preview.click();
      const dialog = page.getByRole("dialog").filter({ hasText: filename });
      const image = dialog.getByRole("img", { name: /과제 제출 미리보기/ });
      await expect.poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(filename === "phone.heic" ? 640 : 800);
      await dialog.getByRole("button", { name: "닫기", exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(preview).toBeFocused();
    }
    await expect(page.getByText("제출 파일 2/2개를 열었습니다.")).toBeVisible();
    await page.getByRole("button", { name: "직접 확인 완료" }).click();
    await page.getByRole("button", { name: "확인 완료", exact: true }).click();
    await expect(page.getByRole("button", { name: "확인 완료 취소" })).toBeEnabled();
    expect(api.reviewPosts()).toBe(1);
    await page.reload();
    await openAssessmentWorkAction(page, "submissions", "submissions");
    await expect(page.getByRole("button", { name: "확인 완료 취소" })).toBeEnabled();
  });
}

test("관리자가 200건 뒤의 과제 파일을 PC와 모바일에서 열고 새로고침한다", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1366, height: 900 });
  await installApi(page, "submitted", false, { olderSubmission: true });
  await openSubmissionReview(page);
  await expect(page.getByText("제출 학생").locator("..")).toContainText("201");
  const imageRow = page.locator('[class*="fileRow"]').filter({ hasText: "풀이 앞면.jpg" });
  await imageRow.getByRole("button", { name: "미리보기" }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "풀이 앞면.jpg" });
  await expect(dialog.getByRole("img", { name: /과제 제출 미리보기/ })).toBeVisible();
  await dialog.getByRole("button", { name: "닫기" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await openAssessmentWorkAction(page, "submissions", "submissions");
  await expect(page.getByText("제출 학생").locator("..")).toContainText("201");
  await imageRow.getByRole("button", { name: "미리보기" }).click();
  await expect(dialog.getByRole("img", { name: /과제 제출 미리보기/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test("선생님이 학생별 제출 묶음에서 사진·동영상·오류를 파일별로 검수하고 미리본다", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 980 });
  await installApi(page);
  await openSubmissionReview(page);

  await expect(page.getByText("제출 학생").locator("..")).toContainText("1");
  await expect(page.getByText("전체 파일").locator("..")).toContainText("3");
  await expect(page.getByText("검수 가능").first().locator("..")).toContainText("2");
  await expect(page.getByText("업로드 오류").locator("..")).toContainText("1");
  await expect(page.getByText("풀이 앞면.jpg", { exact: true })).toBeVisible();
  await expect(page.getByText("풀이 설명.mp4", { exact: true })).toBeVisible();
  await expect(page.getByText("파일 저장 실패", { exact: true })).toBeVisible();

  const imageRow = page.locator('[class*="fileRow"]').filter({ hasText: "풀이 앞면.jpg" });
  await imageRow.getByRole("button", { name: "미리보기" }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "풀이 앞면.jpg" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("img", { name: /과제 제출 미리보기/ })).toBeVisible();
  await dialog.getByRole("button", { name: "닫기" }).click();

  const failedRow = page.locator('[class*="fileRow"]').filter({ hasText: "흐린 사진.png" });
  await expect(failedRow.getByRole("button", { name: "미리보기" })).toBeDisabled();
  const desktopScreenshot = testInfo.outputPath("teacher-homework-media-desktop.png");
  await page.screenshot({ path: desktopScreenshot, fullPage: true });
  await testInfo.attach("teacher-homework-media-desktop", { path: desktopScreenshot, contentType: "image/png" });

  await page.setViewportSize({ width: 390, height: 844 });
  await openAssessmentWorkAction(page, "submissions", "submissions");
  const mobileVideo = page.getByText("풀이 설명.mp4", { exact: true });
  await expect(mobileVideo).toBeVisible();
  await mobileVideo.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  const mobileScreenshot = testInfo.outputPath("teacher-homework-media-390.png");
  await page.screenshot({ path: mobileScreenshot, fullPage: true });
  await testInfo.attach("teacher-homework-media-390", { path: mobileScreenshot, contentType: "image/png" });
});

test("관리자 PC에서 모든 제출 파일 확인 후 저장·새로고침·취소하고 0점 기록 시 잠근다", async ({ page }) => {
  const api = await installApi(page, "submitted", false, { reviewImagesOnly: true });
  await openSubmissionReview(page);

  const complete = page.getByRole("button", { name: "직접 확인 완료" });
  await expect(page.locator('[aria-label="제출 요약"] > div').filter({ hasText: "확인 대기" })).toContainText("1");
  await expect(complete).toBeDisabled();
  for (const filename of ["풀이 앞면.jpg", "풀이 뒷면.jpg"]) {
    await page.locator('[class*="fileRow"]').filter({ hasText: filename }).getByRole("button", { name: "미리보기" }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: filename });
    await expect(dialog.getByRole("img", { name: /과제 제출 미리보기/ })).toBeVisible();
    await dialog.getByRole("button", { name: "닫기" }).click();
  }
  await expect(page.getByText("제출 파일 2/2개를 열었습니다.")).toBeVisible();
  await expect(complete).toBeEnabled();
  await complete.click();
  await page.getByRole("button", { name: "확인 완료", exact: true }).click();
  await expect(page.locator('[aria-label="제출 요약"] > div').filter({ hasText: "확인 완료" })).toContainText("1");
  expect(api.reviewPosts()).toBe(1);
  expect(api.lastReviewPayload()).toMatchObject({
    enrollment_id: 9902, source_type: "homework", source_id: HOMEWORK_ID,
    completed: true, expected_updated_at: null, expected_media_set_fingerprint: "a".repeat(64),
  });

  await page.reload({ waitUntil: "domcontentloaded" });
  await openAssessmentWorkAction(page, "submissions", "submissions");
  const cancel = page.getByRole("button", { name: "확인 완료 취소" });
  await expect(cancel).toBeEnabled();
  await cancel.click();
  await page.getByRole("button", { name: "확인 취소", exact: true }).click();
  await expect(page.locator('[aria-label="제출 요약"] > div').filter({ hasText: "확인 대기" })).toContainText("1");
  expect(api.reviewPosts()).toBe(2);
  expect(api.lastReviewPayload()).toMatchObject({ completed: false, expected_updated_at: "2026-08-23T03:30:00Z" });

  api.setScoreLocked(true);
  await page.getByRole("button", { name: "새로고침" }).click();
  await expect(page.getByText("점수가 입력되어 성적 화면에서 결과를 관리합니다.")).toBeVisible();
  await expect(page.getByRole("button", { name: "직접 확인 완료" })).toHaveCount(0);
  expect(api.reviewPosts()).toBe(2);
});

test("파일 주소 조회 성공 뒤 이미지 로드가 실패해도 재발급 후 검수를 완료한다", async ({ page }) => {
  const api = await installApi(page, "submitted", false, { reviewImagesOnly: true, failFirstImage: true });
  await openSubmissionReview(page);
  await page.locator('[class*="fileRow"]').filter({ hasText: "풀이 앞면.jpg" }).getByRole("button", { name: "미리보기" }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "풀이 앞면.jpg" });
  await expect(dialog.getByRole("alert")).toContainText("파일을 불러오지 못했습니다");
  await dialog.getByRole("button", { name: "다시 시도" }).click();
  const image = dialog.getByRole("img", { name: /과제 제출 미리보기/ });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  expect(api.imagePreviews()).toBe(2);
  await dialog.getByRole("button", { name: "닫기" }).click();
  await expect(page.getByText("제출 파일 1/2개를 열었습니다.")).toBeVisible();
  await expect(page.getByRole("button", { name: "직접 확인 완료" })).toBeDisabled();
  expect(api.reviewPosts()).toBe(0);
  await page.locator('[class*="fileRow"]').filter({ hasText: "풀이 뒷면.jpg" }).getByRole("button", { name: "미리보기" }).click();
  await expect(page.getByRole("dialog").getByRole("img", { name: /과제 제출 미리보기/ })).toBeVisible();
  await page.getByRole("button", { name: "닫기" }).click();
  await page.getByRole("button", { name: "직접 확인 완료" }).click();
  await page.getByRole("button", { name: "확인 완료", exact: true }).click();
  await expect(page.getByRole("button", { name: "확인 완료 취소" })).toBeEnabled();
  expect(api.reviewPosts()).toBe(1);
});

test("제출 파일 구성이 바뀌면 이전 열람 기록을 재사용하지 않고 다시 확인한다", async ({ page }) => {
  const api = await installApi(page, "submitted", false, { reviewImagesOnly: true });
  await openSubmissionReview(page);
  const viewFiles = async () => {
    for (const filename of ["풀이 앞면.jpg", "풀이 뒷면.jpg"]) {
      await page.locator('[class*="fileRow"]').filter({ hasText: filename }).getByRole("button", { name: "미리보기" }).click();
      const image = page.getByRole("dialog").getByRole("img", { name: /과제 제출 미리보기/ });
      await expect.poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      await page.getByRole("button", { name: "닫기" }).click();
    }
  };
  await viewFiles();
  await expect(page.getByRole("button", { name: "직접 확인 완료" })).toBeEnabled();
  api.changeMediaFingerprint();
  await page.getByRole("button", { name: "새로고침" }).click();
  await expect(page.getByText("제출 파일 0/2개를 열었습니다.")).toBeVisible();
  await expect(page.getByRole("button", { name: "직접 확인 완료" })).toBeDisabled();
  expect(api.reviewPosts()).toBe(0);
  await viewFiles();
  await page.getByRole("button", { name: "직접 확인 완료" }).click();
  await page.getByRole("button", { name: "확인 완료", exact: true }).click();
  await expect(page.getByRole("button", { name: "확인 완료 취소" })).toBeEnabled();
  expect(api.lastReviewPayload()).toMatchObject({ expected_media_set_fingerprint: "b".repeat(64) });
  expect(api.imagePreviews()).toBe(2);
});

test("관리자 PC 검수의 동시 수정 충돌을 표시하고 최신 상태로 재시도한다", async ({ page }) => {
  const api = await installApi(page, "submitted", false, { reviewImagesOnly: true, failFirstReview: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await openSubmissionReview(page);

  for (const filename of ["풀이 앞면.jpg", "풀이 뒷면.jpg"]) {
    await page.locator('[class*="fileRow"]').filter({ hasText: filename }).getByRole("button", { name: "미리보기" }).click();
    await expect(page.getByRole("dialog").filter({ hasText: filename }).getByRole("img", { name: /과제 제출 미리보기/ })).toBeVisible();
    await page.getByRole("button", { name: "닫기" }).click();
  }
  await page.getByRole("button", { name: "직접 확인 완료" }).click();
  await page.getByRole("button", { name: "확인 완료", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "다른 화면에서 판정이 변경되었습니다." })).toBeVisible();
  expect(api.reviewPosts()).toBe(1);
  await page.getByRole("button", { name: "최신 상태 확인" }).click();
  await page.getByRole("button", { name: "직접 확인 완료" }).click();
  await page.getByRole("button", { name: "확인 완료", exact: true }).click();
  await expect(page.locator('[aria-label="제출 요약"] > div').filter({ hasText: "확인 완료" })).toContainText("1");
  expect(api.reviewPosts()).toBe(2);
  expect(api.lastReviewPayload()).toMatchObject({ completed: true, expected_updated_at: "2026-08-23T03:25:00Z" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test("기존 PDF 제출 파일은 새 창 원본 열기와 명시 열람 확인을 제공한다", async ({ page }) => {
  await installApi(page, "submitted", false, { reviewPdf: true });
  await openSubmissionReview(page);
  const pdfRow = page.locator('[class*="fileRow"]').filter({ hasText: "풀이 자료.pdf" });
  await expect(pdfRow).toContainText("PDF");
  await pdfRow.getByRole("button", { name: "미리보기" }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "풀이 자료.pdf" });
  const pdfLink = dialog.getByRole("link", { name: "PDF 원본 열기" });
  await expect(pdfLink).toBeVisible();
  await expect(dialog.getByRole("button", { name: "열람 확인" })).toBeDisabled();
  const [popup] = await Promise.all([page.waitForEvent("popup"), pdfLink.click()]);
  await expect(popup).toHaveURL(/__homework_pdf_fixture\.pdf$/);
  await popup.close();
  await dialog.getByRole("button", { name: "열람 확인" }).click();
  await dialog.getByRole("button", { name: "닫기" }).click();
  await expect(page.getByText("제출 파일 1/2개를 열었습니다.")).toBeVisible();
});

test("신규 조교가 계정 안내 확인 후 모바일 과제 파일을 열고 새로고침해도 확인한다", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installApi(page, "done", true);
  await page.goto(`${BASE}/workspace/mobile/homeworks/${HOMEWORK_ID}`);
  await expect(page.getByRole("heading", { name: "제출 확인 (1)" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "계정 안내" })).toBeVisible();
  const guideCompleted = page.waitForResponse((response) =>
    response.request().method() === "POST" &&
    new URL(response.url()).pathname === "/api/v1/core/me/first-login-guide/complete/",
  );
  await acknowledgeInitialAccountPromptsIfVisible(page);
  expect((await guideCompleted).status()).toBe(200);
  const reviewButton = page.getByRole("button", { name: "제출물 확인" });
  await reviewButton.click();
  const dialog = page.getByRole("dialog", { name: "김하늘 제출 확인" });
  const preview = dialog.getByRole("img", { name: "풀이 앞면.jpg 과제 제출 미리보기" });
  await expect(preview).toBeVisible();
  await expect(dialog.getByRole("button", { name: /흐린 사진\.png/ })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "직접 확인 완료" })).toBeDisabled();
  await dialog.getByRole("button", { name: "닫기" }).click();
  await page.reload();
  await expect(page.getByText("풀이 설명.mp4", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "계정 안내" })).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath("mobile-homework-files-390.png"), fullPage: true });
  await page.setViewportSize({ width: 1366, height: 900 });
  await reviewButton.click();
  await expect(preview).toBeVisible();
  await expect(dialog).not.toHaveClass(/ant-zoom/);
  await expect(dialog).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("mobile-homework-preview-1366.png"), fullPage: true, animations: "disabled" });
});

for (const width of [1366, 1100, 390]) {
  test(`@homework-results ${width}px 통과형 결과는 OX·미입력·미제출로 구분하고 상세를 화면 안에서 확인한다`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await installApi(page, "submitted", false, { resultMode: "COMPLETION", resultScores: [1, 0, null, null] });
    await openSubmissionReview(page);
    await openAssessmentWorkAction(page, "results", "results");
    const table = page.getByRole("table");
    await expect(table.getByRole("columnheader", { name: "O/X", exact: true })).toBeVisible();
    await expect(page.getByText("점수 분포 (%)", { exact: true })).toHaveCount(0);
    await expect(page.getByText(/최소 1점/)).toHaveCount(0);
    const statistics = page.getByText("과제 통계", { exact: true });
    const inputCounts = page.getByText("미입력 1명 · 미제출 처리 1명 · 판정 입력 2명", { exact: true });
    await expect(inputCounts).toBeHidden();
    await statistics.click();
    await expect(inputCounts).toBeVisible();
    await statistics.click();
    await expect(inputCounts).toBeHidden();
    for (const [index, value] of ["O", "X", "미입력", "미제출"].entries()) {
      const row = table.getByRole("row").filter({ hasText: `결과학생${index + 1}` });
      await expect(row.locator("td").nth(2)).toHaveText(value);
    }
    await page.getByRole("combobox", { name: "과제 결과 상태 필터" }).selectOption("ZERO");
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(table.locator("tbody tr")).toContainText("결과학생2");
    await page.getByRole("combobox", { name: "과제 결과 상태 필터" }).selectOption("all");
    const second = table.getByRole("row").filter({ hasText: "결과학생2" });
    const detailButton = second.getByRole("button", { name: "결과학생2 결과 상세", exact: true });
    const detail = page.getByRole("dialog", { name: "결과학생2 과제 결과", exact: true });
    await expect(detail).toBeHidden();
    await detailButton.focus();
    await detailButton.press("Enter");
    await expect(detail.getByText("X", { exact: true })).toBeVisible();
    await expect(detail).toBeInViewport();
    const bounds = await detail.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: testInfo.outputPath(`completion-detail-${width}.png`), animations: "disabled" });
    await page.keyboard.press("Escape");
    await expect(detail).toBeHidden();
    await expect(detailButton).toBeFocused();
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForRenderSettled(page, { timeout: 20_000 });
    await openAssessmentWorkAction(page, "results", "results");
    await expect(page.getByRole("table").getByRole("row").filter({ hasText: "결과학생2" }).locator("td").nth(2)).toHaveText("X");
  });
}

test("@homework-results 390px 과제 상세를 열어도 화면에 가로 스크롤이 생기지 않는다", async ({ page }, testInfo) => {
  const resultTitles = {
    lecture: "QA 과제 projection 1794772800000",
    session: "QA 과제 1차시 1794772800000",
    homework: "QA 준비물 통과형 1794772800000",
  };
  const resultNames = ["QA homework 자녀 1", "QA homework-preview 자녀 1"];
  await page.setViewportSize({ width: 390, height: 900 });
  await installApi(page, "submitted", false, { resultMode: "COMPLETION", resultScores: [0, 1], resultTitles, resultNames });
  await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/assignments?homeworkId=${HOMEWORK_ID}`);
  await expect(page.getByRole("heading", { name: resultTitles.homework, exact: true })).toBeVisible();
  await openAssessmentWorkAction(page, "results", "results");
  const student = resultNames[0];
  const detailButton = page.getByRole("button", { name: `${student} 결과 상세`, exact: true });
  const detail = page.getByRole("dialog", { name: `${student} 과제 결과`, exact: true });
  const readOverflow = () => page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement;
    return scrollWidth - clientWidth;
  });
  await expect(page.getByRole("columnheader", { name: "결과 상세", exact: true })).toBeVisible();
  expect(await readOverflow()).toBeLessThanOrEqual(1);
  await detailButton.click();
  await expect(detail.getByText("X", { exact: true })).toBeVisible();
  await detail.scrollIntoViewIfNeeded();
  await expect(detail).toBeInViewport();
  expect(await readOverflow()).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath("homework-long-name-detail-390.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
  await expect(detailButton).toBeFocused();
  expect(await readOverflow()).toBeLessThanOrEqual(1);
});

test("@homework-results 평가 척도 변경 중 점수가 바뀌면 입력을 보존하고 재검토한다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await installApi(page, "submitted", false, { resultMode: "SCORE", resultScores: [92] });
  let revision = 1;
  let applied = false;
  await page.route(`**/homeworks/${HOMEWORK_ID}/grade-scale/`, route => {
    const request = route.request();
    if (request.method() === "GET") return route.fulfill({ json: { scale: null, version: String(revision) } });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    const payload = request.postDataJSON();
    expect(payload.scale[0]).toEqual({ min_percent: 91, label: "A+" });
    expect(payload.expected_version).toBe(String(revision));
    if (request.method() === "POST") return route.fulfill({ json: {
      graded_count: 1, changed_count: 1, preview_version: `review-${revision}`,
      examples: [{ score: revision === 1 ? 92 : 95, max_score: 100, before: null, after: "A+" }],
    } });
    expect(payload.preview_version).toBe(`review-${revision}`);
    if (revision++ === 1) return route.fulfill({ status: 409, json: { detail: "채점 변경" } });
    applied = true;
    return route.fulfill({ json: { scale: payload.scale, version: String(revision) } });
  });
  await openSubmissionReview(page);
  await openAssessmentWorkAction(page, "results", "results");
  await page.getByRole("button", { name: "평가 척도 설정" }).click();
  const dialog = page.getByRole("dialog", { name: "평가 척도 설정" });
  await dialog.getByRole("button", { name: "등급 예시" }).click();
  await dialog.getByLabel("1구간 이름").fill("A+");
  const preview = dialog.getByRole("button", { name: "변경 미리보기" });
  const save = dialog.getByRole("button", { name: "평가 척도 저장" });
  await dialog.getByLabel("1구간 기준").fill("80");
  await expect(preview).toBeDisabled();
  await dialog.getByLabel("1구간 기준").fill("91");
  await preview.click();
  await expect(dialog).toContainText("92 / 100점");
  await save.click();
  await expect(preview).toBeDisabled();
  await dialog.getByRole("button", { name: "입력을 유지하고 최신 기준 불러오기" }).click();
  await expect(dialog.getByLabel("1구간 이름")).toHaveValue("A+");
  await preview.click();
  await expect(dialog).toContainText("95 / 100점");
  expect(await dialog.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await save.click();
  await expect(dialog).toBeHidden();
  expect(applied).toBe(true);
});

test("@homework-results 점수형 소수점 경계는 분포에서 누락되지 않고 기존 점수를 유지한다", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await installApi(page, "submitted", false, { resultMode: "SCORE", resultScores: [0, 20, 20.5, 40, 40.5, 60, 60.5, 80, 80.5, 100] });
  await openSubmissionReview(page);
  await openAssessmentWorkAction(page, "results", "results");
  const distributionTitle = page.getByText("점수 분포 (%)", { exact: true });
  await expect(distributionTitle).toBeHidden();
  await openAssessmentWorkAction(page, "results", "statistics");
  await expect(distributionTitle).toBeVisible();
  for (const label of ["0-20", "20초과-40", "40초과-60", "60초과-80", "80초과-100"]) {
    await expect(page.getByTitle(`${label}: 2명`, { exact: true })).toBeVisible();
  }
  await expect(page.getByRole("table").getByRole("row").filter({ hasText: "결과학생3" }).locator("td").nth(2)).toHaveText("20.5 / 100");
  const distribution = distributionTitle.locator("..");
  await distribution.scrollIntoViewIfNeeded();
  expect(await distribution.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const buckets = distribution.getByRole("listitem");
  const layout = () => buckets.evaluateAll(nodes => nodes.map(node => {
    const bar = node.querySelector('[aria-hidden="true"]')!.getBoundingClientRect();
    const range = node.children[1].getBoundingClientRect();
    const count = node.querySelector("strong")!.getBoundingClientRect();
    return { width: bar.width, height: bar.height, bottom: bar.bottom, textFits: range.right <= count.left + 1 };
  }));
  await expect(buckets).toHaveCount(5);
  const mobile = await layout();
  expect(mobile.every((bar, i) => bar.textFits && bar.width > bar.height &&
    Math.abs(bar.width - mobile[0].width) <= 1 && (i === 0 || bar.bottom > mobile[i - 1].bottom))).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("score-distribution-390.png"), animations: "disabled" });
  await page.setViewportSize({ width: 1366, height: 900 });
  await expect.poll(async () => {
    const desktop = await layout();
    return desktop.length === 5 && desktop.every(bar => bar.height > 0 &&
      Math.abs(bar.height - desktop[0].height) <= 1 && Math.abs(bar.bottom - desktop[0].bottom) <= 1);
  }).toBe(true);
});

test("@homework-results 전원 미입력은 제출률100% 대신 실제 입력 현황을 표시한다", async ({ page }) => {
  await installApi(page, "submitted", false, { resultMode: "SCORE", resultScores: [null, null, null] });
  await openSubmissionReview(page);
  await openAssessmentWorkAction(page, "results", "results");
  await page.getByText("과제 통계", { exact: true }).click();
  await expect(page.getByText("미입력 3명 · 미제출 처리 0명 · 채점 입력 0명", { exact: true })).toBeVisible();
  await expect(page.getByText(/제출률/)).toHaveCount(0);
  await expect(page.getByRole("table").locator("tbody tr")).toHaveCount(3);
});

test("@homework-results 워크북 채점표를 열고 저장한 표시를 다시 확인한다", async ({ page }) => {
  await installApi(page, "submitted", false, { resultMode: "SCORE", resultScores: [90], workbook: true });
  let readCount = 0;
  let savedMarks = {};
  await page.route(`**/homeworks/${HOMEWORK_ID}/question-grading/`, async (route) => {
    const request = route.request();
    if (request.method() === "PATCH") {
      const payload = request.postDataJSON();
      expect(payload).toEqual({ updates: [{
        enrollment_id: 9902, question_number: 1, is_correct: false, include_in_wrong_note: true,
      }] });
      savedMarks = { "1": { is_correct: false, include_in_wrong_note: true } };
    } else {
      readCount += 1;
    }
    await route.fulfill({ json: {
      homework_id: HOMEWORK_ID,
      source_exam_id: 44,
      source_status: "ready",
      questions: [{ id: 1, number: 1, image_key: "" }],
      rows: [{ enrollment_id: 9902, student_id: 9950, student_name: "결과학생1", score_id: 431, marks: savedMarks }],
    } });
  });
  await openSubmissionReview(page);
  await openAssessmentWorkAction(page, "results", "results");
  const ledger = page.locator("summary").filter({ hasText: "워크북 문항 채점표" });
  const mark = page.getByRole("combobox", { name: "결과학생1 1번 채점", exact: true });
  await expect(ledger).toBeVisible();
  await expect(mark).toHaveCount(0);
  expect(readCount).toBe(0);
  await openAssessmentWorkAction(page, "results", "ledger");
  await expect(mark).toHaveValue("unset");
  expect(readCount).toBe(1);
  await mark.selectOption("wrong");
  await expect(mark).toHaveValue("wrong");
  await ledger.click();
  await expect(mark).toBeHidden();
  await ledger.click();
  await expect(mark).toHaveValue("wrong");
  expect(readCount).toBe(1);
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForRenderSettled(page, { timeout: 20_000 });
  await openAssessmentWorkAction(page, "results", "results");
  await expect(mark).toHaveCount(0);
  await ledger.click();
  await expect(mark).toHaveValue("wrong");
  expect(readCount).toBe(2);
});
