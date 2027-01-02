import { test, expect } from "../fixtures/strictTest";
import { homeworkHeic, installHomeworkHeicPreview } from "../helpers/homeworkHeicFixture";
import type { Page, Route } from "@playwright/test";

const BASE =
  process.env.E2E_BASE_URL ||
  process.env.PLAYWRIGHT_BASE_URL ||
  process.env.E2E_LOCAL_BASE_URL ||
  "http://127.0.0.1:5175";
const POST_ID = 990001;

async function installRegistrationPolicyMocks(
  page: Page,
  options: {
    registrationStatus: 200 | 403 | 503;
    settingsStatus?: 200 | 403 | 503;
    holdSettings?: boolean;
    qnaPending?: number;
  },
) {
  const mutationRequests: string[] = [];
  let registrationStatus = options.registrationStatus;
  let settingsStatus = options.settingsStatus ?? 200;
  let holdSettings = options.holdSettings ?? false;
  let releaseSettingsWaiter: (() => void) | undefined;
  const qnaPending = options.qnaPending ?? 0;
  const registration = {
    id: 991001,
    name: "과거 가입 요청",
    phone: "01000000001",
    parent_phone: "01000000002",
    school_type: "HIGH",
    grade: "1",
    gender: "F",
    memo: "",
    status: "pending",
    created_at: "2026-08-23T00:00:00+09:00",
    high_school: "테스트고",
  };

  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const json = (body: unknown, status = 200) => route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });

    if (
      path.startsWith("/students/registration_requests/") &&
      request.method() !== "GET" &&
      request.method() !== "OPTIONS"
    ) {
      mutationRequests.push(`${request.method()} ${path}`);
    }
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/core/program/") {
      return json({
        tenantCode: registrationStatus === 403 ? "godmin" : "hakwonplus",
        display_name: "테스트 학원",
        ui_config: {},
        feature_flags: {},
        is_active: true,
      });
    }
    if (path === "/core/me/") {
      return json({
        id: 101,
        username: "teacher",
        name: "선생님",
        phone: null,
        is_staff: true,
        is_superuser: false,
        tenantRole: "admin",
      });
    }
    if (path === "/students/registration_requests/settings/") {
      if (holdSettings) {
        await new Promise<void>((resolve) => {
          releaseSettingsWaiter = resolve;
        });
      }
      if (settingsStatus !== 200) {
        return json({ detail: "temporary settings failure" }, settingsStatus);
      }
      return json({ auto_approve: true });
    }
    if (path === "/students/registration_requests/") {
      if (registrationStatus === 403) {
        return json({
          code: "self_registration_disabled",
          detail: "이 학원은 운영정책상 학생 회원가입을 사용하지 않습니다.",
        }, 403);
      }
      if (registrationStatus === 503) {
        return json({ detail: "temporary failure" }, 503);
      }
      return json({ count: 1, results: [registration] });
    }
    if (path === "/lectures/sessions/") return json({ count: 0, results: [] });
    if (path === "/clinic/participants/") return json({ count: 0, results: [] });
    if (path === "/community/admin/posts/") {
      const rows = url.searchParams.get("post_type") === "qna"
        ? Array.from({ length: qnaPending }, (_, index) => ({
            id: 880_000 + index,
            replies_count: 0,
            author_role: "student",
            category_label: "question",
          }))
        : [];
      return json({ count: rows.length, results: rows });
    }
    if (path === "/submissions/submissions/pending/") return json([]);
    if (path === "/results/admin/teacher-dashboard-counts/") return json({ video_failed: 0, qna_pending: qnaPending, counsel_pending: 0, submission_pending: 0, homework_review_pending: 0, homework_review_by_homework: {} });
    if (path === "/core/landing/admin/consult/") return json({ summary: { unread: 0 } });
    if (path === "/community/admin/reports/pending-count/") return json({ count: 0 });
    if (path === "/community/notifications/unread-count/") return json({ count: 0 });
    if (path === "/lectures/attendance/arrival-overview/") {
      return json({
        generated_at: "2026-08-27T09:00:00+09:00",
        today: "2026-08-27",
        tomorrow: "2026-08-28",
        range_end: "2026-09-03",
        range_days: 7,
        soon_window_minutes: 60,
        summary: { soon: 0, today: 0, tomorrow: 0, upcoming: 0, overdue: 0, time_unset: 0 },
        items: [],
      });
    }
    return json({ count: 0, results: [] });
  });

  await page.addInitScript((tenantCode) => {
    localStorage.setItem("access", "mock-access");
    localStorage.setItem("refresh", "mock-refresh");
    localStorage.setItem("tenant_code", tenantCode);
    sessionStorage.setItem("tenantCode", tenantCode);
    localStorage.setItem("teacher:preferAdmin", "0");
  }, registrationStatus === 403 ? "godmin" : "hakwonplus");

  return {
    mutationRequests,
    setRegistrationStatus(status: 200 | 403 | 503) {
      registrationStatus = status;
    },
    setSettingsStatus(status: 200 | 403 | 503) {
      settingsStatus = status;
    },
    releaseSettings() {
      holdSettings = false;
      releaseSettingsWaiter?.();
      releaseSettingsWaiter = undefined;
    },
  };
}

test.describe("선생님 소통 모바일 답변 시트", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  });

  test("Q&A 사진을 보며 키보드 위에서 답변을 작성하고 실패한 사진 첨부를 다시 등록한다", async ({ page }) => {
    const { url } = await installHomeworkHeicPreview(page);
    const answer = "감수 2분열이라서 그래요.";
    const replyKeys: string[] = [];
    const photoBytes = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGM4aFYDRww4OQBWkBFlOSF6ngAAAABJRU5ErkJggg==";
    const photo = {
      id: 992,
      original_name: "모바일 풀이.png",
      content_type: "image/png",
      size_bytes: Buffer.from(photoBytes, "base64").length,
      created_at: "2026-06-03T08:50:00.000Z",
      download_url: `data:image/png;base64,${photoBytes}`,
    };
    const post = {
      attachments: [
        { id: 991, original_name: "질문사진.heic", size_bytes: homeworkHeic.length, content_type: "image/heic", download_url: url },
        { ...photo, id: 993, original_name: "문제 지문.pdf", content_type: "application/pdf", download_url: null },
        { ...photo, id: 994, original_name: "질문 두 번째.png" },
      ],
      id: POST_ID,
      post_type: "qna",
      title: "[E2E] 모바일 답변 버튼 회귀",
      content: "<p>감수 1분열 중기는 다양성과 상관이 있는데</p><p>왜 감수 2분열 중기는 다양성과 상관이 없나요</p>",
      author_display_name: "어찬희",
      author_role: "student",
      replies_count: 0,
      created_at: "2026-06-03T08:49:00.000Z",
    };
    const replies: Array<{
      id: number;
      post: number;
      content: string;
      author_display_name: string;
      author_role: string;
      created_at: string;
      attachments: Array<typeof photo>;
    }> = [];

    await page.route("**/api/v1/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.replace(/^\/api\/v1/, "");
      const json = (body: unknown, status = 200) =>
        route.fulfill({
          status,
          contentType: "application/json",
          body: JSON.stringify(body),
        });

      if (path === "/core/program/") {
        return json({
          tenantCode: "hakwonplus",
          display_name: "학원플러스",
          ui_config: { login_title: "학원플러스" },
          feature_flags: {},
          is_active: true,
        });
      }

      if (path === "/core/me/") {
        return json({
          id: 101,
          username: "teacher",
          name: "선생님",
          phone: null,
          is_staff: true,
          is_superuser: false,
          tenantRole: "admin",
        });
      }

      if (path === "/community/admin/posts/") {
        const postType = url.searchParams.get("post_type");
        const results = postType === "qna" ? [post] : [];
        return json({ results, count: results.length });
      }

      if (path === "/community/posts/" && request.method() === "GET") {
        const assigned = { ...post, qna_assignment: { lecture_id: 13, lecture_title: "과학반", state: "assigned", is_mine: true } };
        return json({ results: [assigned], count: 1, my_pending: 1, unassigned_pending: 0 });
      }

      if (path === `/community/posts/${POST_ID}/replies/` && request.method() === "GET") {
        return json({ results: replies, count: replies.length });
      }

      if (path === `/community/posts/${POST_ID}/replies/with-images/` && request.method() === "POST") {
        const body = request.postDataBuffer()?.toString("utf8");
        expect(body).toContain(answer);
        expect(body).toContain('name="files"');
        const requestKey = body?.match(/name="idempotency_key"\r\n\r\n([^\r\n]+)/)?.[1];
        expect(requestKey).toBeTruthy();
        replyKeys.push(requestKey ?? "");
        const version = body?.match(/name="expected_reply_version"\r\n\r\n([^\r\n]+)/)?.[1];
        expect(version).toBe(replyKeys.length < 3 ? "0:0" : "1:880000");
        if (replyKeys.length === 1) return json({ detail: "답변 사진을 저장하지 못했습니다." }, 503);
        if (replyKeys.length === 2) {
          replies.push({
            id: 880000, post: POST_ID, content: "첫 번째 분열에 주목하세요.",
            author_display_name: "다른 선생님", author_role: "staff", created_at: new Date().toISOString(),
            attachments: [],
          });
          return json({ detail: "작성 중 답변이 등록되었습니다.", code: "qna_replies_changed" }, 409);
        }
        const reply = {
          id: 880001,
          post: POST_ID,
          content: answer,
          author_display_name: "선생님",
          author_role: "staff",
          created_at: new Date().toISOString(),
          attachments: [photo],
        };
        replies.push(reply);
        post.replies_count = replies.length;
        return json(reply, 201);
      }

      return json({});
    });

    await page.addInitScript(() => {
      localStorage.setItem("access", "mock-access");
      localStorage.setItem("refresh", "mock-refresh");
      localStorage.setItem("tenant_code", "hakwonplus");
      sessionStorage.setItem("tenantCode", "hakwonplus");
    });

    await page.goto(`${BASE}/workspace/mobile/comms?tab=qna`, { waitUntil: "load", timeout: 20_000 });
    await expect(page.getByText("답변 대기 · 내 담당 1건 · 미지정 0건")).toBeVisible();
    await page.getByRole("combobox", { name: "질문 담당 범위" }).selectOption("mine");
    await expect(page.getByText("과학반 · 내 담당")).toBeVisible();

    await expect(page.getByText(post.title)).toBeVisible({ timeout: 10_000 });
    await page.getByText(post.title).click();
    await expect(page.getByText("감수 1분열 중기는 다양성과 상관이 있는데")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("왜 감수 2분열 중기는 다양성과 상관이 없나요")).toBeVisible();
    await expect(page.getByRole("img", { name: "질문사진.heic", exact: true })).toHaveJSProperty("naturalWidth", 640);
    await expect.poll(async () => page.locator("body").innerText()).not.toContain("<p>");
    await expect(page.getByText("아직 답변이 없습니다")).toBeVisible({ timeout: 10_000 });

    await page.getByRole("button", { name: "답변 작성" }).click();
    const sheet = page.getByRole("dialog", { name: "답변 작성" });
    await expect(sheet).toBeVisible({ timeout: 10_000 });

    const reference = sheet.getByRole("region", { name: "질문 사진" });
    const firstPhoto = reference.getByRole("img", { name: "질문사진.heic", exact: true });
    const photoStage = reference.getByRole("group", { name: "사진 보기" });
    const editor = sheet.locator(".ProseMirror");
    await expect(firstPhoto).toHaveJSProperty("naturalWidth", 640);
    await expect(editor).toHaveCSS("font-size", "16px");
    await editor.fill(answer);

    // iOS shrinks and pans only the visual viewport when the keyboard opens.
    await page.evaluate(() => {
      const viewport = window.visualViewport!;
      Object.defineProperties(viewport, {
        height: { configurable: true, value: 420 },
        offsetTop: { configurable: true, value: 36 },
      });
      viewport.dispatchEvent(new Event("resize"));
      viewport.dispatchEvent(new Event("scroll"));
    });
    const fitsAboveKeyboard = () => sheet.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const visible = window.visualViewport!;
      return box.top >= visible.offsetTop - 1 && box.bottom <= visible.offsetTop + visible.height + 1
        && node.scrollWidth <= node.clientWidth + 1;
    });
    await expect.poll(fitsAboveKeyboard).toBe(true);
    await expect(reference).toBeInViewport({ ratio: 1 });
    await reference.getByRole("button", { name: "다음 사진" }).click();
    await expect(reference.getByRole("img", { name: "질문 두 번째.png" })).toHaveJSProperty("naturalWidth", 4);
    await reference.getByRole("button", { name: "이전 사진" }).click();
    await expect(firstPhoto).toHaveJSProperty("naturalWidth", 640);
    await reference.getByRole("button", { name: "질문 사진 확대" }).click();
    await expect.poll(() => photoStage.evaluate((stage) => stage.scrollWidth > stage.clientWidth)).toBe(true);
    await expect(editor).toHaveText(answer);
    await page.screenshot({ path: test.info().outputPath("teacher-photo-answer-390.png") });
    const chooser = page.waitForEvent("filechooser");
    await sheet.getByRole("button", { name: "이미지 삽입", exact: true }).click();
    await (await chooser).setFiles({ name: photo.original_name, mimeType: photo.content_type, buffer: Buffer.from(photoBytes, "base64") });
    await expect(sheet.getByRole("img", { name: photo.original_name, exact: true })).toBeVisible();

    await expect(firstPhoto).toBeInViewport();
    await expect(photoStage).toBeInViewport({ ratio: 0.99 });
    await expect.poll(() => photoStage.evaluate((stage) => stage.clientHeight)).toBeGreaterThanOrEqual(40);
    await expect(editor).toBeInViewport({ ratio: 0.95 });
    const submit = sheet.getByRole("button", { name: "등록", exact: true });
    await expect(submit).toBeVisible();
    await expect(submit).toBeEnabled();
    await expect
      .poll(() => submit.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return target === el || el.contains(target);
      }))
      .toBe(true);

    await submit.click();
    await expect(sheet.getByRole("alert")).toContainText("답변 사진을 저장하지 못했습니다.");
    await expect(editor).toHaveText(answer);
    await expect(firstPhoto).toBeInViewport();
    await expect(photoStage).toBeInViewport({ ratio: 0.99 });
    await expect.poll(() => photoStage.evaluate((stage) => stage.clientHeight)).toBeGreaterThanOrEqual(40);
    await expect(sheet.getByRole("img", { name: photo.original_name, exact: true })).toBeVisible();
    await expect.poll(fitsAboveKeyboard).toBe(true);
    const replyResponse = page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url().includes(`/community/posts/${POST_ID}/replies/`),
      { timeout: 10_000 },
    );
    await sheet.getByRole("button", { name: "다시 등록", exact: true }).click();
    expect((await replyResponse).status()).toBe(409);
    const review = sheet.getByRole("region", { name: "최신 답변 확인" });
    await expect(review).toContainText("첫 번째 분열에 주목하세요.");
    await expect(submit).toBeDisabled();
    await expect.poll(fitsAboveKeyboard).toBe(true);
    await page.screenshot({ path: test.info().outputPath("teacher-reply-conflict-390.png") });
    expect(replyKeys).toHaveLength(2);
    expect(replyKeys[1]).toBe(replyKeys[0]);
    await review.getByRole("button", { name: "확인 후 계속 작성" }).click();
    await expect(editor).toHaveText(answer);
    await expect(sheet.getByRole("img", { name: photo.original_name, exact: true })).toBeVisible();
    await expect.poll(fitsAboveKeyboard).toBe(true);
    await sheet.getByRole("button", { name: "후속 답변 등록", exact: true }).click();
    await expect(sheet).not.toBeVisible({ timeout: 10_000 });
    expect(replyKeys).toHaveLength(3);
    expect(replyKeys[2]).not.toBe(replyKeys[0]);
    await expect(page.getByText(answer)).toBeVisible({ timeout: 10_000 });
    const savedPhoto = page.getByRole("img", { name: "답변 사진: 모바일 풀이.png" });
    await expect(savedPhoto).toHaveJSProperty("naturalWidth", 4);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(savedPhoto).toHaveJSProperty("naturalWidth", 4);
    await expect.poll(async () => page.locator("body").innerText()).not.toContain("<p>");
  });

  test("휴지통에서 답변만 복구하고 질문과 다른 답변은 그대로 둔다", async ({ page }, info) => {
    await installRegistrationPolicyMocks(page, { registrationStatus: 200 });
    const post = { id: POST_ID, post_type: "qna", title: "2단계 풀이가 궁금해요", content: "두 번째 줄이 어렵습니다.",
      author_role: "student", created_at: "2026-08-23T01:21:00Z" };
    const replies = [1, 2].map(id => ({ id, post: POST_ID, author_role: "staff", content: `${id}단계 풀이`,
      created_at: "2026-08-23T02:00:00Z" }));
    const writes: string[] = [];
    let deleted = false;
    await page.route("**/api/v1/community/**", async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname.split("/community/")[1];
      const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
      if (req.method() === "OPTIONS") return route.fallback();
      if (req.method() !== "GET") writes.push(path);
      const results = deleted ? replies.slice(0, 1) : replies;
      if (path === "posts/") return json({ count: 1, results: [{ ...post, replies_count: results.length }] });
      if (path === `posts/${POST_ID}/replies/`) return json(results);
      if (path === `posts/${POST_ID}/replies/2/` && req.method() === "DELETE") {
        deleted = true;
        return route.fulfill({ status: 204 });
      }
      if (path === "posts/qna-trash/") return json({ count: deleted ? 1 : 0, results: !deleted ? [] : [{
        id: 42, post_id: POST_ID, reply_id: 2, kind: "reply", title: post.title, preview: `<p>${replies[1].content}</p>`,
        attachment_count: 0, reply_count: 0, deleted_at: "2026-08-23T02:10:00Z",
      }] });
      if (path === "posts/qna-trash/42/restore/" && req.method() === "POST") {
        if (writes.length === 2) return json({ detail: "복구하기 전에 변경된 내용을 확인하세요." }, 409);
        deleted = false;
        return json({ post_id: POST_ID, reply_id: 2 });
      }
      return route.fallback();
    });
    await page.goto(`${BASE}/workspace/mobile/comms?tab=qna&id=${POST_ID}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await expect(page.getByText(post.title)).toBeVisible({ timeout: 45_000 });
    const confirm = page.getByRole("alertdialog");
    await page.getByRole("button", { name: "이 답변 삭제" }).last().click();
    await expect(confirm).toContainText("2단계 풀이");
    await expect(confirm.getByRole("button", { name: "취소" })).toBeFocused();
    await confirm.getByRole("button", { name: "이 답변 삭제" }).click();
    await expect(page.getByText("2단계 풀이", { exact: true })).toHaveCount(0);
    await expect(page.getByText("1단계 풀이", { exact: true })).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "휴지통" }).click();
    const bin = page.getByRole("dialog").filter({ hasText: "질문과 답변 휴지통" });
    await expect(bin.getByText("2단계 풀이", { exact: true })).toBeVisible();
    expect(await bin.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath("mobile-reply-trash.png"), animations: "disabled" });
    for (const attempt of [1, 2]) {
      await bin.getByRole("button", { name: "답변 복구" }).click();
      await confirm.getByRole("button", { name: "답변 복구" }).click();
      if (attempt === 1) {
        await expect(bin.getByRole("alert")).toContainText("복구하기 전에 변경된 내용을 확인하세요.");
        await bin.getByRole("button", { name: "목록 다시 불러오기" }).click();
      }
    }
    await expect(bin).toHaveCount(0);
    await expect(page.getByText("2단계 풀이", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText("1단계 풀이", { exact: true })).toBeVisible();
    await expect(page.getByText("2단계 풀이", { exact: true })).toBeVisible();
    expect(writes).toEqual([`posts/${POST_ID}/replies/2/`, "posts/qna-trash/42/restore/", "posts/qna-trash/42/restore/"]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  });

  test("게시글 DB 삭제 뒤 스토리지 정리 대기는 재삭제 없이 목록으로 복귀한다", async ({ page }) => {
    let deleteRequests = 0;
    let listRequests = 0;
    let postVisible = true;
    const post = {
      id: POST_ID,
      post_type: "notice",
      title: "삭제 정리 대기 공지",
      content: "<p>원본 파일 정리를 확인합니다.</p>",
      author_display_name: "선생님",
      author_role: "staff",
      replies_count: 0,
      created_at: "2026-09-13T00:00:00.000Z",
    };

    await page.route("**/api/v1/**", async (route: Route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.replace(/^\/api\/v1/, "");
      const json = (body: unknown, status = 200) => route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
      });

      if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
      if (path === "/core/program/") {
        return json({ tenantCode: "hakwonplus", display_name: "학원플러스", ui_config: {}, feature_flags: {}, is_active: true });
      }
      if (path === "/core/me/") {
        return json({ id: 101, username: "teacher", name: "선생님", is_staff: true, is_superuser: false, tenantRole: "admin" });
      }
      if (path === "/community/posts/" && request.method() === "GET") {
        listRequests += 1;
        const results = postVisible ? [post] : [];
        return json({ count: results.length, results });
      }
      if (path === `/community/posts/${POST_ID}/` && request.method() === "DELETE") {
        deleteRequests += 1;
        postVisible = false;
        return json({
          code: "community_storage_cleanup_pending",
          detail: "공지는 삭제됐지만 일부 원본 파일 정리가 지연되고 있습니다.",
          deleted: { posts: 1, attachments: 1, r2_objects: 0 },
          storage_cleanup: { pending: 0, failed: 1, cleaned: 0 },
        }, 502);
      }
      if (path === `/community/posts/${POST_ID}/replies/`) return json({ count: 0, results: [] });
      if (path === "/community/admin/posts/") return json({ count: 0, results: [] });
      if (path.includes("pending-count") || path.includes("unread-count")) return json({ count: 0 });
      return json({ count: 0, results: [] });
    });

    await page.addInitScript(() => {
      localStorage.setItem("access", "mock-access");
      localStorage.setItem("refresh", "mock-refresh");
      localStorage.setItem("tenant_code", "hakwonplus");
      sessionStorage.setItem("tenantCode", "hakwonplus");
    });

    await page.goto(`${BASE}/workspace/mobile/comms`, { waitUntil: "domcontentloaded", timeout: 45_000 });
    const row = page.getByRole("button", { name: /삭제 정리 대기 공지/ });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.click();
    await page.getByRole("button", { name: "게시글 작업 메뉴" }).click();
    await page.getByRole("button", { name: "삭제", exact: true }).click();
    await page.getByRole("alertdialog", { name: "글 삭제" }).getByRole("button", { name: "삭제", exact: true }).click();

    await expect(page.getByRole("status")).toContainText("공지는 삭제됐지만 일부 원본 파일 정리가 지연");
    await expect(page.getByRole("status")).toContainText("미완료 원본 파일 1개");
    await expect(page.getByText(post.title, { exact: true })).toHaveCount(0);
    await expect.poll(() => listRequests).toBeGreaterThan(1);
    expect(deleteRequests).toBe(1);
  });

  test("모바일 편집은 첨부 응답 유실 뒤 본문 중복 저장 없이 같은 요청으로 복구한다", async ({ page }) => {
    let patches = 0;
    const keys: string[] = [];
    let post = {
      id: POST_ID, post_type: "notice", title: "사진 수정 공지", content: "<p>기존 내용</p>",
      author_display_name: "선생님", author_role: "staff", replies_count: 0,
      created_at: "2026-09-13T00:00:00.000Z", attachments: [] as unknown[],
    };
    await page.route("**/api/v1/**", async (route: Route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
      const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
      if (path === "/core/program/") return json({ tenantCode: "hakwonplus", display_name: "학원플러스", ui_config: {}, feature_flags: {}, is_active: true });
      if (path === "/core/me/") return json({ id: 101, username: "teacher", name: "선생님", is_staff: true, is_superuser: false, tenantRole: "admin" });
      if (path === "/community/posts/") return json({ count: 1, results: [post] });
      if (path === `/community/posts/${POST_ID}/`) {
        if (request.method() === "PATCH") { patches += 1; post = { ...post, ...request.postDataJSON() }; }
        return json(post);
      }
      if (path === `/community/posts/${POST_ID}/attachments/` && request.method() === "POST") {
        keys.push(request.postDataBuffer()?.toString("latin1").match(/name="idempotency_key"\r\n\r\n([^\r\n]+)/)?.[1] ?? "");
        post.attachments = [{ id: 991, original_name: "수정사진.png", size_bytes: 68, content_type: "image/png" }];
        return keys.length === 1 ? json({ detail: "사진 응답 확인 실패" }, 503) : json(post.attachments, 201);
      }
      return json({ count: 0, results: [] });
    });
    await page.addInitScript(() => {
      localStorage.setItem("access", "mock-access"); localStorage.setItem("refresh", "mock-refresh");
      localStorage.setItem("tenant_code", "hakwonplus"); sessionStorage.setItem("tenantCode", "hakwonplus");
    });
    await page.goto(`${BASE}/workspace/mobile/comms?tab=notice&id=${POST_ID}`);
    await page.getByRole("button", { name: "게시글 작업 메뉴" }).click();
    await page.getByRole("button", { name: "편집", exact: true }).click();
    await expect(page.locator(".ProseMirror")).toHaveText("기존 내용");
    await page.locator(".ProseMirror").fill("수정한 본문");
    await page.locator('.rich-editor input[accept="image/*"]').setInputFiles({ name: "수정사진.png", mimeType: "image/png", buffer: Buffer.from("mock image") });
    await page.getByRole("button", { name: "저장", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("사진 응답 확인 실패");
    await expect(page.getByRole("button", { name: "수정사진.png 제거" })).toBeDisabled();
    await page.getByRole("button", { name: "첨부 다시 시도", exact: true }).click();
    await expect(page.getByText("첨부파일 1개", { exact: true })).toBeVisible();
    expect(patches).toBe(1); expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(""); expect(keys[1]).toBe(keys[0]);
    await page.reload();
    await expect(page.getByText("첨부파일 1개", { exact: true })).toBeVisible();
    await expect(page.getByText("수정한 본문", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("첨부 응답 실패는 글을 삭제하지 않고 같은 글과 요청으로 재시도한다", async ({ page }) => {
    let listRequests = 0;
    let createRequests = 0;
    const uploadKeys: string[] = [];
    let deleteRequests = 0;
    const createdPost = {
      id: POST_ID,
      post_type: "notice",
      title: "첨부 실패 공지",
      content: "<p>첨부 실패를 확인합니다.</p>",
      author_display_name: "선생님",
      author_role: "staff",
      replies_count: 0,
      created_at: "2026-09-13T00:00:00.000Z",
    };

    await page.route("**/api/v1/**", async (route: Route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.replace(/^\/api\/v1/, "");
      const json = (body: unknown, status = 200) => route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
      });

      if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
      if (path === "/core/program/") {
        return json({ tenantCode: "hakwonplus", display_name: "학원플러스", ui_config: {}, feature_flags: {}, is_active: true });
      }
      if (path === "/core/me/") {
        return json({ id: 101, username: "teacher", name: "선생님", is_staff: true, is_superuser: false, tenantRole: "admin" });
      }
      if (path === "/community/posts/" && request.method() === "GET") {
        listRequests += 1;
        return json({ count: 0, results: [] });
      }
      if (path === "/community/posts/" && request.method() === "POST") { createRequests += 1; return json(createdPost, 201); }
      if (path === `/community/posts/${POST_ID}/attachments/` && request.method() === "POST") {
        const body = request.postDataBuffer()?.toString("latin1") ?? "";
        uploadKeys.push(body.match(/name="idempotency_key"\r\n\r\n([^\r\n]+)/)?.[1] ?? "");
        return uploadKeys.length === 1 ? json({ detail: "첨부 업로드 실패" }, 503) : json([], 201);
      }
      if (path === `/community/posts/${POST_ID}/` && request.method() === "DELETE") {
        deleteRequests += 1;
        return json({
          code: "community_storage_cleanup_pending",
          detail: "임시 게시글은 삭제됐지만 일부 원본 파일 정리가 지연되고 있습니다.",
          deleted: { posts: 1, attachments: 0, r2_objects: 0 },
          storage_cleanup: { pending: 1, failed: 0, cleaned: 0 },
        }, 502);
      }
      if (path === "/community/scope-nodes/") return json([]);
      if (path === "/community/admin/posts/") return json({ count: 0, results: [] });
      if (path.includes("pending-count") || path.includes("unread-count")) return json({ count: 0 });
      return json({ count: 0, results: [] });
    });

    await page.addInitScript(() => {
      localStorage.setItem("access", "mock-access");
      localStorage.setItem("refresh", "mock-refresh");
      localStorage.setItem("tenant_code", "hakwonplus");
      sessionStorage.setItem("tenantCode", "hakwonplus");
    });

    await page.goto(`${BASE}/workspace/mobile/comms`, { waitUntil: "domcontentloaded", timeout: 45_000 });
    // Both the toolbar and empty-state action remain available once the list settles.
    await expect(page.getByRole("button", { name: "공지사항 작성", exact: true })).toHaveCount(2);
    await page.locator('button[aria-label="공지사항 작성"]').click();
    const sheet = page.getByRole("dialog", { name: "공지사항 작성" });
    await sheet.getByPlaceholder("공지사항 제목").fill(createdPost.title);
    await sheet.locator(".ProseMirror").fill("첨부 실패를 확인합니다.");
    await sheet.locator('.rich-editor input[type="file"]:not([accept])').setInputFiles({
      name: "실패-첨부.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("attachment upload failure"),
    });
    const listRequestsBeforeSubmit = listRequests;
    await sheet.getByRole("button", { name: "공지사항 등록" }).click();

    await expect(sheet.getByRole("alert")).toContainText("첨부 업로드 실패");
    await expect(sheet.getByRole("status")).toContainText("글은 저장되었습니다.");
    await expect(sheet.getByText("실패-첨부.pdf", { exact: true })).toBeVisible();
    expect(deleteRequests).toBe(0);
    await sheet.getByRole("button", { name: "첨부 다시 시도", exact: true }).click();
    await expect(sheet).not.toBeVisible();
    expect(createRequests).toBe(1);
    expect(uploadKeys).toHaveLength(2);
    expect(uploadKeys[0]).not.toBe("");
    expect(uploadKeys[1]).toBe(uploadKeys[0]);
    await expect.poll(() => listRequests).toBeGreaterThan(listRequestsBeforeSubmit);
    expect(deleteRequests).toBe(0);
  });
});

test.describe("선생님 가입 정책과 대기 업무 경계", () => {
  test.use({ serviceWorkers: "block" });

  test("상담 시간 개설이 겹치면 작성하던 정보를 유지하고 수정할 수 있다", async ({ page }) => {
    await installRegistrationPolicyMocks(page, { registrationStatus: 200 });
    const items: Array<Record<string, unknown>> = [];
    let submitted = 0;
    await page.route("**/community/counsel-slots/**", async (route) => {
      const request = route.request();
      if (request.method() === "GET") return route.fulfill({ json: { teachers: [{ id: 81, name: "담당 교사" }], items } });
      if (request.method() !== "POST") return route.fallback();
      if (++submitted === 1) return route.fulfill({ status: 409, json: { detail: "상담 시간이 겹칩니다." } });
      items.push({ ...request.postDataJSON(), teacher_name: "담당 교사", id: 77, status: "open", version: "v1" });
      return route.fulfill({ status: 201, json: items[0] });
    });
    await page.goto(`${BASE}/workspace/mobile/comms?tab=counsel`, { waitUntil: "load" });
    await page.getByRole("button", { name: "상담 시간표 관리" }).click();
    const dialog = page.getByRole("dialog", { name: "상담 시간표" });
    await dialog.getByRole("button", { name: "상담 시간 열기" }).click();
    const assignee = dialog.getByRole("combobox", { name: "담당자", exact: true });
    await expect(assignee).toHaveValue("81");
    await assignee.selectOption("81");
    const day = new Date(Date.now() + 172_800_000).toISOString().slice(0, 10);
    await dialog.getByLabel("상담 날짜").fill(day);
    await dialog.getByLabel("장소 (선택)").fill("진로상담실");
    const submit = async () => {
      await dialog.getByRole("button", { name: "일정 검토" }).click();
      await dialog.getByRole("button", { name: "시간 열기 확인" }).click();
    };
    await submit();
    await expect(dialog.getByRole("alert")).toContainText("최신 시간표");
    await expect(assignee).toHaveValue("81");
    await expect(dialog.getByLabel("장소 (선택)")).toHaveValue("진로상담실");
    await dialog.getByLabel("종료 시각").fill("16:20");
    await submit();
    await expect(dialog.getByRole("listitem")).toContainText("예약 가능");
    expect(items[0]).toMatchObject({ teacher_id: 81, starts_at: day + "T16:00:00+09:00", ends_at: day + "T16:20:00+09:00" });
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  });

  test("자가 가입 비활성 요청은 업무로 광고하지 않고 기록 안내만 보여준다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { mutationRequests } = await installRegistrationPolicyMocks(page, { registrationStatus: 403 });

    await page.goto(`${BASE}/workspace/mobile`, { waitUntil: "load", timeout: 20_000 });
    await expect(page.getByText("가입 신청 학생", { exact: true })).toHaveCount(0);
    await expect(page.getByText("업무 확인 필요", { exact: true })).toHaveCount(0);
    await expect(page.getByText("정리됨", { exact: true }).first()).toBeVisible();

    await page.goto(`${BASE}/workspace/mobile/comms?tab=requests`, { waitUntil: "load", timeout: 20_000 });
    await expect(page.getByText("학생 자가 가입을 사용하지 않습니다", { exact: true })).toBeVisible();
    await expect(page.getByText(/정책 변경 전에 접수된 요청은 기록으로 보존/)).toBeVisible();
    await expect(page.getByRole("button", { name: "승인", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "거절", exact: true })).toHaveCount(0);
    expect(mutationRequests).toEqual([]);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  for (const viewport of [{ width: 1366, height: 900 }, { width: 390, height: 844 }]) {
    test(`자가 가입 사용 학원은 대시보드에서 전체 연락처를 확인한다 (${viewport.width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      await installRegistrationPolicyMocks(page, { registrationStatus: 200 });

      await page.goto(`${BASE}/workspace/mobile`, { waitUntil: "load", timeout: 20_000 });
      await expect(page.getByRole("heading", { name: "가입 신청 학생 1건" })).toBeVisible();
      await page.getByRole("button", { name: "처리 필요 처리하러 가기" }).click();

      await expect(page).toHaveURL(/\/workspace\/mobile\/comms\?tab=requests$/);
      await page.getByText("과거 가입 요청", { exact: true }).click();
      const detail = page.getByRole("dialog", { name: "등록요청 상세" });
      await detail.getByRole("button", { name: "승인", exact: true }).click({ trial: true });
      await detail.getByRole("button", { name: "거절", exact: true }).click({ trial: true });
      await expect(detail.getByText("연락처", { exact: true })).toBeInViewport({ ratio: 1 });
      await expect(detail.getByText("학부모 연락처", { exact: true })).toBeInViewport({ ratio: 1 });
      await expect(detail.getByText("010-0000-0001", { exact: true })).toBeInViewport({ ratio: 1 });
      await expect(detail.getByText("010-0000-0002", { exact: true })).toBeInViewport({ ratio: 1 });
      await expect(detail.getByRole("link", { name: "010-0000-0001", exact: true })).toHaveAttribute("href", "tel:01000000001");
      await expect(detail.getByRole("link", { name: "010-0000-0002", exact: true })).toHaveAttribute("href", "tel:01000000002");
      await expect.poll(() => detail.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await testInfo.attach(`registration-full-contacts-${viewport.width}`, {
        body: await page.screenshot({ path: testInfo.outputPath(`registration-full-contacts-${viewport.width}.png`), animations: "disabled" }),
        contentType: "image/png",
      });
      await page.evaluate(() => {
        const key = "academy:auth-active-generation:v1";
        const oldValue = localStorage.getItem(key);
        localStorage.setItem(key, "qa-registration-other-account");
        window.dispatchEvent(new StorageEvent("storage", { key, oldValue, newValue: "qa-registration-other-account" }));
      });
      await expect(page).toHaveURL(/\/login(?:\/|\?|$)/);
      await expect(page.getByText(/010-0000-0001|010-0000-0002/)).toHaveCount(0);
    });
  }

  test("가입 신청 설정은 조회 성공 전 변경할 수 없고 재시도 뒤에만 열린다", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    const policy = await installRegistrationPolicyMocks(page, {
      registrationStatus: 200,
      settingsStatus: 503,
      holdSettings: true,
    });

    await page.goto(`${BASE}/workspace/students/requests`, { waitUntil: "load", timeout: 20_000 });
    await expect(page.getByText("과거 가입 요청", { exact: true })).toBeVisible();
    const policyPanel = page.getByRole("region", { name: "가입 자동 승인", exact: true });
    await expect(policyPanel.getByRole("status")).toHaveText("설정 불러오는 중…");
    await expect(page.getByRole("switch")).toHaveCount(0);
    expect(policy.mutationRequests).toEqual([]);

    policy.releaseSettings();
    await expect(policyPanel.getByRole("alert")).toContainText("승인 설정을 불러오지 못했습니다.");
    await expect(page.getByRole("switch")).toHaveCount(0);
    expect(policy.mutationRequests).toEqual([]);

    policy.setSettingsStatus(200);
    await page.getByRole("button", { name: "설정 다시 시도", exact: true }).click();
    await expect(page.getByRole("switch")).toBeChecked();
    expect(policy.mutationRequests).toEqual([]);
  });

  test("대기 업무 일부 조회 실패를 0건이나 정리됨으로 합성하지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const policy = await installRegistrationPolicyMocks(page, {
      registrationStatus: 503,
      qnaPending: 2,
    });

    await page.goto(`${BASE}/workspace/mobile`, { waitUntil: "load", timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "답변 대기 질문 2건" })).toBeVisible();
    await expect(page.getByText("답변 대기 질문", { exact: true })).toBeVisible();
    await expect(page.getByText("일부 업무를 불러오지 못했습니다", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "알림 일부 확인 필요", exact: true })).toBeVisible();
    await expect(page.getByLabel("커뮤니티 알림 일부 확인 필요", { exact: true })).toBeVisible();
    await expect(page.getByText("정리됨", { exact: true })).toHaveCount(0);
    await expect(page.getByText("0건", { exact: true })).toHaveCount(0);
    await expect(page.getByText("처리 대기함이 비었습니다", { exact: true })).toHaveCount(0);
    await expect(page.getByText("오늘 업무 2건", { exact: true })).toHaveCount(0);

    policy.setRegistrationStatus(200);
    await page.getByRole("button", { name: "다시 시도", exact: true }).click();
    await expect(page.getByText("오늘 업무 3건", { exact: true })).toBeVisible();
    await expect(page.getByText("가입 신청 학생", { exact: true })).toBeVisible();

    policy.setRegistrationStatus(503);
    await page.goto(`${BASE}/workspace/mobile/notifications`, { waitUntil: "load", timeout: 20_000 });
    await expect(page.getByRole("alert")).toContainText("일부 업무 알림을 불러오지 못했습니다");
    await expect(page.getByText("답변 대기 질문", { exact: true })).toBeVisible();
    await expect(page.getByText(/^일부 .*건 확인$/)).toBeVisible();
    await expect(page.getByText(/^총 .*건$/)).toHaveCount(0);
    await expect(page.getByText("처리할 업무 알림이 없습니다", { exact: true })).toHaveCount(0);

    await page.goto(`${BASE}/workspace/students/requests`, { waitUntil: "load", timeout: 20_000 });
    await expect(page.getByText("가입 신청을 불러오지 못했습니다", { exact: true })).toBeVisible();
    await expect(page.getByText("대기 중인 가입 신청이 없습니다", { exact: true })).toHaveCount(0);
    await expect(page.getByText("자동 승인", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "선택 승인", exact: true })).toHaveCount(0);

    policy.setRegistrationStatus(200);
    await page.getByRole("button", { name: "다시 시도", exact: true }).click();
    await expect(page.getByText("과거 가입 요청", { exact: true })).toBeVisible();
    await expect(page.getByText("자동 승인", { exact: true })).toBeVisible();
  });
});
