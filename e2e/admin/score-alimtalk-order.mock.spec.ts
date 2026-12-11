import { expect, test, type Page } from "../fixtures/strictTest";
import { getBaseUrl } from "../helpers/auth";
import { realMessagingSkipReason } from "../helpers/safety";
import { openCompositionScores } from "../helpers/assessmentCompositionMock";
import type { SessionScoreMeta, SessionScoreRow } from "../../src/shared/api/contracts/sessionScores";

async function setup(page: Page, automatic = false, failFirstSave = !automatic) {
  const baseUrl = getBaseUrl("admin");
  const target = new URL(baseUrl);
  test.skip(target.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(target.hostname),
    realMessagingSkipReason(baseUrl, "", "0") ?? "알림톡 결과 복구 route-mock 검증은 로컬 서버 전용");
  const response = page.waitForResponse(
    r => r.url().includes("/sessions/9002/scores/") && r.status() === 200,
    { timeout: 45_000 },
  );
  await openCompositionScores(page);
  const scores = await (await response).json() as { meta: SessionScoreMeta; rows: SessionScoreRow[] };
  scores.meta.total_config = { version: 1, exam_ids: [9101], homework_ids: [9151, 9152], exam_order: [9101, 9102], homework_order: [9151, 9152] };
  scores.rows[0].exam_total = { score: 80, max_score: 100, selected_count: 1, scored_count: 1, complete: true };
  scores.rows[0].homework_total = { score: 180, max_score: 200, selected_count: 2, scored_count: 2, complete: true };
  const orderWrites: Record<string, unknown>[] = [];
  await page.route("**/api/v1/results/admin/sessions/9002/scores/", route => route.fulfill({ json: scores }));
  await page.route("**/api/v1/results/admin/sessions/9002/total-config/", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: scores.meta.total_config });
    const payload = route.request().postDataJSON();
    orderWrites.push(payload);
    expect(payload.exam_ids).toEqual([9101]);
    const byId = new Map(scores.meta.exams.map(exam => [exam.exam_id, exam]));
    scores.meta.exams = payload.exam_order.map((id: number, index: number) => ({ ...byId.get(id)!, display_order: index }));
    scores.meta.total_config = { ...payload, version: scores.meta.total_config!.version + 1 };
    return route.fulfill({ json: scores.meta.total_config });
  });
  let saved = { id: 991, name: "수업 결과 안내", category: "grades", subject: "",
    body: automatic ? "직접 쓴 공지\n#{시험목록}\n#{과제목록}" : "직접 쓴 공지\n#{시험1명}: #{시험1}/#{시험1만점}\n총점 #{시험총점}/#{시험총만점}\n#{과제목록}",
    is_system: false, is_user_default: true, solapi_status: "", solapi_template_id: "", updated_at: "2026-11-05T10:00:00Z" };
  const saves: Record<string, unknown>[] = [], sends: Record<string, unknown>[] = [];
  const reviewedByRoute = new Map<string, string>();
  let failSave = failFirstSave;
  await page.route("**/api/v1/messaging/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/templates/991/") && route.request().method() === "PATCH") {
      const payload = route.request().postDataJSON(); saves.push(payload);
      if (failSave) { failSave = false; return route.fulfill({ status: 503, json: { detail: "문구 저장 일시 실패" } }); }
      saved = { ...saved, ...payload, updated_at: "2026-11-05T10:01:00Z" };
      return route.fulfill({ json: saved });
    }
    if (path.endsWith("/templates/")) return route.fulfill({ json: [saved] });
    if (path.endsWith("/send/preflight/")) {
      const payload = route.request().postDataJSON();
      const rendered = payload.alimtalk_extra_vars_per_student?.[9301]?._body_subst;
      expect(typeof rendered).toBe("string");
      reviewedByRoute.set(payload.send_to, rendered);
      return route.fulfill({ json: {
        ok: true, can_send: true, mode: "now", send_to: payload.send_to,
        recipient: { selected: 1, resolved: 1, valid_phone: 1, skipped_no_phone: 0, duplicate_phone: 0, unique_phone: 1, invalid_or_deleted: 0, limit: 500 },
        template: { ok: true, source: "unified", name: "성적 안내", solapi_template_id: "E2E_GRADES", solapi_status: "APPROVED", detail: "", uses_unified_template: true, template_type: "score" },
        preview_recipients: [{ student_id: 9301, student_name: "모바일순서학생", phone: "010****0001", excluded: false, exclude_reason: "", full_message_body: rendered }],
        limits: { hourly_limit: 500, sent_last_hour: 0, remaining_this_hour: 500 }, blockers: [], warnings: [],
      } });
    }
    if (path.endsWith("/send/")) {
      const payload = route.request().postDataJSON(); sends.push(payload);
      return route.fulfill({ json: { request_id: payload.client_request_id, accepted_count: 1, enqueued: 1, scheduled: 0, enqueue_failed: 0, skipped_no_phone: 0 } });
    }
    return route.fulfill({ json: {} });
  });
  await page.reload();
  const open = async () => {
    const student = page.getByRole("checkbox", { name: "모바일순서학생 선택" });
    await expect(student).toBeVisible({ timeout: 45_000 });
    await student.check({ timeout: 30_000 });
    await page.getByRole("button", { name: "수업결과 알림톡 발송" }).click();
    return page.getByRole("dialog", { name: /^알림톡 발송/ });
  };
  return { open, scores, saves, sends, orderWrites, reviewedByRoute, saved: () => saved };
}

for (const width of [1366, 390]) {
  test(`@alimtalk-order ${width}px 합산 제외 시험 누락 복구·저장 재시도·재열기·발송 본문`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const harness = await setup(page);
    const modal = await harness.open();
    const missing = modal.getByRole("region", { name: "본문에 없는 수업 결과" });
    const editor = modal.getByRole("textbox", { name: "안내문", exact: true });
    await expect(missing).toContainText("본문에 없는 결과 1개");
    await expect(missing).toContainText("둘째 시험");
    await missing.getByRole("button", { name: "빠진 결과를 본문 끝에 넣기" }).click();
    await expect(missing).toHaveCount(0);
    await expect(editor).toContainText("직접 쓴 공지");
    await expect(editor.locator('[data-message-variable="시험2결과"]')).toHaveCount(1);
    await expect(modal.getByLabel("현재 학생의 실제 발송 문구", { exact: true })).toContainText("둘째 시험: 80/100");
    await expect(modal.getByLabel("현재 학생의 실제 발송 문구", { exact: true })).toContainText("총점 80/100");
    await modal.getByRole("button", { name: "변경 내용 저장", exact: true }).click();
    await expect(page.getByText("문구 업데이트에 실패했습니다.", { exact: true })).toBeVisible();
    expect(harness.saves).toHaveLength(1);
    await expect(editor.locator('[data-message-variable="시험2결과"]')).toHaveCount(1);
    await modal.getByRole("button", { name: "변경 내용 저장", exact: true }).click();
    await expect.poll(() => harness.saves.length).toBe(2);
    expect(harness.saved().body).toContain("#{시험2결과}");
    await expect(modal.getByRole("button", { name: "변경 내용 저장", exact: true })).toBeHidden();
    await modal.getByRole("button", { name: "취소", exact: true }).click();
    await page.reload();
    await harness.open();
    await expect(editor.locator('[data-message-variable="시험2결과"]')).toHaveCount(1);
    await expect(missing).toHaveCount(0);
    await expect.poll(() => modal.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await expect(modal.getByRole("button", { name: "보낼 내용 확인", exact: true })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(`alimtalk-order-${width}.png`), animations: "disabled" });
    await editor.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`alimtalk-order-${width}-editor.png`), animations: "disabled" });
    if (width === 1366) {
      await page.setViewportSize({ width: 1100, height: 900 });
      await expect.poll(() => modal.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      await expect(modal.getByRole("button", { name: "보낼 내용 확인", exact: true })).toBeInViewport();
      await editor.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath("alimtalk-order-1100.png"), animations: "disabled" });
      await page.setViewportSize({ width, height: 900 });
    }
    await modal.getByRole("button", { name: "보낼 내용 확인", exact: true }).click();
    await page.getByRole("dialog", { name: "보내기 전 마지막 확인" }).getByRole("button", { name: "발송하기", exact: true }).click();
    await expect.poll(() => harness.sends.length).toBe(2);
    for (const payload of harness.sends) {
      const body = (payload.alimtalk_extra_vars_per_student as Record<string, { _body_subst: string }>)[9301]._body_subst;
      expect(body).toContain("직접 쓴 공지"); expect(body).toContain("둘째 시험: 80/100"); expect(body).toContain("총점 80/100");
    }
    expect(harness.orderWrites).toEqual([]);
  });
}

test("@alimtalk-order 작성 화면 로딩 실패에서 새로고침으로 복구한다", async ({ page }) => {
  const harness = await setup(page, false, false);
  const preparationModule = /\/sessionScoreAlimtalk[.-][^/]+$/;
  await page.route(preparationModule, (route) => route.fulfill({
    contentType: "application/javascript",
    body: 'throw new Error("synthetic module load error");',
  }));
  const modal = await harness.open();
  await expect(page.getByText("수업결과 알림톡 화면을 불러오지 못했습니다. 새로고침한 뒤 다시 시도해 주세요.")).toBeVisible();
  await expect(modal).toHaveCount(0);
  expect(harness.sends).toEqual([]);

  await page.unroute(preparationModule);
  await page.reload();
  await expect(await harness.open()).toBeVisible();
});

test("@alimtalk-order 합산 설정의 순서가 미리보기와 실제 발송 요청에 그대로 적용된다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const harness = await setup(page, false, false);
  const openSettings = page.getByRole("button", { name: "시험 총점 합산 설정", exact: true });
  await expect(openSettings).toBeVisible({ timeout: 45_000 });
  await openSettings.click();
  const settings = page.getByRole("dialog", { name: "합산 설정", exact: true });
  await settings.getByRole("button", { name: "둘째 시험 위로 이동", exact: true }).click();
  await settings.getByRole("button", { name: "합산 설정 저장", exact: true }).click();
  await expect.poll(() => harness.orderWrites.length).toBe(1);
  expect(harness.orderWrites[0]).toMatchObject({ exam_ids: [9101], exam_order: [9102, 9101] });
  await expect(settings).toBeHidden();
  await page.reload();
  const modal = await harness.open();
  const editor = modal.getByRole("textbox", { name: "안내문", exact: true });
  await editor.fill("직접 쓴 공지\n");
  await editor.click(); await editor.press("Control+End");
  await modal.getByRole("button", { name: "시험 목록", exact: true }).click();
  await editor.press("Control+End"); await page.keyboard.insertText("\n추가 공지");
  await modal.getByRole("button", { name: "변경 내용 저장", exact: true }).click();
  await expect.poll(() => harness.saves.length).toBe(1);
  expect(harness.saved().body).toContain("#{시험목록}");
  expect(harness.saved().body).toContain("추가 공지");
  await modal.getByRole("button", { name: "취소", exact: true }).click();
  const exam = { ...harness.scores.meta.exams[0], exam_id: 9103, title: "새 하프모의", display_order: 3 };
  harness.scores.meta.exams.push(exam);
  harness.scores.rows[0].exams.push({ ...harness.scores.rows[0].exams[0], exam_id: 9103, title: exam.title });
  await page.reload(); await harness.open();
  await expect(editor.locator('[data-message-variable="시험3결과"]')).toHaveCount(1);
  const preview = modal.getByLabel("현재 학생의 실제 발송 문구", { exact: true });
  const expectedOrder = /둘째 시험: 80\/100[\s\S]*첫 시험:[\s\S]*새 하프모의: 80\/100/;
  await expect(preview).toContainText(expectedOrder);
  expect(harness.scores.meta.total_config!.exam_ids).toEqual([9101]);
  await modal.getByRole("button", { name: "보낼 내용 확인", exact: true }).click();
  await page.getByRole("dialog", { name: "보내기 전 마지막 확인" }).getByRole("button", { name: "발송하기", exact: true }).click();
  await expect.poll(() => harness.sends.length).toBe(2);
  for (const payload of harness.sends) {
    const body = (payload.alimtalk_extra_vars_per_student as Record<string, { _body_subst: string }>)[9301]._body_subst;
    expect(body).toMatch(expectedOrder);
    expect(body).toBe(harness.reviewedByRoute.get(String(payload.send_to)));
  }
});

test("@alimtalk-order 여러 시험의 기존 시험명·성적은 선택 전 발송하지 않고 선택한 항목만 유지한다", async ({ page }) => {
  const harness = await setup(page, false, false);
  harness.saved().body = "이번 수업 안내\n#{시험명}: #{성적}";
  const modal = await harness.open();
  const choose = modal.getByRole("region", { name: "안내할 시험 선택" });
  await expect(choose).toBeVisible();
  await expect(modal).toContainText("안내할 시험을 선택하면 학생별 성적을 확인할 수 있습니다.");
  await expect(modal.locator('.send-modal__var-row[data-status="missing"]')).toHaveCount(0);
  await expect(modal).not.toContainText("강의명이 정적으로 적혀 있을 수 있습니다");
  await expect(modal.getByRole("button", { name: "보낼 내용 확인", exact: true })).toBeDisabled();
  expect(harness.reviewedByRoute.size).toBe(0);
  await choose.getByRole("button", { name: "2. 둘째 시험" }).click();
  await expect(choose).toHaveCount(0);
  const preview = modal.getByLabel("현재 학생의 실제 발송 문구", { exact: true });
  await expect(preview).toContainText("둘째 시험: 80/100");
  await expect(preview).not.toContainText("첫 시험");
  await modal.getByRole("button", { name: "변경 내용 저장", exact: true }).click();
  await expect.poll(() => harness.saved().body).toBe("이번 수업 안내\n#{시험2명}: #{시험2결과}");
  await page.reload();
  await harness.open();
  await expect(preview).toContainText("둘째 시험: 80/100");
  await expect(choose).toHaveCount(0);
  // Same saved notice, now only one exam. The introduction alone must never pass.
  harness.scores.meta.exams = harness.scores.meta.exams.filter(e => e.exam_id === 9101);
  harness.scores.meta.total_config!.exam_order = [9101];
  for (const row of harness.scores.rows) row.exams = row.exams.filter(e => e.exam_id === 9101);
  harness.reviewedByRoute.clear();
  await page.reload();
  await harness.open();
  const recovery = modal.getByRole("region", { name: "시험2 변경" });
  await expect(recovery).toBeVisible();
  await expect(modal.getByRole("button", { name: "보낼 내용 확인", exact: true })).toBeDisabled();
  expect(harness.reviewedByRoute.size).toBe(0);
  await recovery.getByRole("button", { name: "1. 첫 시험" }).click();
  await expect(preview).toContainText("첫 시험:");
  await expect(modal.getByRole("button", { name: "보낼 내용 확인", exact: true })).toBeEnabled();
  expect(harness.sends).toHaveLength(0);
});
