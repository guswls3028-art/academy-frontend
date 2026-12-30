import { expect, test } from "../fixtures/strictTest";
import { createLocalJwt } from "../helpers/localAuthApiStubs";
import { logoutStudentApp } from "../helpers/qaStudentParentScenario";

const base = (process.env.E2E_BASE_URL || "http://127.0.0.1:5174").replace(/\/+$/, "");
const tenant = "qa-ymath-realuse-logout";

test.use({ serviceWorkers: "block" });
test("학생 로그아웃은 첫 주소를 경유하고 익명 로그인 화면이 준비된 뒤 끝난다", async ({ page }) => {
  expect(["localhost", "127.0.0.1"]).toContain(new URL(base).hostname);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(({ code, token }) => {
    if (sessionStorage.getItem("logout-test-seeded")) return;
    sessionStorage.setItem("logout-test-seeded", "true");
    sessionStorage.setItem("tenantCode", code);
    localStorage.setItem("tenant_code", code);
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", token);
  }, { code: tenant, token: createLocalJwt(tenant) });
  await page.route(base + "/__app-session", async route => {
    if (route.request().method() !== "POST") return route.fulfill({ status: 204 });
    return route.fulfill({ json: { role: "student", publisher: false, expiresAt: Date.now() + 60_000 } });
  });
  await page.route("**/api/v1/**", async route => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    const path = new URL(request.url()).pathname.replace("/api/v1", "");
    if (path === "/core/program/") return route.fulfill({ json: {
      tenantCode: tenant, display_name: "QA", is_active: true, feature_flags: {}, ui_config: {},
    } });
    if (path === "/core/me/") return route.fulfill({ json: {
      id: 12, username: "qa-student", name: "QA", tenantRole: "student", is_staff: false, linkedStudents: [], must_change_password: false,
    } });
    if (path === "/student/me/") return route.fulfill({ json: { id: 12, name: "QA", ps_number: "QA" } });
    return route.fulfill({ json: { count: 0, results: [] } });
  });
  await page.goto(base + "/student/submit/assignment", { waitUntil: "domcontentloaded" });
  const history: string[] = [];
  page.on("framenavigated", frame => {
    if (frame === page.mainFrame()) history.push(new URL(frame.url()).pathname);
  });
  // A second role can log in as soon as this helper resolves. Check that exact
  // instant, without polling past an early return during the root redirect.
  await logoutStudentApp(page);
  expect(history).toContain("/");
  expect(page.url()).toBe(base + "/login");
  expect(await page.getByTestId("login-username").isVisible()).toBe(true);
});
