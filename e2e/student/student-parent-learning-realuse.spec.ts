/**
 * Lecture, attendance, video-progress, and materials projection for a student
 * and the same child's parent. All records are synthetic and tenant-local.
 */
import { writeFile } from "node:fs/promises";
import { expect, test } from "../fixtures/strictTest";
import type { RegistrationDelivery, RegistrationReceipt } from "../../src/shared/api/contracts/registrationNotices";
import type { APIRequestContext, Locator, Page, TestInfo } from "@playwright/test";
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
  seedBrowserAuth,
  selectParentStudentThroughUi,
  STUDENT_PARENT_REALUSE_ENABLED,
  type QaFamily,
} from "../helpers/qaStudentParentScenario";
import { attachStrictBrowserGuards } from "../helpers/strictBrowser";
import { acknowledgeFirstLoginGuideIfVisible } from "../helpers/firstLoginGuide";
import { gotoAndSettle } from "../helpers/wait";
import { emitLearningFlowFailure, verifyAttendanceExcel, type LearningFlowPhase } from "../helpers/attendanceExcelRealuse";
import { verifyStudentLearningSummary } from "../helpers/studentLearningSummary";
import { guardUnmockedYouTubeRequests, installYouTubeSdkFixture } from "../helpers/youtubeSdkFixture";
import { cleanupExcelEnrollment, verifyExcelEnrollment, type ExcelEnrollmentState } from "./excelEnrollmentRealuse";
import { verifyFirstLessonRecovery } from "./firstLessonRecoveryRealuse";
import { verifyWithdrawnSessionVideos, type SessionVideoFixture } from "./withdrawnSessionVideosRealuse";

test.setTimeout(300_000);
test.use({ serviceWorkers: "block", screenshot: "off", trace: "off", video: "off" });

type CreatedState = {
  family: QaFamily | null;
  adminAccess: string;
  lectureId?: number;
  sessionId?: number;
  enrollmentIds: number[];
  sessionEnrollmentIds: number[];
  attendanceIds: number[];
  videoId?: number;
  additionalSessions: SessionVideoFixture[];
  materialId?: number;
  excel: ExcelEnrollmentState;
};

async function verifyTeacherSessionRestoreUndo(
  teacherPage: Page, request: APIRequestContext, access: string, studentName: string,
): Promise<void> {
  const rowPath = `/lectures/attendance/${created.attendanceIds[0]}/`;
  const select = async (label: string) => {
    await teacherPage.getByText(studentName, { exact: true }).click();
    await teacherPage.getByRole("dialog", { name: "출석 상태", exact: true })
      .getByRole("button", { name: label, exact: true }).click();
  };
  const confirm = async (label: string, expected: Record<string, unknown>) => {
    const [saved] = await Promise.all([
      teacherPage.waitForResponse(response => response.request().method() === "PATCH"
        && new URL(response.url()).pathname === `/api/v1${rowPath}`),
      teacherPage.getByRole("button", { name: label, exact: true }).click(),
    ]);
    expect(saved.status()).toBe(200);
    expect(saved.request().postDataJSON()).toEqual(expected);
  };
  const withdraw = { status: "SECESSION", confirm_secession: true, secession_scope: "session" };
  await select("퇴원");
  await confirm("이 차시만 퇴원", withdraw);
  await expect(teacherPage.getByText("기타 1", { exact: true })).toBeVisible();
  await select("영상");
  await confirm("복구하고 영상 저장", { status: "ONLINE", restore_scope: "session" });
  await teacherPage.getByRole("button", { name: "되돌리기", exact: true }).click();
  await expect(teacherPage.getByRole("button", { name: "강의 전체 퇴원", exact: true })).toHaveCount(0);
  await confirm("이 차시만 퇴원", withdraw);
  await teacherPage.reload();
  await expect(teacherPage.getByText("기타 1", { exact: true })).toBeVisible();
  expect(await expectApi(request, "GET", rowPath, access)).toMatchObject({
    id: created.attendanceIds[0], status: "SECESSION", enrollment_status: "ACTIVE",
  });
  await select("현장");
  await confirm("복구하고 현장 저장", { status: "PRESENT", restore_scope: "session" });
  const members = await expectApi<Array<{ id: number; enrollment: number }>>(request, "GET",
    `/enrollments/session-enrollments/?session=${created.sessionId}`, access);
  expect(members.map(row => row.enrollment).sort()).toEqual([...created.enrollmentIds].sort());
  created.sessionEnrollmentIds = members.map(row => row.id);
}

const created: CreatedState = {
  family: null,
  adminAccess: "",
  enrollmentIds: [],
  sessionEnrollmentIds: [],
  attendanceIds: [],
  additionalSessions: [],
  excel: { sessionIds: [] },
};

const runStamp = Date.now();
const todayKst = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
const lectureTitle = `QA 학습 projection ${runStamp}`;
const sessionTitle = `QA 학습 1차시 ${runStamp}`;
const videoTitle = `QA 학습 영상 ${runStamp}`;
const materialTitle = `QA 학습 자료 ${runStamp}`;
const materialBody = `qa-* 학생/학부모 자료 본문 ${runStamp}`;

async function verifyBrandHomeFromAttendance(page: Page, attendance: string, childName?: string) {
  const previous = page.url();
  const record = page.getByRole("link").filter({ hasText: lectureTitle }).first();
  const publicResources = `${QA_BASE}/landing/resources`;
  const publicHeading = page.getByRole("heading", { level: 1, name: "게시판", exact: true });
  const publicBrand = page.locator("header").getByRole("link", { name: /게시판$/ });
  const scope = { origin: new URL(QA_BASE).origin, tenant: QA_TENANT };

  // The release bundle runs on loopback. Mirror its UI-login tenant into the public site's hostname override.
  const tenantBound = await page.evaluate(({ origin, tenant }) => {
    if (location.origin !== origin || sessionStorage.getItem("tenantCode") !== tenant) return false;
    const existing = localStorage.getItem("tenant_code");
    if (existing !== null && existing !== tenant) return false;
    localStorage.setItem("tenant_code", tenant);
    return true;
  }, scope);
  async function recordPublicHomeFailure(error: unknown): Promise<never> {
    try {
      const observation = await page.evaluate(({ origin, tenant }) => {
        const routes: Record<string, string> = {
          "/landing/resources": "public-board", "/promo": "promo", "/": "root",
          "/student": "student", "/student/dashboard": "student-home", "/student/attendance": "attendance",
        };
        return {
          route: location.origin === origin ? routes[location.pathname] ?? "other" : "other-origin",
          publicTenantMatches: localStorage.getItem("tenant_code") === tenant,
          sessionTenantMatches: sessionStorage.getItem("tenantCode") === tenant,
        };
      }, scope);
      await writeFile(test.info().outputPath("public-home-routing.json"), JSON.stringify(observation));
    } catch {
      // Keep the original assertion if the page or test output is already unavailable.
    }
    throw error;
  }
  if (!tenantBound) {
    await recordPublicHomeFailure(new Error("Public site and UI login must use the same isolated tenant"));
  }

  async function expectFamilyHome() {
    await expect(page).toHaveURL(`${QA_BASE}/student/dashboard`);
    await expect(page.getByRole("region", { name: childName ? "우리 아이 요약" : "오늘 할 일", exact: true })).toBeVisible();
    if (childName) {
      await expect(page.getByRole("tab", { name: childName, exact: true })).toHaveAttribute("aria-selected", "true");
    }
  }

  for (const width of [1366, 390]) {
    await test.step(`${childName ? "학부모" : "학생"} ${width}px 로고 홈과 이전 출결 복원`, async () => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      const home = page.getByTestId("stu-topbar-brand-home");
      await expect(home).toHaveAccessibleName(/.+ 홈$/);
      await home.click();
      await expectFamilyHome();
      await page.goBack();
      await expect(page).toHaveURL(previous);
      await expect(record).toContainText(attendance);
    });
    await test.step(`${childName ? "학부모" : "학생"} ${width}px 공개 게시판 로고에서 역할 홈과 원래 명단으로 복귀`, async () => {
      await gotoAndSettle(page, publicResources);
      await expect(page).toHaveURL(publicResources);
      await expect(publicHeading).toBeVisible();
      await expect(publicBrand).toHaveAttribute("href", "/");
      if (width === 1366) {
        await publicBrand.focus();
        await expect(publicBrand).toBeFocused();
        await page.keyboard.press("Enter");
      } else {
        await publicBrand.click();
      }
      await expectFamilyHome();
      await page.goBack();
      await expect(page).toHaveURL(publicResources);
      await expect(publicHeading).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(previous);
      await expect(record).toContainText(attendance);
    }).catch(recordPublicHomeFailure);
  }
}

async function selectedGet<T>(
  request: APIRequestContext,
  token: string,
  path: string,
  selectedStudentId: number,
): Promise<T> {
  const response = await request.get(`${QA_API}/api/v1${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Tenant-Code": QA_TENANT,
      "X-Student-Id": String(selectedStudentId),
    },
    timeout: 60_000,
  });
  expect(response.status(), `selected child GET ${path}`).toBe(200);
  return await response.json() as T;
}

async function selectedPost<T>(
  request: APIRequestContext,
  token: string,
  path: string,
  selectedStudentId: number,
  data: Record<string, unknown>,
): Promise<T> {
  const response = await request.post(`${QA_API}/api/v1${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Tenant-Code": QA_TENANT,
      "X-Student-Id": String(selectedStudentId),
    },
    data,
    timeout: 60_000,
  });
  expect([200, 201], `selected child POST ${path}`).toContain(response.status());
  return await response.json() as T;
}

async function cleanup(request: APIRequestContext): Promise<void> {
  if (!created.adminAccess) return;
  const failures: string[] = [];
  try { await cleanupExcelEnrollment(request, created.adminAccess, created.excel); }
  catch (error) { failures.push(`Excel enrollment cleanup: ${String(error)}`); }
  const remove = async (method: string, path: string, accepted = [200, 202, 204, 404]) => {
    try {
      const result = await api(request, method, path, created.adminAccess);
      if (!accepted.includes(result.status)) failures.push(`${method} ${path} -> ${result.status}`);
    } catch (error) {
      failures.push(`${method} ${path} -> ${String(error)}`);
    }
  };

  if (created.materialId) await remove("DELETE", `/community/posts/${created.materialId}/`);
  if (created.videoId) await remove("DELETE", `/media/videos/${created.videoId}/`);
  for (const { videoId } of created.additionalSessions) {
    if (videoId) await remove("DELETE", `/media/videos/${videoId}/`);
  }
  for (const id of created.attendanceIds) await remove("DELETE", `/lectures/attendance/${id}/`);
  for (const id of new Set(created.sessionEnrollmentIds)) {
    await remove("DELETE", `/enrollments/session-enrollments/${id}/`);
  }
  for (const id of created.enrollmentIds) await remove("DELETE", `/enrollments/${id}/`);
  // Video deletion is intentionally soft so learning history remains protected.
  // The fixed isolated-tenant cleanup removes those protected ancestors and proves zero residue.
  if (!created.videoId && created.sessionId) {
    await remove("DELETE", `/lectures/sessions/${created.sessionId}/`);
  }
  for (const { sessionId, videoId } of created.additionalSessions) {
    if (!videoId) await remove("DELETE", `/lectures/sessions/${sessionId}/`);
  }
  if (!created.videoId && created.lectureId) {
    await remove("DELETE", `/lectures/lectures/${created.lectureId}/`);
  }
  await cleanupQaFamily(request, created.adminAccess, created.family);

  for (const [label, path] of [
    ...(created.materialId ? [[`material ${created.materialId}`, `/community/posts/${created.materialId}/`] as const] : []),
    ...(created.videoId ? [[`video ${created.videoId}`, `/media/videos/${created.videoId}/`] as const] : []),
    ...created.additionalSessions.map(({ sessionId, videoId }) => videoId
      ? [`video ${videoId}`, `/media/videos/${videoId}/`] as const
      : [`session ${sessionId}`, `/lectures/sessions/${sessionId}/`] as const),
    ...(!created.videoId && created.sessionId ? [[`session ${created.sessionId}`, `/lectures/sessions/${created.sessionId}/`] as const] : []),
    ...(!created.videoId && created.lectureId ? [[`lecture ${created.lectureId}`, `/lectures/lectures/${created.lectureId}/`] as const] : []),
  ]) {
    const residue = await api(request, "GET", path, created.adminAccess);
    if (residue.status !== 404) failures.push(`verify ${label} absent -> ${residue.status}`);
  }
  if (failures.length) throw new Error(`student/parent learning cleanup failed:\n${failures.join("\n")}`);
}

async function verifyLectureMemo(page: Page, request: APIRequestContext, access: string, family: QaFamily) {
  const [id, otherId] = created.enrollmentIds;
  type Memo = { lecture_memo: string; lecture_memo_updated_at: string };
  const read = (enrollmentId: number) => expectApi<Memo>(
    request, "GET", `/enrollments/${enrollmentId}/`, access,
  );
  const readCommon = () => expectApi<{ memo: string }>(request, "GET", `/students/${family.students[0].id}/`, access);
  const original = await read(id);
  const other = await read(otherId);
  const common = (await readCommon()).memo;
  const editor = page.getByRole("dialog", { name: `${family.students[0].name} 강의 메모`, exact: true });
  const openEditor = () => page.getByRole("button", { name: `${family.students[0].name} 강의 메모` }).click();
  try {
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await openEditor();
      const body = `QA ${width}px 강의 메모\n\n다음 수업에 자료를 준비합니다.`;
      await editor.getByRole("textbox", { name: "강의 메모", exact: true }).fill(body);
      const saved = page.waitForResponse(response => response.request().method() === "PATCH"
        && new URL(response.url()).pathname === `/api/v1/enrollments/${id}/lecture-memo/`);
      await editor.getByRole("button", { name: "저장", exact: true }).click();
      const response = await saved;
      expect(response.status()).toBe(200);
      const result = await response.json() as Memo;
      await expect(editor).toBeHidden();
      expect(result.lecture_memo).toBe(body);
      expect(await read(id)).toMatchObject(result);
      expect(await read(otherId)).toMatchObject({
        lecture_memo: other.lecture_memo, lecture_memo_updated_at: other.lecture_memo_updated_at,
      });
      expect((await readCommon()).memo).toBe(common);
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator(`[data-student-memos="${id}"]`)).toContainText(body);
      await openEditor();
      await expect(editor.getByRole("textbox", { name: "강의 메모", exact: true })).toHaveValue(body);
      await assertNoHorizontalOverflow(page);
      await editor.getByRole("button", { name: "닫기", exact: true }).click();
    }
  } finally {
    const current = await read(id);
    if (current.lecture_memo !== original.lecture_memo) {
      const restored = await request.patch(`${QA_API}/api/v1/enrollments/${id}/lecture-memo/`, {
        headers: {
          Authorization: `Bearer ${access}`,
          "X-Tenant-Code": QA_TENANT,
          "X-Expected-Updated-At": current.lecture_memo_updated_at,
        },
        data: { lecture_memo: original.lecture_memo },
      });
      expect(restored.status()).toBe(200);
      expect((await read(id)).lecture_memo).toBe(original.lecture_memo);
    }
  }
}

async function verifyManualEnrollmentNotice(
  page: Page, picker: Locator, request: APIRequestContext, access: string, lecture: number, student: QaFamily["students"][number],
) {
  await picker.getByText("수신자별 발송 설정", { exact: true }).click();
  await picker.getByRole("combobox", { name: "학생 안내 발송" }).selectOption("send");
  await picker.getByRole("combobox", { name: "학부모 안내 발송" }).selectOption("skip");
  await picker.getByRole("checkbox", { name: `${student.name} 선택`, exact: true }).check();
  await picker.getByRole("button", { name: "1명 등록 및 안내 요청" }).click();
  const confirmation = page.getByRole("alertdialog");
  await expect(confirmation).toContainText("학생 연락처");
  const submitted = page.waitForResponse(res => res.request().method() === "POST" && res.url().endsWith("/enrollments/register-with-notices/"));
  await confirmation.getByRole("button", { name: "중복 발송 가능성 확인 후 진행" }).click();
  const saved = await submitted;
  expect(saved.ok()).toBe(true);
  const receipt = await saved.json() as RegistrationReceipt;
  expect(saved.request().postDataJSON()).toEqual({ lecture, students: [student.id], student_notice: "send", parent_notice: "skip", request_id: receipt.request_id });
  await expect(picker).toHaveCount(0);
  const exact = `/enrollments/registration-notices/?lecture=${lecture}&request_id=${encodeURIComponent(receipt.request_id)}`;
  let logId: number | null = null;
  await expect.poll(async () => {
    const current = await expectApi<RegistrationReceipt>(request, "GET", exact, access);
    const [row] = current.students;
    logId = row?.student.log_id ?? null;
    return { request: current.request_id, lecture: current.lecture, count: current.students.length, id: row?.id,
      student: row?.student.status, parent: row?.parent, hasLog: Number(logId) > 0 };
  }, { message: "학생 알림톡의 개발 작업자 접수와 학부모 미발송", timeout: 120_000, intervals: [1_000, 2_000, 4_000] }).toEqual({
    request: receipt.request_id, lecture, count: 1, id: student.id, student: "accepted", parent: { status: "skipped", log_id: null }, hasLog: true,
  });

  await page.reload({ waitUntil: "domcontentloaded" });
  const result = page.getByRole("region", { name: "최근 등록 알림톡 결과" }).getByRole("listitem", { name: student.name, exact: true });
  await expect(result.getByRole("group", { name: "학부모", exact: true })).toContainText("선택에 따라 미발송");
  const recipient = result.getByRole("group", { name: "학생", exact: true });
  await expect(recipient).toContainText("발송 접수 · 최종 전달 대기");
  const verifying = page.waitForResponse(res => res.request().method() === "POST" && res.url().endsWith("/enrollments/verify-registration-notice/"));
  await recipient.getByRole("button", { name: "최종 전달 확인" }).click();
  const verified = await verifying;
  expect(verified.ok()).toBe(true);
  expect(verified.request().postDataJSON()).toEqual({ lecture, request_id: receipt.request_id, log_id: logId });
  const provider = await verified.json() as RegistrationDelivery;
  // The isolated provider records send acceptance without exposing a carrier delivery lookup.
  expect(provider.provider_delivery_status).toBe("unavailable");
  await expect(recipient).toContainText("최종 전달 확인 불가");
  await expect(recipient.getByText("최종 전달 성공")).toHaveCount(0);
}

async function seedLearningGraph(request: APIRequestContext, adminAccess: string, family: QaFamily, enrollmentPage: Page, testInfo: TestInfo): Promise<void> {
  // Create through the teacher UI while an unrelated past-lecture search is active.
  // The saved lecture must become visible without asking the teacher to clear it.
  await test.step("first-lesson/lecture-create-ui", async () => {
    await enrollmentPage.setViewportSize({ width: 390, height: 844 });
    await gotoAndSettle(enrollmentPage, `${QA_BASE}/workspace/mobile/classes?tab=past&q=qa-no-match-${runStamp}`, { timeout: 30_000 });
    await acknowledgeFirstLoginGuideIfVisible(enrollmentPage);
    await enrollmentPage.getByRole("button", { name: "강의 추가", exact: true }).click();
    await enrollmentPage.getByLabel("강의명 *", { exact: true }).fill(`${lectureTitle} 수정 전`);
    await enrollmentPage.getByLabel("강사 *", { exact: true }).fill("QA학습");
    await enrollmentPage.getByLabel("과목 *", { exact: true }).fill("수학");
    await enrollmentPage.getByLabel("수업 시간 *", { exact: true }).fill("19:00~20:30");
    await enrollmentPage.getByLabel("강의 딱지 2글자", { exact: true }).fill("학습");
    await enrollmentPage.getByLabel("시작일", { exact: true }).fill(todayKst);
    await enrollmentPage.getByLabel("종료일", { exact: true }).fill(todayKst);
    const createResponse = enrollmentPage.waitForResponse((response) =>
      response.url().endsWith("/lectures/lectures/") && response.request().method() === "POST",
    );
    await enrollmentPage.getByRole("button", { name: "생성", exact: true }).click();
    const response = await createResponse;
    expect(response.status()).toBe(201);
    created.lectureId = Number((await response.json()).id);
    expect(created.lectureId).toBeGreaterThan(0);
    await expect(enrollmentPage).toHaveURL(/\/workspace\/mobile\/classes$/);
    await expect(enrollmentPage.getByRole("searchbox", { name: "강의 찾기" })).toHaveValue("");
    await enrollmentPage.reload({ waitUntil: "domcontentloaded" });
    await expect(enrollmentPage.getByRole("button").filter({ has: enrollmentPage.getByText(`${lectureTitle} 수정 전`, { exact: true }) })).toBeVisible();
  });
  // Seed only the admin-editor fixture fields not offered by the teacher form.
  await expectApi(request, "PATCH", `/lectures/lectures/${created.lectureId}/`, adminAccess, {
    description: "qa-* student/parent learning projection",
    color: "#0f766e",
  });

  // Edit through the same-artifact staff UI; all later student/parent checks
  // consume this saved title and the existing tenant-local learning graph.
  await enrollmentPage.setViewportSize({ width: 1366, height: 900 });
  await gotoAndSettle(enrollmentPage, `${QA_BASE}/workspace/lectures`, { timeout: 30_000 });
  await enrollmentPage.getByRole("button", { name: `${lectureTitle} 수정 전 설정`, exact: true }).click();
  await enrollmentPage.getByRole("menuitem", { name: "강의 수정", exact: true }).click();
  const editor = enrollmentPage.getByRole("dialog", { name: "강의 수정", exact: true });
  await expect(editor.getByLabel("강의 이름 (필수)")).toHaveValue(`${lectureTitle} 수정 전`);
  await expect(editor.getByLabel("과목 (필수)")).toHaveValue("수학");
  await expect(editor.getByLabel("담당 강사 (필수)")).toContainText("QA학습");
  await expect(editor.getByLabel("설명", { exact: true })).toHaveValue("qa-* student/parent learning projection");
  const endTime = editor.getByRole("button", { name: "종료 시간 선택", exact: true });
  const timePicker = enrollmentPage.getByRole("dialog", { name: "시간 선택", exact: true });
  const timeInput = timePicker.getByLabel("분 단위 직접 입력");
  await endTime.click();
  await expect(timeInput).toHaveValue("20:30");
  await timePicker.locator(".time-picker__list").hover();
  await enrollmentPage.mouse.wheel(0, 80);
  await expect(timeInput).toHaveValue("21:00");
  await timePicker.getByRole("button", { name: "적용", exact: true }).click();
  await expect(endTime).toHaveText("오후 9:00");
  await editor.screenshot({ path: testInfo.outputPath("lecture-edit-desktop.png") });
  await enrollmentPage.setViewportSize({ width: 390, height: 844 });
  await editor.getByRole("button", { name: "시작 시간 선택", exact: true }).click();
  await expect(timeInput).toHaveValue("19:00");
  await timePicker.getByRole("button", { name: "적용", exact: true }).click();
  await expect(endTime).toHaveText("오후 9:00");
  await editor.getByLabel("강의 이름 (필수)").fill(lectureTitle);
  await editor.getByRole("button", { name: "종료일 지우기", exact: true }).click();
  await assertNoHorizontalOverflow(enrollmentPage);
  await editor.screenshot({ path: testInfo.outputPath("lecture-edit-390.png") });
  const editResponse = enrollmentPage.waitForResponse((response) =>
    response.url().endsWith(`/lectures/lectures/${created.lectureId}/`) && response.request().method() === "PATCH",
  );
  await editor.getByRole("button", { name: "수정", exact: true }).click();
  expect((await editResponse).status()).toBe(200);
  await expect(editor).toHaveCount(0);
  const persisted = await expectApi<Record<string, unknown>>(request, "GET", `/lectures/lectures/${created.lectureId}/`, adminAccess);
  expect(persisted).toMatchObject({ title: lectureTitle, name: "QA학습", subject: "수학", end_date: null, chip_label: "학습", color: "#0f766e", lecture_time: "19:00~21:00" });
  await enrollmentPage.reload({ waitUntil: "domcontentloaded" });
  await expect(enrollmentPage.getByRole("link", { name: `${lectureTitle} 강의 열기`, exact: true })).toBeVisible();

  await enrollmentPage.getByRole("button", { name: `${lectureTitle} 설정`, exact: true }).click();
  await enrollmentPage.getByRole("menuitem", { name: "강의 수정", exact: true }).click();
  await expect(endTime).toHaveText("오후 9:00");
  await editor.getByRole("button", { name: "취소", exact: true }).click();

  // Exercise the staff entry before any session exists, then consume the same
  // persisted enrollments throughout teacher/student/parent learning checks.
  await enrollmentPage.setViewportSize({ width: 390, height: 844 });
  await gotoAndSettle(enrollmentPage, `${QA_BASE}/workspace/lectures/${created.lectureId}`, { timeout: 30_000 });
  await enrollmentPage.getByRole("button", { name: "수강생 등록", exact: true }).first().click();
  const picker = enrollmentPage.getByRole("dialog", { name: "수강생 등록", exact: true });
  await picker.getByRole("textbox", { name: "학생 검색" }).fill("QA 격리고등학교");
  await picker.getByRole("combobox", { name: "학교 구분", exact: true }).selectOption("HIGH");
  await picker.getByRole("combobox", { name: "학년", exact: true }).selectOption("1");
  await expect(picker.getByText("검색 결과 1명", { exact: true })).toBeVisible();
  await expect(picker.getByRole("checkbox", { name: `${family.students[0].name} 선택`, exact: true })).toBeEnabled();
  await expect(picker.getByRole("checkbox", { name: `${family.students[1].name} 선택`, exact: true })).toHaveCount(0);
  await picker.getByRole("button", { name: "이 페이지 전체 선택", exact: true }).click();
  for (const [index, student] of family.students.entries()) {
    await picker.getByRole("combobox", { name: "학년", exact: true }).selectOption(String(index + 1));
    const search = picker.getByRole("textbox", { name: "학생 검색" });
    await search.dispatchEvent("compositionstart");
    await search.fill(student.name);
    await expect(picker.getByText("검색 결과 1명", { exact: true })).toBeVisible();
    const choice = picker.getByRole("checkbox", { name: `${student.name} 선택`, exact: true });
    await expect(choice).toBeEnabled();
    await expect(search).toBeFocused();
    await search.dispatchEvent("compositionend");
    await choice.check();
  }
  await assertNoHorizontalOverflow(enrollmentPage);
  await expect(picker.getByRole("textbox", { name: "학생 검색" })).toBeInViewport();
  await expect(picker.getByRole("button", { name: "2명 강의에 추가", exact: true })).toBeInViewport();
  expect(await picker.locator(".modal-body").evaluate((element) => element.scrollHeight <= element.clientHeight + 1)).toBe(true);
  await picker.screenshot({ path: testInfo.outputPath("lecture-enrollment-390.png") });
  const enrollmentResponse = enrollmentPage.waitForResponse((response) =>
    response.url().endsWith("/enrollments/register-with-notices/") && response.request().method() === "POST",
  );
  await picker.getByRole("button", { name: "2명 강의에 추가", exact: true }).click();
  const saved = await enrollmentResponse;
  expect(saved.ok()).toBe(true);
  const receipt = await saved.json();
  expect(receipt.students.map((row: { id: number }) => row.id).sort()).toEqual(family.students.map(row => row.id).sort());
  type Enrollment = { id: number; student: { id: number }; status: string };
  const roster = await expectApi<Enrollment[] | { results: Enrollment[] }>(request, "GET", `/enrollments/?lecture=${created.lectureId}&page_size=500`, adminAccess);
  const enrollments = Array.isArray(roster) ? roster : roster.results;
  created.enrollmentIds = enrollments.map((row) => Number(row.id));
  expect(enrollments).toHaveLength(2);
  expect(enrollments.every((row) => row.status === "ACTIVE")).toBe(true);
  created.enrollmentIds = family.students.map((student) => enrollments.find((row) => row.student.id === student.id)!.id);
  await expect(picker).toHaveCount(0);
  await enrollmentPage.reload({ waitUntil: "domcontentloaded" });
  const report = enrollmentPage.getByRole("region", { name: "최근 등록 알림톡 결과" });
  for (const student of family.students) {
    const result = report.getByRole("listitem", { name: student.name, exact: true });
    await expect(result.getByRole("group", { name: "학생", exact: true })).toBeVisible();
    await expect(result.getByRole("group", { name: "학부모", exact: true })).toBeVisible();
    await expect(enrollmentPage.getByRole("table").getByText(student.name, { exact: true }).first()).toBeVisible();
  }
  await enrollmentPage.setViewportSize({ width: 1366, height: 900 });
  await enrollmentPage.getByRole("button", { name: "수강생 등록", exact: true }).first().click();
  const desktopSearch = picker.getByRole("textbox", { name: "학생 검색" });
  await desktopSearch.dispatchEvent("compositionstart");
  await desktopSearch.fill(family.students[0].name);
  await expect(picker.getByText("검색 결과 1명", { exact: true })).toBeVisible();
  await expect(picker.getByRole("checkbox", { name: `${family.students[0].name} 선택`, exact: true })).toBeDisabled();
  await expect(desktopSearch).toBeFocused();
  await desktopSearch.dispatchEvent("compositionend");
  await assertNoHorizontalOverflow(enrollmentPage);
  await picker.screenshot({ path: testInfo.outputPath("lecture-enrollment-desktop.png") });
  await test.step("수강 중인 학생의 수동 안내 한 건을 개발 작업자 접수와 공급자 조회까지 확인", () =>
    verifyManualEnrollmentNotice(enrollmentPage, picker, request, adminAccess, receipt.lecture, family.students[0]));
  const session = await expectApi<{ id: number }>(request, "POST", "/lectures/sessions/", adminAccess, {
    lecture: created.lectureId,
    title: sessionTitle,
    date: todayKst,
    order: 1,
  });
  created.sessionId = Number(session.id);


  const sessionEnrollments = await expectApi<Array<{ id: number }>>(
    request,
    "POST",
    "/enrollments/session-enrollments/bulk_create/",
    adminAccess,
    { session: created.sessionId, enrollments: created.enrollmentIds },
  );
  created.sessionEnrollmentIds = sessionEnrollments.map((row) => Number(row.id));

  const attendance = await expectApi<Array<{ id: number }>>(
    request,
    "POST",
    "/lectures/attendance/bulk_create/",
    adminAccess,
    { session: created.sessionId, students: family.students.map((student) => student.id) },
    [201],
  );
  created.attendanceIds = attendance.map((row) => Number(row.id));
  await expectApi(request, "PATCH", `/lectures/attendance/${created.attendanceIds[1]}/`, adminAccess, {
    status: "ABSENT",
  });

  // The unmocked server must order the full Korean name, including its letter
  // suffix, before pagination. Creation order is intentionally the reverse.
  await gotoAndSettle(enrollmentPage, `${QA_BASE}/workspace/lectures/${created.lectureId}/sessions/${created.sessionId}/attendance`);
  const alphabetical = enrollmentPage.getByRole("button", { name: "가나다순", exact: true });
  const names = enrollmentPage.locator('tbody a[aria-label$=" 학생 상세 열기"]');
  const expectedNames = ["김가온A 학생 상세 열기", "황가온 학생 상세 열기"];
  const expectNameOrder = async () => {
    await expect.poll(() => names.evaluateAll((links) => links.map((link) => link.getAttribute("aria-label")))).toEqual(expectedNames);
  };
  await alphabetical.click();
  await expectNameOrder();
  await enrollmentPage.getByRole("columnheader", { name: /이름/ }).click();
  await expect(names.first()).toHaveAttribute("aria-label", "황가온 학생 상세 열기");
  await alphabetical.click();
  await expectNameOrder();
  await enrollmentPage.reload({ waitUntil: "domcontentloaded" });
  await expect(alphabetical).toHaveAttribute("aria-pressed", "true");
  await expectNameOrder();
  const attendancePath = `/lectures/attendance/${created.attendanceIds[0]}/`;
  const primaryOptions = enrollmentPage.getByRole("group", {
    name: family.students[0].name + " 출결 상태 선택", exact: true,
  });
  for (const [scope, width] of [["session", 1366], ["lecture", 390]] as const) {
    await enrollmentPage.setViewportSize({ width, height: 844 });
    await primaryOptions.getByRole("button", { name: "퇴원", exact: true }).click();
    const withdrawal = enrollmentPage.getByRole("dialog", { name: "퇴원 범위 선택" });
    if (scope === "lecture") await withdrawal.getByRole("radio", { name: /강의 전체 퇴원/ }).check();
    await withdrawal.getByRole("button", { name: scope === "lecture" ? "강의 전체 퇴원" : "이 차시만 퇴원", exact: true }).click();
    await expect(primaryOptions.getByRole("button", { name: "퇴원" })).toHaveAttribute("aria-pressed", "true");
    await primaryOptions.getByRole("button", { name: "지각", exact: true }).click();
    const recovery = enrollmentPage.getByRole("alertdialog", { name: "수강을 복구할까요?" });
    await expect(recovery).toContainText(scope === "lecture" ? "강의 수강을 다시 활성화" : "이 차시에 다시 등록");
    await expect(recovery).toContainText("다른 퇴원 차시의 수강 영상은 계속 차단됩니다.");
    await recovery.getByRole("button", { name: "복구하고 지각 저장" }).click();
    await expect(primaryOptions.getByRole("button", { name: "지각" })).toHaveAttribute("aria-pressed", "true");
    await enrollmentPage.reload({ waitUntil: "domcontentloaded" });
    await expect(primaryOptions.getByRole("button", { name: "지각" })).toHaveAttribute("aria-pressed", "true");
    const restored = await expectApi<{ id: number; status: string; enrollment_status: string }>(request, "GET", attendancePath, adminAccess);
    expect(restored).toMatchObject({ id: created.attendanceIds[0], status: "LATE", enrollment_status: "ACTIVE" });
    const members = await expectApi<Array<{ id: number; enrollment: number }>>(request, "GET",
      `/enrollments/session-enrollments/?session=${created.sessionId}`, adminAccess);
    expect(members.map(row => row.enrollment).sort()).toEqual([...created.enrollmentIds].sort());
    created.sessionEnrollmentIds = members.map(row => row.id);
  }
  for (const [width, updates] of [
    [1366, [["현장", "PRESENT"]]],
    [390, [["영상", "ONLINE"], ["현장", "PRESENT"]]],
  ] as const) {
    await enrollmentPage.setViewportSize({ width, height: 844 });
    await expect(alphabetical).toBeInViewport();
    await assertNoHorizontalOverflow(enrollmentPage);
    await expect(primaryOptions.getByRole("button")).toHaveCount(11);
    await primaryOptions.evaluate(element => element.scrollIntoView({ block: "center", inline: "nearest" }));
    await expect(primaryOptions.getByRole("button", { name: "퇴원", exact: true })).toBeInViewport({ ratio: 0.98 });
    for (const [label, status] of updates) {
      const choice = primaryOptions.getByRole("button", { name: label, exact: true });
      const [saved] = await Promise.all([
        enrollmentPage.waitForResponse(response => response.request().method() === "PATCH"
          && new URL(response.url()).pathname === "/api/v1" + attendancePath),
        choice.click(),
      ]);
      expect(saved.status()).toBe(200);
      await expect(choice).toHaveAttribute("aria-pressed", "true");
      expect(await expectApi<{ status: string }>(request, "GET", attendancePath, adminAccess)).toMatchObject({ status });
    }
    await enrollmentPage.reload({ waitUntil: "domcontentloaded" });
    await expectNameOrder();
    await expect(primaryOptions.getByRole("button", { pressed: true })).toHaveText("현장");
    await names.first().scrollIntoViewIfNeeded();
    await enrollmentPage.screenshot({ path: testInfo.outputPath(`attendance-letter-suffix-realuse-${width}.png`), fullPage: true });
  }

  await test.step("출결에서 검색을 바꿔 선택한 두 학생이 같은 수업결과 발송창에 표시된다", async () => {
    await enrollmentPage.setViewportSize({ width: 1100, height: 900 });
    // The desktop toolbar replaces the mobile input after the viewport changes.
    const search = enrollmentPage.locator('.domain-list-toolbar[data-control-size="md"]')
      .getByPlaceholder("이름 / 전화번호 검색", { exact: true });
    for (const { name } of family.students) {
      const [response] = await Promise.all([
        enrollmentPage.waitForResponse(res => {
          const url = new URL(res.url());
          return res.request().method() === "GET" && url.pathname === "/api/v1/lectures/attendance/"
            && url.searchParams.get("session") === String(created.sessionId)
            && url.searchParams.get("search") === name;
        }),
        search.fill(name),
      ]);
      expect(response.status()).toBe(200);
      await expect(search).toHaveValue(name);
      await expect.poll(() => names.evaluateAll(links => links.map(link => link.getAttribute("aria-label"))))
        .toEqual([name + " 학생 상세 열기"]);
      await expect(search).toBeFocused();
      await enrollmentPage.getByRole("checkbox", { name: name + " 선택", exact: true }).check();
    }
    await expect(enrollmentPage.getByText("2명 선택됨", { exact: true })).toBeVisible();
    await expect(enrollmentPage.getByText("현재 목록 밖 1명 포함", { exact: true })).toBeVisible();
    await assertNoHorizontalOverflow(enrollmentPage);
    await enrollmentPage.screenshot({ path: testInfo.outputPath("attendance-selection-1100.png"), fullPage: true });
    await enrollmentPage.getByRole("button", { name: "선택한 학생 작업" }).click();
    await enrollmentPage.getByRole("button", { name: "수업결과 발송", exact: true }).click();
    const dialog = enrollmentPage.getByRole("dialog", { name: /^알림톡 발송/ });
    await expect(dialog.getByText("일괄 발송 · 2명", { exact: true })).toBeVisible();
    // No delivery. A fresh roster starts without a recipient selection.
    await enrollmentPage.reload({ waitUntil: "domcontentloaded" });
    await expectNameOrder();
    await expect(enrollmentPage.getByRole("button", { name: "선택한 학생 작업" })).toHaveCount(0);
    await enrollmentPage.setViewportSize({ width: 390, height: 844 });
  });

  await test.step("강의 메모를 저장하고 다른 수강생과 격리한 뒤 다시 연다", () =>
    verifyLectureMemo(enrollmentPage, request, adminAccess, family));

  const videoResponse = await expectApi<{ video: { id: number } }>(
    request,
    "POST",
    "/media/videos/youtube/",
    adminAccess,
    {
      session: created.sessionId,
      title: videoTitle,
      url: "https://youtu.be/VnqgmOJaMGc",
      show_watermark: false,
      allow_skip: true,
      max_speed: 1,
    },
    [201],
  );
  created.videoId = Number(videoResponse.video.id);

  await test.step("강의 커뮤니티에서 수강생·학부모에게 공개할 자료를 등록한다", async () => {
    await gotoAndSettle(enrollmentPage, `${QA_BASE}/workspace/lectures/${created.lectureId}`);
    await expect(enrollmentPage.getByRole("tab", { name: "출결", exact: true })).toHaveAttribute("aria-selected", "true");
    await enrollmentPage.getByRole("tab", { name: "커뮤니티", exact: true }).click();
    await enrollmentPage.getByRole("tab", { name: "자료실", exact: true }).click();
    await enrollmentPage.getByRole("button", { name: "자료 등록", exact: true }).click();
    const form = enrollmentPage.getByRole("region", { name: "자료 작성" });
    const initialTitle = `${materialTitle} 초안`;
    await form.getByPlaceholder("자료 제목을 입력하세요").fill(initialTitle);
    await form.locator(".ProseMirror").fill(materialBody);
    const [saved] = await Promise.all([
      enrollmentPage.waitForResponse(response => response.request().method() === "POST"
        && new URL(response.url()).pathname === "/api/v1/community/posts/"),
      form.getByRole("button", { name: "등록", exact: true }).click(),
    ]);
    expect(saved.status()).toBe(201);
    created.materialId = Number((await saved.json()).id);
    const persisted = await expectApi<{ mappings: { node_detail: { level: string; lecture: number } }[] }>(
      request, "GET", `/community/posts/${created.materialId}/`, adminAccess);
    expect(persisted.mappings.map(({ node_detail }) => [node_detail.level, node_detail.lecture]))
      .toEqual([["COURSE", created.lectureId]]);
    const detail = enrollmentPage.getByRole("region", { name: "자료 상세" });
    await expect(detail.getByText(materialBody, { exact: true })).toBeVisible();
    const titleButton = detail.getByRole("heading", { name: initialTitle }).getByRole("button");
    await titleButton.focus();
    await titleButton.press("Enter");
    await detail.getByRole("textbox").fill(materialTitle);
    const [renamed] = await Promise.all([
      enrollmentPage.waitForResponse(response => response.request().method() === "PATCH"
        && new URL(response.url()).pathname === `/api/v1/community/posts/${created.materialId}/`),
      detail.getByRole("button", { name: "저장", exact: true }).click(),
    ]);
    expect(renamed.status()).toBe(200);
    for (const width of [1366, 390]) {
      await enrollmentPage.setViewportSize({ width, height: 844 });
      await enrollmentPage.reload({ waitUntil: "domcontentloaded" });
      await expect(detail.getByRole("heading", { name: materialTitle })).toBeVisible();
      await assertNoHorizontalOverflow(enrollmentPage);
      await enrollmentPage.screenshot({ path: testInfo.outputPath(`lecture-community-material-${width}.png`) });
    }
  });
}

test.describe.serial("[real-use] 학생/학부모 학습 projection", () => {
  test.describe.configure({ retries: 0 });
  test.skip(!STUDENT_PARENT_REALUSE_ENABLED, "Enable only inside the isolated qa-* development runner.");

  test.beforeAll(() => {
    assertQaStudentParentRuntime();
  });

  test.afterAll(async ({ request }) => {
    await cleanup(request);
  });

  test("강의·출결·영상 진행률·자료를 자녀별로 저장/조회하고 reload/relogin한다", async ({ page, request }, testInfo) => {
    // Enrollment, Excel and teacher checks alone took 243s on the isolated host.
    // Allow time for both family logins, persisted progress and withdrawal checks.
    test.setTimeout(8 * 60_000);
    const boundary = await installQaStudentParentBoundary(page, request);
    const unexpectedYouTubeRequests = await guardUnmockedYouTubeRequests(page);
    await page.route(/https:\/\/(?:i\.ytimg\.com|img\.youtube\.com)\//, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "image/gif",
        body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64"),
      });
    });
    const youtube = await installYouTubeSdkFixture(page, { renderNativeControls: true });
    const browser = attachStrictBrowserGuards(page);
    const admin = await loginAdmin(request);
    created.adminAccess = admin.access;
    created.family = await createQaFamily(request, admin.access, "learning", 2, { withStudentPhones: true });
    for (const [index, name] of ["황가온", "김가온A"].entries()) {
      const student = created.family.students[index];
      const renamed = await expectApi<{ name: string }>(request, "PATCH", `/students/${student.id}/`, admin.access, { name });
      expect(renamed.name).toBe(name);
      student.name = name;
    }
    const [primary, sibling] = created.family.students;
    const enrollmentContext = await page.context().browser()!.newContext({ serviceWorkers: "block" });
    try {
      const enrollmentPage = await enrollmentContext.newPage();
      const enrollmentBoundary = await installQaStudentParentBoundary(enrollmentPage, request);
      const enrollmentBrowser = attachStrictBrowserGuards(enrollmentPage);
      await seedBrowserAuth(enrollmentPage, admin);
      await seedLearningGraph(request, admin.access, created.family, enrollmentPage, testInfo);
      await test.step("Excel lecture/session partial import, ledger and persisted recovery", () =>
        verifyExcelEnrollment(enrollmentPage, request, admin.access, created.family!, created.excel, testInfo));
      // Remove only the auxiliary Excel graph before the original learning projections.
      await gotoAndSettle(enrollmentPage, `${QA_BASE}/workspace/lectures/${created.lectureId}`);
      await cleanupExcelEnrollment(request, admin.access, created.excel);
      await test.step("등록 응답 유실 후 차시 배정과 첫 출결을 저장하고 다시 확인", () =>
        verifyFirstLessonRecovery(enrollmentPage, request, admin.access, primary, todayKst));
      enrollmentBoundary.assertClean();
      enrollmentBrowser.assertZeroDefects();
    } finally {
      await enrollmentContext.close();
    }

    // The same synthetic video must also reach the teacher list through the real
    // API. Failure/retry injection remains in public-video-preparation.mock.spec.
    const teacherContext = await page.context().browser()!.newContext({ serviceWorkers: "block" });
    let teacherPhase: LearningFlowPhase = "teacher-thumbnail";
    let teacherViewport: 390 | 1366 | null = null;
    try {
      const teacherPage = await teacherContext.newPage();
      const teacherBoundary = await installQaStudentParentBoundary(teacherPage, request);
      const teacherBrowser = attachStrictBrowserGuards(teacherPage);
      await teacherPage.route(/https:\/\/(?:i\.ytimg\.com|img\.youtube\.com)\//, async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "image/gif",
          body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64"),
        });
      });
      // The separate long-playback fixture has no worker-produced list thumbnail.
      // Keep its exact synthetic image local; the list response remains real.
      const longVideoId = process.env.E2E_LONG_VIDEO_ID ?? "";
      const longVideoTenantId = process.env.E2E_LONG_VIDEO_TENANT_ID ?? "";
      expect(longVideoId).toMatch(/^[1-9][0-9]*$/);
      expect(longVideoTenantId).toMatch(/^[1-9][0-9]*$/);
      const longVideo = await expectApi<{ thumbnail_url: string | null }>(
        request, "GET", `/media/videos/${longVideoId}/`, admin.access,
      );
      if (longVideo.thumbnail_url) {
        const thumbnail = new URL(longVideo.thumbnail_url);
        expect(thumbnail.protocol).toBe("https:");
        expect(thumbnail.pathname).toBe(`/tenants/${longVideoTenantId}/video/hls/${longVideoId}/thumbnail.jpg`);
        await teacherPage.route((url) => (
          // The signature expiry changes between the detail and list responses.
          url.origin === thumbnail.origin && url.pathname === thumbnail.pathname
        ), async (route) => {
          expect(route.request().method()).toBe("GET");
          expect(route.request().resourceType()).toBe("image");
          await route.fulfill({
            status: 200,
            contentType: "image/gif",
            body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64"),
          });
        });
      }
      await seedBrowserAuth(teacherPage, admin);
      for (const width of [390, 1366] as const) {
        teacherViewport = width;
        teacherPhase = "teacher-classes-open";
        await teacherPage.setViewportSize({ width, height: 900 });
        await gotoAndSettle(teacherPage, `${QA_BASE}/workspace/mobile/classes`, { timeout: 30_000 });
        await teacherPage.getByRole("searchbox", { name: "강의 찾기" }).fill(lectureTitle);
        const lectureEntry = teacherPage.getByRole("button").filter({ has: teacherPage.getByText(lectureTitle, { exact: true }) });
        await expect(lectureEntry).toBeVisible();
        await lectureEntry.click();
        teacherPhase = "teacher-classes-persisted";
        await expect(teacherPage.getByRole("button", { name: "수강생 (2)", exact: true })).toBeVisible();
        await teacherPage.getByRole("button", { name: "수강생 (2)", exact: true }).click();
        await teacherPage.reload({ waitUntil: "domcontentloaded" });
        await expect(teacherPage.getByRole("button", { name: "수강생 (2)", exact: true })).toHaveAttribute("aria-pressed", "true");
        const receipt = teacherPage.getByRole("region", { name: "최근 등록 알림톡 결과", exact: true });
        await expect(receipt.getByRole("listitem")).toHaveCount(1);
        await expect(receipt.getByRole("listitem", { name: primary.name, exact: true })).toBeVisible();
        for (const student of [primary, sibling]) {
          const studentButton = teacherPage.getByRole("button").filter({ has: teacherPage.getByText(student.name, { exact: true }) });
          await expect(studentButton).toHaveCount(1);
          await expect(studentButton.getByText(student.name, { exact: true })).toBeVisible();
        }
        await teacherPage.getByRole("button", { name: "뒤로 가기", exact: true }).click();
        await expect(teacherPage.getByRole("searchbox", { name: "강의 찾기" })).toHaveValue(lectureTitle);
        await assertNoHorizontalOverflow(teacherPage);
        teacherPhase = "teacher-attendance-save";
        await gotoAndSettle(teacherPage, `${QA_BASE}/workspace/mobile/attendance/${created.sessionId}`, { timeout: 30_000 });
        await expect(teacherPage.getByText("총 2명", { exact: true })).toBeVisible();
        for (const [label, status, absentCount] of [["결석", "ABSENT", 2], ["영상", "ONLINE", 1], ["현장", "PRESENT", 1]] as const) {
          await teacherPage.getByText(primary.name, { exact: true }).click();
          const saved = teacherPage.waitForResponse((response) => (
            response.request().method() === "PATCH"
            && new URL(response.url()).pathname === `/api/v1/lectures/attendance/${created.attendanceIds[0]}/`
          ));
          await teacherPage.getByRole("button", { name: label, exact: true }).click();
          expect((await saved).status()).toBe(200);
          const persisted = await expectApi<{ status: string }>(
            request, "GET", `/lectures/attendance/${created.attendanceIds[0]}/`, admin.access,
          );
          expect(persisted.status).toBe(status);
          await teacherPage.reload();
          await expect(teacherPage.getByText("총 2명", { exact: true })).toBeVisible();
          await expect(teacherPage.getByText(`결석 ${absentCount}`, { exact: true })).toBeVisible();
          await expect(teacherPage.getByRole("button", { name: `${primary.name} 출석 상태 변경`, exact: true })).toContainText(label);
        }
        // Exercise the actual undo control before leaving the successful save's window.
        teacherPhase = "teacher-attendance-undo";
        await teacherPage.getByText(primary.name, { exact: true }).click();
        const absentSaved = teacherPage.waitForResponse((response) => (
          response.request().method() === "PATCH"
          && new URL(response.url()).pathname === `/api/v1/lectures/attendance/${created.attendanceIds[0]}/`
        ));
        await teacherPage.getByRole("button", { name: "결석", exact: true }).click();
        expect((await absentSaved).status()).toBe(200);
        await expect(teacherPage.getByText("결석 2", { exact: true })).toBeVisible();
        const undoSaved = teacherPage.waitForResponse((response) => (
          response.request().method() === "PATCH"
          && new URL(response.url()).pathname === `/api/v1/lectures/attendance/${created.attendanceIds[0]}/`
        ));
        await teacherPage.getByRole("button", { name: "되돌리기", exact: true }).click();
        expect((await undoSaved).status()).toBe(200);
        const restored = await expectApi<{ status: string }>(
          request, "GET", `/lectures/attendance/${created.attendanceIds[0]}/`, admin.access,
        );
        expect(restored.status).toBe("PRESENT");
        await teacherPage.reload();
        await expect(teacherPage.getByText("총 2명", { exact: true })).toBeVisible();
        await expect(teacherPage.getByText("결석 1", { exact: true })).toBeVisible();
        await assertNoHorizontalOverflow(teacherPage);
        if (width === 390) {
          await verifyTeacherSessionRestoreUndo(teacherPage, request, admin.access, primary.name);
        }
        teacherPhase = "teacher-session-summary";
        await gotoAndSettle(teacherPage, `${QA_BASE}/workspace/mobile/classes/${created.lectureId}/sessions/${created.sessionId}`, { timeout: 30_000 });
        await expect(teacherPage.getByRole("button").filter({ has: teacherPage.getByText(primary.name, { exact: true }) })).toContainText("현장");
        teacherPhase = "teacher-video-list";
        const responsePromise = teacherPage.waitForResponse((response) => (
          response.request().method() === "GET"
          && new URL(response.url()).pathname === "/api/v1/media/videos/"
        ));
        await gotoAndSettle(teacherPage, `${QA_BASE}/workspace/mobile/videos`, { timeout: 30_000 });
        expect((await responsePromise).status()).toBe(200);
        const videoButton = teacherPage.getByRole("button", { name: videoTitle, exact: true });
        await expect(videoButton).toBeVisible();
        await expect(teacherPage.getByText("등록된 영상이 없습니다", { exact: true })).toHaveCount(0);
        await expect(teacherPage.getByText(/영상 목록을 (?:새로 )?불러오지 못했습니다/)).toHaveCount(0);
        teacherPhase = "teacher-video-reload";
        await teacherPage.reload({ waitUntil: "domcontentloaded" });
        await expect(videoButton).toBeVisible();
        await assertNoHorizontalOverflow(teacherPage);
        await testInfo.attach(`teacher-video-list-${width}`, {
          body: await teacherPage.screenshot({ fullPage: true }),
          contentType: "image/png",
        });
      }
      teacherPhase = "teacher-attendance-export";
      teacherViewport = null; // The helper owns its two independent viewport passes.
      await verifyAttendanceExcel(teacherPage, request, admin.access, testInfo,
        created.lectureId!, lectureTitle, created.sessionId!, [primary.id, sibling.id]);
      teacherBoundary.assertClean();
      teacherBrowser.assertZeroDefects();
    } catch (error) {
      emitLearningFlowFailure(error, teacherPhase, teacherViewport);
      throw error;
    } finally {
      await teacherContext.close();
    }

    const primaryTokens = await loginApi(request, primary.ps_number, primary.password);
    expect((await api(request, "GET", `/enrollments/${created.enrollmentIds[0]}/`, primaryTokens.access)).status).toBe(403);
    await expectApi(request, "POST", `/student/video/videos/${created.videoId}/progress/`, primaryTokens.access, {
      progress: 20,
      last_position: 60,
      enrollment_id: created.enrollmentIds[0],
    }, [200, 201]);

    const primaryVideos = await expectApi<{ items: Array<{ id: number; progress: number }> }>(
      request,
      "GET",
      `/student/video/sessions/${created.sessionId}/videos/?enrollment=${created.enrollmentIds[0]}`,
      primaryTokens.access,
    );
    expect(primaryVideos.items.find((video) => video.id === created.videoId)?.progress).toBeGreaterThanOrEqual(20);

    await page.setViewportSize({ width: 390, height: 844 });
    await loginThroughUi(page, primary.ps_number, primary.password);
    await verifyStudentLearningSummary(page, QA_BASE);
    await gotoAndSettle(page, `${QA_BASE}/student/attendance`, { timeout: 30_000 });
    const attendanceLink = page.getByRole("link").filter({ hasText: lectureTitle }).first();
    await expect(attendanceLink).toBeVisible();
    await expect(attendanceLink).toContainText("현장");
    await verifyBrandHomeFromAttendance(page, "현장");
    await attendanceLink.click();
    await expect(page.getByText(sessionTitle, { exact: true }).first()).toBeVisible();

    await gotoAndSettle(page, `${QA_BASE}/student/video/courses/${created.lectureId}`, { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: lectureTitle })).toBeVisible();
    await expect(page.getByText(sessionTitle, { exact: true })).toBeVisible();
    await gotoAndSettle(
      page,
      `${QA_BASE}/student/video/sessions/${created.sessionId}?enrollment=${created.enrollmentIds[0]}`,
      { timeout: 30_000 },
    );
    await expect(page.getByText(videoTitle, { exact: true })).toBeVisible();
    await expect(page.getByText("20% 진행", { exact: true }).first()).toBeVisible();

    await gotoAndSettle(page, `${QA_BASE}/student/community`, { timeout: 30_000 });
    await page.getByRole("button", { name: "자료실" }).click();
    await expect(page.getByText(materialTitle, { exact: true })).toBeVisible();
    await page.getByText(materialTitle, { exact: true }).click();
    await expect(page.getByText(materialBody, { exact: true })).toBeVisible();
    await assertNoHorizontalOverflow(page);

    await logoutStudentApp(page);
    await loginThroughUi(page, created.family.parentPhone, created.family.parentPassword);
    await selectParentStudentThroughUi(page, primary);
    await page.setViewportSize({ width: 1366, height: 900 });
    await verifyStudentLearningSummary(page, QA_BASE);
    await page.setViewportSize({ width: 390, height: 844 });
    const parentTokens = await loginApi(request, created.family.parentPhone, created.family.parentPassword);
    expect((await api(request, "GET", `/enrollments/${created.enrollmentIds[0]}/`, parentTokens.access)).status).toBe(403);
    const missingSelection = await request.get(
      `${QA_API}/api/v1/student/video/sessions/${created.sessionId}/videos/?enrollment=${created.enrollmentIds[0]}`,
      {
        headers: {
          Authorization: `Bearer ${parentTokens.access}`,
          "X-Tenant-Code": QA_TENANT,
        },
        timeout: 60_000,
      },
    );
    expect(missingSelection.status()).toBe(403);
    const parentProgress = await selectedPost<{
      progress: number;
      progress_percent?: number;
      last_position: number;
      enrollment_id: number;
    }>(
      request,
      parentTokens.access,
      `/student/video/videos/${created.videoId}/progress/`,
      primary.id,
      {
        progress: 55,
        last_position: 165,
        enrollment_id: created.enrollmentIds[0],
      },
    );
    expect(parentProgress.enrollment_id).toBe(created.enrollmentIds[0]);
    expect(parentProgress.progress_percent ?? parentProgress.progress).toBeGreaterThanOrEqual(55);
    expect(parentProgress.last_position).toBe(165);
    const readChildLearning = (studentId: number, enrollmentId: number) => Promise.all([
      selectedGet<{ recent: Array<{ lecture_title: string; status: string }> }>(
        request, parentTokens.access, "/student/attendance/summary/", studentId,
      ),
      selectedGet<{ items: Array<{ id: number; progress: number }> }>(
        request, parentTokens.access,
        `/student/video/sessions/${created.sessionId}/videos/?enrollment=${enrollmentId}`, studentId,
      ),
    ]);
    const [primaryAttendance, parentPrimaryVideos] = await readChildLearning(primary.id, created.enrollmentIds[0]);
    expect(primaryAttendance.recent).toContainEqual(expect.objectContaining({
      lecture_title: lectureTitle,
      status: "PRESENT",
    }));
    expect(parentPrimaryVideos.items.find((video) => video.id === created.videoId)?.progress).toBeGreaterThanOrEqual(55);

    await gotoAndSettle(page, `${QA_BASE}/student/attendance`, { timeout: 30_000 });
    await expect(page.getByRole("link").filter({ hasText: lectureTitle }).first()).toContainText("현장");
    await gotoAndSettle(
      page,
      `${QA_BASE}/student/video/sessions/${created.sessionId}?enrollment=${created.enrollmentIds[0]}`,
      { timeout: 30_000 },
    );
    await expect(page.getByText("55% 진행", { exact: true }).first()).toBeVisible();
    await page.getByText(videoTitle, { exact: true }).click();
    await expect(page.getByRole("heading", { name: videoTitle })).toBeVisible();
    await expect(page.locator("[data-youtube-sdk-fixture]")).toBeVisible();
    await expect.poll(async () => (await youtube.snapshot()).players.some((player) => (
      player.ready
      && !player.destroyed
      && player.controls === 1
      && player.disableKeyboard === 0
    ))).toBe(true);
    await expect(page.getByText("재생 화면을 준비하고 있어요…", { exact: true })).toBeHidden();
    // Unrestricted YouTube playback keeps the provider's native controls; the
    // Academy play button is reserved for monitored/budgeted-seek sessions.
    await expect(page.getByRole("button", { name: "재생", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "YouTube 재생", exact: true }).click();
    await expect.poll(async () => (await youtube.snapshot()).players.some((player) => (
      player.ready && !player.destroyed && player.state === 1 && player.calls.includes("playVideo")
    ))).toBe(true);
    await page.goBack({ waitUntil: "domcontentloaded" });
    await selectParentStudentThroughUi(page, sibling);
    await gotoAndSettle(page, `${QA_BASE}/student/attendance`, { timeout: 30_000 });
    await expect(page.getByRole("link").filter({ hasText: lectureTitle }).first()).toContainText("결석");
    await verifyBrandHomeFromAttendance(page, "결석", sibling.name);
    const [siblingAttendance, siblingVideos] = await readChildLearning(sibling.id, created.enrollmentIds[1]);
    expect(siblingAttendance.recent).toContainEqual(expect.objectContaining({
      lecture_title: lectureTitle,
      status: "ABSENT",
    }));
    expect(siblingVideos.items.find((video) => video.id === created.videoId)?.progress ?? 0).toBe(0);

    await reloadStudentApp(page);
    await expect(page.getByRole("tab", { name: sibling.name })).toHaveAttribute("aria-selected", "true");
    await logoutStudentApp(page);
    await loginThroughUi(page, created.family.parentPhone, created.family.parentPassword);
    await expect(page.getByRole("tab", { name: sibling.name })).toHaveAttribute("aria-selected", "true");
    await selectParentStudentThroughUi(page, primary);
    await gotoAndSettle(
      page,
      `${QA_BASE}/student/video/sessions/${created.sessionId}?enrollment=${created.enrollmentIds[0]}`,
      { timeout: 30_000 },
    );
    await expect(page.getByText("55% 진행", { exact: true }).first()).toBeVisible();

    await logoutStudentApp(page);
    await loginThroughUi(page, primary.ps_number, primary.password);
    await gotoAndSettle(
      page,
      `${QA_BASE}/student/video/sessions/${created.sessionId}?enrollment=${created.enrollmentIds[0]}`,
      { timeout: 30_000 },
    );
    await expect(page.getByText("55% 진행", { exact: true }).first()).toBeVisible();

    await page.setViewportSize({ width: 1366, height: 900 });
    await gotoAndSettle(page, `${QA_BASE}/student/community`, { timeout: 30_000 });
    await page.getByRole("button", { name: "자료실" }).click();
    await expect(page.getByText(materialTitle, { exact: true })).toBeVisible();
    await assertNoHorizontalOverflow(page);
    await test.step("1·2차시 퇴원 후 3차시 영상만 학생과 선택 학부모에게 제공한다", () =>
      verifyWithdrawnSessionVideos(request, {
        lectureId: created.lectureId!, enrollmentId: created.enrollmentIds[0], studentId: primary.id,
        first: { sessionId: created.sessionId!, attendanceId: created.attendanceIds[0], videoId: created.videoId! },
        admin: admin.access, student: primaryTokens.access, parent: parentTokens.access, date: todayKst, cleanup: created,
      }));
    boundary.assertClean();
    browser.assertZeroDefects();
    expect(unexpectedYouTubeRequests).toEqual([]);
  });
});
