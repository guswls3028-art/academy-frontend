import type { Page, Route } from "@playwright/test";

import { expect, test } from "../fixtures/strictTest";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5173";
const IS_LOCAL_BASE = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE);
const AUTH_USER_ID = 912;
const QNA_KEY = `student-community-draft:qna:hakwonplus:user:${AUTH_USER_ID}`;
const COUNSEL_KEY = `student-community-draft:counsel:hakwonplus:user:${AUTH_USER_ID}`;
const LEGACY_QNA_KEY = "student.community.qna.draft";
const OTHER_TENANT_KEY = "student-community-draft:qna:tchul:user:12";
const OTHER_USER_KEY = "student-community-draft:qna:hakwonplus:user:99";

function fakeJwt(): string {
  const payload = Buffer.from(JSON.stringify({
    exp: Math.floor(Date.now() / 1000) + 60 * 60,
    tenant_code: "hakwonplus",
    user_id: AUTH_USER_ID,
  })).toString("base64url");
  return `e30.${payload}.student-draft`;
}

async function installStudentApi(
  page: Page,
  state: { failSubmit?: boolean; failAttachment?: boolean; rejectAttachment?: boolean; commitAttachmentThenFail?: boolean; parent?: boolean; beforePostResponse?: () => Promise<void> } = {},
) {
  const token = fakeJwt();
  const posts: Array<Record<string, unknown>> = [];
  const attachmentAttempts: Array<{ postId: number; key: string; studentId?: string }> = [];
  const batches = new Map<string, Array<Record<string, unknown>>>();
  const writeHeaders: Array<{ studentId?: string; body: Record<string, unknown> }> = [];
  await page.addInitScript(({ jwt }) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", `${jwt}-refresh`);
    localStorage.setItem("tenant_code", "hakwonplus");
    sessionStorage.setItem("tenantCode", "hakwonplus");
  }, { jwt: token });

  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path.endsWith("/token/refresh/")) return json({ access: token, refresh: `${token}-refresh` });
    if (path.endsWith("/core/program/")) {
      return json({ tenantCode: "hakwonplus", display_name: "학원플러스", is_active: true, ui_config: {}, feature_flags: {} });
    }
    if (path.endsWith("/core/me/")) {
      return json({
        id: AUTH_USER_ID,
        username: state.parent ? "parent-912" : "student-12",
        name: state.parent ? "학부모" : "김하늘",
        is_staff: false,
        is_superuser: false,
        tenantRole: state.parent ? "parent" : "student",
        linkedStudents: state.parent ? [{ id: 12, name: "김하늘" }, { id: 13, name: "김바다" }] : [],
      });
    }
    if (path.endsWith("/student/me/")) {
      const selectedId = Number(request.headers()["x-student-id"] || 12);
      return json({
        id: selectedId,
        username: `student-${selectedId}`,
        name: selectedId === 13 ? "김바다" : "김하늘",
        displayName: selectedId === 13 ? "김바다" : "김하늘",
        is_student: true,
        isParentReadOnly: Boolean(state.parent),
      });
    }
    if (path.endsWith("/student/video/me/")) {
      return json({ lectures: [{ id: 71, title: "고1 수학" }] });
    }
    if (path.endsWith("/community/posts/my-activity/")) {
      return json({ is_student: true, days: 30, post_count: 0, reply_count: 0, received_likes: 0, rank: null, total_active_students: 0, badges: [] });
    }
    if (path.endsWith("/community/posts/notices/") || path.endsWith("/community/posts/board/") || path.endsWith("/community/posts/materials/")) {
      return json([]);
    }
    if (path.endsWith("/community/posts/") && request.method() === "GET") {
      const selectedId = Number(request.headers()["x-student-id"] || 12);
      const postType = new URL(request.url()).searchParams.get("post_type");
      const results = posts.filter((post) => post.created_by === selectedId && (!postType || post.post_type === postType));
      return json({ count: results.length, next: null, previous: null, results });
    }
    const postDetail = path.match(/\/community\/posts\/(\d+)\/$/);
    if (postDetail && request.method() === "GET") {
      const selectedId = Number(request.headers()["x-student-id"] || 12);
      const post = posts.find((item) => item.id === Number(postDetail[1]) && item.created_by === selectedId);
      return post ? json(post) : json({ detail: "게시물을 찾을 수 없습니다." }, 404);
    }
    if (path.endsWith("/community/posts/") && request.method() === "POST") {
      if (state.failSubmit) return json({ detail: "질문 전송 실패" }, 503);
      const body = request.postDataJSON() as Record<string, unknown>;
      const selectedId = Number(request.headers()["x-student-id"] || 12);
      writeHeaders.push({ studentId: request.headers()["x-student-id"], body });
      const post = {
        id: 901 + posts.length,
        qna_lecture_id: body.qna_lecture_id ?? null,
        post_type: body.post_type,
        title: body.title,
        content: body.content,
        created_by: selectedId,
        author_role: state.parent ? "parent" : "student",
        created_at: "2026-08-25T10:00:00+09:00",
        mappings: [],
        attachments: [],
      };
      posts.push(post);
      await state.beforePostResponse?.();
      return json(post, 201);
    }
    if (path.endsWith("/attachments/") && request.method() === "POST") {
      const body = request.postDataBuffer()?.toString("utf8") ?? "";
      const key = body.match(/name="idempotency_key"\r\n\r\n([^\r\n]+)/)?.[1] ?? "";
      const postId = Number(path.match(/posts\/(\d+)\/attachments/)?.[1]);
      attachmentAttempts.push({ postId, key, studentId: request.headers()["x-student-id"] });
      if (state.rejectAttachment) return json({ detail: "허용되지 않는 첨부파일입니다." }, 400);
      if (state.failAttachment) return json({ detail: "첨부 업로드 실패" }, 503);
      const batchKey = `${postId}:${key}`;
      const attachments = batches.get(batchKey) ?? [...body.matchAll(/filename="([^"]+)"/g)].map((match, index) => ({
        id: 500 + index, original_name: match[1], content_type: "image/png", size_bytes: 11,
      }));
      batches.set(batchKey, attachments);
      const post = posts.find((item) => item.id === postId);
      if (post) post.attachments = attachments;
      if (state.commitAttachmentThenFail) {
        state.commitAttachmentThenFail = false;
        return json({ detail: "첨부 결과 응답 유실" }, 503);
      }
      return json(attachments, 201);
    }
    return json({ count: 0, next: null, previous: null, results: [] });
  });
  return { writeHeaders, posts, attachmentAttempts };
}

async function openForm(page: Page, tab: "QnA" | "상담") {
  await page.goto(`${BASE}/student/community`, { waitUntil: "domcontentloaded" });
  if (tab === "QnA") {
    await page.getByRole("button", { name: "질문하기", exact: true }).click();
  } else {
    await page.getByRole("button", { name: "상담", exact: true }).click();
    await page.getByRole("button", { name: "상담 신청하기", exact: true }).click();
  }
  await expect(page.locator(".ProseMirror")).toBeVisible();
}

async function flushPageDraft(page: Page) {
  await page.evaluate(() => {
    // The harness continues editing this document after checking its exit flush.
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
}

async function readDraft(page: Page, key: string) {
  return page.evaluate((storageKey) => {
    const raw = localStorage.getItem(storageKey);
    return raw ? JSON.parse(raw) : null;
  }, key);
}

async function readDraftTitle(page: Page, key = QNA_KEY) {
  return (await readDraft(page, key))?.data?.title ?? null;
}

test.describe("학생 커뮤니티 durable draft", () => {
  test.skip(!IS_LOCAL_BASE, "학생 커뮤니티 초안 route-mock 검증은 로컬 dev 서버 전용");
  test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 } });

  for (const width of [1366, 390]) {
    test(`${width}px 공지·자료를 찾고 첨부 미리보기와 다운로드를 구분한다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await installStudentApi(page);
      const file = { id: 471, original_name: "이번 주 연습.png", content_type: "image/png", size_bytes: 68,
        resource_open: true, can_preview: true, unread: true };
      const item = { post_id: 943, post_type: "materials", title: "도형 단원 자료", created_at: "2026-12-01T00:00:00Z",
        folder_id: 44, unread: true, attachments: [file],
        scopes: [{ lecture_id: 24, lecture_title: "기하", session_id: 301, session_title: "첫 시간" }] };
      const actions: string[] = [];
      let unread = false;
      await page.route("**/community/resource-library/**", (route) => {
        unread = new URL(route.request().url()).searchParams.get("unread") === "true";
        return route.fulfill({ json: { count: 1, unread_count: 1, lectures: [{ id: 24, title: "기하" }],
          folders: [{ id: 44, name: "보충" }], results: [item] } });
      });
      await page.route("**/community/posts/943/", route => route.fulfill({ json: {
        ...item, id: 943, content: "<p>풀이 자료</p>", mappings: [],
      } }));
      await page.route("**/community/posts/943/attachments/471/open/", route => {
        if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204 });
        actions.push(route.request().postDataJSON().action);
        return route.fulfill({ contentType: "image/png", body: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64") });
      });
      await page.goto(`${BASE}/student/community?tab=materials`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "공지·자료 모아보기" }).click();
      await page.getByRole("button", { name: "격자", exact: true }).click();
      await page.getByLabel("미확인만").check();
      await expect.poll(() => unread).toBe(true);
      await page.getByRole("button", { name: /도형 단원 자료/ }).click();
      await expect(page.getByRole("link", { name: "기하 · 첫 시간 보기", exact: true })).toHaveAttribute("href", "/student/sessions/301");
      await page.getByRole("button", { name: "미리보기", exact: true }).click();
      await expect(page.getByRole("img", { name: file.original_name })).toBeVisible();
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "다운로드", exact: true }).click();
      expect((await download).suggestedFilename()).toBe(file.original_name);
      expect(actions).toEqual(["preview", "download"]);
      await page.getByRole("button", { name: "목록으로", exact: true }).click();
      await expect(page.getByLabel("미확인만")).toBeChecked();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(2);
    });
  }

  test("이미 예약된 상담 시간을 선택하면 최신 목록을 확인하고 다시 예약한다", async ({ page }) => {
    await installStudentApi(page);
    const attempts: string[] = [];
    const slot = {
      id: 552, teacher_name: "수학 선생님", location: "진학 상담실", version: "v1", status: "open",
      starts_at: new Date(Date.now() + 86_400_000).toISOString(),
      ends_at: new Date(Date.now() + 88_200_000).toISOString(),
    };
    await page.route("**/community/counsel-slots/**", async (route) => {
      const request = route.request();
      if (request.method() === "GET") return route.fulfill({ json: { items: [slot] } });
      if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/552/book/")) {
        attempts.push(request.postDataJSON().expected_version);
        if (attempts.length === 1) {
          slot.version = "v2";
          return route.fulfill({ status: 409, json: { detail: "상담 시간이 변경되었습니다." } });
        }
        Object.assign(slot, { status: "booked", version: "v3", booking: { student_id: 1, student_name: "예약 학생" } });
        return route.fulfill({ status: 201, json: slot });
      }
      return route.fallback();
    });
    await page.goto(`${BASE}/student/community`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "상담", exact: true }).click();
    const entry = page.getByRole("button", { name: "상담 시간 예약" });
    await entry.click();
    const dialog = page.getByRole("dialog", { name: "상담 시간표" });
    const book = async () => {
      await dialog.getByRole("button", { name: "예약하기" }).click();
      await dialog.getByRole("button", { name: "예약 확정 확인" }).click();
    };
    await book();
    await expect(dialog.getByRole("alert")).toContainText("최신 시간표");
    await book();
    await expect(dialog.getByRole("listitem")).toContainText("예약 학생");
    expect(attempts).toEqual(["v1", "v2"]);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(entry).toBeFocused();
  });

  test("첨부 이미지 확대는 키보드 포커스를 가두고 닫으면 원래 이미지로 돌려준다", { tag: "@dialog-journey" }, async ({ page }) => {
    const { posts } = await installStudentApi(page);
    posts.push({ id: 901, post_type: "qna", title: "이미지 질문", content: "<p>풀이를 확인해 주세요.</p>",
      created_by: 12, author_role: "student", created_at: "2026-10-28T00:00:00Z", mappings: [],
      attachments: [{ id: 501, original_name: "풀이.png", content_type: "image/png", size_bytes: 68 }] });
    await page.route("**/community/posts/901/attachments/501/download/", route => route.fulfill({ json: {
      url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jz1cAAAAASUVORK5CYII=", original_name: "풀이.png",
    } }));
    await page.goto(`${BASE}/student/community`);
    await page.getByRole("button", { name: "내 질문과 답변", exact: true }).click();
    await page.getByRole("button", { name: /이미지 질문/ }).click();
    const preview = page.getByRole("button", { name: "풀이.png 크게 보기", exact: true });
    await preview.click();
    const viewer = page.getByRole("dialog", { name: "이미지 크게 보기" });
    const close = viewer.getByRole("button", { name: "닫기", exact: true });
    await expect(close).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(close).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    await expect(preview).toBeFocused();
    expect(await page.locator("body").evaluate(body => body.style.overflow)).not.toBe("hidden");
  });

  test("QnA와 상담을 tenant/user/form별로 저장하고 첨부 재선택까지 복구한다", async ({ page }) => {
    await installStudentApi(page);
    await page.addInitScript(({ legacyKey, otherTenantKey, otherUserKey }) => {
      sessionStorage.setItem(legacyKey, JSON.stringify({ title: "예전 전역 초안" }));
      const savedAt = Date.now();
      localStorage.setItem(otherTenantKey, JSON.stringify({ version: 1, savedAt, data: { title: "다른 학원 초안", content: "다른 학원" } }));
      localStorage.setItem(otherUserKey, JSON.stringify({ version: 1, savedAt, data: { title: "다른 학생 초안", content: "다른 학생" } }));
    }, { legacyKey: LEGACY_QNA_KEY, otherTenantKey: OTHER_TENANT_KEY, otherUserKey: OTHER_USER_KEY });
    await openForm(page, "QnA");

    await expect(page.getByPlaceholder("질문 제목")).toHaveValue("");
    await expect(page.getByText("예전 전역 초안", { exact: true })).toHaveCount(0);
    await expect(page.getByText("다른 학원 초안", { exact: true })).toHaveCount(0);
    await expect(page.getByText("다른 학생 초안", { exact: true })).toHaveCount(0);

    await page.getByPlaceholder("질문 제목").fill("수학 질문 초안");
    await page.locator(".ProseMirror").fill("풀이 과정이 이해되지 않습니다.");
    await page.locator(".community-file-picker__input").setInputFiles({
      name: "question.png",
      mimeType: "image/png",
      buffer: Buffer.from("draft-image"),
    });
    await flushPageDraft(page);

    const qnaDraft = await readDraft(page, QNA_KEY);
    expect(qnaDraft).toMatchObject({
      version: 1,
      data: {
        title: "수학 질문 초안",
        attachments: [{ name: "question.png", size: 11, type: "image/png" }],
      },
    });
    expect(JSON.stringify(qnaDraft)).not.toContain("draft-image");
    expect(JSON.stringify(qnaDraft)).not.toContain("student-draft");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "QnA", exact: true }).click();
    await page.getByRole("button", { name: "질문하기", exact: true }).click();
    await expect(page.getByPlaceholder("질문 제목")).toHaveValue("수학 질문 초안");
    await expect(page.locator(".ProseMirror")).toContainText("풀이 과정이 이해되지 않습니다.");
    await expect(page.getByText("question.png", { exact: false })).toBeVisible();
    await expect(page.getByText("첨부파일은 다시 선택해 주세요.", { exact: false })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(({ legacyKey, otherTenantKey, otherUserKey }) => ({
      legacy: sessionStorage.getItem(legacyKey),
      otherTenant: localStorage.getItem(otherTenantKey),
      otherUser: localStorage.getItem(otherUserKey),
    }), { legacyKey: LEGACY_QNA_KEY, otherTenantKey: OTHER_TENANT_KEY, otherUserKey: OTHER_USER_KEY })).toEqual(expect.objectContaining({
      legacy: expect.stringContaining("예전 전역 초안"),
      otherTenant: expect.stringContaining("다른 학원 초안"),
      otherUser: expect.stringContaining("다른 학생 초안"),
    }));

    await page.getByRole("button", { name: "뒤로", exact: true }).click();
    await page.getByRole("button", { name: "상담", exact: true }).click();
    await page.getByRole("button", { name: "상담 신청하기", exact: true }).click();
    await page.getByPlaceholder("예: 진로 상담, 학습 방법 상담").fill("진로 상담 초안");
    await page.locator(".ProseMirror").fill("진학 방향을 상담하고 싶습니다.");
    await flushPageDraft(page);

    const counselDraft = await readDraft(page, COUNSEL_KEY);
    expect(counselDraft).toMatchObject({ version: 1, data: { title: "진로 상담 초안" } });
    expect((await readDraft(page, QNA_KEY)).data.title).toBe("수학 질문 초안");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "상담", exact: true }).click();
    await page.getByRole("button", { name: "상담 신청하기", exact: true }).click();
    await expect(page.getByPlaceholder("예: 진로 상담, 학습 방법 상담")).toHaveValue("진로 상담 초안");
  });

  for (const width of [1366, 390]) {
    test(`${width}px: 강조·목록·링크 HTML을 초안과 게시글에 저장하고 재열어 확인한다`, async ({ page }) => {
      const cpu = await page.context().newCDPSession(page);
      await cpu.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      await page.setViewportSize({ width, height: 844 });
      const { writeHeaders } = await installStudentApi(page);
      await openForm(page, "QnA");
      await page.getByPlaceholder("질문 제목").fill("서식 왕복 질문");
      await page.getByRole("combobox", { name: "강의 (선택)", exact: true }).selectOption("71");
      const editor = page.locator(".ProseMirror");
      await editor.click();
      await page.getByTitle("굵게 (Ctrl+B)").click();
      await page.keyboard.insertText("강조 문장");
      await expect(editor.locator("strong")).toHaveText("강조 문장");
      await page.getByTitle("굵게 (Ctrl+B)").click();
      await editor.press("Enter");
      await expect(editor.locator(":scope > p")).toHaveCount(2);
      await page.getByTitle("글머리 기호").click();
      await expect(editor.locator("ul strong")).toHaveCount(0);
      await page.keyboard.insertText("참고 링크");
      await expect(editor.locator("ul li")).toHaveText("참고 링크");
      await editor.press("Shift+Home");
      page.once("dialog", (dialog) => dialog.accept("https://example.com/study"));
      await page.getByTitle("링크 삽입/수정").click();
      await expect(editor.locator('ul a[href="https://example.com/study"]')).toHaveText("참고 링크");

      await flushPageDraft(page);
      const firstDraft = String((await readDraft(page, QNA_KEY))?.data?.content ?? "");
      expect(firstDraft).toContain("<strong>강조 문장</strong>");
      expect(firstDraft).toMatch(/<ul[ >]/);
      expect(firstDraft).toContain('href="https://example.com/study"');

      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "QnA", exact: true }).click();
      await page.getByRole("button", { name: "질문하기", exact: true }).click();
      await expect(editor.locator("strong")).toHaveText("강조 문장");
      await expect(editor.locator('ul a[href="https://example.com/study"]')).toHaveText("참고 링크");
      // Choose the insertion point like a user. Native programmatic focus has
      // a deferred ProseMirror selection restore and can race Control+End.
      await editor.locator(":scope > p").last().click();
      await editor.press("Control+End");
      await page.keyboard.insertText(" 수정");
      await expect(editor.locator(":scope > p").last()).toHaveText("수정");
      await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
      await expect.poll(() => writeHeaders.length).toBe(1);
      expect(writeHeaders[0].body).toMatchObject({ qna_lecture_id: 71, category_label: "고1 수학", node_ids: [] });
      const submitted = String(writeHeaders[0].body.content);
      expect(submitted).toContain("<strong>강조 문장</strong>");
      expect(submitted).toMatch(/<ul[ >]/);
      expect(submitted).toContain('href="https://example.com/study"');
      expect(submitted).toContain("수정");
      await expect.poll(() => readDraft(page, QNA_KEY)).toBeNull();

      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "QnA", exact: true }).click();
      await page.getByRole("button", { name: /서식 왕복 질문/ }).click();
      const saved = page.locator(".community-html-content");
      await expect(saved.locator("strong")).toHaveText("강조 문장");
      await expect(saved.locator('ul a[href="https://example.com/study"]')).toContainText("참고 링크");
      await expect(saved).toContainText("수정");
    });
  }

  test("위험한 URL과 data URL을 담은 초안은 편집·제출 시 안전한 HTML만 남긴다", async ({ page }) => {
    const { writeHeaders } = await installStudentApi(page);
    await page.addInitScript((key) => {
      localStorage.setItem(key, JSON.stringify({
        version: 1,
        savedAt: Date.now(),
        data: {
          title: "외부 서식 초안",
          categoryLabel: "",
          content: '<p>본문 <a href="javascript:alert(1)">위험 링크</a><img src="data:image/png;base64,AAAA"><script>window.__unsafeDraft = true</script></p>',
        },
      }));
    }, QNA_KEY);
    await openForm(page, "QnA");
    const editor = page.locator(".ProseMirror");
    await expect(editor).toContainText("본문");
    await expect(editor.locator('a[href^="javascript:"], a[href^="data:"], img[src^="data:"], script')).toHaveCount(0);
    expect(await page.evaluate(() => (window as Window & { __unsafeDraft?: boolean }).__unsafeDraft ?? false)).toBe(false);
    await editor.press("Control+End");
    await page.keyboard.insertText(" 안전한 수정");
    await flushPageDraft(page);
    const draftHtml = String((await readDraft(page, QNA_KEY))?.data?.content ?? "");
    expect(draftHtml).toContain("안전한 수정");
    expect(draftHtml).not.toMatch(/javascript:|data:image|<script/i);
    await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
    await expect.poll(() => writeHeaders.length).toBe(1);
    expect(String(writeHeaders[0].body.content)).not.toMatch(/javascript:|data:image|<script/i);
  });

  test("저장소 실패를 숨기지 않고 복구 후 명시적으로 다시 저장한다", async ({ page }) => {
    await installStudentApi(page);
    await page.addInitScript(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(key: string, value: string) {
        const state = window as typeof window & { __failStudentDraftStorage?: boolean };
        if (key.startsWith("student-community-draft:") && state.__failStudentDraftStorage !== false) {
          throw new DOMException("quota", "QuotaExceededError");
        }
        return original.call(this, key, value);
      };
    });
    await openForm(page, "QnA");
    await page.getByPlaceholder("질문 제목").fill("저장 실패도 제출 가능");
    await page.locator(".ProseMirror").fill("초안 저장 실패를 사용자에게 보여 주세요.");

    await expect(page.getByRole("alert")).toContainText("초안을 저장하지 못했습니다");
    await expect(page.getByRole("button", { name: "질문 보내기", exact: true })).toBeEnabled();
    await page.evaluate(() => {
      (window as typeof window & { __failStudentDraftStorage?: boolean }).__failStudentDraftStorage = false;
    });
    await page.getByRole("button", { name: "다시 저장", exact: true }).click();
    await expect.poll(() => readDraftTitle(page)).toBe("저장 실패도 제출 가능");
    await expect(page.getByRole("status")).toContainText("초안 저장됨");
  });

  test("version 없는 raw 값과 30일이 지난 초안은 복구하지 않고 exact key만 정리한다", async ({ page }) => {
    await installStudentApi(page);
    await page.addInitScript(({ qnaKey, counselKey }) => {
      localStorage.setItem(qnaKey, JSON.stringify({
        savedAt: Date.now(),
        title: "version 없는 동일 key 초안",
        content: "자동 import하면 안 됩니다.",
        categoryLabel: "",
        hadAttachments: false,
      }));
      localStorage.setItem(counselKey, JSON.stringify({
        version: 1,
        savedAt: Date.now() - (31 * 24 * 60 * 60 * 1000),
        data: { title: "만료 초안", content: "만료", categoryLabel: "", hadAttachments: false },
      }));
    }, { qnaKey: QNA_KEY, counselKey: COUNSEL_KEY });

    await openForm(page, "QnA");
    await expect(page.getByPlaceholder("질문 제목")).toHaveValue("");
    await expect.poll(() => readDraft(page, QNA_KEY)).toBeNull();
    await page.getByRole("button", { name: "뒤로", exact: true }).click();
    await page.getByRole("button", { name: "상담", exact: true }).click();
    await page.getByRole("button", { name: "상담 신청하기", exact: true }).click();
    await expect(page.getByPlaceholder("예: 진로 상담, 학습 방법 상담")).toHaveValue("");
    await expect.poll(() => readDraft(page, COUNSEL_KEY)).toBeNull();
  });

  for (const form of [
    { tab: "QnA", button: "질문하기", placeholder: "질문 제목", key: QNA_KEY },
    { tab: "상담", button: "상담 신청하기", placeholder: "예: 진로 상담, 학습 방법 상담", key: COUNSEL_KEY },
  ] as const) {
    test(`${form.tab} 현재 탭 재선택 직후 연 작성 화면과 복구한 초안을 유지한다`, async ({ page }) => {
      await installStudentApi(page);
      await openForm(page, form.tab);
      const title = page.getByPlaceholder(form.placeholder);
      await title.fill("같은 탭에서 복구할 초안");
      await page.locator(".ProseMirror").fill("작성 화면을 닫지 않고 복구한 내용을 유지합니다.");
      await flushPageDraft(page);
      await expect.poll(() => readDraftTitle(page, form.key)).toBe("같은 탭에서 복구할 초안");
      for (const width of [1366, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(page.getByRole("button", { name: form.button, exact: true })).toBeVisible();
        // Both controls already exist on the selected tab: a quick second click
        // must not lose the form to a pending navigation for that same tab.
        await page.evaluate(({ tab, button }) => {
          const findButton = (label: string) => [...document.querySelectorAll("button")]
            .find((element) => element.textContent?.trim() === label && element.getClientRects().length > 0)!;
          findButton(tab).click();
          findButton(button).click();
        }, form);
        await expect(title).toHaveValue("같은 탭에서 복구할 초안");
        await expect(page.locator(".ProseMirror")).toContainText("작성 화면을 닫지 않고 복구한 내용을 유지합니다.");
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      }
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: form.button, exact: true }).click();
      await expect(title).toHaveValue("같은 탭에서 복구할 초안");
      await expect(page.locator(".ProseMirror")).toContainText("작성 화면을 닫지 않고 복구한 내용을 유지합니다.");
    });
  }

  test("탭 전환 직후 연 상담 작성 화면을 늦은 주소 반영이 닫지 않는다", async ({ page }, testInfo) => {
    await installStudentApi(page);
    await openForm(page, "QnA");
    await page.getByRole("button", { name: "뒤로", exact: true }).click();
    // Activate the newly rendered CTA before the router's deferred location render.
    await page.evaluate(() => {
      const observer = new MutationObserver(() => {
        const button = [...document.querySelectorAll("button")].find((element) => (
          element.textContent?.trim() === "상담 신청하기" && element.getClientRects().length > 0
        ));
        if (!button) return;
        observer.disconnect();
        button.click();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    await page.getByRole("button", { name: "상담", exact: true }).click();
    await expect(page).toHaveURL(/tab=counsel/);
    const title = page.getByPlaceholder("예: 진로 상담, 학습 방법 상담");
    await expect(title).toBeVisible();
    await title.fill("빠르게 연 상담도 유지");
    await page.locator(".ProseMirror").fill("주소 반영 뒤에도 작성 화면과 초안을 유지합니다.");
    await flushPageDraft(page);
    await expect.poll(() => readDraftTitle(page, COUNSEL_KEY)).toBe("빠르게 연 상담도 유지");
    for (const width of [390, 1366]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(title).toHaveValue("빠르게 연 상담도 유지");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: testInfo.outputPath(`counsel-navigation-${width}.png`), fullPage: true });
    }
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "상담 신청하기", exact: true }).click();
    await expect(title).toHaveValue("빠르게 연 상담도 유지");
  });

  test("30일 안의 versioned 초안은 복구한다", async ({ page }) => {
    await installStudentApi(page);
    await page.addInitScript(({ qnaKey }) => {
      localStorage.setItem(qnaKey, JSON.stringify({
        version: 1,
        savedAt: Date.now() - (29 * 24 * 60 * 60 * 1000),
        data: {
          title: "29일 전 질문 초안",
          content: "30일 이내에는 복구합니다.",
          categoryLabel: "",
          attachments: [],
        },
      }));
    }, { qnaKey: QNA_KEY });

    await openForm(page, "QnA");
    await expect(page.getByPlaceholder("질문 제목")).toHaveValue("29일 전 질문 초안");
  });

  test("800ms debounce와 5초 max-wait를 모두 지킨다", async ({ page }) => {
    await installStudentApi(page);
    await openForm(page, "QnA");
    const title = page.getByPlaceholder("질문 제목");
    await page.locator(".ProseMirror").fill("저장 시점 검증");
    await flushPageDraft(page);
    await page.evaluate((key) => window.localStorage.removeItem(key), QNA_KEY);
    const clockStart = new Date("2026-08-28T00:00:00.000Z");
    await page.clock.install({ time: clockStart });
    await page.clock.pauseAt(clockStart.getTime() + 1_000);
    const setTitleImmediately = async (nextTitle: string) => {
      await title.evaluate((element, nextValue) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(element, nextValue);
        element.dispatchEvent(new Event("input", { bubbles: true }));
      }, nextTitle);
    };
    await setTitleImmediately("800ms 저장 초안");

    await expect(page.getByRole("status")).toContainText("초안 저장 중");
    await page.clock.runFor(799);
    expect(await readDraft(page, QNA_KEY)).toBeNull();
    await page.clock.runFor(1);
    expect(await readDraftTitle(page)).toBe("800ms 저장 초안");

    for (let index = 0; index < 8; index += 1) {
      await setTitleImmediately(`계속 입력 ${index}`);
      if (index < 7) await page.clock.runFor(650);
    }
    expect(await readDraftTitle(page)).toBe("800ms 저장 초안");
    await page.clock.runFor(449);
    expect(await readDraftTitle(page)).toBe("800ms 저장 초안");
    await page.clock.runFor(1);
    expect(await readDraftTitle(page)).toBe("계속 입력 7");
  });

  test("다른 탭의 더 최신 초안을 감지하고 명시적으로 불러온다", async ({ page, context }) => {
    await installStudentApi(page);
    await openForm(page, "QnA");
    await page.getByPlaceholder("질문 제목").fill("첫 번째 탭 초안");
    await page.locator(".ProseMirror").fill("첫 번째 내용");
    await flushPageDraft(page);

    const second = await context.newPage();
    await installStudentApi(second);
    await openForm(second, "QnA");
    await expect(second.getByPlaceholder("질문 제목")).toHaveValue("첫 번째 탭 초안");

    await second.getByPlaceholder("질문 제목").fill("두 번째 탭 현재 입력");
    await flushPageDraft(second);
    await expect.poll(() => readDraftTitle(second)).toBe("두 번째 탭 현재 입력");
    await expect(page.getByRole("alert")).toContainText("다른 탭에서 더 최신 초안");

    await page.getByPlaceholder("질문 제목").fill("더 최신 초안");
    await page.getByRole("button", { name: "현재 내용 유지", exact: true }).click();
    await expect.poll(() => readDraftTitle(page)).toBe("더 최신 초안");
    await expect(second.getByRole("alert")).toContainText("다른 탭에서 더 최신 초안");
    await flushPageDraft(second);
    await expect.poll(() => readDraftTitle(second)).toBe("더 최신 초안");
    await second.getByRole("button", { name: "다른 탭 초안 불러오기", exact: true }).click();
    await expect(second.getByPlaceholder("질문 제목")).toHaveValue("더 최신 초안");

    await second.getByPlaceholder("질문 제목").fill("현재 내용을 명시적으로 유지");
    await flushPageDraft(second);
    await expect.poll(() => readDraftTitle(second)).toBe("현재 내용을 명시적으로 유지");
    await expect(page.getByRole("alert")).toContainText("다른 탭에서 더 최신 초안");
    await page.getByRole("button", { name: "다른 탭 초안 불러오기", exact: true }).click();
    await expect(page.getByPlaceholder("질문 제목")).toHaveValue("현재 내용을 명시적으로 유지");
    await page.getByPlaceholder("질문 제목").fill("세 번째 초안");
    await flushPageDraft(page);
    await expect(second.getByRole("alert")).toContainText("다른 탭에서 더 최신 초안");
    await second.getByRole("button", { name: "현재 내용 유지", exact: true }).click();
    await expect.poll(() => readDraftTitle(second)).toBe("현재 내용을 명시적으로 유지");
    await second.close();
  });

  test("늦게 끝난 제출은 다른 탭의 새 초안을 삭제하지 않는다", async ({ page, context }) => {
    let release!: () => void;
    const responseReady = new Promise<void>((resolve) => { release = resolve; });
    const harness = await installStudentApi(page, { beforePostResponse: () => responseReady });
    await openForm(page, "QnA");
    await page.getByPlaceholder("질문 제목").fill("전송 중인 질문");
    await page.locator(".ProseMirror").fill("서버 응답을 기다립니다.");
    await flushPageDraft(page);
    const second = await context.newPage();
    await installStudentApi(second);
    await openForm(second, "QnA");
    try {
      await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
      await expect.poll(() => harness.posts.length).toBe(1);
      await second.getByPlaceholder("질문 제목").fill("다른 탭의 새 질문");
      await flushPageDraft(second);
      await expect(page.getByRole("alert")).toContainText("다른 탭에서 더 최신 초안");
      await expect(page.getByRole("button", { name: "다른 탭 초안 불러오기" })).toBeDisabled();
      release();
      await expect(page.getByText("전송 중인 질문", { exact: true })).toBeVisible();
      expect((await readDraft(second, QNA_KEY)).data.title).toBe("다른 탭의 새 질문");
      await second.reload();
      await openForm(second, "QnA");
      await expect(second.getByPlaceholder("질문 제목")).toHaveValue("다른 탭의 새 질문");
    } finally { release(); await second.close(); }
  });

  for (const width of [1366, 390]) {
    for (const [tab, kind, titlePlaceholder, submitLabel] of [
      ["QnA", "qna", "질문 제목", "질문 보내기"],
      ["상담", "counsel", "예: 진로 상담, 학습 방법 상담", "상담 신청하기"],
    ] as const) {
      test(`${width}px ${tab}: 글 저장 응답 중 자녀가 바뀌면 원래 자녀에서만 첨부를 복구한다`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        let release!: () => void;
        const responseReady = new Promise<void>((resolve) => { release = resolve; });
        const harness = await installStudentApi(page, { parent: true, beforePostResponse: () => responseReady });
        const firstKey = `student-community-draft:${kind}:student-12:hakwonplus:user:${AUTH_USER_ID}`;
        const siblingKey = `student-community-draft:${kind}:student-13:hakwonplus:user:${AUTH_USER_ID}`;
        await page.goto(`${BASE}/student/community`, { waitUntil: "domcontentloaded" });
        const children = page.getByRole("tablist", { name: "자녀 선택" });
        await children.getByRole("tab", { name: "김하늘" }).click();
        await openForm(page, tab);
        await page.getByPlaceholder(titlePlaceholder).fill("하늘이 첨부 복구");
        await page.locator(".ProseMirror").fill("응답이 늦어도 자녀를 섞지 않습니다.");
        const file = { name: "scope.png", mimeType: "image/png", buffer: Buffer.from("scope") };
        await page.locator(".community-file-picker__input").setInputFiles(file);
        try {
          await page.getByRole("button", { name: submitLabel, exact: true }).click();
          await expect.poll(() => harness.posts.length).toBe(1);
          // Hold the real switcher's header-update -> route-unmount gap open while
          // the late response updates the still-mounted form and its draft effects.
          await page.evaluate(async (parentUserId) => {
            const { setParentStudentId } = await new Function("return import('/src/shared/api/parentStudentSelection.ts')")();
            setParentStudentId(13, parentUserId);
          }, AUTH_USER_ID);
          release();
          await expect.poll(async () => (await readDraft(page, firstKey))?.data.pendingUpload?.postId).toBe(harness.posts[0].id);
          expect(harness.attachmentAttempts).toHaveLength(0);
          await flushPageDraft(page);
          expect(await readDraft(page, siblingKey)).toBeNull();
          await page.getByRole("button", { name: "첨부 다시 시도", exact: true }).click();
          await expect(page.getByRole("alert")).toContainText("원래 자녀의 작성 화면에서 다시 제출해 주세요.");
          expect(harness.attachmentAttempts).toHaveLength(0);
          expect(harness.posts).toHaveLength(1);
          await children.getByRole("tab", { name: "김바다" }).click();
          await children.getByRole("tab", { name: "김하늘" }).click();
          await openForm(page, tab);
          await expect(page.getByPlaceholder(titlePlaceholder)).toHaveValue("하늘이 첨부 복구");
          await page.locator(".community-file-picker__input").setInputFiles(file);
          await page.getByRole("button", { name: "첨부 다시 시도", exact: true }).click();
          await expect.poll(() => readDraft(page, firstKey)).toBeNull();
          expect(harness.posts).toHaveLength(1);
          expect(harness.attachmentAttempts).toMatchObject([{ postId: harness.posts[0].id, studentId: "12" }]);
        } finally { release(); }
      });
    }
  }

  test("API 실패에는 초안을 유지하고 등록 성공 뒤에만 제거한다", async ({ page }) => {
    const state = { failSubmit: true };
    await installStudentApi(page, state);
    await openForm(page, "QnA");
    await page.getByPlaceholder("질문 제목").fill("제출 왕복 초안");
    await page.locator(".ProseMirror").fill("실패하면 이 내용을 보존해 주세요.");
    await flushPageDraft(page);
    expect((await readDraft(page, QNA_KEY)).data.title).toBe("제출 왕복 초안");

    await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("질문 전송 실패");
    expect((await readDraft(page, QNA_KEY)).data.title).toBe("제출 왕복 초안");

    state.failSubmit = false;
    await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
    await expect.poll(() => readDraft(page, QNA_KEY)).toBeNull();
  });

  for (const width of [1366, 390]) {
    for (const tab of ["QnA", "상담"] as const) {
      test(`${width}px ${tab}: 첨부 실패를 reload 후 같은 글·키로 복구한다`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 844 });
        const state = { failAttachment: true };
        const harness = await installStudentApi(page, state);
        const draftKey = tab === "QnA" ? QNA_KEY : COUNSEL_KEY;
        const titleInput = page.getByPlaceholder(tab === "QnA" ? "질문 제목" : "예: 진로 상담, 학습 방법 상담");
        const submitLabel = tab === "QnA" ? "질문 보내기" : "상담 신청하기";
        const file = { name: "partial.png", mimeType: "image/png", buffer: Buffer.from("partial-file") };
        await openForm(page, tab);
        await titleInput.fill("첨부 복구 질문");
        await page.locator(".ProseMirror").fill("이미 저장한 글의 첨부만 복구합니다.");
        await page.locator(".community-file-picker__input").setInputFiles(file);
        await page.getByRole("button", { name: submitLabel, exact: true }).click();
        await expect(page.getByRole("alert")).toContainText("첨부 업로드 실패");
        await expect(titleInput).toHaveAttribute("readonly", "");
        expect(harness.posts).toHaveLength(1);
        const original = await readDraft(page, draftKey);
        expect(original.data.pendingUpload.postId).toBe(harness.posts[0].id);
        expect(original.data.pendingUpload.requestKey).toBeTruthy();
        await expect(page.locator(".community-upload-recovery")).toHaveCSS("opacity", "1");
        await page.screenshot({ path: testInfo.outputPath(`upload-recovery-${width}.png`), fullPage: true, animations: "disabled" });
        await page.getByRole("button", { name: "첨부 다시 시도", exact: true }).scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`upload-retry-${width}.png`), fullPage: true, animations: "disabled" });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

        await page.reload();
        await openForm(page, tab);
        await expect(page.getByRole("button", { name: "첨부 다시 시도", exact: true })).toBeDisabled();
        await expect(titleInput).toHaveValue("첨부 복구 질문");
        await page.locator(".community-file-picker__input").setInputFiles(file);
        state.failAttachment = false;
        await page.getByRole("button", { name: "첨부 다시 시도", exact: true }).click();
        await expect.poll(() => readDraft(page, draftKey)).toBeNull();
        await expect(page.getByText("첨부 복구 질문", { exact: true })).toBeVisible();
        expect(harness.posts).toHaveLength(1);
        expect(harness.posts[0].attachments).toHaveLength(1);
        expect(harness.attachmentAttempts).toHaveLength(2);
        expect(harness.attachmentAttempts[0].key).toBe(original.data.pendingUpload.requestKey);
        expect(harness.attachmentAttempts[1]).toEqual(harness.attachmentAttempts[0]);
      });
    }
  }

  test("첨부 응답 유실 뒤 10개 파일을 중복 없이 재시도한다", async ({ page }) => {
    const state = { commitAttachmentThenFail: true };
    const harness = await installStudentApi(page, state);
    await openForm(page, "QnA");
    await page.getByPlaceholder("질문 제목").fill("열 개 첨부 응답 유실");
    await page.locator(".ProseMirror").fill("파일 수와 멱등성 키를 유지합니다.");
    const files = Array.from({ length: 10 }, (_, index) => ({
      name: `question-${index}.png`, mimeType: "image/png", buffer: Buffer.from(`file-${index}`),
    }));
    await page.locator(".community-file-picker__input").setInputFiles(files);
    await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("첨부 결과 응답 유실");
    expect((await readDraft(page, QNA_KEY)).data.pendingUpload.attachments).toHaveLength(10);
    expect(harness.posts[0].attachments).toHaveLength(10);
    await page.getByRole("button", { name: "첨부 다시 시도", exact: true }).click();
    await expect.poll(() => readDraft(page, QNA_KEY)).toBeNull();
    expect(harness.posts).toHaveLength(1);
    expect(harness.posts[0].attachments).toHaveLength(10);
    expect(harness.attachmentAttempts[1]).toEqual(harness.attachmentAttempts[0]);
  });

  test("등록 전 거부된 파일을 바꿔도 같은 글에서 복구한다", async ({ page }) => {
    const state = { rejectAttachment: true };
    const harness = await installStudentApi(page, state);
    await openForm(page, "상담");
    await page.getByPlaceholder("예: 진로 상담, 학습 방법 상담").fill("첨부 형식 수정");
    await page.locator(".ProseMirror").fill("거부된 파일만 교체합니다.");
    await page.locator(".community-file-picker__input").setInputFiles({ name: "invalid.png", mimeType: "image/png", buffer: Buffer.from("invalid") });
    await page.getByRole("button", { name: "상담 신청하기", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("허용되지 않는 첨부파일");
    expect((await readDraft(page, COUNSEL_KEY)).data.pendingUpload.canReplace).toBe(true);
    await page.reload();
    await openForm(page, "상담");
    state.rejectAttachment = false;
    await page.locator(".community-file-picker__input").setInputFiles({ name: "valid.png", mimeType: "image/png", buffer: Buffer.from("valid") });
    await page.getByRole("button", { name: "첨부 다시 시도", exact: true }).click();
    await expect.poll(() => readDraft(page, COUNSEL_KEY)).toBeNull();
    expect(harness.posts).toHaveLength(1);
    expect(harness.posts[0].attachments).toMatchObject([{ original_name: "valid.png" }]);
    expect(harness.attachmentAttempts).toHaveLength(2);
    expect(harness.attachmentAttempts[1].postId).toBe(harness.attachmentAttempts[0].postId);
    expect(harness.attachmentAttempts[1].key).not.toBe(harness.attachmentAttempts[0].key);
  });

  test("첨부 복구를 명시적으로 끝내도 저장한 글을 삭제하거나 다시 만들지 않는다", async ({ page }) => {
    const harness = await installStudentApi(page, { failAttachment: true });
    await openForm(page, "QnA");
    await page.getByPlaceholder("질문 제목").fill("저장된 본문 유지");
    await page.locator(".ProseMirror").fill("첨부 재시도만 종료합니다.");
    await page.locator(".community-file-picker__input").setInputFiles({ name: "partial.png", mimeType: "image/png", buffer: Buffer.from("file") });
    await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("첨부 업로드 실패");
    await page.getByRole("button", { name: "저장된 내용으로 마치기", exact: true }).click();
    await expect.poll(() => readDraft(page, QNA_KEY)).toBeNull();
    await expect(page.getByText("저장된 본문 유지", { exact: true })).toBeVisible();
    expect(harness.posts).toHaveLength(1);
    expect(harness.attachmentAttempts).toHaveLength(1);
  });

  for (const width of [1366, 390]) {
    for (const parent of [false, true]) {
      test(`${width}px: 영상과 질문 작성은 같은 학생의 강의 조회를 재사용한다 (${parent ? "학부모" : "학생"})`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        const harness = await installStudentApi(page, { parent });
        const starts: Array<string | undefined> = [];
        const firstCourse = "하늘의 영상 강의";
        const secondCourse = "바다의 영상 강의";
        let releaseSecond!: () => void;
        const secondPending = new Promise<void>((resolve) => { releaseSecond = resolve; });
        await page.route(/\/api\/v1\/student\/video\/me\/(?:\?.*)?$/, async (route) => {
          if (route.request().method() !== "GET") return route.fallback();
          const child = route.request().headers()["x-student-id"];
          starts.push(child);
          if (child === "13") await secondPending;
          return route.fulfill({
            json: {
              lectures: [{
                id: child === "13" ? 72 : 71,
                title: child === "13" ? secondCourse : firstCourse,
                video_count: 1,
                sessions: [],
              }],
            },
          });
        });

        const menu = page.getByRole("navigation", { name: "하단 메뉴", exact: true });
        const childTab = (name: string) => page.getByRole("tablist", { name: "자녀 선택" })
          .getByRole("tab", { name, exact: true });
        const courses = page.getByRole("combobox", { name: "강의 (선택)", exact: true });
        const openQuestion = async () => {
          await menu.getByRole("link", { name: "커뮤니티", exact: true }).click();
          await page.getByRole("button", { name: "질문하기", exact: true }).click();
          await expect(courses).toBeVisible();
        };

        try {
          await page.goto(`${BASE}/student/video`, { waitUntil: "domcontentloaded" });
          if (parent) {
            await expect(page.getByRole("heading", { name: "확인할 자녀를 선택해 주세요" })).toBeVisible();
            expect(starts).toEqual([]);
            await childTab("김하늘").click();
            await menu.getByRole("link", { name: "영상", exact: true }).click();
          }
          await expect(page.getByText(firstCourse, { exact: true })).toBeVisible();
          const documentStart = await page.evaluate(() => performance.timeOrigin);
          await openQuestion();
          await expect(courses.getByRole("option", { name: firstCourse, exact: true })).toHaveCount(1);
          await courses.selectOption(firstCourse);
          expect(starts).toStrictEqual([parent ? "12" : undefined]);

          if (parent) {
            await childTab("김바다").click();
            await expect(childTab("김바다")).toHaveAttribute("aria-selected", "true");
            await openQuestion();
            await expect.poll(() => starts).toEqual(["12", "13"]);
            await expect(courses.getByRole("option", { name: firstCourse, exact: true })).toHaveCount(0);
            await expect(courses).toBeDisabled();
            releaseSecond();
            await expect(courses.getByRole("option", { name: secondCourse, exact: true })).toHaveCount(1);
            await expect(courses).toHaveValue("");
            await menu.getByRole("link", { name: "영상", exact: true }).click();
            await expect(page.getByText(secondCourse, { exact: true })).toBeVisible();
            await expect(page.getByText(firstCourse, { exact: true })).toHaveCount(0);
            expect(starts).toEqual(["12", "13"]);
          }
          expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
          expect(harness.writeHeaders).toEqual([]);
        } finally {
          releaseSecond();
        }
      });
    }

    test(`${width}px: 학부모는 선택 자녀로 질문·상담을 작성하고 자녀별 초안과 reload 결과를 격리한다`, async ({ page, browserName }) => {
      await page.setViewportSize({ width, height: 844 });
      if (browserName === "chromium") {
        const session = await page.context().newCDPSession(page);
        await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      }
      const harness = await installStudentApi(page, { parent: true });
      await page.goto(`${BASE}/student/community`, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "확인할 자녀를 선택해 주세요" })).toBeVisible();
      expect(harness.writeHeaders).toEqual([]);
      await page.getByRole("tablist", { name: "자녀 선택" }).getByRole("tab", { name: "김하늘" }).click();
      const parentQuestionLink = page.getByRole("region", { name: "학부모 주요 확인" }).getByRole("link", { name: /^질문하기/ });
      await expect(parentQuestionLink).toBeVisible();
      await parentQuestionLink.click();
      await expect(page.locator(".ProseMirror")).toBeVisible();
      await expect(page.getByText("학부모 계정은 질문 작성이 제한됩니다")).toHaveCount(0);
      await page.getByPlaceholder("질문 제목").fill("하늘이 질문");
      await page.locator(".ProseMirror").fill("학부모가 선택 자녀로 보냅니다.");
      await flushPageDraft(page);
      const firstChildKey = `student-community-draft:qna:student-12:hakwonplus:user:${AUTH_USER_ID}`;
      expect((await readDraft(page, firstChildKey)).data.title).toBe("하늘이 질문");

      await page.getByRole("button", { name: "질문 보내기", exact: true }).click();
      await expect(page.getByText("하늘이 질문", { exact: true })).toBeVisible();
      expect(harness.writeHeaders[0]).toMatchObject({ studentId: "12", body: { created_by: 12, post_type: "qna" } });
      expect(harness.writeHeaders[0].body).not.toHaveProperty("qna_lecture_id");
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "QnA", exact: true }).click();
      await expect(page.getByText("하늘이 질문", { exact: true })).toBeVisible();

      await page.getByRole("tablist", { name: "자녀 선택" }).getByRole("tab", { name: "김바다" }).click();
      await page.goto(`${BASE}/student/community`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: /^내 질문과 답변/ }).click();
      await expect(page.getByText("하늘이 질문", { exact: true })).toHaveCount(0);
      await page.getByRole("button", { name: "질문하기", exact: true }).click();
      await expect(page.getByPlaceholder("질문 제목")).toHaveValue("");
      await page.getByPlaceholder("질문 제목").fill("바다 질문 초안");
      await page.screenshot({ path: `test-results/community-parent-form-${width}.png`, fullPage: true });
      await expect(page.getByPlaceholder("질문 제목")).toHaveValue("바다 질문 초안");
      await page.getByRole("button", { name: "뒤로", exact: true }).click();
      await expect(page.getByRole("heading", { name: "작성한 질문이 없습니다" })).toBeVisible();
      await page.getByRole("button", { name: "상담", exact: true }).click();
      await page.getByRole("button", { name: "상담 신청하기", exact: true }).click();
      await page.getByPlaceholder("예: 진로 상담, 학습 방법 상담").fill("바다 상담");
      await page.locator(".ProseMirror").fill("선택 자녀 상담 내용입니다.");
      await page.getByRole("button", { name: "상담 신청하기", exact: true }).click();
      await expect(page.getByText("바다 상담", { exact: true })).toBeVisible();
      expect(harness.writeHeaders[1]).toMatchObject({ studentId: "13", body: { created_by: 13, post_type: "counsel" } });
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByText("바다 상담", { exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    });
  }
});
