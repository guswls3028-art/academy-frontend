import { expect, test } from "../fixtures/strictTest";
import { createLocalJwt, installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { defaultStudentHome, isStudentHome, type StudentHome } from "../../src/shared/program/studentHome";

const base = (process.env.E2E_BASE_URL || "http://127.0.0.1:5173").replace(/\/$/, "");
const title = "수학과과학을함께탐구하는아주긴이름의학원".repeat(4);
const chosen: StudentHome = { accent: "green", font_family: "serif", text_size: "extra_large", shortcuts: "grid" };

test("학원 공통 홈을 미리 보고 다시 저장하면 학생과 보호자에게 각자의 메뉴로 적용된다", async ({ page }) => {
  test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(base), "격리된 로컬 모의 서버 전용");
  let role: "admin" | "student" | "parent" = "admin";
  let settings: StudentHome = defaultStudentHome;
  let version = 1;
  let writes = 0;
  let failSave = true;
  let failSchedule = false;
  const session = { id: 41, title: "중등 수학 심화와 사고력 문제 연습", date: "2026-12-15", start_time: "18:00:00", type: "session" };
  await installTenantOneInitScript(page);
  await page.addInitScript(jwt => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", jwt + "-refresh");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  }, createLocalJwt());
  await page.route("**/api/v1/**", route => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
    const json = (body: unknown, status = 200) => route.fulfill({ json: body, status });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/core/program/") return json({
      tenantCode: "hakwonplus", display_name: title, is_active: true, learning_features_enabled: true,
      feature_flags: {}, ui_config: settings === defaultStudentHome ? {} : { student_home: settings },
    });
    if (path === "/core/me/") return json({
      id: role === "admin" ? 12 : role === "student" ? 31 : 32,
      username: "qa-" + role, name: "학습자", is_staff: role === "admin", is_superuser: false,
      tenantRole: role, linkedStudents: role === "parent" ? [{ id: 31, name: "학생 이름" }] : [],
      must_change_password: false, first_login_guide_required: false,
    });
    if (path === "/core/program/student-home/") {
      expect(role).toBe("admin");
      if (request.method() === "PUT") {
        const payload = request.postDataJSON();
        expect(Object.keys(payload).sort()).toEqual(["expected_version", "settings"]);
        expect(isStudentHome(payload.settings)).toBe(true);
        if (payload.expected_version !== String(version)) return json({ code: "settings_conflict" }, 409);
        if (failSave) { failSave = false; return json({ detail: "retry" }, 400); }
        settings = Object.values(payload.settings).every(value => value === "default") ? defaultStudentHome : payload.settings;
        version++;
        writes++;
      }
      return json({ version: String(version), settings });
    }
    if (path === "/student/dashboard/") return failSchedule ? json({ detail: "retry" }, 400) : json({
      notices: [], today_sessions: [session], badges: {}, tenant_info: { name: title, headquarters_phone: "02-0000-0000" },
    });
    if (path === "/student/sessions/me/") return json([session]);
    if (path === "/student/grades/") return json({ exams: [], homeworks: [], exam_trend: [] });
    if (path === "/student/exams/") return json({ items: [] });
    if (path === "/student/me/") return json({ id: 31, name: "학습자" });
    if (path === "/community/review-chat/rooms/") return json({ rooms: [] });
    if (path === "/community/posts/") return json({ count: 0, results: [] });
    return json([]);
  });
  const admin = base + "/workspace/settings/appearance";
  const studentHome = base + "/student/dashboard";
  const editor = page.getByRole("region", { name: "학생 홈", exact: true });
  const open = () => editor.getByRole("button", { name: "학생 홈 꾸미기" }).click();
  const choose = (name: string) => editor.getByRole("radio", { name, exact: true }).check();
  const save = editor.getByRole("button", { name: "학생 홈 저장" });
  const noOverflow = async () => {
    expect(await page.locator("html").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  };
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(admin);
  await open();
  await choose("숲");
  await choose("명조");
  await choose("아주 크게");
  await choose("격자");
  await expect(editor.getByRole("figure")).toContainText(title);
  await noOverflow();
  await save.click();
  await expect(editor.getByRole("alert")).toContainText("선택한 내용은 유지");
  await expect(editor.getByRole("radio", { name: "명조" })).toBeChecked();
  await save.click();
  await expect(editor.getByText(/저장했습니다/)).toBeVisible();
  expect(settings).toEqual(chosen);
  await page.reload();
  await open();
  await expect(editor.getByRole("radio", { name: "아주 크게" })).toBeChecked();
  await page.setViewportSize({ width: 390, height: 844 });
  await editor.getByText("홈 화면 설치 안내 공유").click();
  await editor.getByRole("button", { name: "설치 안내 복사" }).click();
  await expect(editor.getByText(/직접 복사해 주세요/)).toBeVisible();
  await expect(editor.getByLabel("보낼 설치 안내")).toHaveValue(/Safari.*\n.*Chrome/);
  await noOverflow();
  await choose("목록");
  version++;
  await save.click();
  await expect(editor.getByRole("alert")).toContainText("최신 설정");
  await expect(editor.getByRole("radio", { name: "목록" })).toBeChecked();
  await editor.getByRole("button", { name: "초안 버리고 최신 설정 보기" }).click();
  await expect(editor.getByRole("radio", { name: "격자" })).toBeChecked();
  expect(writes).toBe(1);

  const applied = page.locator('[data-home-font="serif"][data-home-accent="green"][data-home-size="extra_large"]');
  role = "student";
  await page.goto(studentHome);
  await expect(applied).toHaveAttribute("data-home-layout", "grid");
  const schedule = applied.getByRole("region", { name: "오늘 수업", exact: true });
  await expect(schedule.locator("a")).toHaveAttribute("href", "/student/sessions/41");
  await expect(schedule.getByText(session.title)).toBeVisible();
  const shortcuts = applied.getByRole("region", { name: "자주 쓰는 일" });
  await expect(shortcuts.getByText("일정", { exact: true })).toBeVisible();
  const tiles = shortcuts.getByRole("link");
  await expect(tiles).toHaveCount(3);
  expect(await tiles.evaluateAll(links => links[0].getBoundingClientRect().left < links[1].getBoundingClientRect().left)).toBe(true);
  await expect(applied.locator('a[href^="tel:"]')).toContainText(title);
  await expect(applied.getByRole("region", { name: "학부모 주요 확인" })).toHaveCount(0);
  await noOverflow();
  failSchedule = true;
  await page.reload();
  const retry = applied.getByRole("button", { name: "다시 시도", exact: true }).first();
  await expect(retry).toBeVisible({ timeout: 20000 });
  failSchedule = false;
  await retry.click();
  await expect(applied.locator('a[href^="tel:"]')).toContainText(title);
  role = "parent";
  await page.goto(studentHome);
  const parent = applied.getByRole("region", { name: "학부모 주요 확인" });
  await expect(parent.locator('a[href="/student/sessions"]')).toBeVisible();
  await expect(parent.locator('a[href="/student/fees"]')).toBeVisible();
  await expect(applied.getByRole("region", { name: "오늘 할 일" })).toHaveCount(0);
  await noOverflow();
  role = "admin";
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto(admin);
  await open();
  await editor.getByRole("button", { name: "기본값 미리보기" }).click();
  await noOverflow();
  expect(settings).toEqual(chosen);
  await save.click();
  await expect(editor.getByText(/저장했습니다/)).toBeVisible();
  expect(writes).toBe(2);
  role = "student";
  await page.goto(studentHome);
  await expect(page.getByRole("region", { name: "오늘 수업", exact: true })).toBeVisible();
  await expect(applied).toHaveCount(0);
});
