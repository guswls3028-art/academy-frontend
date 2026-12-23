/**
 * Persistent-development online exam roundtrip.
 *
 * Reuses two existing students and enrollments from one exact disposable
 * qa-ymath-realuse tenant. It creates only an exam and its submissions, proves
 * student submit -> grading -> result/history persistence, then deletes every
 * created row by exact id. It never creates accounts, sends notifications, or
 * uploads objects.
 */
import type { APIRequestContext, Page } from "@playwright/test";

import { expect, test } from "../fixtures/strictTest";
import { acknowledgeFirstLoginGuideIfVisible } from "../helpers/firstLoginGuide";
import { studentPhotoSheet } from "../helpers/studentPhotoSheet";
import { openAssessmentWorkAction } from "../helpers/openAssessmentWorkAction";
import { attachStrictBrowserGuards } from "../helpers/strictBrowser";
import { gotoAndSettle, waitForCondition, waitForRenderSettled } from "../helpers/wait";

test.setTimeout(240_000);
test.use({ serviceWorkers: "block", screenshot: "off", trace: "off", video: "off" });

const ENABLED = process.env.E2E_EXAM_ROUNDTRIP_REALUSE === "1";
const BASE = (process.env.E2E_BASE_URL || "").replace(/\/+$/, "");
const API = (process.env.E2E_API_URL || "").replace(/\/+$/, "");
const CODE = (process.env.E2E_EXAM_TENANT_CODE || "").trim().toLowerCase();
const PASSWORD = process.env.E2E_EXAM_PASSWORD || "";
const ADMIN_USER = process.env.E2E_EXAM_ADMIN || "ymath-qa-teacher";
const PRIMARY_USER = process.env.E2E_EXAM_PRIMARY_STUDENT || "ymath-qa-student-01";
const PEER_USER = process.env.E2E_EXAM_PEER_STUDENT || "ymath-qa-student-02";
const LECTURE_ID = Number(process.env.E2E_EXAM_LECTURE_ID || 0);
const SESSION_ID = Number(process.env.E2E_EXAM_SESSION_ID || 0);
const PRIMARY_STUDENT_ID = Number(process.env.E2E_EXAM_PRIMARY_STUDENT_ID || 0);
const PEER_STUDENT_ID = Number(process.env.E2E_EXAM_PEER_STUDENT_ID || 0);
const MARKER = `[qa-exam-${Date.now()}]`;
const EXAM_TITLE = `${MARKER} 학생 시험 roundtrip`;

type Tokens = { access: string; refresh: string };
type ApiResult<T> = { status: number; body: T };
type EnrollmentRow = { id: number; student: { id: number } };
type QuestionRow = { id: number; number: number };

const created = {
  adminAccess: "",
  examId: 0,
  typeId: 0,
  submissionIds: [] as number[],
};

function isLoopback(value: string): boolean {
  try {
    return ["127.0.0.1", "localhost", "::1"].includes(new URL(value).hostname.toLowerCase());
  } catch {
    return false;
  }
}

function assertIsolatedRuntime(): void {
  expect(isLoopback(BASE), "exam frontend must be loopback-only").toBe(true);
  expect(isLoopback(API), "exam API must be loopback-only").toBe(true);
  expect(CODE).toMatch(/^qa-ymath-realuse-[a-z0-9-]+$/);
  expect(PASSWORD, "E2E_EXAM_PASSWORD is required").not.toBe("");
  for (const [label, value] of Object.entries({
    LECTURE_ID,
    SESSION_ID,
    PRIMARY_STUDENT_ID,
    PEER_STUDENT_ID,
  })) {
    expect(Number.isInteger(value) && value > 0, `${label} must be a positive integer`).toBe(true);
  }
  expect(PRIMARY_STUDENT_ID).not.toBe(PEER_STUDENT_ID);
}

function headers(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    "X-Tenant-Code": CODE,
  };
}

function rows<T>(body: unknown): T[] {
  if (Array.isArray(body)) return body as T[];
  if (body && typeof body === "object" && Array.isArray((body as { results?: unknown }).results)) {
    return (body as { results: T[] }).results;
  }
  return [];
}

async function login(request: APIRequestContext, username: string): Promise<Tokens> {
  const response = await request.post(`${API}/api/v1/token/`, {
    headers: { "Content-Type": "application/json", "X-Tenant-Code": CODE },
    data: { username, password: PASSWORD, tenant_code: CODE },
    timeout: 60_000,
  });
  expect(response.status(), `login ${username}`).toBe(200);
  return await response.json() as Tokens;
}

async function api<T = unknown>(
  request: APIRequestContext,
  method: string,
  path: string,
  token: string,
  data?: Record<string, unknown>,
): Promise<ApiResult<T>> {
  const response = await request.fetch(`${API}/api/v1${path}`, {
    method,
    headers: headers(token),
    ...(data ? { data } : {}),
    timeout: 60_000,
  });
  return {
    status: response.status(),
    body: await response.json().catch(() => null) as T,
  };
}

async function expectApi<T = unknown>(
  request: APIRequestContext,
  method: string,
  path: string,
  token: string,
  data?: Record<string, unknown>,
  statuses = [200, 201],
): Promise<T> {
  const result = await api<T>(request, method, path, token, data);
  expect(statuses, `${method} ${path} -> ${result.status} ${JSON.stringify(result.body)}`).toContain(result.status);
  return result.body;
}

async function seedBrowser(page: Page, tokens: Tokens): Promise<void> {
  await page.addInitScript(({ access, refresh, code }) => {
    localStorage.setItem("access", access);
    localStorage.setItem("refresh", refresh);
    localStorage.setItem("tenant_code", code);
    sessionStorage.setItem("tenantCode", code);
  }, { access: tokens.access, refresh: tokens.refresh, code: CODE });
}

async function waitForResult(
  request: APIRequestContext,
  token: string,
  examId: number,
): Promise<Record<string, unknown>> {
  let latest: ApiResult<Record<string, unknown>> | null = null;
  await waitForCondition(async () => {
    latest = await api<Record<string, unknown>>(
      request,
      "GET",
      `/student/results/me/exams/${examId}/`,
      token,
    );
    return latest.status === 200;
  }, { timeoutMs: 30_000, intervalMs: 750, description: "student exam result sync" });
  return latest!.body;
}

type TypeCatalog = { version: string; items: { id: number; name: string; usage_count: number }[] };
type TypeLinks = { version: string; questions: { question_id: number; type_id: number | null }[] };
const typePath = "/results/admin/question-types/";
const mappingPath = () => `/results/admin/exams/${created.examId}/question-types/`;

async function verifyTypes(request: APIRequestContext, enrollment: number) {
  const token = created.adminAccess;
  const catalog = await expectApi<TypeCatalog>(request, "POST", typePath, token, { name: MARKER, unit: "확률" });
  const own = catalog.items.find((item) => item.name === MARKER)!;
  expect(own).toBeTruthy();
  created.typeId = own.id;
  const current = await expectApi<TypeLinks>(request, "GET", mappingPath(), token);
  expect(current.questions.map((q) => q.type_id)).toEqual([null, null, null, null, null]);
  await expectApi(request, "PUT", mappingPath(), token, {
    expected_version: current.version,
    questions: current.questions.map(({ question_id }) => ({ question_id, type_id: own.id })),
  });
  const saved = await expectApi<TypeLinks>(request, "GET", mappingPath(), token);
  expect(saved.questions.every((q) => q.type_id === own.id)).toBe(true);
  const url = mappingPath() + `report/?lecture_id=${LECTURE_ID}&enrollment_id=${enrollment}`;
  const report = await expectApi<{ items: unknown[] }>(request, "GET", url, token);
  expect(report.items).toMatchObject([{
    type_id: own.id, student: { correct: 3, graded: 5, rate: 60 }, group: { correct: 4, graded: 10, rate: 40 },
  }]);
}

async function clearTypes(request: APIRequestContext) {
  const token = created.adminAccess;
  const current = await expectApi<TypeLinks>(request, "GET", mappingPath(), token);
  if (current.questions.some((q) => q.type_id === created.typeId)) {
    await expectApi(request, "PUT", mappingPath(), token, {
      expected_version: current.version,
      questions: current.questions.map(({ question_id, type_id }) =>
        ({ question_id, type_id: type_id === created.typeId ? null : type_id })),
    });
  }
  const catalog = await expectApi<TypeCatalog>(request, "GET", typePath, token);
  const target = catalog.items.find((item) => item.id === created.typeId);
  expect(target).toMatchObject({ name: MARKER, usage_count: 0 });
  await expectApi(request, "DELETE", typePath + created.typeId + "/?expected_version=" + catalog.version, token);
  const after = await expectApi<TypeCatalog>(request, "GET", typePath, token);
  expect(after.items.some((item) => item.id === created.typeId)).toBe(false);
}

async function cleanup(request: APIRequestContext): Promise<void> {
  if (!created.adminAccess) return;
  const failures: string[] = [];
  if (created.typeId) {
    try { await clearTypes(request); } catch { failures.push("question type cleanup failed"); }
  }
  for (const submissionId of [...created.submissionIds].reverse()) {
    const result = await api(request, "DELETE", `/submissions/submissions/${submissionId}/`, created.adminAccess);
    if (![200, 204, 404].includes(result.status)) {
      failures.push(`delete submission ${submissionId} -> ${result.status}`);
    }
  }
  if (created.examId) {
    const result = await api(
      request,
      "DELETE",
      `/exams/${created.examId}/?session_id=${SESSION_ID}`,
      created.adminAccess,
    );
    if (![200, 204, 404].includes(result.status)) {
      failures.push(`delete exam ${created.examId} -> ${result.status}`);
    }
  }
  for (const submissionId of created.submissionIds) {
    const result = await api(request, "GET", `/submissions/submissions/${submissionId}/`, created.adminAccess);
    if (result.status !== 404) failures.push(`submission ${submissionId} residue -> ${result.status}`);
  }
  if (created.examId) {
    const result = await api(
      request,
      "GET",
      `/exams/${created.examId}/?session_id=${SESSION_ID}`,
      created.adminAccess,
    );
    if (result.status !== 404) failures.push(`exam ${created.examId} residue -> ${result.status}`);
  }
  expect(failures, failures.join("\n")).toEqual([]);
}

test.describe.serial("[real-use] 학생 온라인 시험 roundtrip", () => {
  test.describe.configure({ retries: 0 });
  test.skip(!ENABLED, "Set E2E_EXAM_ROUNDTRIP_REALUSE=1 for isolated development QA.");

  test.beforeAll(() => {
    assertIsolatedRuntime();
  });

  test.afterAll(async ({ request }) => {
    await cleanup(request);
  });

  test("시험 배정, 두 학생 제출, 자동채점, 결과와 성적표 새로고침이 이어진다", async ({ page, request }) => {
    const admin = await login(request, ADMIN_USER);
    const primary = await login(request, PRIMARY_USER);
    const peer = await login(request, PEER_USER);
    created.adminAccess = admin.access;
    const strict = attachStrictBrowserGuards(page);

    const enrollmentBody = await expectApi<unknown>(
      request,
      "GET",
      `/enrollments/?lecture=${LECTURE_ID}&page_size=100`,
      admin.access,
    );
    const enrollmentRows = rows<EnrollmentRow>(enrollmentBody);
    const primaryEnrollment = enrollmentRows.find((row) => Number(row.student?.id) === PRIMARY_STUDENT_ID);
    const peerEnrollment = enrollmentRows.find((row) => Number(row.student?.id) === PEER_STUDENT_ID);
    expect(primaryEnrollment, "primary enrollment").toBeTruthy();
    expect(peerEnrollment, "peer enrollment").toBeTruthy();

    await page.setViewportSize({ width: 1366, height: 900 });
    await gotoAndSettle(page, `${BASE}/login/${CODE}`, { timeout: 30_000 });
    await page.getByTestId("login-username").fill(ADMIN_USER);
    await page.getByTestId("login-password").fill(PASSWORD);
    await page.getByTestId("login-submit").click();
    await expect(page).toHaveURL(/\/workspace(?:\/|$)/, { timeout: 30_000 });
    await acknowledgeFirstLoginGuideIfVisible(page);
    await gotoAndSettle(
      page,
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/exams`,
      { timeout: 30_000 },
    );
    await page.getByRole("button", { name: "시험 추가", exact: true }).first().click();
    await page.getByText("빠르게 여러 개 만들기", { exact: true }).click();
    await page.getByLabel("시험 1 제목").fill(EXAM_TITLE);
    await page.getByLabel("시험 1 만점").fill("100");
    await page.getByLabel("시험 1 커트라인").fill("50");
    const createResponse = page.waitForResponse((response) => (
      response.request().method() === "POST"
      && new URL(response.url()).pathname.endsWith("/api/v1/exams/")
    ));
    await page.getByRole("button", { name: "1개 시험 만들기", exact: true }).click();
    const createdExamResponse = await createResponse;
    expect(createdExamResponse.status()).toBe(201);
    created.examId = Number((await createdExamResponse.json() as { id: number }).id);
    expect(created.examId).toBeGreaterThan(0);
    await expect(page.getByText(EXAM_TITLE).first()).toBeVisible({ timeout: 20_000 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForRenderSettled(page, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: EXAM_TITLE, exact: true })).toBeVisible();
    expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);

    const questions = await expectApi<QuestionRow[]>(
      request,
      "POST",
      `/exams/${created.examId}/questions/init/`,
      admin.access,
      { total_questions: 5, default_score: 20 },
    );
    const questionIds = questions
      .sort((left, right) => Number(left.number) - Number(right.number))
      .map((row) => Number(row.id));
    await expectApi(request, "POST", "/exams/answer-keys/", admin.access, {
      exam: created.examId,
      answers: Object.fromEntries(questionIds.map((id, index) => [String(id), String(index + 1)])),
    });
    await expectApi(
      request,
      "PUT",
      `/exams/${created.examId}/enrollments/?session_id=${SESSION_ID}`,
      admin.access,
      { enrollment_ids: [primaryEnrollment!.id, peerEnrollment!.id] },
      [200],
    );

    // Restrict only the first student's next sitting. The peer can still submit.
    type AccessItem = { enrollment_id: number; online_allowed: boolean; student_name: string; version: string };
    const accessPath = `/exams/${created.examId}/online-access/`;
    const accessRows = async () => (await expectApi<{ items: AccessItem[] }>(request, "GET", accessPath, admin.access)).items;
    const subject = (await accessRows()).find(row => row.enrollment_id === primaryEnrollment!.id)!;
    expect(subject.online_allowed).toBe(true);
    await page.reload({ waitUntil: "domcontentloaded" });
    await openAssessmentWorkAction(page, "audience", "students");
    await page.getByRole("button", { name: "온라인 응시 설정" }).click();
    const modal = page.getByRole("dialog", { name: "온라인 응시 설정" });
    await modal.getByRole("listitem").filter({ hasText: subject.student_name }).getByRole("checkbox").uncheck();
    await modal.getByRole("button", { name: "1명 변경 확인" }).click();
    await modal.getByRole("button", { name: "1명 변경 저장" }).click();
    await expect(modal).toBeHidden();
    const restricted = (await accessRows()).find(row => row.enrollment_id === primaryEnrollment!.id)!;
    expect(restricted.online_allowed).toBe(false);
    const peerSubmission = await expectApi<{ submission_id: number }>(
      request,
      "POST",
      `/student/exams/${created.examId}/submit/`,
      peer.access,
      { answers: questionIds.map((id) => ({ exam_question_id: id, answer: "5" })) },
      [201],
    );
    created.submissionIds.push(Number(peerSubmission.submission_id));
    const peerResult = await waitForResult(request, peer.access, created.examId);
    expect(peerResult.total_score).toBe(20);

    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
    await seedBrowser(page, primary);
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoAndSettle(page, `${BASE}/student/exams/${created.examId}/submit`, { timeout: 30_000 });
    await acknowledgeFirstLoginGuideIfVisible(page);
    await expect(page.getByText("이번 응시는 현장에서 진행합니다", { exact: true })).toBeVisible();
    await expect(page.getByLabel("1번 답")).toHaveCount(0);
    await expectApi(request, "PUT", accessPath, admin.access, { items: [{
      enrollment_id: restricted.enrollment_id, online_allowed: true, expected_version: restricted.version,
    }] });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText(EXAM_TITLE)).toBeVisible();
    await page.getByLabel("1번 답", { exact: true }).fill("1");
    await page.locator("summary").filter({ hasText: "OMR 사진으로 답 입력" }).click();
    await page.getByLabel("OMR 답안지 사진").setInputFiles(await studentPhotoSheet(page));
    await expect(page.getByText("5번 · 복수 표시")).toBeVisible();
    await page.getByRole("button", { name: "확인한 답 2개 반영" }).click();
    await expect(page.getByLabel("1번 답", { exact: true })).toHaveValue("1");
    await expect(page.getByLabel("2번 답", { exact: true })).toHaveValue("4");
    await expect(page.getByLabel("3번 답", { exact: true })).toHaveValue("3");
    await page.getByLabel("4번 답", { exact: true }).fill("4");
    await page.getByLabel("5번 답", { exact: true }).fill("1");
    await expect(page.getByText("5/5문항 (100%)")).toBeVisible();
    const submitResponse = page.waitForResponse((response) => (
      response.request().method() === "POST"
      && response.url().includes(`/api/v1/student/exams/${created.examId}/submit/`)
    ));
    await page.getByRole("button", { name: "제출하기" }).click();
    await page.locator("[data-confirm-dialog]").getByRole("button", { name: "제출" }).click();
    const submitted = await submitResponse;
    expect(submitted.status()).toBe(201);
    created.submissionIds.push(Number((await submitted.json() as { submission_id: number }).submission_id));

    await page.waitForURL(`**/student/exams/${created.examId}/result`, { timeout: 30_000 });
    await waitForRenderSettled(page, { timeout: 20_000 });
    const primaryResult = await waitForResult(request, primary.access, created.examId);
    expect(primaryResult.total_score).toBe(60);
    expect((primaryResult.analysis as { wrong_question_numbers: number[] }).wrong_question_numbers).toEqual([2, 5]);
    expect(primaryResult.rank).toBe(1);
    expect(primaryResult.cohort_size).toBe(2);
    expect(primaryResult.answers_visible).toBe(false);
    await expect(page.getByTestId("wrong-number-chip")).toHaveText(["2번", "5번"]);
    await expect(page.getByText("정답 내용은 비공개입니다. 틀린 번호와 내 답만 확인할 수 있습니다.")).toBeVisible();
    await verifyTypes(request, primaryEnrollment!.id);
    const analysisPath = `/results/admin/exams/${created.examId}/choice-analysis/?lecture_id=${LECTURE_ID}`;
    type Settings = { version: string; published: boolean };
    const before = await expectApi<Settings>(request, "GET", analysisPath, admin.access);
    expect(before.published).toBe(false);
    const limits = [{ label: "A", min_score: 60 }, { label: "B", min_score: 0 }];
    await expectApi(request, "PUT", analysisPath, admin.access, { published: true, grade_boundaries: limits, expected_version: before.version });
    expect((await waitForResult(request, primary.access, created.examId)).choice_analysis).toEqual({ grade_boundaries: [], items: [] });
    const examPath = `/exams/${created.examId}/`;
    const current = await expectApi<{ updated_at: string }>(request, "GET", examPath, admin.access);
    const allowAnswers = await request.patch(`${API}/api/v1${examPath}`, {
      headers: { ...headers(admin.access), "X-Expected-Updated-At": current.updated_at },
      data: { answer_visibility: "always", student_rank_published: true, student_cohort_size_published: true },
    });
    expect(allowAnswers.status()).toBe(200);
    // Only two participants. Neither person's choice distribution may be inferred.
    expect((await waitForResult(request, primary.access, created.examId)).choice_analysis)
      .toEqual({ grade_boundaries: limits, items: [] });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByText("선지 분포와 등급컷", { exact: true }).click();
    await expect(page.getByText("원점수 등급컷 · 내 등급 A")).toBeVisible();
    const latest = await expectApi<Settings>(request, "GET", analysisPath, admin.access);
    await expectApi(request, "PUT", analysisPath, admin.access, { published: false, expected_version: latest.version });
    expect((await waitForResult(request, primary.access, created.examId)).choice_analysis).toEqual({ grade_boundaries: [], items: [] });
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForRenderSettled(page, { timeout: 20_000 });
    await expect(page.getByText("선지 분포와 등급컷", { exact: true })).toHaveCount(0);
    await expect(page.getByTestId("wrong-number-chip")).toHaveText(["2번", "5번"]);
    expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);

    await page.setViewportSize({ width: 1366, height: 900 });
    await gotoAndSettle(page, `${BASE}/student/grades`, { timeout: 30_000 });
    const gradeCard = page.getByRole("link").filter({ hasText: EXAM_TITLE }).first();
    await expect(gradeCard).toBeVisible();
    await expect(gradeCard.getByTestId("grade-wrong-summary")).toContainText("오답 2문항");
    await expect(gradeCard.getByText("1등", { exact: true })).toBeVisible();
    await expect(gradeCard.getByText("2명 응시", { exact: true })).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForRenderSettled(page, { timeout: 20_000 });
    await expect(gradeCard).toBeVisible();
    expect(await page.locator("body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);

    const logBody = await expectApi<{ count: number }>(
      request,
      "GET",
      "/messaging/log/?page=1&page_size=1",
      admin.access,
    );
    expect(logBody.count).toBe(0);
    strict.assertZeroDefects();
  });
});
