import type { APIRequestContext, Page, Route } from "@playwright/test";
import { expect } from "../fixtures/strictTest";
import { api, assertQaStudentParentRuntime, expectApi, QA_BASE, type QaStudent } from "../helpers/qaStudentParentScenario";
import { gotoAndSettle } from "../helpers/wait";
import { cleanupExcelEnrollment, type ExcelEnrollmentState } from "./excelEnrollmentRealuse";

/** Use a separate QA lecture. Never change the regular registration or its delivery history. */
export async function verifyFirstLessonRecovery(
  page: Page, request: APIRequestContext, token: string, student: QaStudent, date: string,
) {
  assertQaStudentParentRuntime();
  const scope: ExcelEnrollmentState = { sessionIds: [] };
  const endpoint = "**/api/v1/enrollments/register-with-notices/";
  const attempts: string[] = [];
  let committed = false;
  const dropAcknowledgement = async (route: Route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = route.request().postDataJSON();
    attempts.push(body.request_id);
    // Only the first, exact, delivery-disabled request may reach the isolated API.
    if (attempts.length === 1 && body.lecture === scope.lectureId &&
      body.students?.length === 1 && body.students[0] === student.id &&
      body.student_notice === "skip" && body.parent_notice === "skip") {
      const result = await api<{ request_id: string; lecture: number }>(
        request, "POST", "/enrollments/register-with-notices/", token, body,
      );
      committed = [200, 201].includes(result.status) && !!body.request_id &&
        result.body?.request_id === body.request_id && result.body.lecture === scope.lectureId;
    }
    await route.abort("aborted");
  };
  await page.route(endpoint, dropAcknowledgement);
  try {
    const lecture = await expectApi<{ id: number }>(request, "POST", "/lectures/lectures/", token, {
      title: `QA registration recovery ${Date.now()}`, name: "QA복구", subject: "수학", is_active: true, start_date: date,
    });
    expect(Number.isSafeInteger(lecture.id) && lecture.id > 0).toBe(true);
    scope.lectureId = lecture.id;
    const session = await expectApi<{ id: number }>(request, "POST", "/lectures/sessions/", token, {
      lecture: lecture.id, title: "QA 첫 수업", order: 1, date,
    });
    expect(Number.isSafeInteger(session.id) && session.id > 0).toBe(true);
    scope.sessionIds.push(session.id);
    const course = `${QA_BASE}/workspace/lectures/${lecture.id}`;
    const attendance = `${course}/sessions/${session.id}/attendance`;
    const open = page.getByRole("button", { name: "수강생 등록" }).first();
    const picker = page.getByRole("dialog", { name: "수강생 등록", exact: true });
    const choice = { name: `${student.name} 선택`, exact: true };
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoAndSettle(page, course);
    await open.click();
    await picker.getByRole("textbox", { name: "학생 검색" }).fill(student.name);
    await picker.getByRole("checkbox", choice).check();
    await picker.getByText("수신자별 발송 설정", { exact: true }).click();
    for (const name of ["학생 안내 발송", "학부모 안내 발송"]) {
      await picker.getByRole("combobox", { name }).selectOption("skip");
    }
    await picker.getByRole("button", { name: "1명 강의에 추가" }).click();
    await expect(picker.getByRole("alert")).toContainText("등록 결과를 확인하지 못했습니다");
    expect(committed).toBe(true);

    await gotoAndSettle(page, attendance);
    await open.click();
    const members = page.getByRole("dialog", { name: "차시 수강생 등록", exact: true });
    await members.getByRole("button", { name: "강의 등록 이어서 확인" }).click();
    const [read] = await Promise.all([
      page.waitForResponse(response => {
        const url = new URL(response.url());
        return response.request().method() === "GET" && url.pathname.endsWith("/enrollments/registration-notices/") &&
          url.searchParams.get("lecture") === String(lecture.id) && url.searchParams.get("request_id") === attempts[0];
      }),
      picker.getByRole("button", { name: "등록 결과 다시 확인" }).click(),
    ]);
    expect(read.ok()).toBe(true);
    const skipped = { status: "skipped", log_id: null };
    expect(await read.json()).toMatchObject({
      request_id: attempts[0], lecture: lecture.id,
      students: [{ id: student.id, student: skipped, parent: skipped }],
    });
    await expect(picker).toHaveCount(0);
    await expect(members.getByRole("button", { name: "강의 등록 이어서 확인" })).toHaveCount(0);
    const readRoster = () => expectApi<{
      session_id: number; date: string;
      unset: Array<{ attendance_id: number; enrollment_id: number; student_name: string }>;
      roster_difference: Array<{ enrollment_id: number; student_name: string }>;
    }>(request, "GET", `/lectures/sessions/${session.id}/attendance-roster/?date=${date}`, token);
    // Reading an active lecture member without a session assignment must never create a mark.
    const missing = await readRoster();
    expect(missing).toMatchObject({
      session_id: session.id, date, unset: [], roster_difference: [{ student_name: student.name, schedule_id: null }],
    });
    const enrollmentId = missing.roster_difference[0].enrollment_id;
    expect(enrollmentId).toBeGreaterThan(0);
    const assignments = await expectApi<unknown[]>(request, "GET", `/enrollments/session-enrollments/?session=${session.id}`, token);
    expect(assignments).toEqual([]);
    await members.getByRole("checkbox", choice).check();
    await members.getByRole("button", { name: "1명 검토 후 등록" }).click();
    await page.getByRole("alertdialog", { name: "차시 수강생으로 등록할까요?" })
      .getByRole("button", { name: "1명 등록", exact: true }).click();
    await expect(members).toHaveCount(0);
    const group = page.getByRole("group", { name: `${student.name} 출결 상태 선택`, exact: true });
    await expect(group).toBeVisible();
    const unmarked = await readRoster();
    expect(unmarked).toMatchObject({
      session_id: session.id, date, roster_difference: [],
      unset: [{ enrollment_id: enrollmentId, student_name: student.name, schedule_id: null }],
    });
    expect(unmarked.unset[0].attendance_id).toBeGreaterThan(0);
    expect(attempts).toHaveLength(1);

    // Match the real mobile work list to the saved assignment before the guide records attendance.
    await page.reload();
    const work = page.getByRole("region", { name: "차시 업무", exact: true });
    await expect(work.getByRole("button", { name: /출결 미입력\s*1명/ })).toBeVisible();
    await work.getByRole("button", { name: "차시 업무 전체 보기" }).click();
    const list = page.getByRole("dialog", { name: "차시 업무", exact: true });
    const link = list.getByRole("link", { name: /출결표 열기/ });
    await expect(link).toHaveCount(1);
    await expect(link).toContainText(student.name);
    await expect(link).toHaveAttribute("href",
      `${new URL(attendance).pathname}?enrollment=${enrollmentId}&workMark=${unmarked.unset[0].attendance_id}`);
    await page.keyboard.press("Escape");
    await expect(list).toHaveCount(0);
    expect(await readRoster()).toEqual(unmarked);

    await page.setViewportSize({ width: 1366, height: 900 });
    await gotoAndSettle(page, `${QA_BASE}/workspace/guide?handbook=teacher&sheet=2`);
    const guide = page.getByRole("region", { name: "첫 수업 준비 확인" });
    const resume = guide.getByRole("button", { name: "첫 수업 이어가기" });
    await resume.click();
    await guide.getByRole("combobox", { name: "학생 선택" }).selectOption(String(student.id));
    await guide.getByRole("combobox", { name: "강의 선택" }).selectOption(String(lecture.id));
    await guide.getByRole("combobox", { name: "차시 선택" }).selectOption(String(session.id));
    await guide.getByRole("link", { name: "학생 출결 열기" }).click();
    const present = group.getByRole("button", { name: "현장", exact: true });
    const [saved] = await Promise.all([
      page.waitForResponse(r => r.request().method() === "PATCH" && /\/lectures\/attendance\/\d+\/$/.test(r.url())),
      present.click(),
    ]);
    expect(saved.ok()).toBe(true);
    expect(new URL(saved.url()).pathname).toMatch(new RegExp(`/lectures/attendance/${unmarked.unset[0].attendance_id}/$`));
    await expect(present).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(work.getByRole("button", { name: /출결 미입력\s*0명/ })).toBeVisible();
    await expect(present).toHaveAttribute("aria-pressed", "true");
    await page.goBack();
    await resume.click();
    await expect(guide.getByText("첫 출결 확인 완료")).toBeVisible();
    await page.reload();
    await resume.click();
    await expect(guide.getByText(/‘현장’ 상태로 저장/)).toBeVisible();
    expect(await readRoster()).toMatchObject({ session_id: session.id, date, unset: [], roster_difference: [] });
    const roster = await expectApi<unknown[] | { results: unknown[] }>(
      request, "GET", `/enrollments/?lecture=${lecture.id}`, token,
    );
    expect(Array.isArray(roster) ? roster : roster.results).toMatchObject([
      { lecture: lecture.id, student: { id: student.id }, status: "ACTIVE" },
    ]);
    const finalAssignments = await expectApi<unknown[]>(
      request, "GET", `/enrollments/session-enrollments/?session=${session.id}`, token,
    );
    expect(finalAssignments).toMatchObject([{ session: session.id, student_id: student.id }]);
    expect(attempts).toHaveLength(1);
  } finally {
    await page.unroute(endpoint, dropAcknowledgement);
    await cleanupExcelEnrollment(request, token, scope);
  }
}
