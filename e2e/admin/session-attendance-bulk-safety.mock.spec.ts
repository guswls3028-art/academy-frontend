import type { Page, Route } from "@playwright/test";
import type { NoticeRegistration, RegistrationReceipt, RecipientNotice } from "../../src/shared/api/contracts/registrationNotices";

import { expect, test } from "../fixtures/strictTest";
import { guideRecording } from "../helpers/guideRecording";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const LECTURE_ID = 9901;
const SESSION_ID = 9902;

async function openAttendanceTools(page: Page) {
  await page.getByRole("button", { name: "출결 도구", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "출결 도구", exact: true })).toBeInViewport();
}

function attendanceChoices(page: Page, student: string) {
  return page.getByRole("group", { name: student + " 출결 상태 선택", exact: true });
}

function attendanceOption(page: Page, student: string, label: string) {
  return attendanceChoices(page, student).getByRole("button", { name: label, exact: true });
}

async function chooseAttendanceStatus(page: Page, student: string, label: string) {
  await attendanceOption(page, student, label).click();
}

if (process.env.GUIDE_MEDIA_CAPTURE === "1") {
  test("@guide-recording 조교의 주간 리포트 작성과 발송", async ({ page }, info) => {
    const recording = await guideRecording(page, info, { id: "weekly-class-guide", title: "주간 리포트 작성과 발송", topics: ["admin/weekly-class-guide"] });
    await openAttendance(page, createState());
    await page.route("**/api/v1/core/program/", route => route.fulfill({ json: {
      tenantCode: "movementhui", display_name: "예시 과학학원", ui_config: {}, feature_flags: {}, is_active: true,
    } }));
    const fields = { this_lesson: "", this_exam: "", this_homework: "", next_lesson: "", next_exam: "", next_homework: "" };
    const student = { student_id: 2001, enrollment_id: 3001, student_name: "예시학생", completion_percent: null,
      dimensions: {}, exam_feedback: "", homework_feedback: "", published_at: null };
    let report = { session_id: SESSION_ID, lecture_id: LECTURE_ID, version: 0, can_manage_grants: false, common: fields, students: [student] };
    await page.route("**/weekly-guide/**", route => {
      const path = new URL(route.request().url()).pathname;
      if (!path.includes("/api/v1/")) return route.fallback();
      if (path.endsWith("/confirm/")) return route.fulfill({ json: { accepted_count: 1 } });
      if (path.endsWith("/preview/")) return route.fulfill({ json: { token: "local-example", eligible_count: 1, recipients: [{
        enrollment_id: 3001, student_name: "예시학생", eligible: true, reason: "",
        body: "예시학생 학부모님께\n이번 수업 · 몰과 질량의 관계\n시험 · 단원 평가 80/100점\n과제 수행률 · 80%\n시험 피드백 · 식을 세운 뒤 단위를 확인해 주세요.",
      }] } });
      if (route.request().method() === "PUT") {
        const draft = route.request().postDataJSON();
        report = { ...report, version: report.version + 1, common: draft.common, students: [{ ...student, ...draft.students[0] }] };
      }
      return route.fulfill({ json: report });
    });
    await page.goto(BASE + "/workspace/lectures/" + LECTURE_ID + "/sessions/" + SESSION_ID + "/weekly-guide");
    const common = page.getByLabel("이번 수업 내용");
    await common.fill("몰과 질량의 관계");
    await recording.screen("반 공통 안내 작성", "이번 수업과 다음 수업 안내는 반 전체에 한 번만 입력합니다.", common);
    await page.getByLabel("예시학생 숙제 이행률").fill("80");
    await page.getByText("피드백 · 영역별 성취도 입력", { exact: true }).click();
    const feedback = page.getByLabel("시험에서 보완할 점");
    await feedback.fill("식을 세운 뒤 단위를 확인해 주세요.");
    await recording.screen("학생별 수행률과 피드백", "확인한 수행률을 쓰고 학생에게만 해당하는 조언을 입력합니다. 빈칸과 0%는 다릅니다.", feedback);
    await page.getByRole("button", { name: "저장하고 미리보기" }).click();
    await recording.screen("학생별 실제 문구 확인", "미리볼 학생을 바꿔 점수와 피드백이 맞는지 확인합니다.", page.locator("pre"));
    await page.getByRole("button", { name: "학부모에게 1건 발송" }).click();
    await recording.screen("접수 결과 확인", "이 예시는 실제 발송하지 않습니다. 실제 수신 결과는 발송 내역에서 확인합니다.", page.getByRole("status").filter({ hasText: "1건이 접수" }));
    await recording.finish();
  });
  test("@guide-recording 차시 출결 입력과 저장 확인", async ({ page }, info) => {
    const recording = await guideRecording(page, info, { id: "admin-attendance", title: "차시 출결 입력과 저장 확인", topics: ["admin/attendance"] });
    const state = createState();
    await openAttendance(page, state, { firstSession: true, firstLessonExample: true });
    const present = attendanceOption(page, "예시학생", "현장");
    await recording.screen("수업과 학생 명단 확인", "중등 수학 기초반의 첫 수업을 열고 12월 9일 출석부에서 예시학생을 찾으세요.", page.locator('[aria-label^="차시 출결 집계:"]'));
    await recording.screen("학생의 실제 출결 선택", "예시학생이 교실에 왔으므로 이름 옆 ‘현장’을 누릅니다.", present);
    await present.click();
    await expect.poll(() => state.attendanceStatuses[501]).toBe("PRESENT");
    await expect(present).toHaveAttribute("aria-pressed", "true");
    await recording.screen("저장된 상태와 집계 확인", "예시학생의 현장 표시와 출결 집계를 함께 확인하세요.", page.locator('[aria-label^="차시 출결 집계:"]'));
    await page.reload();
    await expect(present).toHaveAttribute("aria-pressed", "true");
    await recording.screen("다시 열어 출결 확인", "출석부를 다시 열어 예시학생 옆에 ‘현장’이 남아 있으면 첫 출결이 끝났습니다.", present);
    await recording.finish();
  });
}

function localJwt(): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 3600,
    tenant_code: "hakwonplus",
    user_id: 12,
  })}.sig`;
}

type MockState = {
  attendanceOrderings: string[];
  attendanceTableRequests: Array<{ page: number; ordering: string }>;
  failAttendanceRead: boolean;
  attendancePageRequests: number[];
  incompleteAttendancePage: boolean;
  studentPageRequests: number[];
  studentDirectoryReads: number;
  sessionRosterReads: string[];
  failSourceRoster: boolean;
  secondEnrollmentBecameInactive: boolean;
  attendanceStatuses: Record<number, string>;
  attendanceStatusUpdates: Array<{ id: number; status: string }>;
  secessionPayloads: Array<Record<string, unknown>>;
  attendanceFetches: number;
  attendanceDeleteCalls: number[];
  deletedAttendanceIds: number[];
  bulkCreatePayloads: number[][];
  lectureRegistrations: number[][];
  noticePosts: NoticeRegistration[];
  noticeReads: (string | null)[];
  noticeReceipt: RegistrationReceipt | null;
  wrongNextReceipt: boolean;
  noticeEffectCount: number;
  oldLectureWrites: number;
  sessionRegistrations: { session:number; students:number[] }[];
  lectureEnrollmentPageSizes: string[];
  lectureEnrollmentPages: string[];
  bulkSetCalls: number;
  bulkUndoTokens: string[];
  failUndo: boolean;
  failStatusUpdate: boolean;
};

type MockOptions = {
  firstLessonExample?: boolean;
  returningSchool?: "ELEMENTARY" | "MIDDLE" | "HIGH";
  interrupted?: "before" | "after";
  letterSuffixNames?: boolean;
  statusUpdateReady?: Promise<void>;
  omitTargetSessionFromList?: boolean;
  previousRosterWithInactive?: boolean;
  previousActivePair?: boolean;
  sectionWithEmptyPredecessor?: boolean;
  firstSession?: boolean;
  currentLectureWithInactive?: boolean;
  largeLectureEnrollmentRoster?: boolean;
  reregisterSessionStudent?: boolean;
  attendanceRosterSize?: number;
  emptyPageInsteadOf404?: boolean;
  activePair?: boolean;
  paginatedStudents?: boolean;
  includePresentStudent?: boolean;
  failAttendanceDeleteId?: number;
};

async function installApi(page: Page, state: MockState, options: MockOptions = {}) {
  const currentOrder = options.firstSession ? 1 : options.sectionWithEmptyPredecessor ? 3 : 2;
  const regularSession = (id: number, order: number, section: number | null = null) => ({
    id, lecture: LECTURE_ID, title: options.firstLessonExample ? "첫 수업" : `안전 검증 ${order}차시`, order, regular_order: order,
    session_type: "REGULAR", section, section_label: section === 71 ? "A" : section === 72 ? "B" : null,
    section_type: section === null ? null : "CLASS", date: options.firstLessonExample ? "2026-12-09" : id === SESSION_ID ? "2026-07-31" : "2026-07-24",
  });
  const currentSession = {
    ...regularSession(SESSION_ID, currentOrder, options.sectionWithEmptyPredecessor ? 71 : null),
    order: options.sectionWithEmptyPredecessor ? 4 : currentOrder,
  };
  let returningEnrollmentStatus = "ACTIVE";
  const schoolType = options.returningSchool ?? "HIGH";
  const [schoolField, schoolName] = {
    ELEMENTARY: ["elementary_school", "한빛초"], MIDDLE: ["middle_school", "한빛중"], HIGH: ["high_school", "한빛고"],
  }[schoolType];
  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const method = request.method();
    const json = (body: unknown, status = 200) => route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });

    if (method === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/core/program/") {
      return json({
        tenantCode: "hakwonplus",
        isPlatformAdmin: true,
        display_name: "학원플러스",
        feature_flags: { school_level_mode: options.returningSchool === "ELEMENTARY" ? "elementary_middle" : "middle_high" },
        is_active: true,
      });
    }
    if (path === "/core/me/") {
      return json({
        id: 12,
        username: "admin",
        name: "관리자",
        is_staff: true,
        is_superuser: true,
        tenantRole: "admin",
        must_change_password: false,
      });
    }
    if (/^\/lectures\/sessions\/\d+\/schedules\/$/.test(path)) {
      return json({ version: "qa-v1", schedules: [], roster: [], unassigned_enrollment_ids: [] });
    }
    if (path === `/lectures/sessions/${SESSION_ID}/`) {
      return json(currentSession);
    }
    if (path === `/lectures/lectures/${LECTURE_ID}/`) {
      return json({ id: LECTURE_ID, title: options.firstLessonExample ? "중등 수학 기초반" : "일괄 작업 안전반", color: "#2563eb", chip_label: options.firstLessonExample ? "수학" : "안전" });
    }
    if (path === "/lectures/sessions/") {
      const prior = options.sectionWithEmptyPredecessor
        ? [regularSession(9897, 1, 71), regularSession(9898, 1, 72),
          regularSession(9900, 2, 71), regularSession(9901, 2, 72),
          { ...regularSession(9899, 3, 71), title: "A반 보강", regular_order: null, session_type: "SUPPLEMENT" }]
        : options.firstSession ? [] : [regularSession(9900, 1)];
      const results = options.omitTargetSessionFromList ? prior : [...prior, currentSession];
      return json({ count: results.length, results });
    }
    if (path === "/lectures/section-assignments/") {
      if (url.searchParams.get("class_section") !== "71" || url.searchParams.get("enrollment__lecture") !== String(LECTURE_ID)) {
        return json([]);
      }
      return json([{ id: 9001, enrollment: 3001, student_id: 2001, class_section: 71, clinic_section: null, lecture_id: LECTURE_ID }]);
    }
    if (path === "/lectures/attendance/" && method === "GET") {
      state.attendanceFetches += 1;
      const ordering = url.searchParams.get("ordering") || "name";
      state.attendanceOrderings.push(ordering);
      if (url.searchParams.get("page_size") === "50") {
        state.attendanceTableRequests.push({ page: Number(url.searchParams.get("page") || "1"), ordering });
        if (state.failAttendanceRead) return json({ detail: "출결 목록을 조회하지 못했습니다." }, 503);
      }
      if (options.attendanceRosterSize) {
        const pageNumber = Number(url.searchParams.get("page") || "1");
        const pageSize = Number(url.searchParams.get("page_size") || "50");
        if (pageSize === 500) state.attendancePageRequests.push(pageNumber);
        const allRows = [
          ...Array.from({ length: options.attendanceRosterSize - 2 }, (_, index) => ({
            id: 5000 + index, student_id: 10000 + index, name: `보관학생${index}`, status: "SECESSION",
          })),
          { id: 502, student_id: 2001, name: "김가람", status: options.activePair ? "LATE" : "SECESSION" },
          { id: 503, student_id: 2002, name: "이도윤", status: "PRESENT" },
        ].filter(row => !state.deletedAttendanceIds.includes(row.id));
        if (pageNumber > 1 && (pageNumber - 1) * pageSize >= allRows.length && !options.emptyPageInsteadOf404) {
          return json({ detail: "유효하지 않은 페이지입니다." }, 404);
        }
        return json({
          count: allRows.length,
          page_size: pageSize,
          results: state.incompleteAttendancePage && pageNumber === 2
            ? []
            : allRows.slice((pageNumber - 1) * pageSize, pageNumber * pageSize),
        });
      }
      const rows = options.firstLessonExample ? [{
        id: 501, student_id: 2002, enrollment_id: 3002, enrollment_status: "ACTIVE",
        name: "예시학생", status: state.attendanceStatuses[501] ?? "UNSET",
        parent_phone: "01000000001", student_phone: "",
      }] : [
        { id: 501, status: state.attendanceStatuses[501] ?? "UNSET", name: options.letterSuffixNames ? "김가온A" : "미입력학생", student_id: 1001, parent_phone: "01011112222", student_phone: "01033334444" },
        { id: 502, status: state.attendanceStatuses[502] ?? "ABSENT", name: options.letterSuffixNames ? "황가온" : options.reregisterSessionStudent ? "김가람" : "결석학생", student_id: options.reregisterSessionStudent ? 2001 : 1002, enrollment_id: 3001, enrollment_status: returningEnrollmentStatus, parent_phone: "01055556666", student_phone: "01077778888" },
      ];
      if (options.includePresentStudent) {
        rows.push({ id: 503, status: "PRESENT", name: options.letterSuffixNames ? "김가온B" : "가나다학생", student_id: 1003, parent_phone: "01022223333", student_phone: "01044445555" });
      }
      if (ordering === "not_arrived") {
        rows.sort((a, b) => {
          const aGroup = a.status === "UNSET" || a.status === "ABSENT" ? 0 : 1;
          const bGroup = b.status === "UNSET" || b.status === "ABSENT" ? 0 : 1;
          return aGroup - bGroup || a.name.localeCompare(b.name, "ko") || a.id - b.id;
        });
      } else if (ordering === "name" || ordering === "-name") {
        rows.sort((a, b) => (ordering === "-name" ? -1 : 1) * a.name.localeCompare(b.name, "ko") || a.id - b.id);
      }
      const enrollment = url.searchParams.get("enrollment");
      const search = url.searchParams.get("search")?.trim();
      const visibleRows = rows.filter((row) => !state.deletedAttendanceIds.includes(row.id)
        && (!search || [row.name, row.parent_phone, row.student_phone].some(value => value.includes(search)))
        && (enrollment === null || String(row.enrollment_id) === enrollment));
      return json({
        count: visibleRows.length,
        page_size: Number(url.searchParams.get("page_size")) || 50,
        results: visibleRows,
      });
    }
    const attendanceDetailMatch = path.match(/^\/lectures\/attendance\/(\d+)\/$/);
    if (attendanceDetailMatch && method === "DELETE") {
      const id = Number(attendanceDetailMatch[1]);
      state.attendanceDeleteCalls.push(id);
      if (id === options.failAttendanceDeleteId) {
        return json({ detail: "선택한 출결을 삭제하지 못했습니다." }, 500);
      }
      state.deletedAttendanceIds.push(id);
      return route.fulfill({ status: 204 });
    }
    if (attendanceDetailMatch && method === "PATCH") {
      await options.statusUpdateReady;
      if (state.failStatusUpdate) return json({ detail: "출결을 저장하지 못했습니다." }, 409);
      const id = Number(attendanceDetailMatch[1]);
      const payload = request.postDataJSON() as { status?: string; secession_scope?: string; restore_scope?: string };
      if (id === 502 && payload.status === "SECESSION" && payload.secession_scope === "lecture") returningEnrollmentStatus = "INACTIVE";
      if (id === 502 && state.attendanceStatuses[id] === "SECESSION" && payload.status && payload.status !== "SECESSION") {
        if (payload.restore_scope !== (returningEnrollmentStatus === "ACTIVE" ? "session" : "lecture")) {
          return json({ detail: "수강 복구 범위를 확인해 주세요." }, 409);
        }
        returningEnrollmentStatus = "ACTIVE";
      }
      if (payload.status === "SECESSION") state.secessionPayloads.push(request.postDataJSON());
      if (payload.status) {
        state.attendanceStatuses[id] = payload.status;
        state.attendanceStatusUpdates.push({ id, status: payload.status });
      }
      return json({ id, status: state.attendanceStatuses[id] });
    }
    if (path === "/lectures/attendance/bulk_create/" && method === "POST") {
      const payload = request.postDataJSON() as { session:number; students: number[] };
      state.sessionRegistrations.push(payload);
      state.bulkCreatePayloads.push(payload.students);
      if (options.reregisterSessionStudent && payload.students.includes(2001)) {
        state.attendanceStatuses[502] = "UNSET";
        return json([{ id: 502, student_id: 2001, session: SESSION_ID, status: "UNSET" }], 201);
      }
      return json(payload.students.map((studentId, index) => ({
        id: 700 + index,
        student_id: studentId,
        session: SESSION_ID,
        status: "UNSET",
      })), 201);
    }
    if (path === "/lectures/attendance/bulk_set_present/" && method === "POST") {
      state.bulkSetCalls += 1;
      return json({
        updated: 2,
        session: SESSION_ID,
        undo_token: "signed-bulk-present-token",
        undo_expires_in: 600,
      });
    }
    if (path === "/lectures/attendance/bulk_undo_present/" && method === "POST") {
      const payload = request.postDataJSON() as { undo_token: string };
      state.bulkUndoTokens.push(payload.undo_token);
      if (state.failUndo) {
        return json({ detail: "일부 출결이 이미 변경되어 안전하게 되돌릴 수 없습니다. 현재 상태를 확인해 주세요." }, 409);
      }
      return json({ restored: 2, session: SESSION_ID });
    }
    if (path === "/enrollments/session-enrollments/") {
      const session = url.searchParams.get("session") ?? "";
      state.sessionRosterReads.push(session);
      if (session === "9900" && state.failSourceRoster) return json({ detail: "차시 명단 조회 실패" }, 503);
      if (options.sectionWithEmptyPredecessor && ["9897", "9898", "9901"].includes(session)) {
        const first = { id: 8101, session: Number(session), enrollment: 3001, enrollment_status: "ACTIVE", student_id: 2001, student_name: "김가람" };
        const second = { id: 8102, session: Number(session), enrollment: 3002, enrollment_status: "ACTIVE", student_id: 2002, student_name: "이도윤" };
        return json(session === "9897" ? [first, second] : [second]);
      }
      if (options.reregisterSessionStudent && url.searchParams.get("session") === String(SESSION_ID)) {
        return json(state.attendanceStatuses[502] === "SECESSION" ? [] : [
          { id: 8101, session: SESSION_ID, enrollment: 3001, enrollment_status: "ACTIVE", student_id: 2001, student_name: "김가람", student_school: "한빛고", student_grade: 1 },
        ]);
      }
      if ((options.previousRosterWithInactive || options.previousActivePair) && session === "9900") {
        return json([
          { id: 8101, session: 9900, enrollment: 3001, enrollment_status: "ACTIVE", student_id: 2001, student_name: "김가람", student_school: "한빛고", student_grade: 1 },
          { id: 8102, session: 9900, enrollment: 3002, enrollment_status: options.previousActivePair ? "ACTIVE" : "INACTIVE", student_id: 2002, student_name: "이도윤", student_school: "한빛고", student_grade: 1 },
          { id: 8103, session: 9900, enrollment: 3003, enrollment_status: "ACTIVE", student_id: 1001, student_name: "미입력학생" },
        ]);
      }
      return json([]);
    }
    if (path === "/enrollments/bulk_create/" && method === "POST") {
      state.oldLectureWrites++;
      return json({detail:"예상하지 않은 강의 등록 경로"},400);
    }
    if (path === "/enrollments/register-with-notices/" && method === "POST") {
      const body=request.postDataJSON() as NoticeRegistration;
      state.noticePosts.push(body);
      if (options.interrupted === "before" && state.noticePosts.length === 1) return json({},503);
      if (!state.noticeReceipt) {
        state.lectureRegistrations.push(body.students);
        const recipient=(mode: NoticeRegistration["student_notice"]): RecipientNotice => {
          if (mode==="send") { state.noticeEffectCount++; return {status:"accepted",log_id:21}; }
          return {status:mode==="skip"?"skipped":"not_first",log_id:null};
        };
        state.noticeReceipt={request_id:body.request_id,lecture:body.lecture,students:[{id:2002,name:"이도윤",
          student:recipient(body.student_notice),parent:recipient(body.parent_notice)}]};
      } else {
        expect(body).toEqual(state.noticePosts[0]);
      }
      if (options.interrupted === "after" && state.noticePosts.length === 1) return json({},503);
      return json(state.noticeReceipt,201);
    }
    if (path === "/enrollments/registration-notices/" && method === "GET") {
      const id=url.searchParams.get("request_id");
      state.noticeReads.push(id);
      if (id && state.noticeReceipt && state.wrongNextReceipt) {
        state.wrongNextReceipt = false;
        return json({ ...state.noticeReceipt, request_id: "00000000-0000-4000-8000-000000000011",
          students: [{ ...state.noticeReceipt.students[0], name: "다른 등록 학생" }] });
      }
      return state.noticeReceipt && (!id || state.noticeReceipt.request_id===id)
        ? json(state.noticeReceipt) : route.fulfill({status:204});
    }
    if (path === "/enrollments/") {
      if (url.searchParams.get("lecture") !== String(LECTURE_ID)) return json([]);
      state.lectureEnrollmentPageSizes.push(url.searchParams.get("page_size") || "");
      state.lectureEnrollmentPages.push(url.searchParams.get("page") || "");
      if (options.largeLectureEnrollmentRoster) {
        const page = Number(url.searchParams.get("page") || "1");
        const start = page === 1 ? 1 : 501;
        const end = page === 1 ? 500 : 501;
        return json({
          count: 501,
          next: page === 1 ? "?page=2" : null,
          results: Array.from({ length: end - start + 1 }, (_, index) => {
            const studentId = 10_000 + start + index;
            return {
              id: 20_000 + start + index,
              status: "ACTIVE",
              student: { id: studentId, name: `대형명단${start + index}`, high_school: "한빛고", grade: 1 },
            };
          }),
        });
      }
      const secondIsInactive = state.secondEnrollmentBecameInactive
        || ((options.previousRosterWithInactive || options.currentLectureWithInactive) && !state.lectureRegistrations.some(ids => ids.includes(2002)));
      return json({
        count: options.previousRosterWithInactive ? 3 : 2,
        results: [
          { id: 3001, status: "ACTIVE", student: { id: 2001, name: "김가람", high_school: "한빛고", grade: 1 } },
          { id: 3002, status: secondIsInactive ? "INACTIVE" : "ACTIVE",
            student: { id: 2002, name: "이도윤", high_school: "한빛고", grade: 1,
              ...(options.firstSession && { school_type: "MIDDLE", middle_school: "고양중학교" }) } },
          ...(options.previousRosterWithInactive
            ? [{ id: 3003, status: "ACTIVE", student: { id: 1001, name: "미입력학생", high_school: "한빛고", grade: 1 } }]
            : []),
        ],
      });
    }
    if (path === "/students/") {
      state.studentDirectoryReads += 1;
      if (options.paginatedStudents) {
        const pageNumber = Number(url.searchParams.get("page") || "1");
        state.studentPageRequests.push(pageNumber);
        const allStudents = Array.from({ length: 201 }, (_, index) => ({
          id: 2001 + index, name: `목록학생${String(index + 1).padStart(3, "0")}`,
          ps_number: `PAGE${index + 1}`, active: true, tags: [], enrollments: [], custom_fields: {},
        }));
        return json({ count: allStudents.length, page_size: 100, results: allStudents.slice((pageNumber - 1) * 100, pageNumber * 100) });
      }
      const students = [
          {
            id: 2001,
            name: "김가람",
            ps_number: "SAFE001",
            omr_code: "00002001",
            student_phone: "01010002001",
            parent_phone: "01090002001",
            school: "한빛고",
            school_type: "HIGH",
            grade: 1,
            active: true,
            tags: [],
            enrollments: options.currentLectureWithInactive
              ? [{ id: 3001, lecture: LECTURE_ID, status: "ACTIVE", lecture_name: "일괄 작업 안전반" }]
              : [],
            custom_fields: {},
          },
          {
            id: 2002,
            name: "이도윤",
            ps_number: "SAFE002",
            omr_code: "00002002",
            student_phone: "01010002002",
            parent_phone: "01090002002",
            school: schoolName,
            [schoolField]: schoolName,
            school_type: schoolType,
            grade: 1,
            active: true,
            tags: [],
            enrollments: options.currentLectureWithInactive
              ? [{ id: 3002, lecture: LECTURE_ID, status: state.lectureRegistrations.some(ids => ids.includes(2002))
                ? "ACTIVE" : "INACTIVE", lecture_name: "일괄 작업 안전반" }]
              : [],
            custom_fields: {},
          },
      ];
      if (options.firstSession) {
        students.push({ ...students[0], id: 2010, name: "다른강의학생", ps_number: "OTHER", enrollments: [] });
      }
      const search = url.searchParams.get("search") ?? "";
      const type = url.searchParams.get("school_type");
      const results = options.returningSchool
        ? students.filter(row => row.name.includes(search) && (!type || row.school_type === type))
        : students;
      return json({ count: results.length, page_size: 100, results });
    }
    if (path === "/lectures/sections/") return json([]);
    if (path === `/results/admin/sessions/${SESSION_ID}/scores/` && options.reregisterSessionStudent) {
      return json({
        meta: { session_title: "안전 검증 2차시", lecture_title: "일괄 작업 안전반", lecture_id: LECTURE_ID, exams: [], homeworks: [] },
        rows: [{ enrollment_id: 3001, student_id: 2001, student_name: "김가람", exams: [], homeworks: [], updated_at: "2026-09-13T00:00:00Z" }],
      });
    }
    if (path === `/results/admin/sessions/${SESSION_ID}/score-draft/`) return json({ changes: [] });
    if (path === "/results/admin/clinic-targets/") return json([]);
    if (path === "/staffs/currently-working/") return json([]);
    return json({ count: 0, results: [] });
  });
}

async function prepareAttendanceMocks(page: Page, state: MockState, options: MockOptions = {}) {
  test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE), "일괄 출결 route-mock 검증은 로컬 dev 서버 전용");
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, localJwt());
  await installApi(page, state, options);
}

async function openAttendance(page: Page, state: MockState, options: MockOptions = {}) {
  await prepareAttendanceMocks(page, state, options);
  await page.goto(
    `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/attendance`,
    { waitUntil: "domcontentloaded", timeout: 45_000 },
  );
  await expect(page.getByRole("button", { name: "수강생 등록" }).first()).toBeVisible();
}

function createState(overrides: Partial<MockState> = {}): MockState {
  return {
    attendanceOrderings: [],
    attendanceTableRequests: [],
    failAttendanceRead: false,
    attendancePageRequests: [],
    incompleteAttendancePage: false,
    studentPageRequests: [],
    studentDirectoryReads: 0,
    sessionRosterReads: [],
    failSourceRoster: false,
    secondEnrollmentBecameInactive: false,
    attendanceStatuses: { 501: "UNSET", 502: "ABSENT" },
    attendanceStatusUpdates: [],
    secessionPayloads: [],
    attendanceFetches: 0,
    attendanceDeleteCalls: [],
    deletedAttendanceIds: [],
    bulkCreatePayloads: [],
    lectureRegistrations: [],
    noticePosts: [], noticeReads: [], noticeReceipt: null, wrongNextReceipt: false, noticeEffectCount: 0,
    oldLectureWrites: 0, sessionRegistrations: [],
    lectureEnrollmentPageSizes: [],
    lectureEnrollmentPages: [],
    bulkSetCalls: 0,
    bulkUndoTokens: [],
    failUndo: false,
    failStatusUpdate: false,
    ...overrides,
  };
}

async function openFirstLessonGuide(page: Page) {
  const state = createState();
  const source = {
    enrollment: "ACTIVE", assigned: true, attendance: true, failure: 0, empty: false,
    searches: 0, details: 0, writes: [] as string[],
  };
  await prepareAttendanceMocks(page, state, { firstSession: true, firstLessonExample: true });
  const student = { id: 2002, tenant: 1, name: "예시학생", ps_number: "EXAMPLE-02", deleted_at: null };
  const course = { id: LECTURE_ID, title: "중등 수학 기초반", tenant: 1, is_active: true, is_system: false };
  const session = {
    id: SESSION_ID, lecture: LECTURE_ID, title: "첫 수업", display_label: "첫 수업", order: 1,
    date: "2026-12-09", session_type: "REGULAR", section_label: "평일 오후 중등 수학 기초반",
  };
  await page.route("**/api/v1/**", async route => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const path = pathname.replace(/^\/api\/v1/, "");
    if (request.method() !== "GET") {
      if (request.method() !== "OPTIONS" && /^\/(students|lectures|enrollments|messaging|fees)\//.test(path)) {
        source.writes.push(request.method() + " " + path);
      }
      return route.fallback();
    }
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data });
    if (path === `/results/admin/sessions/${SESSION_ID}/work-roster/`) {
      return json({
        lecture_id: LECTURE_ID, session_id: SESSION_ID, schedule_id: null, grading: [],
        unset: state.attendanceStatuses[501] === "PRESENT" ? [] : [
          { attendance_id: 501, enrollment_id: 3002, student_name: student.name },
        ],
      });
    }
    if (path === "/students/" && searchParams.get("page_size") === "20") {
      source.searches++;
      const results = source.empty || searchParams.get("search") === "없는학생" ? [] : [student];
      return json({ count: results.length, results, page_size: 20, next: null });
    }
    if (path === "/students/2002/") {
      source.details++;
      if (source.failure) return json({ detail: "비공개 진단 정보" }, source.failure);
      const enrollments = source.enrollment ? [{
        id: 3002, student: student.id, lecture: LECTURE_ID, status: source.enrollment, lecture_active: true,
      }] : [];
      return json({ ...student, enrollments });
    }
    if (path === "/lectures/lectures/" && searchParams.get("is_active") === "true") return json([course]);
    if (path === "/lectures/sessions/" && searchParams.get("lecture") === String(LECTURE_ID)) return json([session]);
    if (path === "/enrollments/session-enrollments/" && searchParams.has("enrollment")) {
      expect(searchParams.get("session")).toBe(String(SESSION_ID));
      expect(searchParams.get("enrollment")).toBe("3002");
      return json(source.assigned ? [{
        id: 8102, session: SESSION_ID, tenant: 1, student_id: 2002, enrollment: 3002, enrollment_status: "ACTIVE",
      }] : []);
    }
    if (path === "/lectures/attendance/" && !searchParams.has("page_size") && searchParams.has("enrollment")) {
      expect(searchParams.get("session")).toBe(String(SESSION_ID));
      expect(searchParams.get("enrollment")).toBe("3002");
      const results = source.attendance ? [{
        id: 501, session: SESSION_ID, student_id: 2002, enrollment_id: 3002,
        enrollment_status: "ACTIVE", status: state.attendanceStatuses[501],
      }] : [];
      return json({ count: results.length, next: null, results });
    }
    return route.fallback();
  });
  await page.goto(BASE + "/workspace/guide?handbook=teacher&sheet=2");
  const guide = page.getByRole("region", { name: "첫 수업 준비 확인" });
  const open = guide.getByRole("button", { name: "첫 수업 이어가기" });
  const refresh = guide.getByRole("button", { name: "다시 조회" });
  const pick = async () => {
    await guide.getByRole("combobox", { name: "학생 선택" }).selectOption("2002");
    await guide.getByRole("combobox", { name: "강의 선택" }).selectOption(String(LECTURE_ID));
    await guide.getByRole("combobox", { name: "차시 선택" }).selectOption(String(SESSION_ID));
  };
  await expect(open).toBeVisible();
  expect(source.searches + source.details).toBe(0);
  return { state, source, guide, open, refresh, pick };
}

for (const width of [1366, 1100, 390]) {
  test(`첫 수업 이어가기에서 선택한 학생의 출결 저장 후 뒤로가기와 새로고침을 지원한다 ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    const { state, source, guide, open, pick } = await openFirstLessonGuide(page);
    await open.click();
    await pick();
    const attendance = guide.getByRole("link", { name: "학생 출결 열기" });
    await expect(attendance).toHaveAttribute("href", `/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/attendance?enrollment=3002`);
    expect(await guide.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= window.innerWidth + 1)).toBe(true);
    await guide.screenshot({ path: info.outputPath(`first-lesson-${width}.png`) });
    expect(source.writes).toEqual([]);
    await attendance.click();
    await page.reload();
    const work = page.getByRole("region", { name: "차시 업무", exact: true });
    await expect(work.getByRole("button", { name: /출결 미입력\s*1명/ })).toBeVisible();
    await work.getByRole("button", { name: "차시 업무 전체 보기" }).click();
    const list = page.getByRole("dialog", { name: "차시 업무", exact: true });
    const link = list.getByRole("link", { name: /출결표 열기/ });
    await expect(link).toHaveCount(1);
    await expect(link).toContainText("예시학생");
    await page.keyboard.press("Escape");
    await expect(list).toHaveCount(0);
    expect(source.writes).toEqual([]);
    const present = attendanceOption(page, "예시학생", "현장");
    await present.click();
    await expect.poll(() => state.attendanceStatuses[501]).toBe("PRESENT");
    await expect(present).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(work.getByRole("button", { name: /출결 미입력\s*0명/ })).toBeVisible();
    await expect(present).toHaveAttribute("aria-pressed", "true");
    await page.goBack();
    await expect(page).toHaveURL(/\/workspace\/guide\?handbook=teacher&sheet=2$/);
    await open.click();
    await expect(guide.getByText("첫 출결 확인 완료")).toBeVisible();
    await expect(guide.getByText(/‘현장’ 상태로 저장/)).toBeVisible();
    const reads = source.details;
    await page.reload();
    await expect(open).toBeVisible();
    expect(source.details).toBe(reads);
    await open.click();
    await expect(guide.getByText("첫 출결 확인 완료")).toBeVisible();
    expect(source.details).toBe(reads + 1);
    expect(source.writes).toEqual(["PATCH /lectures/attendance/501/"]);
    expect(state.noticePosts).toEqual([]);
  });
}

test("첫 수업은 빈 명부와 조회 실패를 구분하고 재등록·차시 배정·퇴원을 임의로 처리하지 않는다", async ({ page }) => {
  const { source, state, guide, open, refresh, pick } = await openFirstLessonGuide(page);
  source.empty = true;
  await open.click();
  await expect(guide.getByText("명부에 학생을 먼저 등록해 주세요.")).toBeVisible();
  source.empty = false;
  await guide.getByRole("searchbox").fill("없는학생");
  await guide.getByRole("button", { name: "검색" }).click();
  await expect(guide.getByText(/검색 결과가 없습니다/)).toBeVisible();
  await guide.getByRole("searchbox").fill("예시학생");
  await guide.getByRole("searchbox").press("Enter");
  source.enrollment = "";
  await pick();
  await expect(guide.getByText(/첫 수강 안내 대상과 자동 수납/)).toBeVisible();
  await expect(guide.getByRole("link", { name: "강의 수강생 열기" })).toHaveAttribute("href", `/workspace/lectures/${LECTURE_ID}`);
  source.enrollment = "INACTIVE";
  await refresh.click();
  await expect(guide.getByText("강의 수강 상태 확인")).toBeVisible();
  source.enrollment = "ACTIVE";
  source.assigned = source.attendance = false;
  await refresh.click();
  await expect(guide.getByText("차시 배정", { exact: true })).toBeVisible();
  await expect(guide.getByRole("link", { name: "차시 출석부 열기" })).toHaveAttribute("href", `/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/attendance`);
  source.assigned = true;
  await refresh.click();
  await expect(guide.getByText("명단 확인 필요")).toBeVisible();
  source.assigned = false;
  source.attendance = true;
  state.attendanceStatuses[501] = "SECESSION";
  await refresh.click();
  await expect(guide.getByText("차시 퇴원 확인")).toBeVisible();
  source.failure = 503;
  await refresh.click();
  await expect(guide.getByRole("alert")).toContainText("확인하지 못했습니다");
  await expect(guide.getByRole("link")).toHaveCount(0);
  source.failure = 0;
  await refresh.click();
  await expect(guide.getByText("차시 퇴원 확인")).toBeVisible();
  await guide.getByRole("button", { name: "차시 변경" }).click();
  await expect(guide.getByRole("combobox", { name: "차시 선택" })).toBeVisible();
  await guide.getByRole("button", { name: "강의 변경" }).click();
  await expect(guide.getByRole("combobox", { name: "강의 선택" })).toBeVisible();
  await guide.getByRole("button", { name: "학생 다시 선택" }).click();
  await expect(guide.getByRole("combobox", { name: "학생 선택" })).toBeVisible();
  expect(source.writes).toEqual([]);
});

test("첫 수업 권한 회수 시 기존 선택과 링크를 숨기고 새 로그인은 이전 선택을 조회하지 않는다", async ({ page }) => {
  const { source, guide, open, refresh, pick } = await openFirstLessonGuide(page);
  await open.click();
  await pick();
  await expect(guide.getByText("첫 출결 입력", { exact: true })).toBeVisible();
  source.failure = 403;
  await refresh.click();
  await expect(guide.getByRole("alert")).toContainText("업무 권한");
  await expect(guide).not.toContainText("예시학생");
  await expect(guide).not.toContainText("비공개 진단 정보");
  await expect(guide.getByRole("link")).toHaveCount(0);
  const reads = source.details;
  // The local sign-in fixture creates a fresh generation from its synthetic credentials on reload.
  await page.evaluate(() => localStorage.removeItem("academy:auth-active-generation:v1"));
  await page.reload();
  await open.click();
  await expect(guide.getByRole("combobox", { name: "학생 선택" })).toBeVisible();
  expect(source.details).toBe(reads);
  expect(source.writes).toEqual([]);
});

async function prepareWeeklyGuide(page: Page) {
  await prepareAttendanceMocks(page, createState());
  await page.route("**/api/v1/core/program/", route => route.fulfill({ json: {
    tenantCode: "movementhui", display_name: "검증 학원", ui_config: {}, feature_flags: {}, is_active: true,
  } }));
}

const weeklyPath = `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/weekly-guide`;
const weeklyReportApi = `**/api/v1/results/admin/sessions/${SESSION_ID}/weekly-guide/`;
const emptyCommon = { this_lesson: "", this_exam: "", this_homework: "", next_lesson: "", next_exam: "", next_homework: "" };
const weeklyReport = { session_id: SESSION_ID, lecture_id: LECTURE_ID, version: 0, can_manage_grants: false, common: emptyCommon, students: [] };

async function openWeeklyGuide(page: Page, attendance = false) {
  await page.goto(weeklyPath + (attendance ? "?task=attendance" : ""), { waitUntil: "domcontentloaded", timeout: 45_000 });
  await expect(page.getByRole("button", { name: "주간 리포트", exact: true })).toBeVisible({ timeout: 45_000 });
}

async function reconnectAfterQueryGoesStale(page: Page) {
  const now = await page.evaluate(() => Date.now());
  await page.clock.setFixedTime(new Date(now + 60_000));
  await page.evaluate(() => {
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
  });
}

test("주간 리포트는 재연결 시 최신 본문과 명단을 표시하고 저장 전의 늦은 조회를 버린다", async ({ page }) => {
  await prepareWeeklyGuide(page);
  const student = (id: number) => ({
    enrollment_id: id, student_id: id, student_name: `명단 학생 ${id}`, completion_percent: null,
    exam_feedback: "", homework_feedback: "", dimensions: {}, published_at: null,
  });
  let stored = { ...weeklyReport, students: [student(1)], common: { ...emptyCommon, this_lesson: "첫 기록" } };
  let hold: Promise<void> | undefined;
  const writes: number[] = [];
  await page.route(weeklyReportApi + "preview/", route => route.fulfill({ json: {
    token: "qa-read-sync", eligible_count: 1, recipients: [{
      enrollment_id: 2, student_name: "명단 학생 2", eligible: true, body: stored.common.this_lesson, reason: "",
    }],
  } }));
  await page.route(weeklyReportApi, async route => {
    if (route.request().method() === "PUT") {
      const { version, common } = route.request().postDataJSON();
      writes.push(version);
      if (version !== stored.version) return route.fulfill({ status: 409, json: { detail: "버전 충돌" } });
      stored = { ...stored, version: version + 1, common };
      return route.fulfill({ json: stored });
    }
    const snapshot = stored;
    if (hold) await hold;
    return route.fulfill({ json: snapshot });
  });
  await openWeeklyGuide(page);
  const field = page.getByLabel("이번 수업 내용");
  await expect(field).toHaveValue("첫 기록");
  stored = { ...stored, version: 1, common: { ...emptyCommon, this_lesson: "다른 담당자가 저장한 내용" } };
  await reconnectAfterQueryGoesStale(page);
  await expect(field).toHaveValue("다른 담당자가 저장한 내용");
  stored = { ...stored, students: [student(2)] }; // 명단 변경은 리포트 version을 올리지 않는다.
  await reconnectAfterQueryGoesStale(page);
  await expect(page.getByRole("checkbox", { name: "명단 학생 2", exact: true })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "명단 학생 1", exact: true })).toHaveCount(0);
  await page.getByRole("checkbox", { name: "명단 학생 2", exact: true }).check();
  await page.getByRole("button", { name: "학생별 미리보기" }).click();
  const signedBody = page.locator("pre").filter({ hasText: "다른 담당자가 저장한 내용" });
  await expect(signedBody).toBeVisible();
  stored = { ...stored, version: 2, common: { ...emptyCommon, this_lesson: "미리보기 도중 변경된 내용" } };
  const reportRead = () => page.waitForResponse(res => res.request().method() === "GET" && res.url().endsWith(`/sessions/${SESSION_ID}/weekly-guide/`));
  const previewRead = reportRead();
  await reconnectAfterQueryGoesStale(page);
  await previewRead;
  await expect(signedBody).toBeVisible();
  await page.getByRole("button", { name: "작성으로 돌아가기" }).click();
  await expect(field).toHaveValue("미리보기 도중 변경된 내용");
  await field.fill("조교가 저장한 내용");
  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(3, 3));
  stored = { ...stored, students: [student(2), student(3)] };
  const draftRead = reportRead();
  await reconnectAfterQueryGoesStale(page);
  await draftRead;
  await expect(field).toHaveValue("조교가 저장한 내용");
  await expect(field).toBeFocused();
  expect(await field.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(3);
  let release!: () => void;
  hold = new Promise<void>(resolve => { release = resolve; });
  const pending = page.waitForRequest(req => req.method() === "GET" && req.url().endsWith(`/sessions/${SESSION_ID}/weekly-guide/`));
  await reconnectAfterQueryGoesStale(page);
  const request = await pending;
  try {
    await page.getByRole("button", { name: "작성 내용 저장" }).click();
    await expect(page.getByText("작성한 내용을 저장했습니다.", { exact: true })).toBeVisible();
  } finally {
    release(); hold = undefined;
  }
  const response = await request.response();
  await response?.finished();
  await page.getByRole("button", { name: "출결 안내", exact: true }).click();
  await page.getByRole("button", { name: "주간 리포트", exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("task")).toBe("report");
  await expect(field).toHaveValue("조교가 저장한 내용");
  expect(writes).toEqual([2]);
});

test("강의별 담당자 권한이 남아 있는 이전 응답도 직원 권한 설정을 열지 않는다", async ({ page }) => {
  await prepareWeeklyGuide(page);
  await page.route(weeklyReportApi, route => route.fulfill({ json: { ...weeklyReport, can_manage_grants: true } }));
  const grants: string[] = [];
  page.on("request", req => {
    if (new URL(req.url()).pathname.endsWith("/weekly-guide/grants/")) grants.push(req.method());
  });
  await openWeeklyGuide(page);
  await expect(page.getByText("이 강의의 발송 담당자 관리", { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel("이번 수업 내용")).toBeVisible();
  await expect(page.getByText("이 강의의 발송 담당자 관리", { exact: true })).toHaveCount(0);
  expect(grants).toEqual([]);
});

for (const width of [1366, 390]) {
  test(`주간 리포트 재조회 오류에서 작성과 포커스를 보존하고 권한·차시 소실 시 닫는다 (${width}px)`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await prepareWeeklyGuide(page);
    let status = 200;
    let stored = weeklyReport;
    await page.route(weeklyReportApi, route => {
      if (status === 200 && route.request().method() === "PUT") {
        stored = { ...stored, common: route.request().postDataJSON().common, version: stored.version + 1 };
      }
      return route.fulfill({ status, json: status === 200 ? stored : { detail: "조회할 수 없습니다." } });
    });
    await openWeeklyGuide(page);
    const field = page.getByLabel("이번 수업 내용");
    await field.fill("작성 중인 수업");
    await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 2));
    status = 503;
    await reconnectAfterQueryGoesStale(page);
    await expect(page.getByText("작성 중인 내용은 이 화면에 유지됩니다.", { exact: false })).toBeVisible();
    await expect(field).toHaveValue("작성 중인 수업");
    await expect(field).toBeFocused();
    expect(await field.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(2);
    await page.screenshot({ path: info.outputPath(`report-retry-${width}.png`) });
    status = 200;
    const retry = page.getByRole("button", { name: "다시 확인", exact: true });
    await retry.click();
    await expect(retry).toHaveCount(0);
    await expect(field).toHaveValue("작성 중인 수업");
    await page.getByRole("button", { name: "작성 내용 저장" }).click();
    await expect(page.getByText("작성한 내용을 저장했습니다.", { exact: true })).toBeVisible();
    // Keep both clicks in one turn so the second sees the previous render's buttons.
    const tasks = page.getByRole("group", { name: "알림 선택" });
    const transitions = await tasks.evaluate(group => {
      const [attendance, report] = Array.from(group.querySelectorAll("button"));
      const task = () => new URLSearchParams(window.location.search).get("task");
      attendance.click();
      const first = task();
      report.click();
      return [first, task()];
    });
    expect(transitions).toEqual(["attendance", "report"]);
    await expect(tasks.getByRole("button", { name: "주간 리포트" })).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect.poll(() => new URL(page.url()).searchParams.get("task")).toBe("report");
    await expect(field).toHaveValue("작성 중인 수업");

    for (const denied of [403, 404]) {
      await field.fill("저장하지 않은 다음 입력");
      status = denied;
      await reconnectAfterQueryGoesStale(page);
      await expect(field).toHaveCount(0);
      await expect(retry).toBeVisible();
      await expect(page.getByRole("alert")).toContainText("조회할 수 없습니다.");
      await expect(page.getByText("발송 담당자 지정을 요청", { exact: false })).toHaveCount(0);
      status = 501;
      const deniedRetry = page.waitForResponse(response => response.url().endsWith(`/sessions/${SESSION_ID}/weekly-guide/`) && response.status() === 501);
      await retry.click();
      await deniedRetry;
      await expect(field).toHaveCount(0);
      status = 200;
      await retry.click();
      await expect(field).toHaveValue("작성 중인 수업");
    }
    await page.route("**/api/v1/token/refresh/", route => route.fulfill({ status: 401, json: { detail: "세션이 만료되었습니다." } }));
    status = 401;
    const signIn = page.waitForURL(url => url.pathname.startsWith("/login"), { waitUntil: "commit" });
    await reconnectAfterQueryGoesStale(page);
    await signIn;
    await expect(field).toHaveCount(0);
  });

  test(`출결 자동 발송 설정은 저장 응답을 반영하고 이전 조회가 응답해도 유지된다 (${width}px)`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await prepareWeeklyGuide(page);
    await page.route(weeklyReportApi, route => route.fulfill({ json: weeklyReport }));
    let plan = { enabled: false, default_time: "", version: 0, checked: 2, unchecked: 1, accepted: 0, excluded: 0, state: "disabled", due_at: null, detail: "" };
    let reads = 0;
    let rejectWrite = true;
    let delayRead = false;
    let releaseRead!: () => void;
    const delayed = new Promise<void>(resolve => { releaseRead = resolve; });
    const versions: number[] = [];
    await page.route(`**/api/v1/lectures/weekly-guide/${SESSION_ID}/attendance/`, async route => {
      if (route.request().method() === "PUT") {
        const { version, enabled, default_time } = route.request().postDataJSON();
        versions.push(version);
        if (rejectWrite) return route.fulfill({ status: 409, json: { detail: "설정을 저장하지 못했습니다." } });
        if (version !== plan.version) return route.fulfill({ status: 409, json: { detail: "버전 충돌" } });
        plan = { ...plan, enabled, default_time, version: version + 1 };
      } else {
        reads++;
        if (delayRead) {
          const beforeWrite = plan;
          await delayed;
          return route.fulfill({ json: beforeWrite });
        }
      }
      return route.fulfill({ json: plan });
    });
    await openWeeklyGuide(page, true);
    const time = page.getByLabel("기본 수업 시작 시각");
    const enable = page.getByRole("button", { name: "이 강의 자동 발송 켜기" });
    await time.fill("19:00");
    await enable.click();
    await expect(page.getByRole("alert")).toContainText("설정을 저장하지 못했습니다.");
    await expect(time).toHaveValue("19:00");
    rejectWrite = false;
    await enable.click();
    await expect(page.getByText("이 강의 자동 발송 켜짐", { exact: true })).toBeVisible();
    await expect(time).toHaveValue("19:00");
    expect(reads).toBe(1);
    await page.screenshot({ path: info.outputPath(`attendance-rule-${width}.png`) });
    delayRead = true;
    await reconnectAfterQueryGoesStale(page);
    await expect.poll(() => reads).toBe(2);
    await page.getByRole("button", { name: "자동 발송 끄기" }).click();
    await expect(page.getByText("이 강의 자동 발송 꺼짐", { exact: true })).toBeVisible();
    releaseRead();
    await enable.click();
    await expect(page.getByText("이 강의 자동 발송 켜짐", { exact: true })).toBeVisible();
    expect(versions).toEqual([0, 0, 1, 2]);
    expect(reads).toBe(2);
    await page.reload();
    await expect(page.getByText("이 강의 자동 발송 켜짐", { exact: true })).toBeVisible();
    await expect(time).toHaveValue("19:00");
    expect(reads).toBe(3);
  });
}

test("주간 리포트는 선택한 수신자를 기억하고 저장 중 명단에서 빠진 학생을 미리보기에서 제외한다", async ({ page }) => {
  await prepareWeeklyGuide(page);
  let students = ["첫학생", "둘째학생"].map((student_name, index) => ({
    enrollment_id: 3001 + index, student_id: 2001 + index, student_name, completion_percent: null,
    homework_feedback: "", exam_feedback: "", dimensions: {}, published_at: null,
  }));
  let common = emptyCommon;
  const previews: number[][] = [];
  await page.route(`**/api/v1/results/admin/sessions/${SESSION_ID}/weekly-guide/**`, route => {
    const request = route.request();
    if (new URL(request.url()).pathname.endsWith("/preview/")) {
      const ids: number[] = request.postDataJSON().enrollment_ids;
      previews.push(ids);
      const recipients = students.filter(s => ids.includes(s.enrollment_id)).map(s => ({ ...s, eligible: true, body: "주간 안내", reason: "" }));
      return route.fulfill({ json: { token: "qa-preview", recipients, eligible_count: recipients.length } });
    }
    if (request.method() === "PUT") {
      common = request.postDataJSON().common;
      students = students.slice(1);
    }
    return route.fulfill({ json: { session_id: SESSION_ID, lecture_id: LECTURE_ID, version: 2 - students.length,
      can_manage_grants: false, common, students } });
  });
  await openWeeklyGuide(page);
  const first = page.getByRole("checkbox", { name: "첫학생", exact: true });
  await first.uncheck();
  await page.reload();
  await expect(first).not.toBeChecked();
  await first.check();
  await page.getByLabel("이번 수업 내용").fill("첫 수업");
  await page.getByRole("button", { name: "저장하고 미리보기" }).click();
  await expect(page.getByLabel("미리볼 학생").locator("option")).toHaveText(["둘째학생"]);
  expect(previews).toEqual([[3002]]);
  await page.getByRole("button", { name: "작성으로 돌아가기" }).click();
  await page.getByLabel("이번 수업 내용").fill("수업 내용 수정");
  await page.getByRole("button", { name: "저장하고 미리보기" }).click();
  await expect(page.getByRole("alert")).toContainText("선택한 학생이 현재 수강생 명단에 없습니다");
  await expect(page.getByRole("button", { name: "학생별 미리보기" })).toBeDisabled();
  expect(previews).toEqual([[3002]]);
});

async function prepareLargeWeeklyGuide(page: Page, count: number) {
  await prepareWeeklyGuide(page);
  const students = Array.from({ length: count }, (_, i) => ({
    enrollment_id: i + 1, student_id: 2001 + i, student_name: `학생 ${i + 1}`,
    completion_percent: 80, homework_feedback: "", exam_feedback: "", dimensions: {},
  }));
  const published = new Set([count]);
  const previews: number[][] = [];
  const confirmed: number[][] = [];
  const mock = { students, published, previews, confirmed, eligible: true, rosterStatus: 200 };
  await page.route(`**/api/v1/results/admin/sessions/${SESSION_ID}/weekly-guide/**`, route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/preview/")) {
      const ids: number[] = request.postDataJSON().enrollment_ids;
      if (!ids.length || ids.length > 100) return route.fulfill({ status: 400, json: { detail: "수신 인원 초과" } });
      const token = String(previews.push(ids));
      const recipients = students.filter(s => ids.includes(s.enrollment_id)).map(s => ({
        ...s, eligible: mock.eligible, body: "주간 안내", reason: mock.eligible ? "" : "발송 가능한 학부모 연락처가 없습니다.",
      }));
      return route.fulfill({ json: { token: mock.eligible ? token : null, recipients, eligible_count: mock.eligible ? recipients.length : 0 } });
    }
    if (path.endsWith("/confirm/")) {
      const ids = previews[Number(request.postDataJSON().token) - 1];
      confirmed.push(ids);
      for (const id of ids) published.add(id);
      return route.fulfill({ json: { accepted_count: ids.length } });
    }
    if (mock.rosterStatus !== 200) return route.fulfill({ status: mock.rosterStatus, json: { detail: "명단을 조회하지 못했습니다." } });
    return route.fulfill({ json: { ...weeklyReport, students: students.map(s => ({
      ...s, published_at: published.has(s.enrollment_id) ? "2026-12-01T00:00:00Z" : null,
    })) } });
  });
  return mock;
}

test("주간 리포트는 101명 선택을 100명과 1명으로 나누어 미리보고 접수한다", async ({ page }, info) => {
  const mock = await prepareLargeWeeklyGuide(page, 102);
  mock.eligible = false;
  const { students, previews, confirmed } = mock;
  await openWeeklyGuide(page);
  const preview = page.getByRole("button", { name: "학생별 미리보기" });
  const selectUnsent = page.getByRole("button", { name: "미접수 학생 101명만 선택" });
  const lastPublished = page.getByRole("checkbox", { name: "학생 102", exact: true });
  await expect(page.getByText("한 번에 100명까지", { exact: false })).toBeVisible();
  await expect(lastPublished).not.toBeChecked();
  await page.getByRole("checkbox", { name: "전체 선택 · 101명 선택" }).check();
  await expect(lastPublished).toBeChecked();
  await selectUnsent.click();
  await expect(lastPublished).not.toBeChecked();

  const firstBatch = students.slice(0, 100).map(s => s.enrollment_id);
  await preview.click();
  await expect(page.getByRole("button", { name: "학부모에게 0건 발송" })).toBeDisabled();
  await page.getByRole("button", { name: "제외된 100명 건너뛰기" }).click();
  await expect(page.getByRole("checkbox", { name: "전체 선택 · 1명 선택" })).toBeVisible();
  expect(confirmed).toEqual([]);

  mock.eligible = true;
  await selectUnsent.click();
  await preview.click();
  await expect(page.getByLabel("미리볼 학생").locator("option")).toHaveCount(100);
  const sendBatch = page.getByRole("button", { name: "학부모에게 100건 발송" });
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  const label = sendBatch.locator(".ds-button__label");
  expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(await sendBatch.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  expect(await page.locator("html").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  if (viewport) await page.setViewportSize(viewport);
  await page.screenshot({ path: info.outputPath("weekly-batch-preview.png") });
  await sendBatch.click();
  await expect(page.getByRole("status").filter({ hasText: "남은 1명" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "학생 101", exact: true })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "학생 1", exact: true })).not.toBeChecked();
  await preview.click();
  await expect(page.getByLabel("미리볼 학생").locator("option")).toHaveText(["학생 101"]);
  await page.getByRole("button", { name: "학부모에게 1건 발송" }).click();
  await expect(preview).toBeDisabled();
  await expect(lastPublished).not.toBeChecked();
  expect(previews).toEqual([firstBatch, firstBatch, [101]]);
  expect(confirmed).toEqual([firstBatch, [101]]);
});

test("주간 리포트는 다음 묶음의 명단 조회를 복구하고 그사이 발송된 학생을 제외한다", async ({ page }) => {
  const mock = await prepareLargeWeeklyGuide(page, 103);
  await openWeeklyGuide(page);
  await page.getByRole("checkbox", { name: "전체 선택 · 102명 선택" }).check();
  const preview = page.getByRole("button", { name: "학생별 미리보기" });
  await preview.click();
  await expect(page.getByLabel("미리볼 학생").locator("option")).toHaveCount(100);
  mock.published.add(101);
  mock.students.splice(101, 1); // 수강 해제된 102번, 마지막 103번은 원래 선택한 재발송 대상이다.
  mock.rosterStatus = 503;
  await page.getByRole("button", { name: "학부모에게 100건 발송" }).click();
  const retry = page.getByRole("button", { name: "남은 학생 다시 확인" });
  await expect(retry).toBeVisible();
  await expect(preview).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText: "100건이 접수" })).toBeVisible();
  await retry.click();
  await expect(page.getByText("명단을 조회하지 못했습니다.", { exact: true })).toBeVisible();
  expect(mock.confirmed).toHaveLength(1);
  mock.rosterStatus = 200;
  await retry.click();
  await expect(page.getByRole("status").filter({ hasText: "2명은 선택에서 제외" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "학생 101", exact: true })).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: "학생 103", exact: true })).toBeChecked();
  await preview.click();
  await expect(page.getByLabel("미리볼 학생").locator("option")).toHaveText(["학생 103"]);
  await page.getByRole("button", { name: "학부모에게 1건 발송" }).click();
  await expect(preview).toBeDisabled();
  expect(mock.confirmed).toEqual([Array.from({ length: 100 }, (_, i) => i + 1), [103]]);

  await page.getByRole("checkbox", { name: "학생 103", exact: true }).check();
  mock.students.pop(); // 불완전한 200 응답도 발송·건너뛰기로 진행하지 않는다.
  await preview.click();
  await expect(page.getByRole("alert")).toContainText("선택한 학생과 미리보기 명단이 다릅니다");
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "최근 저장 내용 불러오기" }).click();
  await expect(page.getByRole("checkbox", { name: "학생 103", exact: true })).toHaveCount(0);
  await expect(preview).toBeDisabled();
  expect(mock.confirmed).toHaveLength(2);
});

test("차시 헤더 집계는 탭 이동에도 남고 공지는 커뮤니티로 튕기지 않는다", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  const state = createState();
  await openAttendance(page, state);

  const headerSummary = page.locator('[aria-label^="차시 출결 집계:"]');
  await expect(headerSummary).toContainText("총2");
  await expect(page.locator(".domain-layout__title")).toHaveCount(1);
  await expect(page.getByRole("navigation", { name: "상위 경로" }).getByRole("link").first()).toHaveAttribute("href", "/workspace/lectures");
  await page.screenshot({ path: testInfo.outputPath("session-attendance-1366.png"), fullPage: true });

  await page.getByRole("tab", { name: "공지·게시판" }).click();
  await expect(page).toHaveURL(new RegExp(
    `/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/notice\\?`,
  ));
  await expect(page).not.toHaveURL(/\/workspace\/community\/notice/);
  await expect(page.locator(".notice-tree--embedded")).toBeVisible();
  await expect(page.getByRole("tab", { name: "공지·게시판" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".notice-tree__nav")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "공지사항" })).toBeVisible();
  await expect(headerSummary).toContainText("미입력1");
  await expect(headerSummary).toContainText("결석1");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("tab", { name: "공지·게시판" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('[aria-label^="차시 출결 집계:"]')).toBeVisible();
  await expect(page.locator(".notice-tree--embedded > .qna-inbox__list")).toBeVisible();
  await expect(page.locator(".notice-tree--embedded > .qna-inbox__thread")).toBeHidden();
  await expect.poll(() => page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  )).toBe(true);
  const tabs = await page.getByRole("tab").evaluateAll(elements => elements.map(element => element.getBoundingClientRect().top));
  expect(Math.max(...tabs) - Math.min(...tabs)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath("session-notice-summary-390.png"), fullPage: true });
  await page.getByRole("tab", { name: "출결", exact: true }).click();
  const firstRow = page.locator("tbody tr").first();
  await expect(firstRow.getByRole("group", { name: /출결 상태 선택$/ }).getByRole("button")).toHaveCount(11);
  await page.screenshot({ path: testInfo.outputPath("attendance-density-390.png"), fullPage: true });
});

test("출석 명단은 이름 가나다순이 기본이고 계정별 정렬 선택을 새로고침 후에도 유지한다", async ({ page }) => {
  const state = createState();
  await openAttendance(page, state);

  const headerSummary = page.locator('[aria-label^="차시 출결 집계:"]');
  await expect(headerSummary).toContainText("총2");
  await expect(headerSummary).toContainText("미입력1");
  await expect(headerSummary).toContainText("결석1");

  const studentLinks = page.locator('tbody a[aria-label$=" 학생 상세 열기"]');
  await expect(studentLinks).toHaveCount(2);
  await expect(studentLinks.nth(0)).toHaveAttribute("aria-label", "결석학생 학생 상세 열기");
  await expect(page.getByRole("columnheader", { name: /이름/ })).toHaveAttribute("aria-sort", "ascending");
  await expect.poll(() => state.attendanceOrderings).toContain("name");

  await page.getByRole("columnheader", { name: /이름/ }).click();
  await expect(studentLinks.nth(0)).toHaveAttribute("aria-label", "미입력학생 학생 상세 열기");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("attendance:sort:hakwonplus:user:12"))).toBe("-name");
  await expect.poll(() => state.attendanceOrderings).toContain("-name");

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: "수강생 등록" }).first()).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /이름/ })).toHaveAttribute("aria-sort", "descending");
  await expect(studentLinks.nth(0)).toHaveAttribute("aria-label", "미입력학생 학생 상세 열기");
});

test("이전 상태순 설정은 이름순으로 복구하고 출결 저장 뒤에도 학생 행을 고정한다", async ({ page }) => {
  const state = createState();
  await page.addInitScript(() => {
    localStorage.setItem("attendance:sort:hakwonplus:user:12", "status");
  });
  await openAttendance(page, state);

  const studentLinks = page.locator('tbody a[aria-label$=" 학생 상세 열기"]');
  await expect(studentLinks.nth(0)).toHaveAttribute("aria-label", "결석학생 학생 상세 열기");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("attendance:sort:hakwonplus:user:12"))).toBe("name");
  await expect(page.getByRole("columnheader", { name: /출결 상태/ })).not.toHaveAttribute("aria-sort");

  await chooseAttendanceStatus(page, "결석학생", "지각");
  await expect.poll(() => state.attendanceStatusUpdates).toEqual([{ id: 502, status: "LATE" }]);
  await expect(studentLinks.nth(0)).toHaveAttribute("aria-label", "결석학생 학생 상세 열기");
  await expect.poll(() => state.attendanceOrderings.at(-1)).toBe("name");
});

for (const width of [1366, 390]) {
  test(`출결 검색 응답 후 다시 누르지 않고 이름을 이어 쓴다 (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openAttendance(page, createState(), { letterSuffixNames: true, includePresentStudent: true });
    const search = page.getByPlaceholder("이름 / 전화번호 검색", { exact: true });
    const names = page.locator('tbody a[aria-label$=" 학생 상세 열기"]');
    await expect(names).toHaveCount(3);
    await search.fill("김");
    await expect(names).toHaveCount(2);
    await expect(search).toBeFocused();
    await page.keyboard.insertText("가온A");
    await expect(search).toHaveValue("김가온A");
    await expect(names).toHaveCount(1);
    await expect(names).toHaveAttribute("aria-label", "김가온A 학생 상세 열기");
    await expect(search).toBeFocused();
  });

  test(`A·B 접미사 이름은 가나다순으로 복귀하고 새로고침 후 유지한다 (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    const state = createState();
    await openAttendance(page, state, { letterSuffixNames: true, includePresentStudent: true });
    const names = page.locator('tbody a[aria-label$=" 학생 상세 열기"]');
    const expected = ["김가온A 학생 상세 열기", "김가온B 학생 상세 열기", "황가온 학생 상세 열기"];
    await expect.poll(() => names.evaluateAll((links) => links.map((link) => link.getAttribute("aria-label")))).toEqual(expected);
    await page.getByRole("columnheader", { name: /이름/ }).click();
    await expect(names.first()).toHaveAttribute("aria-label", "황가온 학생 상세 열기");
    const alphabetical = page.getByRole("button", { name: "가나다순", exact: true });
    await alphabetical.focus();
    await page.keyboard.press("Enter");
    await expect(alphabetical).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => names.evaluateAll((links) => links.map((link) => link.getAttribute("aria-label")))).toEqual(expected);
    await page.reload();
    await expect(alphabetical).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => names.evaluateAll((links) => links.map((link) => link.getAttribute("aria-label")))).toEqual(expected);
    await page.getByRole("button", { name: "미도착 우선", exact: true }).click();
    await expect(names.nth(1)).toHaveAttribute("aria-label", "황가온 학생 상세 열기");
    await alphabetical.click();
    await expect.poll(() => names.evaluateAll((links) => links.map((link) => link.getAttribute("aria-label")))).toEqual(expected);
    await expect(alphabetical).toBeInViewport();
    expect(await page.locator("html").evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`attendance-letter-suffix-${width}.png`), fullPage: true });
    await names.first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`attendance-letter-suffix-roster-${width}.png`), fullPage: true });
  });

  test(`출결 정렬 조회와 저장 후 재조회 실패를 같은 조건으로 복구한다 (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const state = createState();
    await openAttendance(page, state, { includePresentStudent: true });
    const toggle = page.getByRole("button", { name: "미도착 우선", exact: true });
    const studentLinks = page.locator('tbody a[aria-label$=" 학생 상세 열기"]');
    state.failAttendanceRead = true;
    await toggle.click();
    const error = page.getByText("출결 데이터를 불러올 수 없습니다.", { exact: true });
    await expect(error).toBeVisible();
    await expect(page.getByText("이 차시에 수강생이 없습니다.", { exact: true })).toHaveCount(0);
    await expect(studentLinks).toHaveCount(0);
    state.failAttendanceRead = false;
    await page.getByRole("button", { name: "다시 시도", exact: true }).click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(studentLinks.nth(0)).toHaveAttribute("aria-label", "결석학생 학생 상세 열기");

    state.failAttendanceRead = true;
    await chooseAttendanceStatus(page, "결석학생", "현장");
    await expect.poll(() => state.attendanceStatusUpdates).toEqual([{ id: 502, status: "PRESENT" }]);
    await expect(error).toBeVisible();
    await expect(studentLinks).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath(`attendance-refresh-error-${width}.png`), fullPage: true });
    state.failAttendanceRead = false;
    await page.getByRole("button", { name: "다시 시도", exact: true }).click();
    await expect(studentLinks.nth(0)).toHaveAttribute("aria-label", "미입력학생 학생 상세 열기");
    await expect(studentLinks.nth(2)).toHaveAttribute("aria-label", "결석학생 학생 상세 열기");
    expect(state.attendanceStatusUpdates).toHaveLength(1);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(studentLinks.nth(2)).toHaveAttribute("aria-label", "결석학생 학생 상세 열기");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test(`출결 마지막 페이지에서 제외 후 유효한 명단으로 돌아간다 (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = createState();
    await openAttendance(page, state, { attendanceRosterSize: 51, emptyPageInsteadOf404: width === 390 });
    await page.getByRole("button", { name: "2", exact: true }).click();
    await page.getByRole("checkbox", { name: "이도윤 선택" }).check();
    await openAttendanceTools(page);
    await page.getByRole("button", { name: "삭제", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "삭제", exact: true }).click();
    await expect(page.getByRole("checkbox", { name: "보관학생0 선택" })).toBeVisible();
    await expect(page.getByRole("button", { name: "2", exact: true })).toHaveCount(0);
    await expect(page.getByText("총 50명", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("checkbox", { name: "보관학생0 선택" })).toBeVisible();
    expect(state.attendanceDeleteCalls).toEqual([503]);
    expect(state.attendanceTableRequests.at(-1)?.page).toBe(1);
  });

  test(`출결 여러 페이지에서 선택한 학생 모두 수업결과 발송 전에 확인한다 (${width}px)`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const state = createState();
    await openAttendance(page, state, { attendanceRosterSize: 51, activePair: true });
    const checks: number[][] = [];
    let missingScore = true;
    await page.route("**/api/v1/results/admin/sessions/9902/scores/**", route => route.fulfill({ json: {
      meta: { session_title: "안전 검증 2차시", lecture_title: "일괄 작업 안전반", lecture_id: LECTURE_ID, exams: [], homeworks: [] },
      rows: (missingScore ? [2002] : [2001, 2002]).map(student_id => ({
        student_id, enrollment_id: student_id + 1000, student_name: student_id === 2001 ? "김가람" : "이도윤",
        exams: [], homeworks: [], updated_at: "2026-09-13T00:00:00Z",
      })),
    } }));
    await page.route("**/api/v1/messaging/**", route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/templates/")) return route.fulfill({ json: [{
        id: 901, name: "수업 안내", category: "grades", subject: "", body: "#{학생이름} 학생의 수업 안내입니다.",
        is_system: false, is_user_default: true, updated_at: "2026-09-13T00:00:00Z",
      }] });
      if (path.endsWith("/send/preflight/")) {
        const payload = route.request().postDataJSON();
        checks.push(payload.student_ids);
        return route.fulfill({ json: {
          ok: true, can_send: true, mode: "now", send_to: payload.send_to,
          recipient: { selected: 2, resolved: 2, valid_phone: 2, skipped_no_phone: 0, duplicate_phone: 0, unique_phone: 2, invalid_or_deleted: 0, limit: 500 },
          template: { ok: true, source: "unified", name: "성적 안내", solapi_template_id: "E2E_GRADES", solapi_status: "APPROVED", uses_unified_template: true },
          preview_recipients: payload.student_ids.map((student_id: number) => ({
            student_id, student_name: student_id === 2001 ? "김가람" : "이도윤",
            phone: "010****" + student_id, excluded: false, exclude_reason: "",
            full_message_body: payload.alimtalk_extra_vars_per_student[student_id]._body_subst,
          })), blockers: [], warnings: [], limits: { hourly_limit: 500, sent_last_hour: 0, remaining_this_hour: 500 },
        } });
      }
      return route.fallback();
    });
    await page.getByRole("checkbox", { name: "김가람 선택" }).check();
    await page.getByRole("button", { name: "2", exact: true }).click();
    const second = page.getByRole("checkbox", { name: "이도윤 선택" });
    await expect(second).toBeVisible();
    const all = page.getByRole("checkbox", { name: "현재 페이지 전체 선택", exact: true });
    await all.check();
    await expect(page.getByText("2명 선택됨", { exact: true })).toBeVisible();
    await expect(page.getByText("현재 목록 밖 1명 포함", { exact: true })).toBeVisible();
    await all.uncheck();
    await expect(page.getByText("1명 선택됨", { exact: true })).toBeVisible();
    await second.check();
    await expect(page.getByText("2명 선택됨", { exact: true })).toBeVisible();
    if (width === 1366) {
      await page.setViewportSize({ width: 1100, height: 900 });
      await expect(page.getByText("현재 목록 밖 1명 포함", { exact: true })).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: info.outputPath("attendance-selection-1100.png"), animations: "disabled" });
      await page.setViewportSize({ width, height: 900 });
    }
    await page.getByRole("button", { name: "선택한 학생 작업" }).click();
    const send = page.getByRole("button", { name: "수업결과 발송", exact: true });
    await send.click();
    const error = page.getByRole("alert").filter({ hasText: /선택한 학생.*성적 명단/ });
    await expect(error).toBeVisible();
    expect(checks).toEqual([]);
    missingScore = false;
    await send.click();
    const modal = page.getByRole("dialog", { name: /^알림톡 발송/ });
    await expect(modal).toBeVisible();
    await expect(modal.getByText(/일괄 발송 · 2명/)).toBeVisible();
    await expect(error).toHaveCount(0);
    await expect.poll(() => checks.length).toBeGreaterThan(0);
    for (const recipients of checks) expect(recipients).toEqual([2001, 2002]);
    await modal.getByRole("button", { name: "보낼 내용 확인", exact: true }).click();
    const review = page.getByRole("dialog", { name: "보내기 전 마지막 확인" });
    await expect(review.getByRole("button", { name: "발송하기", exact: true })).toBeEnabled();
    expect(state.attendanceDeleteCalls).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`attendance-recipients-${width}.png`), animations: "disabled" });
  });

  test(`뒤쪽 페이지에서 정렬을 바꾸면 첫 페이지만 조회한다 (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const state = createState();
    await openAttendance(page, state, { attendanceRosterSize: 51 });
    await page.getByRole("button", { name: "2", exact: true }).click();
    await expect(page.locator('tbody a[aria-label="이도윤 학생 상세 열기"]')).toBeVisible();
    state.attendanceTableRequests.length = 0;
    await page.getByRole("button", { name: "미도착 우선", exact: true }).click();
    await expect(page.locator('tbody a[aria-label="보관학생0 학생 상세 열기"]')).toBeVisible();
    expect(state.attendanceTableRequests).toEqual([{ page: 1, ordering: "not_arrived" }]);
  });

  test(`미도착 우선 선택은 저장되고 출결 실패 복구 후 전체 명단 순서를 갱신한다 (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const state = createState();
    await openAttendance(page, state, { includePresentStudent: true });
    const studentLinks = page.locator('tbody a[aria-label$=" 학생 상세 열기"]');
    const toggle = page.getByRole("button", { name: "미도착 우선", exact: true });
    await expect(studentLinks.nth(0)).toHaveAttribute("aria-label", "가나다학생 학생 상세 열기");
    await toggle.focus();
    await page.keyboard.press("Space");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => state.attendanceOrderings.at(-1)).toBe("not_arrived");
    await expect(studentLinks.nth(0)).toHaveAttribute("aria-label", "결석학생 학생 상세 열기");
    await expect(studentLinks.nth(1)).toHaveAttribute("aria-label", "미입력학생 학생 상세 열기");
    await expect(studentLinks.nth(2)).toHaveAttribute("aria-label", "가나다학생 학생 상세 열기");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(studentLinks.nth(0)).toHaveAttribute("aria-label", "결석학생 학생 상세 열기");

    const markPresent = () => chooseAttendanceStatus(page, "결석학생", "현장");
    state.failStatusUpdate = true;
    await markPresent();
    await expect(page.getByText("출석 상태 변경에 실패했습니다. 다시 시도해 주세요.", { exact: true })).toBeVisible();
    await expect(studentLinks.nth(0)).toHaveAttribute("aria-label", "결석학생 학생 상세 열기");
    state.failStatusUpdate = false;
    await markPresent();
    await expect.poll(() => state.attendanceStatusUpdates).toEqual([{ id: 502, status: "PRESENT" }]);
    await expect(studentLinks.nth(0)).toHaveAttribute("aria-label", "미입력학생 학생 상세 열기");
    await expect(studentLinks.nth(1)).toHaveAttribute("aria-label", "가나다학생 학생 상세 열기");
    await expect(studentLinks.nth(2)).toHaveAttribute("aria-label", "결석학생 학생 상세 열기");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(studentLinks.nth(0)).toHaveAttribute("aria-label", "미입력학생 학생 상세 열기");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`attendance-not-arrived-${width}.png`), fullPage: true });
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(studentLinks.nth(0)).toHaveAttribute("aria-label", "가나다학생 학생 상세 열기");
    expect(await page.evaluate(() => localStorage.getItem("attendance:sort:hakwonplus:user:12"))).toBe("name");
  });
}

test("모든 출결 버튼이 명단에 노출되고 결석 계열과 현장을 구분한다", async ({ page }, testInfo) => {
  const state = createState();
  await page.setViewportSize({ width: 1366, height: 900 });
  await openAttendance(page, state, { includePresentStudent: true });
  const choices = attendanceChoices(page, "결석학생");
  const absent = attendanceOption(page, "결석학생", "결석");
  const present = attendanceOption(page, "결석학생", "현장");
  const late = attendanceOption(page, "결석학생", "지각");
  const selectedPresent = page.locator(".attendance-status-options").getByRole("button", {
    name: "현장", exact: true, pressed: true,
  });
  const labels = ["미입력", "현장", "영상", "보강", "지각", "조퇴", "결석", "출튀", "자료", "부재", "퇴원"];

  await expect(absent).toHaveAttribute("aria-pressed", "true");
  await expect(absent).toHaveCSS("background-color", "rgb(185, 28, 28)");
  await expect(selectedPresent).toHaveCSS("background-color", "rgb(21, 128, 61)");
  await expect(present).toHaveAttribute("data-tone", "success");
  for (const label of ["결석", "출튀", "부재", "퇴원"]) {
    await expect(attendanceOption(page, "결석학생", label)).toHaveAttribute("data-tone", "danger");
  }
  // 미선택 버튼은 상태 색을 칠하지 않아 선택된 하나만 눈에 띈다.
  for (const label of ["미입력", "현장", "출튀", "퇴원"]) {
    await expect(attendanceOption(page, "결석학생", label)).toHaveAttribute("aria-pressed", "false");
    await expect(attendanceOption(page, "결석학생", label)).toHaveCSS("background-color", "rgb(255, 255, 255)");
  }
  await expect(absent).toHaveCSS("color", "rgb(255, 255, 255)");
  await absent.click();
  expect(state.attendanceStatusUpdates).toEqual([]);
  await late.focus();
  await page.keyboard.press("Enter");
  await expect(late).toHaveAttribute("aria-pressed", "true");
  await expect(late).toBeFocused();
  await expect(page.locator('[aria-label^="차시 출결 집계:"]')).toContainText("지각1");

  for (const width of [1366, 1100, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(choices.getByRole("button")).toHaveText(labels);
    await expect(choices.getByRole("button", { pressed: true })).toHaveText("지각");
    const row = page.getByRole("row").filter({ has: choices });
    const first = page.locator("tbody tr").first();
    await first.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("attendance-direct-" + width + ".png") });
    await choices.evaluate(element => element.scrollIntoView({ block: "center", inline: "nearest" }));
    const name = row.getByRole("link", { name: "결석학생 학생 상세 열기" });
    await expect(name).toBeInViewport({ ratio: 1 });
    for (const label of labels) {
      await expect(attendanceOption(page, "결석학생", label)).toBeInViewport({ ratio: 0.98 });
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (width === 390) {
      expect((await present.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      const buttonRows = await choices.getByRole("button").evaluateAll(buttons => (
        new Set(buttons.map(button => button.getBoundingClientRect().top)).size
      ));
      expect(buttonRows).toBe(2);
      await expect(row.getByRole("button", { name: "결석학생 강의 메모 추가" })).toBeVisible();
      expect(await page.locator(".attendance-memo-container").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
  }
  await present.click();
  await expect(present).toHaveAttribute("aria-pressed", "true");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(present).toHaveAttribute("aria-pressed", "true");
  expect(state.attendanceStatusUpdates).toEqual([{ id: 502, status: "LATE" }, { id: 502, status: "PRESENT" }]);
});

test("출결 선택 저장 실패는 기존 선택을 보존하고 같은 버튼으로 재시도한다", async ({ page }) => {
  const state = createState({ failStatusUpdate: true });
  let releaseStatusUpdate = () => {};
  const statusUpdateReady = new Promise<void>((resolve) => { releaseStatusUpdate = resolve; });
  await page.setViewportSize({ width: 390, height: 844 });
  await openAttendance(page, state, { statusUpdateReady });
  const choices = attendanceChoices(page, "결석학생");
  const present = attendanceOption(page, "결석학생", "현장");
  await present.focus();
  await page.keyboard.press("Enter");
  try {
    await expect(choices.getByRole("button", { disabled: true })).toHaveCount(11);
    await expect(page.getByText("저장 중", { exact: true })).toBeVisible();
    await expect(present).toBeFocused();
    await expect(attendanceOption(page, "미입력학생", "현장")).toBeEnabled();
  } finally {
    releaseStatusUpdate();
  }
  await expect(page.getByText("출석 상태 변경에 실패했습니다. 다시 시도해 주세요.")).toBeVisible();
  await expect(attendanceOption(page, "결석학생", "결석")).toHaveAttribute("aria-pressed", "true");
  await expect(present).toBeEnabled();
  expect(state.attendanceStatusUpdates).toEqual([]);
  state.failStatusUpdate = false;
  await page.keyboard.press("Enter");
  await expect(present).toHaveAttribute("aria-pressed", "true");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(present).toHaveAttribute("aria-pressed", "true");
  expect(state.attendanceStatusUpdates).toEqual([{ id: 502, status: "PRESENT" }]);
});

test("차시 수강생은 선택 목록에서 undo/redo와 최종 확인 후 미입력으로 등록한다", async ({ page }) => {
  const state = createState();
  await openAttendance(page, state);
  await expect(page.getByRole("columnheader", { name: "등원 예정" })).toHaveCount(0);

  await page.getByRole("button", { name: "수강생 등록" }).first().click();
  await expect(page.getByText("차시 수강생 등록", { exact: true })).toBeVisible();
  await expect(page.getByLabel("등록 후 출결 시작 상태")).toContainText("등록 후 출결: 미입력");

  await page.getByRole("checkbox", { name: "김가람 선택" }).check();
  await page.getByRole("checkbox", { name: "이도윤 선택" }).check();
  await expect(page.getByText("2명 선택됨", { exact: true }).last()).toBeVisible();

  await page.getByRole("button", { name: "선택 되돌리기" }).click();
  await expect(page.getByText("1명 선택됨", { exact: true }).last()).toBeVisible();
  await page.getByRole("button", { name: "선택 다시 실행" }).click();
  await expect(page.getByText("2명 선택됨", { exact: true }).last()).toBeVisible();

  const reviewAndRegister = page.getByRole("button", { name: "2명 검토 후 등록" });
  await expect(reviewAndRegister).toBeEnabled();
  await page.evaluate(() => {
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
      .find((candidate) => candidate.textContent?.trim() === "2명 검토 후 등록");
    if (!button) throw new Error("수강등록 검토 버튼을 찾지 못했습니다.");
    button.click();
  });
  const confirmation = page.getByRole("alertdialog", { name: "차시 수강생으로 등록할까요?" });
  await expect(confirmation).toHaveCount(1);
  await expect(confirmation.getByText("김가람, 이도윤", { exact: true })).toBeVisible();
  await expect(confirmation.getByText("미입력", { exact: true })).toBeVisible();
  await expect(confirmation).toContainText("자동 수납 항목이 배정될 수 있습니다");
  await expect(confirmation.getByRole("button", { name: "취소" })).toBeVisible();
  expect(state.bulkCreatePayloads).toHaveLength(0);
  await confirmation.getByRole("button", { name: "2명 등록", exact: true }).click();

  await expect.poll(() => state.bulkCreatePayloads).toEqual([[2001, 2002]]);
  await expect(page.getByText("차시 수강생 등록", { exact: true })).toHaveCount(0);
});

test("직전 차시를 열면 미등록·활성 수강생만 자동 선택하고 최종 확인 뒤 등록한다", async ({ page }) => {
  const state = createState();
  await openAttendance(page, state, { previousRosterWithInactive: true });

  await page.getByRole("button", { name: "수강생 등록" }).first().click();
  const dialog = page.getByRole("dialog", { name: "차시 수강생 등록", exact: true });
  await expect(dialog.getByRole("checkbox", { name: "김가람 선택" })).toBeChecked();
  await expect(dialog.getByText(/추가 가능 1명.*이번 차시에 이미 등록 1명.*비활성·대기 수강생 1명 제외/)).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: "이도윤 선택" })).toHaveCount(0);
  await expect(dialog.getByRole("checkbox", { name: "미입력학생 선택" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "1명 검토 후 등록" })).toBeEnabled();
  expect(state.bulkCreatePayloads).toEqual([]);

  await page.getByRole("button", { name: "1명 검토 후 등록" }).click();
  const confirmation = page.getByRole("alertdialog", { name: "차시 수강생으로 등록할까요?" });
  await expect(confirmation).toContainText("김가람");
  await expect(confirmation).not.toContainText("이도윤");
  await expect(confirmation).not.toContainText("미입력학생");
  expect(state.bulkCreatePayloads).toEqual([]);
  await confirmation.getByRole("button", { name: "1명 등록", exact: true }).click();

  await expect.poll(() => state.bulkCreatePayloads).toEqual([[2001]]);
  await expect.poll(() => state.lectureEnrollmentPageSizes).toContain("500");
});

test("첫 차시에는 강의 수강생 후보만 보이고 학원 명부는 명시적으로 연다", async ({ page }) => {
  const state = createState();
  await openAttendance(page, state, { firstSession: true });
  const previousDirectoryReads = state.studentDirectoryReads;
  await page.getByRole("button", { name: "수강생 등록" }).first().click();
  const dialog = page.getByRole("dialog", { name: "차시 수강생 등록", exact: true });
  await expect(dialog.getByRole("checkbox", { name: "김가람 선택" })).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: "이도윤 선택" })).not.toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "다른강의학생 선택" })).toHaveCount(0);
  expect(state.studentDirectoryReads).toBe(previousDirectoryReads);
  await dialog.getByRole("button", { name: "학원 전체에서 찾기", exact: true }).click();
  await expect(dialog.getByRole("checkbox", { name: "다른강의학생 선택" })).toBeVisible();
  expect(state.studentDirectoryReads).toBeGreaterThan(previousDirectoryReads);
  await dialog.getByRole("checkbox", { name: "다른강의학생 선택" }).check();
  await dialog.getByRole("button", { name: "취소", exact: true }).click();
  await page.getByRole("alertdialog", { name: "수강생 등록을 닫을까요?" })
    .getByRole("button", { name: "등록하지 않고 닫기" }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.lectureRegistrations).toEqual([]);
  expect(state.bulkCreatePayloads).toEqual([]);
});

test("직전 차시가 빈 A반은 이전에 명단이 있는 A반을 지정해서 가져온다", async ({ page }) => {
  const state = createState();
  await page.setViewportSize({ width: 390, height: 844 });
  await openAttendance(page, state, { sectionWithEmptyPredecessor: true });
  const previousDirectoryReads = state.studentDirectoryReads;
  await page.getByRole("button", { name: "수강생 등록" }).first().click();
  const dialog = page.getByRole("dialog", { name: "차시 수강생 등록", exact: true });
  await expect(dialog.getByText(/2차시.*등록된 학생이 없습니다/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "0명 검토 후 등록" })).toBeDisabled();
  await expect(dialog.getByRole("checkbox", { name: "이도윤 선택" })).toHaveCount(0);
  const older = dialog.getByRole("button", { name: /1차시.*1명 불러오기/ });
  await expect(older).toBeVisible();
  await expect(dialog.getByText(/현재 반 미배정 1명 제외/)).toBeVisible();
  await older.click();
  await expect(dialog.getByRole("checkbox", { name: "김가람 선택" })).toBeChecked();
  await expect(dialog.getByRole("button", { name: "1명 검토 후 등록" })).toBeEnabled();
  expect(state.sessionRosterReads).toContain("9900");
  expect(state.sessionRosterReads).toContain("9897");
  expect(state.sessionRosterReads).not.toContain("9901");
  expect(state.sessionRosterReads).not.toContain("9898");
  expect(state.sessionRosterReads).not.toContain("9899");
  expect(state.studentDirectoryReads).toBe(previousDirectoryReads);
  expect(state.bulkCreatePayloads).toEqual([]);
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
});

test("직전 명단 조회 실패는 빈 차시처럼 처리하지 않고 재시도로 복구한다", async ({ page }) => {
  const state = createState({ failSourceRoster: true });
  await openAttendance(page, state, { previousRosterWithInactive: true });
  const previousDirectoryReads = state.studentDirectoryReads;
  await page.getByRole("button", { name: "수강생 등록" }).first().click();
  const dialog = page.getByRole("dialog", { name: "차시 수강생 등록", exact: true });
  const retry = dialog.getByRole("button", { name: "다시 시도", exact: true });
  await expect(dialog.getByRole("alert")).toContainText("반 수강생 명단을 불러오지 못했습니다");
  await expect(retry).toBeVisible();
  await expect(dialog.getByText(/차시에 등록된 학생이 없습니다/)).toHaveCount(0);
  expect(state.bulkCreatePayloads).toEqual([]);
  state.failSourceRoster = false;
  await retry.click();
  await expect(dialog.getByRole("checkbox", { name: "김가람 선택" })).toBeChecked();
  expect(state.studentDirectoryReads).toBe(previousDirectoryReads);
  expect(state.bulkCreatePayloads).toEqual([]);
});

for (const firstSession of [false, true]) {
  test(`${firstSession ? "첫 차시 강의 명단" : "직전 차시 명단"} 일괄 선택은 이 차시만 퇴원한 학생을 명시 선택할 때까지 보존한다`, async ({ page }) => {
    const state = createState({ attendanceStatuses: { 501: "UNSET", 502: "SECESSION" } });
    await openAttendance(page, state, { reregisterSessionStudent: true, previousActivePair: !firstSession, firstSession });
    await page.getByRole("button", { name: "수강생 등록" }).first().click();
    const dialog = page.getByRole("dialog", { name: "차시 수강생 등록", exact: true });
    const withdrawn = dialog.getByRole("checkbox", { name: "김가람 선택", exact: true });
    const ordinary = dialog.getByRole("checkbox", { name: "이도윤 선택", exact: true });
    await expect(withdrawn).toBeEnabled();
    if (firstSession) await expect(dialog.getByText("고양중학교 · 1학년", { exact: true })).toBeVisible();
    if (!firstSession) {
      await expect(ordinary).toBeChecked();
      await expect(withdrawn).not.toBeChecked();
      await ordinary.uncheck();
    }
    await dialog.getByRole("button", { name: firstSession ? "강의 수강생 가져오기" : /1차시.*1명 불러오기/ }).click();
    await expect(ordinary).toBeChecked();
    await expect(withdrawn).not.toBeChecked();
    await ordinary.uncheck();
    await withdrawn.check();
    await dialog.getByRole("button", { name: "1명 검토 후 등록" }).click();
    const confirmation = page.getByRole("alertdialog", { name: "차시 수강생으로 등록할까요?" });
    await expect(confirmation).toContainText("김가람");
    await expect(confirmation).not.toContainText("이도윤");
    expect(state.attendanceStatuses[502]).toBe("SECESSION");
    expect(state.bulkCreatePayloads).toEqual([]);
    await confirmation.getByRole("button", { name: "1명 등록", exact: true }).click();
    await expect.poll(() => state.bulkCreatePayloads).toEqual([[2001]]);
    await expect(attendanceOption(page, "김가람", "미입력")).toHaveAttribute("aria-pressed", "true");
  });
}

test("학원 전체에서 찾기도 현재 강의의 비활성 수강 이력을 자동 제외한다", async ({ page }) => {
  const state = createState();
  await openAttendance(page, state, { currentLectureWithInactive: true });

  await page.getByRole("button", { name: "수강생 등록" }).first().click();
  await page.getByRole("button", { name: "학원 전체에서 찾기", exact: true }).click();

  await expect(page.getByRole("checkbox", { name: "김가람 선택" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "이도윤 선택" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "강의 수강 등록 열기" })).toBeVisible();

  await page.getByRole("checkbox", { name: "김가람 선택" }).check();
  await page.getByRole("button", { name: "1명 검토 후 등록" }).click();
  await page.getByRole("alertdialog", { name: "차시 수강생으로 등록할까요?" })
    .getByRole("button", { name: "1명 등록", exact: true })
    .click();

  await expect.poll(() => state.bulkCreatePayloads).toEqual([[2001]]);
});

for (const scenario of [
  {school:"HIGH",name:"한빛고",width:1366,student:"auto",parent:"auto",interrupted:undefined},
  {school:"MIDDLE",name:"한빛중",width:1100,student:"auto",parent:"skip",interrupted:"before"},
  {school:"ELEMENTARY",name:"한빛초",width:1366,student:"send",parent:"skip",interrupted:"after"},
  {school:"ELEMENTARY",name:"한빛초",width:390,student:"send",parent:"skip",interrupted:"after"},
] as const) test(`차시 검색에서 수납·알림을 확인해 강의 재등록 후 원래 차시로 돌아간다 ${scenario.school} ${scenario.width}`, async ({ page },info) => {
  const state = createState();
  const seen: {path:string;method:string;body:unknown}[]=[];
  const schoolQueries: string[]=[];
  await page.context().route(/^https?:\/\/(?!127\.0\.0\.1[:/]|localhost[:/])/,route=>route.abort());
  page.on("request",request=>{
    const url=new URL(request.url());
    if (!url.pathname.startsWith("/api/v1/")) return;
    if (url.pathname.endsWith("/students/") && url.searchParams.get("search")==="이도윤" && url.searchParams.has("school_type"))
      schoolQueries.push(url.searchParams.get("school_type")!);
    if (["POST","PATCH","DELETE","PUT"].includes(request.method())) seen.push({path:url.pathname.slice(7),method:request.method(),body:request.postDataJSON()});
  });
  await page.setViewportSize({ width: scenario.width, height: scenario.width===1366 ? 768 : 844 });
  await openAttendance(page, state, { currentLectureWithInactive: true, returningSchool:scenario.school,interrupted:scenario.interrupted });
  await page.getByRole("button", { name: "수강생 등록" }).first().click();
  const session = page.getByRole("dialog", { name: "차시 수강생 등록", exact: true });
  await session.getByRole("button", { name: "학원 전체에서 찾기", exact: true }).click();
  await session.getByLabel("이름 또는 전화번호로 검색").fill("이도윤");
  await session.getByRole("button", { name: "강의 수강 등록 열기" }).click();
  const lecture = page.getByRole("dialog", { name: "수강생 등록", exact: true });
  await expect(lecture.getByRole("textbox", { name: "학생 검색" })).toHaveValue("이도윤");
  await lecture.getByRole("combobox",{name:"학교 구분"}).selectOption(scenario.school);
  await expect.poll(()=>schoolQueries).toContain(scenario.school);
  const student=lecture.getByRole("checkbox", { name: "이도윤 선택", exact: true });
  await expect(student.locator("..")).toContainText(scenario.name);
  await expect(lecture.getByRole("checkbox",{name:"김가람 선택",exact:true})).toHaveCount(0);
  await student.check();
  await expect(lecture.getByText(/강의 수강과 자동 수납 설정을 복구/)).toBeVisible();
  await expect(lecture.getByText(/퇴원한 차시의 출결은 따로 복구/)).toBeVisible();
  await expect(lecture.getByRole("group",{name:"등록 시 알림톡 안내"})).toContainText("학생·학부모");
  if (scenario.student!=="auto" || scenario.parent!=="auto") {
    await lecture.getByText("수신자별 발송 설정",{exact:true}).click();
    await lecture.getByRole("combobox",{name:"학생 안내 발송"}).selectOption(scenario.student);
    await lecture.getByRole("combobox",{name:"학부모 안내 발송"}).selectOption(scenario.parent);
    await expect(lecture.getByRole("group",{name:"등록 시 알림톡 안내"})).toContainText("학부모 발송 안 함");
    await lecture.locator("details summary").click();
  }
  await page.screenshot({path:info.outputPath("before-register.png")});
  await lecture.getByRole("button", { name: scenario.student==="send" ? "1명 등록 및 안내 요청" : "1명 강의에 추가" }).click();
  if (scenario.student==="send") {
    const confirm=page.getByRole("alertdialog",{name:"이미 안내받은 사람에게도 발송할까요?"});
    await expect(confirm).toContainText("학생 연락처");
    await confirm.getByRole("button",{name:"중복 발송 가능성 확인 후 진행"}).click();
  }
  if (scenario.interrupted) {
    if (scenario.interrupted === "after") {
      await expect(lecture.getByRole("alert")).toContainText("등록 결과를 확인하지 못했습니다");
      const requestId = state.noticePosts[0].request_id;
      await page.reload();
      await page.getByRole("button", { name: "수강생 등록" }).first().click();
      const resume = session.getByRole("button", { name: "강의 등록 이어서 확인" });
      await expect(resume).toBeInViewport();
      await resume.click();
      await expect(lecture.getByText(/이전 등록과 안내 결과를 확인합니다/)).toBeVisible();
      expect(state.noticePosts).toHaveLength(1);
      expect(state.noticeEffectCount).toBe(1);
      expect(state.bulkCreatePayloads).toEqual([]);
      await lecture.getByRole("button",{name:"등록 결과 다시 확인"}).click();
      await expect.poll(() => state.noticeReads).toContain(requestId);
      await expect(lecture).toHaveCount(0);
      await expect(session.getByRole("region", { name: "이전 강의 등록 확인" })).toHaveCount(0);
      await session.getByRole("button", { name: "학원 전체에서 찾기", exact: true }).click();
      await session.getByLabel("이름 또는 전화번호로 검색").fill("이도윤");
    } else {
      await lecture.getByRole("button",{name:"등록 결과 다시 확인"}).click();
      await lecture.getByRole("button",{name:"같은 요청으로 다시 시도"}).click();
    }
  }
  await expect(lecture).toHaveCount(0);
  await expect(session.getByLabel("이름 또는 전화번호로 검색")).toHaveValue("이도윤");
  await expect(session.getByRole("checkbox",{name:"김가람 선택",exact:true})).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`sessions/${SESSION_ID}/attendance$`));
  const results=session.getByRole("region",{name:"이번 강의 등록 알림톡 결과"});
  await expect(results.getByRole("group",{name:"학생",exact:true})).toContainText(
    scenario.student==="send" ? "발송 접수 · 최종 전달 대기" : "첫 수강 대상 아님 · 미발송");
  await expect(results.getByRole("group",{name:"학부모",exact:true})).toContainText(
    scenario.parent==="skip" ? "선택에 따라 미발송" : "첫 수강 대상 아님 · 미발송");
  const beforeReads=state.noticeReads.length;
  await results.getByRole("button",{name:"발송 상태 새로고침"}).click();
  await expect.poll(()=>state.noticeReads.length).toBeGreaterThan(beforeReads);
  expect(state.noticeReads.at(-1)).toBe(state.noticePosts[0].request_id);
  if (scenario.school === "HIGH") {
    state.wrongNextReceipt = true;
    await results.getByRole("button", {name:"발송 상태 새로고침"}).click();
    await expect(results.getByRole("alert")).toContainText("발송 상태를 갱신하지 못했습니다");
    await expect(results.getByText("다른 등록 학생")).toHaveCount(0);
    await expect(results.getByRole("listitem", {name:"이도윤"})).toBeVisible();
    await results.getByRole("button", {name:"발송 상태 새로고침"}).click();
    await expect(results.getByRole("alert")).toHaveCount(0);
  }
  await page.screenshot({path:info.outputPath("returned-receipt.png")});
  const layout = await page.evaluate(() => ({viewport:innerWidth,documentWidth:document.documentElement.scrollWidth}));
  expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewport + 1);
  expect(state.lectureRegistrations).toEqual([[2002]]);
  expect(state.bulkCreatePayloads).toEqual([]);
  const request=state.noticePosts[0];
  expect(request).toEqual({lecture:LECTURE_ID,students:[2002],student_notice:scenario.student,parent_notice:scenario.parent,
    request_id:expect.stringMatching(/^[0-9a-f-]{36}$/i)});
  expect(state.noticePosts).toEqual(scenario.interrupted==="before"?[request,request]:[request]);
  expect(state.noticeEffectCount).toBe(scenario.student==="send"?1:0);
  await session.getByRole("checkbox", { name: "이도윤 선택", exact: true }).check();
  await session.getByRole("button", { name: "1명 검토 후 등록" }).click();
  await page.getByRole("alertdialog", { name: "차시 수강생으로 등록할까요?" }).getByRole("button", { name: "1명 등록" }).click();
  await expect.poll(() => state.bulkCreatePayloads).toEqual([[2002]]);
  expect(state.sessionRegistrations).toEqual([{session:SESSION_ID,students:[2002]}]);
  expect(state.oldLectureWrites).toBe(0);
  expect(seen.map(x=>x.path)).toEqual([...state.noticePosts.map(()=>"/enrollments/register-with-notices/"),"/lectures/attendance/bulk_create/"]);
  const fs=await import("node:fs/promises");
  await fs.writeFile(info.outputPath("observed.json"),JSON.stringify({scenario,seen,receipt:state.noticeReceipt,
    receiptReads:state.noticeReads,schoolQueries,layout,originalSession:SESSION_ID,modeledNotices:state.noticeEffectCount},null,2));
});

for (const width of [390, 1366]) {
  test(`강의 수강생 표의 퇴원 표시는 해당 수강과 차시만 연다 ${width}`, async ({ page }) => {
    const state = createState({attendanceStatuses: {501: "UNSET", 502: "SECESSION"}});
    await page.setViewportSize({ width, height: 844 });
    await openAttendance(page, state, { reregisterSessionStudent: true, currentLectureWithInactive: true });
    await page.route("**/lectures/attendance/matrix/**", route => route.fulfill({ json: {
      lecture: {id: LECTURE_ID, title: "합성 강의"},
      sessions: [{id: SESSION_ID, order: 2, title: "2차시", session_type: "REGULAR", date: "2026-07-31"}],
      students: [{student_id: 2001, name: "김가람", attendance: { [SESSION_ID]: {attendance_id: 502, status: "SECESSION"} }}],
    }}));
    await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}`);
    await page.getByRole("link", { name: /김가람.*퇴원 출결 변경/ }).click();
    await expect(page).toHaveURL(new RegExp(`sessions/${SESSION_ID}/attendance\\?enrollment=3001$`));
    await expect(attendanceOption(page, "김가람", "퇴원")).toHaveAttribute("aria-pressed", "true");
    await expect(attendanceChoices(page, "미입력학생")).toHaveCount(0);
    await page.reload();
    await expect(attendanceChoices(page, "김가람")).toBeVisible();
    await page.getByRole("button", { name: "전체 명단 보기" }).click();
    await expect(attendanceChoices(page, "미입력학생")).toBeVisible();
    let invalidLookups = 0;
    page.on("request", request => {
      const url = new URL(request.url());
      if (url.pathname.endsWith("/lectures/attendance/") && url.searchParams.has("enrollment")) {
        invalidLookups += 1;
      }
    });
    await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/attendance?enrollment=invalid`);
    await expect(page.getByText("선택한 학생의 출결이 보이지 않습니다.")).toBeVisible();
    await expect(attendanceChoices(page, "미입력학생")).toHaveCount(0);
    await page.getByRole("button", { name: "전체 명단 보기" }).click();
    await expect(attendanceChoices(page, "미입력학생")).toBeVisible();
    expect(invalidLookups).toBe(0);
    expect(state.attendanceStatusUpdates).toEqual([]);
  });
}

test("선택 뒤 수강 상태가 바뀌어도 최종 확인 전에 비활성 학생을 다시 제외한다", async ({ page }) => {
  const state = createState();
  await openAttendance(page, state, { firstSession: true });

  await page.getByRole("button", { name: "수강생 등록" }).first().click();
  await page.getByRole("checkbox", { name: "김가람 선택" }).check();
  await page.getByRole("checkbox", { name: "이도윤 선택" }).check();
  state.secondEnrollmentBecameInactive = true;
  await page.getByRole("button", { name: "2명 검토 후 등록" }).click();

  await expect(page.getByText(/현재 강의의 비활성·대기 수강생 1명은 제외/)).toBeVisible();
  const confirmation = page.getByRole("alertdialog", { name: "차시 수강생으로 등록할까요?" });
  await expect(confirmation).toContainText("등록 인원1명");
  await expect(confirmation).toContainText("김가람");
  await expect(confirmation).not.toContainText("이도윤");
  await confirmation.getByRole("button", { name: "1명 등록", exact: true }).click();

  await expect.poll(() => state.bulkCreatePayloads).toEqual([[2001]]);
});

test("강의 활성 수강생 500명 초과도 다음 페이지까지 모두 불러온다", async ({ page }) => {
  const state = createState();
  await openAttendance(page, state, { largeLectureEnrollmentRoster: true, firstSession: true });

  await page.getByRole("button", { name: "수강생 등록" }).first().click();
  await page.getByRole("button", { name: "강의 수강생 가져오기" }).click();

  await expect(page.getByText("501명 선택됨", { exact: true }).last()).toBeVisible();
  expect(state.lectureEnrollmentPages).toContain("2");
});

test("대상 차시를 확인할 수 없으면 단축키로도 수강등록 확인을 우회하지 못한다", async ({ page }) => {
  const state = createState();
  await openAttendance(page, state, { omitTargetSessionFromList: true });

  await page.getByRole("button", { name: "수강생 등록" }).first().click();
  const dialog = page.getByRole("dialog", { name: "차시 수강생 등록", exact: true });
  await expect(dialog.getByRole("alert")).toContainText("대상 차시를 확인할 수 없습니다");
  await dialog.getByRole("button", { name: "학원 전체에서 찾기", exact: true }).click();
  await page.getByRole("checkbox", { name: "김가람 선택" }).check();
  await expect(page.getByRole("button", { name: "1명 검토 후 등록" })).toBeDisabled();

  await page.locator("body").press("Control+Enter");
  await expect(page.getByRole("alertdialog", { name: "차시 수강생으로 등록할까요?" })).toHaveCount(0);
  expect(state.bulkCreatePayloads).toHaveLength(0);
});

for (const rosterSize of [500, 501]) {
  test(`퇴원 보관행을 제외해도 전체 ${rosterSize}행을 읽어 등록 후보를 구분한다`, async ({ page }) => {
    const state = createState();
    await openAttendance(page, state, { attendanceRosterSize: rosterSize });
    await page.getByRole("button", { name: "수강생 등록" }).first().click();
    const dialog = page.getByRole("dialog", { name: "차시 수강생 등록", exact: true });
    await expect(dialog.getByRole("checkbox", { name: "김가람 선택" })).toBeVisible();
    await expect(dialog.getByRole("checkbox", { name: "이도윤 선택" })).toHaveCount(0);
    expect(Math.max(...state.attendancePageRequests)).toBe(rosterSize === 500 ? 1 : 2);
    await dialog.getByRole("checkbox", { name: "김가람 선택" }).check();
    await dialog.getByRole("button", { name: "1명 검토 후 등록" }).click();
    await page.getByRole("alertdialog", { name: "차시 수강생으로 등록할까요?" })
      .getByRole("button", { name: "1명 등록", exact: true }).click();
    await expect.poll(() => state.bulkCreatePayloads).toEqual([[2001]]);
  });
}

test("중간 출결 페이지가 비면 등록을 막고 다시 시도 후 정상 등록한다", async ({ page }) => {
  const state = createState({ incompleteAttendancePage: true });
  await openAttendance(page, state, { attendanceRosterSize: 501 });
  await page.getByRole("button", { name: "수강생 등록" }).first().click();
  const dialog = page.getByRole("dialog", { name: "차시 수강생 등록", exact: true });
  await expect(dialog.getByText("등록에 필요한 명단을 불러오지 못했습니다", { exact: true })).toBeVisible();
  expect(state.bulkCreatePayloads).toHaveLength(0);
  state.incompleteAttendancePage = false;
  await dialog.getByRole("button", { name: "다시 시도", exact: true }).click();
  await expect(dialog.getByRole("checkbox", { name: "김가람 선택" })).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: "이도윤 선택" })).toHaveCount(0);
  await dialog.getByRole("checkbox", { name: "김가람 선택" }).check();
  await dialog.getByRole("button", { name: "1명 검토 후 등록" }).click();
  await page.getByRole("alertdialog", { name: "차시 수강생으로 등록할까요?" })
    .getByRole("button", { name: "1명 등록", exact: true }).click();
  await expect.poll(() => state.bulkCreatePayloads).toEqual([[2001]]);
});

for (const width of [1366, 390]) {
  test(`출결 도구 팝업을 닫으면 명단의 검색·선택·스크롤·포커스로 돌아간다 ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const state = createState();
    await openAttendance(page, state);
    for (const name of ["전체 현장 출석", "입실 알림 발송", "결석 알림 발송", "엑셀 다운로드", "삭제"]) {
      await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
    }
    await expect(page.getByText("0명 선택됨", { exact: true })).toHaveCount(0);
    const search = page.getByPlaceholder("이름 / 전화번호 검색");
    const filteredRoster = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === "/api/v1/lectures/attendance/"
        && url.searchParams.get("search") === "학생"
        && response.ok();
    });
    await search.fill("학생");
    await filteredRoster;
    const checkbox = page.getByRole("checkbox", { name: "미입력학생 선택" });
    await checkbox.check();
    const trigger = page.getByRole("button", { name: "선택한 학생 작업", exact: true });
    await trigger.scrollIntoViewIfNeeded();
    await trigger.focus();
    const main = page.getByRole("main");
    const scrollTop = await main.evaluate(node => node.scrollTop);
    const listUrl = page.url();
    await trigger.press("Enter");
    const tools = page.getByRole("dialog", { name: "출결 도구", exact: true });
    await expect(tools.getByRole("heading", { name: "출결 도구", exact: true })).toBeInViewport();
    await expect(tools.getByRole("button", { name: "삭제", exact: true })).toBeEnabled();
    await expect(tools.getByText("1명 선택됨", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(listUrl);
    await expect(checkbox).toBeChecked();
    await page.screenshot({ path: info.outputPath(`attendance-tools-${width}.png`) });
    await tools.getByRole("button", { name: "대화상자 종료" }).focus();
    await page.keyboard.press("Shift+Tab");
    await expect(tools.getByRole("button", { name: "삭제", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(tools.getByRole("button", { name: "대화상자 종료" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(tools).toBeHidden();
    await expect(trigger).toBeFocused();
    expect(await main.evaluate(node => node.scrollTop)).toBe(scrollTop);
    await expect(search).toHaveValue("학생");
    await expect(checkbox).toBeChecked();
    await openAttendanceTools(page);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(tools).toBeHidden();
    await expect(checkbox).not.toBeChecked();
    await page.goto(`${listUrl}?view=tools`);
    await expect(tools).toBeInViewport();
    await expect(tools.getByRole("button", { name: "삭제", exact: true })).toBeDisabled();
    await tools.getByRole("button", { name: "명단에서 학생 선택", exact: true }).click();
    await expect(tools).toBeHidden();
    await expect(page).toHaveURL(listUrl);
    await expect(checkbox).not.toBeChecked();
    expect(state.bulkSetCalls).toBe(0);
    expect(state.attendanceDeleteCalls).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("전체 현장 출석은 최근 작업 기록에서 서명 토큰으로 되돌린다", async ({ page }) => {
  const state = createState();
  await openAttendance(page, state);

  await openAttendanceTools(page);
  await page.getByRole("button", { name: "전체 현장 출석" }).click();
  await expect(page.getByText("퇴원·비활성 학생은 변경하지 않습니다.")).toBeVisible();
  await page.getByRole("button", { name: "전체 현장 적용", exact: true }).click();

  await expect.poll(() => state.bulkSetCalls).toBe(1);
  const record = page.getByRole("region", { name: "최근 일괄 출결 작업" });
  await expect(record).toContainText("전체 현장 출석 적용됨");
  const undoStorage = await page.evaluate(() => ({
    scoped: sessionStorage.getItem("attendance:bulk-present-undo:v2:hakwonplus:user:12:session:9902:all"),
    wrongTenant: sessionStorage.getItem("attendance:bulk-present-undo:v2:other:user:12:session:9902:all"),
    wrongUser: sessionStorage.getItem("attendance:bulk-present-undo:v2:hakwonplus:user:13:session:9902:all"),
    wrongSession: sessionStorage.getItem("attendance:bulk-present-undo:v2:hakwonplus:user:12:session:9903:all"),
    localToken: localStorage.getItem("attendance:bulk-present-undo:v2:hakwonplus:user:12:session:9902:all"),
  }));
  expect(undoStorage.scoped).toContain("signed-bulk-present-token");
  expect(undoStorage.wrongTenant).toBeNull();
  expect(undoStorage.wrongUser).toBeNull();
  expect(undoStorage.wrongSession).toBeNull();
  expect(undoStorage.localToken).toBeNull();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(record).toContainText("전체 현장 출석 적용됨");
  await expect(record).toContainText("2명의 기존 상태");
  await record.getByRole("button", { name: "되돌리기" }).click();

  await expect.poll(() => state.bulkUndoTokens).toEqual(["signed-bulk-present-token"]);
  await expect(record).toHaveCount(0);
});

for (const width of [1366, 390]) {
test(`일괄 삭제 일부 실패 뒤 재조회·재시도·새로고침을 유지한다 (${width}px)`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  const state = createState();
  const options: MockOptions = { failAttendanceDeleteId: 502 };
  await openAttendance(page, state, options);
  const initialFetches = state.attendanceFetches;

  await page.getByRole("checkbox", { name: "미입력학생 선택" }).check();
  await page.getByRole("checkbox", { name: "결석학생 선택" }).check();
  await openAttendanceTools(page);
  await page.getByRole("button", { name: "삭제", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "삭제", exact: true }).click();

  await expect.poll(() => state.attendanceDeleteCalls).toEqual([501, 502]);
  await expect.poll(() => state.attendanceFetches).toBeGreaterThan(initialFetches);
  await expect(page.getByText("미입력학생", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "결석학생 학생 상세 열기", exact: true })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "결석학생 선택" })).toBeChecked();
  await expect(page.getByText("1명은 제외했고 1명은 실패했습니다. 현재 목록을 다시 확인해 주세요.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath(`attendance-partial-delete-${width}.png`) });
  options.failAttendanceDeleteId = undefined;
  await openAttendanceTools(page);
  await page.getByRole("button", { name: "삭제", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "삭제", exact: true }).click();
  await expect.poll(() => state.attendanceDeleteCalls).toEqual([501, 502, 502]);
  await expect(page).toHaveURL(/\/attendance$/);
  await expect(page.getByText("결석학생", { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "수강생 등록" }).first()).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /(?:미입력학생|결석학생) 선택/ })).toHaveCount(0);
});
}

test("일괄 출결 이후 충돌하면 기록을 유지하고 일부 복구처럼 보이지 않는다", async ({ page }) => {
  const state = createState({ failUndo: true });
  await openAttendance(page, state);

  await openAttendanceTools(page);
  await page.getByRole("button", { name: "전체 현장 출석" }).click();
  await page.getByRole("button", { name: "전체 현장 적용", exact: true }).click();
  const record = page.getByRole("region", { name: "최근 일괄 출결 작업" });
  await expect(record).toBeVisible();
  await record.getByRole("button", { name: "되돌리기" }).click();

  await expect.poll(() => state.bulkUndoTokens).toHaveLength(1);
  await expect(record).toBeVisible();
  await expect(page.getByText("일부 출결이 이미 변경되어 안전하게 되돌릴 수 없습니다. 현재 상태를 확인해 주세요.")).toBeVisible();
});

test("수강생 검토 레일과 최근 작업은 1366·1100·390px에서 접근 가능하다", async ({ page }, info) => {
  const state = createState();
  // Exercise responsive layout on one document without reinstalling auth and booting three times.
  await openAttendance(page, state);
  for (const viewport of [
    { width: 1366, height: 850 },
    { width: 1100, height: 760 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await page.getByRole("button", { name: "수강생 등록" }).first().click();
    await expect(page.getByLabel("등록 후 출결 시작 상태")).toBeVisible();
    await expect(page.getByRole("button", { name: "0명 검토 후 등록" })).toBeVisible();
    const modal = page.getByRole("dialog", { name: "차시 수강생 등록", exact: true });
    await expect.poll(() => modal.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await expect.poll(() => modal.locator(".session-enroll-selection").evaluate(panel => {
      const grid = panel.parentElement!.getBoundingClientRect();
      const rect = panel.getBoundingClientRect();
      return rect.left >= grid.left - 1 && rect.right <= grid.right + 1 && panel.scrollWidth <= panel.clientWidth + 1;
    })).toBe(true);
    await page.screenshot({ path: info.outputPath("roster-" + viewport.width + ".png"), animations: "disabled" });
    await page.getByRole("button", { name: "취소", exact: true }).click();
  }
});

test("모바일 수강생 페이지 이동은 인원 표기와 겹치지 않고 처음과 끝까지 동작한다", async ({ page }, testInfo) => {
  const state = createState();
  await page.setViewportSize({ width: 390, height: 844 });
  await openAttendance(page, state, { paginatedStudents: true });
  await page.getByRole("button", { name: "수강생 등록" }).first().click();
  const dialog = page.getByRole("dialog", { name: "차시 수강생 등록", exact: true });
  await dialog.getByRole("button", { name: "학원 전체에서 찾기", exact: true }).click();
  const firstPage = dialog.getByRole("button", { name: "첫 페이지", exact: true });
  const controls = firstPage.locator("..");
  const summary = controls.locator("..").locator(":scope > div").first().locator("span").first();
  await expect(dialog.getByRole("checkbox", { name: "목록학생001 선택" })).toBeVisible();
  await firstPage.scrollIntoViewIfNeeded();
  await expect.poll(async () => {
    const countBounds = await summary.boundingBox();
    const controlBounds = await controls.boundingBox();
    if (!countBounds || !controlBounds) return false;
    return countBounds.x + countBounds.width <= controlBounds.x
      || controlBounds.x + controlBounds.width <= countBounds.x
      || countBounds.y + countBounds.height <= controlBounds.y
      || controlBounds.y + controlBounds.height <= countBounds.y;
  }).toBe(true);
  for (const label of ["첫 페이지", "이전 페이지", "다음 페이지", "마지막 페이지"]) {
    const bounds = await dialog.getByRole("button", { name: label, exact: true }).boundingBox();
    expect(bounds?.width).toBeGreaterThanOrEqual(40);
    expect(bounds?.height).toBeGreaterThanOrEqual(40);
  }
  await dialog.getByRole("button", { name: "마지막 페이지", exact: true }).click();
  await expect(dialog.getByRole("checkbox", { name: "목록학생201 선택" })).toBeVisible();
  await expect(controls).toContainText("3 / 3");
  await expect(dialog.getByRole("button", { name: "0명 검토 후 등록" })).toBeInViewport();
  await expect.poll(() => dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("reregister-pagination-390.png"), fullPage: true, animations: "disabled" });
  await firstPage.click();
  await expect(dialog.getByRole("checkbox", { name: "목록학생001 선택" })).toBeVisible();
  await dialog.getByRole("button", { name: "다음 페이지", exact: true }).click();
  await expect(dialog.getByRole("checkbox", { name: "목록학생101 선택" })).toBeVisible();
  await dialog.getByRole("button", { name: "이전 페이지", exact: true }).click();
  await expect(dialog.getByRole("checkbox", { name: "목록학생001 선택" })).toBeVisible();
  expect(state.studentPageRequests).toEqual([1, 3, 1, 2, 1]);
  expect(state.bulkCreatePayloads).toHaveLength(0);
});

for (const width of [1366, 390]) {
  for (const startFromScores of [false, true]) {
  test(`차시만 퇴원한 학생을 명시 재등록하고 출결 저장을 유지한다 ${startFromScores ? "성적탭 시작 " : ""}${width}`, async ({ page }, testInfo) => {
    const state = createState({ attendanceStatuses: { 501: "UNSET", 502: "ONLINE" } });
    await page.setViewportSize({ width, height: 844 });
    await openAttendance(page, state, { reregisterSessionStudent: true, currentLectureWithInactive: true });
    const enrollmentDialog = page.getByRole("dialog", { name: "차시 수강생 등록", exact: true });
    if (startFromScores) {
      await page.getByRole("button", { name: "수강생 등록" }).first().click();
      await enrollmentDialog.getByRole("button", { name: "학원 전체에서 찾기", exact: true }).click();
      await expect(enrollmentDialog.getByText(/검색된 1명은 이미 이 차시에 등록되어/)).toBeVisible();
      await enrollmentDialog.getByRole("button", { name: "취소", exact: true }).click();
      await page.getByRole("tab", { name: "성적", exact: true }).click();
      const scoreRow = page.locator("tbody tr").filter({ hasText: "김가람" });
      const attendanceCell = scoreRow.locator('[data-col-type="attendance"]');
      await expect(attendanceCell.getByText("영상", { exact: true })).toBeVisible();
      await expect(attendanceCell.getByText("영상 기록 없음", { exact: true })).toBeVisible();
      await page.getByRole("tab", { name: "출결", exact: true }).click();
    }
    await chooseAttendanceStatus(page, "김가람", "퇴원");
    await page.getByRole("dialog", { name: "퇴원 범위 선택" })
      .getByRole("button", { name: "이 차시만 퇴원", exact: true }).click();
    await expect.poll(() => state.secessionPayloads).toEqual([
      { status: "SECESSION", confirm_secession: true, secession_scope: "session" },
    ]);
    if (!startFromScores) await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "수강생 등록" }).first().click();
    await expect(enrollmentDialog).toBeVisible();
    await expect(enrollmentDialog.getByRole("checkbox", { name: "김가람 선택" })).toBeVisible();
    await expect(enrollmentDialog.getByRole("checkbox", { name: "이도윤 선택" })).toHaveCount(0);
    await enrollmentDialog.getByRole("checkbox", { name: "김가람 선택" }).check();
    const studentRow = enrollmentDialog.getByRole("listitem").filter({ has: page.getByRole("checkbox", { name: "김가람 선택" }) });
    await expect.poll(async () => (await studentRow.boundingBox())?.height ?? 0).toBeGreaterThan(20);
    await expect(enrollmentDialog.getByRole("button", { name: "1명 검토 후 등록" })).toBeInViewport();
    await expect.poll(() => enrollmentDialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`reregister-selection-${width}.png`), fullPage: true, animations: "disabled" });
    await page.getByRole("button", { name: "1명 검토 후 등록" }).click();
    await page.getByRole("alertdialog", { name: "차시 수강생으로 등록할까요?" })
      .getByRole("button", { name: "1명 등록", exact: true }).click();
    await expect.poll(() => state.bulkCreatePayloads).toEqual([[2001]]);
    await expect(enrollmentDialog).toHaveCount(0);
    expect(state.attendanceStatusUpdates).toEqual([{ id: 502, status: "SECESSION" }]);
    await expect(attendanceOption(page, "김가람", "미입력")).toHaveAttribute("aria-pressed", "true");
    await chooseAttendanceStatus(page, "김가람", "현장");
    await expect.poll(() => state.attendanceStatuses[502]).toBe("PRESENT");
    expect(state.attendanceStatusUpdates).toEqual([
      { id: 502, status: "SECESSION" },
      { id: 502, status: "PRESENT" },
    ]);
    expect(state.attendanceStatuses[501]).toBe("UNSET");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(attendanceOption(page, "김가람", "현장")).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: testInfo.outputPath(`reregister-${width}.png`), fullPage: true, animations: "disabled" });
    if (startFromScores) {
      await page.getByRole("tab", { name: "성적", exact: true }).click();
      await page.reload({ waitUntil: "domcontentloaded" });
      const scoreRow = page.locator("tbody tr").filter({ hasText: "김가람" });
      await expect(scoreRow.locator('[data-col-type="attendance"]')).toHaveText("현장");
      await page.getByRole("tab", { name: "출결", exact: true }).click();
    }
    await page.getByRole("button", { name: "수강생 등록" }).first().click();
    await expect(enrollmentDialog).toBeVisible();
    await expect(enrollmentDialog.getByRole("checkbox", { name: "김가람 선택" })).toHaveCount(0);
    await expect(enrollmentDialog.getByRole("checkbox", { name: "이도윤 선택" })).toHaveCount(0);
  });
  }

  test(`퇴원 후 출결 선택은 복구 확인 뒤 같은 행에 저장한다 ${width}`, async ({ page }, testInfo) => {
    const state = createState();
    await page.setViewportSize({ width, height: 844 });
    await openAttendance(page, state, { reregisterSessionStudent: true });
    for (const scope of ["session", "lecture"] as const) {
      await chooseAttendanceStatus(page, "김가람", "퇴원");
      const withdrawal = page.getByRole("dialog", { name: "퇴원 범위 선택" });
      if (scope === "lecture") await withdrawal.getByRole("radio", { name: /강의 전체 퇴원/ }).check();
      await withdrawal.getByRole("button", { name: scope === "lecture" ? "강의 전체 퇴원" : "이 차시만 퇴원", exact: true }).click();
      await expect(attendanceOption(page, "김가람", "퇴원")).toHaveAttribute("aria-pressed", "true");
      const restore = page.getByRole("alertdialog", { name: "수강을 복구할까요?" });
      await chooseAttendanceStatus(page, "김가람", "현장");
      await expect(restore.getByText(scope === "lecture" ? /강의 수강을 다시 활성화/ : /이 차시에 다시 등록/)).toBeVisible();
      await expect(restore).toContainText("다른 퇴원 차시의 수강 영상은 계속 차단됩니다.");
      const before = state.attendanceStatusUpdates.length;
      await restore.getByRole("button", { name: "취소" }).click();
      await expect(attendanceOption(page, "김가람", "퇴원")).toHaveAttribute("aria-pressed", "true");
      expect(state.attendanceStatusUpdates).toHaveLength(before);
      await chooseAttendanceStatus(page, "김가람", "현장");
      await expect(restore.getByRole("button", { name: "복구하고 현장 저장" })).toBeInViewport();
      await page.screenshot({ path: testInfo.outputPath(`restore-${scope}-${width}.png`), animations: "disabled" });
      await restore.screenshot({ path: testInfo.outputPath(`restore-dialog-${scope}-${width}.png`), animations: "disabled" });
      await restore.getByRole("button", { name: "복구하고 현장 저장" }).click();
      await expect(attendanceOption(page, "김가람", "현장")).toHaveAttribute("aria-pressed", "true");
      await page.reload();
      await expect(attendanceOption(page, "김가람", "현장")).toHaveAttribute("aria-pressed", "true");
    }
  });

  test(`퇴원 선택은 차시만 기본값이며 전체 범위도 명시 전송한다 ${width}`, async ({ page }, testInfo) => {
    const state = createState();
    await page.setViewportSize({ width, height: 844 });
    await openAttendance(page, state);
    const openSecession = async () => {
      await chooseAttendanceStatus(page, "결석학생", "퇴원");
      await expect(page.getByRole("dialog", { name: "퇴원 범위 선택" })).toBeVisible();
    };
    await openSecession();
    const dialog = page.getByRole("dialog", { name: "퇴원 범위 선택" });
    await expect(dialog.getByRole("radio", { name: /1\. 이 차시만 퇴원/ })).toBeChecked();
    await dialog.getByRole("button", { name: "취소", exact: true }).click();
    expect(state.secessionPayloads).toHaveLength(0);
    await openSecession();
    await expect.poll(() => dialog.evaluate((el) => {
      const bounds = el.getBoundingClientRect();
      return bounds.left >= 0 && bounds.right <= window.innerWidth && el.scrollWidth <= el.clientWidth;
    })).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`secession-${width}.png`), fullPage: true, animations: "disabled" });
    await dialog.getByRole("button", { name: "이 차시만 퇴원", exact: true }).click();
    await expect.poll(() => state.secessionPayloads).toEqual([
      { status: "SECESSION", confirm_secession: true, secession_scope: "session" },
    ]);
    await page.reload({ waitUntil: "domcontentloaded" });
    await openSecession();
    await expect(dialog.getByRole("radio", { name: /1\. 이 차시만 퇴원/ })).toBeChecked();
    await dialog.getByRole("radio", { name: /2\. 강의 전체 퇴원/ }).check();
    await dialog.getByRole("button", { name: "강의 전체 퇴원", exact: true }).click();
    await expect.poll(() => state.secessionPayloads.at(-1)).toEqual(
      { status: "SECESSION", confirm_secession: true, secession_scope: "lecture" },
    );
    expect(state.attendanceStatuses[501]).toBe("UNSET");
  });
}


test("모바일 차시 선택은 별도 화면에서 제공하고 왕복 문맥과 실제 차시 변경을 구분한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = createState();
  await openAttendance(page, state);
  await expect(page.getByRole("group", { name: "수업 보기 방식" })).toHaveCount(0);
  const entry = page.getByRole("button", { name: "차시 선택", exact: true });
  await expect(entry).toBeInViewport({ ratio: 1 });
  expect((await entry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const search = page.getByPlaceholder("이름 / 전화번호 검색", { exact: true });
  await search.fill("학생");
  const selection = page.getByRole("checkbox", { name: "미입력학생 선택", exact: true });
  await selection.check();
  await entry.click();
  await expect(page).toHaveURL(/view=sessions/);
  await expect(page.getByRole("heading", { name: "차시 선택", exact: true })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("group", { name: "수업 보기 방식" })).toBeVisible();
  await expect(page.getByRole("button", { name: "전체 보기", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "차시 설정", exact: true })).toHaveCount(2);
  await page.screenshot({ path: info.outputPath("attendance-session-chooser-390.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 600 });
  const main = page.locator('[data-app="admin"] main');
  await main.hover();
  await page.mouse.wheel(0, 800);
  await expect.poll(() => main.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await page.goBack();
  await expect(page).not.toHaveURL(/view=sessions/);
  await expect.poll(() => main.evaluate(node => node.scrollTop)).toBe(0);
  await expect(selection).toBeChecked();
  await expect(search).toHaveValue("학생");
  await page.setViewportSize({ width: 390, height: 844 });
  await entry.click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "차시 선택", exact: true })).toBeInViewport({ ratio: 1 });
  await page.getByRole("link", { name: "← 출결 명단", exact: true }).click();
  await expect(selection).not.toBeChecked();
  await expect(search).toHaveValue("");
  await selection.check();
  await entry.click();
  await page.route("**/api/v1/lectures/sessions/9900/", route => route.fulfill({ json: {
    id: 9900, lecture: LECTURE_ID, title: "안전 검증 1차시", order: 1, regular_order: 1,
    session_type: "REGULAR", date: "2026-07-24",
  } }));
  await page.route("**/api/v1/results/admin/sessions/9900/work-roster/", route => {
    if (route.request().method() !== "GET") return route.fallback();
    return route.fulfill({ json: {
      lecture_id: LECTURE_ID, session_id: 9900, schedule_id: null, grading: [],
      unset: [{ enrollment_id: 3003, attendance_id: 501, student_name: "미입력학생" }],
    } });
  });
  await page.getByRole("button", { name: /안전 검증 1차시/ }).click();
  await expect(page).toHaveURL(new RegExp(`/sessions/9900/attendance$`));
  await expect(page.getByRole("heading", { name: "안전 검증 1차시", exact: true })).toBeVisible();
  await expect(selection).not.toBeChecked();
  await expect(search).toHaveValue("");
  state.failAttendanceRead = true;
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText("출결 데이터를 불러올 수 없습니다.", { exact: true })).toBeVisible();
  await expect(entry).toBeInViewport({ ratio: 1 });
  await entry.click();
  await expect(page.getByRole("heading", { name: "차시 선택", exact: true })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("group", { name: "수업 보기 방식" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 600 });
  await main.hover();
  await page.mouse.wheel(0, 800);
  await expect.poll(() => main.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await page.goBack();
  const readError = page.getByText("출결 데이터를 불러올 수 없습니다.", { exact: true });
  const retry = page.getByRole("button", { name: "다시 시도", exact: true });
  await expect(readError).toBeVisible();
  await expect(page.getByRole("button", { name: "차시 업무 전체 보기" })).toBeVisible();
  await info.attach("attendance-error-return-geometry", { contentType: "application/json", body: JSON.stringify({
    scrollTop: await main.evaluate(node => node.scrollTop), error: await readError.boundingBox(),
    retry: await retry.boundingBox(), header: await page.getByRole("banner").boundingBox(),
    bottomMenu: await page.getByRole("navigation", { name: "하단 메뉴", exact: true }).boundingBox(),
  }) });
  await info.attach("attendance-error-return", { contentType: "image/png", body: await page.screenshot() });
  await expect.poll(() => main.evaluate(node => node.scrollTop)).toBe(0);
  await expect(readError).toBeInViewport({ ratio: 1 });
  await expect(retry).toBeInViewport({ ratio: 1 });
  const retryBounds = (await retry.boundingBox())!;
  const recoveryNav = (await page.getByRole("navigation", { name: "하단 메뉴", exact: true }).boundingBox())!;
  expect(retryBounds.height).toBeGreaterThanOrEqual(44);
  expect(retryBounds.y + retryBounds.height).toBeLessThanOrEqual(recoveryNav.y);
  const recoveryEntryBounds = (await entry.boundingBox())!;
  expect(recoveryEntryBounds.height).toBeGreaterThanOrEqual(44);
  expect(recoveryEntryBounds.y + recoveryEntryBounds.height).toBeLessThanOrEqual(recoveryNav.y);
  await expect(page.getByText("저장된 출결은 유지됩니다. 같은 검색·필터·정렬로 다시 불러와 주세요.", { exact: true })).toBeVisible();
  await entry.click();
  await expect(page.getByRole("heading", { name: "차시 선택", exact: true })).toBeVisible();
  await main.hover();
  await page.mouse.wheel(0, 800);
  await expect.poll(() => main.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await page.getByRole("link", { name: "← 출결 명단", exact: true }).click();
  await expect.poll(() => main.evaluate(node => node.scrollTop)).toBe(0);
  await expect(readError).toBeInViewport({ ratio: 1 });
  await expect(retry).toBeInViewport({ ratio: 1 });
  const linkReturnRetry = (await retry.boundingBox())!;
  const linkReturnNav = (await page.getByRole("navigation", { name: "하단 메뉴", exact: true }).boundingBox())!;
  expect(linkReturnRetry.height).toBeGreaterThanOrEqual(44);
  expect(linkReturnRetry.y + linkReturnRetry.height).toBeLessThanOrEqual(linkReturnNav.y);
  state.failAttendanceRead = false;
  await page.getByRole("button", { name: "다시 시도", exact: true }).click();
  await expect(attendanceChoices(page, "결석학생")).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(attendanceChoices(page, "결석학생")).toBeVisible();
  expect(state.bulkSetCalls).toBe(0);
  expect(state.attendanceDeleteCalls).toEqual([]);
});

test("주간 리포트는 수강 해제된 학생의 미저장 내용을 구분하고 나머지를 저장한다", async ({ page }, info) => {
  await prepareWeeklyGuide(page);
  let students = Array.from({ length: 15 }, (_, i) => ({
    enrollment_id: i + 1, student_id: 2001 + i, student_name: "학생 " + (i + 1), completion_percent: null,
    exam_feedback: "", homework_feedback: "", dimensions: {}, published_at: null,
  }));
  const writes: number[][] = [];
  let common = emptyCommon;
  let version = 0;
  await page.route(weeklyReportApi, route => {
    if (route.request().method() === "PUT") {
      const rows = route.request().postDataJSON().students;
      writes.push(rows.map((r: { enrollment_id: number }) => r.enrollment_id));
      if (writes.length === 1) {
        students = students.slice(1);
        return route.fulfill({ status: 400, json: { detail: "현재 명단의 학생만 한 번씩 선택해 주세요." } });
      }
      common = route.request().postDataJSON().common;
      for (const row of rows) Object.assign(students.find(s => s.enrollment_id === row.enrollment_id)!, row);
      version++;
    }
    return route.fulfill({ json: { ...weeklyReport, students, version, common } });
  });
  await openWeeklyGuide(page);
  const save = page.getByRole("button", { name: "작성 내용 저장" });
  const fields = page.getByText("피드백 · 영역별 성취도 입력", { exact: true });
  await page.getByLabel("이번 수업 내용").fill("안전 검증");
  await expect(save).toBeEnabled();
  for (const [width, height] of [[1366, 768], [1100, 680], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await expect(save).toBeInViewport();
    await expect.poll(() => save.evaluate(button => {
      const r = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    await expect.poll(() => page.locator("html").evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: info.outputPath("weekly-controls-" + width + ".png"), animations: "disabled" });
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  for (const index of [0, 1]) {
    await fields.nth(index).click();
    await page.getByLabel("시험에서 보완할 점").nth(index).fill("작성 " + index);
  }
  await save.click();
  await expect(page.getByRole("alert")).toContainText("명단에서 빠진 학생");
  await page.getByText(/명단에서 빠진 학생의 미저장 입력/).click();
  await expect(page.getByText("시험 · 작성 0", { exact: true })).toBeVisible();
  await expect(page.getByLabel("시험에서 보완할 점").first()).toHaveValue("작성 1");
  await save.click();
  await expect(page.getByText("작성한 내용을 저장했습니다.")).toBeVisible();
  expect(writes).toEqual([[1, 2], [2]]);
  page.once("dialog", dialog => dialog.dismiss());
  await page.getByRole("button", { name: "출결 안내", exact: true }).click();
  await expect(page.getByText("시험 · 작성 0", { exact: true })).toBeVisible();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "보관한 입력 지우기" }).click();
  await expect(page.getByText(/명단에서 빠진 학생의 미저장 입력/)).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel("이번 수업 내용")).toHaveValue("안전 검증");
  await fields.first().click();
  await expect(page.getByLabel("시험에서 보완할 점").first()).toHaveValue("작성 1");
});

test("주간 리포트 미리보기 이후 다른 직원이 접수하면 중복 대상을 제외하고 이어간다", async ({ page }) => {
  const state = await prepareLargeWeeklyGuide(page, 3);
  await page.route(weeklyReportApi + "confirm/", async route => {
    state.published.add(1);
    state.rosterStatus = 503;
    await route.fulfill({ status: 409, json: { detail: "미리보기 후 이미 발송이 접수된 학생이 있습니다." } });
  }, { times: 1 });
  await openWeeklyGuide(page);
  const preview = page.getByRole("button", { name: "학생별 미리보기" });
  await preview.click();
  await page.getByRole("button", { name: "학부모에게 2건 발송" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "이미 발송이 접수" })).toBeVisible();
  await expect(preview).toBeDisabled();
  state.rosterStatus = 200;
  await page.getByRole("button", { name: "남은 학생 다시 확인" }).click();
  await expect(preview).toBeEnabled();
  await expect(page.getByRole("checkbox", { name: "학생 1", exact: true })).not.toBeChecked();
  await preview.click();
  await page.getByRole("button", { name: "학부모에게 1건 발송" }).click();
  await expect.poll(() => state.confirmed).toEqual([[2]]);
});
