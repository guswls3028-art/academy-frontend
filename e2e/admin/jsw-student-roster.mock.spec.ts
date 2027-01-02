import ExcelJS from "exceljs";
import { expect, test, type Page } from "../fixtures/strictTest";
import { installPreviewOrigin } from "../helpers/jeongseongwonPreviewOrigin";
import { createLocalJwt } from "../helpers/localAuthApiStubs";
import { installWorkspaceReadApiStubs } from "../helpers/workspaceReadApiStubs";

const base = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const tenant = "jeongseongwon-lab";
const students = ["강지우", "김수현", "노윤서", "문승재", "박서준", "이하은", "조은재", "최유진"].map((name, i) => ({
  id: 1001 + i, name, ps_number: "S" + (1001 + i), phone: "0100000123" + i, parent_phone: "0100000234" + i,
  gender: i % 2 ? "M" : "F", school_type: "HIGH", high_school: i % 2 ? "한빛고" : "가람고",
  high_school_class: String(i + 1), grade: i % 3 + 1, is_managed: i !== 2, is_active: true, account_state: "ACTIVE",
  created_at: "2026-08-02T00:00:00Z", memo: "독해 과제는 목요일에 확인", tags: [], custom_fields: {},
  enrollments: [{ id: 1231 + i, status: "ACTIVE", lecture_name: i % 2 ? "모의고사반" : "심화 독해",
    lecture_color: i % 2 ? "#166534" : "#1d4ed8", lecture_chip_label: i % 2 ? "모의" : "독해" }],
}));

test.use({ serviceWorkers: "block" });

async function setup(page: Page, width: number, schoolMode = "middle_high") {
  await page.setViewportSize({ width, height: 900 });
  const token = createLocalJwt(tenant);
  const origin = await installPreviewOrigin(page, base, undefined, { token, role: "teacher" });
  await page.addInitScript(({ token, tenant }) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", token);
    localStorage.setItem("tenant_code", tenant);
  }, { token, tenant });
  const state = { writes: [] as string[], checks: 0, failCounts: false };
  await page.route("**/api/v1/**", route => route.fulfill({ json: { count: 0, results: [] } }));
  await installWorkspaceReadApiStubs(page);
  await page.route("**/api/v1/**", async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const params = url.searchParams;
    const json = (data: unknown, status = 200) => route.fulfill({ json: data, status });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (req.method() !== "GET") {
      if (path.startsWith("/students/")) state.writes.push(path);
      return json({});
    }
    if (path === "/core/program/") return json({ tenantCode: tenant, display_name: "정성원영어", is_active: true, ui_config: {}, feature_flags: { school_level_mode: schoolMode } });
    if (path === "/core/tenant-info/") return json({ id: 12, code: tenant, name: "정성원영어" });
    if (path.startsWith("/core/og-meta/")) return json({ title: "정성원영어" });
    if (path === "/core/me/") return json({ id: 12, username: "qa-teacher", name: "시험교사", tenantRole: "teacher",
      is_staff: true, linkedStudents: [], must_change_password: false, first_login_guide_required: false });
    if (path === "/core/subscription/") return json({ plan: "all", subscription_status: "active", is_subscription_active: true });
    if (path === "/students/account-password-settings/") return json({ student_mode: null, parent_mode: null, student_fixed_password: "", parent_fixed_password: "" });
    if (path === "/students/1001/") return json(students[0]);
    if (path.endsWith("/grades/")) return json({ exams: [], homeworks: [], exam_trend: [], exam_summary: { total: 0 } });
    if (path === "/students/deleted_duplicates_check/") {
      state.checks++;
      return json({ duplicate_groups: 1, records_to_remove: 1 });
    }
    if (path === "/students/") {
      const archive = params.get("deleted") === "true";
      const limit = Number(params.get("page_size") ?? 50);
      if (archive && limit === 1 && state.failCounts) return json({ detail: "집계 실패" }, 400);
      const list = archive ? [1011, 1012].map(id => ({ ...students[6], id, account_state: "DELETED", deleted_at: "2026-11-30T00:00:00Z" })) : students;
      const rows = list.filter(s => s.name.includes(params.get("search") ?? "") && (!params.has("gender") || params.get("gender") === s.gender));
      return json({ count: rows.length, page_size: limit, results: rows.slice(0, limit) });
    }
    if (path === "/results/admin/clinic-targets/" || path === "/lectures/lectures/") return json([]);
    return route.fallback();
  });
  return { origin, state };
}

test("중고등 학원의 학교명 없는 초등학생을 찾아 내보내고 엑셀에서 다시 읽는다", async ({ page }, info) => {
  const { origin, state } = await setup(page, 1366);
  const student = { ...students[0], id: 1099, school_type: "ELEMENTARY", high_school: "이전고등학교", middle_school: "이전중",
    high_school_class: "이전반", major: "이전계열", origin_middle_school: "옛출신중", grade: 2 };
  await page.route("**/api/v1/students/?**", route => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get("school_type") !== "ELEMENTARY" || query.get("grade") !== "2") return route.fallback();
    return route.fulfill({ json: { count: 1, results: [student] } });
  });
  await page.goto(origin + "/workspace/students/home", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "필터", exact: true }).click({ timeout: 45_000 });
  const filter = page.getByRole("dialog", { name: "고급 필터" });
  await filter.getByRole("combobox", { name: "학교급" }).selectOption("ELEMENTARY");
  await filter.getByRole("combobox", { name: "학년" }).selectOption("2");
  await filter.getByRole("button", { name: "적용" }).click();
  const row = page.locator('tr[data-student-detail-trigger="1099"]');
  await expect(row.locator('[data-student-column="school"]')).toHaveText("초등");
  await expect(row.locator('[data-student-column="grade"]')).toHaveText("2");
  await row.locator('input[type="checkbox"]').check();
  const exported = page.waitForEvent("download");
  await page.getByRole("button", { name: "엑셀 다운로드", exact: true }).click();
  const exportedPath = info.outputPath("학생명부.xlsx");
  await (await exported).saveAs(exportedPath);
  const exportedBook = new ExcelJS.Workbook();
  await exportedBook.xlsx.readFile(exportedPath);
  const values = JSON.stringify(exportedBook.worksheets[0].getSheetValues());
  expect(values).toContain("초등");
  expect(values).not.toMatch(/이전고등학교|이전중|이전반|이전계열|옛출신중/);
  await page.getByRole("button", { name: "학생 추가", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "학생 등록", exact: true });
  await dialog.getByRole("button", { name: "엑셀 업로드", exact: true }).click();
  const template = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "엑셀 양식 다운로드" }).click();
  const book = new ExcelJS.Workbook();
  const templatePath = info.outputPath("등록양식.xlsx");
  await (await template).saveAs(templatePath);
  await book.xlsx.readFile(templatePath);
  expect(book.worksheets[0].getRow(10).values).toContain("학교유형");
  await dialog.locator('input[type="file"]').setInputFiles(exportedPath);
  await expect(dialog.getByText("초등 1명", { exact: true })).toBeVisible();
  expect(state.writes).toEqual([]);
});

test("정성원영어 원장에게 최초 비밀번호 경고와 변경 후 재로그인을 함께 안내한다", async ({ page }) => {
  const { origin } = await setup(page, 1366);
  await page.route("**/api/v1/core/me/**", route => route.request().method() !== "GET" ? route.fallback()
    : route.fulfill({ json: { id: 12, username: "qa-owner", name: "시험원장", tenantRole: "owner",
      is_staff: true, linkedStudents: [], must_change_password: true, first_login_guide_required: false } }));
  await page.goto(origin + "/workspace/students/home", { waitUntil: "domcontentloaded" });
  const dialog = page.getByRole("dialog", { name: "비밀번호 변경 권장" });
  await expect(dialog).toContainText("다른 사람이 추측할 수 있어요");
  await expect(dialog).toContainText("원장님이 직접 변경한 뒤 새 비밀번호로 다시 로그인");
  await dialog.getByRole("button", { name: "위험을 이해했고 나중에" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("tab", { name: "재원생 8", exact: true })).toBeVisible();
});

for (const width of [1366, 1100, 390]) {
  test(`정성원영어 명단의 필터·학생 상세·퇴원 기록 분리 (${width}px)`, async ({ page }, info) => {
    const { origin, state } = await setup(page, width);
    await page.goto(origin + "/workspace/students/home", { waitUntil: "domcontentloaded" });
    const active = page.getByRole("tab", { name: "재원생 8", exact: true });
    const archived = page.getByRole("tab", { name: "퇴원생 2", exact: true });
    const first = page.locator('tr[data-student-detail-trigger="1001"]');
    await expect(active).toHaveAttribute("aria-selected", "true");
    await expect(archived).toBeVisible();
    await expect(first).toBeVisible();
    await expect(page.locator('tr[data-student-detail-trigger]')).toHaveCount(8);
    await expect(page.getByText("관리 제외는", { exact: false })).toBeVisible();
    const snap = async (name: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: info.outputPath(`jsw-${name}-${width}.png`), animations: "disabled" });
    };
    await expect(first.getByText("로그인 가능", { exact: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: /설문·성적 취합/ })).toBeInViewport({ ratio: 0.99 });
    await expect(first.locator('[data-student-column="parentPhone"]')).toBeInViewport({ ratio: 0.99 });
    const account = first.locator('[data-student-column="account"]');
    expect(await account.evaluate(cell => cell.scrollWidth <= cell.clientWidth + 1)).toBe(true);
    await snap("roster");
    const add = page.getByRole("button", { name: "학생 추가", exact: true });
    await add.click();
    const registration = page.getByRole("dialog", { name: "학생 등록", exact: true });
    for (const name of ["1명만 등록", "엑셀 업로드"]) {
      const choice = registration.getByRole("button", { name, exact: true });
      await expect(choice).toBeVisible();
      expect(await choice.evaluate(button => {
        const card = button.getBoundingClientRect();
        const title = button.querySelector(".session-block__title")!;
        const desc = button.querySelector(".session-block__desc")!;
        return title.getBoundingClientRect().height <= parseFloat(getComputedStyle(title).lineHeight) + 1
          && title.getBoundingClientRect().top >= card.top && desc.getBoundingClientRect().bottom <= card.bottom;
      })).toBe(true);
    }
    await registration.getByRole("button", { name: "1명만 등록" }).click();
    const login = registration.getByRole("textbox", { name: "로그인 아이디 (선택)" });
    await login.fill("qa-test");
    await expect(login).toHaveAccessibleDescription(/비우면 학생 전화번호를 아이디로 사용/);
    const school = registration.getByRole("textbox", { name: "학교명", exact: true });
    await expect(school).toHaveAccessibleDescription(/학교급/);
    const level = registration.getByRole("combobox", { name: "학교급", exact: true });
    const grade = registration.getByRole("combobox", { name: "학년", exact: true });
    await expect(level).toHaveValue("HIGH");
    await expect(grade.locator('option[value="6"]')).toHaveCount(0);
    await school.fill("가상초");
    await expect(level).toHaveValue("ELEMENTARY");
    await grade.selectOption("6");
    await level.selectOption("HIGH");
    await expect(grade).toHaveValue("");
    await grade.selectOption("2");
    await school.fill("가상중");
    await expect(level).toHaveValue("MIDDLE");
    await expect(grade).toHaveValue("2");
    await login.clear();
    await page.keyboard.press("Escape");
    await expect(registration).toBeHidden();
    if (width < 1366) {
      await page.getByRole("button", { name: "표 오른쪽 보기" }).click();
      await expect(first.locator('[data-student-column="active"]')).toBeInViewport({ ratio: 0.98 });
      const name = first.locator('[data-student-column="name"]');
      await expect(name).toBeInViewport({ ratio: 0.98 });
      await expect.poll(async () => {
        const [identity, status] = await Promise.all([name.boundingBox(), account.boundingBox()]);
        return Boolean(identity && status && identity.x + identity.width <= status.x + 1);
      }).toBe(true);
      await snap("roster-end");
      await page.getByRole("button", { name: "표 처음으로" }).click();
      await expect(first.locator('input[type="checkbox"]')).toBeInViewport({ ratio: 0.98 });
    }
    await first.press("Enter");
    const detail = page.getByTestId("student-detail-overlay");
    await expect(detail.getByRole("tab")).toHaveCount(9);
    const backdrop = detail.locator("../..").locator(".ds-overlay-backdrop").last();
    await expect(backdrop).toBeVisible();
    expect((await backdrop.boundingBox())?.x).toBe(0);
    if (width === 390) {
      await detail.getByRole("combobox", { name: "학생 기록 바로 이동" }).selectOption("question");
      const question = detail.getByRole("tab", { name: /^질문/ });
      await expect(question).toHaveAttribute("aria-selected", "true");
      await expect(question).toBeInViewport();
    } else {
      await expect(detail.getByLabel("학생 공통 메모", { exact: true })).toHaveValue(students[0].memo);
    }
    await snap("detail");
    if (width === 390) {
      await detail.getByRole("button", { name: "연락처·메모 보기" }).click();
      await expect(detail.getByLabel("학생 공통 메모", { exact: true })).toHaveValue(students[0].memo);
    }
    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0);
    await expect(first).toBeFocused();
    const settings = page.getByRole("button", { name: "명단 설정" });
    await settings.click();
    await expect(page.getByText("학생 · 학부모 초기 비밀번호 설정", { exact: true })).toBeVisible();
    await settings.click();
    await page.getByRole("button", { name: "필터", exact: true }).click();
    const filter = page.getByRole("dialog", { name: "고급 필터" });
    const typeFilter = filter.getByRole("combobox", { name: "학교급" });
    const gradeFilter = filter.getByRole("combobox", { name: "학년" });
    await typeFilter.selectOption("ELEMENTARY");
    await gradeFilter.selectOption("6");
    await expect(filter.getByPlaceholder("초등학교")).toBeVisible();
    await typeFilter.selectOption("MIDDLE");
    await expect(gradeFilter).toHaveValue("");
    await expect(gradeFilter.locator("option")).toHaveCount(4);
    await typeFilter.selectOption("");
    await page.locator("select").filter({ has: page.locator('option:text-is("성별 전체")') }).selectOption("F");
    await page.getByRole("button", { name: "적용", exact: true }).click();
    await expect(page.getByText("검색 결과 4명", { exact: true })).toBeVisible();
    await expect(active).toBeVisible();
    await page.getByRole("button", { name: "여학생 필터 해제" }).click();
    const search = page.getByRole("searchbox", { name: "학생 검색" });
    await search.fill("강지우");
    await expect(page.getByText("검색 결과 1명", { exact: true })).toBeVisible();
    await search.clear();
    await expect(page.locator('tr[data-student-detail-trigger]')).toHaveCount(8);
    await archived.click();
    await expect(page.getByText(/퇴원 기록 계속 보관/)).toBeVisible();
    await expect(page.locator('tr[data-student-detail-trigger]')).toHaveCount(0);
    await page.getByRole("button", { name: "중복 확인" }).click();
    await expect(page.getByText(/같은 그룹이 1개 있습니다/).first()).toBeVisible();
    expect(state.checks).toBe(1);
    expect(state.writes).toEqual([]);
  });
}

test("정성원영어 학생 연락처만으로 등록하고 학부모 계정은 만들지 않는다", async ({ page }, info) => {
  const { origin } = await setup(page, 1366);
  const writes: Record<string, unknown>[] = [];
  await page.route("**/api/v1/students/", route => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = route.request().postDataJSON();
    writes.push(body);
    return route.fulfill({ status: 201, json: { ...students[0], ...body, id: 1020 } });
  });
  await page.goto(origin + "/workspace/students/home", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("link", { name: "교직원 게시판" })).toHaveCount(0);
  await page.getByRole("button", { name: "학생 추가", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "학생 등록", exact: true });
  await dialog.getByRole("button", { name: "1명만 등록" }).click();
  await dialog.getByPlaceholder("이름", { exact: true }).fill("등록 테스트");
  await dialog.getByRole("button", { name: "등록", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("학생 전화번호");
  await dialog.getByLabel("학생 전화 앞 4자리").fill("55551234");
  await page.screenshot({ path: info.outputPath("student-first.png"), animations: "disabled" });
  await dialog.getByRole("button", { name: "등록", exact: true }).click();
  const confirm = page.getByRole("alertdialog", { name: "학생 등록 최종 확인" });
  await expect(confirm.getByRole("group", { name: "학부모 초기 비밀번호" })).toHaveCount(0);
  await confirm.getByLabel("랜덤 번호", { exact: true }).check();
  await confirm.getByRole("button", { name: "확인하고 등록" }).click();
  await expect(dialog).toBeHidden();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ phone: "01055551234", no_phone: false, parent_phone: "" });
  expect(writes[0]).not.toHaveProperty("parent_initial_password_mode");
});

test("초중 모드에서 중학교로 바꾸면 보이지 않는 6학년을 전송하지 않는다", async ({ page }) => {
  const { origin } = await setup(page, 390, "elementary_middle");
  let sent: { school_type: string; grade: number | null; middle_school: string } | undefined;
  await page.route("**/api/v1/students/", route => {
    if (route.request().method() !== "POST") return route.fallback();
    const { school_type, grade, middle_school } = route.request().postDataJSON();
    sent = { school_type, grade, middle_school };
    return route.fulfill({ status: 400, json: { detail: "등록 정보 다시 확인" } });
  });
  await page.goto(origin + "/workspace/students/home", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "학생 추가", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "학생 등록", exact: true });
  await dialog.getByRole("button", { name: "1명만 등록" }).click();
  await dialog.getByPlaceholder("이름", { exact: true }).fill("등록 테스트");
  await expect(dialog.getByText("학부모 전화번호 (선택)", { exact: true })).toBeVisible();
  await dialog.getByRole("checkbox", { name: "학생 휴대폰 없음" }).check();
  await expect(dialog.getByLabel("학생 전화 앞 4자리")).toHaveCount(0);
  await dialog.getByLabel("학부모 전화 앞 4자리").fill("55551234");
  const school = dialog.getByRole("textbox", { name: "학교명", exact: true });
  const grade = dialog.getByRole("combobox", { name: "학년", exact: true });
  await school.fill("가상초");
  await grade.selectOption("6");
  await school.fill("가상중");
  await expect(grade).toHaveValue("");
  await dialog.getByRole("button", { name: "등록", exact: true }).click();
  const confirm = page.getByRole("alertdialog", { name: "학생 등록 최종 확인" });
  await expect(confirm.getByText("가상중 · 중등", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 844 });
  const choices = confirm.getByRole("group", { name: "학생 초기 비밀번호", exact: true });
  await expect(choices.locator("legend")).toHaveCSS("font-size", "15px");
  for (const label of ["직접 입력", "랜덤 번호"]) {
    expect(await choices.getByText(label, { exact: true }).evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length;
    })).toBe(1);
  }
  await page.setViewportSize({ width: 390, height: 900 });
  for (const role of ["학생", "학부모"]) {
    await confirm.getByRole("group", { name: role + " 초기 비밀번호", exact: true }).getByLabel("랜덤 번호", { exact: true }).check();
  }
  await confirm.getByRole("button", { name: "확인하고 등록" }).click();
  await expect(dialog.getByRole("alert")).toContainText("등록 정보 다시 확인");
  expect(sent).toEqual({ school_type: "MIDDLE", grade: null, middle_school: "가상중" });
  await expect(school).toHaveValue("가상중");
});

test("퇴원생 인원 집계 실패에도 재원생 명단을 유지하고 인원만 다시 조회한다", async ({ page }) => {
  const { origin, state } = await setup(page, 1366);
  state.failCounts = true;
  await page.goto(origin + "/workspace/students/home", { waitUntil: "domcontentloaded" });
  const retry = page.getByRole("button", { name: "인원 수 다시 불러오기" });
  await expect(retry).toBeVisible({ timeout: 20000 });
  await expect(page.locator('tr[data-student-detail-trigger]')).toHaveCount(8);
  state.failCounts = false;
  await retry.click();
  await expect(page.getByRole("tab", { name: "퇴원생 2" })).toBeVisible();
  await expect(retry).toHaveCount(0);
});

for (const width of [320, 390]) {
  test(`정성원영어 작은 화면에서 계정 값과 자료·시험 작업이 잘리지 않는다 (${width}px)`, async ({ page }) => {
    const { origin } = await setup(page, width);
    const open = (path: string) => page.goto(origin + "/workspace/" + path, { waitUntil: "domcontentloaded" });
    const checkButton = async (name: string) => {
      const button = page.getByRole("button", { name, exact: true });
      await expect(button).toBeVisible();
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport({ ratio: 0.99 });
      await expect.poll(() => button.evaluate(el => {
        const label = el.querySelector(".ds-button__label") ?? el;
        return label.scrollWidth - label.clientWidth;
      })).toBeLessThanOrEqual(1);
      return button;
    };

    await open("settings/profile");
    const account = page.getByText("계정 ID", { exact: true }).locator("..").getByText("qa-teacher", { exact: true });
    await expect(account).toBeVisible();
    expect(await account.evaluate(el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.getByRole("button", { name: "수정", exact: true }).last().click();
    await expect(page.getByRole("textbox", { name: "새 아이디" })).toHaveValue("qa-teacher");
    await page.getByRole("button", { name: "취소", exact: true }).click();
    await expect(account).toBeVisible();

    const sheet = { id: 92, title: "겨울방학 고등 영어 독해 실전 모의고사 종합평가", subject: "영어", exam_type: "template" };
    await page.route("**/api/v1/exams/**", route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/api/v1/exams/" && url.searchParams.get("exam_type") === "template") {
        return route.fulfill({ json: [sheet] });
      }
      if (url.pathname === "/api/v1/exams/92/") return route.fulfill({ json: sheet });
      if (url.pathname === "/api/v1/exams/92/questions/") {
        const questions = Array.from({ length: 30 }, (_, k) => ({ id: k + 1, sheet: 93, number: k + 1, score: 2 }));
        return route.fulfill({ json: questions });
      }
      return route.fallback();
    });
    await open("materials/sheets");
    await (await checkButton("시험지 생성")).click();
    const dialog = page.getByRole("dialog", { name: "시험지 생성" });
    await expect(dialog.getByLabel("과목 (필수)")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "생성", exact: true })).toBeEnabled();
    await dialog.getByRole("button", { name: "30", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "30", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByRole("button", { name: "생성", exact: true })).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await page.getByRole("button", { name: "편집", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "시험지 상품 제작실" });
    await expect(editor.getByText(sheet.title, { exact: true })).toBeVisible();
    await expect(editor.getByRole("button", { name: "30", exact: true })).toHaveAttribute("aria-pressed", "true");
    await editor.getByRole("button", { name: "10", exact: true }).click();
    await expect(editor.getByRole("button", { name: "10", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(editor.getByRole("button", { name: "문항 자동 복구" })).toBeInViewport({ ratio: 0.99 });
    await expect(editor.getByRole("button", { name: "OMR 생성" })).toBeInViewport({ ratio: 0.99 });
    await page.keyboard.press("Escape");
    await expect(editor).toBeHidden();

    await open("materials/reports");
    await checkButton("강의에서 성적표 열기");
    await open("exams/bundles");
    await (await checkButton("묶음 만들기")).click();
    await expect(page.getByPlaceholder("예) 수학 기본 세트")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}
