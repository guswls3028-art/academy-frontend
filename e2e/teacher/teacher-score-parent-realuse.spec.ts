/**
 * Required isolated development QA: teacher-app UI score writes -> reload ->
 * student/parent projections. The clinic scenario seeds an explicit exam absence.
 * The fixed QA operator has admin authority; this does not prove a teacher-only role.
 */
import { writeFile } from "node:fs/promises";
import { expect, test } from "../fixtures/strictTest";
import type { APIRequestContext, Page, Response, TestInfo } from "@playwright/test";
import type { SessionScoresResponse } from "../../src/shared/api/contracts/sessionScores";
import type { components } from "../../src/shared/api/generated/schema";
import { loginViaUI } from "../helpers/auth";
import { acknowledgeInitialAccountPromptsIfVisible } from "../helpers/firstLoginGuide";
import { attachStrictBrowserGuards } from "../helpers/strictBrowser";
import {
  api, assertNoHorizontalOverflow, assertQaStudentParentRuntime, cleanupQaFamily,
  createQaFamily, expectApi, installQaStudentParentBoundary, loginAdmin, loginApi,
  loginThroughUi, QA_ADMIN_PASSWORD, QA_ADMIN_USER, QA_API, QA_BASE, QA_TENANT,
  reloadStudentApp, selectParentStudentThroughUi, STUDENT_PARENT_REALUSE_ENABLED,
  type QaFamily, type QaFamilyCleanupObservation, type QaStudent,
} from "../helpers/qaStudentParentScenario";
import { gotoAndSettle, waitForRenderSettled } from "../helpers/wait";

test.setTimeout(420_000);
// No credential-bearing auth traces/video. Capture only explicit synthetic UI states.
test.use({ serviceWorkers: "block", screenshot: "off", trace: "off", video: "off" });

const STAMP = Date.now();
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
const LECTURE_TITLE = `QA 교사 성적 실사용 ${STAMP}`;
const EXAM_A_TITLE = `QA 시험 A — 일차함수 그래프와 좌표 해석의 전체 풀이 확인 ${STAMP}`;
const EXAM_B_TITLE = `QA 시험 B — 도형의 성질과 서술형 사고 과정 종합 점검 ${STAMP}`;
const BUNDLE_NAME = `QA 묶음 ${STAMP}`;
const BUNDLE_EXAM_TITLE = `QA 원본 시험 ${STAMP}`;

type Enrollment = { id: number; student: { id: number } };
type Exam = { id: number; title: string };
type ScoreWrite = { examId: number; enrollmentId: number; score: number; max_score: number };
type GradeRow = { exam_id: number; enrollment_id: number; total_score: number | null; max_score: number };
type ClinicTargetRow = {
  exam_id: number;
  enrollment_id: number;
  session_id: number;
  source_type: string;
  reason: string;
  meta_status: string | null;
  clinic_link_id: number | null;
  exam_score: number | null;
};

const owned = {
  family: null as QaFamily | null,
  adminAccess: "",
  lectureId: 0,
  sessionId: 0,
  clinicSessionId: 0,
  clinicParticipantId: 0,
  exams: [] as Exam[],
  bundleExamId: 0,
  bundleId: 0,
  enrollments: [] as Enrollment[],
  sessionEnrollmentIds: [] as number[],
  attendanceIds: [] as number[],
  messageTemplateIds: [] as number[],
  scheduledMessageIds: [] as number[],
  previousGradeDefaultId: null as number | null,
};

function mainButton(page: Page, name: string) {
  return page.getByRole("main").getByRole("button", { name, exact: true });
}

function enrollmentFor(student: QaStudent): number {
  const matches = owned.enrollments.filter((row) => row.student.id === student.id);
  expect(matches, "fixture enrollment must identify this exact student").toHaveLength(1);
  return matches[0].id;
}

function scoreCell(page: Page, student: QaStudent, exam: Exam) {
  return page.getByTestId(`session-assessment-student-${enrollmentFor(student)}`)
    .getByTestId(`session-assessment-exam-${exam.id}`);
}

function apiResponse(page: Page, path: string, method = "GET") {
  return page.waitForResponse((response) => response.request().method() === method
    && new URL(response.url()).pathname === `/api/v1${path}`, { timeout: 30_000 });
}

async function checkResponseScope(response: Response, expectedStatus: 200 | 201 | 204, selectedChild?: QaStudent): Promise<void> {
  expect(response.status()).toBe(expectedStatus);
  const headers = await response.request().allHeaders();
  expect(headers["x-tenant-code"]).toBe(QA_TENANT);
  if (selectedChild) expect(headers["x-student-id"]).toBe(String(selectedChild.id));
}

async function seedFixture(request: APIRequestContext): Promise<void> {
  const admin = await loginAdmin(request);
  owned.adminAccess = admin.access;
  const family = await test.step("first-lesson/students-api", () =>
    createQaFamily(request, admin.access, `teacher-score-${STAMP}`, 2));
  owned.family = family;
  const { lecture, session } = await test.step("first-lesson/lecture-session-api", async () => {
    const lecture = await expectApi<{ id: number }>(request, "POST", "/lectures/lectures/", admin.access, {
      title: LECTURE_TITLE, name: "QA 성적", subject: "수학", start_date: TODAY,
      lecture_time: "수 19:00 ~ 21:00", is_active: true,
      description: "qa-* teacher-app score write and selected-child projection",
    });
    owned.lectureId = lecture.id;
    const session = await expectApi<{ id: number }>(request, "POST", "/lectures/sessions/", admin.access, {
      lecture: lecture.id, title: "1차시", date: TODAY, order: 1,
    });
    owned.sessionId = session.id;
    return { lecture, session };
  });
  await test.step("first-lesson/enroll-api", async () => {
    owned.enrollments = await expectApi<Enrollment[]>(request, "POST", "/enrollments/bulk_create/", admin.access, {
      lecture: lecture.id, students: family.students.map((student) => student.id),
    });
    expect(owned.enrollments).toHaveLength(2);
    for (const student of family.students) enrollmentFor(student);
    const sessionEnrollments = await expectApi<Array<{ id: number }>>(
      request, "POST", "/enrollments/session-enrollments/bulk_create/", admin.access,
      { session: session.id, enrollments: owned.enrollments.map((row) => row.id) },
    );
    owned.sessionEnrollmentIds = sessionEnrollments.map((row) => row.id);
    expect(owned.sessionEnrollmentIds).toHaveLength(2);
  });
  await test.step("first-lesson/exam-assign-api", async () => {
    for (const title of [EXAM_A_TITLE, EXAM_B_TITLE]) {
      const exam = await expectApi<Exam>(request, "POST", "/exams/", admin.access, {
        title, description: "qa-* offline score entry, no online attempts",
        exam_type: "regular", session_id: session.id, pass_score: 50, max_score: 100,
        student_results_published: true, answer_visibility: "hidden",
      });
      owned.exams.push(exam);
      await expectApi(request, "PUT", `/exams/${exam.id}/enrollments/?session_id=${session.id}`, admin.access,
        { enrollment_ids: owned.enrollments.map((row) => row.id) }, [200]);
    }
    // No score/result/submission API writes in setup. The first score is entered through UI.
    const sheet = await expectApi<SessionScoresResponse>(request, "GET",
      `/results/admin/sessions/${session.id}/scores/`, admin.access);
    expect(sheet.rows).toHaveLength(2);
    for (const row of sheet.rows) {
      for (const exam of owned.exams) {
        expect(row.exams.find((entry) => entry.exam_id === exam.id)?.block.score ?? null).toBeNull();
      }
    }
  });
}

async function cleanupFixture(request: APIRequestContext, testInfo: TestInfo): Promise<void> {
  if (!owned.adminAccess) return;
  const failures: string[] = [];
  const familyCleanupObservations: QaFamilyCleanupObservation[] = [];
  // These standalone objects are never applied to a session. Remove the bundle before its template.
  for (const [id, prefix, field, expected] of [
    [owned.bundleId, "/exams/bundles/", "name", BUNDLE_NAME],
    [owned.bundleExamId, "/exams/", "title", BUNDLE_EXAM_TITLE],
  ] as const) {
    if (!id) continue;
    const path = `${prefix}${id}/`;
    try {
      const current = await api<Record<string, unknown>>(request, "GET", path, owned.adminAccess);
      if (current.status === 404) continue;
      if (current.status !== 200 || current.body?.id !== id || current.body[field] !== expected) {
        failures.push(`${path}: fixture identity not verified`);
        continue;
      }
      const deletion = await api(request, "DELETE", path, owned.adminAccess);
      if (deletion.status !== 204 || (await api(request, "GET", path, owned.adminAccess)).status !== 404) {
        failures.push(`${path}: deletion not verified`);
      }
    } catch { failures.push(`${path}: cleanup/readback transport failed`); }
  }
  if (owned.clinicSessionId) {
    const path = `/clinic/sessions/${owned.clinicSessionId}/`;
    try {
      const removed = await api(request, "DELETE", path, owned.adminAccess);
      if (![200, 204, 404].includes(removed.status)) failures.push(`DELETE ${path}: ${removed.status}`);
      const residue = await api(request, "GET", path, owned.adminAccess);
      if (residue.status !== 404) failures.push(`GET ${path}: expected absent, got ${residue.status}`);
      if (owned.clinicParticipantId) {
        const participantPath = `/clinic/participants/${owned.clinicParticipantId}/`;
        const participantResidue = await api(request, "GET", participantPath, owned.adminAccess);
        if (participantResidue.status !== 404) failures.push(`GET ${participantPath}: expected absent, got ${participantResidue.status}`);
      }
    } catch { failures.push(`${path}: cleanup/readback transport failed`); }
  }
  for (const id of owned.scheduledMessageIds) {
    const result = await api<{ status: string }>(request, "POST", `/messaging/scheduled/${id}/cancel/`, owned.adminAccess);
    if (result.status !== 200 || result.body.status !== "cancelled") failures.push(`cancel scheduled message ${id}: ${result.status}`);
  }
  if (owned.previousGradeDefaultId != null) {
    await expectApi(request, "POST", `/messaging/templates/${owned.previousGradeDefaultId}/set-default/`,
      owned.adminAccess, { is_user_default: true });
  }
  for (const id of owned.messageTemplateIds) {
    const removed = await api(request, "DELETE", `/messaging/templates/${id}/`, owned.adminAccess);
    if (![204, 404].includes(removed.status)) failures.push(`DELETE message template ${id}: ${removed.status}`);
    if ((await api(request, "GET", `/messaging/templates/${id}/`, owned.adminAccess)).status !== 404) {
      failures.push(`message template ${id}: absence not verified`);
    }
  }
  const archivedExamIds: number[] = [];
  for (const exam of owned.exams.slice().reverse()) {
    try {
      const deletion = await api<{ action?: string }>(request, "DELETE",
        `/exams/${exam.id}/?session_id=${owned.sessionId}`, owned.adminAccess);
      if (![200, 204, 404].includes(deletion.status)) failures.push(`DELETE exam ${exam.id}: ${deletion.status}`);
      const residue = await api<{ id: number; is_active: boolean }>(request, "GET",
        `/exams/${exam.id}/?include_inactive=true`, owned.adminAccess);
      if (residue.status === 200 && deletion.body?.action === "archived"
        && residue.body.id === exam.id && residue.body.is_active === false) {
        // Product history protection is valid. The outer capability-owning tenant
        // Cleanup must remove these exact rows; do not disguise archive as zero residue.
        archivedExamIds.push(exam.id);
      } else if (residue.status !== 404) failures.push(`exam ${exam.id}: unexpected retained state ${residue.status}`);
    } catch { failures.push(`exam ${exam.id}: cleanup/readback transport failed`); }
  }
  const paths = [
    ...owned.attendanceIds.map((id) => `/lectures/attendance/${id}/`),
    ...owned.sessionEnrollmentIds.map((id) => `/enrollments/session-enrollments/${id}/`),
    ...owned.enrollments.map((row) => `/enrollments/${row.id}/`),
    ...(owned.sessionId ? [`/lectures/sessions/${owned.sessionId}/`] : []),
    ...(owned.lectureId ? [`/lectures/lectures/${owned.lectureId}/`] : []),
  ];
  for (const path of paths) {
    try {
      const result = await api(request, "DELETE", path, owned.adminAccess);
      if (![200, 202, 204, 404].includes(result.status)) failures.push(`DELETE ${path}: ${result.status}`);
    } catch { failures.push(`DELETE ${path}: transport failed`); }
  }
  try {
    await cleanupQaFamily(request, owned.adminAccess, owned.family,
      (event) => familyCleanupObservations.push(event));
  }
  catch { failures.push("exact synthetic family cleanup failed"); }
  for (const path of paths) {
    try {
      const result = await api(request, "GET", path, owned.adminAccess);
      if (result.status !== 404) failures.push(`GET ${path}: expected absent, got ${result.status}`);
    } catch { failures.push(`GET ${path}: absence not verified`); }
  }
  const retainedExamIds: number[] = [];
  for (const exam of owned.exams) {
    try {
      const residue = await api<{ id: number; is_active: boolean }>(request, "GET",
        `/exams/${exam.id}/?include_inactive=true`, owned.adminAccess);
      if (residue.status === 200 && archivedExamIds.includes(exam.id)
        && residue.body.id === exam.id && residue.body.is_active === false) retainedExamIds.push(exam.id);
      else if (residue.status !== 404) failures.push(`final exam ${exam.id}: unexpected residue ${residue.status}`);
    } catch { failures.push(`final exam ${exam.id}: residue not verified`); }
  }
  const cleanupEvidencePath = testInfo.outputPath("teacher-score-fixture-cleanup.json");
  await writeFile(cleanupEvidencePath, JSON.stringify({
    archivedExamIds, retainedExamIds, outerTenantCleanupRequired: true,
    tenantUserZeroProvenByThisSpec: false, failures, familyCleanupObservations,
  }));
  await testInfo.attach("teacher-score-fixture-cleanup", {
    path: cleanupEvidencePath,
    contentType: "application/json",
  });
  expect(failures, "fixture cleanup is separate from outer tenant/user/token/activity/R2 cleanup").toEqual([]);
}

async function openTeacherSessionThroughUi(page: Page): Promise<void> {
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoAndSettle(page, `${QA_BASE}/login/${QA_TENANT}`, { timeout: 45_000 });
  await page.getByTestId("login-username").fill(QA_ADMIN_USER);
  await page.getByTestId("login-password").fill(QA_ADMIN_PASSWORD);
  await page.getByTestId("login-submit").click();
  await expect(page).toHaveURL(/\/workspace(?:\/|$)/, { timeout: 45_000 });
  await acknowledgeInitialAccountPromptsIfVisible(page);
  await gotoAndSettle(page, `${QA_BASE}/workspace/mobile`, { timeout: 30_000 });
  await expect(page.locator('[data-app="teacher"]')).toBeVisible();
  await page.getByRole("navigation", { name: "하단 메뉴" }).getByRole("link", { name: "강의", exact: true }).click();
  // The home session card has the same lecture title but opens the session
  // directly. Wait for the list to commit before selecting by that title.
  await expect(page).toHaveURL(`${QA_BASE}/workspace/mobile/classes`);
  await expect(page.getByRole("heading", { name: "강의 관리", exact: true })).toBeVisible();
  const lecture = page.getByRole("main").getByRole("button").filter({ hasText: LECTURE_TITLE });
  await expect(lecture).toHaveCount(1);
  await lecture.click();
  await expect(page).toHaveURL(`${QA_BASE}/workspace/mobile/classes/${owned.lectureId}`);
  await expect(page.getByRole("heading", { name: LECTURE_TITLE, exact: true })).toBeVisible();
  await page.getByRole("main").getByRole("button").filter({ hasText: "1차시" }).click();
  await expect(page).toHaveURL(`${QA_BASE}/workspace/mobile/classes/${owned.lectureId}/sessions/${owned.sessionId}`);
  for (const student of owned.family!.students) {
    await expect(page.getByRole("main").getByText(student.name, { exact: true })).toBeVisible();
  }
  await mainButton(page, "성적").click();
  await expect(mainButton(page, "종합 조회")).toHaveAttribute("aria-pressed", "true");
}

async function verifyMobileExamBundle(page: Page, request: APIRequestContext) {
  const template = await expectApi<Exam>(request, "POST", "/exams/", owned.adminAccess, {
    title: BUNDLE_EXAM_TITLE, subject: "수학", exam_type: "template",
  }, [201]);
  expect(template).toMatchObject({ title: BUNDLE_EXAM_TITLE, exam_type: "template" });
  owned.bundleExamId = template.id;
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoAndSettle(page, `${QA_BASE}/workspace/mobile/exams/bundles`);
  await page.getByRole("button", { name: "새 묶음", exact: true }).click();
  const create = page.getByRole("dialog", { name: "묶음 생성", exact: true });
  await create.getByLabel("묶음 이름 *", { exact: true }).fill(BUNDLE_NAME);
  await create.getByRole("button", { name: "템플릿 추가", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "템플릿 선택", exact: true });
  await picker.getByRole("button", { name: BUNDLE_EXAM_TITLE }).click();
  await expect(create).toContainText(BUNDLE_EXAM_TITLE);
  const [created] = await Promise.all([
    apiResponse(page, "/exams/bundles/", "POST"),
    create.getByRole("button", { name: "생성", exact: true }).click(),
  ]);
  await checkResponseScope(created, 201);
  const { id, name } = await created.json();
  expect(name).toBe(BUNDLE_NAME);
  expect(Number.isSafeInteger(id) && id > 0).toBe(true);
  owned.bundleId = id;
  const path = `/exams/bundles/${id}/`;
  const edit = page.getByRole("button", { name: `${BUNDLE_NAME} 묶음 편집`, exact: true });
  const readBack = async (description: string) => {
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(edit).toBeVisible();
    await assertNoHorizontalOverflow(page);
    expect(await expectApi(request, "GET", path, owned.adminAccess)).toMatchObject({
      id, name: BUNDLE_NAME, description, exam_count: 1, homework_count: 0,
      items: [{ item_type: "exam", exam_template: template.id, homework_template: null, template_title: BUNDLE_EXAM_TITLE }],
    });
  };
  await expect(create).toBeHidden();
  await readBack("");
  await edit.click();
  const form = page.getByRole("dialog", { name: "묶음 편집", exact: true });
  await expect(form).toContainText(BUNDLE_EXAM_TITLE);
  const description = "원본 시험을 유지하고 설명만 변경";
  await form.getByLabel("설명", { exact: true }).fill(description);
  const [updated] = await Promise.all([
    apiResponse(page, path, "PUT"),
    form.getByRole("button", { name: "수정", exact: true }).click(),
  ]);
  await checkResponseScope(updated, 200);
  await expect(form).toBeHidden();
  await readBack(description);
}

async function enterScoreThroughUi(page: Page, student: QaStudent, exam: Exam, score: number): Promise<void> {
  const input = page.locator('input[inputmode="decimal"]');
  await page.getByRole("searchbox", { name: "학생 이름 검색", exact: true }).fill(student.name);
  await expect(input).toHaveCount(1);
  await expect(input).toHaveValue("");
  const savedToast = page.getByText(`${student.name} 점수가 저장되었습니다.`, { exact: true });
  await expect(savedToast, "a previous save notification must not satisfy this save").toBeHidden();
  await input.fill(String(score));
  const [lease, patched, released] = await Promise.all([
    apiResponse(page, `/results/admin/sessions/${owned.sessionId}/score-draft/`, "PUT"),
    apiResponse(page, `/results/admin/exams/${exam.id}/enrollments/${enrollmentFor(student)}/score/`, "PATCH"),
    apiResponse(page, `/results/admin/sessions/${owned.sessionId}/score-draft/commit/`, "POST"),
    input.press("Enter"),
    expect(savedToast).toBeVisible(),
  ]);
  await checkResponseScope(lease, 200);
  await checkResponseScope(patched, 200);
  await checkResponseScope(released, 204);
  expect(patched.request().postDataJSON()).toEqual({ score, max_score: 100 });
  expect(await patched.request().headerValue("x-score-session-id")).toBe(String(owned.sessionId));
  expect(await patched.request().headerValue("x-score-editor-client")).toBeTruthy();
  expect(await patched.json()).toMatchObject({
    ok: true, exam_id: exam.id, enrollment_id: enrollmentFor(student), total_score: score, max_score: 100,
    progress: { dispatched: true, error: null },
  });
  await expect(input).toHaveValue(String(score));
}

async function captureSurface(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await assertNoHorizontalOverflow(page);
  const bounds = await page.getByRole("main").evaluate((main) => ({
    viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
    mainWidth: main.clientWidth, mainScrollWidth: main.scrollWidth,
  }));
  expect(bounds.mainScrollWidth).toBeLessThanOrEqual(bounds.mainWidth + 1);
  await testInfo.attach(`${name}-bounds`, { body: JSON.stringify(bounds), contentType: "application/json" });
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`), animations: "disabled" });
}

async function verifyAssistant(page: Page, request: APIRequestContext, testInfo: TestInfo, student: QaStudent, date: string) {
  assertQaStudentParentRuntime();
  const url = QA_BASE + "/workspace/mobile/agent";
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoAndSettle(page, url);
  await acknowledgeInitialAccountPromptsIfVisible(page);
  await page.getByRole("textbox", { name: "업무 요청" }).fill("내일 클리닉 예약자를 표로 보여줘");
  const send = page.getByRole("button", { name: "보내기", exact: true });
  await expect(send).toBeDisabled();
  await page.getByRole("checkbox", { name: /외부 AI로 보낼 요청/ }).check();
  const ticket = apiResponse(page, "/tools/teacher-drafts/jobs/", "POST");
  await send.click();
  expect((await ticket).status()).toBe(202);
  const table = page.getByRole("table", { name: "클리닉 예약 명단" });
  await expect(table).toContainText(student.name, { timeout: 155_000 });
  await expect(page.getByLabel("클리닉 날짜")).toHaveValue(date);
  await captureSurface(page, testInfo, "teacher-agent-roster-390");
  await page.setViewportSize({ width: 1100, height: 860 });
  await expect(table).toContainText(student.name);
  await captureSurface(page, testInfo, "teacher-agent-roster-1100");
  await page.setViewportSize({ width: 1366, height: 844 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "강의 공지 올려줘" }).click();
  await page.getByRole("button").filter({ hasText: LECTURE_TITLE }).click();
  await page.getByRole("button").filter({ hasText: "1차시" }).first().click();
  const title = "QA 준비물 " + STAMP;
  await page.getByLabel("공지 제목", { exact: true }).fill(title);
  await page.getByLabel("공지 내용", { exact: true }).fill("다음 시간에 연습장을 준비해 주세요.");
  await page.getByRole("button", { name: "공지 미리보기" }).click();
  const publish = page.getByRole("button", { name: "확인하고 게시" });
  await expect(publish).toBeVisible();
  await captureSurface(page, testInfo, "teacher-agent-review-1366");
  const response = apiResponse(page, "/teacher-app/assistant/notices/confirm/", "POST");
  await publish.click();
  const posted = await response;
  await checkResponseScope(posted, 200);
  const { post_id: postId, replayed } = await posted.json();
  expect(Number.isSafeInteger(postId) && postId > 0 && replayed === false).toBe(true);
  const path = "/community/posts/" + postId + "/";
  const saved = await expectApi<{ title: string; post_type: string }>(request, "GET", path, owned.adminAccess);
  expect(saved).toMatchObject({ title, post_type: "notice" });
  try {
    await expect(page.getByRole("link", { name: /게시된 공지 확인/ })).toBeVisible();
    const reader = await loginApi(request, student.ps_number, student.password);
    expect(await expectApi(request, "GET", path, reader.access)).toMatchObject({ title, post_type: "notice" });
  } finally {
    await expectApi(request, "DELETE", path, owned.adminAccess, undefined, [200, 204]);
    expect((await api(request, "GET", path, owned.adminAccess)).status).toBe(404);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: "domcontentloaded" });
  // A deleted video still protects its lesson for the retention period. Its dedicated
  // class belongs to the outer sealed tenant cleanup, never the score fixture.
  const videoClass = "QA 영상 등록 " + String(STAMP).slice(-8);
  const lecture = await expectApi<{ id: number }>(request, "POST", "/lectures/lectures/", owned.adminAccess, {
    title: videoClass, name: videoClass, subject: "수학", start_date: TODAY, is_active: true,
    lecture_time: "수 19:00 ~ 21:00",
  });
  const lesson = await expectApi<{ id: number }>(request, "POST", "/lectures/sessions/", owned.adminAccess, {
    lecture: lecture.id, title: "복습 영상 1차시", date: TODAY, order: 1,
  });
  await testInfo.attach("teacher-agent-video-fixture", {
    body: JSON.stringify({ lectureId: lecture.id, sessionId: lesson.id, cleanup: "owned-tenant-cascade" }),
    contentType: "application/json",
  });
  // Synthetic links only. No player or outside provider is opened.
  const videoIds = ["qaCourseA01", "qaCourseB02"];
  await page.getByRole("textbox", { name: "업무 요청" }).fill(
    videoIds.map(id => "https://youtu.be/" + id).join("\n") + "\n영상들 올려 줘",
  );
  await page.getByRole("button", { name: "계속", exact: true }).click();
  await page.getByRole("button").filter({ hasText: videoClass }).click();
  await page.getByRole("button").filter({ hasText: "1차시" }).first().click();
  const names = videoIds.map((_, index) => "QA 복습 " + STAMP + "-" + index);
  for (const [index, name] of names.entries()) await page.getByLabel("영상 제목 " + (index + 1)).fill(name);
  await page.getByRole("button", { name: "영상 2개 등록", exact: true }).click();
  await expect(page.getByText("링크 등록 완료", { exact: true })).toHaveCount(2, { timeout: 60_000 });
  for (const [index, name] of names.entries()) {
    const href = await page.getByRole("link").filter({ hasText: name }).getAttribute("href");
    const id = /\/videos\/([1-9]\d*)$/.exec(href ?? "")?.[1];
    expect(id).toBeTruthy();
    const videoPath = "/media/videos/" + id + "/";
    const video = await expectApi(request, "GET", videoPath, owned.adminAccess);
    expect(video).toMatchObject({ title: name, session_id: lesson.id, youtube_video_id: videoIds[index] });
    await expectApi(request, "DELETE", videoPath, owned.adminAccess, undefined, [200, 204]);
    expect((await api(request, "GET", videoPath, owned.adminAccess)).status).toBe(404);
  }
  await page.setViewportSize({ width: 1366, height: 844 });
}

async function verifyTeacherOverview(page: Page, request: APIRequestContext, testInfo: TestInfo): Promise<void> {
  const [primary, peer] = owned.family!.students;
  const [examA, examB] = owned.exams;
  for (const width of [390, 768, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(mainButton(page, "종합 조회")).toHaveAttribute("aria-pressed", "true");
    await expect(scoreCell(page, primary, examA)).toContainText("0/100");
    await expect(scoreCell(page, primary, examB)).toContainText("91/100");
    await expect(scoreCell(page, peer, examB)).toContainText("37/100");
    await expect(page.getByTestId(/^session-assessment-student-/)).toHaveCount(2);
    const comparison = page.getByRole("region", { name: "학생별 시험 및 과제 비교표", exact: true });
    for (const exam of owned.exams) {
      const title = width < 640
        ? scoreCell(page, primary, exam).getByRole("link", { name: exam.title, exact: true })
        : comparison.getByRole("columnheader").getByRole("link", { name: exam.title, exact: true });
      await title.scrollIntoViewIfNeeded();
      await expect(title).toBeInViewport();
      expect(await title.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    }
    await page.getByRole("main").evaluate((main) => { main.scrollTop = 0; });
    await captureSurface(page, testInfo, `teacher-overview-${width}-first`);
    const last = page.getByTestId(`session-assessment-student-${enrollmentFor(peer)}`);
    await last.scrollIntoViewIfNeeded();
    await page.getByRole("main").evaluate((main) => { main.scrollTop = main.scrollHeight; });
    const lastBounds = await last.evaluate((row) => {
      const nav = document.querySelector<HTMLElement>('[data-analytics-placement="teacher.bottom-tab"]')!;
      const navTop = getComputedStyle(nav).display === "none" ? window.innerHeight : nav.getBoundingClientRect().top;
      const box = row.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, navTop };
    });
    expect(lastBounds.top).toBeGreaterThanOrEqual(0);
    expect(lastBounds.bottom).toBeLessThanOrEqual(lastBounds.navTop);
    await testInfo.attach(`teacher-${width}-last-row`, { body: JSON.stringify(lastBounds), contentType: "application/json" });
    await captureSurface(page, testInfo, `teacher-overview-${width}-last`);
  }
  const sheet = await expectApi<SessionScoresResponse>(request, "GET",
    `/results/admin/sessions/${owned.sessionId}/scores/`, owned.adminAccess);
  for (const [student, exam, score] of [[primary, examA, 0], [primary, examB, 91], [peer, examB, 37]] as const) {
    expect(sheet.rows.find((row) => row.enrollment_id === enrollmentFor(student))
      ?.exams.find((entry) => entry.exam_id === exam.id)?.block.score).toBe(score);
  }
}

async function verifyConsumer(page: Page, testInfo: TestInfo, student: QaStudent, exam: Exam, expectedScore: number,
  role: "student" | "parent", width: number): Promise<void> {
  await page.setViewportSize({ width, height: 844 });
  await gotoAndSettle(page, `${QA_BASE}/student/grades`, { timeout: 30_000 });
  // A valid client cache need not issue GET on navigation. Reload deliberately
  // requests the authoritative selected-child response without bypassing the UI.
  const gradesResponse = apiResponse(page, "/student/grades/");
  await reloadStudentApp(page);
  const grades = await gradesResponse;
  await checkResponseScope(grades, 200, role === "parent" ? student : undefined);
  const body = await grades.json() as { exams: GradeRow[] };
  expect(body.exams.filter((row) => row.exam_id === exam.id)).toEqual([
    expect.objectContaining({ exam_id: exam.id, enrollment_id: enrollmentFor(student), total_score: expectedScore, max_score: 100 }),
  ]);
  const card = page.locator(`a[href="/student/exams/${exam.id}/result"]`).filter({ hasText: exam.title });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(`${expectedScore}/100점`);
  await card.scrollIntoViewIfNeeded();
  await captureSurface(page, testInfo, `${role}-${width}-${expectedScore}-grades`);
  await card.click();
  await expect(page).toHaveURL(`${QA_BASE}/student/exams/${exam.id}/result`);
  await expect(page.getByRole("heading", { name: "시험 결과", exact: true })).toBeVisible();
  await expect(page.getByText(`${expectedScore} / 100점`, { exact: true })).toBeVisible();
  const reloadedResponse = apiResponse(page, `/student/results/me/exams/${exam.id}/`);
  await reloadStudentApp(page);
  const reloaded = await reloadedResponse;
  await checkResponseScope(reloaded, 200, role === "parent" ? student : undefined);
  expect(await reloaded.json()).toMatchObject({ total_score: expectedScore, max_score: 100 });
  await expect(page.getByText(`${expectedScore} / 100점`, { exact: true })).toBeVisible();
  if (role === "parent") await expect(page.getByRole("tab", { name: student.name, exact: true })).toHaveAttribute("aria-selected", "true");
  await captureSurface(page, testInfo, `${role}-${width}-${expectedScore}-result-reloaded`);
}

async function verifyClinicExamScore(page: Page, request: APIRequestContext, testInfo: TestInfo,
  student: QaStudent, exam: Exam, score: number): Promise<void> {
  const enrollmentId = enrollmentFor(student);
  const draftPath = `/results/admin/sessions/${owned.sessionId}/score-draft/`;
  const commitPath = `${draftPath}commit/`;
  const scorePath = `/results/admin/exams/${exam.id}/enrollments/${enrollmentId}/score/`;
  const headers = {
    Authorization: `Bearer ${owned.adminAccess}`,
    "X-Tenant-Code": QA_TENANT,
    "X-Score-Editor-Client": `qa-clinic-absence-${STAMP}`,
    "X-Score-Session-Id": String(owned.sessionId),
  };
  const lease = await request.put(`${QA_API}/api/v1${draftPath}`, {
    headers, data: { changes: [{ type: "examTotal", examId: exam.id, enrollmentId, score: 0, metaStatus: "NOT_SUBMITTED" }] },
  });
  expect(lease.status()).toBe(200);
  try {
    const marked = await request.patch(`${QA_API}/api/v1${scorePath}`, {
      headers, data: { meta_status: "NOT_SUBMITTED" },
    });
    expect(marked.status()).toBe(200);
    expect(await marked.json()).toMatchObject({ exam_id: exam.id, enrollment_id: enrollmentId, meta_status: "NOT_SUBMITTED" });
  } finally {
    const released = await request.post(`${QA_API}/api/v1${commitPath}`, {
      headers, data: { release_lease: true },
    });
    expect(released.status()).toBe(204);
  }
  const readTarget = async () => {
    const targets = await expectApi<ClinicTargetRow[]>(request, "GET", "/results/admin/clinic-targets/", owned.adminAccess);
    return targets.find((target) => target.exam_id === exam.id && target.enrollment_id === enrollmentId
      && target.session_id === owned.sessionId && target.source_type === "exam");
  };
  await expect.poll(readTarget).toMatchObject({ reason: "missing", meta_status: "NOT_SUBMITTED", clinic_link_id: null });

  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" })
    .format(new Date(Date.now() + 86_400_000));
  const clinic = await expectApi<{ id: number }>(request, "POST", "/clinic/sessions/", owned.adminAccess, {
    date, start_time: "14:00", duration_minutes: 60, max_participants: 5,
    title: `QA 미응시 점수 ${STAMP}`, location: `QA ${STAMP}`,
    booking_mode: "fixed_slot", booking_interval_minutes: 60, booking_max_stay_minutes: 240,
    allow_multi_slot_booking: false,
  }, [201]);
  owned.clinicSessionId = clinic.id;
  const booking = await expectApi<{
    count: number;
    participants: Array<{ id: number; session: number; student: number; enrollment_id: number; status: string }>;
  }>(request, "POST", "/clinic/participants/bulk-create/", owned.adminAccess, {
    session_ids: [clinic.id], enrollment_ids: [enrollmentId],
  }, [201]);
  const participant = booking.participants[0];
  if (participant) owned.clinicParticipantId = participant.id;
  expect(booking.count).toBe(1);
  expect(participant).toMatchObject({ session: clinic.id, student: student.id, enrollment_id: enrollmentId, status: "booked" });

  await loginViaUI(page, "admin");
  await test.step("AI 도우미 예약 명단과 검토한 공지의 수강생 열람", () =>
    verifyAssistant(page, request, testInfo, student, date));
  await gotoAndSettle(page, `${QA_BASE}/workspace/clinic/operations?date=${date}&session=${clinic.id}`);
  const card = page.locator(".clinic-ops__card").filter({ hasText: student.name });
  const item = card.getByRole("button", { name: new RegExp(exam.title) });
  const workbench = page.getByRole("dialog", { name: `${student.name} 클리닉 워크벤치`, exact: true });
  await expect(item).toContainText("시험 미응시");
  await item.click();
  const input = workbench.getByRole("spinbutton", { name: "시험 점수", exact: true });
  await expect(input).toHaveValue("");
  await input.fill(String(score));
  const [draft, patched, released] = await Promise.all([
    apiResponse(page, draftPath, "PUT"), apiResponse(page, scorePath, "PATCH"), apiResponse(page, commitPath, "POST"),
    workbench.getByRole("button", { name: "점수 저장", exact: true }).click(),
    expect(page.getByText("시험 점수를 저장했습니다.", { exact: true })).toBeVisible(),
  ]);
  await checkResponseScope(draft, 200);
  await checkResponseScope(patched, 200);
  await checkResponseScope(released, 204);
  expect(patched.request().postDataJSON()).toMatchObject({ score, max_score: 100 });
  expect(await patched.request().headerValue("x-score-session-id")).toBe(String(owned.sessionId));
  expect(await patched.json()).toMatchObject({
    saved: true, exam_id: exam.id, enrollment_id: enrollmentId, total_score: score, progress: { dispatched: true },
  });
  const readback = await readTarget();
  expect(readback).toMatchObject({ reason: "score", meta_status: null, exam_score: score });
  expect(readback?.clinic_link_id).toBeGreaterThan(0);
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(item).toContainText(`시험 ${score}/50점`);
    await item.click();
    await expect(workbench).toContainText(`${score}점`);
    await expect(workbench.getByText("시험 미응시", { exact: true })).toHaveCount(0);
    await captureSurface(page, testInfo, `clinic-exam-score-${width}-reloaded`);
  }
}

async function verifyEditableScoreMessage(page: Page, request: APIRequestContext, testInfo: TestInfo, student: QaStudent, exam: Exam) {
  // The score composer requires recorded attendance for the selected recipient.
  const attendance = await expectApi<Array<{ id: number }>>(request, "POST", "/lectures/attendance/bulk_create/",
    owned.adminAccess, { session: owned.sessionId, students: [student.id] }, [201]);
  expect(attendance).toHaveLength(1);
  const attendanceId = attendance[0].id;
  owned.attendanceIds.push(attendanceId);
  await expectApi(request, "PATCH", `/lectures/attendance/${attendanceId}/`, owned.adminAccess, { status: "PRESENT" });

  const templates = await expectApi<Array<{ id: number; is_user_default: boolean }>>(
    request, "GET", "/messaging/templates/?category=grades", owned.adminAccess);
  owned.previousGradeDefaultId = templates.find(template => template.is_user_default)?.id ?? null;
  const openComposer = async () => {
    await page.getByRole("checkbox", { name: `${student.name} 선택`, exact: true }).check();
    await page.getByRole("button", { name: "수업결과 알림톡 발송", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "알림톡 발송" })).toBeVisible();
  };
  for (const width of [1366, 390]) {
    const template = await expectApi<{ id: number }>(request, "POST", "/messaging/templates/", owned.adminAccess, {
      name: `QA 삭제할 성적 안내 ${STAMP}-${width}`, category: "grades", body: "폐기할 성적 안내\n#{시험성적}",
    });
    owned.messageTemplateIds.push(template.id);
    await expectApi(request, "POST", `/messaging/templates/${template.id}/set-default/`, owned.adminAccess, { is_user_default: true });
    await page.setViewportSize({ width, height: 900 });
    await gotoAndSettle(page, `${QA_BASE}/workspace/lectures/${owned.lectureId}/sessions/${owned.sessionId}/scores`);
    const actions = page.getByRole("group", { name: "선택 학생 작업", exact: true });
    const send = actions.getByRole("button", { name: "수업결과 알림톡 발송", exact: true });
    await expect(send).toBeVisible();
    await expect(send).toBeDisabled();
    await expect(send).toHaveAccessibleDescription(/이름 왼쪽/);
    await actions.scrollIntoViewIfNeeded();
    await assertNoHorizontalOverflow(page);
    await page.screenshot({ path: testInfo.outputPath(`real-exam-score-send-start-${width}.png`), animations: "disabled" });
    await actions.getByRole("button", { name: /^전체 선택 \(\d+명\)$/ }).click();
    await expect(page.getByRole("checkbox", { name: `${student.name} 선택`, exact: true })).toBeChecked();
    await expect(send).toBeEnabled();
    await expect(page.getByRole("dialog", { name: "알림톡 발송" })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath(`real-exam-score-send-selected-${width}.png`), animations: "disabled" });
    await actions.getByRole("button", { name: "선택 해제", exact: true }).click();
    await expect(send).toBeDisabled();
    await openComposer();
    const modal = page.getByRole("dialog", { name: "알림톡 발송" });
    const editor = modal.getByRole("textbox", { name: "안내문", exact: true });
    await expect(editor).toContainText("폐기할 성적 안내");
    await expect(editor.locator('[data-message-variable="시험성적"]')).toHaveCount(0);
    await expect(editor).toContainText(exam.title);
    await modal.getByRole("button", { name: "안내문 바꾸기", exact: true }).click();
    const picker = page.getByRole("dialog").filter({ has: page.locator(".tpl-picker__layout") });
    await picker.getByPlaceholder("문구 이름·본문 검색…").fill(`QA 삭제할 성적 안내 ${STAMP}-${width}`);
    await picker.getByRole("button", { name: "더보기", exact: true }).click();
    await picker.getByRole("button", { name: "삭제", exact: true }).click();
    await page.getByRole("alertdialog", { name: "문구 삭제", exact: true }).getByRole("button", { name: "삭제", exact: true }).click();
    await expect(picker.getByText(`QA 삭제할 성적 안내 ${STAMP}-${width}`, { exact: true })).toHaveCount(0);
    expect((await api(request, "GET", `/messaging/templates/${template.id}/`, owned.adminAccess)).status).toBe(404);
    await picker.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(editor).toHaveText("");
    await modal.getByRole("button", { name: "취소", exact: true }).click();
    await openComposer();
    await expect(editor).toHaveText("");
    await page.reload({ waitUntil: "domcontentloaded" });
    await openComposer();
    await expect(editor).toHaveText("");
    await editor.click();
    await expect(editor).toBeFocused();
    await editor.fill("기존 안내 #{시험명}: #{성적} (여기에 공지 입력하세요)");
    const choice = modal.getByRole("region", { name: "안내할 시험 선택" });
    await expect(choice).toBeVisible();
    await expect(modal.getByRole("button", { name: "보낼 내용 확인", exact: true })).toBeDisabled();
    await assertNoHorizontalOverflow(page);
    await choice.getByRole("button", { name: exam.title }).click();
    await modal.getByRole("button", { name: "입력 안내 지우기", exact: true }).click();
    const legacyPreview = modal.getByLabel("현재 학생의 실제 발송 문구");
    await expect(legacyPreview).toContainText("기존 안내");
    await expect(legacyPreview).toContainText(exam.title);
    await expect(legacyPreview).toContainText("91/100");
    await expect(legacyPreview).not.toContainText(owned.exams[0].title);
    await expect(legacyPreview).not.toContainText("여기에 공지 입력하세요");
    // This session has no exam 99. Recover a stale slot, then explicitly bind a bare score.
    await editor.fill("이전 안내 #{시험99명}: #{시험99결과} (여기에 공지 입력하세요)");
    const replace = modal.getByRole("region", { name: "시험99 변경" });
    await expect(replace).toBeVisible();
    await expect(modal.getByRole("button", { name: "보낼 내용 확인", exact: true })).toBeDisabled();
    await replace.getByRole("button", { name: exam.title }).click();
    await expect(replace).toHaveCount(0);
    await expect(editor).toContainText(exam.title);
    await editor.fill("선택한 점수 #{성적}");
    const scoreChoice = modal.getByRole("region", { name: "안내할 성적 선택" });
    await expect(scoreChoice).toBeVisible();
    await expect(modal.getByRole("button", { name: "보낼 내용 확인", exact: true })).toBeDisabled();
    await scoreChoice.getByRole("button", { name: exam.title }).click();
    await expect(legacyPreview).toContainText("선택한 점수 91/100");
    const note = `${width}px 직접 작성한 성적 안내`;
    await editor.fill(note);
    await editor.press("Enter");
    await modal.getByRole("button", { name: `${exam.title} 넣기`, exact: true }).click();
    await expect(editor).toContainText("91/100");
    const preview = modal.getByLabel("현재 학생의 실제 발송 문구");
    await expect(preview).toContainText(note);
    await expect(preview).toContainText(exam.title);
    await expect(preview).toContainText("91/100");
    await expect(preview).not.toContainText("폐기할 성적 안내");
    await expect(preview).not.toContainText(owned.exams[0].title);
    await expect(modal.getByRole("checkbox", { name: "학생", exact: true })).toBeChecked();
    await expect(modal.getByText("학생 번호 없음 1건 제외", { exact: true })).toBeVisible();
    await expect(modal.getByRole("button", { name: "보낼 내용 확인", exact: true })).toBeEnabled();
    if (width === 390) {
      await modal.getByRole("button", { name: "미리보기로 이동", exact: true }).click();
      await expect(modal.getByRole("region", { name: "받는 사람에게 보일 내용", exact: true })).toBeFocused();
      await expect(preview).toBeInViewport();
      await modal.getByRole("button", { name: "본문 편집으로 이동", exact: true }).click();
      await expect(modal.getByRole("region", { name: "안내문 편집 영역", exact: true })).toBeFocused();
      await expect(modal.getByRole("button", { name: "성적 안내문 저장", exact: true })).toBeInViewport();
      await expect(editor).toContainText(note);
    }
    await assertNoHorizontalOverflow(page);
    await page.screenshot({ path: testInfo.outputPath(`score-composer-deleted-and-edited-${width}.png`) });
    if (width === 390) {
      // Future scheduling stays in the isolated API; cancel through UI before any worker can send.
      await modal.getByRole("button", { name: "예약", exact: true }).click();
      await modal.getByLabel("예약 발송 시각", { exact: true }).fill(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16));
      await modal.getByRole("button", { name: "예약할 내용 확인", exact: true }).click();
      const confirmation = page.getByRole("dialog", { name: "보내기 전 마지막 확인", exact: true });
      await expect(confirmation.getByText("학생 번호 없음 1건 제외", { exact: true })).toBeVisible();
      await expect(confirmation).toContainText("1건 발송 가능");
      const scheduledResponse = apiResponse(page, "/messaging/send/", "POST");
      await confirmation.getByRole("button", { name: "예약하기", exact: true }).click();
      const scheduled = await scheduledResponse;
      await checkResponseScope(scheduled, 200);
      expect(scheduled.request().postDataJSON().send_to).toBe("parent");
      expect(await scheduled.json()).toMatchObject({ scheduled: 1, enqueued: 0 });
      const pending = await expectApi<{ count: number; results: Array<{ id: number; target_id: string; trigger: string; recipient_summary: string }> }>(
        request, "GET", "/messaging/scheduled/?status=pending&page_size=100", owned.adminAccess);
      const mine = pending.results.filter(item => String(item.target_id) === String(student.id) && item.trigger === "manual_send");
      owned.scheduledMessageIds.push(...mine.map(item => item.id));
      expect(mine).toHaveLength(1);
      expect(mine[0].recipient_summary).toContain(student.parent_phone);
      await gotoAndSettle(page, `${QA_BASE}/workspace/message/log`);
      const scheduledPanel = page.getByRole("region", { name: "예약 발송", exact: true });
      await expect(scheduledPanel.getByRole("button", { name: "예약 새로고침", exact: true })).toBeEnabled();
      const row = scheduledPanel.getByTestId(`scheduled-notification-${mine[0].id}`);
      for (let index = 1; index < Math.ceil(pending.count / 10) && await row.count() === 0; index++) {
        const nextPage = apiResponse(page, "/messaging/scheduled/");
        await scheduledPanel.getByRole("navigation", { name: "예약 발송 페이지" }).getByRole("button", { name: "다음 페이지", exact: true }).click();
        await checkResponseScope(await nextPage, 200);
      }
      await expect(row).toContainText(student.name);
      await expect(row).toContainText(student.parent_phone);
      await row.getByRole("button", { name: "예약 취소", exact: true }).click();
      const cancelDialog = page.getByRole("alertdialog", { name: "예약 발송 취소", exact: true });
      await expect(cancelDialog).toContainText(student.name);
      const cancelledResponse = apiResponse(page, `/messaging/scheduled/${mine[0].id}/cancel/`, "POST");
      await cancelDialog.getByRole("button", { name: "예약 취소", exact: true }).click();
      const cancelled = await cancelledResponse;
      await checkResponseScope(cancelled, 200);
      expect(await cancelled.json()).toMatchObject({ id: mine[0].id, status: "cancelled" });
      const cancellationReadback = await expectApi<{ results: Array<{ id: number }> }>(
        request, "GET", "/messaging/scheduled/?status=cancelled&page_size=100", owned.adminAccess);
      expect(cancellationReadback.results.map(item => item.id)).toContain(mine[0].id);
      owned.scheduledMessageIds = owned.scheduledMessageIds.filter(id => id !== mine[0].id);
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(scheduledPanel.getByRole("button", { name: "예약 새로고침", exact: true })).toBeEnabled();
      await expect(scheduledPanel).not.toContainText(student.name);
      await assertNoHorizontalOverflow(page);
      await page.screenshot({ path: testInfo.outputPath("score-message-scheduled-cancelled-390.png") });
    } else {
      await modal.getByRole("button", { name: "취소", exact: true }).click();
      await page.getByRole("alertdialog", { name: "작성한 문구를 닫을까요?", exact: true })
        .getByRole("button", { name: "수정 내용 버리고 닫기", exact: true }).click();
    }
    await expect(modal).toBeHidden();
  }
}

test.describe.serial("[real-use] teacher-app UI score save and student/parent projection", () => {
  test.describe.configure({ retries: 0 });
  test.skip(!STUDENT_PARENT_REALUSE_ENABLED, "Requires the isolated qa-* development runner.");
  test.beforeAll(() => {
    assertQaStudentParentRuntime();
  });
  test.afterAll(async ({ request }, testInfo) => { await cleanupFixture(request, testInfo); });

  test("교사 UI 저장·reload와 두 자녀의 학생·학부모 성적을 390·768·1366px에서 확인한다", async ({ page, browser, request }, testInfo) => {
    const boundary = await installQaStudentParentBoundary(page, request);
    // The required development runner binds this browser to the exact candidate artifact.
    const guards = attachStrictBrowserGuards(page);
    await seedFixture(request);
    const [primary, peer] = owned.family!.students;
    const [examA, examB] = owned.exams;
    const writes: ScoreWrite[] = [];
    page.on("request", (outgoing) => {
      const match = new URL(outgoing.url()).pathname.match(/^\/api\/v1\/results\/admin\/exams\/(\d+)\/enrollments\/(\d+)\/score\/$/);
      if (outgoing.method() === "PATCH" && match) {
        writes.push({ examId: Number(match[1]), enrollmentId: Number(match[2]), ...outgoing.postDataJSON() });
      }
    });
    await test.step("first-lesson/teacher-open-ui", () => openTeacherSessionThroughUi(page));
    await test.step("first-lesson/exam-select-ui", async () => {
      await mainButton(page, "시험별 조회").click();
      await mainButton(page, `${examA.title} (100점)`).click();
      await mainButton(page, "성적 입력").click();
      await expect(page).toHaveURL(`${QA_BASE}/workspace/mobile/scores/${owned.sessionId}?exam=${examA.id}`);
    });
    await test.step("first-lesson/score-save-ui", async () => {
      await enterScoreThroughUi(page, primary, examA, 0);
      await page.goBack({ waitUntil: "domcontentloaded" });
      await expect(mainButton(page, `${examA.title} (100점)`)).toHaveAttribute("aria-pressed", "true");
      await mainButton(page, `${examB.title} (100점)`).click();
      await mainButton(page, "성적 입력").click();
      await expect(page).toHaveURL(`${QA_BASE}/workspace/mobile/scores/${owned.sessionId}?exam=${examB.id}`);
      await enterScoreThroughUi(page, primary, examB, 91);
      await captureSurface(page, testInfo, "teacher-score-390-saved-91");
      await enterScoreThroughUi(page, peer, examB, 37);
    });
    await test.step("first-lesson/score-reload-ui", async () => {
      for (const width of [390, 768, 1366]) {
        await page.setViewportSize({ width, height: 844 });
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(page).toHaveURL(`${QA_BASE}/workspace/mobile/scores/${owned.sessionId}?exam=${examB.id}`);
        await page.getByRole("searchbox", { name: "학생 이름 검색", exact: true }).fill(primary.name);
        await expect(page.locator('input[inputmode="decimal"]')).toHaveValue("91");
        await waitForRenderSettled(page, { timeout: 20_000 });
        await captureSurface(page, testInfo, `teacher-score-${width}-reloaded-91`);
      }
      await page.goBack({ waitUntil: "domcontentloaded" });
      await expect(mainButton(page, `${examB.title} (100점)`)).toHaveAttribute("aria-pressed", "true");
      await mainButton(page, "종합 조회").click();
      await verifyTeacherOverview(page, request, testInfo);
    });

    await verifyMobileExamBundle(page, request);
    const clinicScore = 42;
    const clinicContext = await browser.newContext({ viewport: { width: 1366, height: 844 } });
    try {
      const clinicPage = await clinicContext.newPage();
      const clinicBoundary = await installQaStudentParentBoundary(clinicPage, request);
      const clinicGuards = attachStrictBrowserGuards(clinicPage);
      await verifyClinicExamScore(clinicPage, request, testInfo, peer, examA, clinicScore);
      // Read the saved roster through the explorer using the same isolated artifact.
      await clinicPage.setViewportSize({ width: 1366, height: 900 });
      await gotoAndSettle(clinicPage, `${QA_BASE}/workspace/results/tree`);
      const tree = clinicPage.getByRole("navigation", { name: "강의 차시 트리" });
      await tree.getByRole("searchbox").fill(`${STAMP} 1차시`);
      await tree.getByRole("button", { name: /^1차시/ }).click();
      await expect(clinicPage).toHaveURL(`${QA_BASE}/workspace/results/tree?tree=${owned.sessionId}`);
      await clinicPage.reload({ waitUntil: "domcontentloaded" });
      const preview = clinicPage.getByRole("table", { name: "학생별 성적" });
      await expect(preview).toContainText(primary.name);
      await expect(preview).toContainText(peer.name);
      await expect(tree.locator('[aria-current="page"]')).toContainText("1차시");
      for (const width of [1366, 390]) {
        await clinicPage.setViewportSize({ width, height: 900 });
        await captureSurface(clinicPage, testInfo, `results-tree-${width}`);
      }
      await clinicPage.getByRole("button", { name: "성적표 열기", exact: true }).click();
      await expect(clinicPage).toHaveURL(`${QA_BASE}/workspace/lectures/${owned.lectureId}/sessions/${owned.sessionId}/scores`);
      await expect(clinicPage.locator(".scores-entry-page")).toBeVisible();
      clinicBoundary.assertClean(); clinicGuards.assertZeroDefects();
    } finally { await clinicContext.close(); }

    const studentContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const studentPage = await studentContext.newPage();
      const studentBoundary = await installQaStudentParentBoundary(studentPage, request);
      const studentGuards = attachStrictBrowserGuards(studentPage);
      await test.step("first-lesson/student-result-ui", async () => {
        await loginThroughUi(studentPage, primary.ps_number, primary.password);
        await verifyConsumer(studentPage, testInfo, primary, examA, 0, "student", 390);
        await verifyConsumer(studentPage, testInfo, primary, examB, 91, "student", 390);
      });
      studentBoundary.assertClean(); studentGuards.assertZeroDefects();
    } finally { await studentContext.close(); }
    const parentContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const parentPage = await parentContext.newPage();
      const parentBoundary = await installQaStudentParentBoundary(parentPage, request);
      const parentGuards = attachStrictBrowserGuards(parentPage);
      await test.step("first-lesson/parent-result-ui", async () => {
        await loginThroughUi(parentPage, owned.family!.parentPhone, owned.family!.parentPassword);
        await selectParentStudentThroughUi(parentPage, primary);
        await verifyConsumer(parentPage, testInfo, primary, examA, 0, "parent", 390);
        for (const [student, score, width] of [[primary, 91, 390], [peer, 37, 768], [primary, 91, 1366]] as const) {
          await selectParentStudentThroughUi(parentPage, student);
          await verifyConsumer(parentPage, testInfo, student, examB, score, "parent", width);
        }
        await selectParentStudentThroughUi(parentPage, peer);
        await verifyConsumer(parentPage, testInfo, peer, examA, clinicScore, "parent", 390);
      });
      parentBoundary.assertClean(); parentGuards.assertZeroDefects();
    } finally { await parentContext.close(); }
    await verifyEditableScoreMessage(page, request, testInfo, primary, examB);
    const schedulePath = `/lectures/sessions/${owned.sessionId}/schedules/`;
    const currentSchedule = await expectApi<{ version: string }>(request, "GET", schedulePath, owned.adminAccess);
    await expectApi(request, "PUT", schedulePath, owned.adminAccess, {
      version: currentSchedule.version,
      schedules: [
        { label: "오전반", date: TODAY, enrollment_ids: [enrollmentFor(primary)] },
        { label: "오후반", date: TODAY, enrollment_ids: [enrollmentFor(peer)] },
      ],
    } satisfies components["schemas"]["SessionScheduleWriteRequest"]);
    await gotoAndSettle(page, `${QA_BASE}/workspace/lectures/${owned.lectureId}/rankings?from=${owned.sessionId}&to=${owned.sessionId}&scope=exam`);
    const rankings = page.locator("section[aria-labelledby='lecture-rankings-title']");
    await rankings.locator("summary").filter({ hasText: "시험 직접 선택" }).click();
    await rankings.getByRole("checkbox", { name: examA.title, exact: true }).uncheck();
    const top = rankings.locator("tbody tr").first();
    await expect(top).toContainText(primary.name);
    await expect(top.locator("strong")).toHaveText("91");
    await expect(top.locator("td").last()).toHaveText("1/1");
    await captureSurface(page, testInfo, "hall-of-fame-selected-exam-390");
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(top.locator("strong")).toHaveText("91");
    await expect(rankings.locator("tbody tr").nth(1).locator("strong")).toHaveText("37");
    await rankings.getByLabel("수업반").selectOption({ label: "오후반" });
    await expect(top).toContainText(peer.name);
    await expect(rankings.locator("tbody tr")).toHaveCount(1);
    await top.getByRole("button", { name: `${peer.name} 점수 상세` }).click();
    await expect(rankings.locator("dl")).toContainText("37 / 100점");
    await captureSurface(page, testInfo, "hall-of-fame-class-details-1366");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(top.locator("strong")).toHaveText("37");
    await rankings.getByRole("button", { name: "명예의 전당 출력" }).click();
    const poster = page.frameLocator("iframe[title='명예의 전당 미리보기']");
    await expect(poster.locator(".subtitle")).toContainText(examB.title);
    await expect(poster.locator(".subtitle")).toContainText("오후반");
    await expect(poster.locator("li.entry")).toHaveCount(1);
    await expect(poster.locator("li.entry").first()).toContainText(peer.name);
    await captureSurface(page, testInfo, "hall-of-fame-selected-exam-print-1366");
    expect(writes).toEqual([
      { examId: examA.id, enrollmentId: enrollmentFor(primary), score: 0, max_score: 100 },
      { examId: examB.id, enrollmentId: enrollmentFor(primary), score: 91, max_score: 100 },
      { examId: examB.id, enrollmentId: enrollmentFor(peer), score: 37, max_score: 100 },
    ]);
    await testInfo.attach("teacher-score-realuse-evidence", {
      body: JSON.stringify({ operatorAuthority: "qa-admin-in-teacher-app",
        viewports: [390, 768, 1366], uiScoreWrites: writes, consumerScores: { student: [0, 91], parent: [0, 91, 37, 91] },
        setupScoreWrites: 0, clinicOperations: { role: "qa-admin", setupAbsenceWrites: 1, uiScore: clinicScore,
          persistedParentScore: clinicScore, viewports: [1366, 390] },
        notes: "Login and student activity POSTs are real writes, not read-only observations." }),
      contentType: "application/json",
    });
    boundary.assertClean(); guards.assertZeroDefects();
  });
});
