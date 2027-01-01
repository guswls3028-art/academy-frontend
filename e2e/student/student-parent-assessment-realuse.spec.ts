import { openAssessmentWorkAction } from "../helpers/openAssessmentWorkAction";
/**
 * Student submission -> persisted result -> parent selected-child projection.
 * Runs only in the disposable production-shaped development tenant.
 */
import { expect, test } from "../fixtures/strictTest";
import type { APIRequestContext, Locator, Page, TestInfo } from "@playwright/test";
import type { SendPreflightResponse } from "../../src/app_admin/domains/messages/api/messages.api";
import type { ManualGradePreview, ManualGradeRequestRow, ManualGradeSheet } from "../../src/app_admin/domains/results/api/manualExamGrading";
import type { ExamsListResponse } from "../../src/app_student/domains/exams/api/exams.api";
import type { MyGradesSummary } from "../../src/app_student/domains/grades/api/grades.api";
import { acknowledgeInitialAccountPromptsIfVisible } from "../helpers/firstLoginGuide";
import {
  api,
  assertNoHorizontalOverflow,
  assertQaStudentParentRuntime,
  cleanupQaFamily,
  createQaFamily,
  expectApi,
  installQaStudentParentBoundary,
  loginAdmin,
  loginApi,
  loginThroughUi,
  logoutStudentApp,
  QA_API,
  QA_BASE,
  QA_TENANT,
  reloadStudentApp,
  selectParentStudentThroughUi,
  seedBrowserAuth,
  STUDENT_PARENT_REALUSE_ENABLED,
  type QaFamily,
  type QaStudent,
  type QaTokens,
} from "../helpers/qaStudentParentScenario";
import { attachStrictBrowserGuards } from "../helpers/strictBrowser";
import { gotoAndSettle, waitForCondition, waitForRenderSettled } from "../helpers/wait";
import { verifyAssessmentCopy } from "../helpers/verifyAssessmentCopy";
import { verifyAssessmentTitle } from "../helpers/assessmentTitleRealuse";
import { verifySubmissionInbox, verifyWithdrawnSubmission } from "../helpers/verifySubmissionInbox";
import { verifyOnlineWrittenSubmission } from "../helpers/verifyOnlineWrittenSubmission";
import { verifyExcelAssessment } from "./excelAssessmentRealuse";
import { withOwnedScoreLeaseCleanup } from "../helpers/scoreLeaseCleanup";
import { verifySessionSchedules } from '../helpers/verifySessionSchedules';

test.setTimeout(660_000);
test.use({ serviceWorkers: "block", screenshot: "off", trace: "off", video: "off" });

type CreatedState = {
  family: QaFamily | null;
  otherFamily: QaFamily | null;
  adminAccess: string;
  lectureId?: number;
  sessionId?: number;
  examId?: number;
  manualExamId?: number;
  onlineWrittenExamId?: number;
  excelExamId?: number;
  manualStaffId?: number;
  primaryEnrollmentId?: number;
  sharedLectureId?: number;
  sharedSessionId?: number;
  sharedExamAttached?: boolean;
  withdrawnExamId?: number;
  sharedEnrollments: Array<{ id: number; student: { id: number } }>;
  sharedSessionEnrollmentIds: number[];
  enrollmentIds: number[];
  sessionEnrollmentIds: number[];
  attendanceIds: number[];
  copySessionIds: number[];
  submissionIds: number[];
  messageTemplateId?: number;
  messageTemplateRetryIds: number[];
};

type ResultBody = {
  total_score: number;
  rank: number | null;
  percentile: number | null;
  cohort_size: number | null;
  analysis: {
    wrong_count: number;
    wrong_question_numbers: number[];
  };
};

const created: CreatedState = {
  family: null,
  otherFamily: null,
  adminAccess: "",
  sharedEnrollments: [],
  sharedSessionEnrollmentIds: [],
  enrollmentIds: [],
  sessionEnrollmentIds: [],
  attendanceIds: [],
  copySessionIds: [],
  submissionIds: [],
  messageTemplateRetryIds: [],
};

const runStamp = Date.now();
const todayKst = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
const lectureTitle = `QA 학부모 평가 ${runStamp}`;
const sessionTitle = `QA 학부모 평가 1차시 ${runStamp}`;
const examTitle = `QA 학부모 성적 projection ${runStamp}`;
const examPassScore = 50.5;
const manualExamTitle = `QA 서술형 소수 배점 ${runStamp}`;

async function expectExamCutoff(request: APIRequestContext, examId: number, token: string, selectedStudentId?: number) {
  const headers = {
    Authorization: `Bearer ${token}`,
    "X-Tenant-Code": QA_TENANT,
    ...(selectedStudentId === undefined ? {} : { "X-Student-Id": String(selectedStudentId) }),
  };
  const path = `${QA_API}/api/v1/student/exams/`;
  const [list, detail] = await Promise.all([request.get(path, { headers }), request.get(`${path}${examId}/`, { headers })]);
  expect(list.status()).toBe(200);
  expect(detail.status()).toBe(200);
  const expected = { id: examId, pass_score: examPassScore };
  expect(((await list.json()) as ExamsListResponse).items).toContainEqual(expect.objectContaining(expected));
  expect(await detail.json()).toMatchObject(expected);
}

async function waitForResult(
  request: APIRequestContext,
  token: string,
  examId: number,
  selectedStudentId?: number,
): Promise<ResultBody> {
  let latest: ResultBody | null = null;
  await waitForCondition(async () => {
    const response = await request.get(`${QA_API}/api/v1/student/results/me/exams/${examId}/`, {
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Tenant-Code": QA_TENANT,
        ...(selectedStudentId ? { "X-Student-Id": String(selectedStudentId) } : {}),
      },
      timeout: 60_000,
    });
    if (response.status() !== 200) return false;
    latest = await response.json() as ResultBody;
    return true;
  }, { timeoutMs: 45_000, intervalMs: 750, description: "student/parent exam result projection" });
  if (!latest) throw new Error("student/parent exam result never became authoritative");
  return latest;
}

async function cleanup(request: APIRequestContext): Promise<void> {
  if (!created.adminAccess) return;
  const failures: string[] = [];
  const remove = async (method: string, path: string, accepted = [200, 202, 204, 404]) => {
    try {
      const result = await api(request, method, path, created.adminAccess);
      if (!accepted.includes(result.status)) failures.push(`${method} ${path} -> ${result.status}`);
    } catch (error) {
      failures.push(`${method} ${path} -> ${String(error)}`);
    }
  };

  for (const id of [...created.submissionIds].reverse()) {
    await remove("DELETE", `/submissions/submissions/${id}/`);
  }
  if (created.messageTemplateId) {
    await remove("DELETE", `/messaging/templates/${created.messageTemplateId}/`);
  }
  for (const id of created.messageTemplateRetryIds) {
    await remove("DELETE", `/messaging/templates/${id}/`);
  }
  if (created.sharedLectureId) await retireSharedExamContext(request, failures);
  if (created.examId && created.sessionId) {
    await remove("DELETE", `/exams/${created.examId}/?session_id=${created.sessionId}`);
  }
  if (created.manualExamId && created.sessionId) {
    await remove("DELETE", `/exams/${created.manualExamId}/?session_id=${created.sessionId}`);
  }
  if (created.onlineWrittenExamId && created.sessionId) {
    await remove("DELETE", `/exams/${created.onlineWrittenExamId}/?session_id=${created.sessionId}`);
  }
  if (created.excelExamId && created.sessionId) {
    await remove("DELETE", `/exams/${created.excelExamId}/?session_id=${created.sessionId}`);
  }
  // Staff deletion deactivates tenant access; the outer owned-tenant cleanup proves User zero.
  if (created.manualStaffId) await remove("DELETE", `/staffs/${created.manualStaffId}/`);
  for (const id of created.attendanceIds) await remove("DELETE", `/lectures/attendance/${id}/`);
  for (const id of created.sessionEnrollmentIds) {
    await remove("DELETE", `/enrollments/session-enrollments/${id}/`);
  }
  for (const id of created.enrollmentIds) {
    await remove("DELETE", `/enrollments/${id}/`);
  }
  for (const id of created.copySessionIds) {
    await remove("DELETE", `/lectures/sessions/${id}/`);
  }
  if (created.sessionId) await remove("DELETE", `/lectures/sessions/${created.sessionId}/`);
  if (created.lectureId) await remove("DELETE", `/lectures/lectures/${created.lectureId}/`);

  for (const family of [created.otherFamily, created.family]) {
    try {
      await cleanupQaFamily(request, created.adminAccess, family);
    } catch (error) {
      failures.push(`family ${family?.scenarioKey} cleanup -> ${String(error)}`);
    }
  }
  for (const [label, path] of [
    ...created.submissionIds.map((id) => [
      `submission ${id}`,
      `/submissions/submissions/${id}/`,
    ] as const),
    ...(created.examId && created.sessionId
      ? [[`exam ${created.examId}`, `/exams/${created.examId}/?session_id=${created.sessionId}`] as const]
      : []),
    ...(created.manualExamId && created.sessionId
      ? [[`manual exam ${created.manualExamId}`, `/exams/${created.manualExamId}/?session_id=${created.sessionId}`] as const]
      : []),
    ...(created.onlineWrittenExamId && created.sessionId
      ? [[`online written exam ${created.onlineWrittenExamId}`, `/exams/${created.onlineWrittenExamId}/?session_id=${created.sessionId}`] as const]
      : []),
    ...(created.excelExamId && created.sessionId
      ? [[`Excel exam ${created.excelExamId}`, `/exams/${created.excelExamId}/?session_id=${created.sessionId}`] as const]
      : []),
    ...(created.manualStaffId ? [[`manual staff ${created.manualStaffId}`, `/staffs/${created.manualStaffId}/`] as const] : []),
    ...(created.sessionId ? [[`session ${created.sessionId}`, `/lectures/sessions/${created.sessionId}/`] as const] : []),
    ...created.copySessionIds.map((id) => [`copy session ${id}`, `/lectures/sessions/${id}/`] as const),
    ...(created.lectureId ? [[`lecture ${created.lectureId}`, `/lectures/lectures/${created.lectureId}/`] as const] : []),
    ...(created.messageTemplateId ? [[`message template ${created.messageTemplateId}`, `/messaging/templates/${created.messageTemplateId}/`] as const] : []),
    ...created.messageTemplateRetryIds.map(id => [`retry message template ${id}`, `/messaging/templates/${id}/`] as const),
  ]) {
    const residue = await api(request, "GET", path, created.adminAccess);
    if (residue.status !== 404) failures.push(`verify ${label} absent -> ${residue.status}`);
  }
  if (failures.length) throw new Error(`student/parent assessment cleanup failed:\n${failures.join("\n")}`);
}

async function seedAssessment(
  request: APIRequestContext,
  adminAccess: string,
  family: QaFamily,
): Promise<number[]> {
  const lecture = await expectApi<{ id: number }>(request, "POST", "/lectures/lectures/", adminAccess, {
    title: lectureTitle,
    name: "QA평가",
    subject: "수학",
    description: "qa-* student/parent assessment projection",
    start_date: todayKst,
    lecture_time: "수 19:00 ~ 21:00",
    color: "#2563eb",
    chip_label: "QA",
    is_active: true,
  });
  created.lectureId = Number(lecture.id);

  const session = await expectApi<{ id: number }>(request, "POST", "/lectures/sessions/", adminAccess, {
    lecture: created.lectureId,
    title: sessionTitle,
    date: todayKst,
    order: 1,
  });
  created.sessionId = Number(session.id);

  const enrollments = await expectApi<Array<{ id: number; student: { id: number } }>>(
    request,
    "POST",
    "/enrollments/bulk_create/",
    adminAccess,
    { lecture: created.lectureId, students: family.students.map((student) => student.id) },
  );
  created.enrollmentIds = enrollments.map((row) => Number(row.id));
  created.primaryEnrollmentId = Number(enrollments.find((row) => Number(row.student.id) === family.students[0].id)?.id);
  expect(created.primaryEnrollmentId).toBeGreaterThan(0);

  const sessionEnrollments = await expectApi<Array<{ id: number }>>(
    request,
    "POST",
    "/enrollments/session-enrollments/bulk_create/",
    adminAccess,
    { session: created.sessionId, enrollments: created.enrollmentIds },
  );
  created.sessionEnrollmentIds = sessionEnrollments.map((row) => Number(row.id));

  const exam = await expectApi<{ id: number }>(request, "POST", "/exams/", adminAccess, {
    title: examTitle,
    description: "qa-* student submit and parent result projection",
    exam_type: "regular",
    session_id: created.sessionId,
    pass_score: examPassScore,
    max_score: 100,
    answer_visibility: "hidden",
    open_at: new Date().toISOString(),
  });
  created.examId = Number(exam.id);

  const questions = await expectApi<Array<{ id: number; number: number }>>(
    request,
    "POST",
    `/exams/${created.examId}/questions/init/`,
    adminAccess,
    { total_questions: 5, default_score: 20 },
  );
  const questionIds = questions
    .sort((left, right) => Number(left.number) - Number(right.number))
    .map((question) => Number(question.id));
  await expectApi(request, "POST", "/exams/answer-keys/", adminAccess, {
    exam: created.examId,
    answers: Object.fromEntries(questionIds.map((id, index) => [String(id), String(index + 1)])),
  });
  await expectApi(
    request,
    "PUT",
    `/exams/${created.examId}/enrollments/?session_id=${created.sessionId}`,
    adminAccess,
    { enrollment_ids: created.enrollmentIds },
    [200],
  );
  return questionIds;
}

async function seedSharedExamContext(request: APIRequestContext, family: QaFamily, access: string) {
  const lecture = await expectApi<{ id: number }>(request, "POST", "/lectures/lectures/", access, {
    title: `QA 공유 강의 B ${runStamp}`, name: "QA공유", subject: "수학", start_date: todayKst, is_active: true,
  });
  created.sharedLectureId = lecture.id;
  const session = await expectApi<{ id: number }>(request, "POST", "/lectures/sessions/", access, {
    lecture: lecture.id, title: `QA 공유 차시 B ${runStamp}`, date: todayKst, order: 1,
  });
  created.sharedSessionId = session.id;
  created.sharedEnrollments = await expectApi(request, "POST", "/enrollments/bulk_create/", access, {
    lecture: lecture.id, students: family.students.map(s => s.id),
  });
  const ids = created.sharedEnrollments.map(row => row.id);
  const roster = await expectApi<Array<{ id: number }>>(request, "POST", "/enrollments/session-enrollments/bulk_create/", access, {
    session: session.id, enrollments: ids,
  });
  created.sharedSessionEnrollmentIds = roster.map(row => row.id);
  await expectApi(request, "POST", `/exams/${created.examId}/lecture-assignments/`, access, { session_id: session.id }, [201]);
  created.sharedExamAttached = true;
  await expectApi(request, "PUT", `/exams/${created.examId}/enrollments/?session_id=${session.id}`, access, { enrollment_ids: ids }, [200]);
}

async function retireSharedExamContext(request: APIRequestContext, failures: string[]) {
  // Release the second roster before the existing end-of-course and ranking scenarios.
  const access = created.adminAccess;
  const initialFailures = failures.length;
  if (created.withdrawnExamId) {
    const path = `/exams/${created.withdrawnExamId}/?session_id=${created.sharedSessionId}`;
    try {
      await expectApi(request, "DELETE", path, access, undefined, [200, 204, 404]);
      await expectApi(request, "GET", path, access, undefined, [404]);
      created.withdrawnExamId = undefined;
    } catch (error) {
      failures.push(`withdrawn exam cleanup: ${String(error)}`);
      return;
    }
  }
  if (created.sharedExamAttached) {
    const path = `/exams/${created.examId}/?session_id=${created.sharedSessionId}`;
    try {
      const result = await api(request, "DELETE", path, access);
      if (![200, 404].includes(result.status)) failures.push(`unlink shared exam -> ${result.status}`);
      else {
        const detached = await api(request, "GET", path, access);
        if (detached.status !== 404) failures.push(`verify shared exam detached -> ${detached.status}`);
        else created.sharedExamAttached = false;
      }
    } catch (error) { failures.push(`unlink shared exam -> ${String(error)}`); }
  }
  const paths = [
    ...created.sharedSessionEnrollmentIds.map(id => `/enrollments/session-enrollments/${id}/`),
    ...created.sharedEnrollments.map(row => `/enrollments/${row.id}/`),
    ...(created.sharedSessionId ? [`/lectures/sessions/${created.sharedSessionId}/`] : []),
    ...(created.sharedLectureId ? [`/lectures/lectures/${created.sharedLectureId}/`] : []),
  ];
  for (const path of paths) {
    try {
      const result = await api(request, "DELETE", path, access);
      if (![200, 204, 404].includes(result.status)) failures.push(`DELETE ${path} -> ${result.status}`);
      const residue = await api(request, "GET", path, access);
      if (residue.status !== 404) failures.push(`verify ${path} absent -> ${residue.status}`);
    } catch (error) { failures.push(`shared context ${path} cleanup -> ${String(error)}`); }
  }
  if (failures.length === initialFailures) {
    created.sharedEnrollments = [];
    created.sharedSessionEnrollmentIds = [];
    created.sharedLectureId = undefined;
    created.sharedSessionId = undefined;
  }
}

async function verifyAttemptOrigin(
  staff: Page, request: APIRequestContext, token: string, peerEnrollment: number,
) {
  // This QA student actually submitted from B. Opening A's grade sheet must not decide the sitting.
  const enrollment = created.primaryEnrollmentId!;
  const b = created.sharedSessionId!;
  const history = (id: number) => expectApi(request, "GET",
    `/results/admin/attempt-history/?enrollment_id=${id}&exam_id=${created.examId}`, token);
  const untouched = { kind: "unconfirmed", sessions: [] };
  expect(await history(enrollment)).toMatchObject({
    attempts: [{ attempt_index: 1, score: 60, sitting: { ...untouched, choices: expect.arrayContaining([
      expect.objectContaining({ id: created.sessionId }), expect.objectContaining({ id: b }),
    ]) } }],
  });
  const name = created.family!.students[0].name;
  const drawer = staff.getByRole("complementary", { name: `${name} 학생 상세` });
  const open = async () => {
    await staff.getByRole("region", { name: "차시 성적표" }).getByText(name, { exact: true }).click();
    await drawer.getByRole("button").filter({ hasText: examTitle }).click();
  };
  await gotoAndSettle(staff, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`);
  await open();
  const first = drawer.locator(".ssd-attempt-card").filter({ hasText: "1차 시험" });
  const record = first.getByRole("button", { name: "실시 차시 기록" });
  await record.click();
  const review = first.getByRole("button", { name: "선택 확인" });
  await expect(review).toBeDisabled();
  await first.getByRole("checkbox", { name: /QA 공유 차시 B/ }).check();
  await review.click();
  await expect(first.getByRole("group", { name: "실시 차시 확인" })).toContainText(`QA 공유 차시 B ${runStamp}`);
  const [saved] = await Promise.all([
    staff.waitForResponse(r => r.request().method() === "POST" &&
      new URL(r.url()).pathname.startsWith(`/api/v1/results/admin/exams/${created.examId}/enrollments/${enrollment}/attempts/`) &&
      new URL(r.url()).pathname.endsWith("/sitting/")),
    first.getByRole("button", { name: "실시 차시 확정" }).click(),
  ]);
  expect(saved.status()).toBe(200);
  expect(saved.request().postDataJSON()).toMatchObject({ session_ids: [b], confirmed: true });
  const summary = first.getByRole("status", { name: "실시 차시" });
  await expect(summary).toContainText(`QA 공유 차시 B ${runStamp}`);
  await staff.setViewportSize({ width: 390, height: 844 });
  await staff.reload({ waitUntil: "domcontentloaded" });
  await open();
  await expect(summary).toContainText(`QA 공유 차시 B ${runStamp}`);
  await expect(record).toHaveCount(0);
  await assertNoHorizontalOverflow(staff);
  expect(await history(peerEnrollment)).toMatchObject({
    attempts: [{ attempt_index: 1, score: 20, sitting: untouched }],
  });
}

async function verifySharedSubmissionOrigins(
  parentPage: Page, request: APIRequestContext, admin: QaTokens, recordedId: number, unknownId: number,
) {
  const b = created.sharedSessionId!;
  const peerEnrollment = created.enrollmentIds.find(id => id !== created.primaryEnrollmentId)!;
  const context = await parentPage.context().browser()!.newContext({ serviceWorkers: "block" });
  try {
    const staff = await context.newPage();
    const boundary = await installQaStudentParentBoundary(staff, request);
    const browser = attachStrictBrowserGuards(staff);
    await seedBrowserAuth(staff, admin);
    await staff.setViewportSize({ width: 1366, height: 900 });
    const path = `/submissions/submissions/pending/?filter=done&page=1&page_size=50`;
    type Inbox = { results: Array<{ id: number; session_choices?: Array<{ session_id: number }> }> };
    const current = await expectApi<Inbox>(request, "GET", path + "&session_choices=1", admin.access);
    expect(current.results.find(r => r.id === recordedId)).toMatchObject({
      session_origin_recorded: true, session_id: b, lecture_id: created.sharedLectureId,
      score_lecture_id: created.lectureId, enrollment_id: created.primaryEnrollmentId,
    });
    const unknown = current.results.find(r => r.id === unknownId);
    expect(unknown).toMatchObject({ session_origin_recorded: false, target_resolved: true,
      session_id: null, lecture_id: null, score_lecture_id: created.lectureId, enrollment_id: peerEnrollment });
    expect(unknown?.session_choices?.map(c => c.session_id).sort((x, y) => x - y)).toEqual([created.sessionId!, b].sort((x, y) => x - y));
    const legacy = await expectApi<Inbox>(request, "GET", path, admin.access);
    expect(legacy.results.find(r => r.id === unknownId)).toMatchObject({ session_id: created.sessionId, lecture_id: created.lectureId });
    expect(legacy.results.find(r => r.id === unknownId)).not.toHaveProperty("session_origin_recorded");
    await gotoAndSettle(staff, `${QA_BASE}/workspace/results/submissions?filter=done`);
    await acknowledgeInitialAccountPromptsIfVisible(staff);
    const recorded = staff.getByTestId(`submission-inbox-${recordedId}`);
    await expect(recorded).toBeVisible();
    await expect(recorded.getByText("응시 차시 미확인", { exact: true })).toHaveCount(0);
    await expect(recorded.getByRole("button", { name: "결과 보기" })).toBeEnabled();
    const row = staff.getByTestId(`submission-inbox-${unknownId}`);
    await expect(row.getByText("응시 차시 미확인", { exact: true })).toBeVisible();
    await row.getByRole("combobox", { name: "열어볼 강의·차시" }).selectOption(String(b));
    await row.getByRole("button", { name: "결과 보기" }).click();
    const link = staff.getByRole("link", { name: /저장된 수강 성적 입력/ });
    const target = `/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores?reviewExam=${created.examId}&reviewEnrollment=${peerEnrollment}`;
    await expect(link).toHaveAttribute("href", target);
    await link.click();
    await expect(staff).toHaveURL(QA_BASE + target);
    await staff.reload({ waitUntil: "domcontentloaded" });
    await expect(staff.getByRole("dialog").filter({ hasText: `${examTitle} 답안 상세` })).toBeVisible();
    await verifyAttemptOrigin(staff, request, admin.access, peerEnrollment);
    const gradePath = `/results/admin/exams/${created.examId}/enrollments/`;
    for (const [enrollment, score] of [[created.primaryEnrollmentId!, 60], [peerEnrollment, 20]]) {
      expect(await expectApi(request, "GET", gradePath + enrollment + "/", admin.access)).toMatchObject({ total_score: score });
    }
    for (const alternate of created.sharedEnrollments) {
      expect(await expectApi(request, "GET", gradePath + alternate.id + "/", admin.access)).toMatchObject({ total_score: null });
    }
    boundary.assertClean();
    browser.assertZeroDefects();
  } finally { await context.close(); }
}

async function submitFirstStudentThroughUi(
  page: Page,
  student: QaStudent,
  examId: number,
  request: APIRequestContext,
): Promise<number> {
  await page.setViewportSize({ width: 390, height: 844 });
  await loginThroughUi(page, student.ps_number, student.password);
  await gotoAndSettle(page, `${QA_BASE}/student/dashboard`, { timeout: 30_000 });
  await expect(page.locator("[data-guide='dash-todo']").getByText(examTitle, { exact: true })).toBeVisible();
  await seedSharedExamContext(request, created.family!, created.adminAccess);
  await gotoAndSettle(page, `${QA_BASE}/student/sessions/${created.sharedSessionId}`, { timeout: 30_000 });
  const examEntry = page.getByRole("link", { name: "시험 보기", exact: true });
  await expect(examEntry).toHaveAttribute("href", `/student/exams/${examId}?entry_session_id=${created.sharedSessionId}`);
  await examEntry.click();
  await page.getByRole("link", { name: "답안 입력하기" }).click();
  await expect(page.getByText(examTitle)).toBeVisible();
  for (const [number, answer] of [[1, "1"], [2, "4"], [3, "3"], [4, "4"], [5, "1"]] as const) {
    await page.getByLabel(`${number}번 답`).fill(answer);
  }
  await expect(page.getByText("5/5문항 (100%)")).toBeVisible();
  const submitResponse = page.waitForResponse((response) => (
    response.request().method() === "POST"
    && new URL(response.url()).pathname.endsWith(`/api/v1/student/exams/${examId}/submit/`)
  )).then(async (response) => {
    expect(response.status()).toBe(201);
    expect(response.request().postDataJSON()).toMatchObject({ entry_session_id: created.sharedSessionId });
    const id = Number((await response.json() as { submission_id: number }).submission_id);
    if (Number.isInteger(id) && id > 0) created.submissionIds.push(id);
    expect(id).toBeGreaterThan(0);
    return id;
  });
  await page.getByRole("button", { name: "제출하기" }).click();
  await page.locator("[data-confirm-dialog]").getByRole("button", { name: "제출" }).click();
  const submissionId = await submitResponse;
  await page.waitForURL(`**/student/exams/${examId}/result`, { timeout: 45_000 });
  const expectSubmittedDashboard = async (navigate: () => Promise<unknown>) => {
    // Consume the browser response before a later reload can discard its body.
    const exams = page.waitForResponse((response) => response.request().method() === "GET"
      && new URL(response.url()).pathname === "/api/v1/student/exams/").then(async (response) => {
      expect(response.status()).toBe(200);
      return await response.json() as ExamsListResponse;
    });
    await navigate();
    const submittedExam = (await exams).items.find((item) => item.id === examId);
    expect(submittedExam).toMatchObject({ pass_score: examPassScore });
    expect(submittedExam!.attempt_count).toBeGreaterThan(0);
    expect(submittedExam!.has_result === true || submittedExam!.submission_pending === true).toBe(true);
    const todo = page.locator("[data-guide='dash-todo']");
    await expect(todo.getByRole("heading", { name: /^(확인할 일이 있어요|오늘은 급한 일이 없어요)$/ })).toBeVisible();
    // A submitted exam may still require a retest or wrong-answer correction.
    const upcoming = todo.getByRole("link", { name: /^확인할 시험 / });
    await expect(upcoming.filter({ hasText: examTitle })).toHaveCount(0);
  };
  for (const width of [390, 1366]) {
    await page.setViewportSize({ width, height: 900 });
    await expectSubmittedDashboard(() => gotoAndSettle(page, `${QA_BASE}/student/dashboard`, { timeout: 30_000 }));
    await expectSubmittedDashboard(() => reloadStudentApp(page));
    await assertNoHorizontalOverflow(page);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await gotoAndSettle(page, `${QA_BASE}/student/exams/${examId}/result`, { timeout: 30_000 });
  await waitForRenderSettled(page, { timeout: 20_000 });
  await expect(page.getByText("60 / 100점", { exact: true })).toBeVisible();
  await expect(page.getByText("정답 3 / 5문항", { exact: true })).toBeVisible();
  await expect(page.getByTestId("wrong-number-chip")).toHaveText(["2번", "5번"]);
  await assertNoHorizontalOverflow(page);
  return submissionId;
}

test.describe.serial("[real-use] 학생과 학부모의 시험 제출", () => {
  test.describe.configure({ retries: 0 });
  test.skip(!STUDENT_PARENT_REALUSE_ENABLED, "Enable only inside the isolated qa-* development runner.");

  test.beforeAll(() => {
    assertQaStudentParentRuntime();
  });

  test.afterAll(async ({ request }) => {
    await cleanup(request);
  });

  test("390px 학생·학부모 자녀별 제출·결과·reload/relogin·desktop을 완료한다", async ({ page, request }, testInfo) => {
    // The combined assessment journey includes weekday schedules, written
    // answers and Excel. The release canary reached Excel but hit 660s before
    // student readback. Give this case margin; keep action and hook limits.
    test.setTimeout(840_000);
    const boundary = await installQaStudentParentBoundary(page, request);
    const browser = attachStrictBrowserGuards(page);
    const admin = await loginAdmin(request);
    created.adminAccess = admin.access;
    created.family = await createQaFamily(request, admin.access, "assessment", 2);
    const [primary, peer] = created.family.students;
    await seedAssessment(request, admin.access, created.family);

    const primarySubmissionId = await test.step("student submission and persisted result", () => submitFirstStudentThroughUi(page, primary, created.examId!, request));
    const primaryTokens = await loginApi(request, primary.ps_number, primary.password);
    await expectExamCutoff(request, created.examId!, primaryTokens.access);
    const primaryResult = await waitForResult(request, primaryTokens.access, created.examId!);
    expect(primaryResult).toMatchObject({
      total_score: 60,
      analysis: { wrong_count: 2, wrong_question_numbers: [2, 5] },
    });

    await logoutStudentApp(page);
    await loginThroughUi(page, created.family.parentPhone, created.family.parentPassword);
    const parentTokens = await loginApi(request, created.family.parentPhone, created.family.parentPassword);
    await selectParentStudentThroughUi(page, peer);
    await expectExamCutoff(request, created.examId!, parentTokens.access, peer.id);
    await gotoAndSettle(page, `${QA_BASE}/student/exams/${created.examId}/submit`, { timeout: 30_000 });
    await expect(page.getByText(examTitle)).toBeVisible();
    await expect(page.getByText("학부모 계정은 시험을 제출할 수 없습니다.")).toHaveCount(0);
    for (const number of [1, 2, 3, 4, 5]) {
      await page.getByLabel(`${number}번 답`).fill("5");
    }
    const parentSubmitResponse = page.waitForResponse((response) => (
      response.request().method() === "POST"
      && new URL(response.url()).pathname.endsWith(`/api/v1/student/exams/${created.examId}/submit/`)
    )).then(async (response) => {
      expect(response.status()).toBe(201);
      const id = Number((await response.json() as { submission_id: number }).submission_id);
      if (Number.isInteger(id) && id > 0) created.submissionIds.push(id);
      expect(response.request().headers()["x-student-id"]).toBe(String(peer.id));
      expect(response.request().postDataJSON()).not.toHaveProperty("entry_session_id");
      expect(id).toBeGreaterThan(0);
      return id;
    });
    await page.getByRole("button", { name: "제출하기" }).click();
    await page.locator("[data-confirm-dialog]").getByRole("button", { name: "제출" }).click();
    const parentSubmissionId = await parentSubmitResponse;
    await page.waitForURL(`**/student/exams/${created.examId}/result`, { timeout: 45_000 });
    await expect(page.getByTestId("wrong-number-chip")).toHaveText(["1번", "2번", "3번", "4번"]);
    expect(await waitForResult(request, parentTokens.access, created.examId!, peer.id)).toMatchObject({
      total_score: 20,
      analysis: { wrong_count: 4 },
    });
    const comparison = page.getByRole("group", { name: "시험 점수 비교" });
    await expect(comparison).toContainText("전체 평균40점");
    await expect(comparison).toContainText("상위 10% 평균60점");
    await expect(comparison).toContainText("최고점60점");
    const teacherProjection = await expectApi<{
      user: number;
      target_type: string;
      target_id: number;
      meta: { submitted_by_user_id?: number };
    }>(request, "GET", `/submissions/submissions/${parentSubmissionId}/`, admin.access);
    expect(teacherProjection).toMatchObject({
      target_type: "exam",
      target_id: created.examId,
    });
    expect(teacherProjection.user).toBeGreaterThan(0);
    expect(teacherProjection.meta.submitted_by_user_id).toBeGreaterThan(0);
    expect(teacherProjection.meta.submitted_by_user_id).not.toBe(teacherProjection.user);
    await test.step("shared exam entry and original score enrollment", async () => {
      await verifySharedSubmissionOrigins(page, request, admin, primarySubmissionId, parentSubmissionId);
      const enrollment = created.sharedEnrollments.find(row => row.student.id === primary.id)!;
      await verifyWithdrawnSubmission(page, request, admin, primaryTokens, {
        session: created.sharedSessionId!, enrollment: enrollment.id, lecture: created.sharedLectureId!, studentId: primary.id,
        title: `QA 퇴원 전 응시 ${runStamp}`, sessionTitle: `QA 공유 차시 B ${runStamp}`,
        onExam: id => { created.withdrawnExamId = id; }, onSubmission: id => created.submissionIds.push(id),
      });
      const failures: string[] = [];
      await retireSharedExamContext(request, failures);
      expect(failures).toEqual([]);
      // Removing B's current roster must not move the prior sitting to A.
      const history = await expectApi(request, "GET",
        `/results/admin/attempt-history/?enrollment_id=${created.primaryEnrollmentId}&exam_id=${created.examId}`, admin.access);
      expect(history).toMatchObject({ attempts: [{
        attempt_index: 1, score: 60,
        sitting: { kind: "single", sessions: [{ title: `QA 공유 차시 B ${runStamp}` }], choices: [] },
      }] });
    });
    await test.step("teacher submission inbox", () => verifySubmissionInbox(page, request, admin, parentSubmissionId));

    await reloadStudentApp(page);
    await expect(page.getByRole("tab", { name: peer.name })).toHaveAttribute("aria-selected", "true");

    await gotoAndSettle(page, `${QA_BASE}/student/grades`, { timeout: 30_000 });
    await expect(page.getByRole("link").filter({ hasText: examTitle }).first()).toBeVisible();
    await selectParentStudentThroughUi(page, primary);
    await gotoAndSettle(page, `${QA_BASE}/student/grades`, { timeout: 30_000 });
    const firstCard = page.getByRole("link").filter({ hasText: examTitle }).first();
    await expect(firstCard).toBeVisible();
    await expect(firstCard.getByTestId("grade-wrong-summary")).toContainText("오답 2문항");
    await expect(firstCard.getByText("1등", { exact: true })).toBeVisible();
    await expect(firstCard.getByText("2명 응시", { exact: true })).toBeVisible();
    expect(await waitForResult(request, parentTokens.access, created.examId!, primary.id)).toMatchObject({
      total_score: 60,
      rank: 1,
      cohort_size: 2,
      analysis: { wrong_question_numbers: [2, 5] },
    });
    await test.step("teacher visibility saves and reaches student and selected parent child", async () => {
      const context = await page.context().browser()!.newContext({ serviceWorkers: "block" });
      const staffPage = await context.newPage();
      const staffBoundary = await installQaStudentParentBoundary(staffPage, request);
      const staffBrowser = attachStrictBrowserGuards(staffPage);
      try {
        await seedBrowserAuth(staffPage, admin);
        const combinations = [[1366, false, false], [1366, false, true], [390, true, false], [1366, true, true]] as const;
        for (const [index, [width, showRank, showCount]] of combinations.entries()) {
          await staffPage.setViewportSize({ width, height: 900 });
          if (index === 0) {
            await gotoAndSettle(staffPage, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/exams?assessment=exam%3A${created.examId}`);
            await acknowledgeInitialAccountPromptsIfVisible(staffPage);
          }
          // Each save already reloads and verifies this policy page. Start the
          // next edit there, with the viewport for that combination.
          await openAssessmentWorkAction(staffPage, "policy", "settings");
          const settings = staffPage.locator("#assessment-policy > details");
          const settingsSummary = staffPage.locator("#assessment-policy > details > summary");
          if (await settings.getAttribute("open") === null) await settingsSummary.click();
          await staffPage.getByLabel("학생 등수 공개", { exact: true }).setChecked(showRank);
          await staffPage.getByLabel("학생 응시 인원 공개", { exact: true }).setChecked(showCount);
          const saved = staffPage.waitForResponse(response => response.request().method() === "PATCH"
            && new URL(response.url()).pathname === `/api/v1/exams/${created.examId}/`);
          await staffPage.getByRole("button", { name: "운영 설정 저장", exact: true }).click();
          expect((await saved).status()).toBe(200);
          if (!showRank && !showCount) {
            // Establish real persisted false/false before either desktop or
            // mobile title-only PATCH; the helper snapshots both policy fields.
            expect(await expectApi(request, "GET", `/exams/${created.examId}/`, admin.access)).toMatchObject({
              student_rank_published: false,
              student_cohort_size_published: false,
            });
            await verifyAssessmentTitle(page, request, admin, {
              kind: "exam", id: created.examId!, title: examTitle,
              lectureId: created.lectureId!, sessionId: created.sessionId!,
            });
          }
          await staffPage.reload({ waitUntil: "domcontentloaded" });
          await openAssessmentWorkAction(staffPage, "policy", "settings");
          await expect(settings).toBeVisible();
          if (await settings.getAttribute("open") === null) await settingsSummary.click();
          await expect(staffPage.getByLabel("학생 등수 공개", { exact: true })).toBeChecked({ checked: showRank });
          await expect(staffPage.getByLabel("학생 응시 인원 공개", { exact: true })).toBeChecked({ checked: showCount });
          const expected = {
            total_score: 60, rank: showRank ? 1 : null, cohort_size: showCount ? 2 : null,
            cohort_highest: showRank ? 60 : null, cohort_top_decile_avg: showRank ? 60 : null,
          };
          const studentResult = await waitForResult(request, primaryTokens.access, created.examId!);
          const parentResult = await waitForResult(request, parentTokens.access, created.examId!, primary.id);
          expect(studentResult).toMatchObject(expected);
          expect(parentResult).toMatchObject(expected);
          if (!showRank || !showCount) {
            expect(studentResult.percentile).toBeNull();
            expect(parentResult.percentile).toBeNull();
          }
          if (!showRank && !showCount) {
            // Reuse the existing browser and real accounts for the student
            // readback, then restore the selected parent child for later steps.
            await logoutStudentApp(page);
            await loginThroughUi(page, primary.ps_number, primary.password);
            await page.goto(`${QA_BASE}/student/grades`, { waitUntil: "domcontentloaded", timeout: 30_000 });
            await expect(firstCard).toBeVisible();
            await page.reload({ waitUntil: "domcontentloaded" });
            await expect(firstCard).toBeVisible();
            await expect(firstCard.getByText("1등", { exact: true })).toHaveCount(0);
            await expect(firstCard.getByText("2명 응시", { exact: true })).toHaveCount(0);
            await assertNoHorizontalOverflow(page);
            await logoutStudentApp(page);
            await loginThroughUi(page, created.family!.parentPhone, created.family!.parentPassword);
            await selectParentStudentThroughUi(page, primary);
            await page.goto(`${QA_BASE}/student/grades`, { waitUntil: "domcontentloaded", timeout: 30_000 });
            await expect(firstCard).toBeVisible();
          }
          // Login prompts were handled at login. The selected child and the
          // persisted card below tell us when this authenticated reload is ready.
          await page.reload({ waitUntil: "domcontentloaded" });
          await expect(page.getByRole("tab", { name: primary.name })).toHaveAttribute("aria-selected", "true");
          await expect(firstCard).toBeVisible();
          await expect(firstCard.getByText("1등", { exact: true })).toHaveCount(showRank ? 1 : 0);
          await expect(firstCard.getByText("2명 응시", { exact: true })).toHaveCount(showCount ? 1 : 0);
          await assertNoHorizontalOverflow(staffPage);
        }
        await gotoAndSettle(staffPage, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`);
        const entry = staffPage.getByRole("button", { name: "개인 성적표", exact: true });
        await entry.click();
        const report = staffPage.locator(".student-score-report-modal");
        await report.getByRole("combobox", { name: "성적표 학생 선택" }).selectOption(String(created.primaryEnrollmentId));
        await report.getByRole("button", { name: "총평 쓰기" }).click();
        const comment = "2번과 5번의 풀이 과정을 다시 확인하세요.";
        await report.getByRole("textbox", { name: /선생님 총평/ }).fill(comment);
        await report.getByRole("button", { name: "총평 접기" }).click();
        await report.getByRole("button", { name: "단원 설정", exact: true }).click();
        const unitInput = staffPage.getByLabel("문항 번호와 단원명", { exact: true });
        await expect(unitInput).toBeVisible();
        const unitExam = staffPage.getByRole("combobox", { name: "단원을 설정할 시험" });
        if (await unitExam.isVisible()) await unitExam.selectOption(String(created.examId));
        await unitInput.fill("1-2 식의 계산\n3 함수\n4-5 인수분해");
        await staffPage.getByRole("button", { name: "저장하고 적용", exact: true }).click();
        await expect(unitInput).toBeHidden();
        await report.getByRole("checkbox", { name: "반 비교" }).check();
        const preview = report.frameLocator("iframe");
        await expect(preview.locator(".teacher-comment")).toContainText(comment);
        await expect(preview.locator(".compare-values")).toContainText("40점");
        await expect(preview.locator(".rank-position")).toContainText("1등 / 2명");
        await expect(preview.locator(".unit-radar")).toBeVisible();
        await expect(preview.locator(".unit-table tbody tr")).toHaveCount(3);
        await expect(preview.locator(".unit-table tbody tr").first()).toContainText("50%");
        await expect(preview.locator(".band")).toHaveCount(5);
        await expect(preview.locator(".item-table tbody tr")).toHaveCount(5);
        await expect(preview.locator(".accuracy")).toHaveCount(5);
        await expect(preview.locator(".review-note")).toContainText("2번, 5번");
        for (const width of [1366, 390]) {
          await staffPage.setViewportSize({ width, height: 900 });
          await expect(preview.locator(".history-table")).toHaveCSS("display", width === 390 ? "block" : "table");
          await expect.poll(() => preview.locator("html").evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
          await preview.locator(".analysis").scrollIntoViewIfNeeded();
          await staffPage.screenshot({ path: testInfo.outputPath(`real-exam-report-${width}.png`), animations: "disabled" });
          await preview.locator(".unit-analysis").scrollIntoViewIfNeeded();
          await staffPage.screenshot({ path: testInfo.outputPath(`real-exam-units-${width}.png`), animations: "disabled" });
        }
        await report.getByRole("button", { name: "닫기", exact: true }).click();
        await expect(report).toBeHidden();
        await staffPage.setViewportSize({ width: 1366, height: 900 });
        await entry.click();
        await report.getByRole("combobox", { name: "성적표 학생 선택" }).selectOption(String(created.primaryEnrollmentId));
        await expect(preview.locator(".unit-table tbody tr")).toHaveCount(3);
        await expect(preview.locator(".rank-position")).toHaveCount(0);
        await report.getByRole("button", { name: "닫기", exact: true }).click();
        await expect(report).toBeHidden();
        staffBoundary.assertClean();
        staffBrowser.assertZeroDefects();
      } finally {
        await context.close();
      }
    });
    await gotoAndSettle(page, `${QA_BASE}/student/notifications`, { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "새 성적" })).toBeVisible();
    await expect(page.getByText(examTitle, { exact: true })).toBeVisible();

    await reloadStudentApp(page);
    await expect(page.getByRole("tab", { name: primary.name })).toHaveAttribute("aria-selected", "true");
    await logoutStudentApp(page);
    await loginThroughUi(page, created.family.parentPhone, created.family.parentPassword);
    await expect(page.getByRole("tab", { name: primary.name })).toHaveAttribute("aria-selected", "true");

    await page.setViewportSize({ width: 1366, height: 900 });
    await gotoAndSettle(page, `${QA_BASE}/student/grades`, { timeout: 30_000 });
    await expect(page.getByRole("link").filter({ hasText: examTitle }).first()).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await test.step("parent-only assessment feedback", () => verifyAssessmentFeedback(page, request, admin, primary, peer, primaryTokens, parentTokens, testInfo));
    const peerAttendanceId = await recordScoreMessageAttendance(request, admin, primary, peer);
    await test.step("score message attendance recipients, template and defaults", () => verifyScoreMessageTemplate(page, request, admin, primary, testInfo));
    await test.step("manual score precision and retake totals", () => verifyManualScorePrecision(page, request, admin, primary, primaryTokens, parentTokens));
    await test.step("exam order and total-boundary persistence", () => verifyExamOrderPersistence(page, request, admin, parentTokens, testInfo));
    await test.step("assessment copy", () => verifyAssessmentCopy(page, request, admin, primaryTokens, {
      lectureId: created.lectureId!, sessionId: created.sessionId!, examId: created.examId!,
      examTitle, enrollmentIds: created.enrollmentIds, date: todayKst,
    }, (sessionId) => { created.copySessionIds.push(sessionId); }));
    await test.step("attendance priority and absent scores", () => verifyAttendancePriorityAndAbsentScores(
      page, request, admin, created.family!, peerAttendanceId, testInfo,
    ));
    await test.step("ended-course todos and restored eligibility", () => verifyEndedCourseTodos(page, request, admin, primary, primaryTokens));
    await test.step('weekday schedules, scoped rosters, student dates and preserved records', () => verifySessionSchedules(page, request, admin, primaryTokens, created.family!, {
      lectureId: created.lectureId!, sessionId: created.sessionId!, enrollmentIds: created.enrollmentIds,
    }, testInfo));
    await test.step("online written submission and teacher grading", () => verifyOnlineWrittenSubmission(page, request, admin, primaryTokens, {
      lectureId: created.lectureId!, sessionId: created.sessionId!,
      enrollmentId: created.primaryEnrollmentId!, studentName: primary.name,
    }, (id) => { created.onlineWrittenExamId = id; }, (id) => { created.submissionIds.push(id); }, testInfo));
    await test.step("Excel result template, preview, apply and persisted student result", () => verifyExcelAssessment(page, request, admin, primaryTokens, {
      lectureId: created.lectureId!, sessionId: created.sessionId!,
      enrollmentId: created.primaryEnrollmentId!, studentName: primary.name,
    }, (id) => { created.excelExamId = id; }, testInfo));
    boundary.assertClean();
    browser.assertZeroDefects();
  });
});

async function recordScoreMessageAttendance(
  request: APIRequestContext, admin: QaTokens, present: QaStudent, online: QaStudent,
): Promise<number> {
  const attendanceIds: number[] = [];
  for (const [student, status] of [[present, "PRESENT"], [online, "ONLINE"]] as const) {
    const rows = await expectApi<Array<{ id: number }>>(
      request, "POST", "/lectures/attendance/bulk_create/", admin.access,
      { session: created.sessionId, students: [student.id] }, [201],
    );
    expect(rows).toHaveLength(1);
    created.attendanceIds.push(rows[0].id);
    attendanceIds.push(rows[0].id);
    await expectApi(request, "PATCH", `/lectures/attendance/${rows[0].id}/`, admin.access, { status });
  }
  return attendanceIds[1];
}

async function verifyAttendancePriorityAndAbsentScores(
  parentPage: Page, request: APIRequestContext, admin: QaTokens, family: QaFamily, peerAttendanceId: number, testInfo: TestInfo,
): Promise<void> {
  const [present, absent] = family.students;
  await expectApi(request, "PATCH", `/lectures/attendance/${peerAttendanceId}/`, admin.access, { status: "ABSENT" });
  const context = await parentPage.context().browser()!.newContext({ serviceWorkers: "block" });
  await withOwnedScoreLeaseCleanup(context, request, { sessionId: created.sessionId!, actorAccess: admin.access }, async () => {
    const page = await context.newPage();
    const boundary = await installQaStudentParentBoundary(page, request);
    const browser = attachStrictBrowserGuards(page);
    await seedBrowserAuth(page, admin);
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await gotoAndSettle(page, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/attendance`);
      const links = page.locator('tbody a[aria-label$=" 학생 상세 열기"]');
      const priority = page.getByRole("button", { name: "미도착 우선", exact: true });
      await expect(links.first()).toHaveAttribute("aria-label", `${present.name} 학생 상세 열기`);
      await priority.click();
      await expect(priority).toHaveAttribute("aria-pressed", "true");
      await expect(links.first()).toHaveAttribute("aria-label", `${absent.name} 학생 상세 열기`);
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(priority).toHaveAttribute("aria-pressed", "true");
      await expect(links.first()).toHaveAttribute("aria-label", `${absent.name} 학생 상세 열기`);
      await links.first().scrollIntoViewIfNeeded();
      await assertNoHorizontalOverflow(page);
      await testInfo.attach(`attendance-priority-realuse-${width}`, {
        body: await page.screenshot({ fullPage: true }), contentType: "image/png",
      });
      await priority.click();
      await expect(links.first()).toHaveAttribute("aria-label", `${present.name} 학생 상세 열기`);

      const studentLink = page.getByRole("link", { name: `${present.name} 학생 상세 열기`, exact: true });
      await expect(studentLink).toHaveAttribute("data-student-detail-trigger", String(present.id));
      await studentLink.click();
      const detail = page.getByRole("dialog", { name: "학생 상세", exact: true });
      await expect(detail.getByRole("heading", { name: present.name, exact: true })).toBeVisible();
      await detail.getByRole("tab", { name: /^시험/ }).click();
      const examRow = detail.locator("[data-correction-status]").filter({ has: page.getByText(examTitle, { exact: true }) });
      await expect(examRow).toHaveCount(1);
      await examRow.scrollIntoViewIfNeeded();
      await expect(examRow.getByText("60/100", { exact: true })).toBeInViewport({ ratio: 1 });
      await assertNoHorizontalOverflow(page);
      await testInfo.attach(`student-detail-exam-realuse-${width}`, {
        body: await detail.screenshot(), contentType: "image/png",
      });
      await detail.getByRole("button", { name: "닫기", exact: true }).click();
      await expect(detail).toBeHidden();

      await gotoAndSettle(page, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`);
      const summary = page.getByRole("group", { name: "마지막 열 표시" });
      if (!(await summary.isVisible())) await page.getByRole("button", { name: /표시 옵션/ }).click();
      await summary.getByRole("button", { name: "테스트 오답", exact: true }).click();
      const row = page.locator("tbody tr").filter({ hasText: absent.name });
      await expect(row).toBeVisible();
      await expect(page.getByRole("group", { name: "테스트 오답 확인 학생 필터" })
        .getByRole("button", { name: "전체 2명" })).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator('td[data-col-type="exam-review"]')).toHaveCount(2);
      await expect(row.getByRole("checkbox", { name: `${absent.name} 선택`, exact: true })).toBeDisabled();
      await page.getByRole("button", { name: "현재 결과 선택", exact: true }).click();
      await expect(page.getByRole("checkbox", { name: `${present.name} 선택`, exact: true })).toBeChecked();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(row).toBeVisible();
      await expect(page.locator('td[data-col-type="exam-review"]')).toHaveCount(2);
      await row.scrollIntoViewIfNeeded();
      await assertNoHorizontalOverflow(page);
      await testInfo.attach(`absent-score-review-realuse-${width}`, {
        body: await page.screenshot({ fullPage: true }), contentType: "image/png",
      });
    }
    boundary.assertClean();
    browser.assertZeroDefects();
  });
}

async function verifyEndedCourseTodos(
  page: Page, request: APIRequestContext, admin: QaTokens, student: QaStudent, studentTokens: QaTokens,
): Promise<void> {
  const before = await expectApi<MyGradesSummary>(request, "GET", "/student/grades/", studentTokens.access);
  const original = before.exams.find((exam) => exam.exam_id === created.examId);
  expect(original?.learning_todo_eligible).toBe(true);
  const yesterday = new Date(Date.parse(`${todayKst}T12:00:00+09:00`) - 86_400_000).toISOString().slice(0, 10);
  await expectApi(request, "PATCH", `/lectures/lectures/${created.lectureId}/`, admin.access, {
    start_date: yesterday, end_date: yesterday, is_active: true,
  }, [200]);
  const ended = await expectApi<MyGradesSummary>(request, "GET", "/student/grades/", studentTokens.access);
  expect(ended.exams.find((exam) => exam.exam_id === created.examId)).toMatchObject({
    lecture_active: false, learning_todo_eligible: false, total_score: original!.total_score,
  });
  const upcoming = await expectApi<ExamsListResponse>(request, "GET", "/student/exams/?include_upcoming=true", studentTokens.access);
  expect(upcoming.items.some((exam) => exam.id === created.examId)).toBe(false);
  const scoreLabel = `${original!.total_score}/${original!.max_score}점`;
  const resultCard = page.locator(`a[href="/student/exams/${created.examId}/result"]`);
  const endedHistory = page.locator("details").filter({ has: page.getByText("종료된 강의 성적", { exact: true }) });
  for (const role of ["parent", "student"] as const) {
    if (role === "student") {
      await logoutStudentApp(page);
      await loginThroughUi(page, student.ps_number, student.password);
    }
    for (const width of [390, 1366]) {
      await page.setViewportSize({ width, height: 900 });
      await gotoAndSettle(page, `${QA_BASE}/student/dashboard`, { timeout: 30_000 });
      await reloadStudentApp(page);
      const allClear = role === "student"
        ? page.getByRole("region", { name: "오늘 할 일" }).getByRole("heading", { name: "오늘은 급한 일이 없어요", exact: true })
        : page.getByRole("region", { name: "우리 아이 요약" }).getByText("정리됨", { exact: true });
      await expect(allClear).toBeVisible();
      await gotoAndSettle(page, `${QA_BASE}/student/grades`, { timeout: 30_000 });
      await endedHistory.locator("summary").click();
      const archivedResult = endedHistory.locator(resultCard);
      await expect(archivedResult.getByText(examTitle, { exact: true })).toBeVisible();
      await expect(archivedResult.getByText(scoreLabel, { exact: true })).toBeVisible();
      await assertNoHorizontalOverflow(page);
    }
  }
  // End date is inclusive; the UI journey may have crossed KST midnight since module load.
  const restoreTodayKst = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
  await expectApi(request, "PATCH", `/lectures/lectures/${created.lectureId}/`, admin.access, { end_date: restoreTodayKst }, [200]);
  const restored = await expectApi<MyGradesSummary>(request, "GET", "/student/grades/", studentTokens.access);
  expect(restored.exams.find((exam) => exam.exam_id === created.examId)).toMatchObject({
    lecture_active: true, learning_todo_eligible: true, total_score: original!.total_score,
  });
  await reloadStudentApp(page);
  await expect(resultCard.getByText(scoreLabel, { exact: true })).toBeVisible();
  await expect(endedHistory.locator(resultCard)).toHaveCount(0);
}

async function verifyManualScorePrecision(
  parentPage: Page,
  request: APIRequestContext,
  admin: QaTokens,
  student: QaStudent,
  studentTokens: QaTokens,
  parentTokens: QaTokens,
): Promise<void> {
  const exam = await expectApi<{ id: number }>(request, "POST", "/exams/", admin.access, {
    title: manualExamTitle, description: "qa-* exact manual score precision",
    exam_type: "regular", session_id: created.sessionId,
    grading_mode: "written", manual_grading_method: "score",
    max_score: 100, pass_score: 50, answer_visibility: "hidden",
  }, [201]);
  created.manualExamId = Number(exam.id);
  const questions = await expectApi<Array<{ id: number; number: number; score: number }>>(
    request, "POST", `/exams/${exam.id}/questions/init/`, admin.access,
    { total_questions: 6, question_types: Array(6).fill("essay"), default_score: 100 / 6 },
  );
  expect(questions).toHaveLength(6);
  for (const question of questions) expect(question.score).toBe(100 / 6);
  const unenteredEnrollmentId = created.enrollmentIds.find((id) => id !== created.primaryEnrollmentId);
  expect(unenteredEnrollmentId).toBeDefined();
  const rosterPath = `/exams/${exam.id}/enrollments/?session_id=${created.sessionId}`;
  await expectApi(request, "PUT", rosterPath, admin.access,
    { enrollment_ids: [created.primaryEnrollmentId, unenteredEnrollmentId] }, [200]);

  const username = `qa-score-assistant-${runStamp}`;
  const staff = await expectApi<{ id: number }>(request, "POST", "/staffs/", admin.access, {
    name: `QA 점수 조교 ${runStamp}`, role: "ASSISTANT", username,
    password: student.password, is_manager: false,
  }, [201]);
  created.manualStaffId = Number(staff.id);
  const staffTokens = await loginApi(request, username, student.password);
  const identity = await expectApi<{ tenantRole: string }>(request, "GET", "/core/me/", staffTokens.access);
  expect(identity.tenantRole).toBe("staff");
  const context = await parentPage.context().browser()!.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const boundary = await installQaStudentParentBoundary(page, request);
  const guards = attachStrictBrowserGuards(page);
  const scoresPath = `/results/admin/sessions/${created.sessionId}/scores/`;
  const manualPath = `/results/admin/exams/${exam.id}/manual-grading/`;
  const openSheet = async (width: number) => {
    await page.setViewportSize({ width, height: 900 });
    const ready = page.waitForResponse((response) => response.request().method() === "GET"
      && new URL(response.url()).pathname === `/api/v1${scoresPath}`).then(async (response) => {
      expect(response.status()).toBe(200);
      return await response.json() as { meta: { exams: Array<{ exam_id: number }> } };
    });
    await gotoAndSettle(page, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`, { timeout: 30_000 });
    expect((await ready).meta.exams.some((item) => item.exam_id === exam.id)).toBe(true);
    await page.getByRole("button", { name: `${manualExamTitle} 작업 선택`, exact: true }).click();
    await page.getByRole("menu", { name: `${manualExamTitle} 작업 선택`, exact: true })
      .getByRole("menuitem", { name: /^문항별 점수 입력/ }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: `${manualExamTitle} 문항별 점수 입력` });
    await expect(dialog.locator("input[data-manual-grade-cell]")).toHaveCount(12);
    await dialog.getByRole("combobox", { name: "채점표 배율 선택" }).selectOption(width === 390 ? "50" : "100");
    return dialog;
  };
  const primaryCells = (dialog: Locator) => dialog.getByRole("row")
    .filter({ hasText: student.name }).locator("input[data-manual-grade-cell]");
  await withOwnedScoreLeaseCleanup(context, request, { sessionId: created.sessionId!, actorAccess: staffTokens.access }, async () => {
    await gotoAndSettle(page, `${QA_BASE}/login/${QA_TENANT}`, { timeout: 45_000 });
    await page.getByTestId("login-username").fill(username);
    await page.getByTestId("login-password").fill(student.password);
    await page.getByTestId("login-submit").click();
    await expect(page).toHaveURL(/\/workspace(?:\/|$)/, { timeout: 45_000 });
    await acknowledgeInitialAccountPromptsIfVisible(page);
    const clockIn = page.getByRole("dialog", { name: "오늘 어떤 방식으로 시작할까요?", exact: true });
    await expect(clockIn).toBeVisible();
    await clockIn.getByRole("button", { name: /^출근하지 않고 로그인/ }).click();
    await expect(clockIn).toBeHidden();
    for (const width of [1366, 390]) {
      let dialog = await openSheet(width);
      const markAbsence = width === 390;
      const expectedRows = markAbsence ? 2 : 1;
      const expectedMaximum = width === 390 ? 16.6667 : 100 / 6;
      const weights = dialog.getByRole("spinbutton", { name: /^\d+번 배점$/ });
      const cells = primaryCells(dialog);
      await expect(cells).toHaveCount(6);
      for (let index = 0; index < 6; index += 1) {
        const maximum = await weights.nth(index).inputValue();
        expect(Number(maximum)).toBe(100 / 6);
        if (width === 390) await weights.nth(index).fill(String(expectedMaximum));
        await cells.nth(index).fill(width === 390 && index === 0 ? "0" : String(expectedMaximum));
      }
      if (markAbsence) {
        await dialog.getByRole("button", { name: "미입력", exact: true }).click();
      }
      await dialog.getByRole("button", { name: "입력 내용 확인", exact: true }).click();
      await expect(dialog.getByText(`${expectedRows}명 · 결시 ${markAbsence ? 1 : 0}명 · 성적 계산 완료`, { exact: true })).toBeVisible();
      await expect(dialog.getByText(`확인 대상 ${expectedRows}명 · 나머지 ${2 - expectedRows}명 유지`, { exact: true })).toBeVisible();
      const saved = page.waitForResponse((response) => response.request().method() === "POST"
        && new URL(response.url()).pathname === `/api/v1${manualPath}`
        && response.request().postDataJSON()?.apply === true).then(async (response) => {
        expect(response.status()).toBe(200);
        const payload = response.request().postDataJSON() as {
          question_scores?: Record<string, number>;
          expected_question_scores?: Record<string, number>;
          rows: ManualGradeRequestRow[];
        };
        expect(payload.rows).toHaveLength(expectedRows);
        const graded = payload.rows.find((row) => row.enrollment_id === created.primaryEnrollmentId);
        expect(graded?.attendance).toBe("present");
        for (const question of questions) {
          expect(graded?.cells[String(question.id)]?.score).toBe(width === 390 && question.number === 1 ? 0 : expectedMaximum);
        }
        if (markAbsence) {
          expect(payload.rows.find((row) => row.enrollment_id === unenteredEnrollmentId))
            .toMatchObject({ attendance: "absent", expected_version: null });
        }
        if (width === 390) {
          expect(payload.question_scores).toEqual(Object.fromEntries(questions.map((question) => [String(question.id), 16.6667])));
          expect(payload.expected_question_scores).toEqual(Object.fromEntries(questions.map((question) => [String(question.id), 100 / 6])));
        } else expect(payload).not.toHaveProperty("question_scores");
        return await response.json() as ManualGradePreview;
      });
      await dialog.getByRole("button", { name: `${expectedRows}명 성적 확정`, exact: true }).click();
      const result = await saved;
      // The manual-grading service rounds the sum to two decimal places.
      const expectedTotal = width === 390 ? 83.33 : 100;
      expect(result.applied).toBe(true);
      expect(result.rows.find((row) => row.enrollment_id === created.primaryEnrollmentId))
        .toMatchObject({ total_score: expectedTotal, is_not_submitted: false });
      await expect(dialog.getByText("현재 저장된 성적 기준", { exact: true })).toBeVisible();
      await dialog.getByRole("button", { name: "닫기", exact: true }).click();
      dialog = await openSheet(width);
      for (let index = 0; index < 6; index += 1) {
        await expect(primaryCells(dialog).nth(index))
          .toHaveValue(width === 390 && index === 0 ? "0" : String(expectedMaximum));
        await expect(dialog.getByRole("spinbutton", { name: /^\d+번 배점$/ }).nth(index)).toHaveValue(String(expectedMaximum));
      }
      const persisted = await expectApi<ManualGradeSheet>(request, "GET", manualPath, staffTokens.access);
      expect(persisted.questions.map((question) => question.max_score)).toEqual(Array(6).fill(expectedMaximum));
      const secondRow = persisted.rows.find((row) => row.enrollment_id === unenteredEnrollmentId);
      expect(secondRow).toMatchObject({
        expected_version: markAbsence ? expect.any(String) : null,
        is_not_submitted: markAbsence,
      });
      expect(Object.values(secondRow?.cells ?? {}).map((cell) => cell.score)).toEqual(Array(6).fill(null));
      await expect(dialog.getByRole("button", { name: markAbsence ? "결시" : "미입력", exact: true })).toBeVisible();
      expect((await waitForResult(request, studentTokens.access, exam.id)).total_score).toBe(expectedTotal);
      expect((await waitForResult(request, parentTokens.access, exam.id, student.id)).total_score).toBe(expectedTotal);
      await assertNoHorizontalOverflow(page);
      await dialog.getByRole("button", { name: "닫기", exact: true }).click();
    }
    await gotoAndSettle(parentPage, `${QA_BASE}/student/grades`, { timeout: 30_000 });
    const parentCard = parentPage.getByRole("link").filter({ hasText: manualExamTitle }).first();
    await expect(parentCard).toBeVisible();
    await expect(parentCard).toContainText(/83\.3/);
    boundary.assertClean();
    guards.assertZeroDefects();
  });
  // The following exam-order check opens the missing-assignment notice.
  const restoredRoster = await expectApi<{ selected_count: number }>(request, "PUT", rosterPath, admin.access,
    { enrollment_ids: [created.primaryEnrollmentId] }, [200]);
  expect(restoredRoster.selected_count).toBe(1);
}

/** Real server order persistence; restore the existing selection before later copy/attendance checks. */
async function verifyExamOrderPersistence(parentPage: Page, request: APIRequestContext, admin: QaTokens, parentTokens: QaTokens, testInfo: TestInfo): Promise<void> {
  const context = await parentPage.context().browser()!.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  const boundary = await installQaStudentParentBoundary(page, request);
  const guards = attachStrictBrowserGuards(page);
  const configPath = `/results/admin/sessions/${created.sessionId}/total-config/`;
  const scoresPath = `/results/admin/sessions/${created.sessionId}/scores/`;
  type Config = { exam_ids: number[]; exam_order: number[] };
  const original = await expectApi<Config>(request, "GET", configPath, admin.access);
  expect(original.exam_order).toEqual([created.examId, created.manualExamId]);
  expect(original.exam_ids).toEqual([created.examId]);
  const openTotals = async () => {
    await page.getByRole("button", { name: "시험 총점 합산 설정", exact: true }).click();
    return page.getByRole("dialog", { name: "합산 설정", exact: true });
  };
  const save = async (modal: ReturnType<Page["getByRole"]>) => {
    await modal.getByRole("button", { name: "합산 설정 저장", exact: true }).click();
    await expect(modal).toBeHidden();
  };
  const verify = async (order: number[], selected: number[]) => {
    await expect.poll(() => page.locator('[data-testid^="score-column-order-exam-"]').evaluateAll(nodes => nodes.map(node => Number(node.getAttribute("data-column-id"))))).toEqual(order);
    const config = await expectApi<Config>(request, "GET", configPath, admin.access);
    expect(config.exam_order).toEqual(order);
    expect(config.exam_ids).toEqual(selected);
    const scores = await expectApi<{ meta: { exams: Array<{ exam_id: number }> } }>(request, "GET", scoresPath, admin.access);
    expect(scores.meta.exams.map(exam => exam.exam_id)).toEqual(order);
  };
  const verifyParentTotal = async (score: number | null, maximum: number, selectedCount: number) => {
    const response = await request.get(`${QA_API}/api/v1/student/grades/`, {
      headers: { Authorization: `Bearer ${parentTokens.access}`, "X-Tenant-Code": QA_TENANT, "X-Student-Id": String(created.family!.students[0].id) },
    });
    expect(response.status()).toBe(200);
    const grades = await response.json() as MyGradesSummary;
    expect(grades.session_totals?.find(item => item.session_id === created.sessionId)?.exam_total)
      .toMatchObject({ score, max_score: maximum, selected_count: selectedCount });
    await gotoAndSettle(parentPage, `${QA_BASE}/student/grades`);
    const section = parentPage.locator(`section[aria-label="${lectureTitle} ${sessionTitle} 총점"]`);
    if (selectedCount) {
      const disclosure = parentPage.locator("details").filter({ has: section });
      if (!await disclosure.evaluate(node => (node as HTMLDetailsElement).open)) await disclosure.locator("summary").click();
      await expect(section).toContainText(`${score} / ${maximum}`);
    } else {
      await expect(section).toHaveCount(0);
    }
  };
  await withOwnedScoreLeaseCleanup(context, request, { sessionId: created.sessionId!, actorAccess: admin.access }, async () => {
    await seedBrowserAuth(page, admin);
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await parentPage.setViewportSize({ width, height: 900 });
      await gotoAndSettle(page, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`);
      await verify(original.exam_order, original.exam_ids);
      await verifyParentTotal(60, 100, 1);
      await page.getByRole("button", { name: "시험 총점 숨기기", exact: true }).click();
      await expect(page.locator('th[data-col-type="exam-summary"]')).toHaveCount(0);
      await page.reload();
      await verify(original.exam_order, original.exam_ids);
      await expect(page.locator('th[data-col-type="exam-summary"]')).toHaveCount(0);
      await page.getByRole("button", { name: /표시 옵션/ }).click();
      await page.getByRole("group", { name: "총점 열 표시", exact: true })
        .getByRole("button", { name: "시험 총점", exact: true }).click();
      // Moving the excluded exam changes presentation only, including after reload.
      const totals = await openTotals();
      if (width === 1366) {
        await expect.poll(() => totals.evaluate(node =>
          Math.abs(node.getBoundingClientRect().width - node.clientWidth),
        )).toBeLessThan(1);
        const rows = totals.getByRole("group", { name: /시험 총점/ }).locator(".assessment-totals-option");
        const moved = rows.filter({ has: page.getByRole("checkbox", { name: `${manualExamTitle} 합산에 포함`, exact: true }) });
        const target = rows.filter({ has: page.getByRole("checkbox", { name: `${examTitle} 합산에 포함`, exact: true }) });
        await moved.locator(".assessment-totals-drag-handle").dragTo(target);
      } else await totals.getByRole("button", { name: `${manualExamTitle} 위로 이동`, exact: true }).click();
      await expect(totals.getByRole("checkbox", { name: `${manualExamTitle} 합산에 포함`, exact: true })).not.toBeChecked();
      await save(totals);
      const reversed = [created.manualExamId!, created.examId!];
      await verify(reversed, original.exam_ids);
      await page.reload();
      await verify(reversed, original.exam_ids);
      await verifyParentTotal(60, 100, 1);
      const rosterWarning = page.getByRole("region", { name: "응시·제출 대상 미배정 안내", exact: true });
      const assignAll = rosterWarning.getByRole("button", { name: "누락 전부 배정", exact: true });
      await expect(assignAll).toBeVisible();
      const warningBounds = await rosterWarning.boundingBox();
      const buttonBounds = await assignAll.boundingBox();
      expect(warningBounds).not.toBeNull();
      expect(buttonBounds).not.toBeNull();
      expect(buttonBounds!.x).toBeGreaterThanOrEqual(warningBounds!.x);
      expect(buttonBounds!.x + buttonBounds!.width).toBeLessThanOrEqual(warningBounds!.x + warningBounds!.width);
      await page.getByRole("button", { name: `${manualExamTitle} 작업 선택`, exact: true }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`real-exam-order-${width}.png`), animations: "disabled" });
      // Reverse the same UI move, then restore the exact original sum boundary.
      if (width === 1366) {
        await page.locator(".scores-col-drag-handle").filter({ has: page.getByRole("button", { name: `${examTitle} 작업 선택`, exact: true }) }).dragTo(page.locator(".scores-col-drag-handle").filter({ has: page.getByRole("button", { name: `${manualExamTitle} 작업 선택`, exact: true }) }));
      } else await page.getByRole("button", { name: `${examTitle} 이전 순서로 이동`, exact: true }).click();
      await verify(original.exam_order, original.exam_ids);
      const restore = await openTotals();
      await restore.getByRole("checkbox", { name: `${manualExamTitle} 합산에 포함`, exact: true }).uncheck();
      await save(restore);
      await verify(original.exam_order, original.exam_ids);
      // Moving the included exam past an excluded one also preserves the sum.
      if (width === 1366) {
        await page.locator(".scores-col-drag-handle").filter({ has: page.getByRole("button", { name: `${examTitle} 작업 선택`, exact: true }) }).dragTo(page.locator(".scores-col-drag-handle").filter({ has: page.getByRole("button", { name: `${manualExamTitle} 작업 선택`, exact: true }) }));
      } else await page.getByRole("button", { name: `${examTitle} 다음 순서로 이동`, exact: true }).click();
      await verify(reversed, original.exam_ids);
      await page.reload();
      await verify(reversed, original.exam_ids);
      await verifyParentTotal(60, 100, 1);
      if (width === 1366) {
        await page.locator(".scores-col-drag-handle").filter({ has: page.getByRole("button", { name: `${manualExamTitle} 작업 선택`, exact: true }) }).dragTo(page.locator(".scores-col-drag-handle").filter({ has: page.getByRole("button", { name: `${examTitle} 작업 선택`, exact: true }) }));
      } else await page.getByRole("button", { name: `${manualExamTitle} 다음 순서로 이동`, exact: true }).click();
      await verify(original.exam_order, original.exam_ids);
      const finalRestore = await openTotals();
      await finalRestore.getByRole("checkbox", { name: `${examTitle} 합산에 포함`, exact: true }).check();
      await save(finalRestore);
      await page.reload();
      await verify(original.exam_order, original.exam_ids);
      await verifyParentTotal(60, 100, 1);
      await assertNoHorizontalOverflow(page);
    }
    boundary.assertClean(); guards.assertZeroDefects();
  });
}

async function verifyScoreMessageTemplate(
  parentPage: Page,
  request: APIRequestContext,
  admin: QaTokens,
  student: QaStudent,
  testInfo: TestInfo,
): Promise<void> {
  const context = await parentPage.context().browser()!.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const boundary = await installQaStudentParentBoundary(page, request);
  const guards = attachStrictBrowserGuards(page);
  const templateName = `qa-message-editor-${runStamp}`;
  let previousDefaultId: number | undefined;
  await withOwnedScoreLeaseCleanup(context, request, { sessionId: created.sessionId!, actorAccess: admin.access }, async () => {
    const currentLesson = await expectApi<{ title: string; date: string; section: number | null }>(
      request, "GET", `/lectures/sessions/${created.sessionId}/`, admin.access,
    );
    const dateAfter = (days: number) => {
      const date = new Date(`${currentLesson.date}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + days);
      return date.toISOString().slice(0, 10);
    };
    // Unrelated titles and nonconsecutive lesson numbers must resolve through
    // actual same-lecture/section rows, not title/lesson-number arithmetic.
    const futureLessons = [
      { title: `QA 탐구 마무리 ${runStamp}`, date: dateAfter(7), regular_order: 1001 },
      { title: `QA 기초 연결 ${runStamp}`, date: dateAfter(14), regular_order: 2001 },
    ];
    for (const lesson of futureLessons) {
      const future = await expectApi<{ id: number; regular_order: number; title: string; date: string }>(request, "POST", "/lectures/sessions/", admin.access, {
        lecture: created.lectureId, section: currentLesson.section, ...lesson,
      });
      // Existing scenario cleanup deletes these exact rows before lecture cleanup.
      created.copySessionIds.push(future.id);
      expect(future).toMatchObject(lesson);
    }
    const previous = await expectApi<Array<{ id: number; category: string; is_user_default: boolean; is_system: boolean }>>(request, "GET", "/messaging/templates/?category=grades", admin.access);
    previousDefaultId = previous.find(item => item.category === "grades" && item.is_user_default && !item.is_system)?.id;
    await seedBrowserAuth(page, admin);
    await gotoAndSettle(page, `${QA_BASE}/workspace/message/templates`, { timeout: 30_000 });
    await page.getByRole("navigation", { name: "문구 카테고리" }).getByRole("button", { name: "성적", exact: true }).click();
    await page.getByRole("button", { name: "새 문구", exact: true }).click();
    const creation = page.getByRole("dialog", { name: "문구 추가", exact: true });
    await creation.getByPlaceholder("예: 출석 안내, 시험 일정 공지").fill(templateName);
    const body = creation.getByRole("textbox", { name: "안내문" });
    await body.fill("학생 #{학생이름3} 점수 ");
    await body.press("Control+End");
    await creation.getByRole("button", { name: "시험 총점", exact: true }).click();
    await expect(body.locator('[data-message-variable="시험총점"]')).toHaveCount(1);
    await body.press("Control+z");
    await expect(body.locator('[data-message-variable="시험총점"]')).toHaveCount(0);
    await creation.getByRole("button", { name: "다시 실행", exact: true }).click();
    await expect(body.locator('[data-message-variable="시험총점"]')).toHaveCount(1);
    const creationResponse = page.waitForResponse((response) => response.request().method() === "POST"
      && new URL(response.url()).pathname.endsWith("/api/v1/messaging/templates/"));
    await creation.getByRole("button", { name: "저장", exact: true }).click();
    const savedResponse = await creationResponse;
    const saved = await savedResponse.json() as { id: number; body: string };
    if (Number.isInteger(saved.id) && saved.id > 0) created.messageTemplateId = saved.id;
    expect(savedResponse.status()).toBe(201);
    expect(saved.body).toBe("학생 #{학생이름3} 점수 #{시험총점}");
    await expect(creation).toBeHidden();
    // Crossing the admin layout breakpoint remounts the page; reopen the saved draft after resizing.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("navigation", { name: "문구 카테고리" }).getByRole("button", { name: "성적", exact: true }).click();
    await page.getByLabel("저장 문구 검색").fill(templateName);
    await page.getByRole("button", { name: "수정", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "문구 수정", exact: true });
    const editor = edit.getByRole("textbox", { name: "안내문" });
    await expect(editor.locator('[data-message-variable="학생이름3"]')).toHaveAttribute("contenteditable", "false");
    await expect(editor.locator('[data-message-variable="시험총점"]')).toHaveCount(1);
    await editor.click();
    await editor.press("Control+End");
    await page.keyboard.insertText(" 확인 완료");
    await assertNoHorizontalOverflow(page);
    await edit.getByRole("button", { name: "수정", exact: true }).click();
    await expect(edit).toBeHidden();
    const persisted = await expectApi<{ body: string }>(request, "GET", `/messaging/templates/${saved.id}/`, admin.access);
    expect(persisted.body).toBe("학생 #{학생이름3} 점수 #{시험총점} 확인 완료");

    await page.setViewportSize({ width: 1366, height: 900 });
    await gotoAndSettle(page, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`, { timeout: 30_000 });
    await page.getByRole("checkbox", { name: "전체 선택", exact: true }).check();
    await page.getByRole("button", { name: "수업결과 알림톡 발송", exact: true }).click();
    const send = page.getByRole("dialog", { name: "알림톡 발송" });
    await expect(send.getByText("출석·지각 1명", { exact: true })).toBeVisible();
    await expect(send.getByRole("checkbox", { name: "영상 학생에게 과제 안내도 보내기", exact: true })).not.toBeChecked();
    await expect(send.getByText("선택한 영상 학생 1명은 수업결과 발송에서 제외됩니다.", { exact: true })).toBeVisible();
    // This family fixture has parent phones only. Verify the normal authorized recipient journey.
    await send.getByRole("checkbox", { name: "학생", exact: true }).uncheck();
    await send.getByRole("checkbox", { name: "학부모", exact: true }).check();
    await send.getByRole("button", { name: "안내문 바꾸기", exact: true }).click();
    const picker = page.getByRole("dialog").filter({ has: page.locator(".tpl-picker__layout") });
    const savedCard = picker.locator(".tpl-picker__card").filter({ has: page.getByRole("button", { name: new RegExp(templateName) }) });
    await savedCard.getByRole("button", { name: "더보기", exact: true }).click();
    await savedCard.getByRole("button", { name: "이름 변경", exact: true }).click();
    const rename = savedCard.getByRole("form", { name: "안내문 이름 변경" });
    const renamedTemplateName = `${templateName} 이름수정`;
    await rename.getByRole("textbox", { name: "안내문 이름", exact: true }).fill(renamedTemplateName);
    const renameResponse = page.waitForResponse(response => response.request().method() === "PATCH"
      && new URL(response.url()).pathname.endsWith(`/messaging/templates/${saved.id}/`));
    await rename.getByRole("button", { name: "이름 저장", exact: true }).click();
    expect((await renameResponse).status()).toBe(200);
    await expect(rename).toBeHidden();
    const renamed = await expectApi<{ name: string; body: string }>(request, "GET", `/messaging/templates/${saved.id}/`, admin.access);
    expect(renamed.name).toBe(renamedTemplateName);
    expect(renamed.body).toBe(persisted.body);
    await picker.getByRole("button", { name: "닫기", exact: true }).last().click();
    await send.getByRole("button", { name: "안내문 바꾸기", exact: true }).click();
    await picker.getByRole("button", { name: new RegExp(renamedTemplateName) }).click();
    await expect(picker.getByLabel("선택할 안내문 내용"))
      .toContainText("학생 #{학생이름3} 점수 #{시험총점} 확인 완료");
    await expect(picker.getByLabel("카카오톡 실제 발송 미리보기")).toHaveCount(0);
    // Consume both promises immediately: a payload mismatch must fail explicitly,
    // rather than hiding behind an unhandled response-wait timeout.
    const [checkedResponse] = await Promise.all([
      page.waitForResponse((response) => {
        if (response.request().method() !== "POST"
          || !new URL(response.url()).pathname.endsWith("/api/v1/messaging/send/preflight/")) return false;
        const payload = response.request().postDataJSON() as { send_to?: string; template_id?: number };
        return payload.send_to === "parent" && payload.template_id === saved.id;
      }).then(response => {
        const payload = response.request().postDataJSON() as {
          raw_body?: string;
          student_ids?: number[];
          alimtalk_extra_vars_per_student?: Record<string, { _body_subst?: string }>;
        };
        expect(payload.student_ids).toEqual([student.id]);
        expect(Object.keys(payload.alimtalk_extra_vars_per_student ?? {})).toEqual([String(student.id)]);
        expect(payload.raw_body).toBe("학생 #{학생이름3} 점수 #{시험총점} 확인 완료");
        expect(payload.alimtalk_extra_vars_per_student?.[String(student.id)]?._body_subst)
          .toBe(`학생 ${student.name} 점수 60 확인 완료`);
        return response;
      }),
      (async () => {
        await picker.getByRole("button", { name: "이 안내문 적용", exact: true }).click();
        await expect(picker).toBeHidden();
        await expect(send.getByLabel("현재 학생의 실제 발송 문구"))
          .toContainText(`학생 ${student.name} 점수 60 확인 완료`);
      })(),
    ]);
    expect(checkedResponse.status()).toBe(200);
    const checked = await checkedResponse.json() as SendPreflightResponse;
    expect(checked).toMatchObject({
      ok: true,
      can_send: true,
      send_to: "parent",
      recipient: { selected: 1, resolved: 1, valid_phone: 1, unique_phone: 1, skipped_no_phone: 0, invalid_or_deleted: 0 },
      template: { ok: true, source: "unified", solapi_status: "APPROVED", template_type: "score" },
      blockers: [],
    });
    expect(checked.preview_recipients).toHaveLength(1);
    expect(checked.preview_recipients[0]).toMatchObject({ student_id: student.id, excluded: false });
    expect(checked.preview_recipients[0].full_message_body).toContain(`학생 ${student.name} 점수 60 확인 완료`);
    await expect(send.locator(".send-modal__send-btn")).toBeEnabled();
    const draft = send.getByRole("textbox", { name: "안내문", exact: true });
    const lessonBody = [
      "학생 #{학생이름3} 점수 #{시험총점} 확인 완료",
      "현재 수업 #{현재차시명} · 수업 날짜 #{현재차시날짜}",
      "다음 수업 #{다음차시명} · 수업 날짜 #{다음차시날짜}",
      "두 차시 뒤 수업 #{2차시후명} · 수업 날짜 #{2차시후날짜}",
      "발송 날짜 #{날짜}",
    ].join("\n");
    const lessonPreflight = page.waitForResponse(response => {
      if (response.request().method() !== "POST"
        || !new URL(response.url()).pathname.endsWith("/api/v1/messaging/send/preflight/")) return false;
      const payload = response.request().postDataJSON() as { session_id?: number; send_to?: string; raw_body?: string };
      return payload.session_id === created.sessionId && payload.send_to === "parent" && payload.raw_body === lessonBody;
    });
    await draft.fill(lessonBody);
    const lessonResponse = await lessonPreflight;
    expect(lessonResponse.status()).toBe(200);
    const resolvedLessons = await lessonResponse.json() as SendPreflightResponse;
    expect(resolvedLessons).toMatchObject({ ok: true, can_send: true, blockers: [] });
    const expectedLessonLines = [
      `현재 수업 ${currentLesson.title} · 수업 날짜 ${currentLesson.date}`,
      `다음 수업 ${futureLessons[0].title} · 수업 날짜 ${futureLessons[0].date}`,
      `두 차시 뒤 수업 ${futureLessons[1].title} · 수업 날짜 ${futureLessons[1].date}`,
    ];
    const recipient = resolvedLessons.preview_recipients.find(item => item.student_id === student.id);
    expect(recipient).toBeDefined();
    const actualMessage = send.getByLabel("현재 학생의 실제 발송 문구");
    for (const line of expectedLessonLines) {
      expect(recipient!.full_message_body).toContain(line);
      await expect(actualMessage).toContainText(line);
    }
    expect(recipient!.full_message_body).not.toMatch(/#\{(?:현재|다음|2차시후)/);
    await expect(send.locator(".send-modal__send-btn")).toBeEnabled();
    await actualMessage.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("message-real-lesson-dates-1366.png"), animations: "disabled" });
    await draft.fill("학생 #{학생이름3} 점수 #{시험총점} 확인 완료 · #{99차시후명}");
    await expect(send.getByText(/99차시 뒤 수업이 없습니다/).first()).toBeVisible();
    await expect(send.locator(".send-modal__send-btn")).toBeDisabled();
    await expect(draft).toContainText("#{99차시후명}");
    await draft.fill("학생 #{학생이름3} 점수 #{시험총점} 확인 완료");
    await expect(send.locator(".send-modal__send-btn")).toBeEnabled();
    // A second staff editing session saves the same owned synthetic template.
    // No external messages or production rows participate in this conflict.
    const beforeConcurrent = await expectApi<{ updated_at: string }>(request, "GET", `/messaging/templates/${saved.id}/`, admin.access);
    const concurrentBody = "학생 #{학생이름3} 점수 #{시험총점} 확인 완료 · 다음 수업 안내도 확인해 주세요.";
    const concurrent = await expectApi<{ updated_at: string }>(request, "PATCH", `/messaging/templates/${saved.id}/`, admin.access, {
      body: concurrentBody, expected_updated_at: beforeConcurrent.updated_at,
    });
    const draftBody = "학생 #{학생이름3} 점수 #{시험총점} 확인 완료 · 과제도 함께 확인해 주세요.";
    await draft.fill(draftBody);
    const [conflictResponse] = await Promise.all([
      page.waitForResponse(response => response.request().method() === "PATCH"
        && new URL(response.url()).pathname.endsWith(`/api/v1/messaging/templates/${saved.id}/`)),
      send.getByRole("button", { name: "변경 내용 저장", exact: true }).click(),
    ]);
    expect(conflictResponse.status()).toBe(409);
    expect(conflictResponse.request().postDataJSON().expected_updated_at).toBe(beforeConcurrent.updated_at);
    const conflict = send.getByRole("region", { name: "문구 수정 충돌" });
    await expect(conflict).toContainText(concurrentBody);
    await expect(draft).toContainText(draftBody);
    const unchanged = await expectApi<{ body: string; updated_at: string }>(request, "GET", `/messaging/templates/${saved.id}/`, admin.access);
    expect(unchanged).toMatchObject({ body: concurrentBody, updated_at: concurrent.updated_at });
    const combinedBody = `${concurrentBody}\n과제도 함께 확인해 주세요.`;
    await draft.fill(combinedBody);
    await send.getByRole("button", { name: "변경 내용 저장", exact: true }).click();
    const [combinedResponse] = await Promise.all([
      page.waitForResponse(response => response.request().method() === "PATCH"
        && new URL(response.url()).pathname.endsWith(`/api/v1/messaging/templates/${saved.id}/`)),
      page.getByRole("alertdialog", { name: "현재 초안으로 저장할까요?" })
        .getByRole("button", { name: "이 초안 저장", exact: true }).click(),
    ]);
    expect(combinedResponse.status()).toBe(200);
    expect(combinedResponse.request().postDataJSON().expected_updated_at).toBe(concurrent.updated_at);
    await expect(conflict).toBeHidden();
    const combinedReadback = await expectApi<{ body: string }>(request, "GET", `/messaging/templates/${saved.id}/`, admin.access);
    expect(combinedReadback.body).toBe(combinedBody);
    const defaultResponse = page.waitForResponse(response => response.request().method() === "POST"
      && new URL(response.url()).pathname.endsWith(`/api/v1/messaging/templates/${saved.id}/set-default/`));
    await send.getByRole("button", { name: "성적 안내 기본으로 지정", exact: true }).click();
    const defaultSaved = await defaultResponse;
    expect(defaultSaved.status()).toBe(200);
    expect(await defaultSaved.json()).toMatchObject({ id: saved.id, is_user_default: true });
    const defaultRead = await expectApi<{ is_user_default: boolean }>(request, "GET", `/messaging/templates/${saved.id}/`, admin.access);
    expect(defaultRead.is_user_default).toBe(true);
    await page.reload();
    await page.getByRole("checkbox", { name: `${student.name} 선택`, exact: true }).check();
    // The modal selects the default from its own live list. Update that
    // template through a separate request after the editor has loaded it.
    const [modalTemplates] = await Promise.all([
      page.waitForResponse(response => response.request().method() === "GET"
        && new URL(response.url()).pathname.endsWith("/api/v1/messaging/templates/")
        && !new URL(response.url()).searchParams.has("category")),
      page.getByRole("button", { name: "수업결과 알림톡 발송", exact: true }).click(),
    ]);
    expect(modalTemplates.status()).toBe(200);
    const openedTemplates = await modalTemplates.json() as Array<{
      id: number; body: string; updated_at: string; is_user_default: boolean;
    }>;
    const openedDefault = openedTemplates.find(item => item.id === saved.id)!;
    expect(openedDefault).toMatchObject({ body: combinedBody, updated_at: expect.any(String), is_user_default: true });
    await expect(send.locator(".send-modal__tpl-bar-name")).toHaveText(renamedTemplateName);
    const entryDraft = send.getByRole("textbox", { name: "안내문", exact: true });
    await expect(entryDraft).toContainText("과제도 함께 확인해 주세요.");
    const entryRaceBody = `${combinedBody}\n다른 직원이 보완한 안내`;
    const newerDefault = await expectApi<{ updated_at: string }>(request, "PATCH", `/messaging/templates/${saved.id}/`, admin.access, {
      body: entryRaceBody, expected_updated_at: openedDefault.updated_at,
    });
    expect(newerDefault.updated_at).not.toBe(openedDefault.updated_at);
    const entryDraftBody = `${combinedBody}\n처음 불러온 본문으로 작성한 초안`;
    await entryDraft.fill(entryDraftBody);
    const [entryConflictResponse] = await Promise.all([
      page.waitForResponse(response => response.request().method() === "PATCH"
        && new URL(response.url()).pathname.endsWith(`/api/v1/messaging/templates/${saved.id}/`)),
      send.getByRole("button", { name: "변경 내용 저장", exact: true }).click(),
    ]);
    expect(entryConflictResponse.status()).toBe(409);
    expect(entryConflictResponse.request().postDataJSON().expected_updated_at).toBe(openedDefault.updated_at);
    const entryConflict = send.getByRole("region", { name: "문구 수정 충돌" });
    await expect(entryConflict).toContainText(entryRaceBody);
    await expect(entryDraft).toContainText("처음 불러온 본문으로 작성한 초안");
    const retained = await expectApi<{ body: string; updated_at: string }>(request, "GET", `/messaging/templates/${saved.id}/`, admin.access);
    expect(retained).toMatchObject({ body: entryRaceBody, updated_at: newerDefault.updated_at });
    // Restore this owned fixture before the default reload and lost-ack checks.
    await entryDraft.fill(combinedBody);
    await send.getByRole("button", { name: "변경 내용 저장", exact: true }).click();
    const [restoredResponse] = await Promise.all([
      page.waitForResponse(response => response.request().method() === "PATCH"
        && new URL(response.url()).pathname.endsWith(`/api/v1/messaging/templates/${saved.id}/`)),
      page.getByRole("alertdialog", { name: "현재 초안으로 저장할까요?" })
        .getByRole("button", { name: "이 초안 저장", exact: true }).click(),
    ]);
    expect(restoredResponse.status()).toBe(200);
    expect(restoredResponse.request().postDataJSON().expected_updated_at).toBe(newerDefault.updated_at);
    await expect(entryConflict).toBeHidden();
    expect((await expectApi<{ body: string }>(request, "GET", `/messaging/templates/${saved.id}/`, admin.access)).body).toBe(combinedBody);
    // The conflict exercise used fill(), which leaves raw variable text in the
    // current editor. Re-enter from persisted data before checking restored blocks.
    await page.reload();
    await page.getByRole("checkbox", { name: `${student.name} 선택`, exact: true }).check();
    await page.getByRole("button", { name: "수업결과 알림톡 발송", exact: true }).click();
    const restoredDraft = send.getByRole("textbox", { name: "안내문", exact: true });
    // Reopening restores the template; recipient choices start fresh for this send.
    await send.getByRole("checkbox", { name: "학생", exact: true }).uncheck();
    await send.getByRole("checkbox", { name: "학부모", exact: true }).check();
    await expect(restoredDraft).toContainText("확인 완료");
    await expect(restoredDraft).toContainText("다음 수업 안내도 확인해 주세요.");
    await expect(restoredDraft).toContainText("과제도 함께 확인해 주세요.");
    await expect(restoredDraft.locator('[data-message-variable="시험총점"]')).toHaveCount(1);
    await expect(restoredDraft.locator('[data-message-variable="학생이름3"]')).toHaveCount(1);
    await expect(send.getByLabel("현재 학생의 실제 발송 문구"))
      .toContainText(`학생 ${student.name} 점수 60 확인 완료`);
    await expect(send.locator(".send-modal__send-btn")).toBeEnabled();
    await expect(send).toContainText(templateName);
    await assertNoHorizontalOverflow(page);

    // Forward each UI POST through the same guarded, isolated real API, then
    // lose only its first acknowledgement. No response body is mocked.
    const retryName = `${templateName}-retry`;
    const createRequests: Array<Record<string, unknown>> = [];
    const createStatuses: number[] = [];
    await page.route("**/api/v1/messaging/templates/", async route => {
      if (route.request().method() !== "POST") return route.fallback();
      const payload = route.request().postDataJSON() as Record<string, unknown>;
      if (payload.name !== retryName) return route.fallback();
      createRequests.push(payload);
      const result = await api<{ id?: number }>(request, "POST", "/messaging/templates/", admin.access, payload);
      createStatuses.push(result.status);
      if (Number.isInteger(result.body?.id) && result.body.id! > 0
        && !created.messageTemplateRetryIds.includes(result.body.id!)) created.messageTemplateRetryIds.push(result.body.id!);
      if (createRequests.length === 1) return route.abort("aborted");
      return route.fulfill({ status: result.status, json: result.body });
    });
    await send.getByRole("button", { name: "성적 안내문 저장", exact: true }).click();
    await send.getByPlaceholder("예: 출결 알림, 성적표 안내").fill(retryName);
    await send.getByRole("checkbox", { name: "성적 안내 기본으로 지정 · 이 학원 직원 공통", exact: true }).check();
    await send.getByRole("button", { name: "저장", exact: true }).click();
    await expect(send.getByRole("button", { name: "저장 확인·재시도", exact: true })).toBeVisible();
    expect(createStatuses).toEqual([201]);
    await expect(restoredDraft).toHaveAttribute("contenteditable", "false");
    await send.getByRole("button", { name: "저장 확인·재시도", exact: true }).click();
    await expect(send.locator(".send-modal__tpl-bar-name")).toHaveText(retryName);
    expect(createStatuses).toEqual([201, 200]);
    expect(createRequests).toHaveLength(2);
    expect(createRequests[0].client_request_id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(createRequests[1]).toEqual(createRequests[0]);
    const retryRows = await expectApi<Array<{ id: number; name: string; body: string; is_user_default: boolean }>>(request, "GET", "/messaging/templates/?category=grades", admin.access);
    expect(retryRows.filter(row => row.name === retryName)).toEqual([
      expect.objectContaining({ id: created.messageTemplateRetryIds[0], body: combinedBody, is_user_default: true }),
    ]);
    expect(created.messageTemplateRetryIds).toHaveLength(1);
    await page.reload();
    await page.getByRole("checkbox", { name: `${student.name} 선택`, exact: true }).check();
    await page.getByRole("button", { name: "수업결과 알림톡 발송", exact: true }).click();
    await expect(send.locator(".send-modal__tpl-bar-name")).toHaveText(retryName);
    await expect(restoredDraft).toContainText("다음 수업 안내도 확인해 주세요.");
    await expect(restoredDraft).toContainText("과제도 함께 확인해 주세요.");
    boundary.assertClean();
    guards.assertZeroDefects();
  }, async () => {
    if (previousDefaultId) {
      const previousState = await expectApi<{ is_user_default: boolean }>(request, "GET", `/messaging/templates/${previousDefaultId}/`, admin.access);
      if (!previousState.is_user_default) await expectApi(request, "POST", `/messaging/templates/${previousDefaultId}/set-default/`, admin.access, {});
    }
    if (created.messageTemplateId) {
      const id = created.messageTemplateId;
      await expectApi(request, "DELETE", `/messaging/templates/${id}/`, admin.access, undefined, [204]);
      const residue = await api(request, "GET", `/messaging/templates/${id}/`, admin.access);
      expect(residue.status).toBe(404);
      created.messageTemplateId = undefined;
    }
    for (const id of created.messageTemplateRetryIds) {
      await expectApi(request, "DELETE", `/messaging/templates/${id}/`, admin.access, undefined, [204]);
      expect((await api(request, "GET", `/messaging/templates/${id}/`, admin.access)).status).toBe(404);
    }
    created.messageTemplateRetryIds = [];
  });
}


/** Same owned scenario and cascade cleanup; never calls the external send endpoint. */
async function verifyAssessmentFeedback(parentPage: Page, request: APIRequestContext, admin: QaTokens,
  student: QaStudent, peer: QaStudent, studentTokens: QaTokens, parentTokens: QaTokens, testInfo: TestInfo): Promise<void> {
  const context = await parentPage.context().browser()!.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: "block" });
  const page = await context.newPage();
  const boundary = await installQaStudentParentBoundary(page, request);
  const guards = attachStrictBrowserGuards(page);
  const commentsPath = `/results/admin/sessions/${created.sessionId}/exam/${created.examId}/parent-comments/`;
  const configPath = `/results/admin/sessions/${created.sessionId}/total-config/`;
  await withOwnedScoreLeaseCleanup(context, request, { sessionId: created.sessionId!, actorAccess: admin.access }, async () => {
    created.otherFamily = await createQaFamily(request, admin.access, "assessment-other-family", 1);
    const otherParent = await loginApi(request, created.otherFamily.parentPhone, created.otherFamily.parentPassword);
    const privateMemos = {
      attendance: `QA 출결 전용 메모 ${runStamp}`,
      student: `QA 학생 내부 메모 ${runStamp}`,
    };
    const attendance = await expectApi<Array<{ id: number }>>(request, "POST", "/lectures/attendance/bulk_create/", admin.access,
      { session: created.sessionId, students: [student.id] }, [201]);
    expect(attendance).toHaveLength(1);
    created.attendanceIds.push(attendance[0].id);
    const memoRecords = [
      { path: `/lectures/attendance/${attendance[0].id}/`, field: "memo", value: privateMemos.attendance },
      { path: `/students/${student.id}/`, field: "memo", value: privateMemos.student },
    ];
    for (const record of memoRecords) {
      await expectApi(request, "PATCH", record.path, admin.access, { [record.field]: record.value });
      const persisted = await expectApi<Record<string, unknown>>(request, "GET", record.path, admin.access);
      expect(persisted[record.field]).toBe(record.value);
    }
    await seedBrowserAuth(page, admin);
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await gotoAndSettle(page, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/scores`, { timeout: 30_000 });
      await acknowledgeInitialAccountPromptsIfVisible(page);
      await page.getByRole("button", { name: "시험 총점 합산 설정", exact: true }).click();
      const totals = page.getByRole("dialog", { name: "합산 설정", exact: true });
      await totals.getByRole("checkbox", { name: `${examTitle} 합산에 포함`, exact: true }).uncheck();
      await totals.getByTitle("최소화", { exact: true }).click();
      const search = page.getByRole("searchbox", { name: "학생 이름 검색" });
      await search.fill(`검색결과없는합산학생-${runStamp}`);
      const restoreTotals = page.locator(".modal-taskbar__tab-restore").filter({ hasText: "합산 설정" });
      await expect(restoreTotals).toBeVisible();
      await restoreTotals.click();
      await expect(totals.getByRole("group", { name: "시험 총점 · 0개 합산", exact: true })).toBeVisible();
      await totals.getByTitle("최소화", { exact: true }).click();
      await search.fill("");
      await page.getByRole("tab", { name: "출결", exact: true }).click();
      await expect(page).toHaveURL(/\/attendance$/);
      // A URL change precedes the React route commit. Prove that the editor
      // actually unmounted before testing recovery from its scoped memory.
      await expect(page.getByRole("tab", { name: "출결", exact: true })).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("button", { name: "시험 총점 합산 설정", exact: true })).toHaveCount(0);
      await page.goBack();
      await expect(page).toHaveURL(/\/scores$/);
      await expect(page.getByRole("tab", { name: "성적", exact: true })).toHaveAttribute("aria-selected", "true");
      await page.getByRole("button", { name: "시험 총점 합산 설정", exact: true }).click();
      await expect(totals.getByRole("group", { name: "시험 총점 · 0개 합산", exact: true })).toBeVisible();
      await totals.getByRole("button", { name: "합산 설정 저장", exact: true }).click();
      await expect(totals).toBeHidden();
      const excluded = await expectApi<{ version: number; exam_ids: number[] }>(request, "GET", configPath, admin.access);
      expect(excluded.exam_ids).toEqual([]);
      await page.reload();
      await page.getByRole("button", { name: "시험 총점 합산 설정", exact: true }).click();
      await totals.getByRole("checkbox", { name: `${examTitle} 합산에 포함`, exact: true }).check();
      await totals.getByRole("button", { name: "합산 설정 저장", exact: true }).click();
      await expect(totals).toBeHidden();
      const restored = await expectApi<{ version: number; exam_ids: number[] }>(request, "GET", configPath, admin.access);
      expect(restored.exam_ids).toEqual([created.examId]);
      expect(restored.version).toBe(excluded.version + 1);
      await page.getByRole("button", { name: `${examTitle} 작업 선택`, exact: true }).click();
      await page.getByRole("menuitem", { name: /학부모 코멘트/ }).click();
      const comment = page.getByRole("dialog", { name: "학부모 코멘트", exact: true });
      const text = `QA 관찰 ${width}: 계산 과정을 차근차근 설명해 주세요.`;
      await comment.getByLabel(student.name, { exact: true }).fill(text);
      await comment.locator(".parent-comment-row").filter({ has: page.getByLabel(student.name, { exact: true }) }).getByRole("button", { name: "학부모에게 공개", exact: true }).click();
      await expect(comment.getByText("학부모에게 공개했습니다.", { exact: true })).toBeVisible();
      const staffRead = await expectApi<{ items: Array<{ enrollment_id: number; text: string }> }>(request, "GET", commentsPath, admin.access);
      expect(staffRead.items.find(row => row.enrollment_id === created.primaryEnrollmentId)?.text).toBe(text);
      await page.reload();
      await page.getByRole("button", { name: `${examTitle} 작업 선택`, exact: true }).click();
      await page.getByRole("menuitem", { name: /학부모 코멘트/ }).click();
      await expect(comment.getByLabel(student.name, { exact: true })).toHaveValue(text);
      await parentPage.setViewportSize({ width, height: 900 });
      await gotoAndSettle(parentPage, `${QA_BASE}/student/grades`, { timeout: 30_000 });
      await expect(parentPage.getByRole("link").filter({ hasText: examTitle }).first().locator("..").locator('aside[aria-label="학부모 코멘트"]')).toContainText(text);
      await reloadStudentApp(parentPage);
      await expect(parentPage.getByText(text, { exact: true })).toBeVisible();
      for (const child of [student, peer]) {
        const response = await request.get(`${QA_API}/api/v1/results/parent/assessment-comments/`, { headers: { Authorization: `Bearer ${parentTokens.access}`, "X-Tenant-Code": QA_TENANT, "X-Student-Id": String(child.id) } });
        expect(response.status()).toBe(200);
        const result = await response.json() as { items: Array<{ text: string; assessment_id: number; session_id: number }> };
        for (const memo of Object.values(privateMemos)) expect(JSON.stringify(result)).not.toContain(memo);
        if (child.id === student.id) expect(result.items).toEqual(expect.arrayContaining([expect.objectContaining({ text, assessment_id: created.examId, session_id: created.sessionId })]));
        else expect(result.items.some(item => item.text === text)).toBe(false);
      }
      const parentGrades = await request.get(`${QA_API}/api/v1/student/grades/`, {
        headers: { Authorization: `Bearer ${parentTokens.access}`, "X-Tenant-Code": QA_TENANT, "X-Student-Id": String(student.id) },
      });
      expect(parentGrades.status()).toBe(200);
      const parentGradeBody = JSON.stringify(await parentGrades.json());
      for (const memo of Object.values(privateMemos)) {
        expect(parentGradeBody).not.toContain(memo);
        await expect(parentPage.locator("body")).not.toContainText(memo);
      }
      for (const path of ["/results/parent/assessment-comments/", "/student/grades/"]) {
        const forbidden = await request.get(`${QA_API}/api/v1${path}`, {
          headers: { Authorization: `Bearer ${otherParent.access}`, "X-Tenant-Code": QA_TENANT, "X-Student-Id": String(student.id) },
        });
        expect(forbidden.status(), `other family cannot select this student: ${path}`).toBe(403);
        expect(JSON.stringify(await forbidden.json())).not.toContain(text);
        const ownChild = await request.get(`${QA_API}/api/v1${path}`, {
          headers: { Authorization: `Bearer ${otherParent.access}`, "X-Tenant-Code": QA_TENANT, "X-Student-Id": String(created.otherFamily.students[0].id) },
        });
        expect(ownChild.status()).toBe(200);
        const ownChildBody = JSON.stringify(await ownChild.json());
        expect(ownChildBody).not.toContain(text);
        for (const memo of Object.values(privateMemos)) expect(ownChildBody).not.toContain(memo);
      }
      await assertNoHorizontalOverflow(page);
      await assertNoHorizontalOverflow(parentPage);
      await page.screenshot({ path: testInfo.outputPath(`real-assessment-staff-${width}.png`), fullPage: true });
      await parentPage.screenshot({ path: testInfo.outputPath(`real-assessment-parent-${width}.png`), fullPage: true });
    }
    const denied = await request.get(`${QA_API}/api/v1/results/parent/assessment-comments/`, { headers: { Authorization: `Bearer ${studentTokens.access}`, "X-Tenant-Code": QA_TENANT } });
    expect(denied.status()).toBe(403);
    const studentGrades = await expectApi<MyGradesSummary>(request, "GET", "/student/grades/", studentTokens.access);
    expect(JSON.stringify(studentGrades)).not.toContain("QA 관찰");
    for (const memo of Object.values(privateMemos)) expect(JSON.stringify(studentGrades)).not.toContain(memo);
    const studentContext = await parentPage.context().browser()!.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
    try {
      const studentPage = await studentContext.newPage();
      const studentBoundary = await installQaStudentParentBoundary(studentPage, request);
      const studentGuards = attachStrictBrowserGuards(studentPage);
      const commentRequests: string[] = [];
      studentPage.on("request", entry => { if (new URL(entry.url()).pathname.endsWith("/results/parent/assessment-comments/")) commentRequests.push(entry.url()); });
      await seedBrowserAuth(studentPage, studentTokens);
      await gotoAndSettle(studentPage, `${QA_BASE}/student/grades`, { timeout: 30_000 });
      await expect(studentPage.getByRole("link").filter({ hasText: examTitle }).first()).toBeVisible();
      await reloadStudentApp(studentPage);
      await expect(studentPage.locator('aside[aria-label="학부모 코멘트"]')).toHaveCount(0);
      expect(commentRequests).toEqual([]);
      await studentPage.screenshot({ path: testInfo.outputPath("real-assessment-student-390.png"), fullPage: true });
      studentBoundary.assertClean(); studentGuards.assertZeroDefects();
    } finally { await studentContext.close(); }
    boundary.assertClean(); guards.assertZeroDefects();
  });
}
