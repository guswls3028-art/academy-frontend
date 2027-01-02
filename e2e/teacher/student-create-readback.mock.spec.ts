import ExcelJS from "exceljs";
import type { AccountPasswordPolicy } from "@/shared/api/contracts/students";
import type { BrowserContext, Page, Route } from "@playwright/test";

import { expect, test } from "../fixtures/strictTest";
import { guideRecording } from "../helpers/guideRecording";
import { installPreviewOrigin } from "../helpers/jeongseongwonPreviewOrigin";
import {
  createLocalJwt,
  installLocalAuthApiStubs,
  installTenantOneInitScript,
} from "../helpers/localAuthApiStubs";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:5173").replace(/\/+$/, "");

if (process.env.GUIDE_MEDIA_CAPTURE === "1") {
  test("@guide-recording 학생 한 명 등록하기", async ({ page }, info) => {
    const recording = await guideRecording(page, info, { id: "register-student", title: "학생 한 명 등록하기", topics: ["admin/register-student"] });
    let created: Record<string, unknown> | null = null;
    await installTeacherStudentPage(page, (payload) => { created = payload; });
    await page.goto(`${BASE}/workspace/students`);
    const add = page.locator("[data-guide=students-add-btn]");
    await recording.screen("학생 등록 열기", "학생 메뉴에서 ‘학생 추가’를 누르고 ‘1명만 등록’을 선택합니다.", add);
    await add.click();
    await page.getByRole("button", { name: "1명만 등록", exact: true }).click();
    const form = page.getByRole("dialog", { name: "학생 등록", exact: true });
    await form.getByPlaceholder("이름", { exact: true }).fill("예시학생");
    await form.getByPlaceholder("0000").nth(0).fill("0000");
    await form.getByPlaceholder("0000").nth(1).fill("0001");
    await recording.screen("학생 정보 입력", "이름과 학부모 연락처 등 필수 정보를 입력하고 등록을 누릅니다.", form);
    await form.getByRole("button", { name: "등록", exact: true }).click();
    const confirmation = page.getByRole("alertdialog", { name: "학생 등록 최종 확인" });
    await confirmation.getByRole("group", { name: "학생 초기 비밀번호", exact: true }).getByRole("radio", { name: "랜덤 번호", exact: true }).check();
    await confirmation.getByRole("group", { name: "학부모 초기 비밀번호", exact: true }).getByRole("radio", { name: "랜덤 번호", exact: true }).check();
    await recording.screen("계정과 최종 정보 확인", "학생·학부모의 초기 비밀번호 방식을 각각 선택한 뒤 ‘확인하고 등록’을 누릅니다.", confirmation);
    await confirmation.getByRole("button", { name: "확인하고 등록", exact: true }).click();
    await expect.poll(() => created).not.toBeNull();
    await recording.screen("등록 결과 확인", "발급된 로그인 ID와 등록 완료 안내를 확인합니다. 수업 참여는 강의에서 별도로 등록합니다.", page.getByText(/로그인 ID: QA-STUDENT-101/));
    await page.reload();
    await recording.screen("명부에서 다시 확인", "학생 목록을 다시 열어 방금 등록한 학생이 남아 있는지 확인합니다.", page.getByText("예시학생", { exact: true }).first());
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

async function installTeacherStudentPage(
  page: Page | BrowserContext,
  onCreateStudent: (payload: Record<string, unknown>) => void,
  onPolicyUpdate?: (payload: Record<string, unknown>) => void,
  preview?: { origin: string; token: string; code: string },
  schoolMode = "middle_high",
  onEdit?: (payload: Record<string, unknown>) => void,
): Promise<void> {
  await installLocalAuthApiStubs(page, {
    ...(preview && { programTenantCode: preview.code, displayName: "정성원영어", webOrigin: preview.origin }),
    programFeatureFlags: { school_level_mode: schoolMode },
  });
  if (!preview) await installTenantOneInitScript(page);
  await page.addInitScript(({ access, code }) => {
    localStorage.setItem("access", access);
    localStorage.setItem("refresh", `${access}-refresh`);
    if (code) {
      localStorage.setItem("tenant_code", code);
      sessionStorage.setItem("tenantCode", code);
    }
  }, { access: preview?.token ?? localJwt(), code: preview?.code });

  const students: Array<Record<string, unknown>> = [];
  let policy: AccountPasswordPolicy = { student_mode: null, parent_mode: null, student_fixed_password: "", parent_fixed_password: "" };
  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
    if (
      path === "/core/program/"
      || path === "/core/me/"
      || path === "/token/refresh/"
      || path === "/results/admin/clinic-targets/"
    ) {
      return route.fallback();
    }
    const headers = preview ? {
      "access-control-allow-origin": preview.origin,
      "access-control-allow-methods": "GET, POST, PATCH, OPTIONS",
      "access-control-allow-headers": request.headers()["access-control-request-headers"] || "authorization,content-type,x-tenant-code",
    } : undefined;
    if (request.method() === "OPTIONS") return route.fulfill({ headers, status: 204, body: "" });
    if (path === "/students/account-password-settings/") {
      if (request.method() === "PATCH") {
        onPolicyUpdate?.(request.postDataJSON() as Record<string, unknown>);
        policy = { ...policy, ...request.postDataJSON() };
      }
      return route.fulfill({ headers, json: policy });
    }
    if (path === "/students/" && request.method() === "GET") {
      return route.fulfill({ headers, json: { count: students.length, results: students } });
    }
    if (path === "/students/101/" && request.method() === "PATCH" && onEdit) {
      const payload = request.postDataJSON() as Record<string, unknown>;
      onEdit(payload);
      students[0] = { ...students[0], ...payload };
      return route.fulfill({ headers, json: students[0] });
    }
    if (path === "/students/101/" && request.method() === "GET") return route.fulfill({ headers, json: students[0] });
    if (path === "/students/" && request.method() === "POST") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      onCreateStudent(payload);
      const student = { id: 101, ...payload, ps_number: payload.ps_number || "QA-STUDENT-101", is_managed: true };
      // A previous school's name can still exist after a profile update.
      students.push(onEdit ? { ...student, high_school: "이전고등학교" } : student);
      return route.fulfill({ headers, json: student });
    }
    return route.fulfill({ headers, json: { count: 0, results: [] } });
  });
}

test.use({ serviceWorkers: "block" });

test("교사 엑셀 가져오기는 학부모와 같은 번호의 학생을 최종 확인 전 표시한다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installTeacherStudentPage(page, () => { throw new Error("unexpected student creation"); });
  await page.goto(`${BASE}/workspace/mobile/students`, { waitUntil: "commit" });
  await expect(page.getByText("학생 관리", { exact: true })).toBeVisible({ timeout: 45_000 });
  await page.getByRole("button", { name: "더보기", exact: true }).click();
  const book = new ExcelJS.Workbook();
  book.addWorksheet("명단").addRows([
    ["이름", "학부모전화번호", "학생전화번호"],
    ["예비학생", "01077778888", "010-7777-8888"],
  ]);
  const uploadFile = async () => page.locator('input[type="file"][accept=".xlsx"]').setInputFiles({
    name: "명단.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(await book.xlsx.writeBuffer()),
  });
  await uploadFile();
  const review = page.getByRole("region", { name: "별도 아이디 대상 학생" });
  await expect(review.getByText("학부모 번호와 동일 1명")).toBeVisible();
  await expect(review.getByRole("listitem")).toHaveText("2행 예비학생");
  expect(await review.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const options = page.getByRole("group", { name: "기존 학생 정보" });
  await expect(options.getByRole("radio", { name: "유지" })).toBeChecked();
  await options.getByRole("radio", { name: "갱신" }).check();
  await page.getByRole("dialog", { name: "엑셀 가져오기" }).getByRole("button", { name: "닫기", exact: true }).click();
  await page.getByRole("button", { name: "더보기", exact: true }).click();
  await uploadFile();
  await expect(options.getByRole("radio", { name: "유지" })).toBeChecked();
  await options.getByRole("radio", { name: "갱신" }).check();
  expect(await options.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.route("**/students/bulk_create_from_excel/", route => route.fulfill({ status: 202, json: { job_id: "teacher-import" } }));
  await page.route("**/jobs/teacher-import/progress/", route => route.fulfill({ json: {
    job_id: "teacher-import", status: "DONE", result: { total: 1, created: 0, updated: [{ row: 2, name: "예비학생" }] },
  } }));
  await page.getByRole("button", { name: "업로드 시작" }).click();
  const confirmation = page.getByRole("alertdialog");
  await expect(confirmation.getByText("학부모 번호와 동일 1명")).toBeVisible();
  await expect(confirmation.getByText(/갱신 · 입력한 항목/)).toBeVisible();
  for (const name of ["학생 초기 비밀번호", "학부모 초기 비밀번호"]) {
    await confirmation.getByRole("group", { name, exact: true }).getByLabel("랜덤 번호", { exact: true }).check();
  }
  const upload = page.waitForRequest(req => req.method() === "POST" && req.url().includes("/students/bulk_create_from_excel/"));
  await confirmation.getByRole("button", { name: "등록 요청" }).click();
  expect((await upload).postDataBuffer()?.toString()).toContain('name="existing_student_mode"\r\n\r\nupdate\r\n');
  const result = page.getByRole("dialog", { name: "학생 등록 결과" });
  await expect(result.getByText("정보 갱신", { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.reload({ waitUntil: "commit" });
  await expect(result.getByRole("listitem").filter({ hasText: "예비학생" })).toContainText("갱신", { timeout: 30_000 });
});

for (const scenario of [
  { label: "정성원영어 학생 번호", jsw: true, noPhone: false, school: "고양중학교", level: "MIDDLE", grade: 3 },
  { label: "정성원영어 휴대폰 없음", jsw: true, noPhone: true, school: "중앙초등학교", level: "ELEMENTARY", grade: 6 },
  { label: "공용 학생·학부모 번호", jsw: false, noPhone: false, school: "고산초등학교", level: "ELEMENTARY", grade: 5 },
  { label: "중고등 학원 영재반", jsw: false, noPhone: false, school: "", level: "ELEMENTARY", grade: 2 },
] as const) {
  test(`390px ${scenario.label} · 긴 번호를 수정한 뒤 학교급과 연락처를 다시 읽는다`, async ({ page }) => {
    test.skip(!["127.0.0.1", "localhost"].includes(new URL(BASE).hostname), "로컬 합성 명부 전용");
    await page.setViewportSize({ width: 390, height: 844 });
    const code = "jeongseongwon-lab";
    const token = createLocalJwt(code);
    const preview = scenario.jsw
      ? { code, token, origin: await installPreviewOrigin(page, BASE, undefined, { token, role: "teacher" }) }
      : undefined;
    const submitted: Record<string, unknown>[] = [];
    const edits: Record<string, unknown>[] = [];
    await installTeacherStudentPage(page, (body) => submitted.push(body), undefined, preview,
      scenario.noPhone ? "elementary_middle" : "middle_high", body => edits.push(body));
    await page.goto(`${preview?.origin ?? BASE}/workspace/mobile/students`, { waitUntil: "commit" });
    await page.getByRole("button", { name: "추가", exact: true }).click({ timeout: 45_000 });
    const form = page.getByRole("dialog", { name: "학생 추가" });
    const submit = form.getByRole("button", { name: "등록", exact: true });
    const noPhone = form.getByRole("checkbox", { name: "학생 휴대폰 없음" });
    await expect(noPhone).toHaveCount(scenario.jsw ? 1 : 0);
    await form.getByPlaceholder("학생 이름").fill("연락처검증학생");
    if (scenario.noPhone) await noPhone.check();
    const personal = form.getByLabel(/^학생 전화 /);
    const guardian = form.getByLabel(/^학부모 전화/);
    if (!scenario.jsw) await guardian.fill("010-7000-1111");
    const contact = scenario.noPhone ? guardian : personal;
    await contact.fill("010-8000-22222");
    await expect(contact).toHaveValue("010-8000-22222");
    await expect(form.getByRole("status")).toContainText("전화번호가 너무 깁니다");
    await expect(submit).toBeDisabled();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await contact.fill("010-8000-222");
    await expect(submit).toBeDisabled();
    await contact.fill("010-8000-2222");
    await expect(submit).toBeEnabled();
    const school = form.getByLabel("학교", { exact: true });
    if (scenario.noPhone) {
      await school.fill("다른고등학교");
      await expect(submit).toBeDisabled();
      await expect(form.getByRole("status")).toContainText("학교급을 확인");
    }
    if (scenario.school) await school.fill(scenario.school);
    else await form.getByRole("combobox", { name: "학교급" }).selectOption("ELEMENTARY");
    await expect(form.getByRole("combobox", { name: "학교급" })).toHaveValue(scenario.level);
    const grade = form.getByLabel("학년", { exact: true });
    await grade.fill(scenario.level === "MIDDLE" ? "4" : "7");
    await expect(submit).toBeDisabled();
    await expect(form.getByRole("status")).toContainText("학년은");
    await grade.fill(String(scenario.grade));
    expect(await form.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    await submit.click();
    const review = page.getByRole("alertdialog", { name: "학생 등록 최종 확인" });
    const studentOptions = review.getByRole("group", { name: "학생 초기 비밀번호" });
    const parentOptions = review.getByRole("group", { name: "학부모 초기 비밀번호" });
    await studentOptions.getByRole("radio", { name: "랜덤 번호" }).check();
    const hasGuardian = scenario.noPhone || !scenario.jsw;
    if (hasGuardian) await parentOptions.getByRole("radio", { name: "전화번호 뒤 4자리" }).check();
    else await expect(parentOptions).toHaveCount(0);
    expect(submitted).toEqual([]);
    await review.getByRole("button", { name: "등록", exact: true }).click();
    await expect(form.getByText("등록 완료 · 계정 준비됨")).toBeVisible();
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({
      name: "연락처검증학생", no_phone: scenario.noPhone,
      parent_phone: scenario.noPhone ? "01080002222" : scenario.jsw ? "" : "01070001111",
      initial_password_mode: "random", school_type: scenario.level, grade: scenario.grade,
      elementary_school: scenario.level === "ELEMENTARY" ? scenario.school || null : null,
      middle_school: scenario.level === "MIDDLE" ? scenario.school : null,
      high_school: null,
    });
    if (scenario.noPhone) {
      expect(submitted[0]).not.toHaveProperty("phone");
      expect(submitted[0]).not.toHaveProperty("ps_number");
    } else {
      expect(submitted[0]).toMatchObject({ phone: "01080002222", ps_number: "01080002222" });
    }
    if (hasGuardian) expect(submitted[0].parent_initial_password_mode).toBe("phone_last4");
    else expect(submitted[0]).not.toHaveProperty("parent_initial_password_mode");
    await form.getByRole("button", { name: "확인하고 닫기" }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    const entry = page.getByText(`${scenario.grade}학년 · ${scenario.school || "초등"}`, { exact: true });
    await expect(entry).toBeVisible({ timeout: 45_000 });
    await expect(page.locator('a[href="tel:01080002222"]')).toHaveText(scenario.noPhone ? /^부 / : /^학 /);
    await entry.click();
    await expect(page.getByText(`${scenario.school || "초등"} · ${scenario.grade}학년`, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "편집", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "학생 정보 편집" });
    await expect(edit.getByRole("combobox", { name: "학교급" })).toHaveValue(scenario.level);
    if (scenario.jsw) await expect(edit.getByRole("checkbox", { name: "학생 휴대폰 없음" })).toBeChecked({ checked: scenario.noPhone });
    const nextGrade = scenario.noPhone ? "2" : "";
    await edit.getByLabel("학년", { exact: true }).fill(nextGrade);
    await edit.getByRole("button", { name: "저장", exact: true }).click();
    await expect(edit).toBeHidden();
    expect(edits).toHaveLength(1);
    expect(edits[0]).toMatchObject({ grade: nextGrade ? Number(nextGrade) : null, school_type: scenario.level });
    expect(edits[0]).not.toHaveProperty("high_school");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "편집", exact: true }).click({ timeout: 45_000 });
    await expect(edit.getByLabel("학년", { exact: true })).toHaveValue(nextGrade);
    expect(submitted).toHaveLength(1);
  });
}

test("1366px 선생님 PC 가이드에서 학생을 등록하고 목록을 다시 확인한다", async ({ page, context }, info) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const submissions: Record<string, unknown>[] = [];
  await installTeacherStudentPage(context, (payload) => submissions.push(payload));
  await page.goto(BASE + "/workspace/guide", { waitUntil: "commit" });
  const book = page.getByRole("region", { name: "그림으로 보는 사용 가이드" });
  const registration = book.getByRole("link", { name: "학생 메뉴 열기 (새 탭)" });
  await expect(registration).toHaveAttribute("href", "/workspace/students", { timeout: 45_000 });
  const [roster] = await Promise.all([page.waitForEvent("popup"), registration.click()]);
  await roster.setViewportSize({ width: 1366, height: 768 });
  await roster.locator('[data-guide="students-add-btn"]').click();
  await roster.getByRole("button", { name: "1명만 등록", exact: true }).click();
  const form = roster.getByRole("dialog", { name: "학생 등록", exact: true });
  await form.getByPlaceholder("이름", { exact: true }).fill("예시학생");
  await form.getByPlaceholder("0000").nth(0).fill("0000");
  await form.getByPlaceholder("0000").nth(1).fill("0001");
  await roster.screenshot({ path: info.outputPath("registration-form.jpg"), quality: 90, animations: "disabled" });
  await form.getByRole("button", { name: "등록", exact: true }).click();
  const review = roster.getByRole("alertdialog", { name: "학생 등록 최종 확인" });
  for (const name of ["학생 초기 비밀번호", "학부모 초기 비밀번호"]) {
    await review.getByRole("group", { name, exact: true }).getByRole("radio", { name: "랜덤 번호", exact: true }).check();
  }
  await review.getByRole("button", { name: "확인하고 등록", exact: true }).click();
  await expect(roster.getByText("학생 계정 등록·ID 확인 완료", { exact: true })).toBeVisible();
  await expect(roster.getByText(/로그인 ID: QA-STUDENT-101/)).toBeVisible();
  expect(submissions).toHaveLength(1);
  await roster.screenshot({ path: info.outputPath("registration-result.jpg"), quality: 90, animations: "disabled" });
  await roster.reload({ waitUntil: "domcontentloaded" });
  await expect(roster.getByText("예시학생", { exact: true }).first()).toBeVisible();
  await roster.close();
  await expect(book.getByRole("heading", { name: "학생 한 명 등록하기" })).toBeVisible();
  const [example] = await Promise.all([
    page.waitForEvent("popup"),
    book.getByRole("link", { name: "등록 완료 화면 보기 (새 탭)" }).click(),
  ]);
  await expect(example.locator("img")).toHaveJSProperty("naturalWidth", 2732);
  await example.close();
  await book.getByRole("button", { name: "다음 쪽 →" }).click();
  await expect(book.getByRole("link", { name: "강의 메뉴 열기 (새 탭)" })).toHaveAttribute("href", "/workspace/lectures");
});

for (const width of [390, 1366]) {
  test(`${width}px 학원 설정은 바꾼 역할만 저장하고 다른 역할 설정을 유지한다`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const patches: Array<Record<string, unknown>> = [];
    await installTeacherStudentPage(page, () => {}, (payload) => patches.push(payload));
    await page.goto(`${BASE}/workspace/settings/organization`, { waitUntil: "commit" });
    await expect(page.getByText("학생 · 학부모 초기 비밀번호 설정", { exact: true })).toBeVisible({ timeout: 45_000 });
    await page.getByText("학생 · 학부모 초기 비밀번호 설정", { exact: true }).click();
    const section = page.locator("details").filter({ hasText: "학생 · 학부모 초기 비밀번호 설정" });
    await expect(section.getByLabel("학생 초기 비밀번호 방식", { exact: true })).toHaveValue("");
    await expect(section.getByLabel("학부모 초기 비밀번호 방식", { exact: true })).toHaveValue("");
    await section.getByLabel("학부모 초기 비밀번호 방식", { exact: true }).selectOption("fixed");
    await section.getByLabel("학부모 공통 초기 비밀번호", { exact: true }).fill(" parent default ");
    await section.getByRole("button", { name: "초기 비밀번호 설정 저장", exact: true }).click();
    await expect(section.getByRole("status")).toContainText("신규 계정부터 적용");
    expect(patches).toEqual([{ parent_mode: "fixed", parent_fixed_password: " parent default " }]);
    await page.reload();
    await page.getByText("학생 · 학부모 초기 비밀번호 설정", { exact: true }).click();
    await expect(section.getByLabel("학부모 공통 초기 비밀번호", { exact: true })).toHaveValue(" parent default ");
    await section.getByLabel("학생 초기 비밀번호 방식", { exact: true }).selectOption("random");
    await section.getByRole("button", { name: "초기 비밀번호 설정 저장", exact: true }).click();
    await expect(section.getByRole("status")).toContainText("신규 계정부터 적용");
    expect(patches[1]).toEqual({ student_mode: "random" });
    await page.reload();
    await page.getByText("학생 · 학부모 초기 비밀번호 설정", { exact: true }).click();
    await expect(section.getByLabel("학생 초기 비밀번호 방식", { exact: true })).toHaveValue("random");
    await expect(section.getByLabel("학부모 공통 초기 비밀번호", { exact: true })).toHaveValue(" parent default ");
    expect(await section.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath(`organization-password-policy-${width}.png`), fullPage: true });
  });
}

for (const width of [390, 1366]) {
  test(`${width}px 가입 승인은 학생·학부모가 선택한 비밀번호를 다시 지정하지 않는다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await installTeacherStudentPage(page, () => {});
    let approved = false;
    const bodies: Array<Record<string, unknown>> = [];
    await page.route("**/api/v1/students/registration_requests/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/settings/")) return route.fulfill({ json: { auto_approve: false } });
      if (path.endsWith("/101/approve/")) {
        bodies.push(route.request().postDataJSON() as Record<string, unknown>);
        approved = true;
        return route.fulfill({ json: { id: 101, name: "선택보존학생", ps_number: "chosen-login" } });
      }
      return route.fulfill({ json: { count: approved ? 0 : 1, results: approved ? [] : [{ id: 101, name: "선택보존학생", status: "pending", phone: "01070002222", parent_phone: "01070001111", parent_password_selected: true, school_type: "HIGH", high_school: "테스트고", grade: 1, created_at: "2026-10-02T00:00:00Z" }] } });
    });
    await page.goto(`${BASE}/workspace/students/requests`, { waitUntil: "commit" });
    await expect(page.getByRole("button", { name: "승인", exact: true })).toBeVisible({ timeout: 45_000 });
    await page.getByRole("button", { name: "승인", exact: true }).click();
    const confirmation = page.getByRole("alertdialog", { name: "가입 승인 최종 확인" });
    await expect(confirmation.getByRole("radio")).toHaveCount(0);
    await expect(confirmation.getByText("학부모의 가입 신청 비밀번호 선택도 유지합니다.")).toBeVisible();
    expect(bodies).toEqual([]);
    expect(await confirmation.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    await confirmation.getByRole("button", { name: "승인", exact: true }).click();
    await expect.poll(() => bodies).toEqual([{}]);
    await expect(page.getByText("대기 중인 가입 신청이 없습니다")).toBeVisible();
    await page.reload();
    await expect(page.getByText("대기 중인 가입 신청이 없습니다")).toBeVisible({ timeout: 45_000 });
  });
}

for (const width of [390, 1366]) {
test(`${width}px 선생님 등록은 학생·학부모 비밀번호와 로그인 ID를 유지한다`, { tag: "@dialog-journey" }, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 560 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  let createPayload: Record<string, unknown> | null = null;
  await installTeacherStudentPage(page, (payload) => {
    createPayload = payload;
  });

  await page.goto(`${BASE}/workspace/mobile/students`, { waitUntil: "commit" });
  await expect(page.getByText("학생 관리", { exact: true })).toBeVisible({ timeout: 45_000 });
  await page.getByRole("button", { name: "추가", exact: true }).click();

  const sheet = page.getByRole("dialog", { name: "학생 추가" });
  await expect(sheet).toBeVisible();
  const submitBox = await sheet.getByRole("button", { name: "등록", exact: true }).boundingBox();
  expect(submitBox).not.toBeNull();
  expect(submitBox!.y + submitBox!.height).toBeLessThanOrEqual(560);
  await sheet.getByPlaceholder("학생 이름").fill("즉시검수 학생");
  await page.keyboard.press("Escape");
  const discard = page.getByRole("alertdialog", { name: "작성 중인 내용이 있습니다" });
  await expect(discard.getByRole("button", { name: "계속 작성", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(discard).toHaveCount(0);
  await expect(sheet.getByPlaceholder("학생 이름")).toHaveValue("즉시검수 학생");
  await sheet.getByPlaceholder("010-").nth(0).fill("01080001111");
  await sheet.getByPlaceholder("010-").nth(1).fill("01070001111");
  await sheet.getByRole("button", { name: "등록", exact: true }).click();
  let confirmation = page.getByRole("alertdialog", { name: "학생 등록 최종 확인" });
  await expect(confirmation.getByRole("radio", { checked: true })).toHaveCount(0);
  await confirmation.getByRole("button", { name: "등록", exact: true }).click();
  await expect(confirmation.getByRole("alert").first()).toContainText("방식을 선택");
  expect(createPayload).toBeNull();
  await page.keyboard.press("Escape");
  await expect(confirmation).not.toBeVisible();
  await expect(sheet.getByPlaceholder("학생 이름")).toHaveValue("즉시검수 학생");
  await sheet.getByRole("button", { name: "등록", exact: true }).click();
  confirmation = page.getByRole("alertdialog", { name: "학생 등록 최종 확인" });
  await expect(confirmation.getByRole("radio", { checked: true })).toHaveCount(0);
  await confirmation.getByRole("group", { name: "학생 초기 비밀번호", exact: true }).getByRole("radio", { name: "직접 입력", exact: true }).check();
  await confirmation.getByRole("group", { name: "학부모 초기 비밀번호", exact: true }).getByRole("radio", { name: "직접 입력", exact: true }).check();
  await confirmation.getByLabel("학생 직접 입력 비밀번호", { exact: true }).fill("teacher-selected-password");
  await confirmation.getByLabel("학생 비밀번호 확인", { exact: true }).fill("teacher-selected-password");
  await confirmation.getByLabel("학부모 직접 입력 비밀번호", { exact: true }).fill(" parent chosen password ");
  await confirmation.getByLabel("학부모 비밀번호 확인", { exact: true }).fill(" parent chosen password ");
  await confirmation.getByRole("button", { name: "비밀번호 보기", exact: true }).click();
  await expect(confirmation.getByLabel("학부모 직접 입력 비밀번호", { exact: true })).toHaveAttribute("type", "text");
  await page.screenshot({ path: testInfo.outputPath(`student-passwords-${width}.png`), fullPage: true });
  expect(await confirmation.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await confirmation.getByRole("button", { name: "등록", exact: true }).click();

  await expect.poll(() => createPayload).not.toBeNull();
  expect(createPayload).toMatchObject({
    phone: "01080001111",
    ps_number: "01080001111",
    initial_password_mode: "fixed",
    parent_initial_password_mode: "fixed",
    initial_password: "teacher-selected-password",
    parent_initial_password: " parent chosen password ",
  });
  await expect(sheet.getByText("등록 완료 · 계정 준비됨", { exact: true })).toBeVisible();
  await expect(sheet.getByText("01080001111", { exact: true })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "학생 화면 바로 검수" })).toBeVisible();
  expect(await sheet.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
});

}

for (const width of [390, 1100, 1366]) {
  test(`${width}px 관리자 기본 비밀번호 설정은 저장·새로고침·단건 등록에서 유지된다`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 768 });
    let created: Record<string, unknown> | null = null;
    const policyRequests: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.endsWith("/students/account-password-settings/")) {
        policyRequests.push(request.method());
      }
    });
    await installTeacherStudentPage(page, (payload) => { created = payload; });
    await page.goto(`${BASE}/workspace/students`, { waitUntil: "commit" });
    const title = "학생 · 학부모 초기 비밀번호 설정";
    const section = page.locator("details").filter({ hasText: title });
    const addStudent = page.locator("[data-guide=students-add-btn]");
    await expect(addStudent).toBeVisible({ timeout: 45_000 });
    await expect(page.locator("[data-guide=students-search]")).toBeInViewport();
    await expect(addStudent).toBeInViewport();
    await expect(page.getByText(title, { exact: true })).not.toBeVisible();
    await expect(section).toHaveCount(0);
    await testInfo.attach(`student-home-${width}`, {
      body: await page.screenshot({ animations: "disabled" }), contentType: "image/png",
    });
    await page.getByRole("button", { name: "학생 관리 도움말", exact: true }).click();
    const guide = page.getByRole("dialog", { name: "학생 관리 안내", exact: true });
    const link = guide.getByRole("link", { name: title, exact: true });
    await expect(guide).toBeInViewport({ ratio: 0.99 });
    await expect(link).toBeInViewport({ ratio: 0.99 });
    await expect(link).toHaveAttribute("href", "/workspace/settings/organization#initial-password");
    await expect(guide.getByRole("article")).toContainText("학생 등록과 계정 안내");
    // Wait for the opening transition so an actionability retry cannot scroll the settings link out of view.
    await expect.poll(() => guide.evaluate((el) => el.getAnimations().every((a) => a.playState === "finished"))).toBe(true);
    await guide.getByRole("button", { name: "엑셀 등록", exact: true }).click();
    await expect(guide.getByRole("article")).toContainText("엑셀 등록과 학생 명부 정리");
    await expect(link).toBeInViewport({ ratio: 0.99 });
    await testInfo.attach(`student-password-guide-${width}`, {
      body: await page.screenshot({ animations: "disabled" }), contentType: "image/png",
    });
    expect(policyRequests).toEqual([]);
    await link.click();
    await expect(page).toHaveURL(/\/workspace\/settings\/organization#initial-password$/);
    const summary = section.getByText(title, { exact: true });
    const password = section.getByLabel("학생 공통 초기 비밀번호", { exact: true });
    const parentMode = section.getByLabel("학부모 초기 비밀번호 방식", { exact: true });
    const save = section.getByRole("button", { name: "초기 비밀번호 설정 저장", exact: true });
    await expect(summary).toBeVisible({ timeout: 45_000 });
    await expect(summary).toBeInViewport();
    await expect(section).toHaveJSProperty("open", true);
    await expect(parentMode).toBeInViewport();
    await testInfo.attach(`student-password-settings-${width}`, {
      body: await page.screenshot({ animations: "disabled" }), contentType: "image/png",
    });
    await section.getByLabel("학생 초기 비밀번호 방식", { exact: true }).selectOption("fixed");
    await password.fill("first value");
    await parentMode.selectOption("random");
    await save.click();
    await expect(section.getByRole("status")).toContainText("신규 계정부터 적용");
    await password.fill("123");
    await expect(section.getByRole("status")).toHaveCount(0);
    await save.click();
    await expect(section.getByRole("alert")).toContainText("4자 이상");
    await expect(section.getByRole("status")).toHaveCount(0);
    await expect(password).toHaveValue("123");
    await expect(parentMode).toHaveValue("random");
    expect(policyRequests.filter((method) => method === "PATCH")).toHaveLength(1);
    await password.fill(" student common ");
    await expect(section.getByRole("alert")).toHaveCount(0);
    await save.click();
    await expect(section.getByRole("status")).toContainText("신규 계정부터 적용");
    expect(policyRequests.filter((method) => method === "PATCH")).toHaveLength(2);
    await expect(section.getByRole("alert")).toHaveCount(0);
    await parentMode.selectOption("phone_last4");
    await expect(section.getByRole("status")).toHaveCount(0);
    await page.reload();
    await expect(summary).toBeVisible({ timeout: 45_000 });
    await expect(section).toHaveJSProperty("open", true);
    await expect(password).toHaveValue(" student common ");
    await expect(parentMode).toHaveValue("random");
    await page.screenshot({ path: testInfo.outputPath(`password-policy-${width}.png`), fullPage: true });
    if (width === 1100) await page.goBack();
    else await page.getByRole("link", { name: "학생 관리로 돌아가기", exact: true }).click();
    await expect(page).toHaveURL(/\/workspace\/students\/home$/);
    await addStudent.click();
    await page.getByRole("button", { name: "1명만 등록", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "학생 등록", exact: true });
    await expect(dialog.getByText(/마지막 확인창/)).toBeVisible();
    await dialog.getByPlaceholder("이름", { exact: true }).fill("기본설정 학생");
    await dialog.getByPlaceholder("0000").nth(0).fill("7000");
    await dialog.getByPlaceholder("0000").nth(1).fill("1111");
    await page.screenshot({ path: testInfo.outputPath(`admin-passwords-${width}.png`), fullPage: true });
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await dialog.getByRole("button", { name: "등록", exact: true }).click();
    const confirmation = page.getByRole("alertdialog", { name: "학생 등록 최종 확인" });
    await expect(confirmation.getByRole("radio", { checked: true })).toHaveCount(0);
    const student = confirmation.getByRole("group", { name: "학생 초기 비밀번호", exact: true });
    await expect(student.getByText("학원 기본 설정: 직접 입력", { exact: true })).toBeVisible();
    await expect(student.getByRole("radio", { name: "전화번호 뒤 4자리", exact: true })).toBeDisabled();
    await student.getByRole("radio", { name: "직접 입력", exact: true }).check();
    await expect(confirmation.getByLabel("학생 직접 입력 비밀번호", { exact: true })).toHaveValue(" student common ");
    const repeat = confirmation.getByLabel("학생 비밀번호 확인", { exact: true });
    await expect(repeat).toHaveValue("");
    await repeat.fill("student common");
    await confirmation.getByRole("group", { name: "학부모 초기 비밀번호", exact: true }).getByRole("radio", { name: "랜덤 번호", exact: true }).check();
    await page.screenshot({ path: testInfo.outputPath(`final-choice-${width}.png`), fullPage: true });
    await confirmation.getByRole("button", { name: "확인하고 등록", exact: true }).click();
    await expect(student.getByRole("alert")).toContainText("비밀번호가 일치하지 않습니다");
    await expect(repeat).toBeFocused();
    expect(created).toBeNull();
    await repeat.fill(" student common ");
    await expect(student.getByRole("alert")).toHaveCount(0);
    await confirmation.getByRole("button", { name: "확인하고 등록", exact: true }).click();
    await expect.poll(() => created).not.toBeNull();
    expect(created).toMatchObject({ initial_password_mode: "fixed", initial_password: " student common ", parent_initial_password_mode: "random" });
    expect(created).not.toHaveProperty("parent_initial_password");
    await expect(page.getByText(/로그인 ID: QA-STUDENT-101/)).toBeVisible();
    await page.reload();
    await expect(page.getByText("기본설정 학생", { exact: true }).first()).toBeVisible();
  });
}

for (const width of [390, 1366]) {
  for (const mode of ["phone_last4", "random"] as const) {
    test(`${width}px 등록 최종 선택 ${mode}는 실제 요청까지 유지된다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      let payload: Record<string, unknown> | null = null;
      await installTeacherStudentPage(page, (value) => { payload = value; });
      await page.goto(`${BASE}/workspace/mobile/students`, { waitUntil: "commit" });
      await page.getByRole("button", { name: "추가", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: "학생 추가" });
      await sheet.getByPlaceholder("학생 이름").fill("방식선택 학생");
      if (mode === "phone_last4") await sheet.getByPlaceholder("010-").nth(0).fill("01080001234");
      await sheet.getByPlaceholder("010-").nth(1).fill("01070005678");
      await sheet.getByRole("button", { name: "등록", exact: true }).click();
      const confirmation = page.getByRole("alertdialog", { name: "학생 등록 최종 확인" });
      await expect(confirmation.getByRole("radio", { checked: true })).toHaveCount(0);
      const student = confirmation.getByRole("group", { name: "학생 초기 비밀번호", exact: true });
      if (mode === "random") {
        await expect(student.getByRole("radio", { name: "전화번호 뒤 4자리", exact: true })).toBeDisabled();
        await expect(student.getByText(/본인 전화번호가 없어/)).toBeVisible();
      }
      const method = mode === "phone_last4" ? "전화번호 뒤 4자리" : "랜덤 번호";
      await student.getByRole("radio", { name: method, exact: true }).check();
      await confirmation.getByRole("group", { name: "학부모 초기 비밀번호", exact: true }).getByRole("radio", { name: method, exact: true }).check();
      await confirmation.getByRole("button", { name: "등록", exact: true }).click();
      await expect.poll(() => payload).not.toBeNull();
      expect(payload).toMatchObject({ initial_password_mode: mode, parent_initial_password_mode: mode });
      expect(payload).not.toHaveProperty("initial_password");
      expect(payload).not.toHaveProperty("parent_initial_password");
      await expect(sheet.getByText("등록 완료 · 계정 준비됨", { exact: true })).toBeVisible();
    });
  }
}
