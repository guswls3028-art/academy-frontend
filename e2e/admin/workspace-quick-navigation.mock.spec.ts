import type { Page, Route } from "@playwright/test";
import { expect, test } from "../fixtures/strictTest";
import {
  installLocalAuthApiStubs,
  installTenantOneInitScript,
} from "../helpers/localAuthApiStubs";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";

function localJwt(): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 3600,
    tenant_code: "hakwonplus",
    user_id: 12,
  })}.sig`;
}

async function seed(page: Page) {
  test.skip(
    !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE),
    "기능 검색 route-mock 검증은 로컬 서버 전용",
  );
  await installTenantOneInitScript(page);
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
  }, localJwt());
}

async function installApi(page: Page, role = "admin", payrollManager = true) {
  const state = { failPermissions: false, memo: "", patches: 0 };
  const inquiry = () => ({ id: 91, name: "QA 기능 찾기", phone: "01000000000", interest: "수강 상담", message: "QA 문의",
    source: "qa", created_at: "2026-10-10T09:00:00+09:00", read_at: null, admin_memo: state.memo });
  await page.route("**/api/v1/**", async (route: Route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1/, "");
    const json = (body: unknown) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });

    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/token/refresh/") {
      const access = localJwt();
      return json({ access, refresh: `${access}-refresh` });
    }
    if (path === "/core/program/") {
      return json({
        tenantCode: "hakwonplus",
        isPlatformAdmin: false,
        display_name: "학원플러스",
        ui_config: {},
        feature_flags: {},
        is_active: true,
      });
    }
    if (path === "/core/me/") {
      return json({
        id: 12,
        username: "admin",
        name: "관리자",
        phone: null,
        is_staff: true,
        is_superuser: false,
        tenantRole: role,
        must_change_password: false,
      });
    }
    if (path === "/staffs/me/") {
      if (state.failPermissions) return route.fulfill({ status: 400, json: { detail: "QA 권한 조회 실패" } });
      return json({ id: 12, is_payroll_manager: payrollManager });
    }
    if (path === "/core/landing/admin/consult/") {
      const params = new URL(route.request().url()).searchParams;
      const summary = { total: 1, unread: 1 };
      if (params.get("summary_only") === "true") return json({ items: [], summary });
      return json({ items: [inquiry()], summary, pagination: { page: 1, page_size: 50, pages: 1, count: 1, has_next: false, has_previous: false } });
    }
    if (path === "/core/landing/admin/consult/91/" && route.request().method() === "PATCH") {
      state.memo = route.request().postDataJSON().admin_memo;
      state.patches += 1;
      return json({ ok: true });
    }
    if (path === "/staffs/currently-working/") return json([]);
    if (path === "/lectures/attendance/arrival-overview/") {
      return json({
        today: "2026-08-12",
        range_end: "2026-08-18",
        range_days: 7,
        summary: { soon: 0, today: 0, tomorrow: 0, upcoming: 0, time_unset: 0, overdue: 0 },
        items: [],
      });
    }
    if (path.includes("pending-count") || path.includes("unread-count")) return json({ count: 0 });
    return json({ count: 0, results: [] });
  });
  return state;
}

test.describe("업무 화면 기능 검색", () => {
  test.beforeEach(async ({ page }) => {
    await seed(page);
    await installApi(page);
    await installLocalAuthApiStubs(page);
  });

  test("관리자 대시보드가 크기에 맞는 학원플러스 로고와 탭 아이콘을 유지한다", async ({ page }) => {
    await page.goto(`${BASE}/workspace/dashboard`);
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 850 });
      const mark = page.getByTestId("app-header-go-dashboard").locator("img");
      await expect(mark).toHaveAttribute("src", `/tenants/hakwonplus/${width === 390 ? "icon" : "logo"}.png?v=20261119`);
      await expect.poll(() => mark.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
      await expect(page.locator('link[rel="icon"]').first()).toHaveAttribute("href", "/tenants/hakwonplus/favicon.png?v=20261119");
    }
  });

  test("교직원 게시판 조회 실패를 복구하고 작성 오류 뒤에도 입력을 유지한다", async ({ page }) => {
    let ready = false;
    let published = false;
    const submitKeys: Array<string | null> = [];
    const notice = { id: 47, category: "notice", title: "금요일 강사·조교 회의 및 수업 인수인계 안내",
      body: "마지막 수업이 끝난 뒤 교무실에서 만나요.", created_at: "2026-11-18T09:00:00Z", author_name: "김선생",
      attachment_name: "", reply_count: 0, can_edit: true, replies: [] };
    await page.route("**/api/v1/staffs/board/posts/**", async route => {
      if (route.request().method() === "POST") {
        submitKeys.push(await route.request().headerValue("idempotency-key"));
        return route.fulfill({ status: 400, json: { title: ["제목을 확인해 주세요."] } });
      }
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/47/")) return route.fulfill({ json: notice });
      const results = published && url.searchParams.get("category") === "notice" ? [notice] : [];
      return route.fulfill({ json: ready ? { count: results.length, next: null, previous: null, results }
        : { count: 1, results: [{ ...notice, created_at: null }] } });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/workspace/dashboard`);
    const panel = page.getByRole("region", { name: "학원 내부 공지" });
    await expect(panel.getByRole("alert")).toContainText("공지를 불러오지 못했습니다.");
    ready = true;
    await panel.getByRole("button", { name: "다시 시도" }).click();
    await expect(panel).toContainText("아직 등록된 내부 공지가 없습니다.");
    published = true;
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.reload();
      await expect(panel.getByRole("link", { name: new RegExp(notice.title) })).toBeVisible();
      await page.screenshot({ path: test.info().outputPath(`board-dashboard-${width}.png`) });
    }
    await panel.getByRole("link", { name: new RegExp(notice.title) }).click();
    await expect(page.getByRole("heading", { name: notice.title })).toBeVisible();
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: test.info().outputPath(`board-detail-${width}.png`) });
    }
    await page.getByRole("tab", { name: "자유게시글" }).click();
    await page.getByRole("button", { name: "글쓰기" }).click();
    const editor = page.getByRole("dialog");
    await editor.getByLabel("제목", { exact: true }).fill("강의실 변경");
    await editor.getByLabel("내용", { exact: true }).fill("다음 수업은 2강의실입니다.");
    await editor.getByRole("button", { name: "등록", exact: true }).click();
    await expect(editor.getByRole("alert")).toHaveText("제목을 확인해 주세요.");
    await expect(editor.getByLabel("내용", { exact: true })).toHaveValue("다음 수업은 2강의실입니다.");
    await editor.getByRole("button", { name: "취소", exact: true }).click();
    await editor.getByRole("button", { name: "계속 작성" }).click();
    await expect(editor.getByLabel("제목", { exact: true })).toHaveValue("강의실 변경");
    await editor.getByRole("button", { name: "등록", exact: true }).click();
    await expect.poll(() => submitKeys.length).toBe(2);
    expect(submitKeys[0]).toMatch(/^[a-f0-9-]{36}$/);
    expect(submitKeys[1]).toBe(submitKeys[0]);
  });

  test("교직원 자료 다운로드 실패 후 게시글에서 다시 받아 저장한다", async ({ page }) => {
    let available = false;
    const title = "인수인계 자료";
    const filename = "handover.txt";
    await page.route("**/api/v1/staffs/board/posts/48/**", async route => {
      if (new URL(route.request().url()).pathname.endsWith("/attachment/")) {
        return available
          ? route.fulfill({ contentType: "application/octet-stream", body: "업무 인수인계" })
          : route.fulfill({ status: 404, json: { detail: "첨부파일을 찾을 수 없습니다." } });
      }
      return route.fulfill({ json: { id: 48, category: "resource", title, body: "자료 확인",
        attachment_name: filename, can_remove_attachment: true, can_edit: true, author_name: "김선생",
        created_at: "2026-11-18T09:00:00Z", reply_count: 0, replies: [] } });
    });
    const url = `${BASE}/workspace/staff-board/resource/48`;
    await page.goto(url);
    const action = page.getByRole("button", { name: `${filename} 다운로드` });
    await action.click();
    await expect(page.getByRole("alert")).toContainText("파일을 받지 못했습니다.");
    await expect(page).toHaveURL(url);
    available = true;
    const downloading = page.waitForEvent("download");
    await action.click();
    expect((await downloading).suggestedFilename()).toBe(filename);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page).toHaveURL(url);
  });

  for (const width of [1366, 1100, 390]) {
    test(`자료실 두 번째 검색 결과에서 댓글·첨부 확인과 수정 후 읽던 행으로 돌아온다 (${width}px)`, async ({ page }) => {
      const filename = "금요일-야간수업-교대-준비물-및-보충수업-출결-처리-방법.txt";
      const keyword = "교대";
      const reply = { id: 8, author_name: "이선생", body: "수업 전에 자료를 확인했습니다.",
        created_at: "2026-11-18T11:00:00Z", can_edit: false, can_delete: false };
      let resource = { id: 49, category: "resource", title: "금요일 인수인계", body: "수업 준비",
        attachment_name: filename, can_edit: true, replies: [reply], reply_count: 1, author_name: "김선생",
        created_at: "2026-11-18T09:00:00Z" };
      const other = { ...resource, id: 50, title: "야간 교대 출결 확인", author_name: "박선생", attachment_name: "" };
      await page.route("**/api/v1/staffs/board/posts/**", async route => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith("/49/attachment/")) return route.fulfill({ contentType: "application/octet-stream", body: "교대 자료" });
        if (url.pathname.endsWith("/50/")) return route.fulfill({ json: other });
        if (url.pathname.endsWith("/49/")) {
          if (route.request().method() === "PATCH") resource = { ...resource, ...route.request().postDataJSON() };
          return route.fulfill({ json: resource });
        }
        const q = url.searchParams.get("q");
        const second = url.searchParams.get("page") === "2";
        const firstPage = Array.from({ length: 20 }, (_, index) => ({
          ...resource, id: index + 100, title: `교대 자료 ${index + 1}`, attachment_name: "",
        }));
        const results = q === keyword ? (second ? [resource, other] : firstPage) : [];
        return route.fulfill({ json: {
          results, count: q === keyword ? 22 : 0, next: q === keyword && !second ? "next" : null,
          previous: second ? "previous" : null,
        } });
      });
      await page.setViewportSize({ width, height: 900 });
      const list = `${BASE}/workspace/staff-board/resource`;
      await page.goto(list);
      const search = page.getByRole("searchbox", { name: "게시글 검색어" });
      await search.fill(keyword);
      await search.press("Enter");
      await expect(page.getByText("검색 결과 22건")).toBeVisible();
      const table = page.getByRole("table", { name: "자료실 목록" });
      const firstRow = table.getByRole("row").filter({ hasText: "교대 자료 1" }).first();
      if (width > 600) {
        await expect(table.getByRole("columnheader")).toHaveText(["제목", "게시판", "작성자", "작성일"]);
        const rowBox = await firstRow.boundingBox();
        expect(rowBox?.height).toBeLessThanOrEqual(48);
        const searchBox = await search.boundingBox();
        const writeBox = await page.getByRole("button", { name: "자료 올리기" }).boundingBox();
        expect(Math.abs(searchBox!.y - writeBox!.y)).toBeLessThan(8);
      }
      await page.getByRole("button", { name: "다음", exact: true }).click();
      const result = page.getByRole("link", { name: new RegExp(resource.title) });
      await expect(result).toContainText(filename);
      const row = table.getByRole("row").filter({ has: result });
      await expect(row.getByRole("cell", { name: "김선생" })).toBeVisible();
      await expect(row.getByRole("cell", { name: "자료실" })).toBeVisible();
      await expect(row.locator("time")).toHaveAttribute("datetime", resource.created_at);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await result.click();
      await expect(page.getByText(reply.body, { exact: true })).toBeVisible();
      const downloaded = page.waitForEvent("download");
      await page.getByRole("button", { name: `${filename} 다운로드` }).click();
      expect((await downloaded).suggestedFilename()).toBe(filename);
      await page.getByRole("button", { name: "글 수정" }).click();
      const revised = "금요일 수업 인수인계";
      await page.getByRole("dialog").getByLabel("제목", { exact: true }).fill(revised);
      await page.getByRole("button", { name: "수정 저장" }).click();
      await expect(page.getByRole("heading", { name: revised, exact: true })).toBeVisible();
      await page.reload();
      await page.getByRole("link", { name: "자료실 목록" }).click();
      await expect(page).toHaveURL(`${list}?q=${encodeURIComponent(keyword)}&page=2`);
      await expect(search).toHaveValue(keyword);
      const returned = page.getByRole("link", { name: new RegExp(revised) });
      await expect(returned).toBeFocused();
      await expect(returned).toBeInViewport();
      await test.info().attach(`staff-board-return-${width}`, { body: await page.screenshot(), contentType: "image/png" });
      const nextResult = page.getByRole("link", { name: new RegExp(other.title) });
      await nextResult.click();
      await expect(page.getByRole("heading", { name: other.title })).toBeVisible();
      await page.goBack();
      await expect(nextResult).toBeFocused();
      await expect(search).toHaveValue(keyword);
      const filteredUrl = page.url();
      await page.goto(filteredUrl);
      await nextResult.click();
      await expect(page.getByRole("heading", { name: other.title })).toBeVisible();
      await page.goto(filteredUrl);
      await expect(nextResult).toBeVisible();
      await expect(nextResult).not.toBeFocused();
      await search.fill("없는 파일");
      await page.getByRole("button", { name: "검색", exact: true }).click();
      await expect(page.getByText("검색 결과가 없습니다.", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "검색 초기화" }).click();
      await expect(page).toHaveURL(list);
      await expect(search).toHaveValue("");
    });
  }

  test("전체 글에서 분류를 선택하고 댓글 수정 실패 후 같은 초안을 다시 저장한다", async ({ page }) => {
    const item = { id: 17, author_name: "김선생", body: "회의에 참석합니다.", created_at: "2026-11-25T09:00:00Z",
      can_edit: true, can_delete: true };
    const post = { id: 51, category: "free", title: "겨울 학기 교직원 회의", body: "금요일 회의 일정을 확인해 주세요.",
      author_name: "이선생", created_at: item.created_at, attachment_name: "", reply_count: 1, can_edit: false,
      can_delete: false, replies: [item] };
    let failEdit = true;
    await page.route("**/api/v1/staffs/board/posts/**", async route => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/51/replies/17/") && route.request().method() === "PATCH") {
        if (failEdit) return route.fulfill({ status: 400, json: { detail: "댓글 내용을 확인해 주세요." } });
        item.body = route.request().postDataJSON().body;
        return route.fulfill({ json: item });
      }
      if (url.pathname.endsWith("/51/")) return route.fulfill({ json: post });
      return route.fulfill({ json: { count: 1, results: [post], next: null, previous: null } });
    });
    await page.goto(`${BASE}/workspace/staff-board`);
    for (const width of [1366, 1100, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const row = page.getByRole("row").filter({ has: page.getByRole("link", { name: new RegExp(post.title) }) });
      await expect(row.getByRole("cell", { name: "자유게시글" })).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      const screenshot = await page.screenshot({ path: test.info().outputPath(`staff-board-all-${width}.png`) });
      await test.info().attach(`staff-board-all-${width}`, { body: screenshot, contentType: "image/png" });
    }
    await page.getByRole("button", { name: "글쓰기", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("게시판", { exact: true }).selectOption("resource");
    await expect(dialog.locator('input[type="file"]')).toBeVisible();
    await dialog.getByRole("button", { name: "취소", exact: true }).click();
    await page.getByRole("link", { name: new RegExp(post.title) }).click();
    await expect(page.getByRole("button", { name: "글 삭제", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "댓글 수정", exact: true }).click();
    const editor = page.getByLabel("댓글 수정 내용");
    const save = page.getByRole("button", { name: "댓글 수정 저장" });
    await editor.fill("회의 자료를 준비하겠습니다.");
    await save.click();
    await expect(page.getByRole("alert")).toContainText("댓글 내용을 확인해 주세요.");
    await expect(editor).toHaveValue("회의 자료를 준비하겠습니다.");
    failEdit = false;
    await save.click();
    await expect(page.getByText("회의 자료를 준비하겠습니다.", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText("회의 자료를 준비하겠습니다.", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "전체 글 목록" })).toBeVisible();
  });

  test("간편 업무 대시보드에서 공지를 열고 하단 메뉴로 복귀한다", async ({ page }) => {
    const notice = { id: 50, category: "notice", title: "보충 수업 교실 변경", body: "2강의실을 사용하세요.",
      attachment_name: "", can_edit: false, replies: [], reply_count: 0, author_name: "김선생",
      created_at: "2026-11-18T09:00:00Z" };
    await page.route("**/api/v1/staffs/board/posts/**", async route => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/50/")) return route.fulfill({ json: notice });
      return route.fulfill({ json: { count: 1, results: [notice], next: null, previous: null } });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/workspace/mobile`);
    const panel = page.getByRole("region", { name: "학원 내부 공지" });
    await panel.getByRole("link", { name: new RegExp(notice.title) }).click();
    await expect(page).toHaveURL(`${BASE}/workspace/mobile/staff-board/notice/50`);
    await expect(page.getByRole("heading", { name: notice.title })).toBeVisible();
    const home = page.getByRole("navigation", { name: "하단 메뉴" }).getByRole("link", { name: "대시보드" });
    await expect(home).toBeVisible();
    await home.click();
    await expect(page).toHaveURL(`${BASE}/workspace/mobile`);
    await expect(panel.getByRole("link", { name: new RegExp(notice.title) })).toBeVisible();
  });

  for (const width of [1366, 390]) {
    test(`사이드바에서 업무 분류를 접고 펼쳐 상세로 바로 이동한다 ${width}px`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${BASE}/workspace/guide`, { waitUntil: "domcontentloaded" });
      const mobileMenu = page.getByRole("button", { name: "메뉴", exact: true });
      if (width === 390) await mobileMenu.click();
      const menu = page.getByRole("navigation", { name: "주요 메뉴" });
      const learning = menu.getByRole("button", { name: "학습·운영", exact: true });
      const management = menu.getByRole("button", { name: /^관리/ });
      const exam = menu.getByRole("link", { name: "시험", exact: true });
      const settings = menu.getByRole("link", { name: "설정", exact: true });
      await expect(learning).toHaveAttribute("aria-expanded", "false");
      await expect(management).toHaveAttribute("aria-expanded", "false");
      await expect(exam).toHaveCount(0);
      await learning.focus();
      await page.keyboard.press("Enter");
      await expect(learning).toHaveAttribute("aria-expanded", "true");
      await expect(page).toHaveURL(/\/workspace\/guide$/);
      await expect(exam).toBeVisible();
      await management.click();
      await expect(settings).toBeVisible();
      await expect(exam).toBeVisible();
      await expect(page).toHaveURL(/\/workspace\/guide$/);
      await management.click();
      await expect(settings).toHaveCount(0);
      await learning.click();
      await expect(exam).toHaveCount(0);
      await learning.click();
      await expect(exam).toBeVisible();
      await expect(menu.getByText("운영 현황", { exact: true })).toBeVisible();
      await expect(menu.getByText("학생·수업", { exact: true })).toBeVisible();
      const denseRows = await page.evaluate(() => matchMedia("(min-width: 1024px) and (pointer: fine)").matches);
      expect((await exam.boundingBox())!.height).toBe(denseRows ? 34 : 44);
      await expect(exam.locator("svg")).toHaveCSS("width", "16px");
      await page.screenshot({ path: info.outputPath(`sidebar-expanded-${width}.png`), fullPage: true });
      await exam.click();
      await expect(page).toHaveURL(/\/workspace\/exams$/);
      if (width === 390) await expect(menu).toBeHidden();
      await page.reload({ waitUntil: "domcontentloaded" });
      if (width === 390) await mobileMenu.click();
      await expect(learning).toHaveAttribute("aria-expanded", "true");
      await expect(exam).toHaveAttribute("aria-current", "page");
      await expect(menu.locator(".nav-item.active:visible")).toHaveCount(1);
      await expect(exam).toHaveClass(/active/);
      if (width === 390) await page.keyboard.press("Escape");
      await page.getByRole("navigation", { name: "상위 경로" }).getByRole("link", { name: "학습·운영", exact: true }).click();
      await expect(page).toHaveURL(/\/workspace\/learning$/);
      await expect(page.getByRole("heading", { name: "학습·운영", exact: true })).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }

  test("아이콘 사이드바에서 분류를 선택하면 하위 메뉴까지 펼쳐진다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 520 });
    await page.addInitScript(() => localStorage.setItem("ui.sidebar.collapsed", "1"));
    await page.goto(`${BASE}/workspace/guide`, { waitUntil: "domcontentloaded" });
    const menu = page.getByRole("navigation", { name: "주요 메뉴" });
    const learning = menu.getByRole("button", { name: "학습·운영", exact: true });
    const management = menu.getByRole("button", { name: /^관리/ });
    await expect(page.locator("html")).toHaveAttribute("data-sidebar", "collapsed");
    await learning.click();
    await expect(page.locator("html")).toHaveAttribute("data-sidebar", "expanded");
    await expect(learning).toHaveAttribute("aria-expanded", "true");
    await management.click();
    const guide = menu.getByRole("link", { name: "가이드", exact: true });
    await guide.scrollIntoViewIfNeeded();
    await expect(guide).toBeInViewport();
    await expect(page).toHaveURL(/\/workspace\/guide$/);

    const toggle = page.getByRole("button", { name: "사이드바 토글" });
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-sidebar", "collapsed");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "메뉴", exact: true }).click();
    await expect(learning.getByText("학습·운영", { exact: true })).toBeVisible();
    await learning.click();
    await expect(menu.getByRole("link", { name: "시험", exact: true })).toBeVisible();
  });

  test("PC 헤더 메뉴를 키보드로 닫으면 호출 버튼에서 업무를 이어간다", async ({ page }) => {
    await page.goto(`${BASE}/workspace/guide`);
    const profile = page.getByRole("button", { name: "프로필 메뉴", exact: true });
    for (const width of [1366, 1100]) {
      await page.setViewportSize({ width, height: 768 });
      await profile.press("Enter");
      await page.keyboard.press("Tab");
      await expect(page.getByRole("menuitem", { name: "내 프로필", exact: true })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(profile).toBeFocused();
      await expect(profile).toHaveAttribute("aria-expanded", "false");
    }
  });

  test("관리 분류 권한 조회 실패는 안내와 재시도로 복구한다", async ({ page }) => {
    const state = await installApi(page);
    state.failPermissions = true;
    await page.goto(`${BASE}/workspace/management`, { waitUntil: "domcontentloaded" });
    const main = page.getByRole("main");
    const menu = page.getByRole("navigation", { name: "주요 메뉴" });
    await expect(main.getByRole("alert")).toContainText("직원 관리 권한을 확인하지 못해");
    await expect(menu.getByRole("alert")).toContainText("직원 관리 권한을 확인하지 못했습니다.");
    const tasks = page.locator('[aria-label="관리 업무"]');
    await expect(tasks.getByRole("link", { name: /^직원 관리/ })).toHaveCount(0);
    state.failPermissions = false;
    await menu.getByRole("button", { name: "다시 시도", exact: true }).click();
    await expect(menu.getByRole("link", { name: "직원 관리", exact: true })).toBeVisible();
    await expect(tasks.getByRole("link", { name: /^직원 관리/ })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("관리 분류는 현재 권한으로 허용한 업무만 제공한다", async ({ page }) => {
    await installApi(page, "staff", false);
    await page.goto(`${BASE}/workspace/management`, { waitUntil: "domcontentloaded" });
    const menu = page.getByRole("navigation", { name: "주요 메뉴" });
    await expect(menu.getByRole("link", { name: "설정", exact: true })).toBeVisible();
    await expect(menu.getByRole("link", { name: "수납", exact: true })).toHaveCount(0);
    await expect(menu.getByRole("link", { name: "직원 관리", exact: true })).toHaveCount(0);
    const tasks = page.locator('[aria-label="관리 업무"]');
    await expect(tasks.getByRole("link", { name: /^커뮤니티/ })).toBeVisible();
    await expect(tasks.getByRole("link", { name: /^수납/ })).toHaveCount(0);
    await expect(tasks.getByRole("link", { name: /^직원 관리/ })).toHaveCount(0);
  });

  test("데스크톱에서 검색·키보드 이동·최근 사용을 복원한다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(`${BASE}/workspace/dashboard`, { waitUntil: "domcontentloaded" });

    await expect(page.getByRole("button", { name: "기능 검색" })).toBeVisible();
    await page.keyboard.press("Control+K");
    const dialog = page.getByRole("dialog", { name: "기능 검색" });
    await expect(dialog).toBeVisible();

    const search = dialog.getByRole("textbox", { name: "메뉴 검색" });
    await expect(search).toBeFocused();
    await search.fill("매뉴얼");
    await expect(dialog.getByRole("button", { name: /가이드 메인/ })).toBeVisible();
    await search.press("Enter");
    await expect(page).toHaveURL(/\/workspace\/guide(?:\/|$)/);

    await expect(page.getByRole("button", { name: "기능 검색" })).toBeVisible();
    await page.keyboard.press("Control+K");
    await expect(dialog.getByRole("heading", { name: "최근 사용" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /가이드 메인/ }).first()).toBeVisible();
    await page.keyboard.press("Escape");

    await page.reload();
    await expect(page.getByRole("button", { name: "기능 검색" })).toBeVisible();
    await page.keyboard.press("Control+K");
    await expect(dialog.getByRole("heading", { name: "최근 사용" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /가이드 메인/ }).first()).toBeVisible();
  });

  test("닫기 직후 재열기에서 지연된 native close는 최근 사용 대화상자를 닫지 않는다", async ({ page }) => {
    await page.addInitScript(() => {
      const held: Array<{ dialog: HTMLDialogElement; event: Event }> = [];
      let deferClose = true;
      document.addEventListener("close", (event) => {
        const dialog = event.target;
        if (!deferClose || !(dialog instanceof HTMLDialogElement)
          || dialog.getAttribute("aria-labelledby") !== "quick-navigation-title") return;
        event.stopImmediatePropagation();
        held.push({ dialog, event });
      }, true);
      Object.assign(window, {
        pendingNavigationCloseEvents: () => held.length,
        releaseNavigationCloseEvents: () => {
          deferClose = false;
          const events = held.splice(0);
          // Replay only actual native close events after the dialog has reopened.
          events.forEach(({ dialog, event }) => dialog.dispatchEvent(event));
          return events.length;
        },
      });
    });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(`${BASE}/workspace/dashboard`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "기능 검색" }).click();
    const dialog = page.getByRole("dialog", { name: "기능 검색" });
    const search = dialog.getByRole("textbox", { name: "메뉴 검색" });
    await expect(search).toBeFocused();
    await search.fill("매뉴얼");
    await expect(dialog.getByRole("button", { name: /가이드 메인/ })).toBeVisible();
    await search.press("Enter");
    await expect(page).toHaveURL(/\/workspace\/guide(?:\/|$)/);
    await expect(dialog).not.toBeVisible();
    await expect.poll(() => page.evaluate(() => (
      window as unknown as { pendingNavigationCloseEvents: () => number }
    ).pendingNavigationCloseEvents())).toBe(1);

    await page.keyboard.press("Control+K");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "최근 사용" })).toBeVisible();
    expect(await page.evaluate(() => (
      window as unknown as { releaseNavigationCloseEvents: () => number }
    ).releaseNavigationCloseEvents())).toBe(1);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: /가이드 메인/ }).first()).toBeVisible();

    // An actual native close still synchronizes parent state for the next shortcut.
    await dialog.evaluate((element) => new Promise<void>((resolve) => {
      element.addEventListener("close", () => {
        requestAnimationFrame(() => resolve());
      }, { once: true });
      (element as HTMLDialogElement).close();
    }));
    await expect(dialog).not.toBeVisible();
    await page.keyboard.press("Control+K");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "기능 검색" }).click();
    await expect(dialog.getByRole("heading", { name: "최근 사용" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /가이드 메인/ }).first()).toBeVisible();
  });

  test("390px에서 중복 홈 대신 기능 검색을 제공하고 가로 넘침이 없다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/workspace/mobile`, { waitUntil: "domcontentloaded" });

    await expect(page.getByTestId("tc-topbar-go-dashboard")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "기능 검색" })).toBeVisible();
    await page.getByRole("button", { name: "기능 검색" }).focus();
    await page.keyboard.press("Enter");

    const dialog = page.getByRole("dialog", { name: "기능 검색" });
    const search = dialog.getByRole("textbox", { name: "메뉴 검색" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "기능 검색 닫기" })).toBeVisible();
    await search.fill("시험 묶음");
    await expect(dialog.getByRole("button", { name: /시험 묶음 자료·메시지/ })).toBeVisible();

    const overflow = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
      dialog: document.querySelector("[data-testid='quick-navigation-dialog']")?.scrollWidth ?? 0,
    }));
    expect(overflow.document).toBeLessThanOrEqual(overflow.viewport);
    expect(overflow.dialog).toBeLessThanOrEqual(overflow.viewport);

    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
  });

  for (const width of [390, 1100, 1366]) {
    test(`업무 표현 검색으로 상담 메모 저장과 재조회까지 이어진다 ${width}px`, async ({ page }) => {
      const state = await installApi(page);
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${BASE}/workspace/guide`, { waitUntil: "domcontentloaded" });
      if (width === 390) await page.getByRole("button", { name: "메뉴", exact: true }).click();
      await page.getByRole("button", { name: "기능 검색", exact: true }).click();
      const finder = page.getByRole("dialog", { name: "기능 검색", exact: true });
      await finder.getByRole("textbox", { name: "메뉴 검색" }).fill("상담 신청");
      const target = finder.getByRole("button", { name: /상담 수신함/ });
      await expect(target).toBeVisible();
      await page.screenshot({ path: test.info().outputPath(`feature-search-${width}.png`) });
      await target.click();
      await expect(page).toHaveURL(/\/workspace\/settings\/consult$/);
      const row = page.getByRole("article", { name: "상담 요청 QA 기능 찾기", exact: true });
      await expect(row).toBeVisible();
      await row.getByRole("button", { name: "+ 메모 추가", exact: true }).click();
      await row.getByPlaceholder("처리 메모", { exact: true }).fill("검색에서 찾은 상담 업무\n다음 연락 일정");
      await row.getByRole("button", { name: "저장", exact: true }).click();
      await expect(row.getByText("검색에서 찾은 상담 업무\n다음 연락 일정", { exact: true })).toBeVisible();
      await page.reload();
      await expect(row.getByText("검색에서 찾은 상담 업무\n다음 연락 일정", { exact: true })).toBeVisible();
      expect(state.patches).toBe(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    });
  }

  test("기능 찾기는 현재 업무와 관계없이 목록을 열고 상세 검색에서 원래 모바일 화면으로 돌아온다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/workspace/mobile/guide`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "메뉴", exact: true }).click();
    await page.getByRole("navigation", { name: "선생님 메뉴" }).getByRole("button", { name: /^지원/ }).click();
    await expect(page).toHaveURL(/\/workspace\/mobile\/menu\?group=help$/);
    await expect(page.getByRole("heading", { name: "지원", exact: true })).toBeInViewport();
    await page.screenshot({ path: test.info().outputPath("teacher-menu-390.png"), fullPage: true });
    await page.getByRole("button", { name: "기능 찾기", exact: true }).click();
    await expect(page).toHaveURL(/\/workspace\/mobile\/desktop-only$/);
    await expect(page.getByRole("heading", { name: "기능 찾기", exact: true })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("feature-hub-390.png"), fullPage: true });
    await page.getByRole("searchbox", { name: "전체 기능 검색" }).fill("학생 복원");
    await expect(page.getByRole("button", { name: /삭제 학생 복원/ })).toBeVisible();
    await page.getByRole("button", { name: "기능 검색", exact: true }).click();
    const finder = page.getByRole("dialog", { name: "기능 검색" });
    await finder.getByRole("textbox", { name: "메뉴 검색" }).fill("학생 복원");
    await finder.getByRole("button", { name: /삭제 학생 복원/ }).click();
    await expect(page).toHaveURL(/\/workspace\/students\/deleted$/);
    await page.getByRole("button", { name: "메뉴", exact: true }).click();
    await page.getByRole("button", { name: "간편 업무", exact: true }).click();
    await expect(page).toHaveURL(/\/workspace\/mobile\/desktop-only$/);
  });

  test("가이드에서 세부 업무를 찾고 완료 후 같은 가이드로 복귀한다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/workspace/mobile/guide`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "기능 검색", exact: true }).click();
    const finder = page.getByRole("dialog", { name: "기능 검색" });
    await finder.getByRole("textbox", { name: "메뉴 검색" }).fill("학생 복원");
    await finder.getByRole("button", { name: /삭제 학생 복원/ }).click();
    await expect(page).toHaveURL(/\/workspace\/students\/deleted$/);
    await page.getByRole("button", { name: "메뉴", exact: true }).click();
    await page.getByRole("button", { name: "간편 업무", exact: true }).click();
    await expect(page).toHaveURL(/\/workspace\/mobile\/guide$/);
  });

  test("일반 직원은 매치업과 본인 보고서를 찾고 관리자 전용 기능은 볼 수 없다", async ({ page }) => {
    await installApi(page, "staff", false);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE}/workspace/mobile`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "기능 검색", exact: true }).click();
    const finder = page.getByRole("dialog", { name: "기능 검색" });
    for (const name of ["매치업 분석", "적중 보고서"]) {
      await expect(finder.getByRole("button", { name: new RegExp(name) })).toBeVisible();
    }
    for (const name of ["문제 매칭 제안", "확정 급여·정산 내역", "직원 급여 운영", "홈페이지 편집", "수납 템플릿"]) {
      await expect(finder.getByRole("button", { name: new RegExp(name) })).toHaveCount(0);
    }
    await expect(finder.getByRole("button", { name: /자료실 전체/ })).toBeVisible();
  });

  test("권한 조회 실패를 안내하고 검색어를 보존한 재시도 뒤 키보드로 급여 기능을 선택한다", async ({ page }) => {
    const state = await installApi(page);
    state.failPermissions = true;
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(`${BASE}/workspace/guide`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "기능 검색", exact: true }).click();
    const finder = page.getByRole("dialog", { name: "기능 검색" });
    const search = finder.getByRole("textbox", { name: "메뉴 검색" });
    await search.fill("세전 세후");
    await expect(finder.getByRole("alert")).toContainText("권한 정보를 불러오지 못해");
    await expect(finder.getByRole("button", { name: /확정 급여·정산 내역/ })).toHaveCount(0);
    await search.press("ArrowDown");
    // Shared identity observers may retry while the click is becoming actionable.
    // Keep those requests failing until the user actually clicks manual recovery.
    await finder.getByRole("button", { name: "다시 시도", exact: true }).click();
    state.failPermissions = false;
    await expect(search).toHaveValue("세전 세후");
    await expect(finder.getByRole("button", { name: /확정 급여·정산 내역/ })).toBeVisible();
    await search.press("Enter");
    await expect(page).toHaveURL(/\/workspace\/staff\/payroll-snapshot$/);
  });

});
