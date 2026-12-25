import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/strictTest";
import { gotoAndSettle } from "../helpers/wait";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:5174").replace(/\/+$/, "");

function isLocalBase(url: string): boolean {
  const hostname = new URL(url).hostname;
  return hostname === "127.0.0.1" || hostname === "localhost";
}

function createE2eJwt(): string {
  const payload = Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 86400 }),
  ).toString("base64url");
  return `e30.${payload}.e2e`;
}

async function stubDevTenant(page: Page) {
  await page.addInitScript((token) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", "mock-dev-owner-refresh");
    localStorage.setItem("tenant_code", "hakwonplus");
    sessionStorage.setItem("tenantCode", "hakwonplus");
  }, createE2eJwt());

  await page.route("**/api/v1/**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: "{}",
  }));
  await page.route("**/api/v1/core/program/**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      tenantCode: "hakwonplus",
      display_name: "학원플러스",
      ui_config: { primary_color: "#2563eb" },
      feature_flags: {},
      is_active: true,
      isPlatformAdmin: true,
    }),
  }));
  await page.route("**/api/v1/core/me/", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      id: 1,
      username: "platform-owner",
      name: "Platform Owner",
      is_staff: true,
      is_superuser: false,
      tenantRole: "owner",
      must_change_password: false,
      first_login_guide_required: false,
    }),
  }));
  await page.route("**/api/v1/core/tenants/11/", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      id: 11,
      code: "godmin",
      name: "신과함께",
      isActive: true,
      primaryDomain: "godmin.kr",
      domains: [
        { host: "godmin.kr", isPrimary: true },
        { host: "www.godmin.kr", isPrimary: false },
      ],
      hasProgram: true,
      featureFlags: {},
    }),
  }));
}

test.use({ serviceWorkers: "block" });
test.skip(!isLocalBase(BASE), "Local route-mock spec. Set E2E_BASE_URL to localhost to run.");

test.describe("개발자 문의 운영함의 홈페이지 디자인 요청", () => {
  for (const width of [1366, 390]) {
    test(`바로가기, 검색 해제, 참고 주소와 첨부 확인, 답변 등록 ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await stubDevTenant(page);
      const prefix = "[홈페이지 디자인 요청]";
      const reference = "https://reference.example.com/page?theme=navy&cover=photo";
      const created = "2026-12-18T12:00:00+09:00";
      const filename = "수업-사진-위주-홈페이지-디자인-참고자료-첫화면-배치.png";
      const replyBodies: Array<{ content: string; idempotency_key: string }> = [];
      const searches: URLSearchParams[] = [];
      const download = `${BASE}/__mock/design-attachment`;
      await page.context().route(download, (route) => route.fulfill({ contentType: "text/plain", body: "mock file" }));
      await page.route("**/api/v1/community/platform/inbox/**", (route) => {
        const request = route.request();
        const { pathname, searchParams } = new URL(request.url());
        if (pathname.endsWith("/101/attachments/51/download/")) {
          return route.fulfill({ json: { url: download, original_name: filename } });
        }
        if (pathname.endsWith("/101/replies/") && request.method() === "POST") {
          replyBodies.push(request.postDataJSON());
          return route.fulfill({ status: 201, json: { id: 73, content: replyBodies[0].content } });
        }
        if (!pathname.endsWith("/platform/inbox/") || request.method() !== "GET") {
          return route.fulfill({ status: 404, json: {} });
        }
        searches.push(searchParams);
        const replies = replyBodies.map(({ content }) => ({
          id: 73, content, created_at: created, created_by_display: "디자인 담당자", is_platform_reply: true,
        }));
        const common = {
          source: "support", inquiry_type: "feedback", source_label: "개선 의견", created_at: created,
          tenant_name: "연습 학원", tenant_code: "qa-design", author_display_name: "담당 선생님",
          status: "open", context: {}, replies: [], attachments: [],
        };
        const all = [
          {
            ...common, id: 101, subject: `${prefix} 강사 소개형`,
            content: `참고 주소\n${reference.replace("&", "&amp;")}\n\n분위기와 색상\n차분한 남색\n\n메뉴와 기능\n수업 소개 &amp; 상담`,
            attachments: [{ id: 51, original_name: filename, size_bytes: 1024, content_type: "image/png" }],
            replies, status: replies.length ? "resolved" : "open",
          },
          { ...common, id: 102, subject: `${prefix} 메뉴 변경`, content: "참고 주소\njavascript:alert(1)" },
          { ...common, id: 103, subject: "출석부 개선", content: "일반 의견" },
        ];
        const status = searchParams.get("status");
        const query = searchParams.get("q") ?? "";
        const results = all.filter((item) => (searchParams.get("topic") !== "landing-design" || item.subject.startsWith(prefix))
          && (status === "all" || status === item.status)
          && item.subject.includes(query));
        return route.fulfill({ json: {
          results, count: results.length, page: 1, page_size: 30,
          summary: { total: 3, contacts: 0, feedbacks: 3, bugs: 0, open: 3 - replies.length, resolved: replies.length },
        } });
      });

      await gotoAndSettle(page, `${BASE}/dev/inbox?view=landing-design`);
      const shortcut = page.getByRole("button", { name: "홈페이지 디자인", exact: true });
      const search = page.getByRole("textbox", { name: "문의 검색" });
      const status = page.getByRole("combobox", { name: "처리 상태" });
      const request = page.getByTestId("inbox-item-support-101");
      const ordinary = page.getByTestId("inbox-item-support-103");
      const detail = page.getByTestId("inbox-detail");
      await expect(request).toBeVisible();
      await expect(ordinary).toHaveCount(0);
      await expect(shortcut).toHaveAttribute("aria-pressed", "true");
      await expect(search).toHaveValue("");
      expect(Object.fromEntries(searches[0])).toMatchObject({ type: "feedback", topic: "landing-design", status: "all", page: "1" });
      await page.getByTestId("inbox-item-support-102").click();
      await expect(detail).toContainText("메뉴 변경");
      await expect(detail.getByRole("link")).toHaveCount(0);
      const backToList = async () => {
        if (width === 390) await detail.getByRole("button", { name: "상세 닫기" }).click();
      };
      await backToList();
      await request.click();
      await expect(detail).toContainText("연습 학원 · qa-design");
      expect(await detail.textContent()).toContain("메뉴와 기능\n수업 소개 & 상담");
      const link = detail.getByRole("link", { name: "참고 사이트 열기" });
      await expect(link).toHaveAttribute("href", reference);
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(await detail.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      const answer = "첫 화면은 강사 소개 사진으로 구성하겠습니다.";
      const controlsReachable = () => detail.evaluate(node => {
        const buttons = node.querySelectorAll("button");
        return [buttons[0], buttons[buttons.length - 1]].every(button => {
          const rect = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        });
      });
      // Focusing a textarea during smooth scrolling interrupts the mobile pane transition.
      await expect.poll(controlsReachable).toBe(true);
      await detail.getByPlaceholder("문의자에게 보낼 답변을 입력하세요.").fill(answer);
      await expect.poll(controlsReachable).toBe(true);
      await page.screenshot({ path: test.info().outputPath("design-inbox-" + width + ".png") });
      const popup = page.waitForEvent("popup");
      await detail.getByRole("button", { name: new RegExp(filename) }).click();
      const attachment = await popup;
      await expect(attachment).toHaveURL(download);
      await attachment.close();

      await detail.getByRole("button", { name: "답변 등록" }).click();
      const savedAnswer = detail.getByRole("article").getByText(answer, { exact: true });
      await expect(savedAnswer).toBeVisible();
      await expect(detail.getByRole("textbox")).toHaveValue("");
      await expect(detail.getByText("완료", { exact: true })).toBeVisible();
      expect(replyBodies).toEqual([{ content: answer, idempotency_key: expect.stringMatching(/^[\w-]{16,80}$/) }]);
      await backToList();
      await status.selectOption("open");
      await expect(request).toHaveCount(0);
      await status.selectOption("resolved");
      await expect(request).toBeVisible();
      await request.click();
      await expect(savedAnswer).toBeVisible();
      await expect(detail.getByRole("textbox")).toHaveValue("");

      await backToList();
      await search.fill("메뉴 변경");
      await expect(request).toHaveCount(0);
      await page.getByRole("button", { name: "검색어 지우기" }).click();
      await expect(request).toBeVisible();
      await shortcut.click();
      await expect(ordinary).toBeVisible();
      await expect(shortcut).toHaveAttribute("aria-pressed", "false");
      await expect(search).toHaveValue("");
      await expect(page).toHaveURL(`${BASE}/dev/inbox`);
      await search.fill("출석부");
      await expect.poll(() => searches.at(-1)?.get("q")).toBe("출석부");
      await shortcut.click();
      await expect(page).toHaveURL(`${BASE}/dev/inbox?view=landing-design`);
      await expect(request).toBeVisible();
      await expect(ordinary).toHaveCount(0);
      await shortcut.click();
      await expect(ordinary).toBeVisible();
      await expect(search).toHaveValue("");
    });
  }
});

test.describe("개발자 콘솔 소유자 실패 안전", () => {
  test("기본 테넌트 생성과 소유자 등록을 분리해 부분 성공을 만들지 않는다", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubDevTenant(page);
    let createBody: Record<string, unknown> | null = null;
    let ownerWriteCount = 0;
    let releaseCreate: (() => void) | undefined;

    await page.route("**/api/v1/core/tenants/", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: "[]",
    }));
    await page.route("**/api/v1/core/tenants/create/", async (route) => {
      createBody = route.request().postDataJSON() as Record<string, unknown>;
      await new Promise<void>((resolve) => { releaseCreate = resolve; });
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          id: 101,
          code: "qa-academy",
          name: "QA 학원",
          isActive: true,
          primaryDomain: "qa.example.com",
          domains: ["qa-academy", "qa.example.com"],
        }),
      });
    });
    await page.route("**/api/v1/core/tenants/101/", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: 101,
        code: "qa-academy",
        name: "QA 학원",
        isActive: true,
        primaryDomain: "qa.example.com",
        domains: [
          { host: "qa-academy", isPrimary: false },
          { host: "qa.example.com", isPrimary: true },
        ],
        hasProgram: true,
        featureFlags: {},
      }),
    }));
    await page.route("**/api/v1/core/tenants/*/owner/", (route) => {
      ownerWriteCount += 1;
      return route.fulfill({ status: 500, body: "unexpected owner write" });
    });

    await gotoAndSettle(page, `${BASE}/dev/tenants`);
    await page.getByRole("button", { name: "+ 새 테넌트" }).click();

    const dialog = page.getByRole("dialog", { name: "개발·QA 테넌트 기본 생성" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("운영 신규 테넌트는 이 폼으로 만들지 않습니다.");
    await expect(dialog.getByText("Owner 계정 함께 생성")).toHaveCount(0);
    await dialog.getByLabel("코드 *").fill("qa-academy");
    await dialog.getByLabel("이름 *").fill("QA 학원");
    await dialog.getByLabel("도메인").fill("qa.example.com");
    const formScreenshot = testInfo.outputPath("tenant-create-form-mobile-390.png");
    await page.screenshot({ path: formScreenshot, fullPage: true });
    await testInfo.attach("tenant-create-form-mobile-390", {
      path: formScreenshot,
      contentType: "image/png",
    });

    const submit = dialog.getByRole("button", { name: "기본 레코드 생성" });
    await submit.click();
    await expect(dialog.getByRole("button", { name: "기본 레코드 생성 중..." })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "취소" })).toBeDisabled();
    await dialog.evaluate((element) => element.parentElement?.click());
    await expect(dialog).toBeVisible();

    releaseCreate?.();
    await page.waitForURL("**/dev/tenants/101");
    expect(createBody).toEqual({
      code: "qa-academy",
      name: "QA 학원",
      domain: "qa.example.com",
    });
    expect(ownerWriteCount).toBe(0);

    const bodyWidth = await page.locator("body").evaluate((body) => ({
      clientWidth: body.clientWidth,
      scrollWidth: body.scrollWidth,
    }));
    expect(bodyWidth.scrollWidth).toBeLessThanOrEqual(bodyWidth.clientWidth);
    const screenshot = testInfo.outputPath("tenant-create-order-mobile-390.png");
    await page.screenshot({ path: screenshot, fullPage: true });
    await testInfo.attach("tenant-create-order-mobile-390", {
      path: screenshot,
      contentType: "image/png",
    });
  });

  test("소유자 조회 실패를 0명으로 오인하지 않고 재시도 전 추가를 잠근다", async ({ page }, testInfo) => {
    await stubDevTenant(page);
    let ownerReadCount = 0;
    let allowOwnerRead = false;
    await page.route("**/api/v1/core/tenants/11/owners/", (route) => {
      ownerReadCount += 1;
      if (!allowOwnerRead) {
        return route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ detail: "temporary_failure" }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: "[]",
      });
    });

    await gotoAndSettle(page, `${BASE}/dev/tenants/11`);
    const ownersTab = page.getByRole("button", { name: "소유자", exact: true });
    await expect(ownersTab).toBeVisible({ timeout: 60_000 });
    await ownersTab.click();

    const failure = page.getByRole("alert");
    await expect(failure).toContainText("소유자 조회 실패");
    await expect(page.getByRole("button", { name: "+ 소유자 추가" })).toHaveCount(0);
    const failureScreenshot = testInfo.outputPath("owner-read-failure-desktop.png");
    await page.screenshot({ path: failureScreenshot });
    await testInfo.attach("owner-read-failure-desktop", {
      path: failureScreenshot,
      contentType: "image/png",
    });

    allowOwnerRead = true;
    await failure.getByRole("button", { name: "다시 시도" }).click();
    await expect(page.getByRole("button", { name: "+ 소유자 추가" })).toBeVisible();
    await expect(page.getByText("등록된 소유자가 없습니다.")).toBeVisible();
    expect(ownerReadCount).toBeGreaterThanOrEqual(3);
  });

  test("브랜딩 조회 실패 중 편집·업로드·저장을 숨기고 성공 재조회 뒤에만 연다", async ({ page }) => {
    await stubDevTenant(page);
    let brandingAvailable = false;
    let brandingReadCount = 0;
    const brandingWrites: string[] = [];
    await page.route("**/api/v1/core/tenant-branding/11/**", async (route) => {
      const request = route.request();
      brandingReadCount += request.method() === "GET" ? 1 : 0;
      if (request.method() !== "GET") {
        brandingWrites.push(request.method());
        return route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ detail: "unexpected_branding_write" }),
        });
      }
      if (!brandingAvailable) {
        return route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ detail: "temporary_branding_failure" }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          tenantId: 11,
          displayName: "신과함께 학원",
          windowTitle: "신과함께",
          loginTitle: "신과함께 로그인",
          loginSubtitle: "안전한 학습 공간",
        }),
      });
    });

    await gotoAndSettle(page, `${BASE}/dev/tenants/11`);
    const brandingTab = page.getByRole("button", { name: "브랜딩", exact: true });
    await expect(brandingTab).toBeVisible({ timeout: 60_000 });
    await brandingTab.click();

    const failure = page.getByRole("alert");
    await expect(failure).toContainText("브랜딩 정보를 불러오지 못했습니다");
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    await expect(page.getByPlaceholder("헤더에 표시될 이름")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "저장", exact: true })).toHaveCount(0);
    expect(brandingWrites).toEqual([]);

    brandingAvailable = true;
    await failure.getByRole("button", { name: "다시 시도" }).click();
    await expect(page.getByPlaceholder("헤더에 표시될 이름")).toHaveValue("신과함께 학원");
    await expect(page.locator('input[type="file"]')).toHaveCount(1);
    expect(brandingReadCount).toBeGreaterThan(1);
    expect(brandingWrites).toEqual([]);
  });

  test("브랜딩 재조회 실패 뒤 변경된 서버값으로 복구해 untouched 필드를 stale 값으로 저장하지 않는다", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-08-28T00:00:00Z") });
    await stubDevTenant(page);
    let readMode: "a" | "error" | "b" = "a";
    let brandingReadCount = 0;
    let patchBody: Record<string, unknown> | null = null;
    await page.route("**/api/v1/core/tenant-branding/11/**", async (route) => {
      const request = route.request();
      if (request.method() === "POST" && request.url().includes("/upload-logo/")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ logoUrl: "https://example.test/logo-b.png" }),
        });
      }
      if (request.method() === "PATCH") {
        patchBody = request.postDataJSON() as Record<string, unknown>;
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ tenantId: 11, ...patchBody }),
        });
      }
      if (request.method() !== "GET") return route.fallback();
      brandingReadCount += 1;
      if (readMode === "error") {
        return route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ detail: "temporary_branding_failure" }),
        });
      }
      const suffix = readMode === "a" ? "A" : "B";
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          tenantId: 11,
          displayName: `표시 ${suffix}`,
          windowTitle: `창 ${suffix}`,
          loginTitle: `로그인 ${suffix}`,
          loginSubtitle: `부제 ${suffix}`,
        }),
      });
    });

    await gotoAndSettle(page, `${BASE}/dev/tenants/11`);
    await page.getByRole("button", { name: "브랜딩", exact: true }).click();
    await expect(page.getByPlaceholder("헤더에 표시될 이름")).toHaveValue("표시 A");

    const readsBeforeFailure = brandingReadCount;
    readMode = "error";
    await page.locator('input[type="file"]').setInputFiles({
      name: "branding.png",
      mimeType: "image/png",
      buffer: Buffer.from("branding"),
    });
    await expect.poll(() => brandingReadCount).toBeGreaterThan(readsBeforeFailure);
    const failure = page.getByRole("alert").filter({ hasText: "브랜딩 정보를 불러오지 못했습니다" });
    await expect(failure).toBeVisible();

    readMode = "b";
    await failure.getByRole("button", { name: "다시 시도" }).click();
    await page.getByPlaceholder("헤더에 표시될 이름").fill("표시 편집");
    await page.getByRole("button", { name: "저장", exact: true }).click();
    await expect.poll(() => patchBody).not.toBeNull();
    expect(patchBody).toEqual({
      displayName: "표시 편집",
      windowTitle: "창 B",
      loginTitle: "로그인 B",
      loginSubtitle: "부제 B",
      expected: { displayName: "표시 B", windowTitle: "창 B", loginTitle: "로그인 B", loginSubtitle: "부제 B" },
    });
  });

  for (const width of [1366, 390]) {
    test(`브랜딩 동시 편집 충돌은 최신값 확인 후 다시 저장한다 ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await stubDevTenant(page);
      let saved: Record<string, unknown> = { tenantId: 11, displayName: "기존 학원", windowTitle: "기존 창", loginTitle: "기존 로그인", loginSubtitle: "기존 부제" };
      await page.route("**/api/v1/core/tenant-branding/11/", async (route) => {
        if (route.request().method() === "PATCH") {
          const { expected, ...payload } = route.request().postDataJSON();
          if (Object.entries(expected).some(([key, value]) => saved[key] !== value)) {
            return route.fulfill({ status: 409, json: { code: "settings_conflict" } });
          }
          saved = { ...saved, ...payload };
        }
        return route.fulfill({ json: saved });
      });
      await gotoAndSettle(page, `${BASE}/dev/tenants/11`);
      await page.getByRole("button", { name: "브랜딩", exact: true }).click();
      await expect(page.getByPlaceholder("헤더에 표시될 이름")).toHaveValue("기존 학원");
      await page.getByPlaceholder("헤더에 표시될 이름").fill("내 수정 학원");
      saved.loginTitle = "다른 담당자의 로그인";
      await page.getByRole("button", { name: "저장", exact: true }).click();
      await expect(page.getByRole("alert")).toContainText("다른 사용자가 브랜딩을 변경했습니다");
      await expect(page.getByPlaceholder("헤더에 표시될 이름")).toHaveValue("내 수정 학원");
      expect(saved.displayName).toBe("기존 학원");
      await page.getByRole("button", { name: "최신 설정에서 다시 수정", exact: true }).click();
      await expect(page.getByPlaceholder("헤더에 표시될 이름")).toHaveValue("기존 학원");
      await page.getByPlaceholder("헤더에 표시될 이름").fill("내 수정 학원");
      await page.getByRole("button", { name: "저장", exact: true }).click();
      await expect.poll(() => saved.displayName).toBe("내 수정 학원");
      expect(saved.loginTitle).toBe("다른 담당자의 로그인");
      await page.reload();
      await page.getByRole("button", { name: "브랜딩", exact: true }).click();
      await expect(page.getByPlaceholder("헤더에 표시될 이름")).toHaveValue("내 수정 학원");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`branding-conflict-${width}.png`), fullPage: true });
    });
  }

  test("기존 계정 승격 재요청은 자격 증명과 프로필을 보내지 않는다", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubDevTenant(page);
    let promoted = false;
    const requestBodies: Array<Record<string, unknown>> = [];

    await page.route("**/api/v1/core/tenants/11/owners/", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(promoted ? [{
        tenantId: 11,
        tenantCode: "godmin",
        userId: 77,
        username: "existing-teacher",
        name: "Existing Teacher",
        phone: "01000000000",
        role: "owner",
        isActive: true,
        hasUsablePassword: true,
        mustChangePassword: false,
        handoffStatus: "complete",
      }] : []),
    }));
    await page.route("**/api/v1/core/tenants/11/owner/", async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      requestBodies.push(body);
      if (requestBodies.length === 1) {
        return route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({
            detail: "owner_promotion_confirmation_required",
            currentRole: "teacher",
          }),
        });
      }
      promoted = true;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          tenantId: 11,
          tenantCode: "godmin",
          userId: 77,
          username: "existing-teacher",
          name: "Existing Teacher",
          hasUsablePassword: true,
          mustChangePassword: false,
          handoffStatus: "complete",
          role: "owner",
        }),
      });
    });

    await gotoAndSettle(page, `${BASE}/dev/tenants/11`);
    await page.getByRole("button", { name: "소유자", exact: true }).click();
    await page.getByRole("button", { name: "+ 소유자 추가" }).click();

    const inputs = page.locator("input");
    await inputs.nth(0).fill("existing-teacher");
    await inputs.nth(1).fill("temporary-e2e-password");
    await inputs.nth(2).fill("Must Not Replace");
    await inputs.nth(3).fill("01099999999");

    let dialogMessage = "";
    page.once("dialog", async (dialog) => {
      dialogMessage = dialog.message();
      await dialog.accept();
    });
    await page.getByRole("button", { name: "등록", exact: true }).click();

    await expect(page.getByText("existing-teacher", { exact: true }).first()).toBeVisible();
    expect(dialogMessage).toContain("기존 비밀번호·이름·전화번호는 그대로");
    expect(requestBodies).toHaveLength(2);
    expect(requestBodies[0]).toMatchObject({
      username: "existing-teacher",
      password: "temporary-e2e-password",
      name: "Must Not Replace",
      phone: "01099999999",
    });
    expect(requestBodies[1]).toEqual({
      username: "existing-teacher",
      promote_existing: true,
    });
    const successToast = page.getByRole("alert");
    await successToast.evaluate(async (element) => {
      await Promise.all(element.getAnimations().map((animation) => animation.finished));
    });
    await expect(successToast).toHaveCSS("opacity", "1");
    await expect(successToast).toHaveCSS("background-color", "rgb(6, 95, 70)");
    const mobileScreenshot = testInfo.outputPath("owner-promotion-mobile-390.png");
    await page.screenshot({ path: mobileScreenshot });
    await testInfo.attach("owner-promotion-mobile-390", {
      path: mobileScreenshot,
      contentType: "image/png",
    });

    const bodyWidth = await page.locator("body").evaluate((body) => ({
      clientWidth: body.clientWidth,
      scrollWidth: body.scrollWidth,
    }));
    expect(bodyWidth.scrollWidth).toBeLessThanOrEqual(bodyWidth.clientWidth);
  });

  test("활성 소유자의 임시 비밀번호만 전용 요청으로 초기화한다", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubDevTenant(page);
    let resetBody: Record<string, unknown> | null = null;
    let ownerReadCount = 0;
    await page.route("**/api/v1/core/tenants/11/owners/", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([{
        tenantId: 11,
        tenantCode: "godmin",
        userId: 77,
        username: "existing-owner",
        name: "Existing Owner",
        phone: "01000000000",
        role: "owner",
        isActive: true,
        hasUsablePassword: true,
        mustChangePassword: true,
        handoffStatus: "first_login_pending",
      }]),
    }).then(() => { ownerReadCount += 1; }));
    await page.route("**/api/v1/core/tenants/11/owners/77/password/", async (route) => {
      resetBody = route.request().postDataJSON() as Record<string, unknown>;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          detail: "owner_password_reset",
          userId: 77,
          mustChangePassword: true,
        }),
      });
    });

    await gotoAndSettle(page, `${BASE}/dev/tenants/11`);
    await page.getByRole("button", { name: "소유자", exact: true }).click();
    await expect(page.getByRole("heading", { name: "인계 대기 1명" })).toBeVisible();
    await expect(page.getByLabel("인계 1/2단계 완료")).toBeVisible();
    await expect(page.getByRole("link", { name: "대표자 로그인 열기 ↗" })).toHaveAttribute(
      "href",
      "https://godmin.kr/login",
    );
    await expect(page.getByText("최초 로그인 대기", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "비밀번호 재설정" }).click();

    await page.getByLabel("임시 비밀번호", { exact: true }).fill("temporary-owner-password");
    await page.getByLabel("임시 비밀번호 확인", { exact: true }).fill("temporary-owner-password");
    const mobileScreenshot = testInfo.outputPath("owner-password-reset-mobile-390.png");
    await page.screenshot({ path: mobileScreenshot, fullPage: true });
    await testInfo.attach("owner-password-reset-mobile-390", {
      path: mobileScreenshot,
      contentType: "image/png",
    });
    const bodyWidth = await page.locator("body").evaluate((body) => ({
      clientWidth: body.clientWidth,
      scrollWidth: body.scrollWidth,
    }));
    expect(bodyWidth.scrollWidth).toBeLessThanOrEqual(bodyWidth.clientWidth);
    await page.getByRole("button", { name: "임시 비밀번호 설정" }).click();

    await expect.poll(() => resetBody).toEqual({ password: "temporary-owner-password" });
    await expect(page.getByText("Existing Owner 임시 비밀번호 설정")).toHaveCount(0);
    await expect(page.getByRole("alert")).toContainText("첫 로그인에서 새 비밀번호로 변경");
    await expect.poll(() => ownerReadCount).toBeGreaterThanOrEqual(2);
  });

  test("소유자 인계 완료와 비밀번호 설정 필요 상태를 구분한다", async ({ page }, testInfo) => {
    await stubDevTenant(page);
    await page.route("**/api/v1/core/tenants/11/owners/", (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        {
          userId: 76,
          username: "waiting-owner",
          name: "Waiting Owner",
          role: "owner",
          isActive: true,
          hasUsablePassword: true,
          mustChangePassword: true,
          handoffStatus: "first_login_pending",
        },
        {
          userId: 77,
          username: "ready-owner",
          name: "Ready Owner",
          role: "owner",
          isActive: true,
          hasUsablePassword: true,
          mustChangePassword: false,
          handoffStatus: "complete",
        },
        {
          userId: 78,
          username: "blocked-owner",
          name: "Blocked Owner",
          role: "owner",
          isActive: true,
          hasUsablePassword: false,
          mustChangePassword: true,
          handoffStatus: "password_setup_required",
        },
      ]),
    }));

    await gotoAndSettle(page, `${BASE}/dev/tenants/11`);
    await page.getByRole("button", { name: "소유자", exact: true }).click();

    await expect(page.getByText("인계 완료", { exact: true })).toBeVisible();
    await expect(page.getByText("비밀번호 설정 필요", { exact: true })).toBeVisible();
    await expect(page.getByText("최초 로그인 대기", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "인계 대기 2명" })).toBeVisible();
    await expect(page.getByText(/Blocked Owner: 임시 비밀번호를 설정해야/)).toBeVisible();
    await expect(page.getByLabel("인계 0/2단계 완료")).toBeVisible();
    const desktopScreenshot = testInfo.outputPath("owner-handoff-checkpoint-desktop.png");
    await page.screenshot({ path: desktopScreenshot, fullPage: true });
    await testInfo.attach("owner-handoff-checkpoint-desktop", {
      path: desktopScreenshot,
      contentType: "image/png",
    });
    await page.getByRole("button", { name: "임시 비밀번호 설정" }).click();
    await expect(page.getByRole("heading", { name: "Blocked Owner 임시 비밀번호 설정" })).toBeVisible();
  });
});
