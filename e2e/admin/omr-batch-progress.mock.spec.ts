import { packetScan } from "../helpers/packetScan";
import { revealScoreManagement } from "../helpers/revealScoreManagement";
import { expectOmrUploadRetry } from "../helpers/omrUploadRetry";
import type { Page, Route } from "@playwright/test";

import { expect, test } from "../fixtures/strictTest";
import { applyHomeworkPreviewCsp, homeworkHeic } from "../helpers/homeworkHeicFixture";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5173";
const BATCH_ID = "12345678-1234-4234-8234-123456789abc";
const LECTURE_ID = 501;
const SESSION_ID = 701;
const EXAM_ID = 801;

function localJwt(userId = 12, tenantCode = "hakwonplus"): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 60 * 60,
    tenant_code: tenantCode,
    user_id: userId,
  })}.sig`;
}

async function safeJson(route: Route, body: unknown, status = 200): Promise<void> {
  try {
    await route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  } catch {
    // Navigation can abort an obsolete mocked request.
  }
}

function batchSummary(options: {
  terminal?: boolean;
  claimed?: boolean;
  admissionFailure?: boolean;
  subjectivePending?: boolean;
  legacy?: boolean;
} = {}) {
  const terminal = options.terminal ?? false;
  const admissionFailure = terminal && (options.admissionFailure ?? false);
  return {
    id: BATCH_ID,
    exam_id: EXAM_ID,
    session_id: options.legacy ? null : SESSION_ID,
    lecture_id: options.legacy ? null : LECTURE_ID,
    total_count: 22,
    counts: terminal
      ? {
          pending_admission: 0,
          received: 0,
          duplicate: 0,
          processing: 0,
          completed: options.subjectivePending ? 22 : admissionFailure ? 19 : 20,
          needs_identification: options.subjectivePending ? 0 : 1,
          failed: options.subjectivePending ? 0 : admissionFailure ? 2 : 1,
          superseded: 0,
        }
      : {
          pending_admission: 1,
          received: 1,
          duplicate: 0,
          processing: 20,
          completed: 0,
          needs_identification: 0,
          failed: 0,
          superseded: 0,
        },
    pending_admission_ordinals: terminal ? [] : [1],
    failed_ordinals: terminal && !options.subjectivePending ? [22] : [],
    admission_failed_ordinals: admissionFailure ? [21] : [],
    duplicate_ordinals: [],
    terminal,
    overall_status: terminal ? options.subjectivePending ? "completed" : "failed" : "receiving",
    grading_complete: false,
    grading_status: options.subjectivePending && terminal ? "subjective_pending" : "pending",
    grading_counts: {
      completed: 0,
      subjective_pending: options.subjectivePending && terminal ? 22 : 0,
      manual_review_required: 0,
      grading_pending: 0,
    },
    subjective_pending_ordinals: options.subjectivePending && terminal
      ? Array.from({ length: 22 }, (_, index) => index + 1)
      : [],
    completion_notice_claimed: options.claimed ?? false,
    created_at: "2026-08-27T01:00:00Z",
    updated_at: "2026-08-27T01:00:00Z",
  };
}

function admissionSummary(state: "pending" | "received", totalCount = 22) {
  const pending = state === "pending";
  return {
    ...batchSummary(),
    total_count: totalCount,
    counts: {
      pending_admission: pending ? totalCount : 0,
      received: pending ? 0 : totalCount,
      duplicate: 0,
      processing: 0,
      completed: 0,
      needs_identification: 0,
      failed: 0,
      superseded: 0,
    },
    pending_admission_ordinals: pending ? Array.from({ length: totalCount }, (_, index) => index + 1) : [],
    items: Array.from({ length: totalCount }, (_, index) => ({
      id: `${BATCH_ID}:${index + 1}`,
      ordinal: index + 1,
      admission_status: state,
      status: pending ? "pending_admission" : "received",
      submission_id: pending ? null : 2001 + index,
      submission_status: pending ? null : "submitted",
      identifier_status: null,
      failure_code: null,
      failure_message: null,
    })),
  };
}

function partialAdmissionSummary() {
  return {
    ...admissionSummary("received"),
    counts: {
      pending_admission: 1,
      received: 21,
      duplicate: 0,
      processing: 0,
      completed: 0,
      needs_identification: 0,
      failed: 0,
      superseded: 0,
    },
    pending_admission_ordinals: [22],
    items: admissionSummary("received").items.map((item) => item.ordinal === 22
      ? { ...item, admission_status: "pending", status: "pending_admission", submission_id: null, submission_status: null }
      : item),
  };
}

async function installDashboardApi(
  page: Page,
  options: {
    empty?: boolean;
    batch?: ReturnType<typeof batchSummary>;
    extraBatch?: ReturnType<typeof batchSummary>;
    failListCalls?: number;
    holdListFailure?: boolean;
    holdListResponse?: boolean;
    listDelayMs?: number;
    uploadFlow?: boolean;
    reviewFlow?: boolean;
    holdUploadResponse?: boolean;
    failFirstInitializeAfterCreation?: boolean;
    failFirstUploadAfterPartialAdmission?: boolean;
    admissionFailure?: boolean;
    resumeOrdinals?: number[];
    detailExamId?: number;
    failDetail?: boolean;
    holdRetryResponse?: boolean;
    holdCompletionClaim?: boolean;
    subjectivePending?: boolean;
  } = {},
) {
  await installTenantOneInitScript(page);

  const scoresFlow = options.uploadFlow
    || options.reviewFlow
    || options.admissionFailure
    || options.resumeOrdinals !== undefined
    || options.detailExamId !== undefined
    || options.failDetail;
  let terminal = false;
  let claimed = false;
  let uploadBatchTotal = 22;
  let uploadBatchReceived = false;
  let listGets = 0;
  let listResponses = 0;
  let detailGets = 0;
  let completionClaims = 0;
  let completionClaimResponses = 0;
  let listFailureForced = options.holdListFailure ?? false;
  let hideBatches = false;
  let initializedUploads = false;
  let initializePosts = 0;
  const initializeRequestIds: Array<string | undefined> = [];
  const initializedRequestIds = new Set<string>();
  let uploadPosts = 0;
  let uploadResponses = 0;
  const uploadBodies: string[] = [];
  let partialUpload = false;
  const retryBodies: number[][] = [];
  let retryResponses = 0;
  let releaseRetryResponse: (() => void) | null = null;
  const retryResponseGate = new Promise<void>((resolve) => {
    releaseRetryResponse = resolve;
  });
  let releaseCompletionClaim: (() => void) | null = null;
  const completionClaimGate = new Promise<void>((resolve) => {
    releaseCompletionClaim = resolve;
  });
  let releaseListResponse: (() => void) | null = null;
  const listResponseGate = new Promise<void>((resolve) => {
    releaseListResponse = resolve;
  });
  let releaseUploadResponse: (() => void) | null = null;
  const uploadResponseGate = new Promise<void>((resolve) => {
    releaseUploadResponse = resolve;
  });

  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204 });
      return;
    }
    if (path === "/token/refresh/") {
      await safeJson(route, {
        access: localJwt(),
        refresh: `${localJwt()}-refresh`,
      });
      return;
    }
    if (path === "/core/program/") {
      await safeJson(route, {
        tenantCode: "hakwonplus",
        isPlatformAdmin: true,
        display_name: "학원플러스",
        ui_config: {
          login_title: "학원플러스",
          login_subtitle: "학원 관리 시스템",
        },
        feature_flags: {},
        is_active: true,
      });
      return;
    }
    if (path === "/core/me/") {
      await safeJson(route, {
        id: 12,
        username: "t1_admin97",
        name: "관리자",
        phone: null,
        is_staff: true,
        is_superuser: true,
        tenantRole: "admin",
        linkedStudents: null,
        must_change_password: false,
      });
      return;
    }
    if (path === "/results/admin/clinic-targets/") {
      await safeJson(route, []);
      return;
    }
    if (
      options.uploadFlow
      && path === `/submissions/submissions/exams/${EXAM_ID}/omr/batches/`
      && request.method() === "POST"
    ) {
      initializedUploads = true;
      const payload = request.postDataJSON() as { total_count: number; client_request_id?: string };
      uploadBatchTotal = payload.total_count;
      uploadBatchReceived = false;
      initializePosts += 1;
      initializeRequestIds.push(payload.client_request_id);
      initializedRequestIds.add(payload.client_request_id ?? `legacy-${initializePosts}`);
      if (options.failFirstInitializeAfterCreation && initializePosts === 1) {
        await safeJson(route, { detail: "synthetic initialization response timeout" }, 504);
        return;
      }
      await safeJson(route, admissionSummary("pending", uploadBatchTotal), 201);
      return;
    }
    if (
      (options.uploadFlow || options.resumeOrdinals !== undefined)
      && path === `/submissions/submissions/exams/${EXAM_ID}/omr/batch/`
      && request.method() === "POST"
    ) {
      uploadPosts += 1;
      const uploadBody = request.postDataBuffer()?.toString("latin1") ?? "";
      uploadBodies.push(uploadBody);
      if (options.failFirstUploadAfterPartialAdmission && uploadPosts === 1) {
        partialUpload = true;
        await safeJson(route, { detail: "synthetic admission response timeout" }, 504);
        return;
      }
      partialUpload = false;
      uploadBatchReceived = true;
      const createdCount = uploadBody.match(/name="files"/g)?.length ?? 0;
      if (options.holdUploadResponse && uploadPosts === 1) await uploadResponseGate;
      await safeJson(route, {
        ...admissionSummary("received", uploadBatchTotal),
        created_count: createdCount,
        submission_ids: multipartFieldValues(uploadBody, "item_ordinals")
          .map((ordinal) => 2000 + Number(ordinal)),
      }, 201);
      uploadResponses += 1;
      return;
    }
    if (path === "/submissions/submissions/omr/batches/" && request.method() === "GET") {
      listGets += 1;
      if (
        listGets <= (options.failListCalls ?? 0)
        || listFailureForced
      ) {
        if (options.listDelayMs) {
          await new Promise((resolve) => setTimeout(resolve, options.listDelayMs));
        }
        await safeJson(route, { detail: "synthetic list failure" }, 503);
        return;
      }
      const batch = options.uploadFlow && initializedUploads
        ? partialUpload ? partialAdmissionSummary() : admissionSummary(uploadBatchReceived ? "received" : "pending", uploadBatchTotal)
        : options.batch ?? batchSummary({ terminal, claimed, admissionFailure: options.admissionFailure, subjectivePending: options.subjectivePending });
      const response = options.empty || hideBatches ? [] : [batch, ...(options.extraBatch ? [options.extraBatch] : [])];
      if (options.holdListResponse && listGets === 1) await listResponseGate;
      await safeJson(route, response);
      listResponses += 1;
      return;
    }
    if (
      path === `/submissions/submissions/omr/batches/${BATCH_ID}/`
      && request.method() === "GET"
    ) {
      detailGets += 1;
      if (options.failDetail) {
        await safeJson(route, { detail: "synthetic detail failure" }, 503);
        return;
      }
      const batch = options.resumeOrdinals !== undefined
        ? {
            ...batchSummary({ terminal, claimed }),
            exam_id: options.detailExamId ?? EXAM_ID,
            pending_admission_ordinals: options.resumeOrdinals,
            admission_failed_ordinals: [],
          }
        : options.uploadFlow
          ? partialUpload
            ? partialAdmissionSummary()
            : admissionSummary(uploadBatchReceived ? "received" : "pending", uploadBatchTotal)
          : options.batch ?? batchSummary({ terminal, claimed, admissionFailure: options.admissionFailure, subjectivePending: options.subjectivePending });
      await safeJson(route, batch);
      return;
    }
    if (
      path === `/submissions/submissions/omr/batches/${BATCH_ID}/retry/`
      && request.method() === "POST"
    ) {
      const payload = request.postDataJSON() as { item_ordinals?: number[] };
      retryBodies.push(payload.item_ordinals ?? []);
      if (options.holdRetryResponse) await retryResponseGate;
      await safeJson(route, {
        ...batchSummary({ terminal: true, claimed, admissionFailure: true }),
        retried_ordinals: [22],
        requires_file_ordinals: [21],
        skipped_ordinals: [],
      });
      retryResponses += 1;
      return;
    }
    if (
      path === `/submissions/submissions/omr/batches/${BATCH_ID}/claim-completion/`
      && request.method() === "POST"
    ) {
      completionClaims += 1;
      if (options.holdCompletionClaim) await completionClaimGate;
      const notify = !claimed;
      claimed = true;
      await safeJson(route, {
        notify,
        batch: options.batch ? { ...options.batch, completion_notice_claimed: true } : batchSummary({
          terminal: true,
          claimed: true,
          admissionFailure: options.admissionFailure,
          subjectivePending: options.subjectivePending,
        }),
      });
      completionClaimResponses += 1;
      return;
    }
    if (path === "/media/videos/" && request.method() === "GET") {
      await safeJson(route, { count: 0, results: [] });
      return;
    }
    if (scoresFlow && path === `/lectures/lectures/${LECTURE_ID}/`) {
      await safeJson(route, {
        id: LECTURE_ID,
        title: "공통수학2 정규반",
        name: "공통수학2 정규반",
        subject: "MATH",
        color: "#2563eb",
        chip_label: "수2",
        is_active: true,
      });
      return;
    }
    if (scoresFlow && path === `/lectures/sessions/${SESSION_ID}/`) {
      await safeJson(route, {
        id: SESSION_ID,
        lecture: LECTURE_ID,
        order: 1,
        regular_order: 1,
        title: "1차시",
        display_label: "1차시",
        date: "2026-08-27",
        lecture_title: "공통수학2 정규반",
        lecture_color: "#2563eb",
        lecture_chip_label: "수2",
      });
      return;
    }
    if (scoresFlow && path === `/results/admin/sessions/${SESSION_ID}/scores/`) {
      await safeJson(route, {
        meta: {
          session_title: "1차시",
          lecture_title: "공통수학2 정규반",
          lecture_id: LECTURE_ID,
          exams: [{
            exam_id: EXAM_ID,
            title: "7월 진단평가",
            pass_score: 60,
            max_score: 100,
            grading_mode: "choice",
            manual_grading_method: "correctness",
            choice_count: 22,
            essay_count: 0,
            display_order: 0,
          }],
          homeworks: [],
        },
        rows: [],
      });
      return;
    }
    await safeJson(route, { count: 0, results: [] });
  });
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
    localStorage.setItem("workspace:preferFull:hakwonplus", "1");
  }, localJwt());

  return {
    counts: () => ({
      listGets,
      listResponses,
      detailGets,
      completionClaims,
      completionClaimResponses,
    }),
    finish: () => { terminal = true; },
    releaseListFailure: () => { listFailureForced = false; },
    releaseListResponse: () => { releaseListResponse?.(); },
    setListFailure: (shouldFail: boolean) => { listFailureForced = shouldFail; },
    hideBatches: () => { hideBatches = true; },
    releaseCompletionClaim: () => { releaseCompletionClaim?.(); },
    releaseRetryResponse: () => { releaseRetryResponse?.(); },
    releaseUploadResponse: () => { releaseUploadResponse?.(); },
    uploadState: () => ({
      initializePosts,
      initializeRequestIds: [...initializeRequestIds],
      initializedBatchCount: initializedRequestIds.size,
      uploadPosts,
      uploadResponses,
      uploadBodies: [...uploadBodies],
    }),
    retryBodies: () => [...retryBodies],
    retryResponses: () => retryResponses,
  };
}

function multipartFieldValues(body: string, field: string): string[] {
  const escaped = field.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...body.matchAll(new RegExp(`name="${escaped}"\\r\\n\\r\\n([^\\r\\n]+)`, "g"))]
    .map((match) => match[1]);
}

async function openWorkboxPanel(page: Page) {
  const statusBar = page.locator(".async-status-bar");
  await expect(statusBar).toHaveCount(1, { timeout: 30_000 });
  const localPanel = statusBar.locator(".async-status-bar__panel");
  const localTrigger = statusBar.locator(".async-status-bar__trigger");
  if (await localPanel.count()) {
    if (!(await localPanel.isVisible())) {
      await localTrigger.click().catch(() => undefined);
    }
    await expect(localPanel).toBeVisible();
    return localPanel;
  }

  const headerTrigger = page.getByRole("button", { name: /^작업박스/ });
  await expect(headerTrigger).toBeVisible();
  await headerTrigger.click();
  const headerPanel = page.locator(".alarm-panel--workbox-style");
  await expect(headerPanel).toBeVisible();
  return headerPanel;
}

async function openWorkbox(page: Page, totalCount = 22) {
  const panel = await openWorkboxPanel(page);
  const task = panel.locator(".async-status-bar__item").filter({ hasText: `OMR ${totalCount}장` });
  await expect(task).toBeVisible();
  return task;
}

async function openOmrUpload(page: Page) {
  await revealScoreManagement(page);
  const trigger = page.getByRole("button", { name: "OMR 스캔 등록" });
  await expect(trigger).toBeVisible({ timeout: 30_000 });
  await trigger.click();
}

async function openResumeOmrUpload(page: Page) {
  await page.goto(
    `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores?omrRetryBatchId=${BATCH_ID}&omrRetryExamId=${EXAM_ID}`,
    { waitUntil: "domcontentloaded" },
  );
  const dialog = page.getByRole("dialog").filter({ hasText: "OMR 스캔 등록" });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  return dialog;
}

async function clearAndSwitchSessionInPlace(
  page: Page,
  options: { userId: number; tenantCode: string },
) {
  await page.evaluate(async ({ jwt, tenantCode }) => {
    const storeModule = await import("/src/shared/ui/asyncStatus/asyncStatusStore.ts");
    const trackedWindow = window as typeof window & {
      __omrSessionTaskEmissions?: string[][];
    };
    trackedWindow.__omrSessionTaskEmissions = [];
    storeModule.asyncStatusStore.subscribe((tasks) => {
      trackedWindow.__omrSessionTaskEmissions?.push(tasks.map((task) => task.id));
    });
    storeModule.asyncStatusStore.clearAll();
    sessionStorage.setItem("tenantCode", tenantCode);
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, {
    jwt: localJwt(options.userId, options.tenantCode),
    tenantCode: options.tenantCode,
  });
}

async function settleBrowserFrames(page: Page) {
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
}

async function emittedOmrTaskAfterSessionSwitch(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const trackedWindow = window as typeof window & {
      __omrSessionTaskEmissions?: string[][];
    };
    return (trackedWindow.__omrSessionTaskEmissions ?? [])
      .some((ids) => ids.some((id) => id.startsWith("omr-batch:")));
  });
}

async function installTeacherOmr(page: Page, defaults: () => { essay_score_marks: boolean; print_by_default: boolean }) {
  await page.route("**/api/v1/core/me/", route => safeJson(route, {
    id: 12, username: "teacher", name: "선생님", tenantRole: "teacher",
    is_staff: true, is_superuser: false, must_change_password: false,
  }));
  await page.route(`**/api/v1/exams/${EXAM_ID}/`, route => safeJson(route, { id: EXAM_ID, title: "주간 시험", session_ids: [SESSION_ID] }));
  await page.route(`**/api/v1/exams/${EXAM_ID}/omr/defaults/`, route => safeJson(route, {
    exam_title: "주간 시험", mc_count: 30, essay_count: 2, n_choices: 5,
    auto_apply_supported: true, choice_question_numbers: Array.from({ length: 30 }, (_, i) => i + 1),
    essay_question_numbers: [31, 32], ...defaults(),
  }));
  await page.route(`**/api/v1/exams/${EXAM_ID}/enrollments/**`, route => safeJson(route, { items: [] }));
  await page.route(`**/api/v1/results/admin/exams/${EXAM_ID}/results/**`, route => safeJson(route, []));
}

test.describe("OMR durable batch progress", () => {
  test("@omr-results 390px 교사 채점란 임시 출력 뒤 저장을 재시도하고 응답 유실을 복구한다", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installDashboardApi(page, { empty: true });
    let enabled = false;
    let available = true;
    let readFailed = false;
    const patches: boolean[] = [];
    await installTeacherOmr(page, () => ({ essay_score_marks: enabled && available, print_by_default: enabled }));
    await page.route(`**/api/v1/exams/${EXAM_ID}/omr/essay-score-marks/`, route => {
      if (route.request().method() === "PATCH") {
        const payload = route.request().postDataJSON() as { enabled: boolean };
        patches.push(payload.enabled);
        if (patches.length === 1) return safeJson(route, { detail: "다시 시도해 주세요." }, 400);
        enabled = payload.enabled;
        readFailed = patches.length === 3;
        return safeJson(route, { detail: "저장 응답을 확인할 수 없습니다." }, 503);
      }
      if (readFailed) return safeJson(route, { detail: "다시 불러오세요." }, 400);
      return safeJson(route, { enabled, available, printed: enabled && available, reason: "", essay_count: 2,
        max_score: 36, beta: true, auto_apply_supported: true });
    });
    await page.route(`**/api/v1/exams/${EXAM_ID}/omr/pdf/`, route => route.fulfill({
      status: 200, contentType: "application/pdf", body: "%PDF-1.6",
    }));
    await page.goto(`${BASE}/workspace/mobile/exams/${EXAM_ID}/omr`);
    const expand = page.getByText("답안지 문항 수와 인쇄 설정", { exact: true });
    const option = page.getByRole("radiogroup", { name: "서술형 교사 채점란" });
    const yes = option.getByRole("radio", { name: "사용", exact: true });
    const no = option.getByRole("radio", { name: "사용 안 함" });
    const pdf = page.getByRole("button", { name: "OMR PDF 다운로드" });
    const download = async () => {
      const request = page.waitForRequest(req => req.url().endsWith("/omr/pdf/"));
      const file = page.waitForEvent("download");
      await pdf.click();
      expect((await file).suggestedFilename()).toMatch(/\.pdf$/);
      return (await request).postDataJSON();
    };
    await expand.click();
    await yes.click();
    await page.getByRole("button", { name: "이번 답안지에만 인쇄" }).click();
    expect(await download()).toMatchObject({ essay_score_grid: "paper", essay_question_numbers: [31, 32] });
    await no.click();
    await yes.click();
    await expect(yes).toBeChecked();
    await expect(page.getByText(/스캔 후 자동으로 합산·확정합니다/)).toBeVisible();
    expect(patches).toEqual([true, true]);
    await page.getByLabel("서술형 문항 수").fill("1");
    await expect(option).toBeHidden();
    await page.getByRole("button", { name: "시험 문항 수로 되돌리기" }).click();
    await expect(yes).toBeChecked();
    expect(await page.locator("body").evaluate(body => body.scrollWidth <= body.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("teacher-score-marks-390.png") });
    await expand.click();
    expect(await download()).toMatchObject({ essay_score_grid: "exam", essay_question_numbers: [31, 32] });
    await expand.click();
    await no.click();
    await expect(page.getByText(/저장 결과를 확인하지 못했습니다/)).toBeVisible({ timeout: 15_000 });
    await expect(pdf).toBeDisabled();
    readFailed = false;
    await page.getByRole("button", { name: "다시 불러오기", exact: true }).click();
    await expect(no).toBeChecked();
    expect(await download()).not.toHaveProperty("essay_score_grid");
    expect(patches).toEqual([true, true, false]);
    enabled = true;
    available = false;
    await page.reload();
    await expect(page.getByText(/수기용 점수 칸을 인쇄합니다/)).toBeVisible();
    expect(await download()).toMatchObject({ essay_score_grid: "auto" });
  });

  for (const [width, mobile] of [[1366, false], [390, false], [390, true]] as const) {
    test(`@omr-results ${width}px ${mobile ? "교사" : "관리자"} 업로드한 자리에서 빠진 점수만 복구한다`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await installDashboardApi(page, { uploadFlow: true });
      let uploaded = false;
      let saved = false;
      let attempts = 0;
      const size = mobile ? "teacher-390" : String(width);
      if (mobile) {
        await installTeacherOmr(page, () => ({ essay_score_marks: true, print_by_default: true }));
      }
      const summary = () => ({
        ...admissionSummary("received", 5), terminal: true, overall_status: "needs_identification",
        completion_notice_claimed: true, grading_status: saved ? "pending" : "subjective_pending",
        grading_counts: { completed: saved ? 2 : 1, subjective_pending: saved ? 0 : 1, manual_review_required: 1, grading_pending: 0 },
        counts: { ...admissionSummary("received", 5).counts, received: 0, completed: 3, duplicate: 1, needs_identification: 1 },
        subjective_pending_ordinals: saved ? [] : [2],
        items: admissionSummary("received", 5).items.map((item, index) => ({
          ...item, submission_id: index === 4 ? null : 2001 + index,
          status: index === 2 ? "needs_identification" : index === 4 ? "duplicate" : "completed",
          review_reason: index === 3 ? "answer_key" : null,
          result: index === 2 || index === 3 ? null : {
            student_name: index === 1 ? "강한별" : "정아름",
            enrollment_id: index === 1 ? 502 : 501,
            grading_status: index === 1 && !saved ? "subjective_pending" : "completed",
            objective_score: 24, subjective_score: index === 1 && !saved ? 0 : 9,
            total_score: index === 1 && !saved ? null : 33, max_score: 50,
            expected_version: attempts < 2 ? "version-1" : "version-2", missing_scores: index === 1 && !saved
              ? [{ question_id: 932, number: 32, max_score: 10, reason: "blank" }] : [],
          },
        })),
      });
      await page.route("**/api/v1/submissions/submissions/omr/batches/**", async route => {
        expect(route.request().headers().accept).toContain("view=omr-results");
        const path = new URL(route.request().url()).pathname;
        await safeJson(route, path.endsWith("/batches/") ? uploaded ? [summary()] : []
          : uploaded ? summary() : admissionSummary("pending", 5));
      });
      await page.route(`**/api/v1/submissions/submissions/exams/${EXAM_ID}/omr/batch/`, async route => {
        expect(route.request().headers().accept).toContain("view=omr-results");
        uploaded = true;
        const receiving = admissionSummary("received", 5);
        await safeJson(route, { ...receiving, items: receiving.items.map(item => ({ ...item, result: null })),
          created_count: 4, submission_ids: [2001, 2002, 2003, 2004] }, 201);
      });
      let previewReady = false;
      const image = '<svg xmlns="http://www.w3.org/2000/svg" width="297" height="210"><text x="240" y="35">32</text></svg>';
      await page.route("**/api/v1/submissions/submissions/2002/manual-edit/", route => safeJson(route, {
        scan_image_url: previewReady ? `data:image/svg+xml,${encodeURIComponent(image)}` : null,
      }));
      await page.route(`**/api/v1/results/admin/exams/${EXAM_ID}/manual-grading/`, async route => {
        expect(route.request().method()).toBe("PATCH");
        expect(route.request().postDataJSON()).toEqual({ submission_id: 2002, expected_version: attempts < 2 ? "version-1" : "version-2", scores: { 932: 9 } });
        if (++attempts === 1) return safeJson(route, { detail: "다시 저장해 주세요." }, 503);
        if (attempts === 2) return safeJson(route, { detail: "답안지가 변경되었습니다." }, 409);
        saved = true;
        return safeJson(route, summary().items[1].result);
      });
      await page.goto(mobile ? `${BASE}/workspace/mobile/exams/${EXAM_ID}/omr`
        : `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
      if (!mobile) await openOmrUpload(page);
      else {
        await expect(page.getByRole("button", { name: "OMR PDF 다운로드" })).toBeEnabled();
        await expect(page.getByText(/자동으로 합산·확정합니다/)).toBeVisible();
        await expect(page.getByText("객관식 문항 수", { exact: true })).toBeHidden();
      }
      const dialog = mobile ? page.locator(".admin-omr-upload") : page.getByRole("dialog").filter({ hasText: "OMR 스캔 등록" });
      await dialog.locator('input[type="file"]').setInputFiles(Array.from({ length: 5 }, (_, index) => ({
        name: `scan-${index}.pdf`, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.6"),
      })));
      await dialog.getByRole("button", { name: "올리고 채점하기" }).click();
      const results = dialog.getByRole("region", { name: "OMR 채점 결과" });
      const pending = results.getByRole("listitem", { name: "2번 답안지" });
      await expect(results).toContainText("기존 점수", { timeout: 30_000 });
      await expect(pending).toContainText("미확정");
      await expect(pending).toContainText("서술형0일부");
      await expect(results.getByRole("button", { name: /학생 확인/ })).toBeVisible();
      await expect(results.getByRole("button", { name: /정답표 확인/ })).toBeVisible();
      await results.screenshot({ path: testInfo.outputPath(`omr-results-${size}.png`) });
      await results.getByRole("button", { name: /확인 필요 3장만 보기/ }).click();
      await expect(results.getByRole("listitem")).toHaveCount(3);
      if (!mobile) {
        const row = {
          id: 2003, status: "needs_identification", student_name: "", enrollment_id: null,
          source: "omr_scan", identifier_status: "missing", created_at: "2026-09-01T12:00:00+09:00",
        };
        await page.route(url => url.pathname.endsWith(`/submissions/exams/${EXAM_ID}/`), route =>
          safeJson(route, { items: [row], total: 1, next_cursor: null }));
        await page.route("**/api/v1/submissions/submissions/2003/manual-edit/", route => safeJson(route, {
          submission_id: row.id, submission_status: row.status, enrollment_id: null,
          target_type: "exam", target_id: EXAM_ID, identifier: {}, meta: {}, duplicate_siblings: [],
          scan_image_url: "", answers: [{ question_id: 901, question_no: 1, answer: "1", omr: null }],
        }));
        await page.route(url => url.pathname.endsWith(`/submissions/exams/${EXAM_ID}/candidates/`), route =>
          safeJson(route, {
            session_id: SESSION_ID,
            candidates: new URL(route.request().url()).searchParams.get("q") === "한별"
              ? [{ enrollment_id: 503, student_name: "김한별", already_matched: false }] : [],
          }));

        const identify = results.getByRole("button", { name: "3번 답안지 학생 확인" });
        await identify.click();
        const review = page.getByRole("dialog", { name: "OMR 검토", exact: true });
        if (width === 390) await review.getByRole("tab", { name: "확인", exact: true }).click();
        const search = review.getByRole("button", { name: "학생 검색·연결" });
        await search.click();
        const picker = page.getByRole("dialog", { name: "학생 선택" });
        const input = picker.getByRole("textbox", { name: "학생 검색" });
        await expect(input).toBeFocused();
        await input.fill("없는학생");
        await expect(picker.getByText("일치하는 학생이 없습니다.")).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(picker).toBeHidden();
        await expect(search).toBeFocused();
        await search.click();
        await input.fill("한별");
        await expect(picker.getByRole("button", { name: /김한별/ })).toBeVisible();
        await input.press("Enter");
        const student = review.locator(".orw-identifier__picked");
        await expect(student).toContainText("김한별");
        if (width === 1366) {
          const choice = review.locator(".orw-q-row").getByRole("button", { name: "2", exact: true });
          await choice.click();
          await expect(choice).toHaveAttribute("aria-pressed", "true");
          await page.setViewportSize({ width: 390, height: 844 });
          await expect(page.locator(".scores-management > summary")).toContainText("차시·성적 작업");
          await review.getByRole("tab", { name: "확인", exact: true }).click();
          await expect(student).toBeVisible();
          await expect(choice).toHaveAttribute("aria-pressed", "true");
          await page.setViewportSize({ width, height: 900 });
          await expect(page.locator(".scores-primary-actions")).toBeVisible();
          await expect(student).toContainText("김한별");
          await expect(choice).toHaveAttribute("aria-pressed", "true");
        }
        await page.keyboard.press("Escape");
        const discard = page.getByRole("alertdialog", { name: "변경 사항 닫기" });
        await discard.getByRole("button", { name: "계속 편집" }).click();
        await expect(review.locator(".orw-identifier__picked")).toContainText("김한별");
        await review.getByRole("button", { name: "닫기", exact: true }).click();
        await discard.getByRole("button", { name: "닫기", exact: true }).click();
        await expect(review).toBeHidden();
        await expect(results.getByRole("listitem")).toHaveCount(3);
        await expect(identify).toBeEnabled();
      }
      await pending.getByRole("button", { name: /1칸 입력/ }).click();
      const input = pending.getByLabel("32번 점수");
      const save = pending.getByRole("button", { name: "점수 저장" });
      await input.fill("11");
      await save.click();
      await expect(input).toHaveAttribute("aria-invalid", "true");
      expect(attempts).toBe(0);
      await input.fill("9");
      await save.click();
      await expect(pending.getByRole("alert")).toContainText("다시 저장");
      await expect(input).toHaveValue("9");
      await expect.poll(() => pending.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      await results.screenshot({ path: testInfo.outputPath(`omr-recovery-${size}.png`) });
      previewReady = true;
      await pending.getByRole("button", { name: "다시 불러오기" }).click();
      await expect(pending.getByRole("img", { name: "제출된 답안지" })).toBeVisible();
      await pending.getByRole("button", { name: "점수란 확대" }).click();
      await expect.poll(() => pending.getByLabel("답안지 이미지").evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
      await pending.getByRole("button", { name: "전체 보기" }).click();
      await expect(input).toHaveValue("9");
      await save.click();
      await expect(input).toHaveValue("9");
      await pending.getByRole("button", { name: "최신 결과 보기" }).click();
      await page.getByRole("button", { name: "입력 버리기", exact: true }).click();
      await pending.getByRole("button", { name: /1칸 입력/ }).click();
      await input.fill("9");
      await save.click();
      await expect(pending).toContainText("33 / 50");
      await expect(input).toHaveCount(0);
      await results.screenshot({ path: testInfo.outputPath(`omr-final-${size}.png`) });
      if (!mobile) await dialog.getByRole("button", { name: "닫기", exact: true }).click();
      await page.reload();
      if (!mobile) await openOmrUpload(page);
      await expect(pending).toContainText("33 / 50");
      expect(attempts).toBe(3);
      expect(await page.evaluate(() => JSON.stringify([sessionStorage, localStorage]))).not.toMatch(/강한별|정아름|version-[12]/);
    });
  }

  test.skip(
    !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE),
    "OMR durable progress route-mock is local-only",
  );

  test.use({
    viewport: { width: 1366, height: 900 },
    serviceWorkers: "block",
  });

  test.beforeEach(async ({ page }) => {
    page.setDefaultNavigationTimeout(30_000);
  });

  for (const width of [1366, 390]) {
    test(`@omr-grading-attention ${width}px 처리 완료와 검토 대기를 구분하고 정본 새로고침으로 해소한다`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      // Real backend shape for a matched strong multi-mark: Submission DONE,
      // ExamResult DRAFT, no canonical Result yet (backend detector test :271).
      const batch = {
        ...batchSummary({ terminal: true }), total_count: 1,
        counts: { ...batchSummary().counts, pending_admission: 0, received: 0,
          processing: 0, completed: 1 },
        failed_ordinals: [], grading_counts: { completed: 0, subjective_pending: 0,
          manual_review_required: 0, grading_pending: 1 },
        overall_status: "completed",
      };
      const api = await installDashboardApi(page, { batch, reviewFlow: true });
      await page.goto(`${BASE}/workspace/dashboard`, { waitUntil: "domcontentloaded" });
      let task = await openWorkbox(page, 1);
      await expect(task.locator(".async-status-bar__status-badge")).toHaveText("검토 필요");
      await expect(task).toContainText("채점 확인 필요 1");
      await expect(task.locator(".async-status-bar__item-icon--success")).toHaveCount(0);
      await expect(page.locator(".app-header__workboxBtn--done")).toHaveCount(0);
      await expect(page.getByText("OMR 처리가 모두 끝났습니다.", { exact: true })).toHaveCount(0);
      await expect(page.getByText("OMR 처리는 끝났습니다. 채점 확인이 필요한 답안지가 있습니다.", { exact: true })).toBeVisible();
      await expect.poll(() => api.counts().completionClaims).toBe(1);
      expect(await task.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: testInfo.outputPath(`omr-grading-attention-${width}.png`), fullPage: true });
      await expect(page.getByRole("button", { name: "완료된 항목 지우기", exact: true })).toBeDisabled();
      await expect(task).toBeVisible();
      const reviewButton = task.getByRole("button", { name: "OMR 검토", exact: true });
      const reviewSize = await reviewButton.evaluate((button) => ({
        width: button.clientWidth, height: button.clientHeight,
      }));
      if (width === 390) {
        const removeButton = task.getByRole("button", { name: "목록에서 제거", exact: true });
        expect(await removeButton.evaluate((button) => Math.min(button.clientWidth, button.clientHeight))).toBeGreaterThanOrEqual(44);
      }
      // The adjacent remove button must not intercept the review button's right edge.
      await reviewButton.click({ position: { x: reviewSize.width - 2, y: reviewSize.height / 2 } });
      await expect(page.getByRole("dialog", { name: "OMR 검토" })).toBeVisible();
      // Teacher completion is server-owned. The existing Workbox refresh must
      // consume its new canonical state, not infer it from opening review.
      batch.grading_complete = true; batch.grading_status = "completed";
      batch.completion_notice_claimed = true;
      batch.grading_counts = { completed: 1, subjective_pending: 0, manual_review_required: 0, grading_pending: 0 };
      await page.getByRole("dialog", { name: "OMR 검토" }).getByRole("button", { name: "닫기", exact: true }).click();
      const panel = await openWorkboxPanel(page);
      await panel.getByRole("button", { name: "새로고침", exact: true }).click();
      task = panel.locator(".async-status-bar__item").filter({ hasText: "OMR 1장" });
      await expect(task.locator(".async-status-bar__status-badge")).toHaveText("완료");
      await expect(task.getByText("채점 확인 필요 1", { exact: true })).toHaveCount(0);
      await page.reload({ waitUntil: "domcontentloaded" });
      task = await openWorkbox(page, 1);
      await expect(task.locator(".async-status-bar__status-badge")).toHaveText("완료");
      await expect(page.locator(".app-header__workboxBtn--done")).toHaveCount(1);
      await page.screenshot({ path: testInfo.outputPath(`omr-grading-final-${width}.png`), fullPage: true });
      await page.getByRole("button", { name: "완료된 항목 지우기", exact: true }).click();
      await expect(task).toHaveCount(0);
    });

    test(`@omr-grading-attention ${width}px 일괄 완료 제거는 검토 대기를 남기고 명시적 개별 제거는 허용한다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const review = batchSummary({ terminal: true, subjectivePending: true, claimed: true });
      review.grading_status = "pending"; review.grading_counts.subjective_pending = 0;
      review.grading_counts.manual_review_required = 22;
      const final = { ...batchSummary({ terminal: true, subjectivePending: true, claimed: true }),
        id: "12345678-1234-4234-8234-123456789abd", total_count: 2, grading_complete: true,
        grading_status: "completed", counts: { ...review.counts, completed: 2 },
        grading_counts: { completed: 2, subjective_pending: 0, manual_review_required: 0, grading_pending: 0 },
      };
      await installDashboardApi(page, { batch: review, extraBatch: final });
      await page.goto(`${BASE}/workspace/dashboard`, { waitUntil: "domcontentloaded" });
      const reviewTask = await openWorkbox(page);
      await expect(reviewTask.locator(".async-status-bar__status-badge")).toHaveText("검토 필요");
      const panel = page.locator(".alarm-panel--workbox-style");
      await expect(panel).toBeVisible();
      await panel.getByRole("button", { name: "완료된 항목 지우기", exact: true }).click();
      await expect(panel.locator(".async-status-bar__item").filter({ hasText: "OMR 2장" })).toHaveCount(0);
      await expect(reviewTask).toBeVisible();
      await expect(panel.getByRole("button", { name: "완료된 항목 지우기", exact: true })).toBeDisabled();
      await reviewTask.getByRole("button", { name: "목록에서 제거", exact: true }).click();
      await expect(reviewTask).toHaveCount(0);
    });

    for (const mode of ["final", "legacy", "failed", "mixed"] as const) {
      test(`@omr-grading-controls ${width}px ${mode} 기존 완료·실패·재시도 계약`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        const batch = batchSummary({ terminal: true, subjectivePending: true, claimed: true });
        batch.grading_status = "completed"; batch.grading_complete = true;
        batch.grading_counts = { completed: 22, subjective_pending: 0, manual_review_required: 0, grading_pending: 0 };
        batch.subjective_pending_ordinals = [];
        if (mode === "legacy") {
          const legacy = batch as Partial<typeof batch>;
          delete legacy.grading_complete; delete legacy.grading_status; delete legacy.grading_counts;
        } else if (mode === "failed" || mode === "mixed") {
          batch.counts.completed = mode === "failed" ? 0 : 21;
          batch.counts.failed = mode === "failed" ? 22 : 1;
          batch.failed_ordinals = mode === "failed" ? Array.from({ length: 22 }, (_, i) => i + 1) : [22];
          batch.grading_complete = false; batch.grading_status = "pending";
          batch.grading_counts.completed = 0;
          batch.grading_counts.manual_review_required = mode === "mixed" ? 21 : 0;
        }
        if (mode !== "legacy") batch.completion_notice_claimed = false;
        const api = await installDashboardApi(page, { batch });
        await page.goto(`${BASE}/workspace/dashboard`, { waitUntil: "domcontentloaded" });
        const task = await openWorkbox(page);
        await expect(task.locator(".async-status-bar__status-badge")).toHaveText(
          mode === "failed" || mode === "mixed" ? "실패" : "완료",
        );
        await expect(task.getByRole("button", { name: "OMR 검토", exact: true })).toBeVisible();
        if (mode === "failed" || mode === "mixed") {
          await expect(task.getByRole("button", { name: "재처리 요청", exact: true })).toBeEnabled();
          await expect(task.getByRole("button", { name: "목록에서 제거", exact: true })).toHaveAttribute("title", "목록에서 제거");
          await expect(task).toContainText(`실패 ${batch.counts.failed}`);
        }
        if (mode === "mixed") await expect(task).toContainText("채점 확인 필요 21");
        else await expect(task.getByText(/채점 확인 필요/)).toHaveCount(0);
        if (mode === "final") {
          await expect.poll(() => api.counts().completionClaims).toBe(1);
          await expect(page.getByText("OMR 처리가 모두 끝났습니다.", { exact: true })).toBeVisible();
        } else if (mode !== "legacy") {
          await expect.poll(() => api.counts().completionClaims).toBe(1);
          await expect(page.getByText("OMR 처리가 끝났습니다. 실패 항목을 확인해 주세요.", { exact: true })).toBeVisible();
        }
      });
    }

    test(`${width}px 오래된 OMR 식별 대기를 남은 처리 시간으로 추정하지 않는다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const initial = batchSummary();
      const api = await installDashboardApi(page, {
        reviewFlow: true,
        batch: {
          ...initial,
          total_count: 20,
          counts: {
            ...initial.counts,
            pending_admission: 0,
            received: 0,
            processing: 17,
            needs_identification: 3,
          },
          pending_admission_ordinals: [],
          overall_status: "processing",
          created_at: new Date(Date.now() - 75 * 60_000).toISOString(),
        },
      });
      await page.goto(`${BASE}/workspace/dashboard`, { waitUntil: "domcontentloaded" });

      for (const reload of [false, true]) {
        if (reload) await page.reload({ waitUntil: "domcontentloaded" });
        const task = await openWorkbox(page, 20);
        await expect(task).toContainText("처리 중 17");
        await expect(task).toContainText("식별 필요 3");
        await expect(task).toContainText("15%");
        await expect(task.locator(".async-status-bar__item-remaining")).toHaveCount(0);
        await expect(task.getByRole("button", { name: "OMR 검토" })).toBeEnabled();
      }
      expect(api.counts().completionClaims).toBe(0);
      expect(api.retryBodies()).toEqual([]);
      const task = page.locator(".async-status-bar__item").filter({ hasText: "OMR 20장" });
      await task.getByRole("button", { name: "OMR 검토" }).click();
      await expect(page).toHaveURL(new RegExp(`/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores$`));
      await expect(page.getByRole("dialog", { name: "OMR 검토" })).toBeVisible();
    });
  }

  test("차시 없는 이전 OMR 등록은 기존 스캔 화면을 열 수 있다", async ({ page }) => {
    await installDashboardApi(page, { batch: batchSummary({ legacy: true }) });
    await page.goto(`${BASE}/workspace/dashboard`, { waitUntil: "domcontentloaded" });

    const task = await openWorkbox(page);
    await task.getByRole("button", { name: "OMR 검토" }).click();
    await expect(page).toHaveURL(new RegExp(`/workspace/mobile/exams/${EXAM_ID}/omr$`));
  });

  test("GET 복구는 읽기 전용이고 terminal 최초 관찰만 1회 claim한다", async ({ page }) => {
    const api = await installDashboardApi(page, { reviewFlow: true });
    await page.goto(`${BASE}/workspace/dashboard`, { waitUntil: "domcontentloaded" });

    let task = await openWorkbox(page);
    await expect(task).toContainText("접수 대기 1");
    await expect(task).toContainText("접수 완료 1");
    await expect(task).toContainText("처리 중 20");
    expect(api.counts().listGets).toBeGreaterThanOrEqual(1);
    expect(api.counts().detailGets).toBeGreaterThanOrEqual(1);
    expect(api.counts().completionClaims).toBe(0);

    await page.reload({ waitUntil: "domcontentloaded" });
    task = await openWorkbox(page);
    await expect(task).toContainText("처리 중 20");
    expect(api.counts().completionClaims).toBe(0);

    api.finish();
    await page.reload({ waitUntil: "domcontentloaded" });
    task = await openWorkbox(page);
    await expect(task).toContainText("완료 20");
    await expect(task).toContainText("식별 필요 1");
    await expect(task).toContainText("실패 1");
    await expect.poll(() => api.counts().completionClaims).toBe(1);

    await page.reload({ waitUntil: "domcontentloaded" });
    task = await openWorkbox(page);
    await expect(task).toContainText("완료 20");
    expect(api.counts().completionClaims).toBe(1);

    await task.getByRole("button", { name: "OMR 검토" }).click();
    await expect(page).toHaveURL(
      new RegExp(`/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores$`),
    );
    await expect(page.getByRole("dialog", { name: "OMR 검토" })).toBeVisible();
  });

  test("OMR 처리가 끝나도 서술형 채점 대기를 표시하고 해당 차시로 연결한다", async ({ page }) => {
    const api = await installDashboardApi(page, { subjectivePending: true });
    api.finish();
    await page.goto(`${BASE}/workspace/dashboard`, { waitUntil: "domcontentloaded" });
    const task = await openWorkbox(page);
    await expect(task).toContainText("OMR 처리 완료 22");
    await expect(task).toContainText("서술형 입력 필요 22");
    await task.getByRole("button", { name: "서술형 점수 입력" }).click();
    await expect(page).toHaveURL(new RegExp(`/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores\\?gradingExamId=${EXAM_ID}`));
  });

  test("작업 상태 목록의 loading/error/empty를 구분하고 수동 복구한다", async ({ page }) => {
    const api = await installDashboardApi(page, {
      empty: true,
      holdListFailure: true,
      listDelayMs: 1500,
    });
    await page.goto(`${BASE}/workspace/dashboard`, { waitUntil: "domcontentloaded" });

    const panel = await openWorkboxPanel(page);
    await expect(panel.getByRole("status")).toContainText("불러오는 중");
    await expect(panel.getByRole("alert")).toContainText("불러오지 못했습니다");
    await expect(panel.getByText("작업박스가 비어 있습니다")).toHaveCount(0);

    api.releaseListFailure();
    await panel.getByRole("button", { name: "새로고침" }).click();
    await expect(panel.getByText("작업박스가 비어 있습니다")).toBeVisible();
    await expect(panel.getByRole("alert")).toHaveCount(0);
  });

  test("수동 새로고침 실패를 성공으로 알리지 않고 다음 성공만 표시한다", async ({ page }) => {
    const api = await installDashboardApi(page, {
      empty: true,
      listDelayMs: 500,
    });
    await page.goto(`${BASE}/workspace/dashboard`, { waitUntil: "domcontentloaded" });

    const panel = await openWorkboxPanel(page);
    const refresh = panel.getByRole("button", { name: "새로고침" });
    const successToast = page.getByText("작업박스를 새로고침했습니다.");
    await expect(panel.getByText("작업박스가 비어 있습니다")).toBeVisible();
    await expect(successToast).toHaveCount(0);

    api.setListFailure(true);
    await refresh.click();
    await expect(refresh).toBeDisabled();
    await expect(refresh).toBeEnabled();
    await expect(panel.getByRole("alert")).toContainText("불러오지 못했습니다");
    const successShownDuringFailure = await page.evaluate((text) => new Promise<boolean>((resolve) => {
      const hasText = () => document.body.textContent?.includes(text) ?? false;
      if (hasText()) {
        resolve(true);
        return;
      }
      const observer = new MutationObserver(() => {
        if (!hasText()) return;
        observer.disconnect();
        resolve(true);
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      window.setTimeout(() => {
        observer.disconnect();
        resolve(false);
      }, 1_000);
    }), "작업박스를 새로고침했습니다.");
    expect(successShownDuringFailure).toBe(false);

    api.setListFailure(false);
    await refresh.click();
    await expect(panel.getByText("작업박스가 비어 있습니다")).toBeVisible();
    await expect(panel.getByRole("alert")).toHaveCount(0);
    await expect(successToast).toBeVisible();
  });

  test("처리 실패와 접수 실패 ordinal만 재시도 계약으로 전달한다", async ({ page }) => {
    const api = await installDashboardApi(page, { admissionFailure: true });
    api.finish();
    await page.goto(`${BASE}/workspace/dashboard`, { waitUntil: "domcontentloaded" });

    const task = await openWorkbox(page);
    await expect(task).toContainText("실패 2");
    await task.getByRole("button", { name: "재처리 요청" }).click();

    await expect.poll(() => api.retryBodies()).toEqual([[22, 21]]);
    await expect(page).toHaveURL(
      new RegExp(`/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores\\?omrRetryBatchId=${BATCH_ID}&omrRetryExamId=${EXAM_ID}`),
    );
  });

  test("22개 파일을 한 multipart로 접수하고 업로드를 AI 완료로 표시하지 않는다", async ({ page }) => {
    const api = await installDashboardApi(page, { uploadFlow: true });
    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );

    await openOmrUpload(page);
    const dialog = page.getByRole("dialog").filter({ hasText: "OMR 스캔 등록" });
    await expect(dialog).toBeVisible();
    await dialog.locator('input[type="file"]').setInputFiles(
      Array.from({ length: 22 }, (_, index) => ({
        name: `scan-${index + 1}.jpg`,
        mimeType: "image/jpeg",
        buffer: Buffer.from(`scan-${index + 1}`),
      })),
    );
    await dialog.getByRole("button", { name: "올리고 채점하기" }).click();
    await expect(dialog.getByText("접수 확인 22장", { exact: false })).toBeVisible();

    const { uploadPosts, uploadBodies } = api.uploadState();
    expect(uploadPosts).toBe(1);
    expect(uploadBodies[0].match(/name="files"/g)).toHaveLength(22);
    expect(uploadBodies[0].match(/name="item_ordinals"/g)).toHaveLength(22);
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("scan-1.jpg");

    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    const task = await openWorkbox(page);
    await expect(task.getByText("접수 완료 22", { exact: true })).toBeVisible();
    await expect(task.getByText("완료 22", { exact: true })).toHaveCount(0);
  });

  for (const width of [1366, 390]) {
    test(`여러 쪽 조립 · 중복 제거와 누락 보완 후 한 부 접수 ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const api = await installDashboardApi(page, { uploadFlow: true });
      await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
        { waitUntil: "domcontentloaded" });
      await openOmrUpload(page);
      const dialog = page.getByRole("dialog").filter({ hasText: "OMR 스캔 등록" });
      await dialog.getByText("여러 쪽 답안지 조립 · Beta").click();
      const file = dialog.getByLabel("묶음 스캔 PDF");
      await file.setInputFiles(await packetScan(2, 2));
      const duplicate = dialog.getByText(/1쪽 누락, 2쪽 중복/);
      await expect(duplicate).toBeVisible({ timeout: 20_000 });
      await duplicate.click();
      await dialog.getByRole("button", { name: "빼기", exact: true }).first().click();
      await expect(dialog.getByText(/묶음 ABCDE012345678 · 1쪽 누락$/)).toBeVisible();
      await file.setInputFiles(await packetScan(1));
      const add = dialog.getByRole("button", { name: "완성된 1부를 등록 목록에 추가" });
      await expect(add).toBeEnabled({ timeout: 15_000 });
      expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2);
      await add.click();
      await expect(dialog.locator(".admin-omr-upload__file")).toHaveCount(1);
      await dialog.getByRole("button", { name: "올리고 채점하기" }).click();
      await expect.poll(() => api.uploadState().uploadPosts).toBe(1);
      const body = api.uploadState().uploadBodies[0];
      expect(multipartFieldValues(body, "packet_fronts")).toEqual(["H1:801:ABCDE012345678:12:AAAABBBBCCCCDDDDEEEE"]);
    });
  }

  test("등록 전 파일을 이동·회전·삭제한 순서와 이미지로 접수한다", async ({ page }) => {
    const api = await installDashboardApi(page, { uploadFlow: true });
    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await openOmrUpload(page);
    const dialog = page.getByRole("dialog").filter({ hasText: "OMR 스캔 등록" });
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    await dialog.locator('input[type="file"]').setInputFiles([
      { name: "first.png", mimeType: "image/png", buffer: png },
      { name: "second.png", mimeType: "image/png", buffer: png },
      { name: "remove.png", mimeType: "image/png", buffer: png },
    ]);

    const first = dialog.locator(".admin-omr-upload__file").filter({ hasText: "first.png" });
    await first.getByRole("button", { name: "아래로 이동" }).click();
    await first.getByRole("button", { name: "오른쪽 회전" }).click();
    await expect(first.getByText("업로드 회전 90°", { exact: true })).toBeVisible();
    await dialog.locator(".admin-omr-upload__file").filter({ hasText: "remove.png" })
      .getByRole("button", { name: "삭제" }).click();
    await dialog.getByRole("button", { name: "올리고 채점하기" }).click();

    await expect.poll(() => api.uploadState().uploadPosts).toBe(1);
    const body = api.uploadState().uploadBodies[0];
    expect(body.match(/name="files"/g)).toHaveLength(2);
    expect(body).not.toContain("remove.png");
    expect(body.indexOf("second.png")).toBeLessThan(body.indexOf("first.png"));
    expect(multipartFieldValues(body, "item_ordinals")).toEqual(["1", "2"]);
  });

  test("형식을 보내지 않는 스캐너의 PNG·PDF를 선택하고 PNG를 회전한다", async ({ page }) => {
    const api = await installDashboardApi(page, { uploadFlow: true });
    await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
    await openOmrUpload(page);
    const dialog = page.getByRole("dialog").filter({ hasText: "OMR 스캔 등록" });
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    await dialog.locator('input[type="file"]').setInputFiles([
      { name: "scanner.png", mimeType: "application/octet-stream", buffer: png },
      { name: "scan.pdf", mimeType: "application/octet-stream", buffer: Buffer.from("%PDF-1.4\n") },
    ]);
    const scanner = dialog.getByRole("listitem").filter({ hasText: "scanner.png" });
    await scanner.getByRole("button", { name: "오른쪽 회전" }).click();
    await expect(scanner).toContainText("업로드 회전 90°");
    await dialog.getByRole("button", { name: "올리고 채점하기" }).click();
    await expect(dialog.getByText("접수 확인 2장", { exact: false })).toBeVisible();
    const upload = api.uploadState();
    expect(upload).toMatchObject({ initializePosts: 1, uploadPosts: 1 });
    expect(upload.uploadBodies[0]).toMatch(/filename="scanner\.png"\r\nContent-Type: image\/png/i);
    expect(upload.uploadBodies[0]).toContain('filename="scan.pdf"');
    expect(multipartFieldValues(upload.uploadBodies[0], "item_ordinals")).toEqual(["1", "2"]);
  });

  for (const width of [1366, 390]) {
    test(`${width}px HEIC 사진을 미리 보고 회전한 JPEG로 접수한다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const api = await installDashboardApi(page, { uploadFlow: true });
      await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
      await openOmrUpload(page);
      await applyHomeworkPreviewCsp(page);
      const dialog = page.getByRole("dialog").filter({ hasText: "OMR 스캔 등록" });
      const input = dialog.locator('input[type="file"]');
      await expect(input).toHaveAttribute("accept", /\.heic/);
      await input.setInputFiles({ name: "phone.heic", mimeType: "", buffer: homeworkHeic });
      const row = dialog.getByRole("listitem").filter({ hasText: "phone.heic" });
      await row.scrollIntoViewIfNeeded();
      const preview = row.locator("img");
      await expect.poll(async () => (await preview.count()) > 0
        && await preview.evaluate((image) => (image as HTMLImageElement).naturalWidth > 0)).toBe(true);
      await row.getByRole("button", { name: "오른쪽 회전" }).click();
      await expect(row).toContainText("업로드 회전 90°");

      const capturedFiles = await page.evaluateHandle(() => {
        const files: File[] = [];
        const original = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.send = function (body) {
          if (body instanceof FormData && body.has("item_ordinals")) {
            const file = body.get("files");
            if (file instanceof File) files.push(file);
            XMLHttpRequest.prototype.send = original;
          }
          return original.call(this, body);
        };
        return files;
      });
      await dialog.getByRole("button", { name: "올리고 채점하기" }).click();
      await expect(dialog.getByText("접수 확인 1장", { exact: false })).toBeVisible();
      const encoded = await capturedFiles.evaluate(async ([file]) => {
        if (!file) throw new Error("No image was sent in the OMR multipart request");
        const image = await createImageBitmap(file);
        const result = { filename: file.name, mimeType: file.type, size: file.size, dimensions: [image.width, image.height] };
        image.close();
        return result;
      });
      await capturedFiles.dispose();
      expect(encoded).toMatchObject({ filename: "phone.jpg", mimeType: "image/jpeg", dimensions: [360, 640] });
      expect(encoded.size).toBeGreaterThan(0);
      const upload = api.uploadState();
      expect(upload).toMatchObject({ initializePosts: 1, uploadPosts: 1 });
      expect(upload.uploadBodies[0]).toContain('filename="phone.jpg"');
    });

    test(`${width}px OMR 올리고 채점하기 응답이 끊겨도 기존 작업에 두 장을 접수한다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const api = await installDashboardApi(page, { uploadFlow: true, failFirstInitializeAfterCreation: true });
      await page.goto(
        `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
        { waitUntil: "domcontentloaded" },
      );
      await openOmrUpload(page);
      const dialog = page.getByRole("dialog").filter({ hasText: "OMR 스캔 등록" });
      await dialog.locator('input[type="file"]').setInputFiles(
        ["retry-a.jpg", "retry-b.jpg"].map((name) => ({
          name, mimeType: "image/jpeg", buffer: Buffer.from(name),
        })),
      );
      const start = dialog.getByRole("button", { name: "올리고 채점하기" });
      await start.click();
      await expectOmrUploadRetry(dialog);
      await expect(dialog.locator(".admin-omr-upload__file")).toHaveCount(2);
      expect(api.uploadState()).toMatchObject({ initializePosts: 1, initializedBatchCount: 1, uploadPosts: 0 });

      await start.click();
      await expect(dialog.getByText("접수 확인 2장", { exact: false })).toBeVisible();
      const upload = api.uploadState();
      const requestId = upload.initializeRequestIds[0];
      expect(requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(upload.initializeRequestIds).toEqual([requestId, requestId]);
      expect(upload).toMatchObject({ initializePosts: 2, initializedBatchCount: 1, uploadPosts: 1 });
      expect(multipartFieldValues(upload.uploadBodies[0], "batch_id")).toEqual([BATCH_ID]);
      expect(multipartFieldValues(upload.uploadBodies[0], "item_ordinals")).toEqual(["1", "2"]);
    });
  }

  for (const width of [1366, 390]) {
  test(`${width}px 중단된 접수 응답은 서버 ordinal을 복구해 22번만 명시 재선택한다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const api = await installDashboardApi(page, {
      uploadFlow: true,
      failFirstUploadAfterPartialAdmission: true,
    });
    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );

    await openOmrUpload(page);
    const dialog = page.getByRole("dialog").filter({ hasText: "OMR 스캔 등록" });
    const input = dialog.locator('input[type="file"]');
    await input.setInputFiles(
      Array.from({ length: 22 }, (_, index) => ({
        name: `partial-${index + 1}.jpg`,
        mimeType: "image/jpeg",
        buffer: Buffer.from(`partial-${index + 1}`),
      })),
    );
    await dialog.getByRole("button", { name: "올리고 채점하기" }).click();
    await expect(dialog.getByText("서버의 접수 결과를 복구했습니다", { exact: false })).toBeVisible();
    await expect(dialog.locator(".admin-omr-upload__file")).toHaveCount(0);

    const ledger = dialog.getByLabel("답안지별 접수 내역");
    await ledger.locator("summary").click();
    await expect(ledger.getByRole("listitem")).toHaveCount(22);
    await expect(ledger.getByRole("listitem").first()).toContainText("접수 완료");
    await expect(ledger.getByRole("listitem").first()).toContainText("partial-1.jpg");
    await expect(ledger.getByRole("listitem").last()).toContainText("접수 대기");
    await expect(ledger.getByRole("listitem").last()).toContainText("partial-22.jpg");
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    const task = await openWorkbox(page);
    const restoredLedger = task.getByLabel("답안지별 접수 내역");
    const currentUrl = page.url();
    await restoredLedger.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(restoredLedger.getByRole("listitem")).toHaveCount(22);
    await expect(restoredLedger.getByRole("listitem").last()).toContainText("접수 대기");
    await expect(restoredLedger).not.toContainText("partial-1.jpg");
    expect(page.url()).toBe(currentUrl);
    expect(await task.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    expect(await restoredLedger.getByRole("listitem").first().evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    )).toBeLessThanOrEqual(1);
    await page.screenshot({ path: `test-results/omr-ledger-${width}.png`, fullPage: true });
    await openResumeOmrUpload(page);

    await input.setInputFiles({
      name: "partial-22-retry.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("partial-22-retry"),
    });
    await dialog.getByRole("button", { name: "미접수 파일 다시 접수" }).click();
    await expect(dialog.getByText("접수 확인 22장", { exact: false })).toBeVisible();

    const { uploadPosts, uploadBodies } = api.uploadState();
    expect(uploadPosts).toBe(2);
    expect(uploadBodies[1].match(/name="files"/g)).toHaveLength(1);
    expect(uploadBodies[1].match(/name="item_ordinals"/g)).toHaveLength(1);
    expect(uploadBodies[1]).toContain("22");
    expect(uploadBodies[1]).not.toContain("partial-1.jpg");
    await ledger.locator("summary").click();
    await expect(ledger.getByRole("listitem").last()).toContainText("접수 완료");
    await expect(ledger.getByRole("listitem").last()).toContainText("partial-22-retry.jpg");
  });
  }

  test("혼합 선택의 미지원 파일을 조용히 버리지 않고 전체 선택을 중단한다", async ({ page }) => {
    const api = await installDashboardApi(page, { uploadFlow: true });
    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );

    await openOmrUpload(page);
    const dialog = page.getByRole("dialog").filter({ hasText: "OMR 스캔 등록" });
    await dialog.locator('input[type="file"]').setInputFiles([
      ...Array.from({ length: 9 }, (_, index) => ({
        name: `scan-${index + 1}.jpg`,
        mimeType: "image/jpeg",
        buffer: Buffer.from(`scan-${index + 1}`),
      })),
      { name: "unsupported.txt", mimeType: "text/plain", buffer: Buffer.from("unsupported") },
    ]);

    await expect(dialog.getByText("10개 중 1개 파일 형식을 확인해 주세요.", { exact: true })).toBeVisible();
    await expect(dialog.locator(".admin-omr-upload__file")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "올리고 채점하기" })).toBeDisabled();
    expect(api.uploadState().initializePosts).toBe(0);
  });

  test("0바이트 스캔은 batch 예약 전에 전체 선택을 중단한다", async ({ page }) => {
    const api = await installDashboardApi(page, { uploadFlow: true });
    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );

    await openOmrUpload(page);
    const dialog = page.getByRole("dialog").filter({ hasText: "OMR 스캔 등록" });
    await dialog.locator('input[type="file"]').setInputFiles([
      { name: "valid.jpg", mimeType: "image/jpeg", buffer: Buffer.from("valid") },
      { name: "empty.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(0) },
    ]);

    await expect(dialog.getByText("빈 파일 1개가 있어 선택을 중단했습니다.", { exact: true })).toBeVisible();
    await expect(dialog.locator(".admin-omr-upload__file")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "올리고 채점하기" })).toBeDisabled();
    expect(api.uploadState().initializePosts).toBe(0);
  });

  test("재선택 파일을 삭제 후 추가해도 서버 ordinal 슬롯은 중복되지 않는다", async ({ page }) => {
    const api = await installDashboardApi(page, { resumeOrdinals: [21, 22] });
    const dialog = await openResumeOmrUpload(page);
    const input = dialog.locator('input[type="file"]');
    await expect(input).toBeEnabled();
    await input.setInputFiles([
      { name: "resume-21.jpg", mimeType: "image/jpeg", buffer: Buffer.from("resume-21") },
      { name: "resume-22.jpg", mimeType: "image/jpeg", buffer: Buffer.from("resume-22") },
    ]);
    await dialog.locator(".admin-omr-upload__file").filter({ hasText: "resume-21.jpg" })
      .getByRole("button", { name: "삭제" }).click();
    await input.setInputFiles({
      name: "resume-21-reselected.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("resume-21-reselected"),
    });
    await dialog.getByRole("button", { name: "미접수 파일 다시 접수" }).click();

    await expect.poll(() => api.uploadState().uploadPosts).toBe(1);
    const ordinals = multipartFieldValues(api.uploadState().uploadBodies[0], "item_ordinals");
    expect(ordinals).toEqual(["22", "21"]);
    expect(new Set(ordinals).size).toBe(ordinals.length);
    expect(ordinals.every((value) => Number.isFinite(Number(value)))).toBe(true);
  });

  test("손상된 HEIC 재선택 중에는 기존 작업을 조회 완료로 바꾸지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const api = await installDashboardApi(page, { resumeOrdinals: [21, 22] });
    const dialog = await openResumeOmrUpload(page);
    const input = dialog.locator('input[type="file"]');
    await expect(input).toBeEnabled();
    await input.setInputFiles([
      { name: "broken.heic", mimeType: "image/heic", buffer: Buffer.from("damaged HEIC") },
      { name: "kept.heic", mimeType: "image/heic", buffer: homeworkHeic },
    ]);
    const resume = dialog.getByRole("button", { name: "미접수 파일 다시 접수" });
    await resume.click();
    await expect(dialog.getByText(/1개 사진을 읽거나 회전하지 못했습니다/)).toBeVisible();
    expect(api.uploadState()).toMatchObject({ initializePosts: 0, uploadPosts: 0 });
    const broken = dialog.getByRole("listitem").filter({ hasText: "broken.heic" });
    await expect(broken).toContainText("실패");
    await expect(dialog.getByRole("listitem").filter({ hasText: "kept.heic" })).toContainText("22번 답안지");
    await broken.getByRole("button", { name: "삭제" }).click();
    await input.setInputFiles({ name: "replacement.heif", mimeType: "application/octet-stream", buffer: homeworkHeic });
    await resume.click();
    await expect.poll(() => api.uploadState().uploadPosts).toBe(1);
    const body = api.uploadState().uploadBodies[0];
    expect(body).toContain('filename="replacement.jpg"');
    expect(body).toContain('filename="kept.jpg"');
    expect(multipartFieldValues(body, "item_ordinals")).toEqual(["22", "21"]);
    expect(api.uploadState().initializePosts).toBe(0);
  });

  for (const width of [1366, 390]) {
    test(`${width}px 재접수에서 전체 파일을 다시 골라도 미접수 파일과 순서를 고쳐 보낸다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const api = await installDashboardApi(page, { resumeOrdinals: [21, 22] });
      const dialog = await openResumeOmrUpload(page);
      const input = dialog.locator('input[type="file"]');
      await expect(input).toBeEnabled();
      await input.setInputFiles([
        "received-first.pdf", "received-second.pdf", "remaining-22.pdf", "remaining-21.pdf",
      ].map((name) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(name) })));

      const rows = dialog.getByRole("list", { name: "선택한 OMR 파일" }).getByRole("listitem");
      const retry = dialog.getByRole("button", { name: "미접수 파일 다시 접수" });
      await expect(rows).toHaveCount(4);
      await expect(dialog.getByText(/미접수 2장만 남도록 이미 접수된 파일을 선택에서 빼고/)).toBeVisible();
      await expect(retry).toBeDisabled();
      expect(api.uploadState().uploadPosts).toBe(0);

      for (const name of ["received-first.pdf", "received-second.pdf"]) {
        await rows.filter({ hasText: name }).getByRole("button", { name: "선택에서 빼기" }).click();
      }
      await expect(rows.nth(0)).toContainText("remaining-22.pdf");
      await expect(rows.nth(0)).toContainText("21번 답안지");
      const move = rows.filter({ hasText: "remaining-21.pdf" }).getByRole("button", { name: "위로 이동" });
      await move.press("Enter");
      await expect(move).toBeFocused();
      await expect(move).toBeDisabled();
      const moveDown = rows.filter({ hasText: "remaining-21.pdf" }).getByRole("button", { name: "아래로 이동" });
      await moveDown.press("Enter");
      await expect(moveDown).toBeFocused();
      await expect(moveDown).toBeDisabled();
      await move.press("Enter");
      await expect(rows.nth(0)).toContainText("remaining-21.pdf");
      await expect(rows.nth(0)).toContainText("21번 답안지");
      await expect(rows.nth(1)).toContainText("remaining-22.pdf");
      await expect(rows.nth(1)).toContainText("22번 답안지");
      if (width === 390) {
        await page.setViewportSize({ width: 1100, height: 900 });
        await expect(page.locator(".scores-primary-actions")).toBeVisible();
        await expect(rows.nth(0)).toContainText("remaining-21.pdf");
        await expect(rows.nth(1)).toContainText("remaining-22.pdf");
      }
      await expect(retry).toBeEnabled();
      await retry.click();

      await expect.poll(() => api.uploadState().uploadPosts).toBe(1);
      const body = api.uploadState().uploadBodies[0];
      expect(multipartFieldValues(body, "item_ordinals")).toEqual(["21", "22"]);
      expect([...body.matchAll(/filename="([^"]+)"/g)].map((match) => match[1]))
        .toEqual(["remaining-21.pdf", "remaining-22.pdf"]);
      expect(api.uploadState().initializePosts).toBe(0);
      await expect.poll(() => api.uploadState().uploadResponses).toBe(1);
      await dialog.getByRole("button", { name: "닫기", exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(page).toHaveURL(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`);
    });
  }

  test("접수 완료 후 새 선택은 바로 새 batch와 유효 ordinal로 시작한다", async ({ page }) => {
    const api = await installDashboardApi(page, { uploadFlow: true });
    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await openOmrUpload(page);
    const dialog = page.getByRole("dialog").filter({ hasText: "OMR 스캔 등록" });
    const input = dialog.locator('input[type="file"]');
    await input.setInputFiles({
      name: "first-batch.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("first-batch"),
    });
    await dialog.getByRole("button", { name: "올리고 채점하기" }).click();
    await expect(dialog.getByText("접수 확인 1장", { exact: false })).toBeVisible();
    await input.setInputFiles({
      name: "second-batch.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("second-batch"),
    });
    await dialog.getByRole("button", { name: "올리고 채점하기" }).click();

    await expect.poll(() => api.uploadState().uploadPosts).toBe(2);
    const uploadState = api.uploadState();
    expect(uploadState.initializePosts).toBe(2);
    expect(uploadState.initializedBatchCount).toBe(2);
    expect(uploadState.initializeRequestIds.every(Boolean)).toBe(true);
    expect(multipartFieldValues(uploadState.uploadBodies[1], "item_ordinals")).toEqual(["1"]);
    expect(uploadState.uploadBodies[1]).not.toContain("NaN");
  });

  for (const scenario of [
    { name: "detail GET 실패", options: { failDetail: true } },
    { name: "시험 불일치", options: { resumeOrdinals: [21], detailExamId: EXAM_ID + 1 } },
    { name: "재선택 ordinal 없음", options: { resumeOrdinals: [] } },
  ] as const) {
    test(`query batch가 ${scenario.name}이면 업로드를 fail-closed한다`, async ({ page }) => {
      await installDashboardApi(page, scenario.options);
      const dialog = await openResumeOmrUpload(page);
      await expect(dialog.locator('input[type="file"]')).toBeDisabled();
      await expect(dialog.getByRole("button", { name: "올리고 채점하기" })).toBeDisabled();
    });
  }

  test("지연된 목록 hydration은 logout 뒤 다른 tenant 작업을 복원하지 않는다", async ({ page }) => {
    const api = await installDashboardApi(page, { holdListResponse: true });
    await page.goto(`${BASE}/workspace/dashboard`, { waitUntil: "domcontentloaded" });
    const panel = await openWorkboxPanel(page);
    await expect.poll(() => api.counts().listGets).toBe(1);

    await clearAndSwitchSessionInPlace(page, { userId: 98, tenantCode: "tenant-two" });
    const detailGetsBeforeRelease = api.counts().detailGets;

    api.releaseListResponse();
    await expect.poll(() => api.counts().listResponses).toBe(1);
    await settleBrowserFrames(page);
    expect(await emittedOmrTaskAfterSessionSwitch(page)).toBe(false);
    await expect(
      panel.locator(".async-status-bar__item").filter({ hasText: "OMR 22장" }),
    ).toHaveCount(0);
    expect(api.counts().detailGets).toBe(detailGetsBeforeRelease);
    await expect(page.getByText("OMR 처리가 끝났습니다.", { exact: false })).toHaveCount(0);
  });

  test("지연된 upload 응답은 logout 뒤 새 계정 작업을 복원하지 않는다", async ({ page }) => {
    const api = await installDashboardApi(page, {
      uploadFlow: true,
      holdUploadResponse: true,
    });
    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/scores`,
      { waitUntil: "domcontentloaded" },
    );
    await openOmrUpload(page);
    const dialog = page.getByRole("dialog").filter({ hasText: "OMR 스캔 등록" });
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "held-upload.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("held-upload"),
    });
    await dialog.getByRole("button", { name: "올리고 채점하기" }).click();
    await expect.poll(() => api.uploadState().uploadPosts).toBe(1);
    expect(api.uploadState().uploadResponses).toBe(0);

    await clearAndSwitchSessionInPlace(page, { userId: 97, tenantCode: "hakwonplus" });
    api.hideBatches();
    const detailGetsBeforeRelease = api.counts().detailGets;

    api.releaseUploadResponse();
    await expect.poll(() => api.uploadState().uploadResponses).toBe(1);
    await settleBrowserFrames(page);
    expect(await emittedOmrTaskAfterSessionSwitch(page)).toBe(false);
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    const panel = await openWorkboxPanel(page);
    await expect(
      panel.locator(".async-status-bar__item").filter({ hasText: "OMR 22장" }),
    ).toHaveCount(0);
    expect(api.counts().detailGets).toBe(detailGetsBeforeRelease);
    await expect(page.getByText("OMR 처리가 끝났습니다.", { exact: false })).toHaveCount(0);
  });

  test("지연된 retry 응답은 logout 뒤 새 계정 작업을 복원하지 않는다", async ({ page }) => {
    const api = await installDashboardApi(page, {
      admissionFailure: true,
      holdRetryResponse: true,
    });
    api.finish();
    await page.goto(`${BASE}/workspace/dashboard`, { waitUntil: "domcontentloaded" });
    const task = await openWorkbox(page);
    await task.getByRole("button", { name: "재처리 요청" }).click();
    await expect.poll(() => api.retryBodies().length).toBe(1);
    expect(api.retryResponses()).toBe(0);

    await clearAndSwitchSessionInPlace(page, { userId: 96, tenantCode: "hakwonplus" });
    api.hideBatches();
    const detailGetsBeforeRelease = api.counts().detailGets;

    api.releaseRetryResponse();
    await expect.poll(() => api.retryResponses()).toBe(1);
    await settleBrowserFrames(page);
    expect(await emittedOmrTaskAfterSessionSwitch(page)).toBe(false);
    await expect(
      page.locator(".async-status-bar__item").filter({ hasText: "OMR 22장" }),
    ).toHaveCount(0);
    expect(api.counts().detailGets).toBe(detailGetsBeforeRelease);
    await expect(page.getByText("개 항목의 재처리를 시작했습니다.", { exact: false })).toHaveCount(0);
  });

  test("완료 claim 대기 중 logout clear는 이전 작업과 toast를 복원하지 않는다", async ({ page }) => {
    const api = await installDashboardApi(page, { holdCompletionClaim: true });
    api.finish();
    await page.goto(`${BASE}/workspace/dashboard`, { waitUntil: "domcontentloaded" });
    await openWorkbox(page);
    await expect.poll(() => api.counts().completionClaims).toBe(1);
    const authGeneration = await page.evaluate(() => (
      localStorage.getItem("academy:auth-active-generation:v1")
    ));
    expect(authGeneration).toBeTruthy();

    const profileButton = page.locator(".app-header button")
      .filter({ hasText: /admin|사용자|원장|선생|관리자/i }).last();
    await profileButton.click();
    await page.getByRole("menuitem", { name: "로그아웃", exact: true }).click();
    await expect(page).toHaveURL(/\/login(?:\/hakwonplus)?/, { timeout: 15_000 });
    await page.evaluate(({ generation, jwt }) => {
      if (!generation) return;
      sessionStorage.setItem("tenantCode", "hakwonplus");
      localStorage.setItem(
        `academy:auth-tokens:v1:${generation}`,
        JSON.stringify({ access: jwt, refresh: `${jwt}-refresh`, generation }),
      );
    }, { generation: authGeneration, jwt: localJwt(99) });

    api.hideBatches();
    api.releaseCompletionClaim();
    await expect.poll(() => api.counts().completionClaimResponses).toBe(1);

    await page.route("**/api/v1/core/me/", async (route) => {
      await safeJson(route, {
        id: 99,
        username: "t1_admin99",
        name: "새 관리자",
        is_staff: true,
        is_superuser: true,
        tenantRole: "admin",
        must_change_password: false,
      });
    });
    const meResponse = page.waitForResponse((response) => (
      new URL(response.url()).pathname.endsWith("/api/v1/core/me/")
      && response.request().method() === "GET"
    ));
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await meResponse;
    await page.evaluate(() => {
      history.pushState({}, "", "/workspace/dashboard");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    const panel = await openWorkboxPanel(page);
    await expect(panel.locator(".async-status-bar__item").filter({ hasText: "OMR 22장" })).toHaveCount(0);
    await expect(page.getByText("OMR 처리가 끝났습니다. 실패 항목을 확인해 주세요.")).toHaveCount(0);
  });

  test("390px 작업박스에서 상태와 CTA가 가로로 잘리지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installDashboardApi(page);
    await page.goto(`${BASE}/workspace/dashboard`, { waitUntil: "domcontentloaded" });
    const task = await openWorkbox(page);

    const anchoredStatusBar = page.locator(".async-status-bar--anchor");
    await expect(
      anchoredStatusBar.locator(".async-status-bar__trigger, .async-status-bar__panel"),
    ).toHaveCount(0);
    await expect(
      page.locator(".async-status-bar__item").filter({ hasText: "OMR 22장" }),
    ).toHaveCount(1);

    await expect(task.getByRole("button", { name: "OMR 검토" })).toBeVisible();
    expect(await task.evaluate((element) => element.scrollWidth - element.clientWidth))
      .toBeLessThanOrEqual(1);
  });
});
