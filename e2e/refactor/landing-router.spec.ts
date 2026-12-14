import type { Page } from "@playwright/test";
import { test, expect } from "../fixtures/strictTest";
import { waitForRenderSettled } from "../helpers/wait";

function resolveLocalBase(): string {
  const explicit = process.env.E2E_LANDING_BASE_URL || process.env.E2E_LOCAL_BASE_URL;
  if (explicit) return explicit.replace(/\/+$/, "");

  const e2eBase = process.env.E2E_BASE_URL || "";
  try {
    const host = new URL(e2eBase).hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1") {
      return e2eBase.replace(/\/+$/, "");
    }
  } catch {
    // Fall through to the default local dev server.
  }

  return "http://127.0.0.1:5174";
}

const BASE = resolveLocalBase();

function localJwt(userId: number): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({
    exp: Math.floor(Date.now() / 1000) + 3600,
    tenant_code: "dnb",
    user_id: userId,
  })}.sig`;
}

const landingConfig = {
  brand_name: "테스트 아카데미",
  tagline: "구조 리팩토링 검증",
  subtitle: "랜딩 route island가 공개 홈과 하위 페이지를 독립적으로 렌더합니다.",
  primary_color: "#2563EB",
  hero_image_url: "",
  logo_url: "",
  cta_text: "상담 문의",
  cta_link: "#contact",
  contact: {
    phone: "02-0000-0000",
    email: "test@example.com",
    address: "서울시 테스트구",
  },
  sections: [
    {
      type: "hero",
      enabled: true,
      order: 1,
      title: "구조 리팩토링 검증",
      description: "라우터 분리 검증용 히어로",
    },
    {
      type: "features",
      enabled: true,
      order: 2,
      title: "검증 포인트",
      items: [
        {
          icon: "check",
          title: "독립 라우터",
          description: "AppRouter가 랜딩 페이지 묶음을 직접 소유하지 않습니다.",
        },
      ],
    },
    {
      type: "contact",
      enabled: true,
      order: 3,
      title: "문의",
    },
  ],
  template_key: "minimal_tutor",
};

async function stubLandingPublic(page: Page, config = landingConfig) {
  await page.route("**/api/v1/core/landing/public/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        has_landing: true,
        template_key: "minimal_tutor",
        config,
      }),
    });
  });
}

async function stubLandingBootstrap(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("tenant_code", "dnb");
    try { sessionStorage.setItem("tenantCode", "dnb"); } catch { /* ignore */ }
  });

  await page.route("**/api/v1/core/program/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        tenantCode: "dnb",
        display_name: "테스트 아카데미",
        ui_config: { login_title: "테스트 아카데미" },
        feature_flags: {},
        is_active: true,
      }),
    });
  });

  await stubLandingPublic(page);

  await page.route("**/api/v1/core/landing/testimonial/public/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ items: [] }),
    });
  });

  await page.route("**/api/v1/landing-public/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const body = pathname.endsWith("/reviews/summary/")
      ? { count: 0, average: 0, distribution: {} }
      : { count: 0, next: null, previous: null, results: [] };

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
}

async function authenticateLandingUser(page: Page, userId = 12, role = "teacher", superuser = false) {
  const token = localJwt(userId);
  await page.addInitScript(({ access }) => {
    localStorage.setItem("access", access);
    localStorage.setItem("refresh", `${access}-refresh`);
  }, { access: token });
  await page.route("**/api/v1/core/me/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: userId,
        username: `dnb-teacher-${userId}`,
        name: "담당 강사",
        is_staff: role === "teacher" || role === "staff",
        is_superuser: superuser,
        tenantRole: role,
        must_change_password: false,
        first_login_guide_required: false,
      }),
    });
  });
}

test.describe("landing route island", () => {
  test.beforeEach(async ({ page }) => {
    await stubLandingBootstrap(page);
  });

  for (const width of [1366, 390]) {
    test(`조교에게 본인 보고서만 안내하고 홈페이지 편집과 게시 관리를 차단한다 ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await authenticateLandingUser(page, 12, "staff", width === 1366);
      const editRequests: string[] = [];
      await page.route("**/api/v1/core/landing/admin/", async route => {
        editRequests.push(route.request().method());
        await route.fulfill({ status: 403, json: { detail: "권한이 없습니다." } });
      });
      await page.goto(`${BASE}/landing?edit=1`, { waitUntil: "domcontentloaded" });
      await page.getByTestId("landing-role-fab-toggle").click();
      await expect(page.getByTestId("landing-fab-matchup-console")).toHaveAttribute("href", "/workspace/storage/hit-reports");
      await expect(page.getByTestId("landing-fab-landing-edit")).toHaveCount(0);
      await expect(page.getByTestId("landing-fab-matchup-publish")).toHaveCount(0);
      await page.goto(`${BASE}/landing/admin/matchup-board`, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "접근 권한이 없습니다" })).toBeVisible();
      expect(editRequests).toEqual([]);
    });
  }

  for (const kind of ["board", "reviews"] as const) test(`${kind} 사진 실패 후 파일을 유지하고 저장·새로고침까지 완료한다`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await authenticateLandingUser(page, 12, "student");
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64");
    const key = `landing-public/reviews/1/users/12/${"a".repeat(64)}.png`;
    const photoUrl = "https://photo.example.test/signed.png";
    let uploads = 0;
    let creates = 0;
    let photoReads = 0;
    let stored: Record<string, unknown> = {};
    const detail = () => ({ id: 778, title: "사진 저장 확인", content: "사진 저장을 확인하는 본문입니다.", category: "free", status: kind === "board" ? "published" : "pending", rating: 5, display_name: "학생", author_role: "student", created_at: "2026-10-25T00:00:00Z", is_owner_or_author: true, is_liked_by_me: false, is_anonymous: false, like_count: 0, reply_count: 0, view_count: 1, ...stored, photos: [photoUrl], meta: { photos: [photoUrl] } });
    await page.route(photoUrl, route => { photoReads += 1; return route.fulfill({ contentType: "image/png", body: photoReads === 1 ? Buffer.from("temporary image decode failure") : png }); });
    await page.route("**/api/v1/landing-public/uploads/review-photo/", route => {
      uploads += 1;
      return route.fulfill({ status: uploads === 1 ? 503 : 201, json: uploads === 1 ? { detail: "사진 저장 연결 오류" } : { key, url: photoUrl } });
    });
    await page.route(`**/api/v1/landing-public/${kind}/`, route => {
      creates += 1;
      stored = route.request().postDataJSON();
      return route.fulfill({ status: 201, json: detail() });
    });
    await page.route(`**/api/v1/landing-public/${kind}/778/`, route => {
      expect(route.request().headers().authorization).toMatch(/^Bearer /);
      return route.fulfill({ json: detail() });
    });
    await page.route("**/api/v1/landing-public/board/778/view/", route => route.fulfill({ json: { view_count: 1 } }));
    await page.goto(`${BASE}/landing/${kind}/write`, { waitUntil: "domcontentloaded" });
    if (kind === "board") {
      await page.getByTestId("board-write-title").fill("사진 저장 확인");
      await page.locator(".ProseMirror").fill("사진 저장을 확인하는 본문입니다.");
      await page.locator('input[accept="image/*"]').setInputFiles({ name: "사진.png", mimeType: "image/png", buffer: png });
    } else {
      await page.getByTestId("review-write-content").fill("사진 저장을 확인하는 본문입니다.");
      await page.getByLabel("사진 첨부", { exact: true }).setInputFiles({ name: "사진.png", mimeType: "image/png", buffer: png });
    }
    await expect(page.getByAltText("사진.png 미리보기")).toBeVisible();
    const submit = page.getByTestId(kind === "board" ? "board-write-submit" : "review-write-submit");
    await submit.click();
    await expect(page.getByText("사진 저장 연결 오류", { exact: false })).toBeVisible();
    expect(creates).toBe(0);
    await expect(page.getByAltText("사진.png 미리보기")).toBeVisible();
    await submit.click();
    await expect(page).toHaveURL(new RegExp(`/landing/${kind}/778$`));
    await page.getByRole("button", { name: "사진 다시 보기", exact: true }).click();
    await expect.poll(() => page.getByAltText("첨부 사진 1", { exact: true }).evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
    expect(creates).toBe(1);
    expect(uploads).toBe(2);
    expect(kind === "board" ? (stored.meta as { photos: string[] }).photos : stored.photos).toEqual([key]);
    await page.reload();
    const image = page.getByAltText("첨부 사진 1", { exact: true });
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });

  test("공개 글 작성자는 사진 수정 실패 후 업로드를 반복하지 않고 같은 초안을 저장한다", async ({ page }) => {
    await authenticateLandingUser(page, 12, "student");
    let uploads = 0;
    let patches = 0;
    const key = `landing-public/reviews/1/users/12/${"b".repeat(64)}.png`;
    const post = { id: 778, title: "내 글", content: "<p>기존 본문</p>", category: "free", is_anonymous: false, is_owner_or_author: true, meta: { custom: "preserve" } };
    await page.route("**/api/v1/landing-public/board/778/", route => {
      expect(route.request().headers().authorization).toMatch(/^Bearer /);
      if (route.request().method() === "PATCH") {
        patches += 1;
        expect(route.request().postDataJSON().meta).toMatchObject({ custom: "preserve", photos: [key] });
        return route.fulfill({ status: patches === 1 ? 503 : 200, json: patches === 1 ? { detail: "본문 저장 연결 오류" } : post });
      }
      return route.fulfill({ json: post });
    });
    await page.route("**/api/v1/landing-public/uploads/review-photo/", route => { uploads += 1; return route.fulfill({ status: 201, json: { key, url: "https://photo.example.test/photo.png" } }); });
    await page.goto(`${BASE}/landing/board/778/edit`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("board-edit-title")).toHaveValue("내 글");
    await page.locator('input[accept="image/*"]').setInputFiles({ name: "추가.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64") });
    await page.getByTestId("board-edit-submit").click();
    await expect(page.getByText("본문 저장 연결 오류")).toBeVisible();
    await expect(page.getByTestId("board-edit-title")).toHaveValue("내 글");
    await page.getByTestId("board-edit-submit").click();
    await expect(page).toHaveURL(/\/landing\/board\/778$/);
    expect(uploads).toBe(1);
    expect(patches).toBe(2);
  });

  test("학원 커뮤니티는 사진 응답 유실과 reload 뒤에도 같은 글·배치로 재시도한다", async ({ page }) => {
    await authenticateLandingUser(page);
    let creates = 0;
    const keys: string[] = [];
    await page.route("**/api/v1/community/posts/", route => { creates += 1; return route.fulfill({ status: 201, json: { id: 779 } }); });
    await page.route("**/api/v1/community/posts/779/attachments/", route => {
      keys.push(route.request().postDataBuffer()?.toString("latin1").match(/name="idempotency_key"\r\n\r\n([^\r\n]+)/)?.[1] ?? "");
      return route.fulfill({ status: keys.length === 1 ? 503 : 201, json: keys.length === 1 ? { detail: "첨부 응답 유실" } : [] });
    });
    await page.route("**/api/v1/community/posts/779/", route => route.fulfill({ json: { id: 779, post_type: "board", title: "복구 글", content: "복구 본문", attachments: [], replies: [], mappings: [] } }));
    await page.route("**/api/v1/community/posts/779/replies/", route => route.fulfill({ json: [] }));
    await page.route("**/api/v1/community/posts/779/neighbors/", route => route.fulfill({ json: {} }));
    await page.goto(`${BASE}/landing/community/board/write`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("landing-community-write-title").fill("복구 글");
    await page.getByTestId("landing-community-write-content").fill("복구 본문");
    const file = { name: "복구.png", mimeType: "image/png", buffer: Buffer.from("photo") };
    await page.getByTestId("landing-community-write-files").setInputFiles(file);
    await page.getByTestId("landing-community-write-submit").click();
    await expect(page.getByRole("alert")).toContainText("글은 저장됐습니다.");
    await page.reload();
    await page.getByRole("button", { name: "이어 작성", exact: true }).click();
    await page.getByTestId("landing-community-write-files").setInputFiles(file);
    await page.getByTestId("landing-community-write-submit").click();
    await expect(page).toHaveURL(/\/landing\/community\/board\/posts\/779$/);
    expect(creates).toBe(1);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe("");
    expect(keys[1]).toBe(keys[0]);
  });

  test("renders the public landing home through the isolated router", async ({ page }) => {
    await page.goto(`${BASE}/landing`, { waitUntil: "domcontentloaded" });
    await waitForRenderSettled(page);

    await expect(page).toHaveURL(/\/landing$/);
    await expect(page.getByRole("heading", { name: "구조 리팩토링 검증" })).toBeVisible();
    await expect(page.getByTestId("landing-hero-primary-cta")).toBeVisible();
  });

  test("recovers the public home from one transient landing API failure", async ({ page }) => {
    let attempts = 0;
    await page.unroute("**/api/v1/core/landing/public/**");
    await page.route("**/api/v1/core/landing/public/**", async (route) => {
      attempts += 1;
      if (attempts === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ detail: "temporarily unavailable" }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          has_landing: true,
          template_key: "minimal_tutor",
          config: landingConfig,
        }),
      });
    });

    await page.goto(`${BASE}/landing`, { waitUntil: "domcontentloaded" });

    await expect(page).toHaveURL(/\/landing$/);
    await expect(page.getByRole("heading", { name: "구조 리팩토링 검증" })).toBeVisible();
    expect(attempts).toBe(2);
  });

  test("keeps a repeated landing API failure distinct from an unpublished home", async ({ page }, testInfo) => {
    let attempts = 0;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.unroute("**/api/v1/core/landing/public/**");
    await page.route("**/api/v1/core/landing/public/**", async (route) => {
      attempts += 1;
      if (attempts <= 3) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ detail: "temporarily unavailable" }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          has_landing: true,
          template_key: "minimal_tutor",
          config: landingConfig,
        }),
      });
    });

    await page.goto(`${BASE}/landing`, { waitUntil: "domcontentloaded" });

    await expect(page).toHaveURL(/\/landing$/);
    await expect(page.getByRole("heading", { name: "홈페이지 연결이 잠시 원활하지 않습니다" })).toBeVisible();
    const retryButton = page.getByRole("button", { name: "다시 불러오기" });
    const compactMetrics = await page.evaluate(() => ({
      overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth,
      viewportWidth: window.innerWidth,
    }));
    expect(compactMetrics).toEqual({ overflow: 0, viewportWidth: 390 });
    const retryButtonBox = await retryButton.boundingBox();
    expect(retryButtonBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    const screenshotPath = testInfo.outputPath("landing-connection-error-390.png");
    await page.screenshot({ path: screenshotPath, fullPage: true });
    await testInfo.attach("landing-connection-error-390.png", { path: screenshotPath, contentType: "image/png" });

    await page.setViewportSize({ width: 1366, height: 900 });
    await expect(page.getByRole("heading", { name: "홈페이지 연결이 잠시 원활하지 않습니다" })).toBeVisible();
    const desktopOverflow = await page.evaluate(
      () => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth,
    );
    expect(desktopOverflow).toBe(0);
    const desktopScreenshotPath = testInfo.outputPath("landing-connection-error-1366.png");
    await page.screenshot({ path: desktopScreenshotPath, fullPage: true });
    await testInfo.attach("landing-connection-error-1366.png", { path: desktopScreenshotPath, contentType: "image/png" });

    await retryButton.click();
    await expect(page.getByRole("heading", { name: "구조 리팩토링 검증" })).toBeVisible();
    await expect(page).toHaveURL(/\/landing$/);
    expect(attempts).toBe(4);
  });

  test("still sends an intentionally unpublished home to login", async ({ page }) => {
    await page.unroute("**/api/v1/core/landing/public/**");
    await page.route("**/api/v1/core/landing/public/**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ has_landing: false, config: null }),
      });
    });

    await page.goto(`${BASE}/landing`, { waitUntil: "domcontentloaded" });

    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("button", { name: "로그인" })).toBeVisible();

    await page.goto(`${BASE}/landing/community/board/write`, { waitUntil: "domcontentloaded" });

    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("button", { name: "로그인" })).toBeVisible();
    await expect(page.getByText("오류가 발생했습니다. 페이지를 새로고침해 주세요.")).toHaveCount(0);
  });

  test("renders a nested landing page without falling through to root auth redirects", async ({ page }) => {
    await page.goto(`${BASE}/landing/about`, { waitUntil: "load" });
    await waitForRenderSettled(page);

    await expect(page).toHaveURL(/\/landing\/about$/);
    await expect(page.getByRole("heading", { name: "테스트 아카데미 소개" })).toBeVisible();
    await expect(page.getByRole("link", { name: /적중 보고서/ }).first()).toBeVisible();
  });

  test("restores a community draft only for the exact tenant and user", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await authenticateLandingUser(page);
    await page.addInitScript(() => {
      const savedAt = Date.now() - (29 * 24 * 60 * 60 * 1000);
      localStorage.setItem("landing-community-draft:board", JSON.stringify({
        title: "소유자를 알 수 없는 기존 초안",
        content: "현재 사용자에게 자동 복원하면 안 됩니다.",
        board: "board",
        savedAt,
      }));
      localStorage.setItem("landing-community-draft:board:other:user:12", JSON.stringify({
        title: "다른 학원 초안",
        content: "테넌트가 다릅니다.",
        board: "board",
        savedAt,
      }));
      localStorage.setItem("landing-community-draft:board:dnb:user:13", JSON.stringify({
        title: "다른 사용자 초안",
        content: "계정이 다릅니다.",
        board: "board",
        savedAt,
      }));
      if (!localStorage.getItem("landing-community-draft:board:dnb:user:12")) {
        localStorage.setItem("landing-community-draft:board:dnb:user:12", JSON.stringify({
          version: 1,
          savedAt,
          data: {
            title: "현재 사용자 초안",
            content: "이 내용만 안전하게 복원합니다.",
            board: "board",
            attachments: [],
          },
        }));
      }
    });

    await page.goto(`${BASE}/landing/community/board/write`, { waitUntil: "load" });
    await expect(page.getByText("작성 중이던 글이 있어요. 이어 작성할까요?", { exact: false })).toBeVisible();
    await expect(page.getByText("현재 사용자 초안", { exact: false })).toBeVisible();
    await expect(page.getByText("다른 학원 초안", { exact: false })).toHaveCount(0);
    await expect(page.getByText("다른 사용자 초안", { exact: false })).toHaveCount(0);
    await page.getByRole("button", { name: "이어 작성", exact: true }).click();

    const title = page.getByTestId("landing-community-write-title");
    const content = page.getByTestId("landing-community-write-content");
    await expect(title).toHaveValue("현재 사용자 초안");
    await expect(content).toHaveValue("이 내용만 안전하게 복원합니다.");
    await title.fill("현재 사용자 수정 초안");
    await page.getByTestId("landing-community-write-files").setInputFiles({
      name: "landing-question.png",
      mimeType: "image/png",
      buffer: Buffer.from("landing-bytes"),
    });
    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });

    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem("landing-community-draft:board:dnb:user:12");
      return raw ? JSON.parse(raw) : null;
    })).toMatchObject({
      version: 1,
      data: {
        title: "현재 사용자 수정 초안",
        attachments: [{ name: "landing-question.png", size: 13, type: "image/png" }],
      },
    });
    const stored = await page.evaluate(() => JSON.parse(
      localStorage.getItem("landing-community-draft:board:dnb:user:12") || "null",
    ));
    expect(JSON.stringify(stored)).not.toContain("landing-bytes");
    expect(JSON.stringify(stored)).not.toContain(".sig");
    const untouched = await page.evaluate(() => ({
      legacy: JSON.parse(localStorage.getItem("landing-community-draft:board") || "null")?.title,
      otherTenant: JSON.parse(localStorage.getItem("landing-community-draft:board:other:user:12") || "null")?.title,
      otherUser: JSON.parse(localStorage.getItem("landing-community-draft:board:dnb:user:13") || "null")?.title,
    }));
    expect(untouched).toEqual({
      legacy: "소유자를 알 수 없는 기존 초안",
      otherTenant: "다른 학원 초안",
      otherUser: "다른 사용자 초안",
    });
    await page.reload({ waitUntil: "load" });
    await expect(page.getByText("작성 중이던 글이 있어요. 이어 작성할까요?", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "이어 작성", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "landing-question.png" })).toContainText("첨부파일은 다시 선택해 주세요");
    expect(await page.evaluate(
      () => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth,
    )).toBeLessThanOrEqual(1);
  });

  test("clears the exact submitted landing draft before its debounce fires", async ({ page }) => {
    await authenticateLandingUser(page);
    const key = "landing-community-draft:board:dnb:user:12";
    const post = { id: 901, post_type: "board", title: "빠른 제출", content: "빠른 제출 본문", attachments: [], replies: [], created_at: "2026-10-05T00:00:00Z" };
    await page.route("**/api/v1/community/posts/", (route) => route.fulfill({ status: 201, json: post }));
    await page.route("**/api/v1/landing-public/**/901/**", (route) => route.fulfill({ json: post }));
    await page.goto(`${BASE}/landing/community/board/write`, { waitUntil: "domcontentloaded" });
    const title = page.getByTestId("landing-community-write-title");
    await title.fill("이전 저장본");
    await page.getByTestId("landing-community-write-content").fill("빠른 제출 본문");
    await page.evaluate(() => {
      // Resume the simulated cached document before submitting through its API.
      window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    expect(await page.evaluate((draftKey) => JSON.parse(localStorage.getItem(draftKey) || "null")?.data.title, key)).toBe("이전 저장본");
    const now = Date.now();
    await page.clock.install({ time: now });
    await page.clock.pauseAt(now + 1000);
    await title.fill("빠른 제출");
    expect(await page.evaluate((draftKey) => JSON.parse(localStorage.getItem(draftKey) || "null")?.data.title, key)).toBe("이전 저장본");
    await page.locator("form").evaluate((element) => (element as HTMLFormElement).requestSubmit());
    await expect.poll(() => page.evaluate((draftKey) => localStorage.getItem(draftKey), key)).toBeNull();
    await expect(page).toHaveURL(/\/landing\/community\/board\/posts\/901$/);
  });

  test("does not import a versionless value from the exact scoped draft key", async ({ page }) => {
    await authenticateLandingUser(page);
    await page.addInitScript(() => {
      localStorage.setItem("landing-community-draft:board:dnb:user:12", JSON.stringify({
        title: "version 없는 현재 key 초안",
        content: "복원하거나 이관하지 않습니다.",
        board: "board",
        savedAt: Date.now(),
      }));
    });

    await page.goto(`${BASE}/landing/community/board/write`, { waitUntil: "load" });
    await expect(page.getByText("작성 중이던 글이 있어요. 이어 작성할까요?", { exact: false })).toHaveCount(0);
    await expect(page.getByTestId("landing-community-write-title")).toHaveValue("");
    await expect.poll(() => page.evaluate(
      () => localStorage.getItem("landing-community-draft:board:dnb:user:12"),
    )).toBeNull();
  });

  test("shows a retry action when landing draft storage recovers", async ({ page }) => {
    await authenticateLandingUser(page);
    await page.addInitScript(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(key: string, value: string) {
        const state = window as typeof window & { __failLandingDraftStorage?: boolean };
        if (key.startsWith("landing-community-draft:") && state.__failLandingDraftStorage !== false) {
          throw new DOMException("quota", "QuotaExceededError");
        }
        return original.call(this, key, value);
      };
    });

    await page.goto(`${BASE}/landing/community/board/write`, { waitUntil: "load" });
    await page.getByTestId("landing-community-write-title").fill("랜딩 저장 재시도");
    await page.getByTestId("landing-community-write-content").fill("저장소가 복구되면 다시 저장합니다.");
    await expect(page.getByRole("alert")).toContainText("초안을 저장하지 못했습니다");
    await page.evaluate(() => {
      (window as typeof window & { __failLandingDraftStorage?: boolean }).__failLandingDraftStorage = false;
    });
    await page.getByRole("button", { name: "다시 저장", exact: true }).click();
    await expect.poll(() => page.evaluate(() => {
      const raw = localStorage.getItem("landing-community-draft:board:dnb:user:12");
      return raw ? JSON.parse(raw).data?.title : null;
    })).toBe("랜딩 저장 재시도");
  });

  test("scopes a 24-hour notice dismissal to the exact tenant notice", async ({ page }) => {
    const firstNotice = {
      enabled: true,
      title: "첫 번째 운영 공지",
      content: "오늘 수업 일정을 확인해 주세요.",
      link: "/landing/about",
    };
    await page.unroute("**/api/v1/core/landing/public/**");
    await stubLandingPublic(page, { ...landingConfig, notice_popup: firstNotice });
    await page.addInitScript(() => {
      localStorage.setItem(
        "landing-notice-popup-skip",
        String(Date.now() + 24 * 60 * 60 * 1000),
      );
    });

    await page.goto(`${BASE}/landing`, { waitUntil: "load" });
    await expect(page.getByRole("dialog", { name: "학원 공지" })).toBeVisible();
    await expect(page.getByRole("heading", { name: firstNotice.title })).toBeVisible();
    await page.getByTestId("landing-notice-popup-skip").click();

    const scopedKeys = await page.evaluate(() => Object.keys(localStorage));
    expect(scopedKeys.some((key) => (
      key.startsWith("landing-notice-popup-skip:") && key.endsWith(":dnb")
    ))).toBe(true);

    await page.reload({ waitUntil: "load" });
    await expect(page.getByRole("dialog", { name: "학원 공지" })).toHaveCount(0);

    await page.unroute("**/api/v1/core/landing/public/**");
    await stubLandingPublic(page, {
      ...landingConfig,
      notice_popup: { ...firstNotice, title: "수정된 새 운영 공지" },
    });
    await page.reload({ waitUntil: "load" });

    await expect(page.getByRole("heading", { name: "수정된 새 운영 공지" })).toBeVisible();
  });
});
