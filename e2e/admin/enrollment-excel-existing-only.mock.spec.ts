import ExcelJS from "exceljs";
import type { Page, Route } from "@playwright/test";

import { expect, test } from "../fixtures/strictTest";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const LECTURE_ID = 9961;
const SESSION_ID = 9962;

type ApiOptions = {
  firstJobFailed?: boolean;
  progressUnavailableOnce?: boolean;
  detailedResult?: boolean;
};

function localJwt(): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 3600,
    tenant_code: "hakwonplus",
    user_id: 12,
  })}.sig`;
}

async function existingStudentWorkbook(lectureTitle = "고1 기존학생반"): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("학생목록");
  worksheet.addRow(["학생번호", "이름", "학부모전화번호", "학생전화번호", "강의명"]);
  worksheet.addRow(["EXISTING-001", "김지우a", "01087654321", "", lectureTitle]);
  worksheet.addRow(["", "김지우b", "01087654321", "", lectureTitle]);
  worksheet.addRow(["", "김지우1", "01082220000", "", lectureTitle]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

async function installApi(page: Page, submittedBodies: string[], options: ApiOptions = {}) {
  let progressPolls = 0;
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
        feature_flags: {},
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
    if (path === `/lectures/lectures/${LECTURE_ID}/`) {
      return json({
        id: LECTURE_ID,
        title: "고1 기존학생반",
        name: "고1 기존학생반",
        subject: "수학",
        start_date: "2026-08-01",
        end_date: "2026-09-30",
      });
    }
    if (path === `/lectures/sessions/${SESSION_ID}/`) {
      return json({
        id: SESSION_ID,
        lecture: LECTURE_ID,
        title: "기존학생 확인 1차시",
        order: 1,
        regular_order: 1,
        session_type: "REGULAR",
        date: "2026-08-01",
      });
    }
    if (path === "/lectures/sessions/") {
      return json({
        count: 1,
        results: [{
          id: SESSION_ID,
          lecture: LECTURE_ID,
          title: "기존학생 확인 1차시",
          order: 1,
          regular_order: 1,
          session_type: "REGULAR",
          date: "2026-08-01",
        }],
      });
    }
    if (path === "/lectures/attendance/matrix/") {
      return json({
        lecture: { id: LECTURE_ID, title: "고1 기존학생반" },
        sessions: [],
        students: [],
      });
    }
    if (path === "/lectures/attendance/" && method === "GET") {
      return json({ count: 0, page_size: 50, results: [] });
    }
    if (path === "/enrollments/session-enrollments/" || path === "/enrollments/") {
      return json([]);
    }
    if (path === "/students/") {
      return json({ count: 0, page_size: 100, results: [] });
    }
    if (path === "/enrollments/lecture_enroll_from_excel/" && method === "POST") {
      submittedBodies.push(request.postDataBuffer()?.toString("latin1") ?? "");
      return json({ job_id: `existing-enroll-${submittedBodies.length}`, status: "PENDING" }, 202);
    }
    const progressMatch = path.match(/^\/jobs\/existing-enroll-(\d+)\/progress\/$/);
    if (progressMatch) {
      progressPolls += 1;
      if (options.progressUnavailableOnce && progressPolls === 1) {
        return json({ job_id: `existing-enroll-${progressMatch[1]}`, status: "UNKNOWN" });
      }
      const attempt = Number(progressMatch[1]);
      if (options.firstJobFailed && attempt === 1) {
        return json({
          job_id: `existing-enroll-${attempt}`,
          job_type: "excel_parsing",
          status: "FAILED",
          error_message: "학생 명부에서 등록할 수 있는 학생을 찾지 못했습니다.",
        });
      }
      return json({
        job_id: `existing-enroll-${attempt}`,
        job_type: "excel_parsing",
        status: "DONE",
        result: {
          enrolled_count: 1,
          created_students_count: 0,
          not_found_students_count: attempt === 1 && !options.detailedResult ? 1 : 0,
          ambiguous_students_count: attempt === 1 ? 1 : 0,
          session_id: SESSION_ID,
          ...(options.detailedResult ? {
            total: 3,
            excluded_count: 2,
            session_enrolled_count: 0,
            withdrawn_session_preserved_count: 1,
            enrolled_rows: [{ row: 2, name: "등록완료학생", student_id: 1, session_registration: "withdrawal_preserved" }],
            excluded_rows: [
              { row: 3, name: "전화오류학생", error: "학부모 전화번호 형식을 확인해 주세요.", reason_code: "invalid_row" },
              { row: 4, name: "중복명부학생", error: "동일 정보 학생이 여러 명입니다.", reason_code: "ambiguous" },
            ],
          } : {}),
        },
      });
    }
    return json({ count: 0, results: [] });
  });
}

for (const width of [390, 1366]) {
  test(`입력 오류 행을 수정하고 진행 조회 중단 뒤 결과를 복구한다 ${width}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const submitted: string[] = [];
    const dialog = await openEnrollmentExcel(page, submitted, { progressUnavailableOnce: true, detailedResult: true });
    await dialog.getByRole("button", { name: "엑셀 다시 선택" }).click();
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("학생목록");
    sheet.addRows([["이름", "학부모전화번호"], ["번호확인학생", "0101234567.8"]]);
    const upload = async () => dialog.locator('input[type="file"]').setInputFiles({
      name: "수정명단.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
    });
    await upload();
    await expect(dialog.getByText("입력 확인 필요 1명", { exact: true })).toBeVisible();
    await expect(dialog.getByText(/2행 · 번호확인학생/)).toBeVisible();
    await expect(dialog.getByText("등록 가능한 행이 없습니다. 아래 오류를 수정한 뒤 파일을 다시 선택해 주세요.", { exact: true })).toBeVisible();
    await expect(dialog.getByText(/정상 0명만 먼저 요청/)).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "맞아요, 등록하기" })).toBeDisabled();
    expect(submitted).toHaveLength(0);
    await testInfo.attach(`synthetic-enrollment-invalid-${width}px`, {
      body: await page.screenshot({ path: testInfo.outputPath(`synthetic-enrollment-invalid-${width}px.png`), fullPage: true, animations: "disabled" }),
      contentType: "image/png",
    });
    await dialog.getByRole("button", { name: "엑셀 다시 선택" }).click();
    sheet.getCell("A2").value = "등록완료학생";
    sheet.getCell("B2").value = "０１０－１２３４－５６７８（부）";
    sheet.addRow(["전화오류학생", "0101234567.8"]);
    sheet.addRow(["중복명부학생", "01087654321"]);
    await upload();
    await expect(dialog.getByText("2명 매칭 요청 예정", { exact: true })).toBeVisible();
    await expect(dialog.getByText("입력 확인 필요 1명", { exact: true })).toBeVisible();
    await expect(dialog.getByText(/정상 2명만 먼저 요청할 수 있습니다/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "맞아요, 등록하기" })).toBeEnabled();
    await testInfo.attach(`synthetic-enrollment-mixed-preview-${width}px`, {
      body: await page.screenshot({ path: testInfo.outputPath(`synthetic-enrollment-mixed-preview-${width}px.png`), fullPage: true, animations: "disabled" }),
      contentType: "image/png",
    });
    await dialog.getByRole("button", { name: "맞아요, 등록하기" }).dblclick();
    await expect.poll(() => submitted.length).toBe(1);
    await expect(page.getByText(/진행 상태를 다시 확인하고 있습니다/)).toBeVisible();
    let result = page.getByRole("dialog", { name: "수강 등록 결과" });
    await expect(result).toBeVisible({ timeout: 20_000 });
    const expectSessionOutcome = async () => {
      const summary = result.getByLabel("등록 결과 요약");
      await expect(summary).toContainText(/수강 등록\s*1명/);
      await expect(summary).toContainText(/차시 등록\s*0명/);
      await expect(summary).toContainText(/차시 퇴원 유지\s*1명/);
      await expect(result.getByRole("listitem").filter({ hasText: "등록완료학생" }))
        .toContainText("차시 퇴원 유지");
    };
    await expectSessionOutcome();
    await expect(result.getByText("학부모 전화번호 형식을 확인해 주세요.", { exact: true })).toBeVisible();
    await expect(result.getByText("전체 3명", { exact: true })).toBeVisible();
    await expect(result.getByLabel("등록 결과 요약")).toContainText("2명");
    expect(await result.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await testInfo.attach(`synthetic-enrollment-partial-result-${width}px`, {
      body: await page.screenshot({ path: testInfo.outputPath(`synthetic-enrollment-partial-result-${width}px.png`), fullPage: true, animations: "disabled" }),
      contentType: "image/png",
    });
    await page.reload();
    result = page.getByRole("dialog", { name: "수강 등록 결과" });
    await expect(result).toBeVisible();
    await expectSessionOutcome();
    await expect(result.getByText("중복명부학생", { exact: true })).toBeVisible();
    await expect(result.getByLabel("등록 결과 요약")).toContainText("2명");
    expect(submitted).toHaveLength(1);
    await testInfo.attach(`synthetic-enrollment-restored-result-${width}px`, {
      body: await page.screenshot({ path: testInfo.outputPath(`synthetic-enrollment-restored-result-${width}px.png`), fullPage: true, animations: "disabled" }),
      contentType: "image/png",
    });
  });
}

async function openEnrollmentExcel(
  page: Page,
  submittedBodies: string[],
  options: ApiOptions = {},
  installRoutes = true,
) {
  test.skip(
    !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE),
    "기존 학생 Excel 수강등록 route-mock 검증은 로컬 dev 서버 전용",
  );
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, localJwt());
  if (installRoutes) await installApi(page, submittedBodies, options);
  await page.goto(`${BASE}/workspace/lectures/${LECTURE_ID}`, {
    waitUntil: "domcontentloaded",
    timeout: 45_000,
  });

  const enrollButton = page.getByRole("button", { name: "수강생 등록" }).first();
  await expect(enrollButton).toBeVisible({ timeout: 30_000 });
  await enrollButton.click();
  await page.getByRole("button", { name: "엑셀로 일괄 등록", exact: true }).click();
  await page.getByRole("button", { name: "기존 학생만 1차시에 등록" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "수강생 엑셀 업로드" })).toBeVisible();
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "existing-students.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: await existingStudentWorkbook(),
  });
  await expect(dialog.getByText("강의 일치 확인", { exact: true })).toBeVisible();
  return dialog;
}

for (const viewport of [
  { label: "desktop", width: 1366, height: 900 },
  { label: "390px", width: 390, height: 844 },
] as const) {
  test(`${viewport.label} 기존 학생 Excel 수강등록은 비밀번호 질문 없이 기존 명부만 등록한다`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const submittedBodies: string[] = [];
    const dialog = await openEnrollmentExcel(page, submittedBodies);

    await expect(dialog.getByText("신규 학생 초기 비밀번호 방식", { exact: true })).toHaveCount(0);
    await expect(dialog.getByRole("radio")).toHaveCount(0);
    await expect(dialog.getByText(/학생 명부에 이미 등록된 활성 학생만/)).toBeVisible();
    await expect(dialog.getByText(/명부에 없는 학생은 새로 만들지 않습니다/)).toBeVisible();

    const box = await dialog.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);

    await dialog.getByRole("button", { name: "맞아요, 등록하기" }).click();
    await expect.poll(() => submittedBodies.length).toBe(1);
    expect(submittedBodies[0]).toContain('name="lecture_id"');
    expect(submittedBodies[0]).not.toContain("password_mode");
    expect(submittedBodies[0]).not.toContain("initial_password");
    await expect(page.getByText(
      "엑셀 수강등록 — 등록 1명, 제외 2명",
      { exact: true },
    )).toBeVisible();
    await expect(page.getByText(/등록 1명, 제외 2명\. 결과에서 제외 사유를 확인해 주세요/).first()).toBeVisible();
  });
}

test("기존 학생 Excel 수강등록을 다시 열어 재시도해도 계정 옵션이 생기지 않는다", async ({ page }) => {
  const submittedBodies: string[] = [];
  let dialog = await openEnrollmentExcel(page, submittedBodies, { firstJobFailed: true });
  await dialog.getByRole("button", { name: "맞아요, 등록하기" }).click();
  await expect.poll(() => submittedBodies.length).toBe(1);
  await expect(page.getByText(
    "학생 명부에서 등록할 수 있는 학생을 찾지 못했습니다.",
    { exact: true },
  )).toBeVisible();

  dialog = await openEnrollmentExcel(
    page,
    submittedBodies,
    { firstJobFailed: true },
    false,
  );
  await expect(dialog.getByRole("radio")).toHaveCount(0);
  await dialog.getByRole("button", { name: "맞아요, 등록하기" }).click();
  await expect.poll(() => submittedBodies.length).toBe(2);
  await expect(page.getByText("엑셀 수강등록 — 등록 1명", { exact: true })).toBeVisible();
  for (const body of submittedBodies) {
    expect(body).not.toContain("password_mode");
    expect(body).not.toContain("initial_password");
  }
});

for (const viewport of [
  { label: "desktop", width: 1366, height: 900 },
  { label: "390px", width: 390, height: 844 },
] as const) {
  test(`${viewport.label} 차시 Excel 수강등록도 기존 학생만 처리하고 session_id만 추가한다`, async ({ page }) => {
    const submittedBodies: string[] = [];
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await installTenantOneInitScript(page);
    await page.addInitScript((jwt) => {
      localStorage.setItem("access", jwt);
      localStorage.setItem("refresh", `${jwt}-refresh`);
    }, localJwt());
    await installApi(page, submittedBodies);
    await page.goto(
      `${BASE}/workspace/lectures/${LECTURE_ID}/sessions/${SESSION_ID}/attendance`,
      { waitUntil: "domcontentloaded", timeout: 45_000 },
    );

    const enrollButton = page.getByRole("button", { name: "수강생 등록" }).first();
    await expect(enrollButton).toBeVisible({ timeout: 30_000 });
    await enrollButton.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("차시 수강생 등록", { exact: true })).toBeVisible();
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "existing-students.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: await existingStudentWorkbook(),
    });
    await expect(dialog.getByText(/학생 명부의 기존 활성 학생만 등록합니다/)).toBeVisible();
    await expect(dialog.getByRole("radio")).toHaveCount(0);
    await dialog.getByRole("button", { name: "엑셀로 일괄 등록", exact: true }).click();

    const confirmation = page.getByRole("alertdialog", { name: "엑셀 수강등록 최종 확인" });
    await expect(confirmation.getByText("existing-students.xlsx", { exact: true })).toBeVisible();
    await expect(confirmation.getByText("3명", { exact: true })).toBeVisible();
    await expect(confirmation.getByText("미입력", { exact: true })).toBeVisible();
    await expect(confirmation.getByText(/강의 수강이 없던 학생은 함께 수강 등록되며 첫 수강 계정 안내가 예약될 수 있습니다/)).toBeVisible();
    await expect(confirmation.getByText(/퇴원한 차시에 다시 등록할 때만 강의에 설정된 자동 수납 항목이 새로 배정되거나 다시 활성화/)).toBeVisible();
    await expect(confirmation.getByRole("button", { name: "다시 확인" })).toBeFocused();
    expect(submittedBodies).toHaveLength(0);
    const overflow = await confirmation.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    await confirmation.getByRole("button", { name: "다시 확인" }).click();
    expect(submittedBodies).toHaveLength(0);
    await dialog.getByRole("button", { name: "엑셀로 일괄 등록", exact: true }).click();
    await page.getByRole("alertdialog", { name: "엑셀 수강등록 최종 확인" })
      .getByRole("button", { name: "3명 등록 요청" })
      .click();

    await expect.poll(() => submittedBodies.length).toBe(1);
    expect(submittedBodies[0]).toContain('name="lecture_id"');
    expect(submittedBodies[0]).toContain('name="session_id"');
    expect(submittedBodies[0]).toContain(String(SESSION_ID));
    expect(submittedBodies[0]).not.toContain("password_mode");
    expect(submittedBodies[0]).not.toContain("initial_password");
  });
}

async function openCourseImport(page: Page, mode: "mixed" | "existing" | "empty" | "worksheets" | "studentOnly") {
  await installTenantOneInitScript(page);
  await page.addInitScript(jwt => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", jwt + "-refresh");
  }, localJwt());
  const submissions: string[] = [];
  const unexpected: string[] = [];
  const receipts: string[] = [];
  const previewFiles: string[] = [];
  await installApi(page, unexpected);
  const lecture = LECTURE_ID;
  const title = "고1 기존학생반";
  const previewId = "e94e0dad-be6b-4d0d-9cea-112468eec932";
  const confirmedId = "8369c396-fcab-467e-841d-f5f65322ef1a";
  const jsw = mode === "worksheets" || mode === "studentOnly";
  const mixed = mode === "mixed" || jsw;
  const empty = mode === "empty";
  let committed = false;
  const current = { row: 2, name: "기존등록대상", status: "existing", reason: "기존 계정 유지" };
  const created = { row: 3, name: "신규학생가명", status: "new", reason: "학생 명부 등록" };
  const invalid = { row: 4, name: "확인학생가명", status: "excluded", reason: "동일 정보가 여러 명입니다." };
  const active = { row: 5, name: "이미수강가명", status: "already", reason: "수강 중" };
  await page.route("**/api/v1/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, "");
    if (request.method() === "OPTIONS") return route.fallback();
    if (path === "/students/course-import-preview/") {
      previewFiles.push(request.postDataBuffer()!.toString("latin1"));
      return route.fulfill({ status: 202, json: { job_id: previewId, status: "PENDING" } });
    }
    if (path === "/students/excel_job_status/" + previewId + "/") {
      return route.fulfill({ json: { job_id: previewId, status: "DONE", result: { course_preview: {
        lecture, lecture_title: title, file_lecture_title: jsw ? title : mixed ? "명단 작성 안내" : "", worksheet_name: "학생목록",
        new_count: mixed ? 1 : 0, existing_count: empty ? 0 : 1, already_count: 1, excluded_count: 1,
        fee_count: 2, first_count: empty ? 0 : 1, student_phone_available: false, parent_phone_available: true, parent_required: mixed,
        rows: [...(empty ? [] : [current]), ...(mixed ? [created] : []), invalid, active],
        ...(jsw ? {
          student_first: true, new_count: 2, existing_count: 0, first_count: 2,
          parent_required: mode === "worksheets", parent_phone_available: mode === "worksheets",
          parent_account_row_count: mode === "worksheets" ? 1 : 0, student_phone_available: true,
          rows: [{ ...current, status: "new" }, created, invalid, active],
        } : {}),
        confirmed_job_id: committed ? confirmedId : undefined,
      } } } });
    }
    if (path === "/students/course-import-confirm/") {
      submissions.push(request.postDataBuffer()!.toString("latin1"));
      committed = mixed || submissions.length === 2;
      if (submissions.length === 1) return route.fulfill({ status: 503, json: { detail: "응답 유실" } });
      return route.fulfill({ status: 202, json: { job_id: confirmedId, status: "PENDING" } });
    }
    if (path === "/students/excel_job_status/" + confirmedId + "/") {
      return route.fulfill({ json: { job_id: confirmedId, status: "DONE", result: {
        created: mixed ? 1 : 0, created_rows: mixed ? [created] : [], duplicates: [current], restored: [],
        failed: [{ ...invalid, error: invalid.reason, reason_code: "invalid_row" }], total: mixed ? 4 : 3,
        ...(jsw ? { created: 2, created_rows: [current, created], duplicates: [] } : {}),
        course_registration: { lecture, lecture_title: title, student_first: jsw, enrolled_count: mixed ? 2 : 1, already_count: 1,
          request_id: previewId, student_notice: jsw ? "auto" : "skip", parent_notice: "auto" },
      } } });
    }
    if (path === "/enrollments/registration-notices/") {
      if (url.searchParams.has("request_id")) receipts.push(url.searchParams.get("request_id")!);
      if (!committed) return route.fulfill({ status: 204 });
      return route.fulfill({ json: { lecture, request_id: previewId, students: [
        { id: 1, name: current.name, student: { status: "skipped", log_id: null }, parent: { status: "delivered", log_id: 1 } },
      ] } });
    }
    if (path === "/enrollments/" && committed) {
      return route.fulfill({ json: [{ id: 1, lecture, status: "ACTIVE", student: { id: 1, name: current.name } }] });
    }
    if (request.method() === "POST" && /^\/(students|enrollments)\//.test(path)) unexpected.push(path);
    return route.fallback();
  });
  await page.goto(BASE + "/workspace/lectures/" + lecture, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await expect(page.getByRole("button", { name: "수강생 등록", exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "수강생 등록", exact: true }).first().click();
  await page.getByRole("button", { name: "엑셀로 일괄 등록", exact: true }).click();
  const file = { name: "course-import.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: await existingStudentWorkbook(mode === "mixed" ? "다른 강의" : "") };
  await page.screenshot({ path: test.info().outputPath("course-entry-" + page.viewportSize()?.width + ".png"), animations: "disabled" });
  const input = page.getByRole("dialog").locator('input[type="file"]');
  if (jsw) {
    const book = new ExcelJS.Workbook();
    book.addWorksheet("표지").addRow(["입력 안내"]);
    book.addWorksheet("다른 명단").addRows([["이름", "학생전화번호"], ["다른 강의", "01022223333"]]);
    const sheet = book.addWorksheet("학생목록");
    sheet.addRows([
      ["이름", "학생전화번호", "학부모전화번호"],
      [current.name, "01023456789", ""],
      [created.name, "01088889999", mode === "worksheets" ? "01098765432" : ""],
      [invalid.name, "0101234567", ""],
      [active.name, "01022220000", ""],
    ]);
    const select = async () => {
      file.buffer = Buffer.from(await book.xlsx.writeBuffer());
      await input.setInputFiles(file);
      return page.getByRole("alertdialog", { name: "명단 시트 선택" });
    };
    const choose = async () => {
      const picker = await select();
      await picker.getByRole("combobox", { name: "명단 시트" }).selectOption("학생목록");
      await picker.getByRole("button", { name: "선택한 시트 확인" }).click();
    };
    if (mode === "worksheets") {
      await (await select()).getByRole("button", { name: "취소" }).click();
      await expect(input).toBeEnabled();
      expect(previewFiles).toHaveLength(0);
      sheet.mergeCells("B2:B3");
      await choose();
      await expect(page.getByRole("dialog").getByRole("alert")).toContainText(/학생목록.*B2.*병합/);
      expect(previewFiles).toHaveLength(0);
      sheet.unMergeCells("B2:B3");
      sheet.getCell("B3").value = "01088889999";
    }
    await choose();
  } else {
    await input.setInputFiles(file);
  }
  const review = page.getByRole("dialog", { name: "수강생 명단 검토" });
  await expect(review).toBeVisible();
  return { review, submissions, previewFiles, unexpected, receipts, previewId, confirmedId, file };
}

for (const width of [390, 1100, 1366]) {
  test("한 파일 강의 등록은 학생과 수강을 구분하고 응답 유실 후 같은 접수 결과만 복구한다 " + width, async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 900 });
    const { review, submissions, previewFiles, unexpected, receipts, previewId, confirmedId } = await openCourseImport(page, "mixed");
    const submit = review.getByRole("button", { name: "2명 등록 검토" });
    await expect(submit).toBeDisabled();
    await expect(review.getByRole("alert")).toContainText("다른 강의");
    await expect(review.getByRole("alert")).not.toContainText("명단 작성 안내");
    await expect(review).toContainText("수강료 2개 항목");
    await expect(review.getByRole("region", { name: "행별 검토 결과" })).toContainText("동일 정보가 여러 명입니다.");
    expect(await review.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("course-review-" + width + ".png"), animations: "disabled" });
    await review.getByRole("checkbox").check();
    await review.getByRole("button", { name: /제외.*1명/ }).click();
    await expect(review.getByText("신규학생가명")).toHaveCount(0);
    await review.getByRole("button", { name: "전체 보기" }).click();
    await review.getByLabel("학생 첫 수강 안내", { exact: true }).selectOption("skip");
    await submit.click();
    const confirm = page.getByRole("alertdialog", { name: "강의 등록 최종 확인" });
    await confirm.getByRole("button", { name: "다시 확인" }).click();
    expect(submissions).toHaveLength(0);
    await submit.click();
    await confirm.getByRole("radio", { name: "직접 입력" }).first().check();
    await confirm.getByLabel("학생 직접 입력 비밀번호").fill("qa-8731");
    await confirm.getByLabel("학생 비밀번호 확인").fill("qa-8731");
    await confirm.getByRole("radio", { name: "전화번호 뒤 4자리" }).last().check();
    await confirm.getByRole("button", { name: "2명 등록 요청" }).evaluate((node: HTMLButtonElement) => { node.click(); node.click(); });
    const result = page.getByRole("dialog", { name: "강의 등록 결과" });
    await expect(result).toBeVisible({ timeout: 20_000 });
    await expect(result.getByLabel("등록 결과 요약")).toContainText(/수강 추가\s*2명.*신규 계정\s*1명.*이미 수강\s*1명.*확인 필요\s*1명/);
    await expect(result).toContainText("동일 정보가 여러 명입니다.");
    expect(await result.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("course-result-" + width + ".png"), animations: "disabled" });
    await page.reload({ waitUntil: "domcontentloaded", timeout: 45_000 });
    await expect(result).toBeVisible({ timeout: 30_000 });
    await result.locator("summary").click();
    await expect(result).toContainText("최종 전달 성공");
    expect(receipts).toContain(previewId);
    // Before acknowledgement reload restores the dialog. After acknowledgement
    // reload must still read the job, without opening either layer over the page.
    await result.getByRole("button", { name: "확인", exact: true }).click();
    await expect(result).toHaveCount(0);
    const [restored] = await Promise.all([
      page.waitForResponse(response => response.request().method() === "GET" &&
        new URL(response.url()).pathname.endsWith("/students/excel_job_status/" + confirmedId + "/"),
      { timeout: 30_000 }),
      page.reload({ waitUntil: "domcontentloaded", timeout: 45_000 }),
    ]);
    expect(restored.ok()).toBe(true);
    const workbox = page.getByRole("button", { name: /^작업박스/ });
    await expect(workbox).toHaveAttribute("aria-expanded", "false");
    await expect(result).toHaveCount(0);
    await workbox.click();
    await page.getByText(/^엑셀 강의 등록 — 수강 추가 2명/).click();
    await expect(result).toBeVisible();
    await expect(result.getByLabel("등록 결과 요약")).toContainText(/수강 추가\s*2명.*확인 필요\s*1명/);
    expect(previewFiles).toHaveLength(1);
    expect(previewFiles[0]).not.toContain("initial_password");
    expect(submissions).toHaveLength(1);
    expect(submissions[0]).toContain('name="preview_job_id"\r\n\r\n' + previewId);
    expect(submissions[0]).toContain('name="student_notice"\r\n\r\nskip');
    expect(submissions[0]).toContain('name="parent_notice"\r\n\r\nauto');
    expect(submissions[0]).toContain('name="parent_initial_password_mode"\r\n\r\nphone_last4');
    expect(unexpected).toEqual([]);
    const stored = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
    expect(stored).not.toMatch(/qa-8731|신규학생가명|course-import.xlsx/);
  });
}

test("한 파일 강의 등록이 미접수면 새로고침 후 알림 선택을 유지하고 비밀번호 없이 같은 요청으로 재시도한다", async ({ page }) => {
  test.setTimeout(90_000);
  const { review, submissions, previewId, file } = await openCourseImport(page, "existing");
  await review.getByLabel("학생 첫 수강 안내", { exact: true }).selectOption("skip");
  await review.getByRole("button", { name: "1명 등록 검토" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm.getByRole("radio")).toHaveCount(0);
  await confirm.getByRole("button", { name: "1명 등록 요청" }).click();
  await expect(review.getByRole("button", { name: "접수 여부 다시 확인" })).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.getByRole("button", { name: "등록 결과 다시 확인" }).click({ timeout: 30_000 });
  await expect(review.getByLabel("학생 첫 수강 안내", { exact: true })).toHaveValue("skip");
  await expect(review.getByLabel("학부모 첫 수강 안내", { exact: true })).toBeDisabled();
  expect(submissions).toHaveLength(1);
  await review.locator('input[type="file"]').setInputFiles(file);
  await review.getByRole("button", { name: "같은 요청으로 다시 시도" }).click();
  await confirm.getByRole("button", { name: "1명 등록 요청" }).click();
  await expect(page.getByRole("dialog", { name: "강의 등록 결과" })).toBeVisible();
  expect(submissions).toHaveLength(2);
  for (const body of submissions) {
    expect(body).not.toContain("password_mode");
    expect(body).toContain('name="preview_job_id"\r\n\r\n' + previewId);
    expect(body).toContain('name="student_notice"\r\n\r\nskip');
  }
});

test("한 파일 강의 등록에서 이미 수강·제외만 있으면 등록하지 않는다", async ({ page }) => {
  const { review, submissions } = await openCourseImport(page, "empty");
  await expect(review).toContainText("추가할 학생이 없습니다.");
  await expect(review.getByRole("button", { name: /명 등록 검토/ })).toHaveCount(0);
  await review.getByRole("button", { name: "파일 다시 선택" }).click();
  await expect(page.getByRole("dialog", { name: "엑셀로 일괄 등록" })).toBeVisible();
  expect(submissions).toHaveLength(0);
});

for (const mode of ["worksheets", "studentOnly"] as const) {
  test("한 파일 강의 등록의 시트 취소·병합 연락처 수정과 학생 우선 계정 " + mode, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const { review, previewFiles, submissions } = await openCourseImport(page, mode);
    await expect(review).toContainText("명단 시트 학생목록");
    await expect(review).toContainText("학부모가 대신 받습니다.");
    await expect(review.getByLabel("학부모 첫 수강 안내")).toHaveCount(0);
    await review.getByRole("button", { name: "2명 등록 검토" }).click();
    const confirm = page.getByRole("alertdialog", { name: "강의 등록 최종 확인" });
    await expect(confirm).toContainText("별도 자동 발송 없음");
    await expect(confirm).toContainText("학생목록");
    const phone = confirm.getByRole("radio", { name: "전화번호 뒤 4자리" });
    await phone.first().check();
    if (mode === "worksheets") {
      await expect(confirm).toContainText("학부모 번호가 있는 학생 1명");
      await phone.last().check();
    } else {
      await expect(phone).toHaveCount(1);
      await expect(confirm.getByText("학부모 초기 비밀번호", { exact: true })).toHaveCount(0);
    }
    await confirm.getByRole("button", { name: "2명 등록 요청" }).click();
    const result = page.getByRole("dialog", { name: "강의 등록 결과" });
    await expect(result).toBeVisible({ timeout: 25_000 });
    await expect(result).toContainText("별도 자동 발송 없음");
    expect(previewFiles).toHaveLength(1);
    expect(submissions).toHaveLength(1);
    for (const body of [previewFiles[0], submissions[0]]) {
      expect(body).toContain('name="worksheet_name"\r\n\r\n' + Buffer.from("학생목록").toString("latin1"));
    }
    if (mode === "worksheets") expect(submissions[0]).toContain('name="parent_initial_password_mode"\r\n\r\nphone_last4');
    else expect(submissions[0]).not.toContain("parent_initial_password");
  });
}
