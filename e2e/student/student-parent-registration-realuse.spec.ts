/** Eight required candidate-only journeys; never retarget legacy production suites. */
import { createHash } from "node:crypto";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, test } from "../fixtures/strictTest";
import { acknowledgeInitialAccountPromptsIfVisible } from "../helpers/firstLoginGuide";
import { attachStrictBrowserGuards } from "../helpers/strictBrowser";
import { gotoAndSettle } from "../helpers/wait";
import {
  assertNoHorizontalOverflow, cleanupQaFamily, expectApi,
  installQaStudentParentBoundary, loginAdmin, loginApi, loginThroughUi, submitQaLoginForm,
  QA_ADMIN_PASSWORD, QA_ADMIN_USER, QA_BASE, QA_TENANT, reloadStudentApp,
  type QaFamily, type QaStudent,
} from "../helpers/qaStudentParentScenario";

test.setTimeout(480_000);
test.use({ serviceWorkers: "block", screenshot: "off", trace: "off", video: "off" });
test.describe.configure({ mode: "serial" });

type Kind = "fixed" | "phone_last4" | "random";
type Policy = { student_mode: Kind | null; parent_mode: Kind | null; student_fixed_password: string; parent_fixed_password: string };
const policyPath = "/students/account-password-settings/";
const digest = createHash("sha256").update(QA_TENANT).digest("hex");
const prefix = `qa-account-registration-${digest.slice(0, 12)}-`;
const direct = " synthetic initial 42 ";
let admin = "";
let cleanupAuthorized = false;
let families: QaFamily[] = [];
let boundary: { assertClean: () => void };
let guards: ReturnType<typeof attachStrictBrowserGuards>;

function fixture(key: string, parentPhone?: string) {
  // Student cleanup preserves Parent accounts. The account suite also uses
  // "signup-auto", so an unscoped seed would reuse its existing Parent password.
  const hash = createHash("sha256").update(`${QA_TENANT}:registration-password:${key}`).digest("hex");
  const digits = (offset: number) => String(Number.parseInt(hash.slice(offset, offset + 8), 16) % 100_000_000).padStart(8, "0");
  // Keep the ownership prefix, distinct cases, and the real 50-character name limit.
  const nameSuffix = key.length <= 50 - prefix.length ? key : hash.slice(0, 50 - prefix.length);
  return { key, name: `${prefix}${nameSuffix}`, username: `qa-account-${hash.slice(0, 12)}`,
    phone: `010${digits(0)}`, parentPhone: parentPhone ?? `010${digits(8)}` };
}

async function staffLogin(page: Page) {
  await gotoAndSettle(page, `${QA_BASE}/login/${QA_TENANT}`);
  await page.getByTestId("login-username").fill(QA_ADMIN_USER);
  await page.getByTestId("login-password").fill(QA_ADMIN_PASSWORD);
  const response = await submitQaLoginForm(page);
  expect(response.status(), `POST /api/v1/token/ returned ${response.status()}: synthetic staff UI login`).toBe(200);
  await expect(page).toHaveURL(/\/workspace(?:\/|$)/, { timeout: 45_000 });
  await acknowledgeInitialAccountPromptsIfVisible(page);
}

async function openRegistration(page: Page, row: ReturnType<typeof fixture>, withPhone = true, loginId = withPhone ? "" : row.username) {
  await gotoAndSettle(page, `${QA_BASE}/workspace/students/home`);
  await page.getByRole("button", { name: "학생 추가", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "학생 등록" });
  await dialog.getByText("1명만 등록", { exact: true }).click();
  await dialog.getByPlaceholder("이름", { exact: true }).fill(row.name);
  await dialog.getByLabel("학부모 전화 앞 4자리").fill(row.parentPhone.slice(3));
  if (withPhone) await dialog.getByLabel("학생 전화 앞 4자리").fill(row.phone.slice(3));
  if (loginId) await dialog.getByRole("textbox", { name: "로그인 아이디 (선택)" }).fill(loginId);
  if (row.key === "fixed") {
    await dialog.getByRole("combobox", { name: "학년", exact: true }).selectOption("2");
    await dialog.getByRole("textbox", { name: "학교명", exact: true }).fill("검수중");
    const level = dialog.getByRole("combobox", { name: "학교급", exact: true });
    await expect(level).toHaveValue("MIDDLE");
    await level.selectOption("HIGH");
    await expect(level).toHaveAttribute("aria-invalid", "true");
    await dialog.getByRole("button", { name: "중등으로 맞추기" }).click();
    await expect(dialog.getByRole("combobox", { name: "학교급", exact: true })).toHaveValue("MIDDLE");
    await expect(dialog.getByRole("combobox", { name: "학년", exact: true })).toHaveValue("2");
  } else if (row.key === "no-phone") {
    await dialog.getByRole("combobox", { name: "학교급", exact: true }).selectOption("ELEMENTARY");
    await dialog.getByRole("combobox", { name: "학년", exact: true }).selectOption("6");
    const school = dialog.getByRole("textbox", { name: "학교명", exact: true });
    await school.fill("고");
    await school.fill("고운초");
    await expect(dialog.getByRole("combobox", { name: "학년", exact: true })).toHaveValue("6");
    await school.clear();
    await expect(school).toHaveValue("");
  }
  await dialog.getByRole("button", { name: "등록", exact: true }).click();
  const confirmation = page.getByRole("alertdialog", { name: "학생 등록 최종 확인" });
  await expect(confirmation).toBeVisible();
  await expect(confirmation.locator('input[type="radio"]:checked')).toHaveCount(0);
  await assertNoHorizontalOverflow(page);
  expect(await confirmation.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  return confirmation;
}

async function choose(confirmation: Locator, role: "학생" | "학부모", kind: Kind, password = direct, publicSignup = false) {
  const label = { fixed: "직접 입력", phone_last4: "전화번호 뒤 4자리", random: "랜덤 번호" }[kind];
  await confirmation.getByRole("group", { name: `${role} 초기 비밀번호`, exact: true }).getByLabel(label, { exact: true }).check();
  if (kind === "fixed") {
    await confirmation.getByLabel(`${role} 직접 입력 비밀번호`, { exact: true }).fill(password);
    if (!publicSignup) await confirmation.getByLabel(`${role} 비밀번호 확인`, { exact: true }).fill(password);
  }
}

async function saveRegistration(page: Page, confirmation: Locator, row: ReturnType<typeof fixture>, kind: Kind, withPhone = true, parentPassword?: string) {
  const submitted = page.waitForResponse((r) => r.request().method() === "POST" && /\/api\/v1\/students\/$/.test(r.url()));
  await confirmation.getByRole("button", { name: "확인하고 등록", exact: true }).click();
  const response = await submitted;
  expect(response.status(), "synthetic registration status").toBe(201);
  const student = await response.json() as QaStudent;
  families.push({ scenarioKey: row.key, parentPhone: row.parentPhone,
    parentPassword: parentPassword ?? (kind === "random" ? "" : kind === "phone_last4" ? row.parentPhone.slice(-4) : direct),
    students: [{ ...student, password: kind === "random" ? "" : kind === "phone_last4" ? row.phone.slice(-4) : direct }] });
  expect(student.name).toBe(row.name);
  if (withPhone && row.phone === row.parentPhone) {
    expect(student.phone).toBeFalsy();
    expect(student.ps_number).toBeTruthy();
    expect(student.ps_number).not.toBe(row.parentPhone);
  } else {
    expect(student.ps_number === (withPhone ? row.phone : row.username)).toBe(true);
  }
  await expect(page.getByText("학생 계정 등록·ID 확인 완료", { exact: true })).toBeVisible();
  await expect(confirmation).not.toBeVisible();
  // The local account probe performs a synchronous SSM document check on the
  // same server that issues the page grant. Let the protected screen reopen first.
  const [grant] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && r.url() === `${QA_BASE}/__app-session`),
    page.reload({ waitUntil: "domcontentloaded" }),
  ]);
  expect(grant.status(), "staff session after registration").toBe(200);
  await expect(page.locator('[data-guide="students-add-btn"]')).toBeVisible();
  return families.at(-1)!;
}

async function proveFamily(page: Page, request: APIRequestContext, family: QaFamily, width = 390) {
  if (family.scenarioKey === "no-phone") {
    const saved = await expectApi<{ school_type: string; elementary_school: string | null; grade: number }>(
      request, "GET", `/students/${family.students[0].id}/`, admin,
    );
    expect(saved.school_type).toBe("ELEMENTARY");
    expect(saved.elementary_school).toBeFalsy();
    expect(saved.grade).toBe(6);
  }
  for (const role of ["student", "parent"] as const) {
    const student = family.students[0];
    const username = role === "student" ? student.ps_number : family.parentPhone;
    const password = role === "student" ? student.password : family.parentPassword;
    expect(Boolean(password), "UI login requires a known assigned credential; random values stay inside the candidate probe").toBe(true);
    const tokens = await loginApi(request, username, password);
    const me = await expectApi<{ tenantRole: string }>(request, "GET", "/core/me/", tokens.access);
    expect(me.tenantRole).toBe(role);
    const context = await page.context().browser()!.newContext({ viewport: { width, height: 900 }, serviceWorkers: "block" });
    const rolePage = await context.newPage();
    const roleBoundary = await installQaStudentParentBoundary(rolePage, request);
    const roleGuards = attachStrictBrowserGuards(rolePage);
    try {
      await loginThroughUi(rolePage, username, password);
      if (role === "parent" && family.scenarioKey === "existing-parent-second") {
        await rolePage.getByRole("tablist", { name: "자녀 선택" }).getByRole("tab", { name: student.name, exact: true }).click();
      }
      await gotoAndSettle(rolePage, `${QA_BASE}/student/profile`);
      await expect(rolePage.getByText(student.name, { exact: true }).first()).toBeVisible();
      await reloadStudentApp(rolePage);
      await expect(rolePage.getByText(student.name, { exact: true }).first()).toBeVisible();
      await assertNoHorizontalOverflow(rolePage);
      roleBoundary.assertClean(); roleGuards.assertZeroDefects();
    } finally { await context.close(); }
  }
}

async function probe(studentId: number, mode: "verify" | "snapshot" | "compare", kind: Kind) {
  // Node-side, capability-authenticated localhost control; no production API or raw credentials.
  expect(QA_BASE).toBe("http://localhost:4173");
  const capability = process.env.E2E_ACCOUNT_PROBE_CAPABILITY;
  expect(Boolean(capability && /^[a-f0-9]{64}$/.test(capability)), "required candidate account probe capability").toBe(true);
  const response = await fetch(`${QA_BASE}/__qa__/account-registration`, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(240_000),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${capability}` },
    body: JSON.stringify({ studentId, mode, kind }),
  });
  expect(response.status, "required candidate account probe status").toBe(200);
  const result = await response.json() as Record<string, unknown>;
  expect(result).toMatchObject({ schema: "account-registration-development/v1", mode, kind,
    credentials_valid: true, token_me_valid: true, role_count: 2, business_mutations: 0 });
  if (kind === "random") expect(result.random_format_valid).toBe(true);
  if (mode === "compare") expect(result).toMatchObject({ parent_hash_preserved: true, snapshot_count: 0 });
}

test.beforeEach(async ({ page, request }) => {
  cleanupAuthorized = false;
  families = [];
  boundary = await installQaStudentParentBoundary(page, request);
  guards = attachStrictBrowserGuards(page);
  admin = (await loginAdmin(request)).access;
  cleanupAuthorized = true;
  await staffLogin(page);
});

test.afterEach(async ({ request }) => {
  // A rejected runtime or failed admin login must never issue cleanup requests.
  if (!cleanupAuthorized) return;
  try {
    // The exact disposable prefix also catches a persisted POST whose browser response failed.
    const listing = await expectApi<{ results: QaStudent[] }>(request, "GET", `/students/?search=${prefix}&page_size=100`, admin);
    const own = [...new Map([...families.flatMap((family) => family.students), ...listing.results.filter((student) => student.name.startsWith(prefix))].map((student) => [student.id, student])).values()];
    if (own.length) await cleanupQaFamily(request, admin, { scenarioKey: "registration-cleanup", parentPhone: "", parentPassword: "", students: own });
    const remaining = await expectApi<{ results: QaStudent[] }>(request, "GET", `/students/?search=${prefix}&page_size=100`, admin);
    expect(remaining.results.filter((student) => student.name.startsWith(prefix))).toHaveLength(0);
  } finally { boundary.assertClean(); guards.assertZeroDefects(); }
});

test("SSOT: role-only setting PATCH persists and does not preselect registration", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const before = await expectApi<Policy>(request, "GET", policyPath, admin);
  await gotoAndSettle(page, `${QA_BASE}/workspace/students/home`);
  await expect(page.getByRole("button", { name: "학생 추가", exact: true })).toBeVisible();
  const title = "학생 · 학부모 초기 비밀번호 설정";
  await expect(page.getByText(title, { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "학생 관리 도움말", exact: true }).click();
  const guide = page.getByRole("dialog", { name: "학생 관리 안내" });
  await expect(guide).toBeInViewport({ ratio: 0.99 });
  await guide.getByRole("link", { name: title }).click();
  await expect(page).toHaveURL(`${QA_BASE}/workspace/settings/organization#initial-password`);
  await expect(page.getByLabel("학생 초기 비밀번호 방식", { exact: true })).toBeVisible();
  await page.getByLabel("학생 초기 비밀번호 방식", { exact: true }).selectOption("fixed");
  await page.getByLabel("학생 공통 초기 비밀번호", { exact: true }).fill(direct);
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().endsWith(policyPath));
  await page.getByRole("button", { name: "초기 비밀번호 설정 저장", exact: true }).click();
  const first = await saved;
  expect(first.status()).toBe(200);
  expect(Object.keys(first.request().postDataJSON()).sort()).toEqual(["student_fixed_password", "student_mode"]);
  const studentSaved = await expectApi<Policy>(request, "GET", policyPath, admin);
  expect(studentSaved.parent_mode).toBe(before.parent_mode);
  expect(studentSaved.parent_fixed_password === before.parent_fixed_password).toBe(true);
  await page.getByLabel("학부모 초기 비밀번호 방식", { exact: true }).selectOption("phone_last4");
  const parentSaved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().endsWith(policyPath));
  await page.getByRole("button", { name: "초기 비밀번호 설정 저장", exact: true }).click();
  const second = await parentSaved;
  expect(second.status()).toBe(200);
  expect(Object.keys(second.request().postDataJSON())).toEqual(["parent_mode"]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByLabel("학부모 초기 비밀번호 방식", { exact: true })).toBeVisible();
  await expect(page.getByLabel("학생 초기 비밀번호 방식", { exact: true })).toHaveValue("fixed");
  await expect(page.getByLabel("학부모 초기 비밀번호 방식", { exact: true })).toHaveValue("phone_last4");
  expect((await expectApi<Policy>(request, "GET", policyPath, admin)).student_fixed_password === direct).toBe(true);
  const confirmation = await openRegistration(page, fixture("settings"));
  await expect(confirmation.getByText("학원 기본 설정: 직접 입력", { exact: true })).toBeVisible();
  await expect(confirmation.getByText("학원 기본 설정: 전화번호 뒤 4자리", { exact: true })).toBeVisible();
  await expect(confirmation.getByRole("radio", { checked: true })).toHaveCount(0);
  await confirmation.getByRole("button", { name: "다시 확인", exact: true }).click();
});

test("direct: exact initial values work for Student and Parent after save and reload", async ({ page, request }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  const row = fixture("fixed");
  const formattedId = `010-${row.phone.slice(3, 7)}-${row.phone.slice(7)}`;
  const family = await test.step("first-lesson/student-register-ui", async () => {
    const confirmation = await openRegistration(page, row, true, formattedId);
    await expect(confirmation.getByText("검수중 · 중등 · 2학년", { exact: true })).toBeVisible();
    await expect(confirmation.getByText(row.phone, { exact: true })).toBeVisible();
    await choose(confirmation, "학생", "fixed"); await choose(confirmation, "학부모", "fixed");
    return saveRegistration(page, confirmation, row, "fixed");
  });
  const saved = await expectApi<{ school_type: string; middle_school: string; grade: number }>(
    request, "GET", `/students/${family.students[0].id}/`, admin,
  );
  expect(saved.school_type).toBe("MIDDLE");
  expect(saved.middle_school).toBe("검수중");
  expect(saved.grade).toBe(2);
  await proveFamily(page, request, family, 1366);
});

test("own phone: Student and Parent use their respective different last four digits", async ({ page, request }) => {
  const row = fixture("phone");
  expect(row.phone.slice(-4) === row.parentPhone.slice(-4)).toBe(false);
  const confirmation = await openRegistration(page, row);
  await choose(confirmation, "학생", "phone_last4"); await choose(confirmation, "학부모", "phone_last4");
  const family = await saveRegistration(page, confirmation, row, "phone_last4");
  await proveFamily(page, request, family);
  await probe(family.students[0].id, "verify", "phone_last4");
});

test("random: both generated six-digit credentials authenticate without resetting them", async ({ page, request }) => {
  const row = fixture("random");
  row.phone = row.parentPhone;
  const confirmation = await openRegistration(page, row);
  await expect(confirmation.getByText("자동 부여", { exact: true })).toBeVisible();
  await expect(confirmation.getByRole("group", { name: "학생 초기 비밀번호", exact: true }).getByLabel("전화번호 뒤 4자리")).toBeDisabled();
  await choose(confirmation, "학생", "random"); await choose(confirmation, "학부모", "random");
  const family = await saveRegistration(page, confirmation, row, "random");
  const stored = await expectApi<QaStudent>(request, "GET", `/students/${family.students[0].id}/`, admin);
  expect(stored.name).toBe(row.name);
  expect(stored.phone).toBeFalsy();
  expect(stored.ps_number).toBe(family.students[0].ps_number);
  await probe(stored.id, "verify", "random");
});

test("no phone: mandatory selection and short-input failures recover to a successful registration", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  let posts = 0;
  page.on("request", (r) => { if (r.method() === "POST" && /\/api\/v1\/students\/$/.test(r.url())) posts += 1; });
  const row = fixture("no-phone");
  let confirmation = await openRegistration(page, row, false);
  await expect(confirmation.getByText("초등 · 6학년", { exact: true })).toBeVisible();
  await expect(confirmation.getByRole("group", { name: "학생 초기 비밀번호", exact: true }).getByLabel("전화번호 뒤 4자리", { exact: true })).toBeDisabled();
  await confirmation.getByRole("button", { name: "확인하고 등록", exact: true }).click();
  await expect(confirmation.getByText("학생 비밀번호 방식을 선택해 주세요.", { exact: true })).toBeVisible();
  expect(posts).toBe(0);
  await choose(confirmation, "학생", "fixed", "123"); await choose(confirmation, "학부모", "fixed");
  await expect(confirmation.getByLabel("학생 직접 입력 비밀번호", { exact: true })).toHaveValue("123");
  await confirmation.getByRole("button", { name: "확인하고 등록", exact: true }).click();
  await expect(confirmation.getByText("학생 비밀번호를 4자 이상 입력해 주세요.", { exact: true })).toBeVisible();
  expect(posts).toBe(0);
  await confirmation.getByRole("button", { name: "다시 확인", exact: true }).click();
  await page.getByRole("dialog", { name: "학생 등록" }).getByRole("button", { name: "등록", exact: true }).click();
  confirmation = page.getByRole("alertdialog", { name: "학생 등록 최종 확인" });
  await expect(confirmation.locator('input[type="radio"]:checked')).toHaveCount(0);
  await choose(confirmation, "학생", "fixed"); await choose(confirmation, "학부모", "fixed");
  const family = await saveRegistration(page, confirmation, row, "fixed", false);
  expect(posts).toBe(1);
  const search = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === "GET" && url.pathname === "/api/v1/students/" && url.searchParams.get("search") === row.name;
  });
  await page.locator("[data-guide=students-search]").fill(row.name);
  expect((await search).status()).toBe(200);
  await page.getByRole("checkbox", { name: `${row.name} 선택`, exact: true }).check();
  await page.getByRole("button", { name: "초기 비밀번호 정정", exact: true }).click();
  const repair = page.getByRole("dialog", { name: "초기 비밀번호 정정" });
  const studentPassword = " qa-student-repaired ";
  const parentPassword = "qa-parent-repaired";
  for (const [role, value] of [["학생", studentPassword], ["학부모", parentPassword]]) {
    await repair.getByRole("checkbox", { name: `${role} 계정` }).check();
    await repair.getByLabel(`${role} 새 비밀번호`).fill(value);
    await repair.getByLabel(`${role} 비밀번호 확인`).fill(value);
  }
  await repair.getByRole("button", { name: "정정 대상 확인" }).click();
  await expect(repair.getByRole("status")).toHaveText("정정 예정 2개 · 유지 0개");
  await expect(repair).toContainText("알림톡 예약 예정 0건");
  await assertNoHorizontalOverflow(page);
  await repair.getByRole("button", { name: "학생·학부모 2개 정정" }).click();
  await expect(repair.getByRole("status")).toHaveText("정정 완료 2개 · 유지 0개");
  await repair.getByRole("button", { name: "닫기", exact: true }).last().click();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-guide=students-search]")).toBeVisible();
  family.students[0].password = studentPassword;
  family.parentPassword = parentPassword;
  await proveFamily(page, request, family);
});

test("existing Parent: a new child's choice preserves the exact existing Parent hash and login", async ({ page, request }) => {
  const first = fixture("existing-parent-first");
  let confirmation = await openRegistration(page, first);
  await choose(confirmation, "학생", "fixed"); await choose(confirmation, "학부모", "fixed");
  const firstFamily = await saveRegistration(page, confirmation, first, "fixed");
  const parentBefore = await loginApi(request, first.parentPhone, direct);
  const identityBefore = await expectApi<{ id: number }>(request, "GET", "/core/me/", parentBefore.access);
  await probe(firstFamily.students[0].id, "snapshot", "fixed");
  const second = fixture("existing-parent-second", first.parentPhone);
  confirmation = await openRegistration(page, second);
  await choose(confirmation, "학생", "fixed"); await choose(confirmation, "학부모", "random");
  const secondFamily = await saveRegistration(page, confirmation, second, "fixed", true, direct);
  await probe(secondFamily.students[0].id, "compare", "fixed");
  expect((await expectApi<{ id: number }>(request, "GET", "/core/me/", parentBefore.access)).id).toBe(identityBefore.id);
  await proveFamily(page, request, secondFamily);
  await probe(secondFamily.students[0].id, "snapshot", "fixed");
  await expectApi(request, "POST", "/students/bulk_delete/", admin, { ids: [secondFamily.students[0].id] }, [200, 204]);
  await expectApi(request, "POST", "/students/bulk_restore/", admin, { ids: [secondFamily.students[0].id] }, [200]);
  await probe(secondFamily.students[0].id, "compare", "fixed");
  await proveFamily(page, request, secondFamily, 1366);
});

for (const autoApprove of [false, true]) {
  test(`public signup: submitted Parent choice survives ${autoApprove ? "automatic approval" : "changed defaults and staff approval"}`, async ({ page, request }) => {
    const settings = "/students/registration_requests/settings/";
    const original = await expectApi<{ auto_approve: boolean }>(request, "GET", settings, admin);
    const row = fixture(autoApprove ? "signup-auto" : "signup");
    const context = await page.context().browser()!.newContext({ viewport: { width: 390, height: 900 }, serviceWorkers: "block" });
    const signupPage = await context.newPage();
    const signupBoundary = await installQaStudentParentBoundary(signupPage, request);
    const signupGuards = attachStrictBrowserGuards(signupPage);
    try {
      await expectApi(request, "PATCH", settings, admin, { auto_approve: autoApprove });
      await gotoAndSettle(signupPage, `${QA_BASE}/login/${QA_TENANT}`);
      await signupPage.getByRole("button", { name: "회원가입", exact: true }).click();
      const dialog = signupPage.getByRole("dialog", { name: "학생 회원가입" });
      for (const [id, value] of [["name", row.name], ["username", row.username], ["pw", direct], ["pw-confirm", direct], ["high", "QA 격리고등학교"], ["address", "QA 합성 주소"]]) await dialog.locator(`#signup-${id}`).fill(value);
      await dialog.getByRole("group", { name: "성별", exact: true }).getByRole("button", { name: "여", exact: true }).click();
      await dialog.locator("#signup-grade").selectOption("1");
      if (await dialog.locator("#signup-origin").isVisible()) await dialog.locator("#signup-origin").fill("QA 격리중학교");
      for (const [label, phone] of [["휴대전화", row.phone], ["학부모 연락처", row.parentPhone]]) {
        await dialog.getByLabel(`${label} 앞 4자리`).fill(phone.slice(3, 7));
        await dialog.getByLabel(`${label} 뒤 4자리`).fill(phone.slice(7));
      }
      await dialog.getByRole("button", { name: "가입 신청", exact: true }).click();
      const confirmation = signupPage.getByRole("alertdialog", { name: "가입 신청 최종 확인" });
      await expect(confirmation.locator('input[type="radio"]:checked')).toHaveCount(0);
      await choose(confirmation, "학부모", "fixed", direct, true);
      const submitted = signupPage.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/students/registration_requests/"));
      await confirmation.getByRole("button", { name: "가입 신청", exact: true }).click();
      const response = await submitted;
      expect(response.status()).toBe(autoApprove ? 200 : 201);
      // Check the submitted values without exposing credentials in test diagnostics.
      const payload = response.request().postDataJSON() as Record<string, unknown>;
      expect(payload.username === row.username, "signup submitted student identity").toBe(true);
      expect(payload.phone === row.phone, "signup submitted student phone").toBe(true);
      expect(payload.parent_phone === row.parentPhone, "signup submitted parent identity").toBe(true);
      expect(payload.initial_password === direct && payload.password_confirmation === direct,
        "signup preserved the exact student password").toBe(true);
      expect(payload.parent_initial_password_mode === "fixed" && payload.parent_initial_password === direct,
        "signup preserved the explicit parent password choice").toBe(true);
      let student: QaStudent;
      let registrationId: number | undefined;
      if (autoApprove) {
        student = await response.json() as QaStudent;
        await expect(dialog.getByText("가입이 완료되었습니다. 지금 로그인할 수 있습니다.", { exact: true })).toBeVisible();
        await expect(dialog.getByText("신청이 완료되었습니다. 승인 후 로그인해 주세요.", { exact: true })).toHaveCount(0);
      } else {
        registrationId = (await response.json() as { id: number }).id;
        // Repeat only the synthetic request from this isolated tenant. An
        // unanswered POST must not silently become an approval or a second row.
        const retry = await expectApi<{ code: string; detail: string }>(
          request, "POST", "/students/registration_requests/", "", payload, [409],
        );
        expect(Object.keys(retry).sort()).toEqual(["code", "detail"]);
        expect(retry.code).toBe("registration_pending");
        await gotoAndSettle(page, `${QA_BASE}/workspace/mobile/comms?tab=requests`);
        await page.getByText(row.name, { exact: true }).click();
        const teacherDetail = page.getByRole("dialog", { name: "등록요청 상세" });
        for (const phone of [row.phone, row.parentPhone]) {
          const formatted = `${phone.slice(0, 3)}-${phone.slice(3, 7)}-${phone.slice(7)}`;
          await expect(teacherDetail.getByText(formatted, { exact: true })).toBeVisible();
        }
        await assertNoHorizontalOverflow(page);
        // A later academy policy cannot rewrite the pending applicant's explicit choice.
        await expectApi(request, "PATCH", policyPath, admin, { parent_mode: "random" });
        await gotoAndSettle(page, `${QA_BASE}/workspace/students/requests`);
        await page.getByRole("button", { name: `${row.name} 신청 상세`, exact: true }).click();
        await page.getByRole("dialog").filter({ hasText: "가입 신청 상세" }).getByRole("button", { name: "승인", exact: true }).click();
        const approval = page.getByRole("alertdialog", { name: "가입 승인 최종 확인" });
        await expect(approval.locator('input[type="radio"]')).toHaveCount(0);
        const approved = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith(`/registration_requests/${registrationId}/approve/`));
        await approval.getByRole("button", { name: "승인", exact: true }).click();
        const approvalResponse = await approved;
        expect(approvalResponse.status()).toBe(200);
        student = await approvalResponse.json() as QaStudent;
      }
      const family = { scenarioKey: row.key, parentPhone: row.parentPhone, parentPassword: direct, students: [{ ...student, password: direct }] };
      families.push(family);
      expect(student.ps_number === row.username, "approved student identity matches the application").toBe(true);
      expect(student.parent_phone === row.parentPhone, "approved parent identity matches the application").toBe(true);
      // Prove the new parent credential before the student's first-login/profile journey,
      // then prove it again in proveFamily after that journey and reload.
      const parentTokens = await loginApi(request, row.parentPhone, direct);
      const parentIdentity = await expectApi<{ tenantRole: string }>(request, "GET", "/core/me/", parentTokens.access);
      expect(parentIdentity.tenantRole).toBe("parent");
      await page.reload({ waitUntil: "domcontentloaded" });
      await proveFamily(page, request, family);
      await probe(student.id, "verify", "fixed");
      if (registrationId !== undefined) {
        const history = await expectApi<{ status: string; student: number }>(request, "GET", `/students/registration_requests/${registrationId}/`, admin);
        expect(history).toMatchObject({ status: "approved", student: student.id });
      }
      signupBoundary.assertClean(); signupGuards.assertZeroDefects();
    } finally {
      // Registration history is immutable; the exact disposable-tenant Cleanup removes it.
      try {
        await expectApi(request, "PATCH", settings, admin, { auto_approve: original.auto_approve });
      } finally {
        await context.close();
      }
    }
  });
}
