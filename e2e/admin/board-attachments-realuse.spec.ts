/** Photo actions use the exact release bundle and disposable development tenants. */
import { expect, test } from "../fixtures/strictTest";
import { api, assertQaStudentParentRuntime, expectApi, installQaStudentParentBoundary,
  loginAdmin, loginApi, QA_BASE, QA_STUDENT_PASSWORD, QA_TENANT, seedBrowserAuth, STUDENT_PARENT_REALUSE_ENABLED } from "../helpers/qaStudentParentScenario";
import { acknowledgeInitialAccountPromptsIfVisible } from "../helpers/firstLoginGuide";
import type { Page } from "@playwright/test";
import type { SupportTicketListResponse } from "../../src/shared/api/contracts/supportTickets";
import { writeFile } from "node:fs/promises";
import { verifyStaffBoard } from "../helpers/staffBoardRoundtrip";

test.setTimeout(420_000);
test.use({ serviceWorkers: "block", screenshot: "off", trace: "off", video: "off" });
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64");
const photo = (name: string) => ({ name, mimeType: "image/png", buffer: png });
const isCreate = (path: string) => (response: { url(): string; request(): { method(): string } }) => response.request().method() === "POST" && new URL(response.url()).pathname === `/api/v1${path}`;

type BoardSurface = "admin-board" | "admin-materials" | "mobile-notice" | "admin-notice" | "landing-community"
  | "landing-design-form" | "landing-design-history" | "public-board-created" | "public-board-edited" | "public-review";

async function assertBoardLayout(page: Page, surface: BoardSurface) {
  // Record the same instantaneous width assertion before any screenshot waits.
  // DOM text, attributes, request URLs, tokens and CSS background URLs are excluded.
  const layout = await page.evaluate(() => {
    const root = document.documentElement;
    const selector = (element: Element): string => {
      const segments: string[] = [];
      for (let node: Element | null = element; node && node !== document.body; node = node.parentElement) {
        const tag: string = node.tagName.toLowerCase();
        const siblings = Array.from(node.parentElement?.children ?? []).filter((sibling) => sibling.tagName.toLowerCase() === tag);
        segments.unshift(`${tag}:nth-of-type(${siblings.indexOf(node) + 1})`);
      }
      return `body > ${segments.join(" > ")}`;
    };
    const overflowing = Array.from(document.body.querySelectorAll("*")).flatMap((element) => {
      const rect = element.getBoundingClientRect();
      if (!rect.width || rect.right <= root.clientWidth + 1 || rect.left >= root.scrollWidth) return [];
      const style = getComputedStyle(element);
      return [{ selector: selector(element), left: rect.left, right: rect.right, width: rect.width,
        clientWidth: element.clientWidth, scrollWidth: element.scrollWidth,
        display: style.display, minWidth: style.minWidth, whiteSpace: style.whiteSpace,
        overflowX: style.overflowX, position: style.position, fontFamily: style.fontFamily }];
    }).slice(0, 24);
    return { viewportWidth: innerWidth, viewportHeight: innerHeight, clientWidth: root.clientWidth,
      scrollWidth: root.scrollWidth, bodyScrollWidth: document.body.scrollWidth, overflowing };
  });
  const name = `board-layout-${surface}-${layout.viewportWidth}`;
  await writeFile(test.info().outputPath(`${name}.json`), JSON.stringify({
    schema: "board-layout-diagnostic/v1", diagnosticOnly: true, surface, ...layout,
  }, null, 2));
  let layoutFailure: unknown;
  try {
    expect(layout.scrollWidth <= layout.clientWidth + 1, `${surface}: ${layout.scrollWidth}/${layout.clientWidth}`).toBe(true);
  } catch (error) {
    layoutFailure = error;
  }
  try {
    await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });
  } catch (error) {
    if (!layoutFailure) throw error;
    console.warn(`[board-layout] ${surface}: screenshot failed after overflow; geometry JSON retained`);
  }
  if (layoutFailure) throw layoutFailure;
}

async function verifyImages(page: Page, count: number, selector: string, surface: BoardSurface) {
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.reload({ waitUntil: "domcontentloaded" });
    const images = page.locator(selector);
    await expect(images).toHaveCount(count);
    for (let i = 0; i < count; i += 1) {
      await expect(images.nth(i)).toBeVisible();
      await expect.poll(() => images.nth(i).evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
    }
    await assertBoardLayout(page, surface);
  }
}

test.describe("[real-use] board attachment persistence", () => {
  test.describe.configure({ retries: 0 });
  test.skip(!STUDENT_PARENT_REALUSE_ENABLED, "Requires the exact isolated development release boundary.");

  test("board/materials/mobile teacher create and edit photos; landing community → desktop/390px reload → student access", async ({ page, request }) => {
    assertQaStudentParentRuntime();
    const guard = await installQaStudentParentBoundary(page, request);
    const admin = await loginAdmin(request);
    const student = await loginApi(request, process.env.E2E_STUDENT_USER!, QA_STUDENT_PASSWORD);
    await seedBrowserAuth(page, admin);
    const owned: number[] = [];
    try {
      for (const kind of ["board", "materials"] as const) {
        await page.setViewportSize({ width: 1366, height: 900 });
        await page.goto(`${QA_BASE}/workspace/community/${kind}`);
        await acknowledgeInitialAccountPromptsIfVisible(page);
        await page.getByRole("button", { name: kind === "board" ? "+ 글쓰기" : "+ 자료 등록", exact: true }).click();
        await page.getByPlaceholder(kind === "board" ? "게시물 제목을 입력하세요" : "자료 제목을 입력하세요").fill(`qa-${kind}-photo-${Date.now()}`);
        await page.locator(".ProseMirror").fill("사진 첨부 작성과 수정을 확인합니다.");
        await page.locator('.rich-editor input[accept="image/*"]').setInputFiles(photo(`qa-${kind}-first.png`));
        const created = page.waitForResponse(isCreate("/community/posts/"));
        await page.getByRole("button", { name: "등록", exact: true }).click();
        const response = await created;
        expect(response.status()).toBe(201);
        const id = Number((await response.json()).id); owned.push(id);
        await expect(page.getByText("첨부파일 (1/10)", { exact: true })).toBeVisible();
        await page.getByRole("button", { name: "수정", exact: true }).click();
        await page.locator('.rich-editor input[accept="image/*"]').setInputFiles(photo(`qa-${kind}-second.png`));
        await page.getByRole("button", { name: kind === "board" ? "내용 저장" : "저장", exact: true }).click();
        await expect(page.getByText("내용이 저장되었습니다.", { exact: true })).toBeVisible();
        await verifyImages(page, 2, ".notice-attach__image", `admin-${kind}`);
        const read = await expectApi<{ attachments: unknown[] }>(request, "GET", `/community/posts/${id}/`, student.access);
        expect(read.attachments).toHaveLength(2);
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${QA_BASE}/workspace/mobile/comms`);
      // The empty list also offers a write action with the same accessible name.
      await page.locator('button[aria-label="공지사항 작성"]').click();
      const sheet = page.getByRole("dialog", { name: "공지사항 작성" });
      await sheet.getByPlaceholder("공지사항 제목").fill(`qa-mobile-photo-${Date.now()}`);
      await sheet.locator(".ProseMirror").fill("모바일 편집기 사진 저장 확인");
      await sheet.locator('.rich-editor input[accept="image/*"]').setInputFiles(photo("qa-mobile.png"));
      const created = page.waitForResponse(isCreate("/community/posts/"));
      await sheet.getByRole("button", { name: "공지사항 등록", exact: true }).click();
      const id = Number((await (await created).json()).id); owned.push(id);
      await expect(sheet).toBeHidden();
      await page.goto(`${QA_BASE}/workspace/mobile/comms?tab=notice&id=${id}`);
      await page.getByRole("button", { name: "게시글 작업 메뉴" }).click();
      await page.getByRole("button", { name: "편집", exact: true }).click();
      await page.locator('.rich-editor input[accept="image/*"]').setInputFiles(photo("qa-mobile-edit.png"));
      await page.getByRole("button", { name: "저장", exact: true }).click();
      await expect(page.getByText("첨부파일 2개", { exact: true })).toBeVisible();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByText("첨부파일 2개", { exact: true })).toBeVisible();
      await assertBoardLayout(page, "mobile-notice");
      const read = await expectApi<{ attachments: unknown[] }>(request, "GET", `/community/posts/${id}/`, student.access);
      expect(read.attachments).toHaveLength(2);
      await page.goto(`${QA_BASE}/workspace/community/notice?id=${id}`);
      await verifyImages(page, 2, ".notice-attach__image", "admin-notice");

      await expectApi(request, "PUT", "/core/landing/admin/", admin.access, {});
      await expectApi(request, "POST", "/core/landing/publish/", admin.access, {});
      await test.step("맞춤 디자인 요청과 첨부를 다시 열고 학원·학생의 접근 범위를 확인", async () => {
        const reference = "https://example.com/qa-landing-design";
        const style = "차분한 남색과 넓은 여백이 있는 수업 사진 중심 구성";
        const menu = "수업 소개와 상담 신청 메뉴";
        const notes = "첫 화면에는 수업 사진 한 장을 크게 보여 주세요.";
        const filename = "qa-design-reference.png";
        const openRequest = page.getByRole("button", { name: "맞춤 디자인 요청", exact: true });
        const dialog = page.getByRole("dialog", { name: "맞춤 디자인 요청", exact: true });
        await page.setViewportSize({ width: 1366, height: 900 });
        await page.goto(QA_BASE + "/workspace/settings/landing");
        await acknowledgeInitialAccountPromptsIfVisible(page);
        await openRequest.click();
        await dialog.getByLabel("참고 주소", { exact: true }).fill(reference);
        await dialog.getByLabel("분위기와 색상", { exact: true }).fill(style);
        await dialog.getByLabel("메뉴와 기능", { exact: true }).fill(menu);
        await dialog.getByLabel("추가 요청", { exact: true }).fill(notes);
        await dialog.locator('input[type="file"][aria-label="참고 이미지"]').setInputFiles(photo(filename));
        await assertBoardLayout(page, "landing-design-form");
        const [createdTicket] = await Promise.all([
          page.waitForResponse(isCreate("/community/support/")),
          dialog.getByRole("button", { name: "요청 보내기", exact: true }).click(),
        ]);
        expect([200, 201]).toContain(createdTicket.status());
        const ticketId = Number((await createdTicket.json()).id);
        await expect(page.getByText("디자인 요청을 접수했습니다.")).toBeVisible({ timeout: 30_000 });

        await page.setViewportSize({ width: 390, height: 844 });
        await page.reload({ waitUntil: "domcontentloaded" });
        await openRequest.click();
        await dialog.getByText("요청 내역", { exact: true }).click();
        await expect(dialog.getByText(style)).toBeVisible();
        await expect(dialog.getByText(filename)).toBeVisible();
        await assertBoardLayout(page, "landing-design-history");
        await dialog.getByRole("button", { name: "편집기로 돌아가기", exact: true }).click();
        await expect(dialog).toBeHidden();

        // Support records are immutable. The owned QA tenant cleanup removes this ticket and its files.
        const history = await expectApi<SupportTicketListResponse>(request, "GET", "/community/support/?type=feedback&topic=landing-design", admin.access);
        const ticket = history.results.find((item) => item.id === ticketId);
        expect(ticket).toMatchObject({
          source: "support", inquiry_type: "feedback", status: "open", tenant_code: QA_TENANT,
          subject: expect.stringMatching(/^\[홈페이지 디자인 요청\]/),
          attachments: [{ original_name: filename, content_type: "image/png" }],
        });
        for (const value of [reference, style, menu, notes]) expect(ticket?.content).toContain(value);
        const fileId = ticket!.attachments[0].id;
        expect((await api(request, "GET", "/community/support/?type=feedback", student.access)).status).toBe(403);
        expect((await api(request, "GET", `/community/posts/${ticketId}/`, student.access)).status).toBe(404);
        expect((await api(request, "GET", `/community/posts/${ticketId}/attachments/${fileId}/download/`, student.access)).status).toBe(404);
        for (const token of [admin.access, student.access]) {
          expect((await api(request, "GET", "/community/platform/inbox/?type=feedback", token)).status).toBe(403);
          expect((await api(request, "GET", `/community/platform/inbox/${ticketId}/attachments/${fileId}/download/`, token)).status).toBe(403);
        }
      });
      await test.step("홈페이지 꾸미기에서 자체 사진을 저장하고 공개본과 다시 대조", async () => {
        const initial = await expectApi<{ draft_config: Record<string, unknown>; template_key: string }>(request, "GET", "/core/landing/admin/", admin.access);
        const headline = "수업에서 만나는 과학 " + Date.now();
        const btn = (name: string) => page.getByRole("button", { name, exact: true });
        await page.setViewportSize({ width: 1366, height: 900 });
        await page.goto(QA_BASE + "/workspace/settings/landing");
        await acknowledgeInitialAccountPromptsIfVisible(page);
        await page.getByRole("button", { name: /강사 소개형/ }).click();
        await btn("첫 화면").click();
        await page.getByLabel("한 줄 소개").fill(headline);
        await page.locator('input[type="file"][aria-label="대표 사진"]').setInputFiles(photo("qa-landing-cover.png"));
        await expect(btn("사진 1 교체")).toBeVisible({ timeout: 30_000 });
        await page.locator("fieldset").getByRole("button", { name: "메뉴", exact: true }).click();
        await page.getByLabel("게시판 메뉴 이름").fill("학원 소식");
        await btn("게시판 위로 이동").click();
        await btn("게시물").click();
        await btn("홈페이지에 표시").click();
        await btn("＋ 게시물 추가").click();
        await page.getByLabel("게시물 제목").fill("실험 수업 안내");
        await btn("초안 저장").click();
        await expect(page.getByText(/초안이 저장되었습니다/)).toBeVisible({ timeout: 30_000 });
        const unchanged = await expectApi<{ config: { tagline: string } }>(request, "GET", "/core/landing/public/", student.access);
        expect(unchanged.config.tagline === headline).toBe(false);
        await page.reload();
        await btn("첫 화면").click();
        await expect(page.getByLabel("한 줄 소개")).toHaveValue(headline);
        await btn("변경사항 게시").click();
        await expect(page.getByText(/게시했습니다\. 공개/)).toBeVisible({ timeout: 30_000 });
        await page.goto(QA_BASE + "/landing");
        await expect(page.getByRole("heading", { name: headline })).toBeVisible();
        await expect(page.getByText("실험 수업 안내", { exact: true })).toBeVisible();
        await expect(page.getByTestId("landing-nav-top-board")).toHaveText("학원 소식");
        await page.setViewportSize({ width: 390, height: 844 });
        await page.reload();
        await expect.poll(() => page.locator('[data-layout="portrait"] img').first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
        await page.getByTestId("landing-nav-burger").click();
        await expect(page.getByTestId("landing-nav-item-shortcuts-board")).toHaveText("학원 소식");
        await page.getByTestId("landing-nav-item-shortcuts-board").click();
        await expect(page).toHaveURL(QA_BASE + "/landing/board");
        const published = await expectApi<{ config: { tagline: string } }>(request, "GET", "/core/landing/public/", student.access);
        expect(published.config.tagline === headline).toBe(true);
        await expectApi(request, "PUT", "/core/landing/admin/", admin.access, { template_key: initial.template_key, draft_config: initial.draft_config });
        await expectApi(request, "POST", "/core/landing/publish/", admin.access, {});
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${QA_BASE}/landing/community/board/write`);
      await page.getByTestId("landing-community-write-title").fill(`qa-landing-photo-${Date.now()}`);
      await page.getByTestId("landing-community-write-content").fill("홈페이지 학원 커뮤니티 사진 저장과 상세 표시 확인");
      await page.getByTestId("landing-community-write-files").setInputFiles(photo("qa-landing-community.png"));
      const landingCreated = page.waitForResponse(isCreate("/community/posts/"));
      await page.getByTestId("landing-community-write-submit").click();
      const landingResult = await landingCreated; expect(landingResult.status()).toBe(201);
      const landingId = Number((await landingResult.json()).id); owned.push(landingId);
      await expect(page).toHaveURL(`${QA_BASE}/landing/community/board/posts/${landingId}`);
      await verifyImages(page, 1, ".public-photos__gallery img", "landing-community");
      const landingRead = await expectApi<{ attachments: unknown[] }>(request, "GET", `/community/posts/${landingId}/`, student.access);
      expect(landingRead.attachments).toHaveLength(1);
      await test.step("교직원 전용 공지·자료·댓글과 대시보드 확인", async () => {
        await verifyStaffBoard(page, request, admin.access, student.access);
      });
    } finally {
      for (const id of owned) expect((await api(request, "DELETE", `/community/posts/${id}/`, admin.access)).status).toBe(204);
      guard.assertClean();
    }
  });

  test("public board and review photos → author edit → desktop/390px reload → approved public read", async ({ page, request }) => {
    assertQaStudentParentRuntime();
    const guard = await installQaStudentParentBoundary(page, request);
    const admin = await loginAdmin(request);
    // Publish only this disposable tenant's generated landing configuration.
    await expectApi(request, "PUT", "/core/landing/admin/", admin.access, {});
    await expectApi(request, "POST", "/core/landing/publish/", admin.access, {});
    const student = await loginApi(request, process.env.E2E_STUDENT_USER!, QA_STUDENT_PASSWORD);
    await seedBrowserAuth(page, student);
    const owned: Array<{ kind: string; id: number }> = [];
    try {
      await page.goto(`${QA_BASE}/landing/board/write`);
      await page.getByTestId("board-write-title").fill(`qa-public-photo-${Date.now()}`);
      await page.locator(".ProseMirror").fill("공개 게시판 사진 저장 확인");
      await page.locator('.rich-editor input[accept="image/*"]').setInputFiles(photo("qa-public.png"));
      const created = page.waitForResponse(isCreate("/landing-public/board/"));
      await page.getByTestId("board-write-submit").click();
      const result = await created; expect(result.status()).toBe(201);
      const id = Number((await result.json()).id); owned.push({ kind: "board", id });
      await expect(page).toHaveURL(`${QA_BASE}/landing/board/${id}`);
      await verifyImages(page, 1, ".public-photos__gallery img", "public-board-created");
      await page.goto(`${QA_BASE}/landing/board/${id}/edit`);
      await page.getByTestId("board-edit-title").fill("qa-public-photo 수정 확인");
      await page.getByTestId("board-edit-submit").click();
      await expect(page).toHaveURL(`${QA_BASE}/landing/board/${id}`);
      await verifyImages(page, 1, ".public-photos__gallery img", "public-board-edited");
      expect((await api(request, "GET", `/landing-public/board/${id}/`, "")).status).toBe(200);

      await page.goto(`${QA_BASE}/landing/reviews/write`);
      await page.getByTestId("review-write-content").fill("격리 개발환경에서 수강후기 사진 저장과 조회를 검증합니다.");
      await page.getByLabel("사진 첨부", { exact: true }).setInputFiles(photo("qa-review.png"));
      const reviewCreated = page.waitForResponse(isCreate("/landing-public/reviews/"));
      await page.getByTestId("review-write-submit").click();
      const reviewResult = await reviewCreated; expect(reviewResult.status()).toBe(201);
      const reviewId = Number((await reviewResult.json()).id); owned.push({ kind: "reviews", id: reviewId });
      await expect(page).toHaveURL(`${QA_BASE}/landing/reviews/${reviewId}`);
      await verifyImages(page, 1, ".public-photos__gallery img", "public-review");
      expect((await api(request, "GET", `/landing-public/reviews/${reviewId}/`, "")).status).toBe(404);
      await expectApi(request, "POST", `/landing-public/reviews/${reviewId}/moderate/`, admin.access, { status: "approved" });
      const approved = await expectApi<{ photos: string[] }>(request, "GET", `/landing-public/reviews/${reviewId}/`, "");
      expect(approved.photos).toHaveLength(1);
    } finally {
      for (const { kind, id } of owned) expect((await api(request, "DELETE", `/landing-public/${kind}/${id}/`, admin.access)).status).toBe(204);
      guard.assertClean();
    }
  });
});
