import { installBuiltAssetAccess } from "../helpers/builtAssetAccess";
import type { Page, Request, Route } from "@playwright/test";
import ExcelJS from "exceljs";

import { expect, test } from "../fixtures/strictTest";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { gotoAndSettle } from "../helpers/wait";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";

for (const width of [1366, 390]) {
  test(`학생 엑셀은 잘못된 연락처를 알리고 파일 교체 실패에서 복구한다 (${width}px)`, async ({ page }, testInfo) => {
    await installTenantOneInitScript(page);
    await page.addInitScript((jwt) => {
      localStorage.setItem("access", jwt);
      localStorage.setItem("refresh", `${jwt}-refresh`);
    }, mockAdminToken);
    await installApi(page);
    await page.setViewportSize({ width, height: 900 });
    await gotoAndSettle(page, `${BASE}/workspace/students/home`, { timeout: 45_000 });
    await page.getByRole("button", { name: "학생 추가", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "엑셀 업로드", exact: true }).click();
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("학생목록");
    sheet.addRows([
      [],
      ["이름", "학부모전화번호", "학생전화번호", "학교유형", "학년"],
      ["숫자연락처학생", 1077778888, 1099990000, "", 6],
      ["번호없는학생", "01077778888", "", "초등", 2],
      ["번호오타학생", "01077778888", "0101234567", "MIDDLE", 2],
      ["보호자누락학생", "", "01011113333", "MIDDLE", 2],
      ["보호자와같은번호학생", "01077778888", "01077778888", "MIDDLE", 2],
    ]);
    const file = { name: "student-import.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(await workbook.xlsx.writeBuffer()) };
    await dialog.locator('input[type="file"]').setInputFiles(file);
    await expect(dialog.getByText("입력 확인 필요 2명", { exact: true })).toBeVisible();
    await expect(dialog.getByText("초등 2명 · 중등 1명", { exact: true })).toBeVisible();
    await expect(dialog.getByText(/5행 · 번호오타학생/)).toBeVisible();
    await expect(dialog.getByText(/6행 · 보호자누락학생/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "3명 등록 요청", exact: true })).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await dialog.getByText("입력 확인 필요 2명", { exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`student-import-${width}.png`), fullPage: true });
    await dialog.getByRole("button", { name: "3명 등록 요청", exact: true }).click();
    const confirmation = page.getByRole("alertdialog", { name: "학생 일괄 등록 최종 확인" });
    await expect(confirmation.getByText("2명 · 해당 행은 등록되지 않습니다", { exact: true })).toBeVisible();
    await expect(confirmation.getByRole("group", { name: "학생 초기 비밀번호" }).getByLabel("전화번호 뒤 4자리", { exact: true })).toBeDisabled();
    await confirmation.getByRole("button", { name: "다시 확인", exact: true }).click();
    await dialog.locator('input[type="file"]').setInputFiles({ ...file, name: "broken.xlsx", buffer: Buffer.from("not-an-xlsx") });
    await expect(dialog.getByRole("button", { name: "3명 등록 요청", exact: true })).toHaveCount(0);
    await expect(dialog.getByRole("region", { name: "엑셀 파일 확인 결과" })).toHaveCount(0);
    await expect(page.getByText("엑셀 파일의 내부 구조를 읽을 수 없습니다. 올바른 .xlsx 파일인지 확인해 주세요.", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("status").filter({ hasText: "엑셀 파일을 읽고 있습니다…" })).toHaveCount(0);
    await expect(dialog.locator('input[type="file"]')).toBeEnabled();
    await dialog.locator('input[type="file"]').setInputFiles(file);
    await expect(dialog.getByRole("button", { name: "3명 등록 요청", exact: true })).toBeEnabled();
  });
}

test.use({ serviceWorkers: "block" });

for (const width of [390, 1366]) {
  test(`학생 등록 중 연결이 끊겨도 첫 도움말을 읽고 입력을 계속한다 (${width}px)`, async ({ page }, testInfo) => {
    if (width === 1366) {
      await page.addInitScript(() => Object.defineProperty(HTMLDialogElement.prototype, "showModal", { value: undefined }));
    }
    await prepareDetail(page);
    await page.setViewportSize({ width, height: 900 });
    await gotoAndSettle(page, `${BASE}/workspace/students/home`, { timeout: 45_000 });
    await page.getByRole("button", { name: "학생 추가", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "학생 등록", exact: true });
    await editor.getByRole("button", { name: "1명만 등록", exact: true }).click();
    const name = editor.getByPlaceholder("이름", { exact: true });
    await name.fill("등록 테스트");
    const trigger = editor.getByRole("button", { name: "학생 등록 도움말", exact: true });
    const url = page.url();
    const requests: string[] = [];
    // The preview asset policy can satisfy intercepted requests even while offline.
    await page.route("**/*", route => {
      if (["script", "document"].includes(route.request().resourceType())) {
        requests.push(route.request().resourceType());
        return route.abort("internetdisconnected");
      }
      return route.fallback();
    });
    await page.context().setOffline(true);
    try {
      const notice = page.getByText("연결이 끊겼어요. 다시 연결된 후 저장해 주세요.", { exact: true });
      await expect(notice).toBeVisible();
      await expect(editor.getByRole("button", { name: "등록", exact: true })).toBeInViewport({ ratio: 0.99 });
      await testInfo.attach(`register-offline-${width}`, {
        body: await page.screenshot({ animations: "disabled" }), contentType: "image/png",
      });
      await trigger.click();
      const guide = page.getByRole("dialog", { name: "학생 등록 안내", exact: true });
      await expect(guide.getByRole("heading", { name: "학생 등록과 계정 안내", exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(guide).toBeHidden();
      await expect(trigger).toBeFocused();
      await expect(name).toHaveValue("등록 테스트");
      await expect(notice).toBeVisible();
      await expect(page).toHaveURL(url);
      expect(requests).toEqual([]);
    } finally {
      await page.context().setOffline(false);
    }
    await expect(page.getByRole("button", { name: "연결 안내 닫기" })).toHaveCount(0);
    await name.press("End");
    await name.press("1");
    await expect(name).toHaveValue("등록 테스트1");
  });
}

test("늦게 도착한 학원 설정이 학생 등록에서 지운 비밀번호를 복원하지 않는다", async ({ page }) => {
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, mockAdminToken);
  await installApi(page);

  let releasePolicy!: () => void;
  const policyReady = new Promise<void>((resolve) => { releasePolicy = resolve; });
  await page.route("**/api/v1/students/account-password-settings/", async (route) => {
    await policyReady;
    await route.fulfill({ json: {
      student_mode: "fixed", parent_mode: "fixed",
      student_fixed_password: "synthetic-student-default", parent_fixed_password: "synthetic-parent-default",
    } });
  });
  let registrations = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/v1/students/") registrations += 1;
  });

  await page.setViewportSize({ width: 390, height: 900 });
  await gotoAndSettle(page, `${BASE}/workspace/students/home`, { timeout: 45_000 });
  await page.getByRole("button", { name: "학생 추가", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "학생 등록" });
  await dialog.getByRole("button", { name: "1명만 등록", exact: true }).click();
  await dialog.getByPlaceholder("이름", { exact: true }).fill("등록 테스트");
  await dialog.getByLabel("학부모 전화 앞 4자리").fill("55551234");
  await dialog.getByRole("textbox", { name: "로그인 아이디 (선택)" }).fill("qa-register");
  await dialog.getByRole("button", { name: "등록", exact: true }).click();

  const confirmation = page.getByRole("alertdialog", { name: "학생 등록 최종 확인" });
  const student = confirmation.getByRole("group", { name: "학생 초기 비밀번호", exact: true });
  const parent = confirmation.getByRole("group", { name: "학부모 초기 비밀번호", exact: true });
  await student.getByLabel("직접 입력", { exact: true }).check();
  const studentPassword = student.getByLabel("학생 직접 입력 비밀번호", { exact: true });
  await studentPassword.fill("123");
  await studentPassword.clear();

  releasePolicy();
  await expect(student.getByText("학원 기본 설정: 직접 입력", { exact: true })).toBeVisible();
  await expect(studentPassword).toHaveValue("");
  await parent.getByLabel("직접 입력", { exact: true }).check();
  await expect(parent.getByLabel("학부모 직접 입력 비밀번호", { exact: true })).toHaveValue("synthetic-parent-default");
  await studentPassword.fill("123");
  await confirmation.getByRole("button", { name: "확인하고 등록", exact: true }).click();
  await expect(student.getByRole("alert")).toHaveText("학생 비밀번호를 4자 이상 입력해 주세요.");
  expect(registrations).toBe(0);
});



test("학생 엑셀 읽기 중 닫고 다시 열어도 이전 실패가 새 읽기를 해제하지 않는다", async ({ page }) => {
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, mockAdminToken);
  await installApi(page);
  await gotoAndSettle(page, `${BASE}/workspace/students/home`, { timeout: 45_000 });
  await page.getByRole("button", { name: "학생 추가", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "엑셀 업로드", exact: true }).click();
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("학생목록").addRows([["이름", "학부모전화번호"], ["파일교체학생", "01077778888"]]);
  const file = { name: "slow.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(await workbook.xlsx.writeBuffer()) };
  await page.evaluate(() => {
    const original = File.prototype.arrayBuffer;
    let rejectOld!: (reason: Error) => void;
    let releaseCurrent!: () => void;
    const oldRead = new Promise<ArrayBuffer>((_resolve, reject) => { rejectOld = reject; });
    const currentRead = new Promise<void>((resolve) => { releaseCurrent = resolve; });
    File.prototype.arrayBuffer = async function () {
      if (this.name === "slow.xlsx") return oldRead;
      if (this.name === "current.xlsx") await currentRead;
      return original.call(this);
    };
    Object.assign(window, {
      failOldExcelRead: async () => {
        rejectOld(new Error("취소한 파일의 지연 오류"));
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      },
      releaseCurrentExcelRead: () => { releaseCurrent(); File.prototype.arrayBuffer = original; },
    });
  });
  await dialog.locator('input[type="file"]').setInputFiles(file);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "학생 추가", exact: true }).click();
  await dialog.getByRole("button", { name: "엑셀 업로드", exact: true }).click();
  await dialog.locator('input[type="file"]').setInputFiles({ ...file, name: "current.xlsx" });
  await expect(dialog.getByRole("button", { name: "엑셀 양식 다운로드", exact: true })).toBeDisabled();
  await page.evaluate(async () => {
    await (window as unknown as { failOldExcelRead: () => Promise<void> }).failOldExcelRead();
  });
  await expect(dialog.getByRole("button", { name: "엑셀 양식 다운로드", exact: true })).toBeDisabled();
  await expect(page.getByText("취소한 파일의 지연 오류", { exact: true })).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { releaseCurrentExcelRead: () => void }).releaseCurrentExcelRead());
  await expect(dialog.getByText("current.xlsx", { exact: true })).toBeVisible();
  await expect(dialog.getByText("slow.xlsx", { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "1명 등록 요청", exact: true })).toBeEnabled();
});

function localJwt(): string {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 3600,
    tenant_code: "hakwonplus",
    user_id: 12,
  })}.sig`;
}

const mockAdminToken = localJwt();

async function installApi(
  page: Page,
  onAccountGuidance?: (target: "student" | "parent") => void,
  onPasswordReset?: (payload: Record<string, unknown>) => void,
  onStudentUpdate?: (payload: Record<string, unknown>) => void,
  onStudentList?: (url: URL) => Record<string, unknown>,
  onAttendanceMatrix?: () => Record<string, unknown>,
) {
  await installBuiltAssetAccess(page, BASE, { token: mockAdminToken, tenant: "hakwonplus", role: "admin" });
  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const requestUrl = new URL(request.url());
    const path = requestUrl.pathname.replace(/^\/api\/v1/, "");
    const json = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
      });

    if (request.method() === "OPTIONS") {
      return route.fulfill({ status: 204 });
    }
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
    if (path === "/lectures/sessions/428/") {
      return json({
        id: 428,
        lecture: 441,
        title: "1차시",
        order: 1,
        regular_order: 1,
        session_type: "REGULAR",
        date: "2026-07-21",
      });
    }
    if (path === "/lectures/lectures/441/") {
      return json({
        id: 441,
        title: "고1 Hyper 특강",
        color: "#2563eb",
        chip_label: "고특",
      });
    }
    if (path === "/lectures/sessions/") {
      return json({
        count: 1,
        results: [{
          id: 428,
          lecture: 441,
          title: "1차시",
          order: 1,
          regular_order: 1,
          session_type: "REGULAR",
          date: "2026-07-21",
        }],
      });
    }
    if (path === "/lectures/attendance/") {
      return json({
        count: 1,
        page_size: 50,
        results: [{
          id: 51,
          status: "PRESENT",
          name: "테스트학생",
          student_id: 1001,
          parent_phone: "01011112222",
          student_phone: "01033334444",
          lecture_title: "고1 Hyper 특강",
          lecture_color: "#2563eb",
          lecture_chip_label: "고특",
        }],
      });
    }
    if (path === "/lectures/attendance/matrix/" && onAttendanceMatrix) {
      return json(onAttendanceMatrix());
    }
    if (path === "/students/1001/") {
      const payload = request.method() === "PATCH"
        ? request.postDataJSON() as Record<string, unknown>
        : {};
      if (request.method() === "PATCH") onStudentUpdate?.(payload);
      return json({
        id: 1001,
        name: "테스트학생",
        ps_number: "S1001",
        phone: "01033334444",
        parent_phone: payload.parent_phone ?? "01011112222",
        is_managed: true,
        account_state: "ACTIVE",
        tags: [],
        enrollments: [],
      });
    }
    if (path === "/students/password_reset_send/") {
      onPasswordReset?.(request.postDataJSON() as Record<string, unknown>);
      return json({ message: "임시 비밀번호를 설정하고 알림톡을 발송했습니다." });
    }
    if (path === "/students/1001/account-notifications/") {
      if (request.method() === "POST") {
        const payload = request.postDataJSON() as { target: "student" | "parent" };
        onAccountGuidance?.(payload.target);
        return json({ message: "로그인 정보 알림톡을 발송했습니다. 안내된 아이디와 비밀번호로 로그인할 수 있습니다." });
      }
      return json({ results: [] });
    }
    if (path === "/students/1002/") {
      return json({
        id: 1002,
        name: "클리닉학생",
        is_managed: true,
        tags: [],
        enrollments: [],
      });
    }
    if (path === "/students/") {
      if (onStudentList) return json(onStudentList(requestUrl));
      return json({
        count: 1,
        results: [{
          id: 1002,
          name: "클리닉학생",
          is_managed: true,
          parent_phone: "01055556666",
          phone: "01077778888",
          school_type: "HIGH",
          high_school: "테스트고",
          grade: 2,
          enrollments: [],
        }],
      });
    }
    if (path === "/results/admin/clinic-targets/") {
      return json([{
        enrollment_id: 2002,
        student_id: 1002,
        student_name: "클리닉학생",
        session_title: "클리닉 진단",
        created_at: "2026-08-02T00:00:00Z",
      }]);
    }
    if (
      path === "/clinic/participants/" &&
      requestUrl.searchParams.get("student") === "1001"
    ) {
      return json({
        count: 1,
        results: [{
          id: 7001,
          session: 9001,
          student: 1001,
          student_name: "테스트학생",
          session_date: "2026-08-01",
          session_start_time: "09:00:00",
          session_location: "지하 1층",
          status: "booked",
          clinic_reason: "exam",
        }],
      });
    }
    if (path === "/staffs/currently-working/") {
      return json([]);
    }
    return json({ count: 0, results: [] });
  });
}

test("출결 상태 액션은 유지하고 학생 행은 학생 상세를 연다", async ({ page }) => {
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, mockAdminToken);
  const guidanceTargets: string[] = [];
  await installApi(page, (target) => guidanceTargets.push(target));

  await gotoAndSettle(
    page,
    `${BASE}/workspace/lectures/441/sessions/428/attendance`,
    { timeout: 45_000 },
  );

  const studentLink = page.getByRole("link", {
    name: "테스트학생 학생 상세 열기",
  });
  await expect(studentLink).toBeVisible();

  await page.getByRole("group", { name: "테스트학생 출결 상태 선택" })
    .getByRole("button", { name: "결석", exact: true }).click();
  await expect(page).toHaveURL(/\/workspace\/lectures\/441\/sessions\/428\/attendance$/);
  await expect(page.getByTestId("student-detail-overlay")).toHaveCount(0);

  await studentLink.click();
  await expect(page).toHaveURL(/\/workspace\/lectures\/441\/sessions\/428\/attendance$/);
  const overlay = page.getByTestId("student-detail-overlay");
  await expect(overlay).toBeVisible();
  await expect(overlay.getByRole("button", { name: "닫기" })).toBeFocused();
  await expect(overlay.getByRole("heading", {
    name: "테스트학생",
  })).toBeVisible();
  await expect(overlay.getByRole("button", { name: "학생 화면 보기" })).toBeVisible();
  await overlay.getByRole("button", { name: "계정·관리" }).click();
  await expect(overlay.getByRole("button", { name: "로그인 정보 안내 알림톡" })).toBeVisible();
  await expect(overlay.getByRole("button", { name: "비밀번호 초기화" })).toBeVisible();

  await overlay.getByRole("button", { name: "로그인 정보 안내 알림톡" }).click();
  await expect(page.getByRole("heading", { name: "로그인 정보 안내 알림톡" })).toBeVisible();
  await expect(page.getByText("등록된 번호로 실제 로그인 가능한 아이디와 비밀번호를 안내합니다. 기존 비밀번호는 유지하며, 과거 비밀번호를 확인할 수 없는 계정에는 안내용 로그인 비밀번호를 발급합니다.", { exact: true })).toBeVisible();
  await expect(page.getByRole("radio", { name: "둘 다" })).toBeChecked();
  await page.getByRole("button", { name: "로그인 정보 안내 보내기" }).click();
  await expect.poll(() => guidanceTargets).toEqual(["student", "parent"]);
  await expect(page.getByRole("heading", { name: "로그인 정보 안내 알림톡" })).toHaveCount(0);
  await expect(overlay.getByText("로그인 가능", { exact: true })).toBeVisible();
  await expect(overlay.getByRole("button", {
    name: "관리 대상에서 제외",
  })).toBeVisible();
  await expect(overlay.getByRole("tab", { name: "수강" })).toHaveAttribute("aria-selected", "true");
  await overlay.getByRole("tab", { name: "시험 0건", exact: true }).click();
  await expect(overlay.getByRole("tab", { name: "시험 0건", exact: true })).toHaveAttribute("aria-selected", "true");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(overlay.getByRole("button", { name: "정보 수정" })).toBeVisible();
  await expect(overlay.getByRole("tab", { name: "클리닉" })).toBeVisible();
  await overlay.getByRole("button", { name: "로그인 정보 안내 알림톡" }).click();
  const guidanceDialog = page.getByRole("dialog").filter({ hasText: "로그인 정보 안내 알림톡" }).last();
  await expect(guidanceDialog).toBeVisible();
  await expect.poll(() => guidanceDialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  if (process.env.CAPTURE_STUDENT_DETAIL === "1") {
    await page.screenshot({
      path: "../_artifacts/student-account-guidance-admin-mobile.png",
      fullPage: true,
    });
  }
  await page.keyboard.press("Escape");

  if (process.env.CAPTURE_STUDENT_DETAIL === "1") {
    await page.screenshot({
      path: "../_artifacts/student-detail-polish-mobile.png",
      fullPage: true,
    });
  }

  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/workspace\/lectures\/441\/sessions\/428\/attendance$/);
  await expect(overlay).toHaveCount(0);
  await expect(studentLink).toBeVisible();
  await expect(studentLink).toBeFocused();

  const studentRow = page.getByRole("row").filter({ has: studentLink });
  await studentRow.getByRole("cell", { name: "010-3333-4444" }).click();
  await expect(page).toHaveURL(/\/workspace\/lectures\/441\/sessions\/428\/attendance$/);
  await expect(overlay).toBeVisible();
  await overlay.getByRole("button", { name: "닫기" }).click();
  await expect(page).toHaveURL(/\/workspace\/lectures\/441\/sessions\/428\/attendance$/);

  await studentLink.click();
  await expect(overlay).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/workspace\/lectures\/441\/sessions\/428\/attendance$/);
  await expect(overlay).toHaveCount(0);
});

test("학생 목록 행에서 연 상세는 Escape 뒤 같은 학생 행으로 포커스를 돌려준다", async ({ page }) => {
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, mockAdminToken);
  await installApi(page);

  await gotoAndSettle(page, `${BASE}/workspace/students/home`, { timeout: 45_000 });

  const studentRow = page.locator('tr[data-student-detail-trigger="1002"]');
  await expect(studentRow).toBeVisible();
  await studentRow.click();

  const overlay = page.getByTestId("student-detail-overlay");
  await expect(overlay).toBeVisible();
  await expect(overlay.getByRole("button", { name: "닫기" })).toBeFocused();

  await page.keyboard.press("Escape");

  await expect(overlay).toHaveCount(0);
  await expect(studentRow).toBeFocused();
});

test("학생 명부 이름순은 동명이인 ID와 페이지 이동에서도 유지된다", async ({ page }) => {
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, mockAdminToken);
  const requests: Array<{ ordering: string | null; page: string | null }> = [];
  const students = [
    { id: 1001, name: "가람" },
    { id: 1002, name: "가람" },
    { id: 1003, name: "나래" },
    { id: 1004, name: "다온" },
  ];
  await installApi(page, undefined, undefined, undefined, (url) => {
    const ordering = url.searchParams.get("ordering");
    const pageNumber = Number(url.searchParams.get("page") ?? 1);
    requests.push({ ordering, page: url.searchParams.get("page") });
    const ordered = ordering?.startsWith("-") ? [...students].reverse() : students;
    return {
      count: students.length,
      page_size: 2,
      results: ordered.slice((pageNumber - 1) * 2, pageNumber * 2).map((student) => ({
        ...student,
        is_managed: true,
        enrollments: [],
        tags: [],
      })),
    };
  });

  await gotoAndSettle(page, `${BASE}/workspace/students/home`, { timeout: 45_000 });
  const rows = page.locator("tr[data-student-detail-trigger]");
  const visibleIds = () => rows.evaluateAll((items) => (
    items.map((item) => item.getAttribute("data-student-detail-trigger"))
  ));
  const nameHeader = page.getByRole("columnheader", { name: /이름/ });
  await expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
  await expect.poll(visibleIds).toEqual(["1001", "1002"]);
  await expect.poll(() => requests.at(-1)).toEqual({ ordering: "name,id", page: "1" });

  await page.getByRole("button", { name: "2", exact: true }).click();
  await expect.poll(visibleIds).toEqual(["1003", "1004"]);
  await expect.poll(() => requests.at(-1)).toEqual({ ordering: "name,id", page: "2" });

  await nameHeader.click();
  await expect(nameHeader).toHaveAttribute("aria-sort", "descending");
  await expect.poll(visibleIds).toEqual(["1004", "1003"]);
  await expect.poll(() => requests.at(-1)).toEqual({ ordering: "-name,-id", page: "1" });
  await nameHeader.click();
  await expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
  await expect.poll(visibleIds).toEqual(["1001", "1002"]);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
  await expect(rows).toHaveCount(2);
});

test("강의 수강생은 이름순과 동명이인 ID순으로 보인다", async ({ page }) => {
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, mockAdminToken);
  await installApi(page, undefined, undefined, undefined, undefined, () => ({
    lecture: { id: 441, title: "고1 Hyper 특강", color: "#2563eb" },
    sessions: [],
    students: [
      { student_id: 1003, name: "나래", phone: null, parent_phone: null, attendance: {} },
      { student_id: 1002, name: "가람", phone: null, parent_phone: null, attendance: {} },
      { student_id: 1001, name: "가람", phone: null, parent_phone: null, attendance: {} },
    ],
  }));

  await gotoAndSettle(page, `${BASE}/workspace/lectures/441`, { timeout: 45_000 });
  const nameHeader = page.getByRole("columnheader", { name: /이름/ });
  const visibleNames = () => page.locator('tbody tr input[type="checkbox"]').evaluateAll((inputs) => (
    inputs.map((input) => input.getAttribute("aria-label"))
  ));
  await expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
  await expect.poll(visibleNames).toEqual(["가람1 선택", "가람2 선택", "나래 선택"]);

  await nameHeader.click();
  await expect(nameHeader).toHaveAttribute("aria-sort", "descending");
  await expect.poll(visibleNames).toEqual(["나래 선택", "가람2 선택", "가람1 선택"]);
  await nameHeader.click();
  await expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
  await expect.poll(visibleNames).toEqual(["가람1 선택", "가람2 선택", "나래 선택"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
  await expect.poll(visibleNames).toEqual(["가람1 선택", "가람2 선택", "나래 선택"]);
});

test("교사용 모바일 학생 상세는 로그인 정보 안내와 비밀번호 초기화를 분리한다", async ({ page }) => {
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, mockAdminToken);
  const guidanceTargets: string[] = [];
  const passwordResets: Array<Record<string, unknown>> = [];
  await installApi(
    page,
    (target) => guidanceTargets.push(target),
    (payload) => passwordResets.push(payload),
  );
  await page.setViewportSize({ width: 390, height: 844 });

  await gotoAndSettle(page, `${BASE}/workspace/mobile/students/1001`, {
    timeout: 45_000,
  });

  await expect(page.getByRole("heading", { name: "학생 상세" })).toBeVisible();
  await page.getByRole("navigation", { name: "학생 기록" }).getByRole("button", { name: "정보", exact: true }).click();
  await expect(page.getByText("로그인 정보 안내는 현재 비밀번호와 로그인 상태를 변경하지 않습니다.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "로그인 정보 안내", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "비밀번호 초기화", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "로그인 정보 안내", exact: true }).click();
  const guidanceSheet = page.getByRole("dialog").filter({ hasText: "로그인 정보 안내 알림톡" }).last();
  await expect(guidanceSheet).toBeVisible();
  await expect(guidanceSheet.getByText("등록된 번호로 실제 로그인 가능한 아이디와 비밀번호를 안내합니다.", { exact: false })).toBeVisible();
  await guidanceSheet.getByRole("button", { name: "둘 다", exact: true }).click();
  await expect.poll(() => guidanceSheet.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  if (process.env.CAPTURE_STUDENT_DETAIL === "1") {
    await page.screenshot({
      path: "../_artifacts/student-account-guidance-teacher-mobile.png",
      fullPage: true,
    });
  }
  await guidanceSheet.getByRole("button", { name: "학생·학부모 로그인 정보 안내 보내기" }).click();
  await expect.poll(() => guidanceTargets).toEqual(["student", "parent"]);
  await expect(guidanceSheet).toHaveCount(0);

  await page.getByRole("button", { name: "비밀번호 초기화", exact: true }).click();
  const resetSheet = page.getByRole("dialog").filter({ hasText: "비밀번호 초기화" }).last();
  await expect(resetSheet).toBeVisible();
  await expect(resetSheet.getByText("학생의 비밀번호를 변경합니다.", { exact: false })).toBeVisible();
  const submit = resetSheet.getByRole("button", { name: "비밀번호 변경", exact: true });
  await expect(submit).toBeDisabled();
  await resetSheet.getByRole("button", { name: "학부모", exact: true }).click();
  await resetSheet.getByPlaceholder("4자 이상 직접 입력").fill("chosen0982");
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect.poll(() => passwordResets).toEqual([expect.objectContaining({
    target: "parent",
    parent_phone: "01011112222",
    temp_password: "chosen0982",
  })]);
  await expect(resetSheet).toHaveCount(0);
});

test("학생 수정은 새 학부모 계정에만 명시적 초기 비밀번호를 보낸다", async ({ page }) => {
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, mockAdminToken);
  const updates: Array<Record<string, unknown>> = [];
  await installApi(page, undefined, undefined, (payload) => updates.push(payload));

  await gotoAndSettle(page, `${BASE}/workspace/students/1001`, { timeout: 45_000 });
  const overlay = page.getByTestId("student-detail-overlay");
  await overlay.getByRole("button", { name: "정보 수정" }).click();
  const dialog = page.getByRole("dialog", { name: "학생 수정" });
  const parentPassword = dialog.getByLabel("학부모 계정 초기 비밀번호");
  await expect(parentPassword).toBeVisible();
  await expect(parentPassword).toHaveValue("");
  await dialog.getByLabel("학부모 전화 앞 4자리").fill("2222");
  await dialog.getByLabel("학부모 전화 뒤 4자리").fill("3333");
  await parentPassword.fill("chosen0982");
  const school = dialog.getByRole("textbox", { name: "학교명", exact: true });
  const level = dialog.getByRole("combobox", { name: "학교급", exact: true });
  await school.fill("중앙초");
  await level.selectOption("MIDDLE");
  await dialog.getByRole("button", { name: "저장", exact: true }).click();
  expect(updates).toHaveLength(0);
  await dialog.getByRole("button", { name: "초등으로 맞추기" }).click();
  await dialog.getByRole("combobox", { name: "학년", exact: true }).selectOption("5");
  await expect(parentPassword).toHaveValue("chosen0982");
  await dialog.getByRole("button", { name: "저장", exact: true }).click();

  await expect.poll(() => updates).toEqual([expect.objectContaining({
    parent_phone: "01022223333",
    parent_initial_password: "chosen0982",
    school_type: "ELEMENTARY", elementary_school: "중앙초", grade: 5,
  })]);
});

test("삭제 학생 복원은 누락 학부모 계정에만 명시 비밀번호를 다시 받아 전송한다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, mockAdminToken);
  await installApi(page);

  const restorePayloads: Record<string, unknown>[] = [];
  await page.route("**/api/v1/students/bulk_restore/", async (route) => {
    const payload = route.request().postDataJSON() as Record<string, unknown>;
    restorePayloads.push(payload);
    const hasPassword = payload.parent_initial_password === "teacher-selected-password";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(hasPassword
        ? { restored: 1 }
        : {
            restored: 0,
            skipped: [{
              id: 1002,
              code: "parent_account_password_required",
              reason: "새 학부모 계정을 만들려면 초기 비밀번호를 입력해 주세요.",
            }],
          }),
    });
  });

  await gotoAndSettle(page, `${BASE}/workspace/students/deleted`, { timeout: 45_000 });
  await page.getByRole("checkbox", { name: "클리닉학생 선택" }).check();
  await page.getByRole("button", { name: "복원", exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "학생 복원" });
  await expect(dialog).toBeVisible();
  await expect.poll(
    () => dialog.evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await expect(dialog.getByText(/정상 학부모 계정의 비밀번호는 바뀌지 않습니다/)).toBeVisible();
  await dialog.getByRole("button", { name: "복원", exact: true }).click();
  let confirmation = page.getByRole("alertdialog", { name: "학생 복원 최종 확인" });
  await confirmation.getByRole("button", { name: "복원", exact: true }).click();
  await expect(confirmation.getByRole("alert")).toContainText("방식을 선택");
  expect(restorePayloads).toEqual([]);
  await confirmation.getByRole("button", { name: "취소", exact: true }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "복원", exact: true }).click();
  confirmation = page.getByRole("alertdialog", { name: "학생 복원 최종 확인" });
  await confirmation.getByRole("group", { name: "학부모 초기 비밀번호", exact: true }).getByRole("radio", { name: "직접 입력", exact: true }).check();
  await confirmation.getByLabel("학부모 직접 입력 비밀번호", { exact: true }).fill("teacher-selected-password");
  await confirmation.getByLabel("학부모 비밀번호 확인", { exact: true }).fill("teacher-selected-password");
  await confirmation.getByRole("button", { name: "복원", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(restorePayloads[0]).toEqual({ ids: [1002], parent_initial_password_mode: "fixed", parent_initial_password: "teacher-selected-password" });
});

for (const width of [1366, 390]) {
  test(`학생 상세 19차시 오답은 학급 성적표 없이 저장·충돌 복구·재조회한다 (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await installTenantOneInitScript(page);
    await page.addInitScript((jwt) => {
      localStorage.setItem("access", jwt);
      localStorage.setItem("refresh", `${jwt}-refresh`);
    }, mockAdminToken);
    await installApi(page);
    const grades: URL[] = [];
    const grids: string[] = [];
    const edits: Record<string, unknown>[] = [];
    let latest: { correction_status: string; correction_note: string; correction_updated_at: string | null } = {
      correction_status: "PENDING", correction_note: "", correction_updated_at: null,
    };
    let third = { ...latest };
    let holdingFirst = false;
    let releaseFirst!: () => void;
    const firstResponse = new Promise<void>((resolve) => { releaseFirst = resolve; });
    await page.route("**/results/admin/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === "OPTIONS") return route.fallback();
      if (url.pathname.endsWith("/student-grades/")) {
        grades.push(url);
        const exams = Array.from({ length: 19 }, (_, i) => ({
          session_id: 701 + i, enrollment_id: 2001, exam_id: 301 + i, lecture_id: 441,
          session_type: "REGULAR", title: `정규 확인 시험 ${i + 1}회`,
          total_score: 84, max_score: 100, achievement: "PASS",
          correction: i === 0 ? latest : i === 1 ? null : i === 2 ? third : {
            correction_status: "PENDING", correction_note: "", correction_updated_at: null,
          },
        }));
        if (width === 1366 && edits.length === 2 && !holdingFirst) {
          holdingFirst = true;
          await firstResponse;
        }
        return route.fulfill({ json: { exams, homeworks: [], exam_trend: [] } });
      }
      if (url.pathname.endsWith("/scores/")) {
        grids.push(url.pathname);
        return route.fulfill({ json: { rows: [] } });
      }
      if (url.pathname.endsWith("/701/score-correction/") && request.method() === "PATCH") {
        const payload = request.postDataJSON();
        edits.push(payload);
        if (edits.length === 1) {
          latest = { ...latest, correction_note: "재확인 중", correction_updated_at: "2026-07-19T09:00:00+09:00" };
          return route.fulfill({ status: 409, json: { detail: "다른 화면에서 판정이 변경되었습니다." } });
        }
        latest = { correction_status: "COMPLETED", correction_note: payload.note, correction_updated_at: "2026-07-19T10:00:00+09:00" };
        return route.fulfill({ json: latest });
      }
      if (url.pathname.endsWith("/703/score-correction/") && request.method() === "PATCH") {
        third = { correction_status: "COMPLETED", correction_note: request.postDataJSON().note,
          correction_updated_at: "2026-07-19T10:00:01+09:00" };
        return route.fulfill({ json: third });
      }
      return route.fallback();
    });
    await gotoAndSettle(page, `${BASE}/workspace/students/1001`, { timeout: 45_000 });
    const overlay = page.getByTestId("student-detail-overlay");
    const tab = overlay.getByRole("tab", { name: /^시험/ });
    await tab.click();
    await expect(overlay.getByText("정규 확인 시험 19회", { exact: true })).toBeVisible();
    await expect(overlay.getByText("상태 확인 필요", { exact: true })).toHaveCount(1);
    expect(grades).toHaveLength(1);
    expect(grades[0].searchParams.get("student_id")).toBe("1001");
    expect(grades[0].searchParams.get("include_exam_corrections")).toBe("1");
    expect(grids).toEqual([]);
    const first = overlay.locator("[data-correction-status]").filter({ hasText: "정규 확인 시험 1회" });
    await first.getByRole("button", { name: "오답 수정" }).click();
    const editor = overlay.getByRole("region", { name: /정규 확인 시험 1회 테스트 오답 수정/ });
    const reason = editor.getByRole("textbox", { name: "오답 확인 사유" });
    const complete = editor.getByRole("button", { name: "오답 완료로 저장" });
    await reason.fill("확인 요청");
    await complete.click();
    await expect(editor.getByRole("alert")).toBeVisible();
    await editor.getByRole("button", { name: "다시 확인" }).click();
    await expect(reason).toHaveValue("재확인 중");
    await reason.fill("재풀이 확인");
    await complete.click();
    if (width === 1366) {
      // The delayed first read still carries a pending row for the third exam.
      const other = overlay.locator("[data-correction-status]").filter({ hasText: "정규 확인 시험 3회" });
      try {
        await expect.poll(() => holdingFirst).toBe(true);
        await other.getByRole("button", { name: "오답 수정" }).click();
        const another = overlay.getByRole("region", { name: /정규 확인 시험 3회 테스트 오답 수정/ });
        await another.getByRole("textbox", { name: "오답 확인 사유" }).fill("두 번째 확인");
        await another.getByRole("button", { name: "오답 완료로 저장" }).click();
        await expect(other).toHaveAttribute("data-correction-status", "completed");
      } finally {
        releaseFirst();
      }
      await expect(complete).toBeEnabled();
      await expect(other).toHaveAttribute("data-correction-status", "completed");
    }
    await expect(first).toHaveAttribute("data-correction-status", "completed");
    await expect(complete).toBeEnabled();
    expect(edits).toHaveLength(2);
    expect(edits[1]).toMatchObject({ source_type: "exam", source_id: 301, enrollment_id: 2001,
      expected_updated_at: "2026-07-19T09:00:00+09:00", completed: true, note: "재풀이 확인" });
    await editor.scrollIntoViewIfNeeded();
    expect(await overlay.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await overlay.screenshot({ path: testInfo.outputPath(`grade-detail-${width}.png`) });
    await page.reload({ waitUntil: "domcontentloaded" });
    await tab.click();
    await expect(first).toHaveAttribute("data-correction-status", "completed");
    await first.getByRole("button", { name: "오답 수정" }).click();
    await expect(reason).toHaveValue("재풀이 확인");
    expect(grids).toEqual([]);
  });
}

test("학생 상세의 클리닉 이력은 해당 날짜와 세션의 출석 화면을 연다", async ({ page }) => {
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, mockAdminToken);
  await installApi(page);

  await gotoAndSettle(page, `${BASE}/workspace/students/1001`, { timeout: 45_000 });

  const overlay = page.getByTestId("student-detail-overlay");
  await expect(overlay).toBeVisible({ timeout: 20_000 });

  await page.setViewportSize({ width: 390, height: 844 });
  const clinicTab = overlay.getByRole("tab", { name: "클리닉" });
  await clinicTab.click();
  await expect(clinicTab).toHaveAttribute("aria-selected", "true");

  const clinicLink = overlay.getByRole("button", {
    name: "테스트학생 클리닉 출석·진행 열기",
  });
  await expect(clinicLink).toContainText("출석·진행 열기");
  await expect(clinicLink).toBeVisible();
  if (process.env.CAPTURE_STUDENT_DETAIL === "1") {
    await page.screenshot({
      path: "../_artifacts/student-detail-clinic-link-mobile.png",
      fullPage: true,
    });
  }

  await clinicLink.press("Enter");

  await expect(page).toHaveURL(
    /\/workspace\/clinic\/operations\?date=2026-08-01&session=9001$/,
  );
  await expect(overlay).toHaveCount(0);
});

test("클리닉 대상자 선택 중 학생 상세를 열고 선택 화면으로 돌아온다", async ({ page }) => {
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, mockAdminToken);
  await installApi(page);

  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule`, { timeout: 45_000 });

  const createClinicButton = page.getByRole("button", { name: "클리닉 만들기", exact: true });
  await expect(createClinicButton).toBeVisible({ timeout: 20_000 });
  await createClinicButton.click();
  const createDialog = page.getByRole("dialog").filter({ hasText: "클리닉 만들기" });
  await expect(createDialog.getByRole("heading", { name: "클리닉 만들기", exact: true })).toBeVisible();
  await createDialog.getByRole("button", { name: /시간지정 클리닉/ }).click();
  await createDialog.getByRole("button", { name: "대상자 추가", exact: true }).click();

  const targetGrid = page.getByRole("grid", { name: "미통과 대상자 명단" });
  await expect(targetGrid).toBeVisible();
  await targetGrid.getByRole("button", { name: "클리닉학생 학생 상세 열기" }).click();

  const overlay = page.getByTestId("student-detail-overlay");
  await expect(overlay).toBeVisible();
  await expect(overlay.getByRole("heading", { name: "클리닉학생" })).toBeVisible();

  if (process.env.CAPTURE_STUDENT_DETAIL === "1") {
    await page.screenshot({
      path: "../_artifacts/student-detail-polish-nested-modal.png",
      fullPage: true,
    });
  }

  await overlay.getByRole("button", { name: "닫기" }).click();
  await expect(overlay).toHaveCount(0);
  await expect(targetGrid).toBeVisible();
  await expect(targetGrid.getByRole("checkbox", { name: "클리닉학생 선택" })).not.toBeChecked();
});

async function prepareDetail(page: Page) {
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", jwt + "-refresh");
  }, mockAdminToken);
  await installApi(page);
}

test("명단 기록에 돌아오면 검색을 복원하고 새 방문과 명시적 해제는 전체 명단을 연다", async ({ page }) => {
  await prepareDetail(page);
  await page.setViewportSize({ width: 1366, height: 900 });
  const rows = [
    { id: 1002, name: "서하늘 학생", is_managed: true, tags: [], enrollments: [] },
    { id: 1003, name: "연가람 학생", is_managed: true, tags: [], enrollments: [] },
  ];
  await page.route(/\/api\/v1\/students\/(?:\?.*)?$/, async route => {
    const term = new URL(route.request().url()).searchParams.get("search") ?? "";
    const results = rows.filter(row => row.name.includes(term));
    await route.fulfill({ json: { count: results.length, results } });
  });
  await page.route("**/api/v1/students/1002/", route => route.fulfill({ json: rows[0] }));
  await page.goto(BASE + "/workspace/students/home");
  const search = page.getByPlaceholder("이름 / 아이디 / 전화번호 / 학교 검색");
  const count = (n: number) => page.getByText(`총 ${n}명`, { exact: true });
  const home = page.locator('a[href="/workspace/dashboard"]:visible').first();
  await expect(count(2)).toBeVisible();
  await search.fill("서하늘");
  await expect(count(1)).toBeVisible();
  await page.getByRole("button", { name: /서하늘 학생/ }).first().click();
  await expect(page.getByRole("dialog", { name: "학생 상세" })).toBeVisible();
  await page.goBack();
  await expect(search).toHaveValue("서하늘");
  await expect(count(1)).toBeVisible();
  await home.click();
  await expect(page).toHaveURL(/\/workspace\/dashboard$/);
  await page.goBack();
  await expect(search).toHaveValue("서하늘");
  await expect(count(1)).toBeVisible();
  const hasBrowserRecord = await page.evaluate(() =>
    [decodeURI(location.href), JSON.stringify(history.state), JSON.stringify(localStorage), JSON.stringify(sessionStorage)]
      .some(record => record.includes("서하늘")),
  );
  expect(hasBrowserRecord).toBe(false);

  await home.click();
  await page.getByRole("link", { name: "학생", exact: true }).first().click();
  await expect(search).toHaveValue("");
  await expect(count(2)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/workspace\/dashboard$/);
  await page.goBack();
  await expect(search).toHaveValue("서하늘");
  await search.fill("");
  await expect(count(2)).toBeVisible();
  await home.click();
  await page.goBack();
  await expect(search).toHaveValue("");
  await expect(count(2)).toBeVisible();
  await search.fill("연가람");
  await expect(count(1)).toBeVisible();
  await page.reload();
  await expect(search).toHaveValue("");
  await expect(count(2)).toBeVisible();
});

test("학생 상세 계정 이력에서 접수와 최종 전달 실패를 구분한다", async ({ page }) => {
  await prepareDetail(page);
  await page.route("**/api/v1/students/1001/account-notifications/**", route => route.fulfill({ json: {
    initial_notice: { status: "not_pending", message: "기존 학생의 추가 수강에는 자동으로 다시 보내지 않습니다." },
    results: [{ id: 77, status: "sent", success: true, notification_type: "registration_approved_student", sent_at: "2026-10-28T12:29:00Z", recipient_summary: "010-****-1234" }],
  } }));
  await page.route("**/api/v1/messaging/log/77/**", route => route.fulfill({ json: {
    provider_delivery_status: "failed", provider_status_code: "3058", provider_delivery_failure_reason: "전송경로 없음(3058): 등록된 번호를 확인해 주세요.", provider_delivery_checked_at: "2026-10-28T14:00:00Z",
  } }));
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await gotoAndSettle(page, BASE + "/workspace/students/1001");
    const overlay = page.getByTestId("student-detail-overlay");
    if (width === 390) await overlay.getByRole("button", { name: "연락처·메모 보기" }).click();
    await overlay.locator("summary").filter({ hasText: "계정 알림톡 이력" }).click();
    const history = overlay.getByRole("region", { name: "계정 안내 발송 내역" });
    await expect(history.getByText("발송 접수", { exact: true })).toBeVisible();
    await history.getByRole("button", { name: "최종 전달 확인" }).click();
    await expect(history.getByText("최종 전달 실패", { exact: true })).toBeVisible();
    await expect(history.getByText(/전송경로 없음/)).toBeVisible();
    expect(await overlay.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await history.screenshot({ path: test.info().outputPath(`admin-account-notices-${width}.png`) });
  }
});

test("학생 상세는 1366·1100·390px에서 주요 작업과 전체 탭에 접근할 수 있다", async ({ page }, testInfo) => {
  await prepareDetail(page);
  await page.route("**/api/v1/students/1001/", (route) => route.fulfill({ json: {
    id: 1001, name: "동명이인구분이필요한긴이름학생", ps_number: "student.name+1001",
    parent_phone: "01011112222", phone: "01033334444", is_managed: true,
    high_school: "이름이 긴 학교 정보도 확인할 수 있는 가상고등학교", grade: 2,
    tags: [], enrollments: [],
  } }));
  for (const width of [1366, 1100, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await gotoAndSettle(page, BASE + "/workspace/students/1001");
    const overlay = page.getByTestId("student-detail-overlay");
    await expect(overlay.getByRole("button", { name: "정보 수정" })).toBeVisible();
    await expect(overlay.getByRole("button", { name: "학생 화면 보기" })).toBeVisible();
    for (const label of ["수강", "시험", "과제", "오답노트", "클리닉", "질문", "활동"]) {
      await expect(overlay.getByRole("tab", { name: new RegExp("^" + label) })).toBeVisible();
    }
    const sidebar = overlay.getByRole("complementary", { name: "연락처·메모" });
    const toggle = overlay.getByRole("button", { name: "연락처·메모 보기" });
    const memo = sidebar.getByRole("textbox", { name: "학생 공통 메모" });
    const tabs = overlay.getByRole("tablist", { name: "학생 활동 요약" });
    if (width === 390) {
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(memo).toBeHidden();
      const toggleBox = (await toggle.boundingBox())!;
      const filesBox = (await overlay.getByRole("button", { name: "학생 자료" }).boundingBox())!;
      expect(Math.abs(toggleBox.y - filesBox.y)).toBeLessThan(2);
      expect(filesBox.height).toBeGreaterThanOrEqual(44);
    } else {
      await expect(toggle).toBeHidden();
      await expect(memo).toBeInViewport();
      await expect(tabs).toBeInViewport();
      const profileBox = (await sidebar.boundingBox())!;
      const tabsBox = (await tabs.boundingBox())!;
      expect(profileBox.x + profileBox.width).toBeLessThanOrEqual(tabsBox.x);
      expect(Math.abs(tabsBox.y - profileBox.y)).toBeLessThan(24);
    }
    const copyId = sidebar.getByRole("button", { name: "아이디 student.name+1001 복사" });
    if (width > 390) {
      const phone = sidebar.getByRole("button", { name: /^학부모 전화 .* 복사$/ });
      expect((await phone.boundingBox())!.y).toBeLessThan((await memo.boundingBox())!.y);
      expect((await memo.boundingBox())!.y).toBeLessThan((await copyId.boundingBox())!.y);
      const basic = sidebar.locator("details").filter({ has: page.getByText("학생 기본 정보", { exact: true }) });
      await expect(basic).not.toHaveAttribute("open", "");
      await basic.locator("summary").click();
      await expect(basic.getByText("등록일", { exact: true })).toBeVisible();
    }
    const headerButtons = ["정보 수정", "계정·관리"];
    const touch = await page.evaluate(() => matchMedia("(max-width: 1023px), (pointer: coarse)").matches);
    for (const name of headerButtons) {
      expect((await overlay.getByRole("button", { name }).boundingBox())?.height).toBe(touch ? 44 : 32);
    }
    await page.screenshot({ path: testInfo.outputPath("student-detail-" + width + ".png") });
    if (width === 390) await toggle.click();
    await expect(overlay.getByRole("button", { name: "학부모 전화 010-1111-2222 복사" })).toBeVisible();
    await expect.poll(() => overlay.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await overlay.getByRole("tab", { name: /^수강/ }).focus();
    await page.keyboard.press("End");
    await expect(overlay.getByRole("tab", { name: /^활동/ })).toBeFocused();
    await page.keyboard.press("Home");
    await expect(overlay.getByRole("tab", { name: /^수강/ })).toHaveAttribute("aria-selected", "true");
    await page.screenshot({ path: testInfo.outputPath("student-contact-" + width + ".png") });
    if (width === 390) {
      await overlay.getByRole("button", { name: "연락처·메모 접기" }).click();
      await expect(sidebar).toBeHidden();
    }
  }
});

test("학생 메모는 느린 저장 중 재입력한 내용을 보존하고 닫기 중복을 막는다", async ({ page }) => {
  await prepareDetail(page);
  let serverMemo = "기존 메모";
  let releaseFirst!: () => void;
  const firstSaved = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const patches: string[] = [];
  await page.route("**/api/v1/students/1001/", async (route) => {
    if (route.request().method() === "PATCH") {
      const text = (route.request().postDataJSON() as { memo: string }).memo;
      patches.push(text);
      if (patches.length === 1) await firstSaved;
      serverMemo = text;
    }
    await route.fulfill({ json: { id: 1001, name: "메모학생", ps_number: "memo.1001", memo: serverMemo, is_managed: true, tags: [], enrollments: [] } });
  });
  await gotoAndSettle(page, BASE + "/workspace/students/home");
  await page.goto(BASE + "/workspace/students/1001");
  const overlay = page.getByTestId("student-detail-overlay");
  const input = overlay.getByRole("textbox", { name: "학생 공통 메모" });
  await input.fill("잠시 입력한 값");
  await input.fill("기존 메모");
  await overlay.getByRole("tab", { name: /^수강/ }).click();
  expect(patches).toEqual([]);
  await input.fill("첫 번째 메모");
  await overlay.getByRole("tab", { name: /^수강/ }).click();
  await expect.poll(() => patches).toEqual(["첫 번째 메모"]);
  await input.fill("새로 입력한 최종 메모");
  await overlay.getByRole("button", { name: "닫기", exact: true }).dblclick();
  await expect(overlay).toBeVisible();
  releaseFirst();
  await expect(overlay).toHaveCount(0);
  await expect(page).toHaveURL(/\/workspace\/students\/home$/);
  expect(patches).toEqual(["첫 번째 메모", "새로 입력한 최종 메모"]);
  await page.goto(BASE + "/workspace/students/1001");
  await expect(page.getByRole("textbox", { name: "학생 공통 메모" })).toHaveValue("새로 입력한 최종 메모");
  await page.reload();
  await expect(page.getByRole("textbox", { name: "학생 공통 메모" })).toHaveValue(serverMemo);
});

test("메모 저장 이전에 시작한 상세 재조회가 저장 결과를 되돌리지 않는다", async ({ page }) => {
  await prepareDetail(page);
  const oldMemo = "저장 전 메모";
  const savedMemo = "저장 완료한 메모";
  let serverMemo = oldMemo;
  let removed = false;
  let staleRead: Request | undefined;
  let releaseSave!: () => void;
  let releaseRead!: () => void;
  const saving = new Promise<void>((resolve) => { releaseSave = resolve; });
  const reading = new Promise<void>((resolve) => { releaseRead = resolve; });
  await page.route("**/api/v1/students/1001/remove_tag/", async (route) => {
    removed = true;
    await route.fulfill({ json: {} });
  });
  await page.route("**/api/v1/students/1001/", async (route) => {
    if (route.request().method() === "PATCH") {
      await saving;
      serverMemo = (route.request().postDataJSON() as { memo: string }).memo;
      return route.fulfill({ json: { id: 1001, memo: serverMemo } });
    }
    const memo = serverMemo;
    if (removed && memo === oldMemo && !staleRead) {
      staleRead = route.request();
      await reading;
    }
    return route.fulfill({ json: { id: 1001, name: "재조회학생", memo,
      tags: removed ? [] : [{ id: 91, name: "재조회 태그", color: "#2563eb" }], enrollments: [] } });
  });
  await gotoAndSettle(page, BASE + "/workspace/students/1001");
  const overlay = page.getByTestId("student-detail-overlay");
  const input = overlay.getByRole("textbox", { name: "학생 공통 메모" });
  const tag = overlay.getByRole("button", { name: "재조회 태그 태그 제거", exact: true });
  try {
    await input.fill(savedMemo);
    await Promise.all([
      page.waitForRequest((request) => request.method() === "PATCH"
        && new URL(request.url()).pathname === "/api/v1/students/1001/"),
      input.blur(),
    ]);
    await tag.click();
    await expect.poll(() => Boolean(staleRead)).toBe(true);
    releaseSave();
    await expect(overlay.getByText("저장됨", { exact: true })).toBeVisible();
    const lateResponse = page.waitForResponse((response) => response.request() === staleRead);
    releaseRead();
    await lateResponse;
    await expect(tag).toHaveCount(0);
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(input).toHaveValue(savedMemo);
  } finally {
    releaseSave();
    releaseRead();
  }
});

test("빈 메모의 null 응답은 저장으로 확인하고 누락 응답은 재시도한다", async ({ page }) => {
  await prepareDetail(page);
  let serverMemo: string | null = "지울 메모";
  let omitResult = false;
  await page.route("**/api/v1/students/1001/", async (route) => {
    if (route.request().method() === "PATCH") {
      serverMemo = (route.request().postDataJSON() as { memo: string }).memo.trim() || null;
      return route.fulfill({ json: omitResult ? { id: 1001 } : { id: 1001, memo: serverMemo } });
    }
    return route.fulfill({ json: { id: 1001, name: "메모학생", memo: serverMemo, tags: [], enrollments: [] } });
  });
  await gotoAndSettle(page, BASE + "/workspace/students/1001");
  const detail = page.getByTestId("student-detail-overlay");
  const input = detail.getByRole("textbox", { name: "학생 공통 메모" });
  await input.fill("");
  await detail.getByRole("tab", { name: /^수강/ }).click();
  await expect(detail.getByText("저장됨", { exact: true })).toBeVisible();
  expect(serverMemo).toBeNull();
  await page.reload();
  await expect(input).toHaveValue("");
  omitResult = true;
  await input.fill("다시 확인할 메모");
  await detail.getByRole("tab", { name: /^수강/ }).click();
  await expect(detail.getByRole("button", { name: "다시 저장", exact: true })).toBeVisible();
  await expect(input).toHaveValue("다시 확인할 메모");
  omitResult = false;
  await detail.getByRole("button", { name: "다시 저장", exact: true }).click();
  await expect(detail.getByText("저장됨", { exact: true })).toBeVisible();
});

test("저장 중 뒤로 갔다 다시 연 학생의 새 메모는 앞선 쓰기를 추월하지 않는다", async ({ page }) => {
  await prepareDetail(page);
  let serverMemo = "처음 값";
  let releaseFirst!: () => void;
  const firstSave = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const patches: string[] = [];
  await page.route("**/api/v1/students/1002/", async (route) => {
    if (route.request().method() === "PATCH") {
      const memo = (route.request().postDataJSON() as { memo: string }).memo;
      patches.push(memo);
      if (patches.length === 1) await firstSave;
      serverMemo = memo;
      return route.fulfill({ json: { id: 1002, memo: serverMemo } });
    }
    return route.fulfill({ json: { id: 1002, name: "클리닉학생", memo: serverMemo, tags: [], enrollments: [] } });
  });
  await gotoAndSettle(page, BASE + "/workspace/students/home");
  const row = page.locator('tr[data-student-detail-trigger="1002"]');
  await row.click();
  const detail = page.getByTestId("student-detail-overlay");
  const input = detail.getByRole("textbox", { name: "학생 공통 메모" });
  await input.fill("먼저 저장한 값");
  await detail.getByRole("tab", { name: /^수강/ }).click();
  await expect.poll(() => patches).toEqual(["먼저 저장한 값"]);
  await page.goBack();
  await expect(detail).toHaveCount(0);
  await row.click();
  await input.fill("다시 열어 수정한 값");
  await detail.getByRole("tab", { name: /^수강/ }).click();
  await expect(detail.getByText("저장 중…", { exact: true })).toBeVisible();
  expect(patches).toEqual(["먼저 저장한 값"]);
  releaseFirst();
  await expect(detail.getByText("저장됨", { exact: true })).toBeVisible();
  expect(patches).toEqual(["먼저 저장한 값", "다시 열어 수정한 값"]);
  expect(serverMemo).toBe("다시 열어 수정한 값");
  await page.reload();
  await expect(input).toHaveValue("다시 열어 수정한 값");
});

test("인증 세션이 바뀌면 대기하던 메모를 자동 전송하지 않고 명시적으로 다시 저장한다", async ({ page }) => {
  await prepareDetail(page);
  let serverMemo = "처음 값";
  let releaseFirst!: () => void;
  const firstSave = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const patches: string[] = [];
  await page.route("**/api/v1/students/1002/", async (route) => {
    if (route.request().method() === "PATCH") {
      const value = (route.request().postDataJSON() as { memo: string }).memo;
      patches.push(value);
      if (patches.length === 1) await firstSave;
      serverMemo = value;
      return route.fulfill({ json: { id: 1002, memo: serverMemo } });
    }
    return route.fulfill({ json: { id: 1002, name: "클리닉학생", memo: serverMemo, tags: [], enrollments: [] } });
  });
  await gotoAndSettle(page, BASE + "/workspace/students/home");
  const row = page.locator('tr[data-student-detail-trigger="1002"]');
  await row.click();
  const detail = page.getByTestId("student-detail-overlay");
  const input = detail.getByRole("textbox", { name: "학생 공통 메모" });
  await input.fill("진행 중 메모");
  await detail.getByRole("tab", { name: /^수강/ }).click();
  await expect.poll(() => patches).toEqual(["진행 중 메모"]);
  await page.goBack();
  await expect(detail).toHaveCount(0);
  await row.click();
  await input.fill("이전 세션에서 대기한 메모");
  await detail.getByRole("tab", { name: /^수강/ }).click();
  await expect(detail.getByText("저장 중…", { exact: true })).toBeVisible();
  await page.evaluate(() => {
    const key = "academy:auth-active-generation:v1";
    const generation = localStorage.getItem(key);
    const envelope = JSON.parse(localStorage.getItem(`academy:auth-tokens:v1:${generation}`) ?? "null");
    if (!envelope) throw new Error("Active authentication envelope missing");
    const nextGeneration = "student-memo-new-session";
    localStorage.setItem(`academy:auth-tokens:v1:${nextGeneration}`, JSON.stringify({ ...envelope, generation: nextGeneration }));
    localStorage.setItem(key, nextGeneration);
  });
  releaseFirst();
  await expect(detail.getByRole("button", { name: "다시 저장", exact: true })).toBeVisible();
  expect(patches).toEqual(["진행 중 메모"]);
  await expect(input).toHaveValue("이전 세션에서 대기한 메모");
  await detail.getByRole("button", { name: "다시 저장", exact: true }).click();
  await expect(detail.getByText("저장됨", { exact: true })).toBeVisible();
  expect(patches).toEqual(["진행 중 메모", "이전 세션에서 대기한 메모"]);
});

test("학생 메모 저장 실패는 입력과 상세를 유지하고 재시도로 복구한다", async ({ page }) => {
  await prepareDetail(page);
  let failSave = true;
  let serverMemo = "보존할 메모";
  await page.route("**/api/v1/students/1001/", async (route) => {
    if (route.request().method() === "PATCH") {
      if (failSave) return route.fulfill({ status: 503, json: { detail: "test save unavailable" } });
      serverMemo = (route.request().postDataJSON() as { memo: string }).memo.trim();
      return route.fulfill({ json: { id: 1001, memo: serverMemo } });
    }
    return route.fulfill({ json: { id: 1001, name: "테스트학생", memo: serverMemo, tags: [{ id: 91, name: "보존할 태그", color: "#2563eb" }], enrollments: [] } });
  });
  await gotoAndSettle(page, BASE + "/workspace/students/1001");
  const overlay = page.getByTestId("student-detail-overlay");
  const input = overlay.getByRole("textbox", { name: "학생 공통 메모" });
  await input.fill("실패해도 유지할 변경  ");
  await overlay.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(overlay.getByRole("button", { name: "다시 저장", exact: true })).toBeVisible();
  await expect(input).toHaveValue("실패해도 유지할 변경  ");
  expect(serverMemo).toBe("보존할 메모");
  failSave = false;
  await overlay.getByRole("button", { name: "다시 저장", exact: true }).click();
  await expect(overlay.getByText("저장됨", { exact: true })).toBeVisible();
  await expect(input).toHaveValue("실패해도 유지할 변경");
  await expect(overlay.getByRole("button", { name: "보존할 태그 태그 제거", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "학생 공통 메모" })).toHaveValue("실패해도 유지할 변경");
});

test("학생 질문·클리닉은 실패를 빈 기록으로 표시하지 않고 50건 이후도 읽는다", async ({ page }) => {
  await prepareDetail(page);
  let failRead = true;
  let failClinicRead = true;
  let failNextPage = true;
  const requestedPages: string[] = [];
  await page.route("**/api/v1/community/posts/?**", async (route) => {
    const url = new URL(route.request().url());
    if (!url.searchParams.has("author_student")) return route.fallback();
    expect(url.searchParams.get("author_student")).toBe("1001");
    expect(url.searchParams.get("post_type")).toBe("qna");
    if (failRead) return route.fulfill({ status: 503, json: { detail: "test history unavailable" } });
    const current = url.searchParams.get("page") || "1";
    if (current === "2" && failNextPage) return route.fulfill({ status: 503, json: { detail: "test next page unavailable" } });
    requestedPages.push(current);
    const rows = current === "1" ? Array.from({ length: 50 }, (_, i) => ({ id: 100 + i, post_type: "qna", title: "질문 " + (i + 1) })) : [{ id: 149, post_type: "qna", title: "질문 50" }, { id: 150, post_type: "qna", title: "질문 51" }];
    return route.fulfill({ json: { count: 51, next: current === "1" ? "?page=2" : null, results: rows } });
  });
  await page.route("**/api/v1/clinic/participants/?**", async (route) => {
    if (!new URL(route.request().url()).searchParams.has("student")) return route.fallback();
    expect(new URL(route.request().url()).searchParams.get("student")).toBe("1001");
    return route.fulfill({ status: failClinicRead ? 503 : 200, json: failClinicRead ? { detail: "test unavailable" } : { count: 0, results: [], next: null } });
  });
  await gotoAndSettle(page, BASE + "/workspace/students/1001");
  const overlay = page.getByTestId("student-detail-overlay");
  await overlay.getByRole("tab", { name: /^질문/ }).click();
  await expect(overlay.getByRole("alert")).toContainText("질문 이력을 불러오지 못했습니다", { timeout: 30000 });
  await expect(overlay.getByText("질문 이력이 없습니다.")).toHaveCount(0);
  failRead = false;
  await overlay.getByRole("button", { name: "다시 불러오기" }).click();
  await expect(overlay.getByRole("tab", { name: "질문 51건", exact: true })).toBeVisible();
  await overlay.getByRole("button", { name: "질문 이력 더 보기" }).click();
  await expect(overlay.getByRole("alert")).toContainText("이미 불러온 기록은 유지됩니다", { timeout: 30000 });
  await expect(overlay.getByRole("button", { name: "질문 질문 1", exact: true })).toBeVisible();
  failNextPage = false;
  await overlay.getByRole("button", { name: "다시 불러오기" }).click();
  await expect(overlay.getByRole("button", { name: "질문 질문 51", exact: true })).toBeVisible();
  await expect(overlay.getByRole("button", { name: "질문 질문 50", exact: true })).toHaveCount(1);
  expect(requestedPages).toEqual(["1", "2"]);
  await overlay.getByRole("tab", { name: /^클리닉/ }).click();
  await expect(overlay.getByRole("button", { name: "다시 불러오기" })).toBeVisible();
  failClinicRead = false;
  await overlay.getByRole("button", { name: "다시 불러오기" }).click();
  await expect(overlay.getByText("클리닉/상담 이력이 없습니다.")).toBeVisible();
});

test("학생 ID 복사는 구두점을 보존하고 키보드로 사용할 수 있다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDetail(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (value: string) => { document.documentElement.dataset.copiedStudentId = value; },
    } });
  });
  await page.route("**/api/v1/students/1001/", (route) => route.fulfill({
    json: { id: 1001, name: "학생", ps_number: "student.name+01", tags: [], enrollments: [] },
  }));
  await gotoAndSettle(page, BASE + "/workspace/students/1001");
  const profileToggle = page.getByRole("button", { name: "연락처·메모 보기" });
  await profileToggle.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "아이디 student.name+01 복사", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-copied-student-id", "student.name+01");
});

test("잘못된 학생 ID는 무한 로딩 대신 복귀 가능한 오류를 표시한다", async ({ page }) => {
  await prepareDetail(page);
  await gotoAndSettle(page, BASE + "/workspace/students/not-a-student");
  const overlay = page.getByTestId("student-detail-overlay");
  await expect(overlay.getByText("학생 정보를 찾을 수 없습니다")).toBeVisible();
  await overlay.getByRole("button", { name: "닫기", exact: true }).first().click();
  await expect(page).toHaveURL(/\/workspace\/students\/home$/);
});

test("저장 실패 후 뒤로 이동해도 같은 학생을 다시 열면 메모 초안을 복원한다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDetail(page);
  let fail = true;
  let savedMemo = "원래 값";
  let attempts = 0;
  await page.route("**/api/v1/students/1002/", async (route) => {
    if (route.request().method() === "PATCH") {
      attempts++;
      if (fail) return route.fulfill({ status: 503, json: { detail: "QA 일시 저장 실패" } });
      savedMemo = (route.request().postDataJSON() as { memo: string }).memo;
    }
    return route.fulfill({ json: { id: 1002, name: "클리닉학생", memo: savedMemo, tags: [], enrollments: [] } });
  });
  await gotoAndSettle(page, BASE + "/workspace/students/home");
  const row = page.locator('tr[data-student-detail-trigger="1002"]');
  await row.click();
  await page.getByRole("button", { name: "연락처·메모 보기" }).click();
  await page.getByRole("textbox", { name: "학생 공통 메모" }).fill("돌아와서 복구할 메모");
  await page.getByRole("tab", { name: /^수강/ }).click();
  await expect(page.getByRole("button", { name: "다시 저장", exact: true })).toBeVisible();
  await expect.poll(() => attempts).toBeGreaterThan(0);
  await page.goBack();
  await expect(page.getByTestId("student-detail-overlay")).toHaveCount(0);
  await row.click();
  const input = page.getByRole("textbox", { name: "학생 공통 메모" });
  await expect(input).toHaveValue("돌아와서 복구할 메모");
  fail = false;
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect.poll(() => savedMemo).toBe("돌아와서 복구할 메모");
});

test("학생 제출물에서 파일 없는 상태와 조회 오류를 구분하고 같은 이름 사진 11장을 확인한다", async ({ page }) => {
  await prepareDetail(page);
  await page.setViewportSize({ width: 1366, height: 900 });
  let mode: "error" | "empty" | "files" = "error";
  let fingerprint = "a".repeat(64);
  let accepted = false;
  let attempts = 0;
  const files = Array.from({ length: 11 }, (_, position) => ({
    id: String(800 + position), position, original_filename: "image.jpg", file_size: 1024,
    media_kind: "image", mime_type: "image/jpeg", status: "uploaded", removed_at: null,
  }));
  await page.route("**/submissions/submissions/students/1001/homework/**", route => {
    if (mode === "error") return route.fulfill({ status: 400, json: { detail: "조회 오류" } });
    const results = mode === "empty" ? [] : [{
      id: 4, homework_id: 21, session_id: 22, enrollment_id: 23, homework_title: "연습 문제",
      lecture_title: "검증 강의", session_title: "1차시", submitted_at: "2026-10-11T00:00:00Z",
      files, teacher_accepted: accepted, teacher_accepted_updated_at: null, media_set_fingerprint: fingerprint,
    }];
    return route.fulfill({ json: { count: results.length, next: null, previous: null, results } });
  });
  await page.route("**/homework/21/media/*/preview/", route => route.fulfill({ json: {
    url: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='75'%3E%3Crect width='100' height='75' fill='navy'/%3E%3C/svg%3E",
    mime_type: "image/jpeg", media_kind: "image", expires_in: 600,
  } }));
  await page.route("**/homework/21/acceptance/", route => {
    attempts += 1;
    expect(route.request().postDataJSON()).toEqual({
      enrollment_id: 23, accepted: true, expected_updated_at: null, expected_media_set_fingerprint: fingerprint,
    });
    if (attempts === 1) {
      fingerprint = "b".repeat(64);
      return route.fulfill({ status: 409, json: { detail: "제출 파일이 변경되었습니다. 최신 파일을 다시 확인해 주세요." } });
    }
    accepted = true;
    return route.fulfill({ json: { teacher_accepted: true, teacher_accepted_updated_at: "2026-10-12T00:00:00Z" } });
  });

  await gotoAndSettle(page, BASE + "/workspace/students/1001");
  const detail = page.getByTestId("student-detail-overlay");
  const tab = detail.getByRole("tab", { name: "제출물", exact: true });
  await tab.click();
  await expect(detail.getByText("제출물을 불러오지 못했습니다")).toBeVisible();
  mode = "empty";
  await detail.getByRole("button", { name: "다시 시도", exact: true }).click();
  await expect(detail.getByText("제출한 과제 파일이 없습니다")).toBeVisible();
  mode = "files";
  await page.reload();
  await tab.click();
  const gallery = detail.getByRole("group", { name: "제출 파일" });
  const tiles = gallery.getByRole("button", { name: "미리보기", exact: true });
  await expect(tiles).toHaveCount(11);
  await expect.poll(() => gallery.getByRole("img", { name: "1번 제출 사진", exact: true }).evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(100);
  await tiles.nth(10).click();
  const viewer = page.getByRole("dialog").filter({ has: page.getByRole("img", { name: "image.jpg 과제 제출 미리보기" }) });
  await expect(viewer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(detail).toBeVisible();
  expect(attempts).toBe(0);
  const pass = detail.getByRole("button", { name: "통과", exact: true });
  await pass.click();
  await expect(detail.getByRole("alert")).toContainText("제출 파일이 변경되었습니다");
  await pass.click();
  await expect(detail.getByText("통과 인정됨", { exact: true })).toBeVisible();
  expect(attempts).toBe(2);
});

for (const width of [1366, 390]) {
  test("학생 상세에서 삭제를 취소하고 다시 열면 보관이 기본값이다 " + width + "px", async ({ page }, testInfo) => {
    await prepareDetail(page);
    await page.setViewportSize({ width, height: 844 });
    const writes: string[] = [];
    page.on("request", request => {
      if (request.method() === "DELETE" || request.url().includes("/bulk_permanent_delete")) writes.push(request.url());
    });
    const mobile = width === 390;
    await gotoAndSettle(page, BASE + (mobile ? "/workspace/mobile/students/1001" : "/workspace/students/1001"), { timeout: 45_000 });
    if (mobile) await page.getByRole("button", { name: "편집", exact: true }).click();
    else await page.getByTestId("student-detail-overlay").getByRole("button", { name: "계정·관리", exact: true }).click();
    const remove = mobile
      ? page.getByRole("button", { name: "학생 삭제", exact: true })
      : page.getByTestId("student-detail-overlay").getByRole("button", { name: "삭제", exact: true });
    await remove.click();
    const dialog = page.getByRole("alertdialog", { name: "학생 삭제" });
    await expect(dialog).toContainText("테스트학생");
    await expect(dialog.getByRole("radio", { name: /보관/ })).toBeChecked();
    await expect(dialog).toContainText("퇴원 알림톡");
    await page.screenshot({ path: testInfo.outputPath("student-removal-options-" + width + ".png"), animations: "disabled" });
    await expect.poll(() => dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await dialog.getByRole("radio", { name: /영구 삭제/ }).check();
    await dialog.getByRole("button", { name: "삭제 전 확인" }).click();
    const final = page.getByRole("alertdialog", { name: "영구 삭제 최종 확인" });
    await expect(final).toContainText("수강료·청구·납부");
    await page.screenshot({ path: testInfo.outputPath("student-removal-warning-" + width + ".png"), animations: "disabled" });
    await expect(final.getByRole("button", { name: "1명 영구 삭제" })).toBeDisabled();
    await final.getByRole("checkbox").check();
    await final.getByRole("button", { name: "취소" }).click();
    await remove.click();
    await expect(dialog.getByRole("radio", { name: /보관/ })).toBeChecked();
    await dialog.getByRole("button", { name: "취소" }).click();
    expect(writes).toEqual([]);
  });
}

test("보관함의 중복 확인은 읽기만 하고 선택한 학생만 최종 동의 후 삭제한다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDetail(page);
  const requests: string[] = [];
  await page.route("**/api/v1/students/deleted_duplicates_check/", route =>
    route.fulfill({ json: { duplicate_groups: 1, records_to_remove: 1 } }));
  page.on("request", request => {
    if (request.method() === "POST" && request.url().includes("/students/")) requests.push(new URL(request.url()).pathname);
  });
  await page.route("**/api/v1/students/bulk_permanent_delete/", route => {
    expect(route.request().postDataJSON()).toEqual({ ids: [1002] });
    return route.fulfill({ json: { deleted: 1, storage_cleanup: { pending: 1, failed: 0 } } });
  });
  await gotoAndSettle(page, BASE + "/workspace/students/deleted", { timeout: 45_000 });
  await page.getByRole("button", { name: "중복 확인" }).click();
  await expect(page.getByText(/같은 그룹이 1개 있습니다/).first()).toBeVisible();
  expect(requests).toEqual([]);
  await page.getByRole("checkbox", { name: "클리닉학생 선택" }).check();
  await page.getByRole("button", { name: "영구 삭제", exact: true }).click();
  const final = page.getByRole("alertdialog", { name: "영구 삭제 최종 확인" });
  await expect(final).toContainText("클리닉학생");
  const submit = final.getByRole("button", { name: "1명 영구 삭제" });
  await expect(submit).toBeDisabled();
  expect(requests).toEqual([]);
  await final.getByRole("checkbox").check();
  await submit.click();
  await expect(page.getByText(/일부 파일 정리는 재시도 대기 중입니다/).first()).toBeVisible();
  expect(requests).toEqual(["/api/v1/students/bulk_permanent_delete/"]);
});

for (const width of [390, 1100, 1366]) {
  test(`초기 비밀번호 정정은 선택한 계정만 확인하고 만료 후 다시 검토한다 (${width}px)`, async ({ page }, info) => {
    await prepareDetail(page);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 768 });
    const students = [
      { id: 1002, name: "반가운학생", is_managed: true },
      { id: 1003, name: "가나다라마바사아자차카타파하길게표시되는학생이름", is_managed: true },
      { id: 1004, name: "미선택학생", is_managed: true },
    ];
    await page.route(/\/api\/v1\/students\/(?:\?.*)?$/, (route) => route.fulfill({ json: { count: 3, results: students } }));
    const attempts: Record<string, unknown>[] = [];
    let applied = false;
    let previews = 0;
    await page.route("**/api/v1/students/repair_initial_passwords/", (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
      const body = route.request().postDataJSON();
      attempts.push(body);
      if (body.preview_token === "preview-2") return route.fulfill({ status: 409, json: { detail: "다시 확인해 주세요." } });
      if (body.preview_token === "preview-3") return route.fulfill({ status: 503, json: {
        detail: "알림톡 접수에 실패해 전체 정정을 취소했습니다. 발송 설정을 확인한 뒤 다시 시도해 주세요.",
      } });
      if (body.preview_token) applied = true;
      else previews++;
      const rows = [
        { student_id: 1002, target: "student", eligible: !applied || !!body.preview_token, reason: "신규 학생", notice: false },
        { student_id: 1003, target: "student", eligible: false, reason: "이미 로그인한 계정입니다.", notice: false },
        ...(body.parent_password ? [
          { student_id: 1002, target: "parent", eligible: true, reason: "", notice: true },
          { student_id: 1003, target: "parent", eligible: false, reason: "다른 학생과 공유하는 학부모 계정입니다.", notice: false },
        ] : []),
      ];
      const eligible = rows.filter((row) => row.eligible).length;
      return route.fulfill({ json: {
        applied: !!body.preview_token, eligible, skipped: rows.length - eligible,
        notices: body.parent_password ? 1 : 0, rows,
        preview_token: body.preview_token || !eligible ? "" : `preview-${previews}`,
      } });
    });
    await gotoAndSettle(page, `${BASE}/workspace/students/home`, { timeout: 45_000 });
    const firstStudent = page.getByRole("checkbox", { name: "반가운학생 선택" });
    await expect(firstStudent).toBeVisible({ timeout: 45_000 });
    const open = page.getByRole("button", { name: "초기 비밀번호 정정", exact: true });
    await expect(open).toHaveCount(0);
    for (const student of students.slice(0, 2)) await page.getByRole("checkbox", { name: `${student.name} 선택` }).check();
    await expect(page.getByRole("button", { name: "비밀번호 변경", exact: true })).toBeVisible();
    await open.click();
    const dialog = page.getByRole("dialog", { name: "초기 비밀번호 정정" });
    const preview = dialog.getByRole("button", { name: "정정 대상 확인" });
    await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(0);
    await preview.click();
    await expect(dialog.getByRole("alert")).toContainText("선택");
    await dialog.getByRole("checkbox", { name: "학생 계정" }).check();
    await dialog.getByLabel("학생 새 비밀번호").fill("qa-first");
    await dialog.getByLabel("학생 비밀번호 확인").fill("qa-frist");
    await preview.click();
    await expect(dialog.getByRole("alert")).toContainText("일치하지 않습니다");
    await expect(dialog.getByLabel("학생 비밀번호 확인")).toBeFocused();
    expect(attempts).toHaveLength(0);
    await dialog.getByLabel("학생 비밀번호 확인").fill("qa-first");
    await preview.click();
    await expect(dialog.getByRole("status")).toHaveText("정정 예정 1개 · 유지 1개");
    expect(attempts).toEqual([{ student_ids: [1002, 1003], student_password: "qa-first" }]);
    await page.keyboard.press("Enter");
    await dialog.getByRole("button", { name: "입력 수정" }).click();
    await dialog.getByRole("checkbox", { name: "학부모 계정" }).check();
    await dialog.getByLabel("학부모 새 비밀번호").fill("qa-second");
    await dialog.getByLabel("학부모 비밀번호 확인").fill("qa-second");
    await expect(dialog.getByLabel("학생 새 비밀번호")).toHaveValue("qa-first");
    await expect(dialog.getByLabel("학부모 새 비밀번호")).toHaveAttribute("type", "password");
    await page.screenshot({ path: info.outputPath(`repair-input-${width}.png`) });
    await preview.click();
    const apply = dialog.getByRole("button", { name: "학생·학부모 2개 정정" });
    await expect(dialog.getByRole("status")).toHaveText("정정 예정 2개 · 유지 2개");
    await expect(dialog).toContainText("알림톡 예약 예정 1건 · 예약 예정으로 표시한 계정에만 알림톡을 보냅니다.");
    await expect(dialog.getByText("알림톡 예약 예정", { exact: true })).toBeVisible();
    await expect(dialog).toContainText("이미 로그인한 계정");
    await expect(dialog).toContainText("공유하는 학부모");
    await expect(dialog).not.toContainText("qa-first");
    await expect(dialog.getByRole("listitem")).toHaveCount(4);
    await expect(apply).toBeInViewport();
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath(`repair-preview-${width}.png`) });
    await apply.click();
    await expect(dialog.getByRole("alert")).toContainText("다시 확인");
    await expect(dialog.getByLabel("학부모 새 비밀번호")).toHaveValue("qa-second");
    await preview.click();
    await apply.click();
    await expect(dialog.getByRole("alert")).toContainText("전체 정정을 취소했습니다. 발송 설정을 확인");
    await preview.click();
    await apply.click();
    await expect(dialog.getByRole("status")).toHaveText("정정 완료 2개 · 유지 2개");
    await expect(dialog).toContainText("알림톡 예약 1건 · 예약된 계정에만 알림톡을 보냅니다.");
    await expect(dialog.locator("input")).toHaveCount(0);
    const expected = { student_ids: [1002, 1003], student_password: "qa-first", parent_password: "qa-second" };
    expect(attempts.slice(1)).toEqual(["preview-2", "preview-3", "preview-4"].flatMap((token) => [
      expected, { ...expected, preview_token: token },
    ]));
    await dialog.getByRole("button", { name: "닫기", exact: true }).last().click();
    await expect(open).toHaveCount(0);
    await page.reload();
    await expect(firstStudent).toBeVisible({ timeout: 45_000 });
    await firstStudent.check();
    await page.getByRole("checkbox", { name: `${students[1].name} 선택` }).check();
    await open.click();
    await dialog.getByRole("checkbox", { name: "학생 계정" }).check();
    await expect(dialog.getByLabel("학생 새 비밀번호")).toHaveValue("");
    await dialog.getByLabel("학생 새 비밀번호").fill("qa-first");
    await dialog.getByLabel("학생 비밀번호 확인").fill("qa-first");
    await preview.click();
    await expect(dialog.getByRole("status")).toContainText("정정할 계정이 없습니다");
    await expect(dialog.getByRole("button", { name: /개 정정/ })).toHaveCount(0);
  });
}
