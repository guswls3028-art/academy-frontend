import { openAssessmentWorkAction } from "../helpers/openAssessmentWorkAction";
import { revealScoreManagement } from "../helpers/revealScoreManagement";
import { expectOmrUploadRetry } from "../helpers/omrUploadRetry";
/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * OMR 업로드/검토/재채점 실사용 canary.
 *
 * production-shaped development API로 격리 강의/차시/학생/혼합형 시험/OMR 스캔을
 * 만들고, 실제 업로드·AI worker·검토·서술형 수기 채점·재접속을 통과한 뒤
 * 학생/관리자 projection까지 확인한다.
 */
import { test, expect } from "../fixtures/strictTest";
import type { APIRequestContext, Locator, Page, Request, Response } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { PDFDocument, rgb } from "pdf-lib";
import { setTimeout as delay } from "node:timers/promises";
import type { OmrUploadBatchSummary } from "../../src/shared/api/contracts/submissions";
import { getApiBaseUrl, getBaseUrl, loginTokenViaRequest } from "../helpers/auth";
import { gotoAndSettle, waitForRenderSettled } from "../helpers/wait";
import { emitOmrCleanupStatus, safeLectureSessionDeleteBlocker } from "../helpers/releaseApiBoundary";
import { installQaStudentParentBoundary } from "../helpers/qaStudentParentScenario";

test.setTimeout(600_000);

const API = getApiBaseUrl().replace(/\/+$/, "");
const BASE = getBaseUrl("admin").replace(/\/+$/, "");
const CODE = process.env.E2E_TENANT_CODE?.trim() || "";
const ADMIN_USER = process.env.E2E_ADMIN_USER?.trim() || "";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS?.trim() || "";
const STUDENT_PASS = process.env.E2E_STUDENT_PASS?.trim() || "";
const TS = Date.now();
const TODAY_KST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());

const LECTURE_TITLE = `[E2E-${TS}] OMR실사용`;
const SESSION_TITLE = `[E2E-${TS}] OMR 1차시`;
// The tenant is disposable; use a normal title so analytics do not exclude the
// fixture as an E2E-tagged exam and accidentally make pending-score checks vacuous.
const EXAM_TITLE = `OMR 혼합형 실사용 검증 ${TS}`;
const STUDENT_NAME = `[E2E-${TS}] OMR학생`;
const STUDENT_USER = `e2eomr${String(TS).slice(-8)}`;
const CONTROLLED_PHONE = `010${String(TS).slice(-8)}`;
const EXPECTED_ANSWERS = Array.from({ length: 30 }, (_, index) => index === 8 ? "3,5" : String((index % 5) + 1));
const EXPECTED_OBJECTIVE_SCORE = 30;
const EXPECTED_WRITTEN_SCORES = [8, 9] as const;
const EXPECTED_SCORE = EXPECTED_OBJECTIVE_SCORE
  + EXPECTED_WRITTEN_SCORES.reduce((sum, score) => sum + score, 0);

function requireIsolatedScenario(): void {
  if (!/^qa-ymath-realuse-[a-z0-9-]+$/.test(CODE)) {
    throw new Error("OMR real-use requires an exact disposable qa-ymath-realuse-* tenant");
  }
  if (!STUDENT_PASS) {
    throw new Error("OMR real-use requires E2E_STUDENT_PASS from the isolated development scenario");
  }
  if (!ADMIN_USER || !ADMIN_PASS) {
    throw new Error("OMR real-use requires the configured isolated development admin credentials");
  }
}

type Tokens = { access: string; refresh: string };
type RealUseRole = "admin" | "teacher" | "staff" | "student" | "parent";
type BrowserAccountExpectation = {
  role: RealUseRole;
  username: string;
  password: string;
};
type CurrentUser = {
  tenantRole?: string | null;
  must_change_password?: boolean;
  first_login_guide_required?: boolean;
};

type CreatedState = {
  adminAccess?: string;
  lectureId?: number;
  emptyLectureId?: number;
  sessionId?: number;
  examId?: number;
  extraExamIds: number[];
  studentId?: number;
  enrollmentId?: number;
  sessionEnrollmentIds: number[];
  submissionIds: number[];
  scoreEditorClientIds: Set<string>;
  staffId?: number;
  staffAccess?: string;
  staffScoreEditorClientIds: Set<string>;
};

const created: CreatedState = { extraExamIds: [], sessionEnrollmentIds: [], submissionIds: [], scoreEditorClientIds: new Set(), staffScoreEditorClientIds: new Set() };

function headers(token: string, contentType = "application/json"): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": contentType,
    "X-Tenant-Code": CODE,
  };
}

async function loginToken(
  request: APIRequestContext,
  username: string,
  password: string,
): Promise<Tokens> {
  const resp = await request.post(`${API}/api/v1/token/`, {
    data: { username, password, tenant_code: CODE },
    headers: { "Content-Type": "application/json", "X-Tenant-Code": CODE },
    timeout: 60_000,
  });
  expect(resp.status()).toBe(200);
  return await resp.json() as Tokens;
}

async function apiFetch<TBody = any>(
  request: APIRequestContext,
  method: string,
  path: string,
  token: string,
  data?: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
): Promise<{ status: number; body: TBody }> {
  const resp = await request.fetch(`${API}/api/v1${path}`, {
    method,
    headers: { ...headers(token), ...extraHeaders },
    ...(data ? { data } : {}),
    timeout: 90_000,
  });
  let body: any = null;
  try { body = await resp.json(); } catch { body = null; }
  return { status: resp.status(), body };
}

async function expectApi<TBody = any>(
  request: APIRequestContext,
  method: string,
  path: string,
  token: string,
  data?: Record<string, unknown>,
  okStatuses: number[] = [200, 201],
): Promise<TBody> {
  const out = await apiFetch<TBody>(request, method, path, token, data);
  expect(
    okStatuses,
    `${method} ${path} returned ${out.status}`,
  ).toContain(out.status);
  return out.body;
}

async function expectParentApi<TBody = any>(
  request: APIRequestContext,
  path: string,
  token: string,
  studentId: number,
): Promise<TBody> {
  const response = await request.get(`${API}/api/v1${path}`, {
    headers: {
      ...headers(token),
      "X-Student-Id": String(studentId),
    },
    timeout: 90_000,
  });
  let body: any = null;
  try { body = await response.json(); } catch { body = null; }
  expect(
    response.status(),
    `GET ${path} as parent -> ${response.status()} ${JSON.stringify(body)}`,
  ).toBe(200);
  return body as TBody;
}

function matchesApiResponse(response: Response, method: string, pathname: string): boolean {
  return response.request().method() === method
    && new URL(response.url()).pathname === `/api/v1${pathname}`;
}

async function readCurrentUserResponse(response: Response): Promise<CurrentUser> {
  expect(response.status(), `GET /core/me/ -> ${response.status()}`).toBe(200);
  return await response.json() as CurrentUser;
}

async function completeInitialAccountPrompts(
  page: Page,
  currentUser: CurrentUser,
  expected: BrowserAccountExpectation,
): Promise<void> {
  expect(currentUser.tenantRole).toBe(expected.role);
  expect(typeof currentUser.must_change_password).toBe("boolean");
  expect(typeof currentUser.first_login_guide_required).toBe("boolean");

  const passwordDialog = page.getByRole("dialog", { name: "비밀번호 변경 권장" });
  const passwordRecommendationRequired = Boolean(
    currentUser.must_change_password
      && (expected.role === "student" || expected.role === "parent"),
  );
  if (passwordRecommendationRequired) {
    await expect(passwordDialog).toBeVisible({ timeout: 10_000 });
    await expect(passwordDialog).toContainText("나중에 변경해도 계속 이용할 수 있습니다");
    await passwordDialog
      .getByRole("button", { name: "위험을 이해했고 나중에", exact: true })
      .click();
    await expect(passwordDialog).toBeHidden();
  } else {
    await expect(passwordDialog).toBeHidden();
  }

  const firstLoginDialog = page.getByRole("dialog", { name: "계정 안내" });
  if (!currentUser.first_login_guide_required) {
    await expect(firstLoginDialog).toBeHidden();
    return;
  }

  await expect(firstLoginDialog).toBeVisible({ timeout: 10_000 });
  const completionResponsePromise = page.waitForResponse(
    (response) => matchesApiResponse(response, "POST", "/core/me/first-login-guide/complete/"),
    { timeout: 30_000 },
  );
  await firstLoginDialog.getByRole("button", { name: "확인", exact: true }).click();
  const completionResponse = await completionResponsePromise;
  expect(
    completionResponse.status(),
    `POST /core/me/first-login-guide/complete/ -> ${completionResponse.status()}`,
  ).toBe(200);
  const completionBody = await completionResponse.json() as CurrentUser;
  expect(completionBody.first_login_guide_required).toBe(false);
  await expect(firstLoginDialog).toBeHidden();
}

async function loginBrowserAsRealUser(
  page: Page,
  landingPath: string,
  expected: BrowserAccountExpectation,
): Promise<void> {
  const hostname = new URL(BASE).hostname.trim().toLowerCase();
  const requiresTenantPath = hostname === "localhost"
    || hostname === "127.0.0.1"
    || hostname.endsWith(".pages.dev")
    || hostname.endsWith(".trycloudflare.com");
  const loginPath = requiresTenantPath ? `/login/${encodeURIComponent(CODE)}` : "/login";

  await gotoAndSettle(page, `${BASE}${loginPath}`, { timeout: 45_000 });
  const previousGeneration = await page.evaluate(() => (
    localStorage.getItem("academy:auth-active-generation:v1")
  ));
  const loginForm = page.getByRole("form", { name: "로그인 폼" });
  await expect(loginForm).toBeVisible();
  await page.getByTestId("login-username").fill(expected.username);
  await page.getByTestId("login-password").fill(expected.password);
  const currentUserResponses: Response[] = [];
  let loginAccepted = false;
  const observeCurrentUser = (response: Response) => {
    if (matchesApiResponse(response, "POST", "/token/") && response.status() === 200) {
      loginAccepted = true;
    }
    if (loginAccepted && matchesApiResponse(response, "GET", "/core/me/") && response.status() === 200) {
      currentUserResponses.push(response);
    }
  };
  page.on("response", observeCurrentUser);
  let currentUser: CurrentUser;
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const loginResponsePromise = page.waitForResponse(
        (response) => matchesApiResponse(response, "POST", "/token/"),
        { timeout: 30_000 },
      );
      await page.getByTestId("login-submit").click();
      const loginResponse = await loginResponsePromise;
      if (loginResponse.status() === 429 && attempt === 0) {
        // The repeated real-account journeys can exhaust the production-shaped
        // 10-per-five-minute limit. Respect its exact wait before one form retry.
        const retryAfter = Number(loginResponse.headers()["retry-after"]);
        expect(Number.isInteger(retryAfter)).toBe(true);
        expect(retryAfter).toBeGreaterThan(0);
        expect(retryAfter).toBeLessThanOrEqual(300);
        await expect(loginForm.getByRole("alert")).toBeVisible();
        await expect(page.getByTestId("login-submit")).toBeEnabled();
        expect(currentUserResponses).toHaveLength(0);
        await delay((retryAfter + 1) * 1000);
        continue;
      }
      expect(loginResponse.status(), `POST /token/ -> ${loginResponse.status()}`).toBe(200);
      break;
    }
    await expect.poll(() => currentUserResponses.length, { timeout: 30_000 }).toBeGreaterThan(0);
    currentUser = await readCurrentUserResponse(currentUserResponses[0]);
  } finally {
    page.off("response", observeCurrentUser);
  }
  expect(currentUser.tenantRole).toBe(expected.role);

  const activeSession = await page.evaluate(() => {
    const generation = localStorage.getItem("academy:auth-active-generation:v1");
    const raw = generation
      ? localStorage.getItem(`academy:auth-tokens:v1:${generation}`)
      : null;
    let envelope: { access?: unknown; refresh?: unknown; generation?: unknown } | null = null;
    try { envelope = raw ? JSON.parse(raw) : null; } catch { envelope = null; }
    return {
      generation,
      envelopeGeneration: envelope?.generation ?? null,
      hasAccess: typeof envelope?.access === "string" && envelope.access.length > 0,
      hasRefresh: typeof envelope?.refresh === "string" && envelope.refresh.length > 0,
      hasLegacyAccess: localStorage.getItem("access") !== null,
      hasLegacyRefresh: localStorage.getItem("refresh") !== null,
    };
  });
  expect(activeSession.generation).toBeTruthy();
  expect(activeSession.envelopeGeneration).toBe(activeSession.generation);
  expect(activeSession.hasAccess).toBe(true);
  expect(activeSession.hasRefresh).toBe(true);
  expect(activeSession.hasLegacyAccess).toBe(false);
  expect(activeSession.hasLegacyRefresh).toBe(false);
  if (previousGeneration) expect(activeSession.generation).not.toBe(previousGeneration);

  if (expected.role === "staff") {
    // LoginPage sets the staff prompt and navigates after /core/me/ resolves.
    // Complete that navigation before opening another document.
    await expect(page).toHaveURL(/\/workspace(?:\/|$)/, { timeout: 45_000 });
    await completeInitialAccountPrompts(page, currentUser, expected);
    const clockInChoice = page.getByRole("dialog", {
      name: "오늘 어떤 방식으로 시작할까요?", exact: true,
    });
    await expect(clockInChoice).toBeVisible();
    await clockInChoice.getByRole("button", { name: /^출근하지 않고 로그인/ }).click();
    await expect(clockInChoice).toBeHidden();
  }

  await gotoAndSettle(page, `${BASE}${landingPath}`, { timeout: 45_000 });
  if (expected.role !== "staff") await completeInitialAccountPrompts(page, currentUser, expected);

  const reloadedMeResponsePromise = page.waitForResponse(
    (response) => matchesApiResponse(response, "GET", "/core/me/") && response.status() === 200,
    { timeout: 30_000 },
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  const reloadedUser = await readCurrentUserResponse(await reloadedMeResponsePromise);
  expect(reloadedUser.tenantRole).toBe(expected.role);
  expect(reloadedUser.first_login_guide_required).toBe(false);
  await expect(page.getByRole("dialog", { name: "비밀번호 변경 권장" })).toBeHidden();
  await expect(page.getByRole("dialog", { name: "계정 안내" })).toBeHidden();
  if (expected.role === "staff") {
    await expect(page).toHaveURL(`${BASE}${landingPath}`);
    await expect(page.getByRole("dialog", { name: "오늘 어떤 방식으로 시작할까요?", exact: true })).toBeHidden();
  }
  expect(await page.evaluate(() => (
    localStorage.getItem("academy:auth-active-generation:v1")
  ))).toBe(activeSession.generation);
}

async function chooseExamHeaderAction(
  page: Page,
  action: "문항별 점수 입력" | "OMR 검토",
): Promise<void> {
  const trigger = page.getByRole("button", { name: `${EXAM_TITLE} 작업 선택` });
  await expect(trigger).toBeVisible({ timeout: 30_000 });
  await trigger.click();
  const menu = page.getByRole("menu", { name: `${EXAM_TITLE} 작업 선택` });
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: new RegExp(`^${action}`) }).click();
}

async function openOmrReviewFromWorkbox(
  page: Page,
  mixedAdmission?: { total: number; needsIdentification: number; failed: number },
) {
  const trigger = page.getByRole("button", { name: /^작업박스/ });
  if (await trigger.getAttribute("aria-expanded") === "false") {
    await trigger.click();
  }
  const panel = page.locator(".alarm-panel--workbox-style");
  const batches = panel.locator(".async-status-bar__item").filter({
    has: page.getByText(`OMR ${mixedAdmission?.total ?? 1}장`, { exact: true }),
  });
  const batch = mixedAdmission
    ? batches
        .filter({ has: page.getByText(`식별 필요 ${mixedAdmission.needsIdentification}`, { exact: true }) })
        .filter({ has: page.getByText(`실패 ${mixedAdmission.failed}`, { exact: true }) })
    : batches.first();
  if (mixedAdmission) await expect(batch).toHaveCount(1, { timeout: 30_000 });
  await batch.getByRole("button", { name: "OMR 검토", exact: true }).click({ timeout: 30_000 });
  const scoresPath = `/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`;
  await expect(page).toHaveURL((url) => url.pathname === scoresPath);
  const review = page.getByRole("dialog", { name: "OMR 검토", exact: true });
  await expect(review).toBeVisible({ timeout: 30_000 });
  await expect(review).toContainText(EXAM_TITLE);
  return review;
}

async function expectDecodedOmrScan(review: Locator) {
  const scanImage = review.getByRole("img", { name: "OMR 스캔 원본", exact: true });
  await expect(scanImage).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => scanImage.evaluate((element: HTMLImageElement) => (
    element.complete && element.naturalWidth > 0 && element.naturalHeight > 0
  )), { timeout: 30_000 }).toBe(true);
}

const omrPrintOptions = {
  exam_title: EXAM_TITLE,
  lecture_name: LECTURE_TITLE,
  session_name: SESSION_TITLE,
  include_optional_essay_area: false,
};

type PrintedEssayBubble = { x: number; y: number; radiusX: number; radiusY: number; label: string };

async function essayBubblesFromPreview(
  page: Page,
  html: string,
  selections: ReadonlyArray<readonly number[]>,
): Promise<PrintedEssayBubble[]> {
  const preview = await page.evaluate((markup) => {
    const parsed = new DOMParser().parseFromString(markup, "text/html");
    const stylesheet = new CSSStyleSheet();
    stylesheet.replaceSync(Array.from(parsed.querySelectorAll("style"), (style) => style.textContent).join("\n"));
    const bubbleRule = Array.from(stylesheet.cssRules)
      .find((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule && rule.selectorText === ".bu");
    if (!bubbleRule) throw new Error("Print preview has no shared OMR bubble style");
    const { width, height, alignItems, justifyContent } = bubbleRule.style;
    const radiusX = parseFloat(width) / 2;
    const radiusY = parseFloat(height) / 2;
    return {
      width, height, alignItems, justifyContent,
      questions: Array.from(parsed.querySelectorAll("[data-essay-score-question]"), (question) =>
        Array.from(question.querySelectorAll<HTMLElement>(".essay-score-bubble"), (bubble) => ({
          sharedStyle: bubble.classList.contains("bu"),
          x: parseFloat(bubble.style.left) + radiusX,
          y: parseFloat(bubble.style.top) + radiusY,
          radiusX,
          radiusY,
          label: bubble.textContent?.trim() ?? "",
        }))),
    };
  }, html);
  expect(preview).toMatchObject({
    width: "3.6mm", height: "5.2mm", alignItems: "center", justifyContent: "center",
  });
  expect(preview.questions).toHaveLength(selections.length);
  return selections.flatMap((digits, index) => {
    const bubbles = preview.questions[index];
    expect(bubbles.map(({ label }) => label).join("")).toBe("012345678");
    expect(bubbles.every(({ sharedStyle }) => sharedStyle)).toBe(true);
    const [left, center, right] = bubbles.slice(0, 3).map(({ x }) => x);
    const [top, middle, bottom] = [bubbles[0].y, bubbles[3].y, bubbles[6].y];
    expect(center - left).toBeGreaterThan(3.6);
    expect(right - center).toBeCloseTo(center - left);
    expect(middle - top).toBeGreaterThan(5.2);
    expect(bottom - middle).toBeCloseTo(middle - top);
    for (let row = 0; row < 3; row += 1) {
      const group = bubbles.slice(row * 3, row * 3 + 3);
      expect(group.map(({ x }) => x)).toEqual([left, center, right]);
      expect(group.map(({ y }) => y)).toEqual(Array(3).fill([top, middle, bottom][row]));
    }
    return digits.map((digit) => bubbles[digit]);
  });
}

async function setEssayScorePrinting(
  request: APIRequestContext,
  token: string,
  examId: number,
  enabled: boolean,
): Promise<void> {
  const setting = await expectApi<{ enabled: boolean; available: boolean; printed: boolean }>(
    request, "PATCH", `/exams/${examId}/omr/essay-score-marks/`, token, { enabled },
  );
  expect(setting).toMatchObject({ enabled, available: true, printed: enabled });
}

async function downloadDisplayedSheet(page: Page): Promise<Buffer> {
  const downloaded = page.waitForEvent("download", { timeout: 180_000 });
  await page.getByRole("button", { name: "OMR PDF 다운로드", exact: true }).click();
  const file = await downloaded;
  expect(await file.failure()).toBeNull();
  const path = await file.path();
  if (!path) throw new Error("다운로드한 OMR PDF를 열 수 없습니다.");
  return readFile(path);
}

async function verifyUnattendedOmr(
  page: Page, request: APIRequestContext, admin: string, student: string, parent: string,
  mode: "legacy" | "automatic" | "missing" | "packet" | "agent",
) {
  const title = `교사 채점란 ${mode === "agent" ? "업무 도우미" : mode === "packet" ? "묶음" : mode === "missing" ? "누락 복구" : "자동 확정"} 검증 ${TS}`;
  const { id } = await expectApi<{ id: number }>(request, "POST", "/exams/", admin, {
    title, exam_type: "regular", session_id: created.sessionId, pass_score: 15, max_score: 50,
    grading_mode: "choice", manual_grading_method: "correctness",
    answer_visibility: mode === "packet" ? "always" : "hidden", student_results_published: true,
  });
  created.extraExamIds.push(id);
  const questions = await expectApi<Array<{ id: number; number: number }>>(
    request, "POST", `/exams/${id}/questions/init/`, admin,
    { choice_count: 30, choice_score: 1, essay_count: 2, essay_score: 10,
      question_types: [...Array.from({ length: 30 }, () => "choice"), "essay", "essay"] },
  );
  const answers = EXPECTED_ANSWERS.map(answer => answer.includes(",") ? "4" : answer);
  await expectApi(request, "POST", "/exams/answer-keys/", admin, {
    exam: id, answers: Object.fromEntries(questions.map(q => [String(q.id), answers[q.number - 1] ?? "해설참조"])),
  });
  await expectApi(request, "PUT", `/exams/${id}/enrollments/?session_id=${created.sessionId}`,
    admin, { enrollment_ids: [created.enrollmentId] }, [200]);
  await loginBrowserAsRealUser(page, `/workspace/mobile/exams/${id}/omr`,
    { role: "teacher", username: "ymath-qa-resource-publisher", password: ADMIN_PASS });
  await expect(page.getByText(/스캔 후 자동으로 합산·확정합니다/)).toBeVisible();
  await expect(page.getByText(/업로드 전에 점수를 확인하세요/)).toBeVisible();
  if (mode === "missing") {
    const options = page.getByText("답안지 문항 수와 인쇄 설정", { exact: true });
    const marks = page.getByRole("radiogroup", { name: "서술형 교사 채점란" });
    const setMarks = async (enabled: boolean) => {
      const response = page.waitForResponse(result => matchesApiResponse(result, "PATCH", `/exams/${id}/omr/essay-score-marks/`));
      const radio = marks.getByRole("radio", { name: enabled ? "사용" : "사용 안 함", exact: true });
      await radio.click();
      expect((await response).status()).toBe(200);
      await expect(radio).toBeChecked();
      const current = await expectApi(request, "GET", `/exams/${id}/omr/essay-score-marks/`, admin);
      expect(current).toMatchObject({ enabled, available: true, printed: enabled });
    };
    await options.click();
    await setMarks(false);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText(/교사 채점란 없이 인쇄합니다/)).toBeVisible();
    await options.click();
    await setMarks(true);
    await options.click();
    await expect(page.getByText(/스캔 후 자동으로 합산·확정합니다/)).toBeVisible();
  }
  const preview = await request.post(`${API}/api/v1/exams/${id}/omr/preview/`, {
    headers: { ...headers(admin), Accept: "text/html" }, data: { ...omrPrintOptions, exam_title: title },
  });
  expect(preview.ok()).toBe(true);
  const bubbles = await essayBubblesFromPreview(page, await preview.text(), [[0], mode === "missing" ? [] : [5, 4]]);
  const uploader = page.locator(".admin-omr-upload");
  if (mode === "packet") {
    const generated = await request.post(`${API}/api/v1/exams/${id}/omr/pdf/`, {
      headers: headers(admin), data: { ...omrPrintOptions, exam_title: title, packet_pages: 2, copies: 1 },
    });
    expect(generated.status()).toBe(200);
    const scanned = await markOmrPdf(await generated.body(), answers, CONTROLLED_PHONE.slice(-8), bubbles);
    await uploader.getByText("여러 쪽 답안지 조립 · Beta").click();
    await uploader.getByLabel("묶음 스캔 PDF").setInputFiles({ name: "qa-packet.pdf", mimeType: "application/pdf", buffer: scanned });
    await uploader.getByRole("button", { name: "완성된 1부를 등록 목록에 추가" }).click({ timeout: 30_000 });
    await expect(uploader.locator(".admin-omr-upload__file")).toHaveCount(1);
  } else {
    const pdf = await markOmrPdf(await downloadDisplayedSheet(page), answers, CONTROLLED_PHONE.slice(-8), bubbles);
    if (mode === "agent") {
      await gotoAndSettle(page, BASE + "/workspace/mobile/agent");
      await page.getByRole("button", { name: /OMR 등록하고 채점/ }).click();
      await page.getByRole("button").filter({ hasText: title }).click();
      await expect(page.getByRole("heading").filter({ hasText: title })).toBeVisible();
    }
    await uploader.locator('input[type="file"]').setInputFiles({ name: "scan.pdf", mimeType: "application/pdf", buffer: pdf });
  }
  const [upload] = await Promise.all([
    page.waitForResponse(response => matchesApiResponse(response, "POST", `/submissions/submissions/exams/${id}/omr/batch/`),
      { timeout: 90_000 }),
    uploader.getByRole("button", { name: "올리고 채점하기", exact: true }).click(),
  ]);
  expect(upload.status()).toBe(201);
  const { submission_ids: ids } = await upload.json() as { submission_ids: number[] };
  created.submissionIds.push(...ids);
  expect(ids).toHaveLength(1);
  await waitForOmrAnswers(request, admin, ids[0], 30);
  const receipt = uploader.getByRole("region", { name: "OMR 채점 결과" });
  const row = receipt.getByRole("listitem", { name: "1번 답안지", exact: true });
  if (mode === "missing") {
    await expect(row).toContainText("미확정", { timeout: 90_000 });
    await expect(row).toContainText("서술형0");
    const pending = await expectApi<{ exams: Array<{ exam_id: number; total_score: number | null }> }>(
      request, "GET", "/student/grades/", student,
    );
    expect(pending.exams.find(entry => Number(entry.exam_id) === id)?.total_score).toBeNull();
    await row.getByRole("button", { name: /1칸 입력/ }).click();
    await row.getByLabel("32번 점수", { exact: true }).fill("9");
    await row.getByRole("button", { name: "점수 저장" }).click();
  }
  if (mode !== "legacy") {
    await expect(row).toContainText("39 / 50", { timeout: 90_000 });
    await expect(row).toContainText("객관식30");
    await expect(row).toContainText("서술형9");
    if (mode === "agent") {
      await page.getByRole("link", { name: /시험별 채점 결과/ }).click();
      await expect(page).toHaveURL(BASE + "/workspace/mobile/exams/" + id + "/omr");
    }
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(row).toContainText("39 / 50", { timeout: 30_000 });
  }
  // Complete scans reach publication without a teacher save or grading request.
  await expect.poll(async () => (await waitForStudentResult(request, student, id)).total_score,
    { timeout: 90_000 }).toBe(39);
  const grades = await expectParentApi<{ exams: Array<{ exam_id: number; total_score: number }> }>(
    request, "/student/grades/", parent, created.studentId!,
  );
  expect(grades.exams.find(row => Number(row.exam_id) === id)?.total_score).toBe(39);
  const policy = await expectApi(request, "GET", `/exams/${id}/`, admin);
  expect(policy).toMatchObject({ grading_mode: "choice", manual_grading_method: "correctness" });
  await loginBrowserAsRealUser(page, "/student/grades",
    { role: "student", username: STUDENT_USER, password: STUDENT_PASS });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("link").filter({ hasText: title })).toContainText("39/50점");
  await page.waitForLoadState("networkidle", { timeout: 20_000 });
  if (mode === "packet") {
    type Scan = { version: string; published: boolean; pages: number };
    const detailPath = `/results/admin/exams/${id}/enrollments/${created.enrollmentId}/`;
    const { scan_publication: initial } = await expectApi<{ scan_publication: Scan }>(request, "GET", detailPath, admin);
    expect(initial).toMatchObject({ pages: 2, published: false });
    for (const number of [1, 2]) {
      const preview = await request.get(`${API}/api/v1${detailPath}scan/${number}/?version=${initial.version}`,
        { headers: headers(admin) });
      expect(preview.status()).toBe(200);
      expect(preview.headers()["content-type"]).toMatch(/^image\/(jpeg|png)/);
    }
    const published = await expectApi<Scan>(request, "PUT", detailPath + "scan/", admin, {
      expected_version: initial.version, published: true, verified: true,
    });
    expect(published.published).toBe(true);
    const resultPath = `/student/results/me/exams/${id}/`;
    const childResult = await expectParentApi<{ scan_review?: unknown }>(request, resultPath, parent, created.studentId!);
    expect(childResult.scan_review).toBeUndefined();
    const scanUrl = `${API}/api/v1/results/me/exams/${id}/scan/2/?version=${published.version}`;
    await page.goto(`${BASE}/student/exams/${id}/result`, { waitUntil: "domcontentloaded" });
    const panel = page.getByRole("region", { name: "채점 원본" });
    await panel.getByRole("button", { name: /내 답안지 원본/ }).click();
    await expect(panel.getByRole("img", { name: "채점 원본 1쪽" })).toBeVisible();
    await panel.getByRole("button", { name: "2쪽", exact: true }).click();
    await expect(panel.getByRole("img", { name: "채점 원본 2쪽" })).toBeVisible();
    await expectApi(request, "PUT", detailPath + "scan/", admin, { expected_version: published.version, published: false });
    expect((await request.get(scanUrl, { headers: headers(student) })).status()).toBe(404);
    const [reloaded] = await Promise.all([
      page.waitForResponse(response => matchesApiResponse(response, "GET", resultPath)),
      page.reload({ waitUntil: "domcontentloaded" }),
    ]);
    expect(reloaded.status()).toBe(200);
    expect((await reloaded.json()).scan_review).toBeUndefined();
    await expect(panel).toHaveCount(0);
    await page.waitForLoadState("networkidle", { timeout: 20_000 });
  }
}

async function markOmrPdf(
  pdfBuffer: Buffer,
  answers: string[],
  identifier: string | null,
  essayBubbles: readonly PrintedEssayBubble[] = [],
  cancellation = false,
): Promise<Buffer> {
  if (answers.length) expect(answers).toHaveLength(30);
  if (identifier !== null) expect(identifier).toMatch(/^\d{8}$/);

  const pdf = await PDFDocument.load(pdfBuffer);
  const page = pdf.getPages()[0];
  const { width, height } = page.getSize();
  const scaleX = width / 297;
  const scaleY = height / 210;
  const black = rgb(0, 0, 0);
  const choiceXs = [
    [88.13, 94.57, 101.0, 107.43, 113.87],
    [134.63, 141.07, 147.5, 153.93, 160.37],
  ];
  const identifierXs = [18.95, 24.75, 30.55, 36.35, 45.65, 51.45, 57.25, 63.05];

  const fillBubble = (xMm: number, yMm: number) => {
    page.drawEllipse({
      x: xMm * scaleX,
      y: height - yMm * scaleY,
      xScale: 1.8 * scaleX,
      yScale: 2.6 * scaleY,
      color: black,
      borderColor: black,
    });
  };

  answers.forEach((answer, index) => {
    const column = Math.floor(index / 15);
    const row = index % 15;
    for (const choice of answer.split(",")) {
      fillBubble(choiceXs[column][Number(choice) - 1], 20.75 + row * 12.5);
    }
  });
  if (cancellation) {
    const x = choiceXs[0][3];
    for (const side of [-1, 1]) {
      page.drawLine({
        start: { x: (x - 1.53) * scaleX, y: height - (20.75 - side * 2.21) * scaleY },
        end: { x: (x + 1.53) * scaleX, y: height - (20.75 + side * 2.21) * scaleY },
        thickness: 0.44 * scaleX, color: black,
      });
    }
  }
  [...(identifier ?? "")].forEach((digit, index) => {
    fillBubble(identifierXs[index], 109.6 + Number(digit) * 6.4);
  });

  for (const bubble of essayBubbles) {
    page.drawEllipse({
      x: bubble.x * scaleX,
      y: height - bubble.y * scaleY,
      xScale: 0.85 * bubble.radiusX * scaleX,
      yScale: 0.85 * bubble.radiusY * scaleY,
      color: black,
      borderColor: black,
    });
  }

  return Buffer.from(await pdf.save());
}

async function renderOmrScanImage(markedPdf: Buffer, clockwise = 0): Promise<Buffer> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const standardFontDataUrl = createRequire(import.meta.url).resolve("pdfjs-dist/package.json")
    .replaceAll("\\", "/").replace(/package\.json$/, "standard_fonts/");
  const task = getDocument({ data: new Uint8Array(markedPdf), useSystemFonts: false, standardFontDataUrl });
  try {
    const document = await task.promise;
    expect(document.numPages).toBe(1);
    const page = await document.getPage(1);
    const viewport = page.getViewport({ scale: 300 / 72, rotation: (page.rotate + clockwise) % 360 });
    const surface = document.canvasFactory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
    try {
      await page.render({ canvas: surface.canvas, canvasContext: surface.context, viewport }).promise;
      return surface.canvas.toBuffer("image/png");
    } finally {
      document.canvasFactory.destroy(surface);
    }
  } finally {
    await task.destroy();
  }
}

async function verifyOriginalOnlyRescan(page: Page, request: APIRequestContext, markedPdf: Buffer) {
  requireIsolatedScenario();
  const token = created.adminAccess!;
  const title = `원본 회전 판독 검증 ${TS}`;
  const exam = await expectApi<{ id: number }>(request, "POST", "/exams/", token, {
    title, exam_type: "regular", session_id: created.sessionId, grading_mode: "mixed",
    manual_grading_method: "score", choice_question_count: 30, max_score: 50,
  });
  created.extraExamIds.push(exam.id);
  // A new exam has no sheet until question initialization. This yields a real
  // original-only upload without racing, pausing or mocking the worker.
  const png = await renderOmrScanImage(markedPdf, 90);
  const uploaded = await request.post(`${API}/api/v1/submissions/submissions/`, {
    headers: { Authorization: `Bearer ${token}`, "X-Tenant-Code": CODE },
    multipart: { target_type: "exam", target_id: String(exam.id), source: "omr_scan",
      file: { name: "qa-omr-sideways.png", mimeType: "image/png", buffer: png } },
  });
  expect(uploaded.status()).toBe(201);
  const listPath = `/submissions/submissions/exams/${exam.id}/?session_id=${created.sessionId}`;
  const rows = await expectApi<Array<{ id: number; status: string }>>(request, "GET", listPath, token);
  expect(rows).toHaveLength(1);
  const source = rows[0].id;
  created.submissionIds.push(source);
  expect(rows[0].status).toBe("failed");
  const detailPath = (id: number) => `/submissions/submissions/${id}/manual-edit/`;
  const initial = await expectApi(request, "GET", detailPath(source), token);
  expect(initial).toMatchObject({ submission_id: source, target_id: exam.id, original_scan_image_url: "",
    scan_image_is_aligned: false, answers: [] });
  expect(Boolean(initial.scan_image_url)).toBe(true);
  const sourcePath = `/submissions/submissions/${source}/`;
  const original = await expectApi<{ file_key: string }>(request, "GET", sourcePath, token);
  const guard = await installQaStudentParentBoundary(page, request);
  guard.registerOmrOriginalPng(source, original.file_key, png);
  const questions = await expectApi<Array<{ id: number; number: number }>>(request, "POST",
    `/exams/${exam.id}/questions/init/`, token, {
      choice_count: 30, choice_score: 1, essay_count: 2, essay_score: 10,
      question_types: [...Array<string>(30).fill("choice"), "essay", "essay"],
    });
  await expectApi(request, "POST", "/exams/answer-keys/", token, { exam: exam.id,
    answers: Object.fromEntries(questions.map(q => [String(q.id), EXPECTED_ANSWERS[q.number - 1] ?? "0"])) });

  await page.setViewportSize({ width: 1280, height: 900 });
  await loginBrowserAsRealUser(page,
    `/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/exams?examId=${exam.id}`,
    { role: "admin", username: ADMIN_USER, password: ADMIN_PASS });
  const open = async () => {
    await openAssessmentWorkAction(page, "results", "results");
    await page.locator(".omr-entry").getByRole("button", { name: /처리하기|OMR 다시 보기/ }).click();
    return page.getByRole("dialog", { name: "OMR 검토", exact: true });
  };
  const review = await open();
  await expectDecodedOmrScan(review);
  await review.getByRole("button", { name: "왼쪽으로 90도 회전" }).click();
  await expect(review.getByText("방향 270°", { exact: true })).toBeVisible();
  await review.getByRole("button", { name: "이 방향으로 다시 읽기" }).click();
  const rotatePath = `/submissions/submissions/${source}/rotate-rescan/`;
  const requests: Request[] = [];
  const count = (req: Request) => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/api/v1" + rotatePath) requests.push(req);
  };
  page.on("request", count);
  try {
    const selected = page.waitForResponse(res => res.request().method() === "GET"
      && /\/submissions\/submissions\/\d+\/manual-edit\/$/.test(new URL(res.url()).pathname)
      && !matchesApiResponse(res, "GET", detailPath(source)));
    const [response] = await Promise.all([page.waitForResponse(res => matchesApiResponse(res, "POST", rotatePath)),
      page.locator("[data-confirm-dialog]").getByRole("button", { name: "다시 읽기", exact: true }).click()]);
    expect(response.status()).toBe(201);
    const next = await response.json() as { submission_id: number; created: boolean; rotation_degrees: number };
    created.submissionIds.push(next.submission_id);
    expect(next).toMatchObject({ created: true, rotation_degrees: 270 });
    expect(next.submission_id).not.toBe(source);
    expect((await (await selected).json()).submission_id).toBe(next.submission_id);
    await expect(review.getByText("방향 0°", { exact: true })).toBeVisible();
    const result = await waitForOmrAnswers(request, token, next.submission_id, 30);
    expect(result.answers.find((a: { question_no: number }) => a.question_no === 1)?.answer).toBe("2");
    expect(requests).toHaveLength(1);
    expect(requests[0].postDataJSON()).toMatchObject({ rotation_degrees: 270, client_request_id: expect.any(String) });
    await page.reload({ waitUntil: "domcontentloaded" });
    const reopened = await open();
    await expect(reopened.locator(".orw-list-row")).toHaveCount(2);
    expect((await expectApi(request, "GET", sourcePath, token)).file_key === original.file_key).toBe(true);
    expect((await expectApi(request, "GET", detailPath(source), token)).answers).toHaveLength(0);
    expect((await expectApi(request, "GET", detailPath(next.submission_id), token)).answers).toHaveLength(30);
    await reopened.getByRole("button", { name: "닫기", exact: true }).click();
    await page.waitForLoadState("networkidle", { timeout: 20_000 });
  } finally {
    page.off("request", count);
  }
}

async function waitForOmrAnswers(
  request: APIRequestContext,
  token: string,
  submissionId: number,
  expectedCount: number,
): Promise<any> {
  const deadline = Date.now() + 240_000;
  let latest: { status: number; body: any } | null = null;

  while (Date.now() < deadline) {
    latest = await apiFetch(request, "GET", `/submissions/submissions/${submissionId}/manual-edit/`, token);
    if (
      latest.status === 200 &&
      Array.isArray(latest.body?.answers) &&
      latest.body.answers.length >= expectedCount
    ) {
      return latest.body;
    }
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }

  throw new Error(
    `OMR worker did not persist ${expectedCount} answers for submission ${submissionId}. ` +
    `HTTP ${latest?.status}, state ${latest?.body?.submission_status}, answers ${latest?.body?.answers?.length ?? 0}`,
  );
}

async function recoverMissingOmrConfiguration(
  page: Page,
  request: APIRequestContext,
  token: string,
  submissionId: number,
  objectiveQuestionIds: number[],
  writtenQuestionIds: number[],
  uploadedPdf: Buffer,
): Promise<void> {
  requireIsolatedScenario();
  const detailPath = `/submissions/submissions/${submissionId}/manual-edit/`;
  const original = await expectApi<{ id: number; file_key: string }>(
    request, "GET", `/submissions/submissions/${submissionId}/`, token,
  );
  expect(original.id).toBe(submissionId);
  expect(original.file_key.length).toBeGreaterThan(0);
  const readAnswers = async () => {
    const detail = await expectApi<{
      submission_id: number; target_id: number; target_type: string; enrollment_id: number | null;
      submission_status: string; answers: Array<{ question_id: number; answer: string }>;
    }>(request, "GET", detailPath, token);
    expect(detail).toMatchObject({ submission_id: submissionId, target_type: "exam", target_id: created.examId });
    return detail;
  };
  const originalDetail = await readAnswers();
  expect(originalDetail.enrollment_id).toBeNull();
  const normalizedAnswers = (answers: typeof originalDetail.answers) => answers
    .map(({ question_id, answer }) => ({ question_id, answer })).sort((a, b) => a.question_id - b.question_id);
  const originalAnswers = normalizedAnswers(originalDetail.answers);
  const readPendingRow = async () => {
    const pending = await expectApi<{ results: Array<{
      id: number; target_id: number; enrollment_id: number;
      omr_readiness: { can_grade: boolean; missing: string[] } | null;
      recovery: { action: string; exam_id: number } | null;
    }> }>(request, "GET", "/submissions/submissions/pending/?filter=all&page=1&page_size=50", token);
    const row = pending.results.find((item) => item.id === submissionId);
    expect(row?.target_id).toBe(created.examId);
    return row!;
  };
  const blocked = await readPendingRow();
  expect(blocked.omr_readiness?.missing).toContain("answer_key");
  expect(blocked.recovery).toEqual({ action: "configure_exam", exam_id: created.examId });

  await page.setViewportSize({ width: 390, height: 900 });
  await gotoAndSettle(page, `${BASE}/workspace/results/submissions`, { timeout: 45_000 });
  const guard = await installQaStudentParentBoundary(page, request);
  const expectedPdf = { sizeBytes: uploadedPdf.length, sha256: createHash("sha256").update(uploadedPdf).digest("hex") };
  const previewPath = `/submissions/submissions/${submissionId}/preview/`;
  const originalDocument = (response: Response) => response.request().method() === "GET"
    && response.request().resourceType() === "document"
    && new URL(response.url()).pathname === `/academy-development-artifacts/${original.file_key}`;
  const [issued, embedded] = await Promise.all([
    page.waitForResponse(response => matchesApiResponse(response, "GET", previewPath)),
    page.waitForResponse(originalDocument),
    page.getByTestId(`submission-preview-${submissionId}`).click(),
  ]);
  expect(issued.status()).toBe(200);
  const payload = await issued.json() as { url: string };
  const assertOriginal = (response: Response) => {
    // A signed address must never enter an assertion message or saved report.
    expect(response.url() === payload.url, "Expected the issued original PDF").toBe(true);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("application/pdf");
  };
  assertOriginal(embedded);
  await expect.poll(() => guard.omrPreviewReads(submissionId)).toEqual([expectedPdf]);
  const preview = page.getByRole("dialog", { name: "제출물 확인" });
  await expect(preview.locator("iframe")).toBeVisible();
  const [popup, opened] = await Promise.all([
    page.waitForEvent("popup"), page.context().waitForEvent("response", originalDocument),
    preview.getByRole("link", { name: "새 창에서 원본 열기" }).click(),
  ]);
  try {
    assertOriginal(opened);
    expect(opened.request() !== embedded.request()).toBe(true);
    // Headless Chromium downloads a PDF navigation. Its popup may never emit
    // DOMContentLoaded. Both delivered document bodies must equal the upload.
    await expect.poll(() => guard.omrPreviewReads(submissionId)).toEqual([expectedPdf, expectedPdf]);
  }
  finally { await popup.close(); }
  await preview.getByRole("checkbox").check();
  await preview.getByRole("button", { name: "확인하고 학생 지정" }).click();
  const assignedResponse = page.waitForResponse((response) => matchesApiResponse(response, "POST", detailPath));
  await page.getByRole("dialog", { name: "학생 선택" }).getByText(STUDENT_NAME, { exact: true }).click();
  const assigned = await assignedResponse;
  expect(assigned.status()).toBe(200);
  expect(await assigned.json()).toMatchObject({
    submission_id: submissionId, enrollment_id: created.enrollmentId, status: "answers_ready",
    graded: false, code: "OMR_GRADING_CONFIGURATION_REQUIRED",
  });
  await expect(page.getByTestId("submission-identification-result")).toContainText("학생 지정은 저장됐습니다");
  await page.reload({ waitUntil: "domcontentloaded" });
  const row = page.getByTestId(`submission-inbox-${submissionId}`);
  await expect(row).toContainText(STUDENT_NAME);
  await expect(row.getByTestId(`submission-readiness-${submissionId}`)).toContainText("문항·정답 설정");
  const assignedDetail = await readAnswers();
  expect(assignedDetail.enrollment_id).toBe(created.enrollmentId);
  expect(normalizedAnswers(assignedDetail.answers)).toEqual(originalAnswers);
  await row.getByTestId(`submission-setup-${submissionId}`).click();
  await expect(page).toHaveURL(`${BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/exams?exam_id=${created.examId}&examTab=setup`);
  await expect(page.getByTestId("assessment-action-answers")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
  const answerDialog = page.getByRole("dialog").filter({ has: page.getByRole("tab", { name: "답안 등록", exact: true }) });
  const choiceRows = answerDialog.locator(".answer-key-row--choice");
  await expect(choiceRows).toHaveCount(EXPECTED_ANSWERS.length);
  for (const [index, answer] of EXPECTED_ANSWERS.entries()) {
    for (const label of answer.split(",")) {
      const choice = choiceRows.nth(index).getByRole("checkbox", { name: `${index + 1}번 ${label}번 선택지`, exact: true });
      await expect(choice).not.toBeChecked();
      await choiceRows.nth(index).locator(".answer-key-omr-label").nth(Number(label) - 1).click();
      await expect(choice).toBeChecked();
    }
  }
  const writtenRows = answerDialog.locator(".answer-key-row--essay");
  await expect(writtenRows).toHaveCount(writtenQuestionIds.length);
  for (let index = 0; index < writtenQuestionIds.length; index += 1) {
    // Preserve the original math fixture's two synthetic short-answer keys.
    const input = writtenRows.nth(index).getByRole("textbox", { name: /숫자 정답$/ });
    await input.fill("0");
    await expect(input).toHaveValue("0");
  }
  const expectedKey = Object.fromEntries([
    ...objectiveQuestionIds.map((id, index) => [String(id), EXPECTED_ANSWERS[index]]),
    ...writtenQuestionIds.map((id) => [String(id), "0"]),
  ]);
  // Structure initialization can issue its own POST. Only the final write
  // containing every intended answer proves that the teacher saved the key.
  const savedResponse = page.waitForResponse((response) => {
    if (!["POST", "PUT", "PATCH"].includes(response.request().method())
      || !/^\/api\/v1\/exams\/answer-keys\/(?:\d+\/)?$/.test(new URL(response.url()).pathname)) return false;
    const payload = response.request().postDataJSON() as { exam?: number; answers?: Record<string, string> };
    return payload.exam === created.examId && Object.entries(expectedKey).every(([id, answer]) => payload.answers?.[id] === answer);
  });
  const saveButton = answerDialog.getByRole("button", { name: "저장 (총 50점)", exact: true });
  await saveButton.click();
  const saved = await savedResponse;
  expect([200, 201]).toContain(saved.status());
  const savedKey = await saved.json() as { id: number; regrade?: Array<{ exam_id: number; graded: number; failed: unknown[] }> };
  expect(savedKey.regrade).toEqual([expect.objectContaining({ exam_id: created.examId, graded: 1, failed: [] })]);
  const persistedKey = await expectApi<{ exam: number; answers: Record<string, string> }>(
    request, "GET", `/exams/answer-keys/${savedKey.id}/`, token,
  );
  expect(persistedKey.exam).toBe(created.examId);
  for (const [id, answer] of Object.entries(expectedKey)) expect(persistedKey.answers[id]).toBe(answer);
  await expect(saveButton).toBeEnabled();
  await answerDialog.getByRole("button", { name: "취소", exact: true }).click();

  const graded = await readAnswers();
  expect(graded).toMatchObject({ enrollment_id: created.enrollmentId, submission_status: "done" });
  expect(normalizedAnswers(graded.answers)).toEqual(originalAnswers);
  const persisted = await expectApi<{ id: number; file_key: string }>(request, "GET", `/submissions/submissions/${submissionId}/`, token);
  expect(persisted).toMatchObject({ id: submissionId, file_key: original.file_key });
  const result = await expectApi<{
    submission_id: number; is_provisional: boolean; grading_status: string;
    items: Array<{ question_id: number; score: number | null }>;
  }>(request, "GET", `/results/admin/exams/${created.examId}/enrollments/${created.enrollmentId}/`, token);
  expect(result).toMatchObject({ submission_id: submissionId, is_provisional: true, grading_status: "subjective_pending" });
  const objectiveItems = result.items.filter((item) => objectiveQuestionIds.includes(item.question_id));
  expect(objectiveItems).toHaveLength(EXPECTED_ANSWERS.length);
  expect(objectiveItems.reduce((sum, item) => sum + Number(item.score), 0)).toBe(EXPECTED_OBJECTIVE_SCORE);
  expect((await readPendingRow()).omr_readiness).toBeNull();
  await gotoAndSettle(page, `${BASE}/workspace/results/submissions?filter=all`, { timeout: 45_000 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(row).toContainText(STUDENT_NAME);
  await expect(row.getByTestId(`submission-readiness-${submissionId}`)).toHaveCount(0);
  await expect(row.getByTestId(`submission-setup-${submissionId}`)).toHaveCount(0);
  await page.setViewportSize({ width: 1366, height: 900 });
}

async function waitForStudentResult(
  request: APIRequestContext,
  studentToken: string,
  examId: number,
): Promise<any> {
  const deadline = Date.now() + 60_000;
  let latest: { status: number; body: any } | null = null;
  while (Date.now() < deadline) {
    latest = await apiFetch(request, "GET", `/student/results/me/exams/${examId}/`, studentToken);
    if (latest.status === 200) return latest.body;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`student result not visible: ${JSON.stringify(latest?.body ?? null)}`);
}

async function verifyChangedAnswerAndMaximum(
  page: Page,
  request: APIRequestContext,
  adminToken: string,
  studentToken: string,
  parentToken: string,
): Promise<void> {
  const setupPath = `/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/exams?examId=${created.examId}`;
  for (const changed of [true, false]) {
    const maximum = changed ? 60 : 50;
    const expected = changed ? EXPECTED_SCORE - 1 : EXPECTED_SCORE;
    await page.setViewportSize({ width: changed ? 1366 : 390, height: 900 });
    await loginBrowserAsRealUser(page, setupPath, { role: "admin", username: ADMIN_USER, password: ADMIN_PASS });
    await openAssessmentWorkAction(page, "policy", "settings");
    await page.locator("#assessment-policy > details > summary").click();
    await page.getByRole("spinbutton", { name: "만점", exact: true }).fill(String(maximum));
    const policySaved = page.waitForResponse((response) => matchesApiResponse(response, "PATCH", `/exams/${created.examId}/`));
    await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();
    expect((await policySaved).status()).toBe(200);
    await openAssessmentWorkAction(page, "policy", "answers");
    await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
    const answerDialog = page.getByRole("dialog").filter({ has: page.getByRole("tab", { name: "답안 등록", exact: true }) });
    const firstRow = answerDialog.locator(".answer-key-row--choice").first();
    for (const choice of ["1", "2"]) {
      const checkbox = firstRow.getByRole("checkbox", { name: `1번 ${choice}번 선택지`, exact: true });
      const selected = choice === (changed ? "2" : "1");
      if (await checkbox.isChecked() !== selected) {
        await firstRow.locator(".answer-key-omr-label").nth(Number(choice) - 1).click();
      }
      if (selected) await expect(checkbox).toBeChecked();
      else await expect(checkbox).not.toBeChecked();
    }
    if (changed) {
      await firstRow.getByRole("button", { name: "+5", exact: true }).click();
      await firstRow.getByRole("button", { name: "+5", exact: true }).click();
    } else {
      await firstRow.getByRole("button", { name: "점수 초기화", exact: true }).click();
      await firstRow.getByRole("button", { name: "+1", exact: true }).click();
    }
    await expect(firstRow.locator(".answer-key-row__score-val")).toHaveText(`${changed ? 11 : 1}점`);
    const answerSaved = page.waitForResponse((response) => (
      response.request().method() === "PUT" && /\/api\/v1\/exams\/answer-keys\/\d+\/$/.test(new URL(response.url()).pathname)
    ));
    const saveButton = answerDialog.getByRole("button", { name: `저장 (총 ${maximum}점)`, exact: true });
    await saveButton.click();
    const savedResponse = await answerSaved;
    expect(savedResponse.status()).toBe(200);
    const savedBody = await savedResponse.json() as { regrade?: Array<{
      exam_id: number; total: number; graded: number; skipped: number;
      failed: unknown[]; needs_review: unknown[];
    }> };
    if (!Array.isArray(savedBody.regrade)) throw new Error("Answer-key save did not return a regrade summary");
    expect(savedBody.regrade).toHaveLength(1);
    expect(savedBody.regrade[0]).toMatchObject({
      exam_id: created.examId, total: 1, graded: 1, skipped: 0, failed: [], needs_review: [],
    });
    const reviewCount = savedBody.regrade.reduce((total, item) => total + item.needs_review.length, 0);
    if (reviewCount > 0) {
      await expect(page.getByText(
        `정답을 저장하고 자동 재채점했습니다. 수기 보정 ${reviewCount}건은 확인이 필요합니다.`,
        { exact: true },
      )).toBeVisible();
    } else {
      await expect(page.getByText(/^(저장·재채점되었습니다\.|정답을 저장하고 기존 성적을 재채점했습니다\.)$/)).toBeVisible();
    }
    await expect(saveButton).toBeEnabled();
    await answerDialog.getByRole("button", { name: "취소", exact: true }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await openAssessmentWorkAction(page, "policy", "settings");
    await page.locator("#assessment-policy > details > summary").click();
    await expect(page.getByRole("spinbutton", { name: "만점", exact: true })).toHaveValue(String(maximum));
    await expect.poll(async () => (await waitForStudentResult(request, studentToken, created.examId!)).total_score,
      { timeout: 30_000 }).toBe(expected);
    await expect.poll(async () => {
      const parent = await expectParentApi<{ exams?: any[] }>(request, "/student/grades/", parentToken, created.studentId);
      return parent.exams?.find((row) => Number(row.exam_id) === created.examId)?.total_score;
    }, { timeout: 30_000 }).toBe(expected);
    const summary = await expectApi<{ participant_count: number; avg_score: number }>(
      request, "GET", `/results/admin/exams/${created.examId}/summary/?lecture_id=${created.lectureId}`, adminToken,
    );
    expect(summary.participant_count).toBe(1);
    expect(summary.avg_score).toBe(expected);
    const questionStats = await expectApi<Array<{
      question_number: number; attempts: number; correct: number; max_score: number;
    }>>(request, "GET", `/results/admin/exams/${created.examId}/questions/?lecture_id=${created.lectureId}`, adminToken);
    expect(questionStats.find((row) => row.question_number === 1)).toMatchObject({
      attempts: 1, correct: changed ? 0 : 1, max_score: changed ? 0 : 1,
    });
    for (const account of [
      { role: "student" as const, username: STUDENT_USER, password: STUDENT_PASS },
      { role: "parent" as const, username: CONTROLLED_PHONE, password: STUDENT_PASS },
    ]) {
      await loginBrowserAsRealUser(page, "/student/grades", account);
      const card = page.getByRole("link").filter({ hasText: EXAM_TITLE });
      await expect(card).toContainText(`${expected}/${maximum}점`, { timeout: 30_000 });
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(card).toContainText(`${expected}/${maximum}점`, { timeout: 30_000 });
    }
    await loginBrowserAsRealUser(page, setupPath, { role: "admin", username: ADMIN_USER, password: ADMIN_PASS });

    await openAssessmentWorkAction(page, "results", "regrade");
    await page.getByRole("button", { name: "전체 재채점", exact: true }).click();
    const recalculated = page.waitForResponse((response) => matchesApiResponse(response, "POST", `/exams/${created.examId}/recalculate/`), { timeout: 90_000 });
    await page.getByRole("alertdialog", { name: "시험 전체 재채점" }).getByRole("button", { name: "재채점 실행", exact: true }).click();
    const response = await recalculated;
    expect(response.status()).toBe(200);
    const result = await response.json() as { graded: number; failed: unknown[] };
    expect(result.graded).toBeGreaterThan(0);
    expect(result.failed).toEqual([]);
    await expect.poll(async () => (await waitForStudentResult(request, studentToken, created.examId!)).total_score,
      { timeout: 30_000 }).toBe(expected);
    const parent = await expectParentApi<{ exams?: any[] }>(request, "/student/grades/", parentToken, created.studentId);
    expect(parent.exams?.find((row) => Number(row.exam_id) === created.examId)?.total_score).toBe(expected);

    await gotoAndSettle(page, `${BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`);
    await chooseExamHeaderAction(page, "문항별 점수 입력");
    const grading = page.getByRole("dialog").filter({ hasText: `${EXAM_TITLE} 혼합 채점` });
    for (const [index, score] of EXPECTED_WRITTEN_SCORES.entries()) {
      await expect(grading.getByRole("spinbutton", { name: `${STUDENT_NAME} ${31 + index}번 10점 만점 점수` })).toHaveValue(String(score));
    }
    await grading.getByRole("button", { name: "닫기", exact: true }).click();
    for (const account of [
      { role: "student" as const, username: STUDENT_USER, password: STUDENT_PASS },
      { role: "parent" as const, username: CONTROLLED_PHONE, password: STUDENT_PASS },
    ]) {
      await loginBrowserAsRealUser(page, "/student/grades", account);
      const card = page.getByRole("link").filter({ hasText: EXAM_TITLE });
      await expect(card).toContainText(`${expected}/${maximum}점`, { timeout: 30_000 });
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(card).toContainText(`${expected}/${maximum}점`, { timeout: 30_000 });
      await test.info().attach(`regraded-${account.role}-${changed ? 1366 : 390}`, {
        body: await page.screenshot({ fullPage: true }), contentType: "image/png",
      });
    }
  }
}

async function verifyDirectAnswerEntry(
  page: Page,
  request: APIRequestContext,
  adminToken: string,
  studentToken: string,
  questionId: number,
): Promise<void> {
  requireIsolatedScenario();
  expect(questionId).toBeGreaterThan(0);
  const scorePath = `${BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`;
  const draftPath = `/results/admin/sessions/${created.sessionId}/score-draft/`;
  const detailPath = `/results/admin/exams/${created.examId}/enrollments/${created.enrollmentId}/`;
  const openAnswer = async () => {
    const student = page.getByText(STUDENT_NAME, { exact: true }).first();
    await expect(student).toBeVisible({ timeout: 30_000 });
    await student.click();
    const drawer = page.locator(".student-scores-drawer");
    await drawer.locator(".student-scores-drawer__exam-header").filter({ hasText: EXAM_TITLE }).click();
    await drawer.getByRole("button", { name: "답안 보기·입력", exact: true }).click();
    return page.getByRole("dialog").filter({ hasText: `${EXAM_TITLE} 답안 상세` });
  };
  const closeAnswer = async () => {
    const dialog = page.getByRole("dialog").filter({ hasText: `${EXAM_TITLE} 답안 상세` });
    await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await page.locator(".student-scores-drawer")
      .getByRole("button", { name: "학생 성적 상세 닫기 (Esc)", exact: true }).click();
  };

  let previousScore: number = EXPECTED_WRITTEN_SCORES[0];
  // Both writes use the existing isolated student/exam. Restore 47 before the
  // original regrade, role projections and cleanup assertions continue.
  for (const { width, score } of [{ width: 1366, score: 7 }, { width: 390, score: 8 }]) {
    const total = EXPECTED_SCORE - EXPECTED_WRITTEN_SCORES[0] + score;
    await page.setViewportSize({ width, height: 900 });
    await gotoAndSettle(page, scorePath, { timeout: 30_000 });
    await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
    const dialog = await openAnswer();
    await expect(dialog.locator(".srd-edit")).toHaveCount(0);
    const lease = page.waitForResponse((response) => matchesApiResponse(response, "PUT", draftPath));
    await dialog.getByRole("button", { name: "성적 수정", exact: true }).click();
    const acquired = await lease;
    expect(acquired.status()).toBe(200);
    expect(acquired.request().headers()["x-score-editor-client"]).toBeTruthy();
    const input = dialog.getByRole("spinbutton", { name: "31번 서술형 점수", exact: true });
    await expect(input).toHaveValue(String(previousScore));
    const saved = page.waitForResponse((response) => matchesApiResponse(response, "PATCH",
      `${detailPath}items/${questionId}/`));
    await input.fill(String(score));
    await input.press("Tab");
    const savedResponse = await saved;
    expect(savedResponse.status()).toBe(200);
    expect(savedResponse.request().postDataJSON().score).toBe(score);
    expect(savedResponse.request().headers()["x-score-session-id"]).toBe(String(created.sessionId));
    await dialog.getByRole("button", { name: "수정 완료", exact: true }).click();
    await expect(dialog.locator(".srd-read__score-val")).toHaveText(String(total));
    await closeAnswer();
    const release = page.waitForResponse((response) => matchesApiResponse(response, "POST", `${draftPath}commit/`)
      && response.request().postDataJSON()?.release_lease === true);
    await page.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
    expect((await release).status()).toBe(204);
    await expect(page.getByRole("button", { name: "수정", exact: true })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    const readback = await openAnswer();
    await expect(readback.locator(".srd-read__score-val")).toHaveText(String(total));
    const persisted = await expectApi<{ total_score: number; items: Array<{ question_id: number; score: number }> }>(
      request, "GET", detailPath, adminToken);
    expect(persisted.total_score).toBe(total);
    expect(persisted.items.find((item) => Number(item.question_id) === questionId)?.score).toBe(score);
    await expect.poll(async () => (await expectApi<{ total_score: number }>(request, "GET",
      `/student/results/me/exams/${created.examId}/`, studentToken)).total_score,
    { timeout: 30_000 }).toBe(total);
    const bounds = await readback.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
    await test.info().attach(`direct-answer-entry-${width}-${total}`, {
      body: await page.screenshot({ fullPage: true }), contentType: "image/png",
    });
    await closeAnswer();
    previousScore = score;
  }
}

async function verifyStaffSubjectiveRecovery(page: Page, request: APIRequestContext): Promise<void> {
  const username = `qa-omr-assistant-${TS}`;
  const staff = await expectApi<{ id: number }>(request, "POST", "/staffs/", created.adminAccess!, {
    name: `QA OMR 조교 ${TS}`, role: "ASSISTANT", username, password: STUDENT_PASS, is_manager: false,
  }, [201]);
  created.staffId = Number(staff.id);
  const tokens = await loginToken(request, username, STUDENT_PASS);
  created.staffAccess = tokens.access;
  const identity = await expectApi<CurrentUser>(request, "GET", "/core/me/", tokens.access);
  expect(identity.tenantRole).toBe("staff");
  expect(identity.first_login_guide_required).toBe(true);
  const scorePath = `/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`;
  const draftPath = `/results/admin/sessions/${created.sessionId}/score-draft/`;
  const cellSelector = `[data-score-cell="exam:${created.enrollmentId}:${created.examId}:subjective:"]`;
  const expectedSubjective = EXPECTED_WRITTEN_SCORES.reduce((sum, score) => sum + score, 0);

  const editSubjective = async (target: Page) => {
    const options = target.getByRole("button", { name: /표시 옵션/ });
    if (await options.getAttribute("aria-expanded") === "false") await options.click();
    await target.getByRole("button", { name: "수정", exact: true }).click();
    await expect(target.getByRole("button", { name: "점수 입력 마침", exact: true })).toBeVisible();
    const subjective = target.getByRole("group", { name: "시험 점수 입력 방식" })
      .getByRole("button", { name: "주관식", exact: true });
    if (await subjective.getAttribute("aria-pressed") !== "true") {
      await subjective.click();
      await target.getByRole("button", { name: "주관식 입력", exact: true }).click();
    }
  };
  const saveSubjective = async (target: Page, score: number) => {
    await target.locator(cellSelector).getByRole("textbox").fill(String(score));
    const saved = target.waitForResponse((response) => matchesApiResponse(response, "PATCH",
      `/results/admin/exams/${created.examId}/enrollments/${created.enrollmentId}/subjective/`));
    await target.getByRole("button", { name: "점수 입력 마침", exact: true }).click();
    expect((await saved).status()).toBe(200);
    await expect(target.getByRole("button", { name: "수정", exact: true })).toBeVisible();
  };

  for (const width of [1366, 390]) {
    const contexts = await Promise.all([1, 2].map(() => page.context().browser()!.newContext({
      viewport: { width, height: 900 }, serviceWorkers: "block",
    })));
    const guards: Array<{ assertClean: () => void }> = [];
    try {
      const screens = await Promise.all(contexts.map((context) => context.newPage()));
      for (const screen of screens) {
        guards.push(await installQaStudentParentBoundary(screen, request));
        screen.on("request", (req) => {
          const client = req.headers()["x-score-editor-client"];
          if (client) created.staffScoreEditorClientIds.add(client);
        });
        const [scores] = await Promise.all([
          screen.waitForResponse((response) => matchesApiResponse(response, "GET",
            `/results/admin/sessions/${created.sessionId}/scores/`), { timeout: 45_000 }).then(async (response) => {
              expect(response.status()).toBe(200);
              // Read while this document still owns the response; login also reloads.
              return await response.json() as { meta?: { exams?: Array<{ exam_id: number }> } };
            }),
          loginBrowserAsRealUser(screen, scorePath, { role: "staff", username, password: STUDENT_PASS }),
        ]);
        expect(scores.meta?.exams?.some((exam) => Number(exam.exam_id) === created.examId)).toBe(true);
        await expect(screen.getByRole("button", { name: /표시 옵션/ })).toBeVisible({ timeout: 30_000 });
      }
      const [first, second] = screens;
      await editSubjective(first);
      await saveSubjective(first, expectedSubjective + 1);
      await editSubjective(first);
      await first.locator(cellSelector).getByRole("textbox").click();
      await expect.poll(async () => {
        const state = await apiFetch<{ active_editors: Array<{ active_cell: { sub?: string; enrollmentId: number }; has_pending_changes: boolean }> }>(
          request, "GET", draftPath, tokens.access, undefined, { "X-Score-Editor-Client": `qa-observer-${TS}` });
        expect(state.status).toBe(200);
        return state.body.active_editors.some((editor) => editor.active_cell.sub === "subjective"
          && editor.active_cell.enrollmentId === created.enrollmentId && editor.has_pending_changes === false);
      }, { timeout: 15_000 }).toBe(true);
      // First document stays open: this proves explicit same-account transfer,
      // independently of best-effort document-exit delivery.
      await editSubjective(second);
      const cell = second.locator(cellSelector);
      await expect(cell).toContainText("내 다른 화면에서 입력 중", { timeout: 15_000 });
      await expect(cell.getByRole("textbox")).toHaveCount(0);
      const claimed = second.waitForResponse((response) => matchesApiResponse(response, "PUT", draftPath)
        && response.request().postDataJSON()?.take_over_same_user === true);
      await cell.getByRole("button", { name: "이 화면에서 이어 입력", exact: true }).click();
      expect((await claimed).status()).toBe(200);
      await expect(cell.getByRole("textbox")).toBeFocused();
      await saveSubjective(second, expectedSubjective);
      await second.reload({ waitUntil: "domcontentloaded" });
      const options = second.getByRole("button", { name: /표시 옵션/ });
      if (await options.getAttribute("aria-expanded") === "false") await options.click();
      await second.getByRole("button", { name: "객관식 + 주관식", exact: true }).click();
      await expect(cell).toContainText(String(expectedSubjective));
      const screenshot = await second.screenshot({ fullPage: true });
      await test.info().attach(`staff-subjective-recovered-${width}`, { body: screenshot, contentType: "image/png" });
      expect((await expectApi<CurrentUser>(request, "GET", "/core/me/", tokens.access)).first_login_guide_required).toBe(false);
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
      guards.forEach((guard) => guard.assertClean());
    }
  }
}

async function cleanup(request: APIRequestContext): Promise<void> {
  const token = created.adminAccess;
  if (!token) return;
  const failures: string[] = [];

  // Staff leases belong to that actual user, not the administrator cleanup token.
  if (created.staffAccess && created.sessionId) {
    for (const clientId of created.staffScoreEditorClientIds) {
      try {
        const released = await apiFetch(request, "POST", `/results/admin/sessions/${created.sessionId}/score-draft/commit/`,
          created.staffAccess, { release_lease: true }, { "X-Score-Editor-Client": clientId });
        if (![204, 404].includes(released.status)) failures.push(`staff score lease cleanup -> ${released.status}`);
      } catch {
        failures.push("staff score lease cleanup transport failed");
      }
    }
  }

  const remove = async (
    method: string,
    path: string,
    data?: Record<string, unknown>,
    acceptedStatuses: number[] = [200, 202, 204, 404],
    extraHeaders?: Record<string, string>,
  ) => {
    let out: { status: number; body: unknown };
    try {
      out = await apiFetch(request, method, path, token, data, extraHeaders);
    } catch (error) {
      out = {
        status: 0,
        body: { error: error instanceof Error ? error.message : String(error) },
      };
    }
    if (!acceptedStatuses.includes(out.status)) {
      emitOmrCleanupStatus("remove", acceptedStatuses, out.status, safeLectureSessionDeleteBlocker(out.body));
      failures.push(`${method} ${path} -> ${out.status} ${JSON.stringify(out.body)}`);
    }
    return out;
  };

  if (created.staffId) await remove("DELETE", `/staffs/${created.staffId}/`);
  if (created.emptyLectureId) {
    const path = `/lectures/lectures/${created.emptyLectureId}/`;
    await remove("DELETE", path, undefined, [204, 404]);
    await remove("GET", path, undefined, [404]);
  }

  for (const id of created.submissionIds) {
    await remove("DELETE", `/submissions/submissions/${id}/`);
  }
  for (const id of created.sessionEnrollmentIds) {
    await remove("DELETE", `/enrollments/session-enrollments/${id}/`);
  }
  if (created.studentId) {
    await remove("POST", "/students/bulk_delete/", { ids: [created.studentId] }, [200, 204]);
    await remove(
      "POST",
      "/students/bulk_permanent_delete/",
      { ids: [created.studentId] },
      [200],
    );
  }
  if (created.enrollmentId) await remove("DELETE", `/enrollments/${created.enrollmentId}/`);
  let archivedExamHandoff = false;
  const extraExamDeleteStatuses = new Map<number, "archived" | "absent">();
  for (const examId of created.extraExamIds ?? []) {
    const examDelete = await remove("DELETE", `/exams/${examId}/?session_id=${created.sessionId}`,
      undefined, [200, 204, 404]);
    if (examDelete.status === 200) {
      if ((examDelete.body as { action?: unknown } | null)?.action === "archived") {
        archivedExamHandoff = true;
        extraExamDeleteStatuses.set(examId, "archived");
      } else {
        emitOmrCleanupStatus("archive-action", [200], examDelete.status, null);
        failures.push(`unexpected extra exam cleanup action -> 200 ${JSON.stringify(examDelete.body)}`);
      }
    } else if (examDelete.status === 204 || examDelete.status === 404) {
      extraExamDeleteStatuses.set(examId, "absent");
    }
  }
  if (created.examId && created.sessionId) {
    const examDelete = await remove(
      "DELETE",
      `/exams/${created.examId}/?session_id=${created.sessionId}`,
      undefined,
      [200, 204, 404],
    );
    if (examDelete.status === 200) {
      const action = (examDelete.body as { action?: unknown } | null)?.action;
      if (action !== "archived") {
        emitOmrCleanupStatus("archive-action", [200], examDelete.status, null);
        failures.push(
          `unexpected exam cleanup action -> 200 ${JSON.stringify(examDelete.body)}`,
        );
      } else {
        archivedExamHandoff = true;
      }
    }
  }
  if (created.sessionId) {
    // A leftover score-draft lease (any client id captured above) blocks
    // session/lecture delete with 403 ("score edit drafts" /
    // "sessions with score edit drafts") -- release every one, before the
    // delete attempts below. A stale/foreign client id or an already-
    // released draft both return 204 (score_draft_view.py:441-442), so
    // looping over every captured id is safe. A lock conflict (409) is a
    // real cleanup defect, not swallowed here -- only 204/404 are accepted.
    for (const clientId of created.scoreEditorClientIds) {
      await remove(
        "POST",
        `/results/admin/sessions/${created.sessionId}/score-draft/commit/`,
        { release_lease: true },
        [204, 404],
        { "X-Score-Editor-Client": clientId },
      );
    }
  }
  if (!archivedExamHandoff && created.sessionId) {
    await remove("DELETE", `/lectures/sessions/${created.sessionId}/`);
  }
  if (!archivedExamHandoff && created.lectureId) {
    await remove("DELETE", `/lectures/lectures/${created.lectureId}/`);
  }

  for (const [label, path] of [
    ...(created.staffId ? [[`staff ${created.staffId}`, `/staffs/${created.staffId}/`] as const] : []),
    ...created.submissionIds.map((id) => [`submission ${id}`, `/submissions/submissions/${id}/`] as const),
    ...(!archivedExamHandoff && created.examId
      ? [[`exam ${created.examId}`, `/exams/${created.examId}/`] as const]
      : []),
    ...(created.studentId ? [[`student ${created.studentId}`, `/students/${created.studentId}/`] as const] : []),
    ...(!archivedExamHandoff && created.sessionId
      ? [[`session ${created.sessionId}`, `/lectures/sessions/${created.sessionId}/`] as const]
      : []),
    ...(!archivedExamHandoff && created.lectureId
      ? [[`lecture ${created.lectureId}`, `/lectures/lectures/${created.lectureId}/`] as const]
      : []),
  ]) {
    const verification = await apiFetch(request, "GET", path, token).catch((error) => {
      emitOmrCleanupStatus("verify-absent", [404], 0, null);
      throw error;
    });
    if (verification.status !== 404) {
      emitOmrCleanupStatus("verify-absent", [404], verification.status, null);
      failures.push(`verify ${label} absent -> ${verification.status} ${JSON.stringify(verification.body)}`);
    }
  }

  if (archivedExamHandoff && created.examId) {
    const retained = await apiFetch<{ id?: number; title?: string; is_active?: boolean }>(
      request,
      "GET",
      `/exams/${created.examId}/?include_inactive=true`,
      token,
    ).catch((error) => {
      emitOmrCleanupStatus("verify-archive", [200], 0, null);
      throw error;
    });
    if (
      retained.status !== 200
      || Number(retained.body?.id) !== created.examId
      || retained.body?.title !== EXAM_TITLE
      || retained.body?.is_active !== false
    ) {
      emitOmrCleanupStatus("verify-archive", [200], retained.status, null);
      failures.push(
        `verify archived E2E exam handoff -> ${retained.status} ${JSON.stringify(retained.body)}`,
      );
    } else {
      console.log(
        `OMR cleanup handoff: retained archived exam=${created.examId}, ` +
        `session=${created.sessionId ?? 0}, lecture=${created.lectureId ?? 0}; ` +
        "the fixed SSM Cleanup for the exact Setup tenant and post-cleanup Inspect zero are required.",
      );
    }
  }
  for (const examId of created.extraExamIds ?? []) {
    const archived = extraExamDeleteStatuses.get(examId) === "archived";
    const retained = await apiFetch<{ id?: number; is_active?: boolean }>(request, "GET",
      `/exams/${examId}/${archived ? "?include_inactive=true" : ""}`, token);
    if (archived
      ? retained.status !== 200 || retained.body?.id !== examId || retained.body?.is_active !== false
      : retained.status !== 404) {
      emitOmrCleanupStatus(archived ? "verify-archive" : "verify-absent", archived ? [200] : [404], retained.status, null);
      failures.push(`verify extra E2E exam cleanup -> ${retained.status} ${JSON.stringify(retained.body)}`);
    }
  }

  if (failures.length > 0) {
    throw new Error(`OMR production fixture cleanup failed:\n${failures.join("\n")}`);
  }
}

test.describe.serial("[E2E] OMR 업로드/검토/재채점 실사용 검증", () => {
  test.describe.configure({ retries: 0 });

  test.afterAll(async ({ request }) => {
    await cleanup(request);
  });

  test("OMR PDF 업로드 후 운영자 리뷰 저장이 성적과 학생 화면에 반영된다", async ({ page, request }) => {
    requireIsolatedScenario();
    // resolvedScoreEditorClientId() is a per-document-load module constant
    // (src/shared/scoring/scoreEditLease.ts), so page.reload() below mints a
    // second one. A score-draft lease opened under either id must be
    // released in cleanup(), or it permanently blocks session/lecture
    // delete (view_dependencies.py's "score edit drafts" guard counts rows,
    // not lease freshness).
    page.on("request", (req) => {
      const clientId = req.headers()["x-score-editor-client"];
      if (clientId) created.scoreEditorClientIds.add(clientId);
    });
    const adminTokens = await loginTokenViaRequest(request, "admin");
    created.adminAccess = adminTokens.access;

    const lecture = await expectApi<{ id: number }>(request, "POST", "/lectures/lectures/", adminTokens.access, {
      title: LECTURE_TITLE,
      name: "E2E검증",
      subject: "수학",
      description: "OMR 업로드/검토/재채점 실사용 canary",
      start_date: TODAY_KST,
      lecture_time: "목 19:00 ~ 21:00",
      color: "#0f766e",
      chip_label: "OM",
      is_active: true,
    });
    created.lectureId = Number(lecture.id);

    const session = await expectApi<{ id: number }>(request, "POST", "/lectures/sessions/", adminTokens.access, {
      lecture: created.lectureId,
      title: SESSION_TITLE,
      date: TODAY_KST,
      order: 1,
    });
    created.sessionId = Number(session.id);

    const student = await expectApi<{ id: number }>(request, "POST", "/students/", adminTokens.access, {
      name: STUDENT_NAME,
      parent_phone: CONTROLLED_PHONE,
      ps_number: STUDENT_USER,
      no_phone: true,
      school_type: "HIGH",
      grade: 1,
      initial_password: STUDENT_PASS,
      parent_initial_password_mode: "fixed",
      parent_initial_password: STUDENT_PASS,
      memo: "E2E OMR canary. 계정 안내 필수 발송 정책과 함께 OMR 업로드/검토 검증용.",
    });
    created.studentId = Number(student.id);

    const enrollments = await expectApi<Array<{ id: number }>>(
      request,
      "POST",
      "/enrollments/bulk_create/",
      adminTokens.access,
      { lecture: created.lectureId, students: [created.studentId] },
    );
    created.enrollmentId = Number(enrollments[0].id);

    const sessionEnrollments = await expectApi<Array<{ id: number }>>(
      request,
      "POST",
      "/enrollments/session-enrollments/bulk_create/",
      adminTokens.access,
      { session: created.sessionId, enrollments: [created.enrollmentId] },
    );
    created.sessionEnrollmentIds = sessionEnrollments.map((row) => Number(row.id));

    const exam = await expectApi<{ id: number }>(request, "POST", "/exams/", adminTokens.access, {
      title: EXAM_TITLE,
      description: "mixed OMR -> pending projection -> manual essay -> final projection canary",
      exam_type: "regular",
      session_id: created.sessionId,
      pass_score: 15,
      max_score: 50,
      grading_mode: "mixed",
      manual_grading_method: "score",
      choice_question_count: 30,
      answer_visibility: "hidden",
      student_results_published: true,
    });
    created.examId = Number(exam.id);

    const questions = await expectApi<Array<{ id: number; number: number }>>(
      request,
      "POST",
      `/exams/${created.examId}/questions/init/`,
      adminTokens.access,
      {
        choice_count: 30,
        choice_score: 1,
        essay_count: 2,
        essay_score: 10,
        question_types: [
          ...Array.from({ length: 30 }, () => "choice"),
          "essay",
          "essay",
        ],
      },
    );
    const questionIdsByNumber = questions
      .sort((a, b) => Number(a.number) - Number(b.number))
      .map((q) => Number(q.id));
    const objectiveQuestionIds = questionIdsByNumber.slice(0, EXPECTED_ANSWERS.length);
    const writtenQuestionIds = questionIdsByNumber.slice(EXPECTED_ANSWERS.length);
    expect(objectiveQuestionIds).toHaveLength(30);
    expect(writtenQuestionIds).toHaveLength(2);

    // The first upload deliberately precedes key registration and student
    // identification. Recovery below uses this same original submission.

    await expectApi(
      request,
      "PUT",
      `/exams/${created.examId}/enrollments/?session_id=${created.sessionId}`,
      adminTokens.access,
      { enrollment_ids: [created.enrollmentId] },
      [200],
    );

    await loginBrowserAsRealUser(page, `/workspace/mobile/exams/${created.examId}/omr`,
      { role: "teacher", username: "ymath-qa-resource-publisher", password: ADMIN_PASS });
    const teacherPreview = await request.post(`${API}/api/v1/exams/${created.examId}/omr/preview/`, {
      headers: { ...headers(adminTokens.access), Accept: "text/html" },
      data: omrPrintOptions,
      timeout: 90_000,
    });
    expect(teacherPreview.status()).toBe(200);
    const capability = await expectApi<{ auto_apply_supported?: boolean; partial_apply_supported?: boolean }>(
      request, "GET", `/exams/${created.examId}/omr/defaults/`, adminTokens.access,
    );
    const teacherBubbles = await essayBubblesFromPreview(page, await teacherPreview.text(), [
      [8], capability.auto_apply_supported ? [] : [5, 4],
    ]);
    const pdfBuffer = await downloadDisplayedSheet(page);
    // A sheet printed before the setting was turned off remains eligible for scanning.
    await setEssayScorePrinting(request, adminTokens.access, created.examId, false);
    const markedPdfBuffer = await markOmrPdf(
      pdfBuffer, EXPECTED_ANSWERS, null, teacherBubbles,
    );

    const emptyLectureTitle = `[E2E-${TS}] 삭제 확인용 강의`;
    const emptyLecture = await expectApi<{ id: number }>(request, "POST", "/lectures/lectures/", adminTokens.access, {
      title: emptyLectureTitle,
      name: "E2E검증",
      subject: "수학",
      start_date: TODAY_KST,
      is_active: true,
    });
    created.emptyLectureId = emptyLecture.id;

    await loginBrowserAsRealUser(page, "/workspace/lectures", {
      role: "admin", username: ADMIN_USER, password: ADMIN_PASS,
    });
    await test.step("강의 삭제는 연결된 수강 기록을 보호하고 빈 강의는 목록에서 제거한다", async () => {
      const confirmation = page.getByRole("alertdialog", { name: "강의 삭제", exact: true });
      for (const target of [
        { title: LECTURE_TITLE, id: created.lectureId, status: 403 },
        { title: emptyLectureTitle, id: emptyLecture.id, status: 204 },
      ]) {
        await page.getByRole("button", { name: `${target.title} 설정`, exact: true }).click();
        await page.getByRole("menuitem", { name: "강의 삭제", exact: true }).click();
        await expect(confirmation).toContainText(target.title);
        await expect(confirmation.getByRole("button", { name: "취소", exact: true })).toBeFocused();
        const path = `/lectures/lectures/${target.id}/`;
        const deleted = page.waitForResponse((response) => matchesApiResponse(response, "DELETE", path));
        await confirmation.getByRole("button", { name: "영구 삭제", exact: true }).click();
        const response = await deleted;
        expect(response.status()).toBe(target.status);
        if (target.status === 403) {
          expect(await response.json()).toMatchObject({ detail: "This lecture has lecture enrollments and cannot be deleted." });
          await expect(page.getByText(/연결된 기록이 있어 강의를 삭제할 수 없습니다/).first()).toBeVisible();
        }
      }
      const kept = page.getByRole("link", { name: `${LECTURE_TITLE} 강의 열기`, exact: true });
      const removed = page.getByRole("link", { name: `${emptyLectureTitle} 강의 열기`, exact: true });
      await expect(removed).toHaveCount(0);
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(kept).toBeVisible();
      await expect(removed).toHaveCount(0);
      await expectApi(request, "GET", `/lectures/lectures/${emptyLecture.id}/`, adminTokens.access, undefined, [404]);
    });
    await gotoAndSettle(page, `${BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`, { timeout: 45_000 });
    const draftDialog = page.getByRole("dialog", { name: /임시저장된 변경/ });
    if (await draftDialog.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await draftDialog.getByRole("button", { name: "버리기", exact: true }).click();
      await expect(draftDialog).toBeHidden({ timeout: 5_000 });
    }
    await revealScoreManagement(page);
    await expect(page.getByRole("button", { name: "OMR 스캔 등록" })).toBeVisible({ timeout: 30_000 });
    await revealScoreManagement(page);
    await expect(page.getByRole("button", { name: "OMR 스캔 등록" })).toBeEnabled();
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "OMR 스캔 등록" }).click();
    const uploadDialog = page.getByRole("dialog").filter({ hasText: "OMR 스캔 등록" });
    await expect(uploadDialog.getByText(/업로드 전에 점수를 확인하세요/)).toBeVisible();
    await expect(uploadDialog.locator(".admin-omr-upload").getByText("스캔본·촬영 사진 선택")).toBeVisible({ timeout: 10_000 });

    await uploadDialog.locator(".admin-omr-upload input[type='file']").setInputFiles({
      name: `omr-realuse-${TS}.pdf`,
      mimeType: "application/pdf",
      buffer: markedPdfBuffer,
    });
    await expect(uploadDialog.getByText(`omr-realuse-${TS}.pdf`)).toBeVisible();
    await waitForRenderSettled(page);
    const startUpload = uploadDialog.getByRole("button", { name: "올리고 채점하기", exact: true });
    await expect(startUpload).toBeEnabled();

    const initializePath = `/submissions/submissions/exams/${created.examId}/omr/batches/`;
    const uploadPath = `/api/v1/submissions/submissions/exams/${created.examId}/omr/batch/`;
    type BatchItem = { id: string; ordinal: number; submission_id: number | null; status: string };
    type WorkboxBatch = { id: string; exam_id: number; session_id: number | null; items: BatchItem[] };
    type UploadReceipt = {
      id: string;
      submission_ids?: number[];
      items?: BatchItem[];
    };
    const workboxPath = "/submissions/submissions/omr/batches/";
    const scopedBatches = async () => (await expectApi<WorkboxBatch[]>(request, "GET", workboxPath, adminTokens.access))
      .filter((batch) => batch.exam_id === created.examId && batch.session_id === created.sessionId);
    const isPost = (req: Request, pathname: string) => {
      const url = new URL(req.url());
      return req.method() === "POST" && url.pathname === pathname && !url.search;
    };
    const waitForInitialize = () => page.waitForResponse(
      (response) => isPost(response.request(), `/api/v1${initializePath}`), { timeout: 90_000 },
    );
    await test.step("올리고 채점하기 응답이 끊겨도 같은 접수 작업으로 다시 시도한다", async () => {
      // The release route checks and forwards the real request. Drop the
      // first 201 in the page's XHR after its headers reach the browser.
      const ackLoss = await page.evaluateHandle((pathname) => {
        const originalOpen = XMLHttpRequest.prototype.open;
        let armed = true;
        const state = {
          losses: 0,
          restore() {
            armed = false;
            if (XMLHttpRequest.prototype.open === interceptOpen) XMLHttpRequest.prototype.open = originalOpen;
          },
        };
        const interceptOpen = function (
          this: XMLHttpRequest, method: string, target: string | URL,
          ...options: [async?: boolean, username?: string | null, password?: string | null]
        ) {
          Reflect.apply(originalOpen, this, [method, target, ...options]);
          const url = new URL(target, window.location.href);
          if (method.toUpperCase() !== "POST" || url.pathname !== pathname || url.search) return;
          this.addEventListener("readystatechange", () => {
            if (!armed || this.readyState !== XMLHttpRequest.HEADERS_RECEIVED || this.status !== 201) return;
            state.losses++;
            state.restore();
            this.abort();
          });
        };
        XMLHttpRequest.prototype.open = interceptOpen;
        return state;
      }, `/api/v1${initializePath}`);

      let multipartPosts = 0;
      const countMultipartPost = (req: Request) => { if (isPost(req, uploadPath)) multipartPosts++; };
      page.on("request", countMultipartPost);
      try {
        const [firstResponse] = await Promise.all([waitForInitialize(), startUpload.click()]);
        expect(firstResponse.status()).toBe(201);
        const input = firstResponse.request().postDataJSON() as Record<string, unknown>;
        expect(input).toMatchObject({
          client_request_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
          session_id: created.sessionId,
          total_count: 1,
        });
        await expectOmrUploadRetry(uploadDialog);
        expect(await ackLoss.evaluate((state) => state.losses)).toBe(1);
        await expect(uploadDialog.getByText(`omr-realuse-${TS}.pdf`)).toBeVisible();
        expect(multipartPosts).toBe(0);

        const pending = await scopedBatches();
        expect(pending).toHaveLength(1);
        const original = pending[0];
        expect(original.items).toEqual([
          expect.objectContaining({ id: expect.any(String), ordinal: 1, submission_id: null, status: "pending_admission" }),
        ]);

        const [replayResponse, uploadResponse] = await Promise.all([
          waitForInitialize(),
          page.waitForResponse((response) => isPost(response.request(), uploadPath), { timeout: 90_000 }),
          startUpload.click(),
        ]);
        expect(replayResponse.status()).toBe(201);
        expect(replayResponse.request().postDataJSON()).toEqual(input);
        expect(await replayResponse.json()).toMatchObject({
          id: original.id,
          items: [{ id: original.items[0].id, ordinal: 1, submission_id: null }],
        });
        expect(uploadResponse.status()).toBe(201);
        const receipt = await uploadResponse.json() as UploadReceipt;
        created.submissionIds = (receipt.submission_ids ?? []).map(Number);
        expect(created.submissionIds).toHaveLength(1);
        expect(receipt).toMatchObject({ id: original.id, items: [
          { id: original.items[0].id, ordinal: 1, submission_id: created.submissionIds[0] },
        ] });
        await expectApi(request, "POST", initializePath, adminTokens.access, { ...input, total_count: 2 }, [409]);
        expect((await scopedBatches()).map((batch) => batch.id)).toEqual([original.id]);
        expect(multipartPosts).toBe(1);
      } finally {
        page.off("request", countMultipartPost);
        await ackLoss.evaluate((state) => state.restore());
        await ackLoss.dispose();
      }
    });
    const submissionId = created.submissionIds[0];
    // The durable receipt counts admitted files separately from grading.
    await expect(uploadDialog.getByText("접수 확인 1장")).toBeVisible({ timeout: 20_000 });
    const ledger = uploadDialog.getByLabel("답안지별 접수 내역");
    await ledger.locator("summary").click();
    await expect(ledger.getByRole("listitem")).toHaveCount(1);
    await expect(ledger.getByRole("listitem")).toContainText("1번 답안지");
    await uploadDialog.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(uploadDialog).toBeHidden();

    const reviewDetail = await waitForOmrAnswers(
      request,
      adminTokens.access,
      submissionId,
      objectiveQuestionIds.length,
    );
    expect(reviewDetail.answers.map((row: any) => Number(row.question_id)).sort((a: number, b: number) => a - b))
      .toEqual([...objectiveQuestionIds].sort((a, b) => a - b));
    expect(reviewDetail.enrollment_id).toBeNull();
    expect(
      [...reviewDetail.answers]
        .sort((a: any, b: any) => Number(a.question_no) - Number(b.question_no))
        .map((row: any) => String(row.answer)),
    ).toEqual(EXPECTED_ANSWERS);

    await recoverMissingOmrConfiguration(page, request, adminTokens.access, submissionId, objectiveQuestionIds, writtenQuestionIds, markedPdfBuffer);

    await gotoAndSettle(
      page,
      `${BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/exams?examId=${created.examId}`,
      { timeout: 45_000 },
    );
    await openAssessmentWorkAction(page, "results", "results");
    const reviewEntry = page.locator(".omr-entry");
    await expect(reviewEntry.locator(".omr-entry__title")).toContainText("OMR 검토", { timeout: 30_000 });
    await reviewEntry.getByRole("button", { name: /처리하기|OMR 다시 보기/ }).click();
    const examReview = page.getByRole("dialog", { name: "OMR 검토", exact: true });
    await expect(examReview).toBeVisible({ timeout: 20_000 });
    await examReview.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(examReview).toBeHidden();
    const workboxReview = await openOmrReviewFromWorkbox(page);
    // Objective answers are reviewed here. Teacher score marks are reviewed in the grading grid.
    await expect(workboxReview.locator(".orw-q-row")).toHaveCount(objectiveQuestionIds.length, { timeout: 30_000 });
    await expectDecodedOmrScan(workboxReview);
    await page.screenshot({ path: `e2e/screenshots/omr-review-realuse-scan-${TS}.png`, fullPage: true });

    const pickButton = page.getByRole("button", { name: "학생 검색·연결" });
    if (await pickButton.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await pickButton.click();
      const studentPicker = page.getByRole("dialog", { name: "학생 선택" });
      await studentPicker.getByRole("textbox", { name: "학생 검색" }).fill(STUDENT_NAME);
      await expect(studentPicker.getByRole("button", { name: new RegExp(STUDENT_NAME.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }))
        .toBeVisible({ timeout: 15_000 });
      await studentPicker.getByRole("button", { name: new RegExp(STUDENT_NAME.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).click();
      await expect(page.locator(".orw-identifier__picked")).toContainText(STUDENT_NAME, { timeout: 10_000 });
      await expect(page.getByRole("dialog", { name: "학생 선택" })).toBeHidden();
    }

    const firstAnswerRow = page.locator(".orw-q-row").first();
    await expect(firstAnswerRow.locator(".orw-q-row__num")).toHaveText("1번");
    const originalChoice = firstAnswerRow.getByRole("button", { name: "1", exact: true });
    await expect(originalChoice).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    await originalChoice.click();
    await expect(firstAnswerRow).toContainText("미응답");
    await expect(page.getByRole("button", { name: "저장 + 재채점" })).toBeEnabled();

    const blankSaveResponsePromise = page.waitForResponse(
      (resp) =>
        resp.request().method() === "POST" &&
        resp.url().includes(`/submissions/submissions/${submissionId}/manual-edit/`),
      { timeout: 90_000 },
    );
    await page.getByRole("button", { name: "저장 + 재채점" }).click();
    const blankSaveResponse = await blankSaveResponsePromise;
    expect(blankSaveResponse.status()).toBe(200);
    const blankSaveBody = await blankSaveResponse.json() as { score?: number; total_score?: number };
    const pendingSubtotal = EXPECTED_OBJECTIVE_SCORE
      + (capability.partial_apply_supported ? EXPECTED_WRITTEN_SCORES[0] : 0);
    expect(blankSaveBody).toMatchObject({ projection_ready: false });
    expect(blankSaveBody.score ?? blankSaveBody.total_score).toBe(pendingSubtotal - 1);
    await expect(page.getByText(
      `저장 소계 ${pendingSubtotal - 1}점 · 서술형 채점 대기`,
    ))
      .toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: "변경 사항 없음" }))
      .toBeDisabled({ timeout: 20_000 });
    await expect(firstAnswerRow).toContainText("미응답");
    const blankDetail = await expectApi<{ answers: Array<{ question_id: number; answer: string }> }>(
      request, "GET", `/submissions/submissions/${submissionId}/manual-edit/`, adminTokens.access,
    );
    expect(blankDetail.answers.find((answer) => answer.question_id === objectiveQuestionIds[0])?.answer).toBe("");

    await originalChoice.click();
    await expect(page.getByRole("button", { name: "저장 + 재채점" })).toBeEnabled();
    const saveResponsePromise = page.waitForResponse(
      (resp) =>
        resp.request().method() === "POST" &&
        resp.url().includes(`/submissions/submissions/${submissionId}/manual-edit/`),
      { timeout: 90_000 },
    );
    await page.getByRole("button", { name: "저장 + 재채점" }).click();
    const saveResponse = await saveResponsePromise;
    expect(saveResponse.status()).toBe(200);
    const saveBody = await saveResponse.json() as { graded?: boolean; score?: number; total_score?: number };
    expect(saveBody.graded).toBe(true);
    expect(saveBody).toMatchObject({ projection_ready: false });
    expect(saveBody.score ?? saveBody.total_score).toBe(pendingSubtotal);

    await expect(page.getByText(
      `저장 소계 ${pendingSubtotal}점 · 서술형 채점 대기`,
    )).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".orw-list-row__score").filter({ hasText: `저장 ${pendingSubtotal}점` }))
      .toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: `e2e/screenshots/omr-review-realuse-admin-${TS}.png`, fullPage: true });

    const studentTokens = await loginToken(request, STUDENT_USER, STUDENT_PASS);
    const pendingGrades = await expectApi<{ exams?: any[]; exam_summary?: { scored_count?: number } }>(
      request,
      "GET",
      "/student/grades/",
      studentTokens.access,
    );
    const pendingStudentExam = pendingGrades.exams?.find((row) => Number(row.exam_id) === created.examId);
    expect(pendingStudentExam?.grading_status).toBe("subjective_pending");
    expect(pendingStudentExam?.is_provisional).toBe(true);
    expect(pendingStudentExam?.total_score).toBeNull();
    expect(pendingStudentExam?.rank).toBeNull();
    expect(pendingStudentExam?.wrong_question_numbers).toEqual([]);
    expect(pendingGrades.exam_summary?.scored_count).toBe(0);

    const pendingAnalytics = await expectApi<{ summary?: { scored_exam_count?: number; avg_score_pct?: number | null }; trends?: unknown[] }>(
      request,
      "GET",
      "/student/grades/analytics/",
      studentTokens.access,
    );
    expect(pendingAnalytics.summary?.scored_exam_count).toBe(0);
    expect(pendingAnalytics.summary?.avg_score_pct).toBeNull();
    expect(pendingAnalytics.trends).toEqual([]);

    const parentTokens = await loginToken(request, CONTROLLED_PHONE, STUDENT_PASS);
    const pendingParentGrades = await expectParentApi<{
      exams?: any[];
      exam_summary?: { scored_count?: number };
    }>(request, "/student/grades/", parentTokens.access, created.studentId);
    const pendingParentExam = pendingParentGrades.exams?.find(
      (row) => Number(row.exam_id) === created.examId,
    );
    expect(pendingParentExam?.grading_status).toBe("subjective_pending");
    expect(pendingParentExam?.total_score).toBeNull();
    expect(pendingParentExam?.rank).toBeNull();
    expect(pendingParentGrades.exam_summary?.scored_count).toBe(0);

    const pendingParentAnalytics = await expectParentApi<{
      summary?: { scored_exam_count?: number; avg_score_pct?: number | null };
      trends?: unknown[];
    }>(request, "/student/grades/analytics/", parentTokens.access, created.studentId);
    expect(pendingParentAnalytics.summary?.scored_exam_count).toBe(0);
    expect(pendingParentAnalytics.summary?.avg_score_pct).toBeNull();
    expect(pendingParentAnalytics.trends).toEqual([]);

    const pendingAdminGrades = await expectApi<{ exams?: any[]; exam_summary?: { scored_count?: number } }>(
      request,
      "GET",
      `/results/admin/student-grades/?student_id=${created.studentId}&include_exam_corrections=1`,
      adminTokens.access,
    );
    const pendingAdminExam = pendingAdminGrades.exams?.find((row) => Number(row.exam_id) === created.examId);
    expect(pendingAdminExam?.grading_status).toBe("subjective_pending");
    expect(pendingAdminExam?.correction?.correction_status).toBeNull();
    expect(pendingAdminExam?.total_score).toBeNull();
    expect(pendingAdminGrades.exam_summary?.scored_count).toBe(0);

    const pendingExamSummary = await expectApi<{ avg_score?: number; pass_count?: number; fail_count?: number }>(
      request,
      "GET",
      `/results/admin/exams/${created.examId}/summary/?lecture_id=${created.lectureId}`,
      adminTokens.access,
    );
    expect(pendingExamSummary.avg_score).toBe(0);
    expect(pendingExamSummary.pass_count).toBe(0);
    expect(pendingExamSummary.fail_count).toBe(0);

    await loginBrowserAsRealUser(
      page,
      "/student/grades",
      { role: "student", username: STUDENT_USER, password: STUDENT_PASS },
    );
    await waitForRenderSettled(page, { timeout: 20_000 });
    const pendingCard = page.getByRole("link").filter({ hasText: EXAM_TITLE });
    await expect(pendingCard).toContainText("채점 진행 중", { timeout: 20_000 });
    await expect(pendingCard).toContainText("서술형 채점 중");
    await expect(pendingCard).not.toContainText(`${EXPECTED_OBJECTIVE_SCORE}/50점`);
    await expect(pendingCard).not.toContainText(`${pendingSubtotal}/50점`);

    await loginBrowserAsRealUser(
      page,
      "/student/grades",
      { role: "parent", username: CONTROLLED_PHONE, password: STUDENT_PASS },
    );
    await waitForRenderSettled(page, { timeout: 20_000 });
    const pendingParentCard = page.getByRole("link").filter({ hasText: EXAM_TITLE });
    await expect(pendingParentCard).toContainText("채점 진행 중", { timeout: 20_000 });
    await expect(pendingParentCard).toContainText("서술형 채점 중");
    await expect(pendingParentCard).not.toContainText(`${EXPECTED_OBJECTIVE_SCORE}/50점`);
    await expect(pendingParentCard).not.toContainText(`${pendingSubtotal}/50점`);

    await loginBrowserAsRealUser(
      page,
      `/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/exams?examId=${created.examId}`,
      { role: "admin", username: ADMIN_USER, password: ADMIN_PASS },
    );
    await page.setViewportSize({ width: 1366, height: 900 });
    // Keep both preloaded scopes fresh: ordinary cache expiry must not hide a
    // missed invalidation. Only Date is fixed; real API requests/timers continue.
    await page.clock.setFixedTime(Date.now());
    const scope = page.getByRole("group", { name: "성적 조회 강의 필터" });
    const loadScope = async (lectureId: number | null, select: () => Promise<void>) => {
      await Promise.all([
        ...["questions", "results"].map(async (endpoint) => {
          const response = await page.waitForResponse((candidate) => {
            const url = new URL(candidate.url());
            return candidate.request().method() === "GET"
              && url.pathname === `/api/v1/results/admin/exams/${created.examId}/${endpoint}/`
              && url.searchParams.get("lecture_id") === (lectureId === null ? null : String(lectureId));
          });
          expect(response.status()).toBe(200);
        }),
        select(),
      ]);
    };
    await loadScope(null, () => openAssessmentWorkAction(page, "results", "results"));
    await page.getByRole("button", { name: "문항별 정답률 보기", exact: true }).click();
    await expect(page.getByText("아직 분석할 확정 채점 결과가 없습니다", { exact: true })).toBeVisible();
    await loadScope(created.lectureId!, () => scope.getByRole("button").filter({ hasText: LECTURE_TITLE }).click());
    await expect(page.getByText("아직 분석할 확정 채점 결과가 없습니다", { exact: true })).toBeVisible();
    const adminResults = page.getByRole("region", { name: "시험 학생별 결과", exact: true });
    await expect(adminResults).toContainText("서술형 입력 필요");
    await page.getByRole("button", { name: "주관식·서술형 입력하기", exact: true }).click();
    const gradingDialog = page.getByRole("region", { name: "혼합 채점 워크스페이스", exact: true });
    const firstWrittenCell = gradingDialog.getByRole("spinbutton", {
      name: `${STUDENT_NAME} 31번 10점 만점 점수`,
    });
    const secondWrittenCell = gradingDialog.getByRole("spinbutton", {
      name: `${STUDENT_NAME} 32번 10점 만점 점수`,
    });
    await expect(firstWrittenCell).toHaveValue(capability.partial_apply_supported ? "8" : "", { timeout: 30_000 });
    await expect(secondWrittenCell).toHaveValue("");
    if (!capability.partial_apply_supported) {
      await gradingDialog.getByRole("button", {
        name: capability.auto_apply_supported ? "OMR 점수 1칸 채우기" : "OMR 점수 2칸 채우기", exact: true,
      }).click();
    }
    if (capability.auto_apply_supported) {
      await expect(secondWrittenCell).toHaveValue("");
      await secondWrittenCell.fill(String(EXPECTED_WRITTEN_SCORES[1]));
      await secondWrittenCell.press("Tab");
    }
    await expect(firstWrittenCell).toHaveValue(String(EXPECTED_WRITTEN_SCORES[0]));
    await expect(secondWrittenCell).toHaveValue(String(EXPECTED_WRITTEN_SCORES[1]));
    const beforeConfirm = await expectApi<{ exams?: any[] }>(request, "GET", "/student/grades/", studentTokens.access);
    expect(beforeConfirm.exams?.find((row) => Number(row.exam_id) === created.examId)?.total_score).toBeNull();
    await gradingDialog.getByRole("button", { name: "입력 내용 확인", exact: true }).click();
    await expect(gradingDialog.getByText("1명 · 결시 0명 · 성적 계산 완료", { exact: true }))
      .toBeVisible({ timeout: 30_000 });
    await gradingDialog.getByRole("button", { name: "1명 성적 확정", exact: true }).click();
    await expect(page.getByText("1명의 성적을 확정했습니다.")).toBeVisible({ timeout: 30_000 });

    const statistics = page.locator("details").filter({
      has: page.locator("summary", { hasText: "전체 문항 통계 보기" }),
    });
    const assertWrittenStatistics = async () => {
      await expect(statistics).toBeVisible();
      await expect(statistics).toHaveAttribute("open", "");
      for (const [index, score] of EXPECTED_WRITTEN_SCORES.entries()) {
        const row = statistics.getByRole("row").filter({
          has: page.getByRole("cell", { name: `${31 + index}번`, exact: true }),
        });
        await expect(row).toBeVisible();
        await expect(row.getByRole("cell").nth(1)).toHaveText("0.0%");
        await expect(row.getByRole("cell").nth(2)).toHaveText(`${score.toFixed(1)}점`);
        await expect(row.getByRole("cell").nth(3)).toHaveText("0");
        await expect(row.getByRole("cell").nth(4)).toHaveText("1");
      }
      await expect(adminResults).toContainText(STUDENT_NAME);
      await expect(adminResults).not.toContainText("서술형 입력 필요");
      if (page.viewportSize()!.width < 640) {
        await expect(adminResults.getByText(`1차 ${EXPECTED_SCORE}점`, { exact: true })).toBeVisible();
      } else {
        await expect(adminResults.locator('[title="등수 산정 점수"]')).toHaveText(String(EXPECTED_SCORE));
      }
    };
    // No navigation, reload or explicit refetch before these assertions: the
    // mounted lecture scope and the previously cached all scope must update.
    await assertWrittenStatistics();
    const method = adminResults.getByRole("combobox", { name: "1차 제출 방식" });
    await method.selectOption("paper");
    await expect(adminResults).toContainText(`종이 OMR · 확정 1명 · 평균 ${EXPECTED_SCORE}점`);
    await method.selectOption("online");
    await expect(adminResults).toContainText("온라인 · 확정 0명");
    await method.selectOption("all");
    await scope.getByRole("button", { name: /전체 성적/ }).click();
    await assertWrittenStatistics();
    await page.clock.setSystemTime(Date.now());
    for (const lectureId of [null, created.lectureId]) {
      const suffix = lectureId == null ? "" : `?lecture_id=${lectureId}`;
      const rows = await expectApi<Array<{
        question_number: number; attempts: number; correct: number; accuracy: number; avg_score: number;
      }>>(request, "GET", `/results/admin/exams/${created.examId}/questions/${suffix}`, adminTokens.access);
      for (const [index, score] of EXPECTED_WRITTEN_SCORES.entries()) {
        expect(rows.find((row) => row.question_number === 31 + index)).toMatchObject({
          attempts: 1, correct: 0, accuracy: 0, avg_score: score,
        });
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await openAssessmentWorkAction(page, "results", "results");
    await page.getByRole("button", { name: "문항별 정답률 보기", exact: true }).click();
    await assertWrittenStatistics();
    await scope.getByRole("button").filter({ hasText: LECTURE_TITLE }).click();
    await assertWrittenStatistics();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

    await verifyDirectAnswerEntry(page, request, adminTokens.access, studentTokens.access, questionIdsByNumber[30]);

    await gotoAndSettle(page,
      `${BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/exams?examId=${created.examId}`,
      { timeout: 30_000 });
    await openAssessmentWorkAction(page, "results", "regrade");
    await page.getByRole("button", { name: "전체 재채점", exact: true }).click();
    const recalculateResponse = page.waitForResponse((response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === `/api/v1/exams/${created.examId}/recalculate/`,
    { timeout: 90_000 });
    await page.getByRole("alertdialog", { name: "시험 전체 재채점" })
      .getByRole("button", { name: "재채점 실행", exact: true }).click();
    const recalculated = await recalculateResponse;
    expect(recalculated.status()).toBe(200);
    const recalculation = await recalculated.json() as { graded: number; failed: unknown[] };
    expect(recalculation.graded).toBeGreaterThan(0);
    expect(recalculation.failed).toEqual([]);
    await gotoAndSettle(page,
      `${BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`,
      { timeout: 30_000 });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await chooseExamHeaderAction(page, "문항별 점수 입력");
    const reloadedGradingDialog = page.getByRole("dialog").filter({
      hasText: `${EXAM_TITLE} 혼합 채점`,
    });
    await expect(reloadedGradingDialog.getByRole("spinbutton", {
      name: `${STUDENT_NAME} 31번 10점 만점 점수`,
    })).toHaveValue(String(EXPECTED_WRITTEN_SCORES[0]), { timeout: 30_000 });
    await expect(reloadedGradingDialog.getByRole("spinbutton", {
      name: `${STUDENT_NAME} 32번 10점 만점 점수`,
    })).toHaveValue(String(EXPECTED_WRITTEN_SCORES[1]));
    expect(await reloadedGradingDialog.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    )).toBe(true);

    await page.setViewportSize({ width: 1366, height: 900 });
    await gotoAndSettle(page, `${BASE}/workspace/students/${created.studentId}`, { timeout: 30_000 });
    const detail = page.getByTestId("student-detail-overlay");
    const examTab = detail.getByRole("tab", { name: /^시험/ });
    await examTab.click();
    const examRow = detail.locator("[data-correction-status]").filter({ hasText: EXAM_TITLE });
    await expect(examRow).toHaveAttribute("data-correction-status", "pending", { timeout: 20_000 });
    await examRow.getByRole("button", { name: "오답 수정" }).click();
    const correctionReason = detail.getByRole("textbox", { name: "오답 확인 사유" });
    await correctionReason.fill("서술형 재풀이 확인");
    const saveDecision = detail.getByRole("button", { name: "오답 완료로 저장" });
    await saveDecision.click();
    await expect(examRow).toHaveAttribute("data-correction-status", "completed", { timeout: 20_000 });
    await expect(saveDecision).toBeEnabled();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await examTab.click();
    await expect(examRow).toHaveAttribute("data-correction-status", "completed");
    await examRow.getByRole("button", { name: "오답 수정" }).click();
    await expect(correctionReason).toHaveValue("서술형 재풀이 확인");
    expect(await detail.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const learner = await expectApi<{ exams: { exam_id: number; correction_status: string }[] }>(
      request, "GET", "/student/grades/", studentTokens.access,
    );
    expect(learner.exams.find((row) => Number(row.exam_id) === created.examId)?.correction_status).toBe("COMPLETED");
    const studentResult = await waitForStudentResult(request, studentTokens.access, created.examId);
    expect(studentResult.total_score).toBe(EXPECTED_SCORE);
    expect(studentResult.analysis.wrong_question_numbers).toEqual([31, 32]);

    const finalParentGrades = await expectParentApi<{ exams?: any[] }>(
      request,
      "/student/grades/",
      parentTokens.access,
      created.studentId,
    );
    const finalParentExam = finalParentGrades.exams?.find(
      (row) => Number(row.exam_id) === created.examId,
    );
    expect(finalParentExam?.grading_status).not.toBe("subjective_pending");
    expect(finalParentExam?.correction_status).toBe("COMPLETED");
    expect(finalParentExam?.total_score).toBe(EXPECTED_SCORE);
    type FinalAnalytics = {
      summary: { scored_exam_count: number; avg_score_pct: number };
      trends: Array<{ exam_id: number; score_pct: number }>;
    };
    const finalStudentAnalytics = await expectApi<FinalAnalytics>(
      request, "GET", "/student/grades/analytics/", studentTokens.access,
    );
    const finalParentAnalytics = await expectParentApi<FinalAnalytics>(
      request, "/student/grades/analytics/", parentTokens.access, created.studentId,
    );
    for (const analytics of [finalStudentAnalytics, finalParentAnalytics]) {
      expect(analytics.summary.scored_exam_count).toBe(1);
      expect(analytics.summary.avg_score_pct).toBe(EXPECTED_SCORE / 50 * 100);
      expect(analytics.trends.map((row) => ({ exam_id: row.exam_id, score_pct: row.score_pct })))
        .toEqual([{ exam_id: created.examId, score_pct: EXPECTED_SCORE / 50 * 100 }]);
    }

    await loginBrowserAsRealUser(
      page,
      "/student/grades",
      { role: "student", username: STUDENT_USER, password: STUDENT_PASS },
    );
    await waitForRenderSettled(page, { timeout: 20_000 });
    const finalStudentCard = page.getByRole("link").filter({ hasText: EXAM_TITLE });
    await expect(finalStudentCard).toContainText(`${EXPECTED_SCORE}/50점`, { timeout: 20_000 });
    await expect(finalStudentCard).not.toContainText("채점 진행 중");
    await expect(finalStudentCard).not.toContainText("서술형 채점 중");
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForRenderSettled(page, { timeout: 20_000 });
    await expect(page.getByRole("link").filter({ hasText: EXAM_TITLE }))
      .toContainText(`${EXPECTED_SCORE}/50점`, { timeout: 20_000 });
    await page.screenshot({ path: `e2e/screenshots/omr-review-realuse-student-${TS}.png`, fullPage: true });

    await loginBrowserAsRealUser(
      page,
      "/student/grades",
      { role: "parent", username: CONTROLLED_PHONE, password: STUDENT_PASS },
    );
    await waitForRenderSettled(page, { timeout: 20_000 });
    const finalParentCard = page.getByRole("link").filter({ hasText: EXAM_TITLE });
    await expect(finalParentCard).toContainText(`${EXPECTED_SCORE}/50점`, { timeout: 20_000 });
    await expect(finalParentCard).not.toContainText("채점 진행 중");
    await expect(finalParentCard).not.toContainText("서술형 채점 중");
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForRenderSettled(page, { timeout: 20_000 });
    await expect(page.getByRole("link").filter({ hasText: EXAM_TITLE }))
      .toContainText(`${EXPECTED_SCORE}/50점`, { timeout: 20_000 });
    await page.screenshot({ path: `e2e/screenshots/omr-review-realuse-parent-${TS}.png`, fullPage: true });

    await verifyChangedAnswerAndMaximum(page, request, adminTokens.access, studentTokens.access, parentTokens.access);
    await verifyStaffSubjectiveRecovery(page, request);
    await expect.poll(async () => (await waitForStudentResult(request, studentTokens.access, created.examId!)).total_score,
      { timeout: 30_000 }).toBe(EXPECTED_SCORE);
    const restoredParentGrades = await expectParentApi<{ exams?: any[] }>(request, "/student/grades/", parentTokens.access, created.studentId);
    expect(restoredParentGrades.exams?.find((row) => Number(row.exam_id) === created.examId)?.total_score).toBe(EXPECTED_SCORE);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("link").filter({ hasText: EXAM_TITLE })).toContainText(`${EXPECTED_SCORE}/50점`);
  });

  test("서술형 별도 번호와 새 OMR 채택 후 수기 점수가 유지된다", async ({ page, request }) => {
    const adminAccess = created.adminAccess!;
    const studentAccess = (await loginToken(request, STUDENT_USER, STUDENT_PASS)).access;
    const parentAccess = (await loginToken(request, CONTROLLED_PHONE, STUDENT_PASS)).access;
    const setupPath = `/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/exams?examId=${created.examId}`;
    await loginBrowserAsRealUser(page, setupPath,
      { role: "admin", username: ADMIN_USER, password: ADMIN_PASS });
    await openAssessmentWorkAction(page, "policy", "settings");
    const policyDisclosure = page.locator("#assessment-policy > details");
    if (!(await policyDisclosure.evaluate((details: HTMLDetailsElement) => details.open))) {
      await policyDisclosure.locator(":scope > summary").click();
    }
    await expect(policyDisclosure).toHaveJSProperty("open", true);
    await policyDisclosure.getByRole("radio", { name: /^서술형끼리/ }).check();
    const numberingSaved = page.waitForResponse((response) => matchesApiResponse(response, "PATCH", `/exams/${created.examId}/`));
    await page.getByRole("button", { name: "운영 설정 저장", exact: true }).click();
    expect((await numberingSaved).status()).toBe(200);
    await page.reload({ waitUntil: "domcontentloaded" });
    await openAssessmentWorkAction(page, "policy", "settings");
    await expect(page.locator("#assessment-policy")).toContainText("서술형 별도 번호");
    const exam = await expectApi<{ essay_numbering: string }>(request, "GET", `/exams/${created.examId}/`, adminAccess);
    expect(exam.essay_numbering).toBe("separate");
    await loginBrowserAsRealUser(page, setupPath, {
      role: "teacher", username: "ymath-qa-resource-publisher", password: ADMIN_PASS,
    });
    await openAssessmentWorkAction(page, "policy", "answers");
    await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
    const answerDialog = page.getByRole("dialog").filter({ has: page.getByRole("tab", { name: "답안 등록", exact: true }) });
    await expect(answerDialog.locator(".answer-key-row--essay .answer-key-row__num"))
      .toHaveText(["서술형 1번", "서술형 2번"]);
    await answerDialog.getByRole("tab", { name: "OMR 답안지" }).click();
    const numbering = answerDialog.getByRole("group", { name: "서술형 번호" });
    await expect(numbering.getByRole("radio", { name: /^서술형끼리/ })).toBeChecked();
    for (const [label, expectedNumbers] of [
      [/^전체 순서대로/, ["31", "32"]],
      [/^서술형끼리/, ["1", "2"]],
    ] as const) {
      // This radio follows the async exam mutation. Verify the saved selection,
      // after the fieldset unlocks, instead of checking during the click.
      const option = numbering.getByRole("radio", { name: label });
      const [saved] = await Promise.all([
        page.waitForResponse(response => matchesApiResponse(response, "PATCH", `/exams/${created.examId}/`)),
        option.click(),
      ]);
      expect(saved.status()).toBe(200);
      await expect(option).toBeEnabled();
      await expect(option).toBeChecked();
      await expect(answerDialog.frameLocator("iframe").locator(".dr-n")).toHaveText([...expectedNumbers]);
    }
    const marks = answerDialog.getByRole("radiogroup", { name: "서술형 교사 채점란" });
    const savedMarks = page.waitForResponse(response => matchesApiResponse(response, "PATCH", `/exams/${created.examId}/omr/essay-score-marks/`));
    await marks.getByRole("radio", { name: "사용", exact: true }).click();
    expect((await savedMarks).status()).toBe(200);
    await expect(answerDialog.frameLocator("iframe").locator(".essay-score-bubble")).toHaveCount(18);
    const examPdf = await downloadDisplayedSheet(page);

    const defaults = await expectApi<{
      essay_numbering: string; essay_question_numbers: number[];
      auto_apply_supported?: boolean; partial_apply_supported?: boolean;
    }>(
      request, "GET", `/exams/${created.examId}/omr/defaults/`, adminAccess,
    );
    expect(defaults.essay_numbering).toBe("separate");
    expect(defaults.essay_question_numbers).toEqual([31, 32]);
    const previewHtml = await answerDialog.locator("iframe").getAttribute("srcdoc");
    if (!previewHtml) throw new Error("시험 OMR 미리보기가 비어 있습니다.");
    const previewEssay = await page.evaluate((html) => {
      const document = new DOMParser().parseFromString(html, "text/html");
      return {
        labels: Array.from(document.querySelectorAll(".dc-h-a"), (element) => element.textContent?.trim()),
        numbers: Array.from(document.querySelectorAll(".dr-n"), (element) => element.textContent?.trim()),
      };
    }, previewHtml);
    expect(previewEssay).toEqual({ labels: ["서술형 2문항"], numbers: ["1", "2"] });

    await page.setViewportSize({ width: 390, height: 844 });
    await gotoAndSettle(page, `${BASE}/workspace/tools/omr`);
    await page.getByRole("radio", { name: "서술형만", exact: true }).click();
    await page.getByRole("spinbutton", { name: /문항 수/ }).fill("2");
    const paperPreview = page.frameLocator('iframe[title="OMR 답안지 미리보기"]');
    await expect(paperPreview.locator("[data-essay-score-question]").first().locator(".essay-score-bubble"))
      .toHaveText(Array.from("012345678"));
    await expect(paperPreview.locator(".es-a")).toHaveCount(0);
    await expect(paperPreview.locator("[data-essay-score-question]")).toHaveCount(2);
    const paperHtml = await paperPreview.locator("html").evaluate(element => element.outerHTML);
    const paperBubbles = await essayBubblesFromPreview(page, paperHtml, [[0], [8]]);
    const toolPdf = await downloadDisplayedSheet(page);
    const markedToolPdf = await markOmrPdf(toolPdf, [], null, paperBubbles);
    await test.info().attach("독립-OMR-0점-8점-가상마킹.pdf", { body: markedToolPdf, contentType: "application/pdf" });
    const markedToolImage = await renderOmrScanImage(markedToolPdf);
    await test.info().attach("독립-OMR-가상마킹.png", { body: markedToolImage, contentType: "image/png" });
    await loginBrowserAsRealUser(page, "/student/grades",
      { role: "student", username: STUDENT_USER, password: STUDENT_PASS });
    const studentCard = page.getByRole("link").filter({ hasText: EXAM_TITLE });
    await expect(studentCard).toContainText("서술형 1번");
    await expect(studentCard).toContainText("서술형 2번");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("link").filter({ hasText: EXAM_TITLE })).toContainText("서술형 1번");

    // Send the changed scan as an image alongside a damaged camera file. Only the
    // readable scan enters the worker, and both ordinals remain visible in the batch.
    const answers = [...EXPECTED_ANSWERS];
    answers[0] = "2";
    const replacementBubbles = await essayBubblesFromPreview(page, previewHtml, [
      [0], [0, 2],
    ]);
    const markedPdf = await markOmrPdf(
      examPdf, answers, CONTROLLED_PHONE.slice(-8), replacementBubbles, true,
    );
    const scanImage = await renderOmrScanImage(markedPdf);
    await loginBrowserAsRealUser(page,
      `/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`,
      { role: "admin", username: ADMIN_USER, password: ADMIN_PASS });
    await revealScoreManagement(page);
    await page.getByRole("button", { name: "OMR 스캔 등록" }).click();
    const uploadDialog = page.getByRole("dialog").filter({ hasText: "OMR 스캔 등록" });
    await uploadDialog.locator(".admin-omr-upload input[type='file']").setInputFiles([
      { name: `omr-rescan-${TS}.png`, mimeType: "image/png", buffer: scanImage },
      { name: `omr-damaged-${TS}.jpg`, mimeType: "image/jpeg", buffer: Buffer.from("invalid image bytes") },
    ]);
    const uploaded = page.waitForResponse((response) => response.request().method() === "POST"
      && response.url().includes(`/submissions/submissions/exams/${created.examId}/omr/batch/`),
    { timeout: 90_000 });
    await uploadDialog.getByRole("button", { name: "올리고 채점하기", exact: true }).click();
    const uploadResponse = await uploaded;
    expect(uploadResponse.status()).toBe(201);
    const uploadBody = await uploadResponse.json() as OmrUploadBatchSummary & { submission_ids: number[] };
    expect(uploadBody.submission_ids).toHaveLength(1);
    const replacementId = uploadBody.submission_ids[0];
    created.submissionIds.push(replacementId);
    expect(uploadBody.items?.find((item) => item.ordinal === 1)).toMatchObject({
      admission_status: "received", submission_id: replacementId,
    });
    const batch = await expectApi<OmrUploadBatchSummary>(
      request, "GET", `/submissions/submissions/omr/batches/${uploadBody.id}/`, adminAccess,
    );
    expect(batch.admission_failed_ordinals).toEqual([2]);
    expect(batch.items?.find((item) => item.ordinal === 2)).toMatchObject({
      admission_status: "failed", failure_code: "invalid_file_content", submission_id: null,
    });
    await expect(uploadDialog.getByRole("button", { name: "미접수 파일 다시 접수", exact: true })).toBeVisible();
    await uploadDialog.getByRole("button", { name: "닫기", exact: true }).click();
    const scan = await waitForOmrAnswers(request, adminAccess, replacementId, 30);
    // The worker preserves the crossed option until the teacher explicitly removes it.
    expect(scan.answers.find((row: { question_no: number | null }) => row.question_no === 1)).toMatchObject({
      answer: "2,4",
      omr: { status: "ambiguous", stroke_marks: { "4": "cross" } },
    });
    await expect.poll(async () => {
      const detail = await expectApi<{
        submission_id: number; enrollment_id: number | null; submission_status: string;
        meta: { identifier_status?: string };
      }>(request, "GET", `/submissions/submissions/${replacementId}/manual-edit/`, adminAccess);
      return {
        id: detail.submission_id, enrollment: detail.enrollment_id,
        status: detail.submission_status, identifier: detail.meta.identifier_status,
      };
    }, { timeout: 30_000, intervals: [1_000, 2_000] }).toEqual({
      id: replacementId, enrollment: null,
      status: "needs_identification", identifier: "matched_duplicate",
    });

    const [detailResponse, replacementReview] = await Promise.all([
      page.waitForResponse((response) => matchesApiResponse(
        response, "GET", `/submissions/submissions/${replacementId}/manual-edit/`,
      ), { timeout: 30_000 }),
      (async () => {
        const workbox = await openOmrReviewFromWorkbox(page, { total: 2, needsIdentification: 1, failed: 1 });
        await workbox.locator(".orw-list-row").filter({ hasText: "미식별 학생" }).click();
        await expect(workbox.getByRole("button", { name: "학생 검색·연결" })).toBeVisible();
        await workbox.getByRole("button", { name: "닫기", exact: true }).click();
        await expect(workbox).toBeHidden();

        // Reopen the receipt and finish identification above the still-open upload dialog.
        await revealScoreManagement(page);
        await page.getByRole("button", { name: "OMR 스캔 등록" }).click();
        await uploadDialog.getByRole("region", { name: "OMR 채점 결과" })
          .getByRole("button", { name: "1번 답안지 학생 확인", exact: true }).click({ timeout: 30_000 });
        const review = page.getByRole("dialog", { name: "OMR 검토", exact: true });
        await review.getByRole("tab", { name: "원본", exact: true }).click();
        await expectDecodedOmrScan(review);
        const editTab = review.getByRole("tab", { name: "확인", exact: true });
        await editTab.click();
        await expect(editTab).toHaveAttribute("aria-selected", "true");
        return review;
      })(),
    ]);
    expect(detailResponse.status()).toBe(200);
    const replacementDetail = await detailResponse.json() as {
      submission_id: number; enrollment_id: number | null; submission_status: string;
      answers: unknown[];
      meta: {
        identifier_status?: string;
        manual_review?: { reasons?: string[] };
        ai_result?: { result?: { essay_scores?: unknown[] } };
      };
    };
    expect(replacementDetail.submission_id).toBe(replacementId);
    expect(replacementDetail.answers).toHaveLength(30);
    expect(replacementDetail.meta.ai_result?.result?.essay_scores).toMatchObject([
      { question_number: 31, status: "ok", score: 0, marked_values: [0] },
      { question_number: 32, status: "ambiguous", score: null },
    ]);
    // A second scan is deliberately left unmatched until the teacher confirms
    // replacement of the student's existing completed answer sheet.
    expect(replacementDetail.enrollment_id).toBeNull();
    expect(replacementDetail.submission_status).toBe("needs_identification");
    expect(replacementDetail.meta.identifier_status).toBe("matched_duplicate");
    expect(replacementDetail.meta.manual_review?.reasons).toContain("DUPLICATE_ENROLLMENT");
    const crossed = replacementReview.locator(".orw-q-row").filter({ hasText: "4번 X 취소 추정" });
    const cross = crossed.getByRole("button", { name: "4", exact: true });
    await expect(cross).toHaveAttribute("aria-pressed", "true");
    await cross.click();
    await expect(cross).toHaveAttribute("aria-pressed", "false");
    await expect(crossed.getByRole("button", { name: "2", exact: true })).toHaveAttribute("aria-pressed", "true");
    const picker = replacementReview.getByRole("button", { name: "학생 검색·연결" });
    await expect(picker).toBeVisible();
    await picker.click();
    const studentPicker = page.getByRole("dialog", { name: "학생 선택" });
    const phoneSuffix = CONTROLLED_PHONE.slice(-4);
    const filteredResponse = page.waitForResponse((response) => {
      if (!matchesApiResponse(response, "GET", `/submissions/submissions/exams/${created.examId}/candidates/`)) return false;
      const params = new URL(response.url()).searchParams;
      return params.get("session_id") === String(created.sessionId) && params.get("q") === phoneSuffix
        && params.get("unmatched_only") === "1";
    });
    await studentPicker.getByRole("textbox", { name: "학생 검색" }).fill(phoneSuffix);
    const filtered = await filteredResponse;
    expect(filtered.status()).toBe(200);
    expect(await filtered.json()).toMatchObject({ session_id: created.sessionId, candidates: [] });
    await expect(studentPicker.getByText("일치하는 학생이 없습니다.")).toBeVisible();
    const candidates = page.waitForResponse((response) => {
      if (!matchesApiResponse(response, "GET", `/submissions/submissions/exams/${created.examId}/candidates/`)) return false;
      const params = new URL(response.url()).searchParams;
      return params.get("session_id") === String(created.sessionId) && params.get("q") === phoneSuffix
        && !params.has("unmatched_only");
    });
    await studentPicker.getByRole("checkbox", { name: "매칭된 학생도 보기" }).check();
    const candidateResponse = await candidates;
    expect(candidateResponse.status()).toBe(200);
    expect(await candidateResponse.json()).toMatchObject({
      session_id: created.sessionId,
      candidates: [expect.objectContaining({ enrollment_id: created.enrollmentId, already_matched: true })],
    });
    await studentPicker.getByRole("button", { name: new RegExp(STUDENT_NAME.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).click();
    await expect(studentPicker).toBeHidden();
    await expect(replacementReview.locator(".orw-identifier__picked")).toContainText(STUDENT_NAME);
    // The score toolbar moves at 1023px. The pending match stays with this scan.
    await page.setViewportSize({ width: 1100, height: 900 });
    await expect(page.locator(".scores-primary-actions")).toBeVisible();
    await expect(replacementReview.locator(".orw-identifier__picked")).toContainText(STUDENT_NAME);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator(".scores-management > summary")).toContainText("차시·성적 작업");
    await expect(replacementReview.locator(".orw-identifier__picked")).toBeVisible();
    const duplicateResponse = page.waitForResponse((response) => matchesApiResponse(
      response, "POST", `/submissions/submissions/${replacementId}/manual-edit/`,
    ));
    await replacementReview.getByRole("button", { name: "저장 + 재채점", exact: true }).click();
    const conflict = await duplicateResponse;
    expect(conflict.status()).toBe(409);
    expect(await conflict.json()).toMatchObject({
      code: "DUPLICATE_ENROLLMENT", conflict_submission_id: created.submissionIds[0],
    });
    const duplicateDialog = page.getByRole("alertdialog", { name: "이미 매칭된 답안지가 있습니다" });
    await expect(duplicateDialog).toBeVisible();
    const replacementSaved = page.waitForResponse((response) => matchesApiResponse(
      response, "POST", `/submissions/submissions/${replacementId}/manual-edit/`,
    ), { timeout: 60_000 });
    await duplicateDialog.getByRole("button", { name: "덮어쓰기", exact: true }).click();
    expect((await replacementSaved).status()).toBe(200);
    const savedScan = await expectApi<{
      answers: { question_no: number | null; answer: string }[];
    }>(request, "GET", `/submissions/submissions/${replacementId}/manual-edit/`, adminAccess);
    expect(savedScan.answers.find((row) => row.question_no === 1)?.answer).toBe("2");
    await expect.poll(async () => (await waitForStudentResult(request, studentAccess, created.examId!)).total_score,
      { timeout: 60_000 }).toBe(EXPECTED_SCORE - 1);
    const parent = await expectParentApi<{ exams?: any[] }>(request, "/student/grades/", parentAccess, created.studentId!);
    expect(parent.exams?.find((row) => Number(row.exam_id) === created.examId)?.total_score).toBe(EXPECTED_SCORE - 1);
    await replacementReview.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(replacementReview).toBeHidden();
    await expect(uploadDialog.getByRole("listitem", { name: "1번 답안지", exact: true })).toContainText(STUDENT_NAME);
    await uploadDialog.getByRole("button", { name: "닫기", exact: true }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    const current = await expectApi<{ submission_id?: number; total_score?: number }>(request, "GET",
      `/results/admin/exams/${created.examId}/enrollments/${created.enrollmentId}/`, adminAccess);
    expect(current.submission_id).toBe(replacementId);
    expect(current.total_score).toBe(EXPECTED_SCORE - 1);
    const reopened = await openOmrReviewFromWorkbox(page);
    const savedRow = reopened.locator(".orw-list-row")
      .filter({ has: page.getByText(STUDENT_NAME, { exact: true }) })
      .filter({ has: page.getByText(`저장 ${EXPECTED_SCORE - 1}점`, { exact: true }) });
    await expect(savedRow).toBeVisible();
    await reopened.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(reopened).toBeHidden();
    await chooseExamHeaderAction(page, "문항별 점수 입력");
    const gradingDialog = page.getByRole("dialog").filter({ hasText: `${EXAM_TITLE} 혼합 채점` });
    await expect(gradingDialog.getByRole("spinbutton", {
      name: `${STUDENT_NAME} 서술형 1번 10점 만점 점수`,
    })).toHaveValue(String(EXPECTED_WRITTEN_SCORES[0]));
    await expect(gradingDialog.getByRole("spinbutton", {
      name: `${STUDENT_NAME} 서술형 2번 10점 만점 점수`,
    })).toHaveValue(String(EXPECTED_WRITTEN_SCORES[1]));
    await expect(gradingDialog.getByRole("img", { name: "OMR 0", exact: true })).toBeVisible();
    await expect(gradingDialog.getByRole("img", { name: "OMR 확인", exact: true })).toBeVisible();
    if (defaults.auto_apply_supported) {
      await expect(gradingDialog.getByText(/기존 점수 1칸 유지/)).toBeVisible();
    } else {
      await expect(gradingDialog.getByRole("button", { name: "OMR 점수 0칸 채우기", exact: true })).toBeDisabled();
    }
    await loginBrowserAsRealUser(page, "/student/grades",
      { role: "student", username: STUDENT_USER, password: STUDENT_PASS });
    await expect(page.getByRole("link").filter({ hasText: EXAM_TITLE })).toContainText(`${EXPECTED_SCORE - 1}/50점`);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("link").filter({ hasText: EXAM_TITLE })).toContainText(`${EXPECTED_SCORE - 1}/50점`);
    // Finish the reloaded student screen's resources before the strict context
    // teardown blocks new requests. An unfinished reload must still fail here.
    await page.waitForLoadState("networkidle", { timeout: 20_000 });
    await expect(page.getByRole("link").filter({ hasText: EXAM_TITLE })).toContainText(`${EXPECTED_SCORE - 1}/50점`);
    // Teacher review edits answers, never the uploaded pixels. The rotation
    // scenario needs a single mark, independent of the earlier cross review.
    const rotationPdf = await markOmrPdf(examPdf, answers, CONTROLLED_PHONE.slice(-8), replacementBubbles);
    await verifyOriginalOnlyRescan(page, request, rotationPdf);
    if (defaults.auto_apply_supported) {
      await verifyUnattendedOmr(page, request, adminAccess, studentAccess, parentAccess,
        defaults.partial_apply_supported ? "automatic" : "legacy");
      if (defaults.partial_apply_supported) {
        await verifyUnattendedOmr(page, request, adminAccess, studentAccess, parentAccess, "agent");
        await verifyUnattendedOmr(page, request, adminAccess, studentAccess, parentAccess, "missing");
        await verifyUnattendedOmr(page, request, adminAccess, studentAccess, parentAccess, "packet");
      }
    }
  });

  test("3·5·3+5를 실제 제출하고 수기 보정 재채점의 확인 경로를 연다", async ({ page, request }) => {
    const adminAccess = created.adminAccess!;
    const examTitle = `OMR 복수 정답 실사용 검증 ${TS}`;
    const exam = await expectApi<{ id: number }>(request, "POST", "/exams/", adminAccess, {
      title: examTitle, description: "qa-* alternative choice answers and manual review canary",
      exam_type: "regular", session_id: created.sessionId, pass_score: 2, max_score: 3,
      grading_mode: "choice", choice_question_count: 3,
      answer_visibility: "hidden", student_results_published: true,
      open_at: new Date().toISOString(),
    });
    const examId = Number(exam.id);
    created.extraExamIds.push(examId);
    const questions = await expectApi<Array<{ id: number; number: number }>>(
      request, "POST", `/exams/${examId}/questions/init/`, adminAccess,
      { choice_count: 3, choice_score: 1, essay_count: 0, essay_score: 0,
        question_types: ["choice", "choice", "choice"] },
    );
    const questionIds = questions.sort((a, b) => a.number - b.number).map((row) => Number(row.id));
    expect(questionIds).toHaveLength(3);
    await expectApi(request, "POST", "/exams/answer-keys/", adminAccess, {
      exam: examId,
      answers: Object.fromEntries(questionIds.map((id) => [String(id), "3|5|3,5"])),
    });
    await expectApi(request, "PUT", `/exams/${examId}/enrollments/?session_id=${created.sessionId}`,
      adminAccess, { enrollment_ids: [created.enrollmentId] }, [200]);

    await loginBrowserAsRealUser(page, `/student/exams/${examId}/submit`,
      { role: "student", username: STUDENT_USER, password: STUDENT_PASS });
    for (const [number, answer] of [[1, "3"], [2, "5"], [3, "3,5"]] as const) {
      await page.getByLabel(`${number}번 답`, { exact: true }).fill(answer);
    }
    await expect(page.getByText("3/3문항 (100%)")).toBeVisible();
    const submitted = page.waitForResponse((response) => response.request().method() === "POST"
      && new URL(response.url()).pathname === `/api/v1/student/exams/${examId}/submit/`);
    await page.getByRole("button", { name: "제출하기", exact: true }).click();
    await page.locator("[data-confirm-dialog]").getByRole("button", { name: "제출", exact: true }).click();
    const submittedResponse = await submitted;
    expect(submittedResponse.status()).toBe(201);
    const submissionId = Number((await submittedResponse.json() as { submission_id: number }).submission_id);
    created.submissionIds.push(submissionId);
    const studentAccess = (await loginToken(request, STUDENT_USER, STUDENT_PASS)).access;
    await expect.poll(async () => (await waitForStudentResult(request, studentAccess, examId)).total_score,
      { timeout: 30_000 }).toBe(3);
    const scored = await waitForStudentResult(request, studentAccess, examId);
    expect(scored.total_score).toBe(3);
    expect(scored.analysis.wrong_question_numbers).toEqual([]);
    await gotoAndSettle(page, `${BASE}/student/grades`, { timeout: 30_000 });
    await expect(page.getByRole("link").filter({ hasText: examTitle })).toContainText("3/3점");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("link").filter({ hasText: examTitle })).toContainText("3/3점");

    // The teacher's correction is an explicit ResultItem.manual fact. Regrading
    // must skip that submission, preserve the correction, and expose the review.
    const clientId = `omr-review-${TS}`;
    const editHeaders = {
      "X-Score-Editor-Client": clientId,
      "X-Score-Session-Id": String(created.sessionId),
    };
    created.scoreEditorClientIds.add(clientId);
    const lease = await apiFetch(request, "PUT", `/results/admin/sessions/${created.sessionId}/score-draft/`,
      adminAccess,
      { changes: [], active_cell: { type: "exam", enrollmentId: created.enrollmentId,
        examId, sub: "item", questionId: questionIds[0] } }, editHeaders);
    expect(lease.status, JSON.stringify(lease.body)).toBe(200);
    const corrected = await apiFetch(request, "PATCH",
      `/results/admin/exams/${examId}/enrollments/${created.enrollmentId}/items/${questionIds[0]}/`,
      adminAccess, { answer: "1", score: 0 }, editHeaders);
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(200);
    const released = await apiFetch(request, "POST", `/results/admin/sessions/${created.sessionId}/score-draft/commit/`,
      adminAccess, { release_lease: true }, editHeaders);
    expect(released.status).toBe(204);
    await expect.poll(async () => (await waitForStudentResult(request, studentAccess, examId)).total_score,
      { timeout: 30_000 }).toBe(2);

    await loginBrowserAsRealUser(page,
      `/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/exams?examId=${examId}`,
      { role: "admin", username: ADMIN_USER, password: ADMIN_PASS });
    await expect(page).toHaveURL(new RegExp(`[?&]examId=${examId}(?:&|$)`));
    await openAssessmentWorkAction(page, "policy", "answers");
    await page.getByRole("button", { name: "문항·답안 확인", exact: true }).click();
    const answerDialog = page.getByRole("dialog").filter({ has: page.getByRole("tab", { name: "답안 등록", exact: true }) });
    await expect(answerDialog.locator(".answer-key-row--choice")).toHaveCount(3);
    const firstRow = answerDialog.locator(".answer-key-row--choice").first();
    await expect(firstRow).toContainText("3번 또는 5번, 둘 다 선택해도 정답");
    await firstRow.locator(".answer-key-omr-label").nth(4).click();
    await expect(firstRow.getByRole("checkbox", { name: "1번 5번 선택지", exact: true })).not.toBeChecked();
    const regraded = page.waitForResponse((response) => response.request().method() === "PUT"
      && /\/api\/v1\/exams\/answer-keys\/\d+\/$/.test(new URL(response.url()).pathname));
    await answerDialog.getByRole("button", { name: "저장 (총 3점)", exact: true }).click();
    const regradeResponse = await regraded;
    expect(regradeResponse.status()).toBe(200);
    const regradeBody = await regradeResponse.json() as { regrade: Array<{
      exam_id: number; graded: number; skipped: number;
      failed: unknown[]; needs_review: Array<{ submission_id?: number }>;
    }> };
    expect(regradeBody.regrade).toHaveLength(1);
    expect(regradeBody.regrade[0]).toMatchObject({
      exam_id: examId, graded: 0, skipped: 1, failed: [],
      needs_review: [{ submission_id: submissionId }],
    });
    await expect(page.getByText("정답 저장·자동 재채점 완료 · 확인 대상 1건", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "시험 결과 열기", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/workspace/.+examTab=results`));
    await expect(page.getByText("학생별 결과", { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "시험 학생별 결과" })).toContainText(STUDENT_NAME);
    await page.reload({ waitUntil: "domcontentloaded" });
    expect((await waitForStudentResult(request, studentAccess, examId)).total_score).toBe(2);
  });
});
