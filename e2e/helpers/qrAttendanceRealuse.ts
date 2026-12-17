import type { APIRequestContext, Page, TestInfo } from "@playwright/test";
import { expect } from "../fixtures/strictTest";
import { api, assertNoHorizontalOverflow, assertQaStudentParentRuntime, expectApi,
  loginThroughUi, logoutStudentApp, QA_BASE, reloadStudentApp, type QaFamily } from "./qaStudentParentScenario";
import { gotoAndSettle } from "./wait";
import { withQrCameraInput } from "./qrCameraInput";

type Point = { id: number; token: string; active: boolean };
type Participant = { id: number; status: string; checked_in_at: string | null; checked_out_at: string | null; completed_at: string | null };

/** Exact qa-* family owned by the existing clinic scenario; never production fixtures. */
export async function verifyQrAttendanceRealuse({ page, teacherPage, request, testInfo, family, adminAccess, lectureId, enrollmentId, recordClassSession }: {
  page: Page; teacherPage: Page; request: APIRequestContext; testInfo: TestInfo; family: QaFamily;
  adminAccess: string; lectureId: number; enrollmentId: number;
  recordClassSession: (id: number) => void;
}) {
  assertQaStudentParentRuntime();
  const student = family.students[0];
  const stamp = Date.now();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  const label = `QA QR 출석 ${stamp}`;
  let classSessionId: number | undefined;
  let clinicSessionId: number | undefined;
  const points: Point[] = [];
  const errors: unknown[] = [];
  const createSign = async (route: string, kind: "class" | "clinic") => {
    await gotoAndSettle(teacherPage, `${QA_BASE}${route}`);
    const tools = teacherPage.getByRole("dialog", { name: "출결 도구", exact: true });
    if (kind === "class") {
      const rosterUrl = teacherPage.url();
      await teacherPage.getByRole("button", { name: "출결 도구", exact: true }).click();
      await expect(tools.getByRole("heading", { name: "출결 도구", exact: true })).toBeInViewport();
      await expect(teacherPage).toHaveURL(rosterUrl);
      await assertNoHorizontalOverflow(teacherPage);
      await testInfo.attach("attendance-tools", { body: await teacherPage.screenshot(), contentType: "image/png" });
    }
    await (kind === "class" ? tools : teacherPage).getByRole("button", { name: "출결 QR 출력", exact: true }).click();
    const dialog = teacherPage.getByRole("dialog", { name: "출결 QR 출력", exact: true });
    const details = dialog.locator("details");
    if (!(await details.evaluate((element) => element.hasAttribute("open")))) await details.locator("summary").click();
    await dialog.getByLabel("인쇄할 이름").fill(`${label} ${kind}`);
    if (kind === "clinic") await dialog.getByLabel("클리닉 장소", { exact: true }).fill(label);
    const saved = teacherPage.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v1/lectures/attendance-qr/");
    await dialog.getByRole("button", { name: "QR 발급", exact: true }).click();
    const response = await saved;
    expect(response.status()).toBe(201);
    const point = await response.json() as Point;
    points.push(point);
    await expect(dialog.getByRole("heading", { name: `${label} ${kind}`, exact: true })).toBeVisible();
    const qr = dialog.getByLabel("출결 QR 인쇄 미리보기").locator(".ant-qrcode");
    await expect(qr.locator("svg")).toBeVisible();
    const photo = await qr.screenshot({ animations: "disabled" });
    await assertNoHorizontalOverflow(teacherPage);
    await testInfo.attach(`qr-${kind}-poster`, { body: await dialog.screenshot(), contentType: "image/png" });
    await dialog.getByRole("button", { name: "닫기", exact: true }).last().click();
    if (kind === "class") {
      await tools.getByRole("button", { name: "대화상자 종료" }).click();
      await expect(tools).toBeHidden();
    }
    return { point, photo };
  };
  const scanPhoto = async (photo: Buffer) => {
    await gotoAndSettle(page, `${QA_BASE}/student/attendance/scan`);
    await page.locator('input[type="file"]').setInputFiles({ name: "qr-sign.png", mimeType: "image/png", buffer: photo });
  };
  const scanCamera = async (photo: Buffer, ready: () => Promise<void>) => {
    await gotoAndSettle(page, `${QA_BASE}/student/attendance/scan`);
    await withQrCameraInput(page, photo, async () => {
      await page.getByRole("button", { name: "카메라로 QR 스캔", exact: true }).click();
      await ready();
    });
  };
  try {
    const lecture = await expectApi<{ title: string }>(request, "PATCH", `/lectures/lectures/${lectureId}/`, adminAccess, { start_date: today });
    const session = await expectApi<{ id: number }>(request, "POST", "/lectures/sessions/", adminAccess, { lecture: lectureId, title: label, date: today, order: 1 });
    classSessionId = session.id;
    // The parent owns enrollment targets; it must remove those before this session.
    recordClassSession(classSessionId);
    await expectApi(request, "POST", "/enrollments/session-enrollments/bulk_create/", adminAccess, { session: classSessionId, enrollments: [enrollmentId] });
    await expectApi(request, "POST", "/lectures/attendance/bulk_create/", adminAccess, { session: classSessionId, students: [student.id] });
    const rosterPath = `/workspace/lectures/${lectureId}/sessions/${classSessionId}/attendance`;
    const classSign = await createSign(rosterPath, "class");
    await gotoAndSettle(teacherPage, `${QA_BASE}/workspace/mobile`);
    await teacherPage.getByRole("button", { name: "수업 출석 QR", exact: true }).click();
    const picker = teacherPage.getByRole("dialog", { name: "수업 출석 QR", exact: true });
    await picker.getByRole("button", { name: lecture.title, exact: true }).click();
    await picker.getByRole("button").filter({ hasText: label }).click();
    const sessionPoster = teacherPage.getByLabel("출결 QR 인쇄 미리보기");
    await expect(sessionPoster.getByRole("heading", { name: label, exact: true })).toBeVisible();
    const sessionPhoto = await sessionPoster.locator(".ant-qrcode").screenshot({ animations: "disabled" });
    await logoutStudentApp(page);
    await loginThroughUi(page, student.ps_number, student.password);
    await page.setViewportSize({ width: 390, height: 844 });
    await scanCamera(sessionPhoto, () => expect(page.getByText("출석이 기록되었습니다.", { exact: true })).toBeVisible());
    await page.getByRole("link", { name: "내 출결 기록 보기" }).click();
    await reloadStudentApp(page);
    await expect(page.getByText(label, { exact: false })).toBeVisible();
    const summary = await expectApi<{ count: number; results: Array<{ id: number; status: string; qr_checked_in_at: string }> }>(request, "GET", `/lectures/attendance/?session=${classSessionId}`, adminAccess);
    expect(summary.results).toEqual(expect.arrayContaining([expect.objectContaining({ status: "PRESENT", qr_checked_in_at: expect.any(String) })]));
    await gotoAndSettle(teacherPage, QA_BASE + "/workspace/dashboard");
    const todayClasses = teacherPage.getByRole("region", { name: "오늘 수업", exact: true });
    const attendanceLink = todayClasses.locator(`a[href="${rosterPath}"]`);
    await expect(attendanceLink).toBeVisible();
    await attendanceLink.click();
    await expect(teacherPage).toHaveURL(QA_BASE + rosterPath);
    const statusSelector = teacherPage.getByRole("group", { name: `${student.name} 출결 상태 선택`, exact: true });
    const present = statusSelector.getByRole("button", { name: "현장", exact: true, pressed: true });
    await expect(present).toBeVisible();
    await teacherPage.reload({ waitUntil: "domcontentloaded" });
    await expect(present).toBeVisible();

    // Permission failure must remain recoverable through the real photo decoder.
    await gotoAndSettle(page, `${QA_BASE}/student/attendance/scan`);
    await withQrCameraInput(page, classSign.photo, async () => {
      await page.getByRole("button", { name: "카메라로 QR 스캔", exact: true }).click();
      await expect(page.getByRole("alert")).toContainText("카메라를 열지 못했습니다");
      await page.locator('input[type="file"]').setInputFiles({ name: "qr-recovery.png", mimeType: "image/png", buffer: classSign.photo });
      await expect(page.getByText("이미 출석 기록이 있습니다.", { exact: true })).toBeVisible();
    }, "denied");
    const repeatedClass = await expectApi<typeof summary>(request, "GET", `/lectures/attendance/?session=${classSessionId}`, adminAccess);
    const attendanceState = (rows: typeof summary.results) => rows.map(({ id, status, qr_checked_in_at }) => ({ id, status, qr_checked_in_at }));
    expect(attendanceState(repeatedClass.results)).toEqual(attendanceState(summary.results));

    const clinic = await expectApi<{ id: number }>(request, "POST", "/clinic/sessions/", adminAccess, {
      title: label, date: today, start_time: `${time}:00`, duration_minutes: 60, location: label,
      max_participants: 5, target_lecture_ids: [], target_grade: null, target_school_type: null,
    });
    clinicSessionId = clinic.id;
    const participant = await expectApi<Participant>(request, "POST", "/clinic/participants/", adminAccess, { session: clinic.id, student: student.id });
    expect(participant.status).toBe("booked");
    const clinicSign = await createSign("/workspace/clinic/home", "clinic");
    await scanCamera(clinicSign.photo, () => expect(page.getByRole("button", { name: "등원하기", exact: true })).toBeVisible());
    await page.getByRole("button", { name: "등원하기", exact: true }).click();
    await expect(page.getByText("등원이 기록되었습니다.", { exact: true })).toBeVisible();
    const arrival = await expectApi<Participant>(request, "GET", `/clinic/participants/${participant.id}/`, adminAccess);
    expect(arrival.status).toBe("attended"); expect(arrival.checked_in_at).toBeTruthy();
    expect(arrival.checked_out_at).toBeNull(); expect(arrival.completed_at).toBeNull();
    await scanCamera(clinicSign.photo, () => expect(page.getByRole("button", { name: "하원하기", exact: true })).toBeVisible());
    await page.getByRole("button", { name: "하원하기", exact: true }).click();
    await expect(page.getByText("하원이 기록되었습니다.", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "내 클리닉 기록 보기" }).click();
    await reloadStudentApp(page);
    await expect(page.getByRole("region", { name: "최근 클리닉 등원·하원 기록" })).toContainText(label);
    const departure = await expectApi<Participant>(request, "GET", `/clinic/participants/${participant.id}/`, adminAccess);
    expect(departure.checked_in_at).toBe(arrival.checked_in_at);
    expect(departure.checked_out_at).toBeTruthy(); expect(departure.completed_at).toBeNull();
    await scanPhoto(clinicSign.photo);
    await page.getByRole("button", { name: "하원 기록 확인", exact: true }).click();
    await expect(page.getByText("이미 하원 기록이 있습니다.", { exact: true })).toBeVisible();
    const repeated = await expectApi<Participant>(request, "GET", `/clinic/participants/${participant.id}/`, adminAccess);
    expect(repeated.checked_out_at).toBe(departure.checked_out_at);
    await testInfo.attach("qr-camera-db-readback", {
      contentType: "application/json",
      body: Buffer.from(JSON.stringify({
        cameraInput: "generated QR frames; physical camera not exercised",
        dataSource: "isolated development APIs",
        classCameraSaved: attendanceState(summary.results),
        classPhotoRecovery: attendanceState(repeatedClass.results),
        clinicCameraSaved: { id: departure.id, status: departure.status,
          checked_in_at: departure.checked_in_at, checked_out_at: departure.checked_out_at, completed_at: departure.completed_at },
        clinicPhotoRepeatedAt: repeated.checked_out_at,
        cameraTracksEndedBeforeFixtureCleanup: true,
      }, null, 2)),
    });
    await assertNoHorizontalOverflow(page);
    await testInfo.attach("qr-clinic-saved-390", { body: await page.screenshot(), contentType: "image/png" });
  } catch (error) {
    errors.push(error);
  } finally {
    const failures: string[] = [];
    for (const point of points) {
      try {
        const updated = await expectApi<Point>(request, "PATCH", `/lectures/attendance-qr/${point.id}/`, adminAccess, { active: false });
        expect(updated.active).toBe(false);
      } catch { failures.push("QR deactivation failed"); }
    }
    for (const path of [
      ...(clinicSessionId ? [`/clinic/sessions/${clinicSessionId}/`] : []),
    ]) {
      try {
        const removed = await api(request, "DELETE", path, adminAccess);
        expect([204, 404]).toContain(removed.status);
        expect((await api(request, "GET", path, adminAccess)).status).toBe(404);
      } catch { failures.push("QR synthetic session cleanup failed"); }
    }
    if (failures.length) errors.push(new Error(failures.join("; ")));
  }
  if (errors.length) throw new AggregateError(errors, "QR real-use verification or fixture cleanup failed");
}
