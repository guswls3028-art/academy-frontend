import ExcelJS from "exceljs";
import type { APIRequestContext, Locator, Page, TestInfo } from "@playwright/test";
import { expect } from "../fixtures/strictTest";
import { api, assertNoHorizontalOverflow, assertParentProjection, cleanupQaFamily, expectApi, loginApi, QA_BASE, type QaFamily, type QaStudent } from "../helpers/qaStudentParentScenario";
import { gotoAndSettle } from "../helpers/wait";

/** Owned by the learning case; kept separate from its manual-picker/video graph. */
export type ExcelEnrollmentState = { lectureId?: number; sessionIds: number[]; imported?: QaFamily };
type Enrollment = { id: number; lecture: number; student: { id: number }; status: string };
type SessionEnrollment = { id: number; session: number; enrollment: number; student_id: number };
type Attendance = { id: number; session: number; enrollment_id: number; status: string; memo: string };
type Ledger = {
  enrolled_count: number; created_students_count: number; total: number; excluded_count: number;
  not_found_students_count: number; ambiguous_students_count: number; session_id: number;
  session_enrolled_count: number; withdrawn_session_preserved_count: number;
  enrolled_rows: Array<{ row: number; name: string; student_id: number; session_registration?: string }>;
  excluded_rows: Array<{ row: number; name: string; reason_code: string; error: string }>;
};

async function list<T>(request: APIRequestContext, token: string, path: string): Promise<T[]> {
  const value = await expectApi<T[] | { count: number; next: string | null; results: T[] }>(
    request, "GET", `${path}&page_size=100`, token,
  );
  if (Array.isArray(value)) return value;
  expect(value.next).toBeFalsy();
  expect(value.results).toHaveLength(value.count);
  return value.results;
}

async function capture(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await assertNoHorizontalOverflow(page);
  await testInfo.attach(name, {
    body: await page.screenshot({ path: testInfo.outputPath(`${name}.png`), animations: "disabled", fullPage: true }),
    contentType: "image/png",
  });
}

async function expectLedger(dialog: Locator, ledger: Ledger): Promise<void> {
  await expect(dialog.getByText(`전체 ${ledger.total}명`, { exact: true })).toBeVisible();
  await expect(dialog.getByLabel("등록 결과 요약")).toContainText(new RegExp(`수강 등록\\s*${ledger.enrolled_count}명`));
  await expect(dialog.getByLabel("등록 결과 요약")).toContainText(new RegExp(`확인 필요\\s*${ledger.excluded_count}명`));
  const summary = dialog.getByLabel("등록 결과 요약");
  await expect(summary).toContainText(new RegExp(`차시 등록\\s*${ledger.session_enrolled_count}명`));
  if (ledger.withdrawn_session_preserved_count > 0) {
    await expect(summary).toContainText(new RegExp(`차시 퇴원 유지\\s*${ledger.withdrawn_session_preserved_count}명`));
  } else {
    await expect(summary).not.toContainText("차시 퇴원 유지");
  }
  const successful = dialog.getByRole("region", { name: "등록 완료", exact: true });
  const excluded = dialog.getByRole("region", { name: "확인 필요", exact: true });
  for (const row of ledger.enrolled_rows) {
    const item = successful.getByRole("listitem").filter({ hasText: row.name });
    await expect(item).toContainText(`${row.row}행`);
    if (row.session_registration === "withdrawal_preserved") await expect(item).toContainText("차시 퇴원 유지");
  }
  for (const row of ledger.excluded_rows) {
    const item = excluded.getByRole("listitem").filter({ hasText: `${row.row}행` });
    await expect(item).toContainText(row.name);
    await expect(item).toContainText(row.error);
  }
}

export async function verifyExcelEnrollment(
  page: Page, request: APIRequestContext, token: string, family: QaFamily,
  state: ExcelEnrollmentState, testInfo: TestInfo,
): Promise<void> {
  const title = `QA Excel enrollment ${Date.now()}`;
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
  const lecture = await expectApi<{ id: number }>(request, "POST", "/lectures/lectures/", token, {
    title, name: "QA엑셀", subject: "수학", is_active: true, start_date: date,
  });
  state.lectureId = lecture.id;
  expect(Number.isSafeInteger(lecture.id) && lecture.id > 0).toBe(true);
  for (const order of [1, 2, 3]) {
    const session = await expectApi<{ id: number }>(request, "POST", "/lectures/sessions/", token, {
      lecture: lecture.id, title: `QA Excel ${order}차시`, order, date,
    });
    state.sessionIds.push(session.id);
    expect(Number.isSafeInteger(session.id) && session.id > 0).toBe(true);
  }
  const studentCount = async () => (await expectApi<{ count: number }>(request, "GET", "/students/?page_size=1", token)).count;
  const beforeStudentCount = await studentCount();
  expect(Number.isSafeInteger(beforeStudentCount)).toBe(true);
  const enrollments = () => list<Enrollment>(request, token, `/enrollments/?lecture=${lecture.id}`);
  const sessionRows = (id: number) => list<SessionEnrollment>(request, token, `/enrollments/session-enrollments/?session=${id}`);
  expect(await enrollments()).toEqual([]);
  const [first, second] = family.students;
  const missing = `QA Excel absent ${lecture.id}`;
  let firstEnrollmentId: number | undefined;
  let secondEnrollmentId: number | undefined;
  let retainedSessionRowId: number | undefined;
  const submittedJobs = new Set<string>();

  async function uploadWorkbook(
    mode: string, fileName: string, buffer: Buffer, selectedSession?: number, hasInvalidRow = false,
  ) {
    const isLecture = selectedSession === undefined;
    const targetSession = selectedSession ?? state.sessionIds[0];
    await page.setViewportSize({ width: isLecture ? 1366 : 390, height: 900 });
    await gotoAndSettle(page, `${QA_BASE}/workspace/lectures/${lecture.id}${isLecture ? "" : `/sessions/${targetSession}/attendance`}`);
    await page.getByRole("button", { name: "수강생 등록", exact: true }).first().click();
    if (isLecture) await page.getByRole("button", { name: "엑셀로 일괄 등록", exact: true }).click();
    if (isLecture) await page.getByRole("button", { name: "기존 학생만 1차시에 등록" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(isLecture ? "수강생 엑셀 업로드" : "차시 수강생 등록", { exact: true })).toBeVisible();
    await dialog.locator('input[type="file"]').setInputFiles({
      name: fileName, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer,
    });
    if (hasInvalidRow) await expect(dialog.getByText(isLecture ? "입력 확인 필요 1명" : "정상 3명 · 입력 확인 1명", { exact: true })).toBeVisible();
    const accepted = page.waitForResponse(response => response.request().method() === "POST"
      && new URL(response.url()).pathname === "/api/v1/enrollments/lecture_enroll_from_excel/");
    if (isLecture) await dialog.getByRole("button", { name: "맞아요, 등록하기" }).click();
    else {
      await dialog.getByRole("button", { name: "엑셀로 일괄 등록", exact: true }).click();
      await page.getByRole("alertdialog", { name: "엑셀 수강등록 최종 확인" })
        .getByRole("button", { name: `${hasInvalidRow ? 3 : 1}명 등록 요청`, exact: true }).click();
    }
    const response = await accepted;
    expect(response.status()).toBe(202);
    const body = response.request().postData()!;
    expect(body).toContain(`name="lecture_id"\r\n\r\n${lecture.id}`);
    if (isLecture) expect(body).not.toContain('name="session_id"');
    else expect(body).toContain(`name="session_id"\r\n\r\n${targetSession}`);
    const { job_id: jobId } = await response.json() as { job_id: string };
    expect(jobId).toBeTruthy();
    expect(submittedJobs.has(jobId)).toBe(false);
    submittedJobs.add(jobId);
    let ledger: Ledger | undefined;
    await expect.poll(async () => {
      const job = await expectApi<{ status: string; result?: Ledger }>(request, "GET", `/enrollments/excel_job_status/${jobId}/`, token);
      expect(["FAILED", "ERROR"]).not.toContain(job.status);
      ledger = job.result;
      return job.status;
    }, { timeout: 90_000, message: `real ${mode} Excel worker completes` }).toBe("DONE");
    if (!ledger) throw new Error(`Excel job ${jobId} finished without a result`);
    const result = page.getByRole("dialog", { name: "수강 등록 결과" });
    await expect(result).toBeVisible({ timeout: 30_000 });
    await expectLedger(result, ledger);
    await capture(page, testInfo, `real-excel-${mode}-result-${isLecture ? 1366 : 390}`);
    await page.setViewportSize({ width: isLecture ? 390 : 1366, height: 900 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(result).toBeVisible();
    await expectLedger(result, ledger);
    await capture(page, testInfo, `real-excel-${mode}-restored-${isLecture ? 390 : 1366}`);
    return { ledger, result };
  }

  // The last request corrects only the failed existing student in the second session.
  for (const mode of ["lecture", "session", "corrected"] as const) {
    const isLecture = mode === "lecture";
    const corrected = mode === "corrected";
    const targetSession = state.sessionIds[isLecture ? 0 : 1];
    const matched = isLecture || corrected ? first : second;
    const invalid = isLecture ? second : first;
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("학생목록").addRows([
      ["이름", "학부모 전화번호"],
      [matched.name, family.parentPhone],
      ...(!corrected ? [[invalid.name, "0101234567"], [missing, family.parentPhone], [matched.name, family.parentPhone]] : []),
    ]);
    const { ledger, result } = await uploadWorkbook(
      mode, `qa-excel-${mode}.xlsx`, Buffer.from(await workbook.xlsx.writeBuffer()),
      isLecture ? undefined : targetSession, !corrected,
    );
    expect(ledger).toMatchObject({
      enrolled_count: 1, created_students_count: 0, session_id: targetSession,
      session_enrolled_count: 1, withdrawn_session_preserved_count: 0,
      total: corrected ? 1 : 4, excluded_count: corrected ? 0 : 3,
      not_found_students_count: corrected ? 0 : 1, ambiguous_students_count: 0,
      enrolled_rows: [{ row: 2, name: matched.name, student_id: matched.id }],
    });
    expect(ledger.excluded_rows.map(row => [row.row, row.name, row.reason_code])).toEqual(corrected ? [] : [
      [3, invalid.name, "invalid_row"], [4, missing, "not_found"], [5, matched.name, "duplicate_in_file"],
    ]);
    const rows = await enrollments();
    expect(rows.every(row => row.lecture === lecture.id && row.status === "ACTIVE")).toBe(true);
    expect(rows.map(row => row.student.id).sort((a, b) => a - b))
      .toEqual((isLecture ? [first.id] : [first.id, second.id]).sort((a, b) => a - b));
    if (isLecture) firstEnrollmentId = rows[0].id;
    expect(rows.find(row => row.student.id === first.id)?.id).toBe(firstEnrollmentId);
    if (mode === "session") secondEnrollmentId = rows.find(row => row.student.id === second.id)!.id;
    if (!isLecture) expect(rows.find(row => row.student.id === second.id)?.id).toBe(secondEnrollmentId);
    const memberships = await sessionRows(targetSession);
    expect(memberships.every(row => row.session === targetSession)).toBe(true);
    expect(memberships.map(row => row.student_id).sort((a, b) => a - b))
      .toEqual((corrected ? [first.id, second.id] : [matched.id]).sort((a, b) => a - b));
    if (mode === "session") retainedSessionRowId = memberships[0].id;
    if (corrected) expect(memberships.find(row => row.student_id === second.id)?.id).toBe(retainedSessionRowId);
    // Explicit session uploads must not add the sibling to the default first session.
    expect((await sessionRows(state.sessionIds[0])).map(row => row.student_id)).toEqual([first.id]);
    expect(await studentCount()).toBe(beforeStudentCount);
    await result.getByRole("button", { name: "확인", exact: true }).click();
    await expect(page.getByText(matched.name, { exact: true }).first()).toBeVisible();
  }
  // Use the previous lesson's real roster to register only the first sibling.
  // Later withdrawals exercise the same saved attendance and membership.
  if (firstEnrollmentId === undefined) throw new Error("Excel fixture is missing the first enrollment");
  const enrollmentId = firstEnrollmentId;
  const [firstSession, , thirdSession] = state.sessionIds;
  await page.setViewportSize({ width: 1366, height: 900 });
  await gotoAndSettle(page, `${QA_BASE}/workspace/lectures/${lecture.id}/sessions/${thirdSession}/attendance`);
  await page.getByRole("button", { name: "수강생 등록", exact: true }).first().click();
  const picker = page.getByRole("dialog", { name: "차시 수강생 등록", exact: true });
  const firstChoice = picker.getByRole("checkbox", { name: `${first.name} 선택`, exact: true });
  const secondChoice = picker.getByRole("checkbox", { name: `${second.name} 선택`, exact: true });
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await expect(firstChoice).toBeChecked();
    await expect(secondChoice).toBeChecked();
    await expect(picker.getByText(/추가 가능 2명.*이번 차시에 이미 등록 0명/)).toBeVisible();
    await expect(picker.getByRole("button", { name: "학원 전체에서 찾기", exact: true })).toBeInViewport();
    await expect(picker.getByRole("button", { name: "2명 검토 후 등록", exact: true })).toBeInViewport();
    expect(await picker.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await capture(page, testInfo, `real-excel-session-roster-${width}`);
  }
  await secondChoice.uncheck();
  await picker.getByRole("button", { name: "1명 검토 후 등록", exact: true }).click();
  const confirmation = page.getByRole("alertdialog", { name: "차시 수강생으로 등록할까요?", exact: true });
  await expect(confirmation).toContainText(first.name);
  await expect(confirmation).not.toContainText(second.name);
  expect(await sessionRows(thirdSession)).toEqual([]);
  expect(await list(request, token, `/lectures/attendance/?session=${thirdSession}`)).toEqual([]);
  const [registered] = await Promise.all([
    page.waitForResponse(response => response.request().method() === "POST"
      && new URL(response.url()).pathname === "/api/v1/lectures/attendance/bulk_create/"),
    confirmation.getByRole("button", { name: "1명 등록", exact: true }).click(),
  ]);
  expect(registered.status()).toBe(201);
  expect(registered.request().postDataJSON()).toMatchObject({ session: thirdSession, students: [first.id] });
  await expect(picker).toHaveCount(0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("group", { name: `${first.name} 출결 상태 선택`, exact: true })
    .getByRole("button", { name: "미입력", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("group", { name: `${second.name} 출결 상태 선택`, exact: true })).toHaveCount(0);
  expect(await sessionRows(thirdSession)).toEqual([expect.objectContaining({ enrollment: enrollmentId, student_id: first.id })]);
  expect(await list<Attendance>(request, token, `/lectures/attendance/?session=${thirdSession}`))
    .toEqual([expect.objectContaining({ enrollment_id: enrollmentId, status: "UNSET" })]);
  const readAttendance = async () => (await list<Attendance>(
    request, token, `/lectures/attendance/?enrollment=${enrollmentId}`,
  )).map(({ id, session, enrollment_id, status, memo }) => ({ id, session, enrollment_id, status, memo }))
    .sort((a, b) => a.session - b.session);
  const before = await readAttendance();
  expect(before.map(row => row.session)).toEqual([...state.sessionIds].sort((a, b) => a - b));
  for (const row of before) {
    expect(row.enrollment_id).toBe(enrollmentId);
    await expectApi(request, "PATCH", `/lectures/attendance/${row.id}/`, token, { memo: `QA Excel memo ${row.session}` });
  }
  for (const [scope, session] of [["session", thirdSession], ["lecture", firstSession]] as const) {
    const row = before.find(item => item.session === session)!;
    await expectApi(request, "PATCH", `/lectures/attendance/${row.id}/`, token, {
      status: "SECESSION", confirm_secession: true, secession_scope: scope,
    });
  }
  const enrollment = () => expectApi<Enrollment>(request, "GET", `/enrollments/${enrollmentId}/`, token);
  expect(await enrollment()).toMatchObject({ id: enrollmentId, lecture: lecture.id, student: { id: first.id }, status: "INACTIVE" });
  const withdrawn = before.map(row => ({ ...row, status: "SECESSION", memo: `QA Excel memo ${row.session}` }));
  expect(await readAttendance()).toEqual(withdrawn);
  const readRosters = () => Promise.all(state.sessionIds.map(async sessionId => {
    const rows = await sessionRows(sessionId);
    return rows.map(({ id, session, enrollment, student_id }) => ({ id, session, enrollment, student_id }));
  }));
  const historicalRosters = await readRosters();
  expect(historicalRosters.map(rows => rows.filter(row => row.enrollment === enrollmentId).length)).toEqual([1, 1, 0]);

  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("학생목록").addRows([["이름", "학부모 전화번호"], [first.name, family.parentPhone]]);
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  let thirdMembershipId: number | undefined;
  for (const mode of ["withdrawn-lecture", "restore-third", "retry-third"] as const) {
    const preserve = mode === "withdrawn-lecture";
    const { ledger, result } = await uploadWorkbook(
      mode, "qa-excel-reenroll.xlsx", buffer, preserve ? undefined : thirdSession,
    );
    expect(ledger).toMatchObject({
      enrolled_count: 1, total: 1, excluded_count: 0, created_students_count: 0,
      session_id: preserve ? firstSession : thirdSession,
      session_enrolled_count: preserve ? 0 : 1, withdrawn_session_preserved_count: preserve ? 1 : 0,
    });
    expect(ledger.enrolled_rows).toEqual([{
      row: 2, name: first.name, student_id: first.id, ...(preserve ? { session_registration: "withdrawal_preserved" } : {}),
    }]);
    expect(await enrollment()).toMatchObject({ id: enrollmentId, status: "ACTIVE" });
    expect(await readAttendance()).toEqual(withdrawn.map(row => ({
      ...row, status: !preserve && row.session === thirdSession ? "UNSET" : "SECESSION",
    })));
    const rosters = await readRosters();
    expect(rosters.slice(0, 2)).toEqual(historicalRosters.slice(0, 2));
    if (preserve) {
      expect(rosters[2]).toEqual([]);
    } else {
      expect(rosters[2]).toHaveLength(1);
      expect(rosters[2][0]).toMatchObject({ session: thirdSession, enrollment: enrollmentId, student_id: first.id });
      if (mode === "restore-third") thirdMembershipId = rosters[2][0].id;
      expect(rosters[2][0].id).toBe(thirdMembershipId);
    }
    await result.getByRole("button", { name: "확인", exact: true }).click();
  }
  expect(submittedJobs.size).toBe(6);
  expect(await studentCount()).toBe(beforeStudentCount);

  // Use only the disposable family and suppress both notices. The same file must never
  // enroll the new sibling in a session or change historical attendance.
  await page.setViewportSize({ width: 1366, height: 900 });
  const beforeRosters = await readRosters();
  const beforeAttendance = await readAttendance();
  const name = "QA엑셀신규" + lecture.id;
  const courseBook = new ExcelJS.Workbook();
  courseBook.addWorksheet("학생목록").addRows([
    ["이름", "학부모전화번호"], [first.name, family.parentPhone], [second.name, family.parentPhone],
    [name, family.parentPhone], ["QA형식오류", "0101234567"],
  ]);
  await gotoAndSettle(page, QA_BASE + "/workspace/lectures/" + lecture.id);
  await page.getByRole("button", { name: "수강생 등록", exact: true }).first().click();
  await page.getByRole("button", { name: "엑셀로 일괄 등록", exact: true }).click();
  const requestFor = (endpoint: string) => page.waitForResponse(response =>
    response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v1/students/" + endpoint + "/");
  const previewResponse = requestFor("course-import-preview");
  await page.getByRole("dialog").locator('input[type="file"]').setInputFiles({
    name: "qa-course-import.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(await courseBook.xlsx.writeBuffer()),
  });
  const preview = await previewResponse;
  expect(preview.status()).toBe(202);
  const { job_id: previewId } = await preview.json() as { job_id: string };
  const review = page.getByRole("dialog", { name: "수강생 명단 검토" });
  await expect(review).toBeVisible({ timeout: 90_000 });
  await expect(review.getByLabel("처리 구분별 보기")).toContainText(/신규 학생\s*1명.*이미 수강\s*2명.*제외\s*1명/);
  expect(await studentCount()).toBe(beforeStudentCount);
  for (const label of ["학생", "학부모"]) await review.getByLabel(label + " 첫 수강 안내", { exact: true }).selectOption("skip");
  await capture(page, testInfo, "real-excel-course-review-1366");
  await review.getByRole("button", { name: "1명 등록 검토" }).click();
  const confirmationDialog = page.getByRole("alertdialog", { name: "강의 등록 최종 확인" });
  await confirmationDialog.getByRole("radio", { name: "직접 입력" }).first().check();
  await confirmationDialog.getByLabel("학생 직접 입력 비밀번호").fill(first.password);
  await confirmationDialog.getByLabel("학생 비밀번호 확인").fill(first.password);
  await confirmationDialog.getByRole("radio", { name: "전화번호 뒤 4자리" }).last().check();
  const confirmResponse = requestFor("course-import-confirm");
  await confirmationDialog.getByRole("button", { name: "1명 등록 요청" }).click();
  const confirmed = await confirmResponse;
  expect(confirmed.status()).toBe(202);
  const { job_id: jobId } = await confirmed.json() as { job_id: string };
  const courseResult = page.getByRole("dialog", { name: "강의 등록 결과" });
  await expect(courseResult).toBeVisible({ timeout: 90_000 });
  const enrolled = await enrollments();
  const added = enrolled.filter(row => row.student.id !== first.id && row.student.id !== second.id);
  expect(added).toHaveLength(1);
  const student = await expectApi<QaStudent>(request, "GET", "/students/" + added[0].student.id + "/", token);
  expect(student).toMatchObject({ name, parent_phone: family.parentPhone, id: added[0].student.id });
  state.imported = { ...family, students: [{ ...student, password: first.password }] };
  expect(enrolled).toHaveLength(3);
  expect(added[0]).toMatchObject({ lecture: lecture.id, status: "ACTIVE" });
  expect(await studentCount()).toBe(beforeStudentCount + 1);
  expect(await readRosters()).toEqual(beforeRosters);
  expect(await readAttendance()).toEqual(beforeAttendance);
  const status = await expectApi(request, "GET", "/students/excel_job_status/" + jobId + "/", token);
  expect(status).toMatchObject({ status: "DONE", result: { created: 1, course_registration: {
    lecture: lecture.id, request_id: previewId, enrolled_count: 1, already_count: 2, student_notice: "skip", parent_notice: "skip",
  } } });
  const parent = await loginApi(request, family.parentPhone, family.parentPassword);
  await assertParentProjection(request, parent.access, student, student.id);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(courseResult).toBeVisible({ timeout: 30_000 });
  await expect(courseResult.getByLabel("등록 결과 요약")).toContainText(/수강 추가\s*1명.*신규 계정\s*1명.*이미 수강\s*2명.*확인 필요\s*1명/);
  await expect(courseResult).toContainText(name);
  await courseResult.locator("summary").click();
  await expect(courseResult.getByText("선택에 따라 미발송", { exact: true })).toHaveCount(2);
  await capture(page, testInfo, "real-excel-course-result-390");
  await courseResult.getByRole("button", { name: "확인", exact: true }).click();
  await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  await page.setViewportSize({ width: 1366, height: 900 });
}

export async function cleanupExcelEnrollment(request: APIRequestContext, token: string, state: ExcelEnrollmentState): Promise<void> {
  if (!state.lectureId) return;
  // Scope every read/delete to ids created by this case; outer canary cleanup still proves tenant/user zero.
  for (const session of state.sessionIds) {
    const attendance = await list<{ id: number; session: number }>(request, token, `/lectures/attendance/?session=${session}`);
    const memberships = await list<SessionEnrollment>(request, token, `/enrollments/session-enrollments/?session=${session}`);
    for (const row of attendance) {
      expect(row.session).toBe(session);
      await expectApi(request, "DELETE", `/lectures/attendance/${row.id}/`, token, undefined, [204, 404]);
    }
    for (const row of memberships) {
      expect(row.session).toBe(session);
      await expectApi(request, "DELETE", `/enrollments/session-enrollments/${row.id}/`, token, undefined, [204, 404]);
    }
    expect(await list(request, token, `/lectures/attendance/?session=${session}`)).toEqual([]);
    expect(await list(request, token, `/enrollments/session-enrollments/?session=${session}`)).toEqual([]);
  }
  for (const row of await list<Enrollment>(request, token, `/enrollments/?lecture=${state.lectureId}`)) {
    expect(row.lecture).toBe(state.lectureId);
    await expectApi(request, "DELETE", `/enrollments/${row.id}/`, token, undefined, [204, 404]);
  }
  expect(await list(request, token, `/enrollments/?lecture=${state.lectureId}`)).toEqual([]);
  if (state.imported) {
    await cleanupQaFamily(request, token, state.imported);
    state.imported = undefined;
  }
  for (const session of state.sessionIds) {
    await expectApi(request, "DELETE", `/lectures/sessions/${session}/`, token, undefined, [204, 404]);
    expect((await api(request, "GET", `/lectures/sessions/${session}/`, token)).status).toBe(404);
  }
  await expectApi(request, "DELETE", `/lectures/lectures/${state.lectureId}/`, token, undefined, [204, 404]);
  expect((await api(request, "GET", `/lectures/lectures/${state.lectureId}/`, token)).status).toBe(404);
  state.lectureId = undefined;
  state.sessionIds = [];
}
