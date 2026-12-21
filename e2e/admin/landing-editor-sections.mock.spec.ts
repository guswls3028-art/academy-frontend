import type { Page, Route } from "@playwright/test";
import { expect, test } from "../fixtures/strictTest";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:5173").replace(/\/+$/, "");

function localJwt(): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 3600,
    tenant_code: "dnb",
    user_id: 12,
  })}.sig`;
}

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64");

const initialSections = [
  { type: "hero", enabled: true, order: 0, title: "메인 배너" },
  { type: "features", enabled: true, order: 1, title: "특징 소개" },
  { type: "contact", enabled: true, order: 2, title: "문의 정보" },
  { type: "about", enabled: false, order: 3, title: "소개" },
  { type: "faq", enabled: false, order: 4, title: "자주 묻는 질문" },
];

function landingResponse(sections = initialSections) {
  return {
    template_key: "minimal_tutor",
    is_published: false,
    draft_config: {
      brand_name: "새봄학원",
      tagline: "학생의 성장을 함께 봅니다",
      subtitle: "학원 소개",
      primary_color: "#2563EB",
      hero_image_url: "",
      logo_url: "",
      cta_text: "상담 신청",
      cta_link: "/login",
      contact: { phone: "02-123-4567", email: "", address: "서울" },
      sections: [...sections],
    },
    published_config: null,
    updated_at: "2026-08-23T09:00:00+09:00",
  };
}

async function installLandingEditor(page: Page, role = "owner", superuser = false, scenario?: { failUpload?: boolean; failSave?: boolean; conflict?: boolean; failPublish?: boolean; published?: boolean }) {
  let current = landingResponse();
  let published = scenario?.published ? current.draft_config : undefined;
  let revision = 0;
  if (scenario) {
    current.is_published = !!published;
    current.draft_config.sections.push({ type: "testimonials", enabled: true, order: 6, title: "수강 후기" });
    current.draft_config.sections.push({ type: "hero_carousel", enabled: false, order: 5, title: "추천 게시물" });
  }
  const saveBodies: Array<Record<string, unknown>> = [];
  const access = localJwt();
  await page.addInitScript(({ accessToken }) => {
    localStorage.setItem("tenant_code", "dnb");
    localStorage.setItem("access", accessToken);
    localStorage.setItem("refresh", `${accessToken}-refresh`);
    sessionStorage.setItem("tenantCode", "dnb");
  }, { accessToken: access });

  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
    const json = (body: unknown, status = 200) => route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, body: "" });
    if (pathname === "/core/program/") {
      return json({
        tenantCode: "dnb",
        display_name: "새봄학원",
        ui_config: { login_title: "새봄학원" },
        feature_flags: {},
        is_active: true,
      });
    }
    if (pathname === "/core/me/") {
      return json({
        id: 12,
        username: role,
        name: role === "owner" ? "학원장" : "검증 조교",
        is_staff: true,
        is_superuser: superuser,
        tenantRole: role,
        must_change_password: false,
        first_login_guide_required: false,
      });
    }
    if (pathname === "/core/landing/templates/") {
      return json({
        templates: [{
          key: "minimal_tutor",
          name: "미니멀 튜터",
          description: "간결한 학원 소개",
          mood: "clean",
          preview_color: "#2563EB",
        }],
      });
    }
    if (pathname === "/core/landing/admin/" && request.method() === "PUT") {
      const body = request.postDataJSON() as Record<string, unknown>;
      saveBodies.push(body);
      if (scenario?.failSave) return json({ detail: ["초안을 저장할 수 없습니다."] }, 400);
      if (scenario?.conflict || body.expected_updated_at !== current.updated_at) return json({ detail: "다른 관리자가 수정했습니다." }, 409);
      revision += 1;
      current = {
        ...current,
        updated_at: new Date(Date.UTC(2026, 11, 10, 0, 0, revision)).toISOString(),
        draft_config: body.draft_config as typeof current.draft_config,
      };
      return json(current);
    }
    if (pathname === "/core/landing/admin/") return json({ ...current, published_config: published ?? null });
    if (pathname === "/core/landing/publish/") {
      if (request.postDataJSON().expected_updated_at !== current.updated_at) return json({ detail: "게시 충돌" }, 409);
      if (scenario?.failPublish) return json({ detail: "게시 준비에 실패했습니다." }, 503);
      published = current.draft_config;
      current.is_published = true;
      return json({ is_published: true, updated_at: current.updated_at });
    }
    if (pathname === "/core/landing/public/") return json({ has_landing: !!published, template_key: current.template_key, config: published });
    if (pathname === "/core/landing/upload-image/") {
      expect(request.postDataBuffer()?.toString("latin1")).toContain("asset");
      if (scenario?.failUpload) return json({ detail: "사진 업로드 실패" }, 400);
      return json({ url: "/studio-qa.png", key: "test", field: "asset" });
    }
    if (pathname === "/core/landing/has-published/") return json({ has_published: !!published });
    if (pathname === "/landing-public/videos/capabilities/") return json({ can_publish: false });
    return json({ count: 0, next: null, previous: null, results: [] });
  });
  await page.route("**/studio-qa.png", route => route.fulfill({ contentType: "image/png", body: png }));
  return saveBodies;
}

async function activeTypes(page: Page): Promise<string[]> {
  return page
    .getByTestId("landing-section-organizer")
    .locator("ol [data-section-type]")
    .evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.sectionType || ""));
}

test.use({ serviceWorkers: "block", navigationTimeout: 60_000 });

for (const width of [1366, 1100, 390]) {
  test("맞춤 디자인 요청, 중복 방지, 초안 유지와 답변 재조회 " + width + "px", async ({ page }) => {
    await page.setViewportSize({ width, height: 860 });
    const saves = await installLandingEditor(page, width === 390 ? "admin" : "owner");
    const btn = (name: string) => page.getByRole("button", { name, exact: true });
    const dialog = page.getByRole("dialog", { name: "맞춤 디자인 요청", exact: true });
    const posts: { content: string; idempotency_key: string; subject: string; type: string }[] = [];
    const uploads: string[] = [];
    let answered = false;
    let reads = 0;
    const file = { name: "sample.png", mimeType: "image/png", buffer: png };
    const ticket = () => ({
      source: "support", inquiry_type: "feedback", id: 77, tenant_code: "dnb", subject: posts[0]?.subject,
      content: posts[0]?.content, author_display_name: "선생님", created_at: "2026-12-18T12:00:00Z",
      status: answered ? "resolved" : "open",
      attachments: uploads.length ? [{ id: 8, original_name: file.name }] : [],
      replies: answered ? [{ id: 9, content: "메뉴 구성을 확인했습니다.", is_platform_reply: true }] : [],
    });
    await page.route("**/api/v1/community/support/**", route => {
      const req = route.request();
      if (req.method() === "POST") {
        posts.push(req.postDataJSON());
        if (posts.length === 1) return route.fulfill({ status: 503, json: {} });
        return route.fulfill({ json: ticket() });
      }
      const params = new URL(req.url()).searchParams;
      expect(params.get("type")).toBe("feedback");
      expect(params.get("topic")).toBe("landing-design");
      if (++reads === 1) return route.fulfill({ status: 400, json: {} });
      return route.fulfill({ json: { results: [
        ticket(), { ...ticket(), id: 78, tenant_code: "other", content: "다른 학원의 요청" },
        { ...ticket(), id: 79, subject: "일반 피드백", content: "일반 피드백 내용" },
      ] } });
    });
    await page.route("**/api/v1/community/posts/77/attachments/", route => {
      const data = route.request().postDataBuffer()?.toString("latin1") ?? "";
      expect(data).toContain('filename="sample.png"');
      uploads.push(data.match(/name="idempotency_key"\r\n\r\n([\w-]+)/)?.[1] ?? "");
      if (uploads.length === 1) return route.fulfill({ status: 400, json: {} });
      return route.fulfill({ json: [{ id: 8, original_name: file.name }] });
    });
    await page.goto(BASE + "/workspace/settings/landing", { waitUntil: "domcontentloaded" });
    await expect(btn("맞춤 디자인 요청")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("link", { name: "아임웹" })).toHaveAttribute("href", "https://imweb.me/theme");
    await page.screenshot({ path: test.info().outputPath("design-settings-" + width + ".png") });
    await btn("첫 화면").click();
    await page.getByLabel("한 줄 소개").fill("편집 중인 초안");
    await btn("맞춤 디자인 요청").click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("link")).toHaveCount(4);
    for (const link of await dialog.getByRole("link").all()) {
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
      await expect(link).toHaveAttribute("target", "_blank");
    }
    await expect(dialog.getByRole("link", { name: "Framer" })).toHaveAttribute("href", /framer\.com\/marketplace/);
    await expect(btn("요청 보내기")).toBeInViewport();
    await expect(dialog.getByText(/같은 학원 교직원/)).toBeInViewport();
    await expect(dialog.getByRole("button", { name: /이미지 추가/ })).toBeInViewport();
    expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: test.info().outputPath("design-form-" + width + ".png") });
    await btn("요청 보내기").click();
    await expect(dialog.getByRole("alert")).toContainText("하나 이상");
    const link = dialog.getByLabel("참고 주소", { exact: true });
    for (const invalid of ["javascript:alert(1)", "https://id:pw@example.com/"]) {
      await link.fill(invalid);
      await btn("요청 보내기").click();
      await expect(dialog.getByRole("alert")).toContainText("http");
    }
    await link.fill("https://example.com/theme?one=1&two=2");
    await dialog.getByLabel("분위기와 색상").fill("차분한 <남색>");
    await dialog.getByLabel("메뉴와 기능").fill("시간표, 상담");
    await dialog.getByLabel("추가 요청").fill("가장 먼저 수업을 보여 주세요.");
    const input = dialog.locator('input[aria-label="참고 이미지"]');
    await input.setInputFiles([file, file, file, file]);
    await expect(dialog.getByRole("alert")).toContainText("최대 3장");
    expect(posts).toHaveLength(0);
    await input.setInputFiles(file);
    await btn("sample.png 삭제").click();
    await input.setInputFiles(file);
    await btn("편집기로 돌아가기").click();
    await expect(dialog).toBeHidden();
    await btn("디자인 요청 이어 쓰기").click();
    await expect(dialog.getByLabel("메뉴와 기능")).toHaveValue("시간표, 상담");
    await btn("요청 보내기").click();
    await expect(dialog.getByRole("alert")).toContainText("접수를 확인하지 못했습니다");
    await btn("요청 보내기").click();
    await expect(dialog.getByRole("alert")).toContainText("본문은 접수");
    await expect(link).toBeDisabled();
    await btn("이미지만 다시 보내기").click();
    await expect(dialog.getByText(/디자인 요청을 접수했습니다/)).toBeVisible();
    await expect(dialog.getByRole("alert")).toContainText("내역을 불러오지 못했습니다");
    await btn("다시 시도").click();
    await expect(dialog.getByText("답변 대기")).toBeVisible();
    await expect(dialog).toContainText("차분한 <남색>");
    await expect(dialog).not.toContainText("다른 학원의 요청");
    await expect(dialog).not.toContainText("일반 피드백 내용");
    expect(posts).toHaveLength(2);
    expect(posts[0]).toEqual(posts[1]);
    expect(posts[0]).toMatchObject({ type: "feedback", subject: "[홈페이지 디자인 요청]",
      idempotency_key: expect.stringMatching(/^[\w-]{16,80}$/) });
    expect(posts[0].content).toContain("참고 주소\nhttps://example.com/theme?one=1&amp;two=2");
    expect(posts[0].content).toContain("차분한 &lt;남색&gt;");
    expect(uploads).toEqual([expect.stringMatching(/^[\w-]{16,80}$/), uploads[0]]);
    expect(uploads[0]).not.toBe(posts[0].idempotency_key);
    await btn("편집기로 돌아가기").click();
    await expect(dialog).toBeHidden();
    expect(saves).toHaveLength(0);
    await expect(page.getByLabel("한 줄 소개")).toHaveValue("편집 중인 초안");
    await btn("초안 저장").click();
    await expect(page.getByText(/초안이 저장되었습니다/)).toBeVisible();
    expect(JSON.stringify(saves)).not.toContain("https://example.com/theme");
    answered = true;
    await page.reload({ waitUntil: "domcontentloaded" });
    await btn("맞춤 디자인 요청").click();
    await btn("요청 내역").click();
    await expect(dialog.getByText("답변 완료")).toBeVisible();
    await expect(dialog).toContainText("메뉴 구성을 확인했습니다.");
    await expect(dialog).toContainText("sample.png");
    await page.screenshot({ path: test.info().outputPath("design-history-" + width + ".png") });
  });
}

test.describe("홈페이지 모듈 순서 편집", () => {
  for (const width of [1366, 390]) {
    test(`조교가 홈페이지 편집 주소를 직접 열어도 비공개 설정을 요청하지 않는다 ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await installLandingEditor(page, "staff", width === 1366);
      const requests: string[] = [];
      page.on("request", req => {
        if (new URL(req.url()).pathname === "/api/v1/core/landing/admin/") requests.push(req.method());
      });
      await page.goto(`${BASE}/workspace/settings/landing?prefill_hero_post=42`, { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/workspace\/settings\/profile$/, { timeout: 60_000 });
      await expect(page.getByTestId("landing-section-organizer")).toHaveCount(0);
      expect(requests).toEqual([]);
    });
  }

  test("현재 공개 흐름과 모듈 라이브러리를 구분하고 저장 후 유지한다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    const saveBodies = await installLandingEditor(page);
    await page.goto(`${BASE}/workspace/settings/landing`, { waitUntil: "domcontentloaded" });

    const organizer = page.getByTestId("landing-section-organizer");
    await expect(organizer).toBeVisible({ timeout: 60_000 });
    await expect(organizer.getByRole("heading", { name: "현재 보이는 모듈" })).toBeVisible();
    await expect(organizer.getByRole("heading", { name: "모듈 라이브러리" })).toBeVisible();
    await expect(organizer).toContainText("3개 모듈 사용 중");
    expect(await activeTypes(page)).toEqual(["hero", "features", "contact"]);

    await organizer.getByRole("button", { name: "특징 소개 아래로 이동" }).click();
    expect(await activeTypes(page)).toEqual(["hero", "contact", "features"]);
    const aboutLibraryCard = organizer.locator('article[data-section-type="about"]');
    await aboutLibraryCard.getByRole("button", { name: "홈페이지에 추가" }).click();
    expect(await activeTypes(page)).toEqual(["hero", "contact", "features", "about"]);
    await organizer.locator('li[data-section-type="hero"]').getByRole("button", { name: "홈페이지에서 빼기" }).click();
    expect(await activeTypes(page)).toEqual(["contact", "features", "about"]);
    await expect(organizer.locator('article[data-section-type="hero"]')).toBeVisible();

    await page.getByRole("button", { name: "초안 저장", exact: true }).click();
    await expect(page.getByText(/초안이 저장되었습니다/)).toBeVisible();
    expect(saveBodies).toHaveLength(1);
    const savedConfig = saveBodies[0].draft_config as { sections: Array<{ type: string; enabled: boolean; order: number }> };
    expect(savedConfig.sections.map(({ type, enabled, order }) => ({ type, enabled, order }))).toEqual([
      { type: "contact", enabled: true, order: 0 },
      { type: "features", enabled: true, order: 1 },
      { type: "about", enabled: true, order: 2 },
      { type: "hero", enabled: false, order: 3 },
      { type: "faq", enabled: false, order: 4 },
    ]);

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("landing-section-organizer")).toBeVisible({ timeout: 60_000 });
    expect(await activeTypes(page)).toEqual(["contact", "features", "about"]);
    await page.screenshot({ path: "test-results/landing-editor-sections/active-flow-1366.png", fullPage: true });
  });

  test("390px에서도 공개 순서와 추가 동작이 가로로 잘리지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installLandingEditor(page);
    await page.goto(`${BASE}/workspace/settings/landing`, { waitUntil: "domcontentloaded" });

    const organizer = page.getByTestId("landing-section-organizer");
    await expect(organizer).toBeVisible({ timeout: 60_000 });
    await expect(organizer.locator('li[data-section-type="features"]')).toBeVisible();
    await expect(organizer.locator('article[data-section-type="about"]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    await organizer.locator('article[data-section-type="about"]').getByRole("button", { name: "홈페이지에 추가" }).click();
    await expect(organizer.locator('li[data-section-type="about"]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: "test-results/landing-editor-sections/mobile-390.png", fullPage: true });
  });
});

for (const width of [1366, 1100, 390]) {
  test("템플릿 · 사진 · 메뉴 · 게시물은 명시적 게시 후에만 반영된다 " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const scenario = { published: true, failSave: true, failPublish: false, conflict: false };
    const saves = await installLandingEditor(page, "owner", false, scenario);
    let attempts = 0;
    page.on("request", req => { if (new URL(req.url()).pathname === "/api/v1/core/landing/publish/") attempts++; });
    const editor = BASE + "/workspace/settings/landing";
    const btn = (name: string) => page.getByRole("button", { name, exact: true });
    const preview = page.frameLocator("iframe[title='홈페이지 미리보기']");
    const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.goto(editor, { waitUntil: "domcontentloaded" });
    const portrait = page.getByRole("button", { name: /강사 소개형/ });
    const classroom = page.getByRole("button", { name: /수업 현장형/ });
    await expect(portrait).toBeVisible({ timeout: 60_000 });
    const currentSettings = page.getByRole("navigation", { name: "설정 메뉴" }).getByRole("link", { name: "홈페이지" });
    await expect(currentSettings).toBeInViewport({ ratio: .99 });
    await portrait.click();
    await noOverflow();
    if (width > 900) await expect(preview.locator('[data-layout="portrait"]')).toBeVisible();
    await page.screenshot({ path: "test-results/studio/design-" + width + ".png" });
    if (width === 1366) {
      await preview.locator("[data-empty-photo]").click();
      await expect(btn("첫 화면")).toHaveAttribute("aria-pressed", "true");
    } else await btn("첫 화면").click();
    await page.getByLabel("한 줄 소개").fill("질문으로 시작하는 수업");
    await page.locator('input[type="file"][aria-label="대표 사진"]').setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: png });
    await expect(btn("사진 1 교체")).toBeVisible();
    await btn("디자인").click();
    await classroom.click();
    await page.locator("fieldset").getByRole("button", { name: "메뉴", exact: true }).click();
    await page.getByLabel("게시판 메뉴 이름").fill("우리 소식");
    await btn("게시판 위로 이동").click();
    await btn("게시물").click();
    await btn("홈페이지에 표시").click();
    await btn("＋ 게시물 추가").click();
    await page.getByLabel("게시물 제목").fill("겨울방학 수업 일정");
    await page.getByLabel("게시물 내용").fill("새로운 수업을 소개합니다. ".repeat(12));
    await noOverflow();
    await page.screenshot({ path: "test-results/studio/posts-" + width + ".png" });
    if (width === 390) await btn("미리보기").click();
    await expect(preview.getByText("겨울방학 수업 일정")).toBeVisible();
    await expect(preview.locator('[data-layout="classroom"] img')).toHaveAttribute("src", "/studio-qa.png");
    if (width === 390) await btn("편집").click();
    await btn("변경사항 게시").click();
    await expect(page.getByText("초안을 저장할 수 없습니다.")).toBeVisible();
    expect(attempts).toBe(0);
    scenario.failSave = false;
    await btn("초안 저장").click();
    await expect(page.getByText(/초안이 저장되었습니다/)).toBeVisible();
    expect(saves).toHaveLength(2);
    await page.goto(BASE + "/landing", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("학생의 성장을 함께 봅니다").first()).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("[data-studio]")).toHaveCount(0);
    await page.goto(editor, { waitUntil: "domcontentloaded" });
    await expect(classroom).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
    await btn("첫 화면").click();
    await expect(page.getByLabel("한 줄 소개")).toHaveValue("질문으로 시작하는 수업");
    await page.getByLabel("한 줄 소개").fill("원리를 발견하는 과학 수업");
    scenario.failPublish = true;
    await btn("변경사항 게시").click();
    await expect(page.getByText("게시 준비에 실패했습니다.")).toBeVisible();
    scenario.failPublish = false;
    await btn("변경사항 게시").click();
    await expect(page.getByText(/게시했습니다\. 공개/)).toBeVisible();
    expect(saves).toHaveLength(3);
    await page.goto(BASE + "/landing", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "원리를 발견하는 과학 수업" })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("겨울방학 수업 일정")).toBeVisible();
    await expect(page.locator('img[src*="/tenants/tchul/"],img[src*="/tenants/godmin/"]')).toHaveCount(0);
    await noOverflow();
    const editLink = page.getByTestId("landing-inline-editor-fab");
    await expect(editLink).toBeVisible();
    await expect(editLink).toHaveAttribute("href", "/workspace/settings/landing");
    const editRect = await editLink.boundingBox();
    const menuRect = await page.getByTestId("landing-nav-top-board").boundingBox();
    expect(editRect!.y + editRect!.height).toBeLessThanOrEqual(menuRect!.y);
    await page.screenshot({ path: "test-results/studio/public-" + width + ".png" });
    if (width < 1200) {
      await page.getByTestId("landing-nav-burger").click();
      await expect(page.getByTestId("landing-nav-item-shortcuts-board")).toHaveText("우리 소식");
      await page.getByTestId("landing-nav-item-shortcuts-board").click();
    } else {
      await expect(page.locator(".landing-nav-inline button").first()).toHaveText("우리 소식");
      await page.getByTestId("landing-nav-top-board").click();
    }
    await expect(page).toHaveURL(/\/landing\/board$/);
  });
}

test("다른 관리자가 저장한 초안은 덮어쓰지 않는다", async ({ page }) => {
  await installLandingEditor(page, "owner", false, { conflict: true });
  await page.goto(BASE + "/workspace/settings/landing", { waitUntil: "domcontentloaded" });
  const tab = page.getByRole("button", { name: "첫 화면", exact: true });
  await expect(tab).toBeVisible({ timeout: 60_000 });
  await tab.click();
  await page.getByLabel("한 줄 소개").fill("내가 입력한 문장");
  await page.getByRole("button", { name: "게시하기" }).click();
  await expect(page.getByText("다른 관리자가 수정했습니다.")).toBeVisible();
  await expect(page.getByLabel("한 줄 소개")).toHaveValue("내가 입력한 문장");
  await expect(page.getByRole("button", { name: "최신 초안 불러오기" })).toBeVisible();
});

test("사진 업로드 재시도와 이동 취소 후 게시물 사진·순서를 복구한다", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  const scenario = { failUpload: true };
  await installLandingEditor(page, "admin", false, scenario);
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto(BASE + "/workspace/settings/landing", { waitUntil: "domcontentloaded" });
  const layout = page.getByRole("button", { name: /수업 현장형/ });
  await expect(layout).toBeVisible({ timeout: 60_000 });
  await layout.click();
  await btn("게시물").click();
  await btn("＋ 게시물 추가").click();
  const titles = page.getByLabel("게시물 제목");
  await titles.first().fill("실험 사진");
  await page.locator('input[type="file"][aria-label="게시물 사진"]').setInputFiles({ name: "post.png", mimeType: "image/png", buffer: png });
  await expect(page.getByText(/사진을 올리지 못했습니다/)).toBeVisible();
  scenario.failUpload = false;
  await btn("재시도").click();
  await expect(btn("게시물 사진 교체")).toBeVisible();
  await btn("＋ 게시물 추가").click();
  await titles.last().fill("개강 안내");
  await btn("항목 2 위로 이동").click();
  let warned = false;
  page.once("dialog", async dialog => {
    warned = dialog.message().includes("저장하지 않은 홈페이지");
    await dialog.dismiss();
  });
  await page.getByRole("navigation", { name: "설정 메뉴" }).getByRole("link", { name: "테마" }).click();
  await expect.poll(() => warned).toBe(true);
  await expect(titles.first()).toHaveValue("개강 안내");
  await btn("게시하기").click();
  await expect(page.getByText(/게시했습니다\. 공개/)).toBeVisible();
  await page.goto(BASE + "/landing", { waitUntil: "domcontentloaded" });
  const posts = page.locator('section[data-stype="hero_carousel"] article');
  await expect(posts.locator("h3")).toHaveText(["개강 안내", "실험 사진"]);
  await expect(posts.last().locator("img")).toHaveAttribute("src", "/studio-qa.png");
  await page.getByTestId("landing-inline-editor-fab").click();
  await btn("게시물").click();
  await expect(titles.last()).toHaveValue("실험 사진");
  await expect(btn("게시물 사진 교체")).toBeVisible();
});
