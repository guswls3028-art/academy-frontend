import type { Page, Route } from "@playwright/test";

import { expect, test } from "../fixtures/strictTest";
import { installLocalAuthApiStubs, installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { realMessagingSkipReason } from "../helpers/safety";
import { openTeacherAlimtalkComposer } from "../helpers/teacherAlimtalkComposer";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:5173").replace(/\/+$/, "");
const STUDENTS = [
  { id: 910001, name: "김민준", phone: "01011112222", parent_phone: "01033334444", ps_number: "E2E-910001", is_managed: true, grade: 1, enrollments: [], tags: [] },
  { id: 910002, name: "박서연", phone: "01055556666", parent_phone: "01077778888", ps_number: "E2E-910002", is_managed: true, grade: 2, enrollments: [], tags: [] },
];

function localJwt(): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({ exp: Math.floor(Date.now() / 1000) + 3600, tenant_code: "hakwonplus", user_id: 12 })}.sig`;
}

async function installMessagingMocks(
  page: Page,
  onPreflight: (payload: Record<string, unknown>) => boolean,
  onSend: (payload: Record<string, unknown>) => void,
  role?: "teacher" | "staff",
) {
  let savedTemplate = { id: 41, name: "상담 안내", category: "attendance", body: "저장한 문구", is_system: false };
  const copies: Record<string, unknown>[] = [];
  await installLocalAuthApiStubs(page);
  await installTenantOneInitScript(page);
  await page.addInitScript((access) => {
    localStorage.setItem("access", access);
    localStorage.setItem("refresh", `${access}-refresh`);
  }, localJwt());

  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
    if (role && path === "/core/me/" && request.method() === "GET") {
      return route.fulfill({ json: {
        id: 12, name: "검증 교직원", username: role, is_staff: true, tenantRole: role,
        must_change_password: false, first_login_guide_required: false,
      } });
    }
    if (["/core/program/", "/core/me/", "/token/refresh/", "/results/admin/clinic-targets/"].includes(path)) {
      return route.fallback();
    }
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, body: "" });
    if (path === "/students/" && request.method() === "GET") {
      return route.fulfill({ json: { count: STUDENTS.length, results: STUDENTS } });
    }
    if (path === "/messaging/templates/" && request.method() === "GET") {
      return route.fulfill({ json: { count: 5 + copies.length, results: [
        savedTemplate,
        { id: 42, name: "성적용 문구", category: "grades", body: "학생별 성적", is_system: false, alimtalk_envelope_type: "score" },
        { id: 43, name: "제공 출결 문구", category: "attendance", body: "#{학생이름} 제공 안내", is_system: true },
        { id: 81, name: "결제 고정 문구", category: "payment", body: "예전 결제 본문", is_system: false, alimtalk_envelope_type: "notice_payment" },
        { id: 82, name: "계정 고정 문구", category: "signup", body: "예전 계정 본문", is_system: false },
        ...copies,
      ] } });
    }
    if (path === "/messaging/templates/" && request.method() === "POST") {
      const copy = { ...request.postDataJSON(), id: 44 + copies.length, is_system: false };
      copies.push(copy);
      return route.fulfill({ status: 201, json: copy });
    }
    if (/^\/messaging\/templates\/\d+\/$/.test(path) && request.method() === "GET") {
      const id = Number(path.split("/").at(-2));
      const item = [savedTemplate, ...copies,
        { id: 43, name: "제공 출결 문구", category: "attendance", body: "#{학생이름} 제공 안내", is_system: true },
        { id: 81, name: "결제 고정 문구", category: "payment", body: "예전 결제 본문", is_system: false },
        { id: 82, name: "계정 고정 문구", category: "signup", body: "예전 계정 본문", is_system: false },
      ].find((template) => template.id === id);
      return route.fulfill({ status: item ? 200 : 404, json: item ?? { detail: "Not found." } });
    }
    if (path === "/messaging/templates/41/" && request.method() === "PATCH") {
      savedTemplate = { ...savedTemplate, ...request.postDataJSON() };
      return route.fulfill({ json: savedTemplate });
    }
    if (path === "/messaging/send/preflight/" && request.method() === "POST") {
      const payload = request.postDataJSON() as Record<string, unknown>;
      if (onPreflight(payload)) return route.fulfill({ status: 503, json: { detail: "사전 확인 연결 실패" } });
      const recipients = STUDENTS.filter((student) => (payload.student_ids as number[]).includes(student.id));
      return route.fulfill({ json: {
        ok: true,
        can_send: true,
        mode: "now",
        send_to: payload.send_to,
        recipient: { selected: recipients.length, resolved: recipients.length, valid_phone: recipients.length, skipped_no_phone: 0, duplicate_phone: 0, unique_phone: recipients.length, invalid_or_deleted: 0, limit: 500 },
        template: { ok: true, name: "출석 안내", detail: "" },
        preview_recipients: recipients.map((student) => ({
          student_id: student.id,
          student_name: student.name,
          phone: payload.send_to === "student" ? student.phone : student.parent_phone,
          excluded: false,
          exclude_reason: "",
          full_message_body: `예담학원입니다.\n${student.name} 학생님.\n${String(payload.raw_body)}\nhttps://yedam.example.com`,
        })),
        blockers: [],
        warnings: [],
      } });
    }
    if (path === "/messaging/send/" && request.method() === "POST") {
      const payload = request.postDataJSON();
      onSend(payload);
      return route.fulfill({ json: {
        request_id: payload.client_request_id, accepted_count: payload.student_ids.length,
        enqueued: payload.student_ids.length, scheduled: 0, enqueue_failed: 0, cancelled_count: 0, skipped_no_phone: 0,
      } });
    }
    return route.fulfill({ json: { count: 0, results: [] } });
  });
}

test.use({ serviceWorkers: "block" });

test("조교는 저장 문구를 수정하고 서버의 학생별 전체 문구를 확인한 뒤 발송한다", async ({ page }) => {
  const mockOnlyReason = realMessagingSkipReason(BASE, "", "0");
  test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE), mockOnlyReason ?? "알림톡 route-mock 검증은 로컬 서버 전용");
  let preflightCalls = 0;
  let sendPayload: Record<string, unknown> | null = null;
  await installMessagingMocks(page, () => ++preflightCalls === 1, (payload) => { sendPayload = payload; }, "staff");

  let releaseEditor!: () => void;
  const editorLoading = new Promise<void>((resolve) => { releaseEditor = resolve; });
  const holdEditor = async (route: Route) => {
    await editorLoading;
    await route.continue();
  };
  const editorModule = "**/src/shared/messaging/MessageBodyEditorImpl.tsx*";
  await page.route(editorModule, holdEditor);

  try {
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.goto(`${BASE}/workspace/mobile/students`, { waitUntil: "commit" });
    await expect(page.getByText("학생 관리", { exact: true })).toBeVisible({ timeout: 45_000 });
    const sheet = await openTeacherAlimtalkComposer(page, STUDENTS.map((student) => student.name));
    await expect(sheet.getByRole("option", { name: "성적용 문구" })).toHaveCount(0);
    await expect(sheet.getByRole("option", { name: "결제 고정 문구" })).toHaveCount(0);
    await expect(sheet.getByRole("option", { name: "계정 고정 문구" })).toHaveCount(0);
    await expect(sheet).toContainText("계정·결제·퇴원 안내는 해당 업무 화면에서 승인된 고정 양식으로 발송합니다.");
    await expect(sheet).toContainText("성적·일정 변경용 문구는 학생별 정보가 필요한 전용 발송 화면에서 사용합니다.");
    try {
      await expect(sheet.getByRole("status")).toHaveText("편집기를 여는 중…");
      await sheet.getByLabel("저장한 문구 불러오기").selectOption("41");
      await expect(sheet).toContainText("6자 · 여기서 고친 내용");
    } finally {
      releaseEditor();
    }
    await expect(sheet.getByLabel("선생님 안내문 (자유롭게 수정)")).toHaveText("저장한 문구");
    await expect(sheet).toContainText("6자 · 여기서 고친 내용");
    await sheet.getByLabel("선생님 안내문 (자유롭게 수정)").fill("이번 주 과제를 확인해 주세요.");
    await sheet.getByRole("button", { name: "수신자별 발송 문구 확인" }).click();
    await expect(sheet.getByRole("alert")).toContainText("사전 확인 연결 실패");
    expect(sendPayload).toBeNull();

    await sheet.getByRole("button", { name: "수신자별 발송 문구 확인" }).click();
    const review = page.getByRole("dialog", { name: "보내기 전 마지막 확인" });
    await expect(review).toContainText("김민준 학생님.");
    await expect(review.getByLabel("카카오톡 실제 발송 미리보기")).toContainText("이번 주 과제를 확인해 주세요.");
    await expect(review.getByRole("option", { name: "김민준 · 01033334444" })).toHaveCount(1);
    await review.getByLabel("문구를 확인할 학생").selectOption("910002");
    await expect(review.getByLabel("카카오톡 실제 발송 미리보기")).toContainText("박서연 학생님.");
    expect(sendPayload).toBeNull();

    await page.setViewportSize({ width: 390, height: 844 });
    expect(await review.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    await review.getByRole("button", { name: "문구 수정" }).click();
    await expect(page.getByRole("dialog", { name: "2명에게 알림톡" }).getByLabel("선생님 안내문 (자유롭게 수정)"))
      .toHaveText("이번 주 과제를 확인해 주세요.");
    await page.getByRole("dialog", { name: "2명에게 알림톡" }).getByRole("button", { name: "수신자별 발송 문구 확인" }).click();
    await page.getByRole("dialog", { name: "보내기 전 마지막 확인" }).getByRole("button", { name: "학부모 2건 발송하기" }).click();
    await expect.poll(() => sendPayload).toMatchObject({
      student_ids: [910001, 910002],
      send_to: "parent",
      message_mode: "alimtalk",
      raw_body: "이번 주 과제를 확인해 주세요.",
      block_category: "attendance",
    });
    expect(preflightCalls).toBe(3);

    await page.goto(`${BASE}/workspace/mobile/message-templates`, { waitUntil: "commit" });
    await expect(page.getByRole("heading", { name: "알림톡 문구" })).toBeVisible();
    await expect(page.getByText("성적용 문구", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "상담 안내 편집" }).click();
    const editSheet = page.getByRole("dialog", { name: "문구 편집" });
    await editSheet.getByRole("textbox", { name: "안내 문구", exact: true }).fill("다음 주 상담 일정을 확인해 주세요.");
    await editSheet.getByRole("button", { name: "수정", exact: true }).click();
    await expect(editSheet).toBeHidden();
    await expect(page.getByText("다음 주 상담 일정을 확인해 주세요.", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText("다음 주 상담 일정을 확인해 주세요.", { exact: true })).toBeVisible();
    sendPayload = null;
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${BASE}/workspace/mobile/students`, { waitUntil: "commit" });
      // Keep both search results present but select only the requested student,
      // using the same entry path as the isolated real-API acceptance test.
      const compose = await openTeacherAlimtalkComposer(page, [STUDENTS[0].name]);
      await compose.getByLabel("저장한 문구 불러오기").selectOption("41");
      await expect(compose.getByLabel("선생님 안내문 (자유롭게 수정)"))
        .toHaveText("다음 주 상담 일정을 확인해 주세요.");
      await compose.getByRole("button", { name: "수신자별 발송 문구 확인", exact: true }).click();
      const review = page.getByRole("dialog", { name: "보내기 전 마지막 확인", exact: true });
      await expect(review.getByLabel("카카오톡 실제 발송 미리보기"))
        .toContainText("다음 주 상담 일정을 확인해 주세요.");
      await expect(review.getByLabel("카카오톡 실제 발송 미리보기")).toContainText(STUDENTS[0].name);
      await expect(review).not.toContainText(STUDENTS[1].name);
      await expect(review.getByRole("button", { name: "학부모 1건 발송하기", exact: true })).toBeVisible();
      await page.screenshot({ path: test.info().outputPath(`staff-parent-${width}.png`), animations: "disabled" });
      await review.getByRole("button", { name: "문구 수정", exact: true }).click();
      await expect(compose.getByLabel("선생님 안내문 (자유롭게 수정)"))
        .toHaveText("다음 주 상담 일정을 확인해 주세요.");
      await compose.getByRole("button", { name: "닫기", exact: true }).click();
      await expect(compose).toBeHidden();
    }
    expect(sendPayload).toBeNull();
    expect(preflightCalls).toBe(5);
  } finally {
    releaseEditor();
    await page.unroute(editorModule, holdEditor);
  }
});

for (const width of [390, 1366]) {
  test(`선생님 알림톡 응답 유실 뒤 같은 요청을 유지하고 일부 실패를 구분한다 ${width}px`, async ({ page }) => {
    test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE), "로컬 route-mock 전용");
    await page.setViewportSize({ width, height: 900 });
    const attempts: Record<string, unknown>[] = [];
    await installMessagingMocks(page, () => false, () => {}, "teacher");
    await page.route("**/api/v1/messaging/send/", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const payload = route.request().postDataJSON();
      attempts.push(payload);
      if (attempts.length === 1) return route.fulfill({ status: 503, json: { detail: "접수 응답 유실" } });
      const allFailed = attempts.length === 4;
      return route.fulfill({ status: allFailed ? 503 : 200, json: {
        request_id: attempts.length === 2 ? "다른 요청" : payload.client_request_id,
        accepted_count: 2, enqueued: allFailed ? 0 : 1, scheduled: 0, enqueue_failed: allFailed ? 2 : 1,
        skipped_no_phone: 0, cancelled_count: 0,
      } });
    });
    await page.goto(`${BASE}/workspace/mobile/students`);
    const names = STUDENTS.map((student) => student.name);
    const compose = await openTeacherAlimtalkComposer(page, names);
    const editor = compose.getByLabel("선생님 안내문 (자유롭게 수정)");
    await editor.fill("수업 시간을 확인해 주세요.");
    const isScheduled = width === 390;
    if (isScheduled) await compose.getByRole("button", { name: "예약", exact: true }).click();
    const preview = compose.getByRole("button", { name: "수신자별 발송 문구 확인", exact: true });
    await preview.click();
    const review = page.getByRole("dialog", { name: "보내기 전 마지막 확인" });
    await review.getByRole("button", { name: isScheduled ? "학부모 2건 예약 확정" : "학부모 2건 발송하기" }).click();
    await expect(review.getByRole("alert")).toContainText("접수 응답 유실");
    expect(attempts).toHaveLength(1);
    expect(attempts[0].client_request_id).toMatch(/^[a-f0-9-]{36}$/i);
    const pendingKeys = () => page.evaluate(() =>
      Object.keys(sessionStorage).filter((key) => key.startsWith("teacher:alimtalk:pending:"))
        .map((key) => [key, sessionStorage.getItem(key)]));
    expect(await pendingKeys()).toEqual([[expect.stringMatching(/^teacher:alimtalk:pending:[a-f0-9]{64}$/), attempts[0].client_request_id]]);
    if (isScheduled) {
      await review.getByRole("button", { name: "문구 수정" }).click();
    } else {
      await page.reload();
      await openTeacherAlimtalkComposer(page, names);
      await editor.fill("수업 시간을 확인해 주세요.");
    }
    await preview.click();
    const retry = review.getByRole("button", { name: "같은 요청 다시 시도" });
    await retry.click();
    await expect(review.getByRole("alert")).toContainText("이번 발송 요청의 접수 내역을 확인하지 못했습니다.");
    await retry.click();
    const receipt = page.getByRole("dialog", { name: "알림톡 접수 결과" });
    await expect(receipt.getByRole("alert")).toContainText("발송 요청 접수 2건 · 발송 준비 완료 1건 · 발송 준비 실패 1건");
    await expect(receipt.getByRole("button", { name: "발송 내역 보기" })).toBeVisible();
    expect(await receipt.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    expect(attempts).toEqual([attempts[0], attempts[0], attempts[0]]);
    expect(await pendingKeys()).toEqual([]);
    await receipt.getByRole("button", { name: "닫기", exact: true }).click();
    await openTeacherAlimtalkComposer(page, names);
    await editor.fill("다음 주 안내입니다.");
    await preview.click();
    await review.getByRole("button", { name: "학부모 2건 발송하기" }).click();
    await expect(receipt.getByRole("alert")).toContainText("발송 준비 실패 2건");
    expect(attempts).toHaveLength(4);
    expect(attempts[3].client_request_id).not.toBe(attempts[0].client_request_id);
    await receipt.getByRole("button", { name: "발송 내역 보기" }).click();
    await expect(page.getByRole("heading", { name: "발송 내역" })).toBeVisible();
    expect(attempts).toHaveLength(4);
  });

  test(`문구 불러오기와 편집 상태 변경은 본문을 되돌리지 않는다 ${width}px`, async ({ page }) => {
    test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE), "로컬 route-mock 전용");
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${BASE}/e2e-message-body-editor-harness.html`);
    const editor = page.getByRole("textbox", { name: "안내문", exact: true });
    await expect(editor).toHaveAttribute("contenteditable", "false");
    await page.getByRole("button", { name: "문구 불러와 편집하기" }).click();
    await expect(editor).toHaveAttribute("contenteditable", "true");
    await expect(editor).toHaveText("저장한 문구");
    await expect(page.getByLabel("부모 본문")).toHaveText("저장한 문구");
    await expect(page.getByLabel("본문 변경 횟수")).toHaveText("0");
    await editor.fill("직접 수정한 문구");
    await expect(page.getByLabel("부모 본문")).toHaveText("직접 수정한 문구");
    const changes = await page.getByLabel("본문 변경 횟수").textContent();
    await page.getByRole("button", { name: "편집 상태 전환" }).click();
    await expect(editor).toHaveAttribute("contenteditable", "false");
    await page.getByRole("button", { name: "편집 상태 전환" }).click();
    await expect(editor).toHaveAttribute("contenteditable", "true");
    await expect(editor).toHaveText("직접 수정한 문구");
    await expect(page.getByLabel("본문 변경 횟수")).toHaveText(changes!);
  });

  test(`선생님 문구 편집은 변수·실행 취소·복제·미저장 복구를 지원한다 ${width}px`, { tag: "@dialog-journey" }, async ({ page }, testInfo) => {
    test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE), "로컬 route-mock 전용");
    let sends = 0;
    await installMessagingMocks(page, () => false, () => { sends += 1; });
    let releaseEditor!: () => void;
    const editorLoading = new Promise<void>((resolve) => { releaseEditor = resolve; });
    const editorModule = "**/src/shared/messaging/MessageBodyEditorImpl.tsx*";
    const holdEditor = async (route: Route) => {
      await editorLoading;
      await route.continue();
    };
    await page.route(editorModule, holdEditor);
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${BASE}/workspace/mobile/message-templates`, { waitUntil: "commit" });
    await page.getByRole("button", { name: "결제 고정 문구 보기", exact: true }).click();
    const fixed = page.getByRole("dialog", { name: "안내 내용 보기", exact: true });
    await expect(fixed).toContainText("결제가 완료되었습니다.");
    await expect(fixed).not.toContainText("예전 결제 본문");
    await expect(fixed.getByRole("textbox", { name: "안내 문구" })).toHaveCount(0);
    await expect(fixed.getByRole("button", { name: "수정", exact: true })).toHaveCount(0);
    await fixed.getByRole("button", { name: "닫기", exact: true }).click();
    await page.getByRole("button", { name: "제공 출결 문구 보기" }).click();
    const source = page.getByRole("dialog", { name: "안내 내용 보기", exact: true });
    const copyButton = source.getByRole("button", { name: "이 문구를 복제해서 수정" });
    let loadingButtonY: number;
    try {
      const loading = source.getByRole("status");
      await expect(loading).toHaveText("편집기를 여는 중…");
      // Layout coordinates ignore the sheet's entrance animation.
      loadingButtonY = await copyButton.evaluate((button) => (button as HTMLElement).offsetTop);
    } finally {
      releaseEditor();
    }
    await expect(source.getByRole("textbox", { name: "안내 문구", exact: true }))
      .toHaveAttribute("contenteditable", "false");
    const loadedButtonY = await copyButton.evaluate((button) => (button as HTMLElement).offsetTop);
    expect(Math.abs(loadedButtonY - loadingButtonY)).toBeLessThanOrEqual(1);
    await page.unroute(editorModule, holdEditor);
    await copyButton.click();
    const sheet = page.getByRole("dialog", { name: "새 문구", exact: true });
    const editor = sheet.getByRole("textbox", { name: "안내 문구", exact: true });
    await expect(editor).toHaveAttribute("contenteditable", "true");
    await expect(editor.locator('[data-message-variable="학생이름"]')).toHaveCount(1);
    await editor.click();
    await editor.press("Control+End");
    await page.keyboard.insertText(" 수정 안내");
    await sheet.getByRole("button", { name: "실행 취소", exact: true }).click();
    await expect(editor).not.toContainText("수정 안내");
    await sheet.getByRole("button", { name: "다시 실행", exact: true }).click();
    await expect(editor).toContainText("수정 안내");
    await editor.press("Escape");
    const confirm = page.getByRole("alertdialog", { name: "수정한 문구를 닫을까요?" });
    await confirm.getByRole("button", { name: "계속 편집" }).click();
    await expect(editor).toContainText("수정 안내");
    expect(await sheet.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath(`teacher-template-${width}.png`) });
    await sheet.getByRole("button", { name: "저장", exact: true }).click();
    await expect(sheet).toBeHidden();
    await page.reload();
    await expect(page.getByText("복사 - 제공 출결 문구", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "복사 - 제공 출결 문구 편집" }).click();
    await expect(page.getByRole("dialog", { name: "문구 편집" }).getByRole("textbox", { name: "안내 문구" }))
      .toContainText("수정 안내");
    expect(sends).toBe(0);
  });
}

for (const width of [1366, 390]) {
  for (const role of ["teacher", "staff"] as const) {
    test(`${role} ${width}px: 연락처와 학생 목록 수동 발송 권한`, async ({ page }) => {
      test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE), "Local synthetic API only");
      await page.setViewportSize({ width, height: 900 });
      const requests: string[] = [];
      await installMessagingMocks(page, payload => {
        requests.push("preflight-" + payload.send_to);
        return false;
      }, payload => requests.push("send-" + payload.send_to), role);
      await page.addInitScript(() => {
        const intent = new URLSearchParams(location.search).get("qaSendIntent");
        if (intent) {
          history.replaceState({
            usr: { startSelectMode: true, preferredMessageTiming: intent },
            key: "qa-send-intent",
            idx: 0,
          }, "", location.href);
        }
      });

      const main = page.getByRole("main");
      const selection = main.getByRole("button", { name: "선택", exact: true });
      const cancelSelection = main.getByRole("button", { name: "선택 취소", exact: true });
      const student = main.getByText("김민준", { exact: true });
      const manualSend = main.getByRole("button", { name: "알림톡", exact: true });

      await page.goto(`${BASE}/workspace/mobile/students`);
      for (const [label, href] of [["학 010-1111-2222", "tel:01011112222"], ["부 010-3333-4444", "tel:01033334444"]]) {
        const contact = main.getByRole("link", { name: label, exact: true });
        await expect(contact).toBeVisible();
        await expect(contact).toHaveAttribute("href", href);
      }
      await selection.click();
      await student.click();
      await expect(main.getByText("1명 선택됨", { exact: true })).toBeVisible();
      await expect(main.getByRole("button", { name: "태그", exact: true })).toBeVisible();
      await manualSend.click();
      const compose = page.getByRole("dialog", { name: "1명에게 알림톡" });
      await expect(compose).toBeVisible();
      await compose.getByRole("button", { name: "학생", exact: true }).click();
      await compose.getByLabel("선생님 안내문 (자유롭게 수정)").fill("수업 시간을 확인해 주세요.");
      await compose.getByRole("button", { name: "수신자별 발송 문구 확인" }).click();
      const review = page.getByRole("dialog", { name: "보내기 전 마지막 확인" });
      await expect(review.getByLabel("카카오톡 실제 발송 미리보기")).toContainText("수업 시간을 확인해 주세요.");
      expect(requests).toEqual(["preflight-student"]);
      if (role === "staff") await page.screenshot({ path: test.info().outputPath(`staff-student-${width}.png`), animations: "disabled" });
      await review.getByRole("button", { name: "학생 1건 발송하기", exact: true }).click();
      await expect(review).toBeHidden();
      expect(requests).toEqual(["preflight-student", "send-student"]);

      await page.goto(`${BASE}/workspace/mobile/students?qaSendIntent=scheduled`);
      await expect(student).toBeVisible();
      await expect(cancelSelection).toBeVisible();
      await student.click();
      await main.getByRole("button", { name: "예약", exact: true }).click();
      await expect(page.getByLabel("예약 발송 시각")).toBeVisible();

      await page.goto(`${BASE}/workspace/mobile/message-log`);
      await expect(main.getByText("발송 내역이 없습니다", { exact: true })).toBeVisible();
      const sendFromLog = main.getByRole("button", { name: "학생 선택 발송" });
      await sendFromLog.click();
      await expect(cancelSelection).toBeVisible();

      await page.goto(`${BASE}/workspace/mobile`);
      await expect(main.getByText("바로 처리", { exact: true })).toBeVisible();
      const sendNow = main.getByRole("button", { name: /알림톡 학생 선택/ });
      const sendLater = main.getByRole("button", { name: /예약 발송 시간 설정/ });
      await expect(sendNow).toBeVisible();
      await expect(sendLater).toBeVisible();
      if (role === "staff") await page.screenshot({ path: test.info().outputPath(`staff-today-${width}.png`), animations: "disabled" });
      expect(requests).toEqual(["preflight-student", "send-student"]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });
  }
}
