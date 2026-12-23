import { verifySelectiveReminder } from "../helpers/studentPushScheduleMock";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "../fixtures/strictTest";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { gotoAndSettle } from "../helpers/wait";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5198";
test.use({ serviceWorkers: "block" });

async function setup(page: Page, role: "owner" | "teacher" | "staff") {
  await installTenantOneInitScript(page);
  const token = `e30.${Buffer.from(JSON.stringify({ exp: 2_000_000_000, user_id: 12, tenant_code: "hakwonplus" })).toString("base64url")}.sig`;
  await page.addInitScript((access) => { localStorage.setItem("access", access); localStorage.setItem("refresh", `${access}-refresh`); }, token);
  const rows = Array.from({ length: 205 }, (_, index) => ({ id: 205 - index,
    student_name: `QA 학생 ${String(205 - index).padStart(3, "0")}`, enrollment_id: 10,
    target_type: "exam", target_id: 71, target_title: "QA 수학 시험", lecture_id: 21,
    lecture_title: "QA 수학", session_id: 31, target_resolved: true, source: "omr_scan",
    status: "needs_identification", is_discarded: false, has_file: false,
    created_at: "2026-10-09T00:00:00+09:00" }));
  const extra = ["done", "failed", "failed"].map((status, index) => ({ ...rows[0], id: 301 + index,
    student_name: `QA ${status} ${index}`, status, is_discarded: index === 2 }));
  const all = [...rows, ...extra];
  const state = { failPage: 0, failHomeworkList: false, pendingHomework: 0 as number | null, submissionPending: 205, homeworkSubmissionRequests: [] as number[], mutations: [] as string[] };
  const homework = { id: 71, title: "QA 워크북", homework_type: "regular", session: 31 };
  const otherHomework = { ...homework, id: 72, session: 32 };
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const json = (data: unknown, status = 200) => route.fulfill({ json: data, status });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (request.method() !== "GET") { state.mutations.push(path); return json({ detail: "Unexpected mutation" }, 400); }
    if (path === "/core/program/") return json({ tenantCode: "hakwonplus", display_name: "QA 학원", is_active: true, feature_flags: {}, ui_config: {} });
    if (path === "/core/me/") return json({ id: 12, name: "QA 교직원", username: "qa-staff", tenantRole: role, is_staff: true, must_change_password: false, first_login_guide_required: false });
    if (path === "/core/subscription/") return json({ plan: "all", subscription_status: "active", is_subscription_active: true, days_remaining: 30 });
    if (path === "/core/landing/admin/consult/") return json({ items: [], summary: { total: 0, unread: 0 } });
    if (path === "/results/admin/teacher-dashboard-counts/") {
      return json({
        video_failed: 0, qna_pending: 0, counsel_pending: 0, submission_pending: state.submissionPending,
        ...(state.pendingHomework === null ? {} : {
          homework_review_pending: state.pendingHomework,
          homework_review_by_homework: state.pendingHomework ? { 71: state.pendingHomework } : {},
        }),
      });
    }
    if (path === "/lectures/attendance/arrival-overview/") return json({
      generated_at: "2026-10-09T09:00:00+09:00", soon_window_minutes: 60,
      today: "2026-10-09", tomorrow: "2026-10-10", range_end: "2026-10-15", range_days: 7,
      summary: { soon: 0, today: 0, tomorrow: 0, upcoming: 0, time_unset: 0, overdue: 0 }, items: [],
    });
    if (path === "/homeworks/") {
      if (state.failHomeworkList) return json({ detail: "QA 과제 목록 조회 실패" }, 400);
      expect(url.searchParams.get("homework_type")).toBe("regular");
      expect(url.searchParams.has("session_id")).toBe(false);
      return json({ results: [homework, otherHomework], count: 2, next: null });
    }
    if (path === "/homeworks/71/") return json(homework);
    if (path === "/submissions/submissions/homework/review-queue/") {
      if (state.pendingHomework === null) return json({ detail: "QA 제출 목록 조회 실패" }, 503);
      const results = Array.from({ length: state.pendingHomework }, (_, index) => ({
        homework_id: index ? 72 : 71, enrollment_id: 10 + index,
        student_name: `QA 제출 학생 ${index + 1}`, homework_title: "QA 워크북",
        lecture_title: index ? "QA 영어" : "QA 수학", session_title: "첫 차시",
        submitted_at: "2026-10-09T00:00:00Z", file_count: 2,
      }));
      return json({ count: results.length, page: 1, pages: 1, results });
    }
    if (path === "/results/admin/sessions/32/scores/") return json({ meta: { exams: [], homeworks: [] }, rows: [] });
    if (path === "/results/admin/sessions/31/scores/") return json({
      meta: { exams: [], homeworks: [] },
      rows: [{ enrollment_id: 10, student_name: "QA 과제 제출 학생", exams: [], homeworks: [] }],
    });
    if (path === "/lectures/sessions/") return json([
      { id: 31, lecture: 21, title: "첫 차시" }, { id: 32, lecture: 22, title: "첫 차시" },
    ]);
    if (path === "/lectures/lectures/") return json([
      { id: 21, title: "QA 수학" }, { id: 22, title: "QA 영어" },
    ]);
    const homeworkSubmission = /^\/submissions\/submissions\/homework\/(\d+)\/$/.exec(path);
    if (homeworkSubmission) {
      state.homeworkSubmissionRequests.push(Number(homeworkSubmission[1]));
      return json({ results: [{
        id: 501, student_name: "QA 과제 제출 학생", enrollment_id: 10,
        status: "submitted", submitted_at: "2026-10-09T00:00:00+09:00", files: [],
      }], count: 1, next: null });
    }
    if (path === "/submissions/submissions/pending/") {
      if (!url.searchParams.has("page")) return json(rows.slice(0, 200));
      const requested = Number(url.searchParams.get("page") || 1);
      if (state.failPage === requested) return json({ detail: "QA 목록 조회 실패" }, 400);
      const filter = url.searchParams.get("filter") || "all";
      let selected = all.filter((row) => filter === "all" || (filter === "pending" ? row.status === "needs_identification" : row.status === filter));
      const kind = url.searchParams.get("failed_type") || "all";
      if (filter === "failed" && kind !== "all") selected = selected.filter((row) => row.is_discarded === (kind === "discarded"));
      const pages = Math.max(1, Math.ceil(selected.length / 50));
      const current = Math.min(requested, pages);
      return json({ results: selected.slice((current - 1) * 50, current * 50), count: selected.length,
        page: current, page_size: 50, pages, has_next: current < pages, has_previous: current > 1,
        summary: { failed: 2, real_failed: 1, discarded: 1 } });
    }
    return json({ count: 0, results: [] });
  });
  return state;
}

for (const teacher of [false, true]) {
  for (const width of [390, 1366]) {
    test(`제출함은 200건 이후와 전체 상태 필터·reload·조회 복구를 보존한다 ${teacher ? "teacher" : "admin"} ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const state = await setup(page, teacher ? "teacher" : "owner");
      const path = teacher ? "/workspace/mobile/submissions" : "/workspace/results/submissions";
      await gotoAndSettle(page, `${BASE}${path}?page=5`);
      await expect(page.getByText("대기 중인 시험 답안은 모두 표시합니다. 완료·실패·폐기는 최근 24시간에 접수된 답안만 표시합니다.", { exact: true })).toBeVisible();
      await expect(page.getByText("QA 학생 001", { exact: true })).toBeVisible();
      const pager = page.getByRole("navigation", { name: "제출 목록 페이지", exact: true });
      await expect(pager).toContainText("전체 205건");
      await page.reload();
      await expect(page.getByText("QA 학생 001", { exact: true })).toBeVisible();
      if (!teacher) {
        await page.getByRole("checkbox", { name: "row 선택", exact: true }).first().check();
        await expect(page.getByText("1건 선택됨", { exact: true })).toBeVisible();
      }
      state.failPage = 4;
      await pager.getByRole("button", { name: "이전 페이지", exact: true }).click();
      await expect(page.getByText("제출 목록을 불러올 수 없습니다.", { exact: true })).toBeVisible();
      await expect(page.getByText("QA 학생 001", { exact: true })).toHaveCount(0);
      state.failPage = 0;
      await page.getByRole("button", { name: "다시 시도", exact: true }).click();
      await expect(page.getByText("QA 학생 055", { exact: true })).toBeVisible();
      if (!teacher) await expect(page.getByText("1건 선택됨", { exact: true })).toHaveCount(0);
      await page.getByRole(teacher ? "button" : "tab", { name: "완료", exact: true }).click();
      await expect(page.getByText("QA done 0", { exact: true })).toBeVisible();
      await expect(pager).toContainText("전체 1건");
      await page.getByRole(teacher ? "button" : "tab", { name: "실패/폐기", exact: true }).click();
      await expect(page.getByText("QA failed 1", { exact: true })).toBeVisible();
      if (!teacher) {
        await page.getByRole("button", { name: "폐기됨 1", exact: true }).click();
        await expect(page.getByText("QA failed 1", { exact: true })).toHaveCount(0);
        await expect(page.getByText("QA failed 2", { exact: true })).toBeVisible();
      }
      await page.reload();
      await expect(page.getByText("QA failed 2", { exact: true })).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      for (const button of await pager.getByRole("button").all()) expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await page.screenshot({ path: test.info().outputPath(`submission-pages-${teacher}-${width}.png`), animations: "disabled" });
      expect(state.mutations).toEqual([]);
    });
  }
}

for (const width of [1366, 1100, 390]) {
  test("과제 미제출 선택 명단에서 제출한 학생을 제외하고 같은 시간에 변경한다 " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const mobile = width === 390;
    await setup(page, mobile ? "teacher" : "owner");
    await gotoAndSettle(page, BASE + (mobile ? "/workspace/mobile/homeworks/71?from=submissions" : "/workspace/results/submissions?homework=71"));
    await verifySelectiveReminder(page, "homework/71/");
  });

  test("학생 앱 알림 예약은 한국 시각과 최신 상태를 확인한 뒤 저장·변경·취소한다 " + width, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const mobile = width === 390;
    const state = await setup(page, mobile ? "teacher" : "owner");
    const path = mobile ? "/workspace/mobile/homeworks/71?from=submissions" : "/workspace/results/submissions?homework=71";
    let stored = { id: null as number | null, state: "none", send_at: null as string | null, accepted: 0, failed: 0 };
    const writes: { expected_id: number | null; expected_state: string; send_at: string | null }[] = [];
    let reads = 0;
    await page.route("**/api/v1/teacher-app/push/homework/71/", route => {
      const request = route.request();
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
      if (request.method() === "GET") {
        reads++;
        if (reads === 1) return route.fulfill({ status: 400, json: { detail: "예약 조회 실패" } });
        return route.fulfill({ json: stored });
      }
      expect(request.method()).toBe("PUT");
      const body = request.postDataJSON();
      writes.push(body);
      expect(body.expected_id).toBe(stored.id);
      expect(body.expected_state).toBe(stored.state);
      if (writes.length === 2) {
        stored = { ...stored, id: 102, send_at: new Date(Date.parse(stored.send_at!) + 60_000).toISOString() };
        return route.fulfill({ status: 409, json: { detail: "다른 교직원이 변경했습니다." } });
      }
      stored = body.send_at
        ? { ...stored, id: 100 + writes.length, state: "scheduled", send_at: body.send_at }
        : { ...stored, state: "cancelled", send_at: null };
      return route.fulfill({ json: stored });
    });
    await gotoAndSettle(page, BASE + path);
    const launch = page.getByRole("button", { name: "학생 앱 알림 예약", exact: true });
    await expect(launch).toBeVisible();
    await expect(page.getByRole("button", { name: "미제출 알림 발송", exact: true })).toBeVisible();
    expect(reads).toBe(0);
    await launch.click();
    const dialog = page.getByRole("dialog").filter({ hasText: "학생 앱 알림 예약" });
    const refresh = dialog.getByRole("button", { name: "최신 상태 확인" });
    const input = dialog.getByLabel("발송 일시 (한국 시간)");
    const save = dialog.getByRole("button", { name: "예약 저장" });
    const replace = dialog.getByRole("button", { name: "예약 변경" });
    await expect(dialog.getByRole("alert")).toContainText("예약 조회 실패");
    await expect(save).toHaveCount(0);
    await refresh.click();
    await expect(dialog).toContainText("예약 없음");
    await expect(input).toHaveValue("");
    await input.fill("2020-01-01T00:30");
    await save.click();
    await expect(dialog.getByRole("alert")).toContainText("현재보다 늦은");
    expect(writes).toEqual([]);
    const year = new Date().getUTCFullYear() + 1;
    const first = year + "-03-02T00:30";
    const next = year + "-03-02T18:20";
    await input.fill(first);
    await save.click();
    await expect(dialog).toContainText("예약을 저장했습니다.");
    expect(writes).toEqual([{ expected_id: null, expected_state: "none", send_at: year + "-03-01T15:30:00.000Z" }]);
    expect(reads).toBe(3);

    await page.reload();
    await launch.click();
    await expect(input).toHaveValue(first);
    await input.fill(next);
    await replace.click();
    await expect(dialog.getByRole("alert")).toContainText("예약 상태가 바뀌었습니다");
    await expect(replace).toBeDisabled();
    await refresh.click();
    await expect(dialog).toContainText("03-02 00:31");
    await expect(input).toHaveValue(next);
    await replace.click();
    await expect(dialog).toContainText("예약을 저장했습니다.");
    expect(writes.slice(1)).toEqual([101, 102].map(expected_id => ({ expected_id, expected_state: "scheduled", send_at: year + "-03-02T09:20:00.000Z" })));
    await expect(dialog).toContainText("03-02 18:20");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await expect(dialog.getByRole("button", { name: "예약 취소" })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath("homework-push-" + width + ".png"), animations: "disabled" });
    await dialog.getByRole("button", { name: "예약 취소" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "취소 확정" }).click();
    await expect(dialog).toContainText("예약 취소됨");
    await expect(input).toHaveValue("");
    expect(writes[3]).toEqual({ expected_id: 103, expected_state: "scheduled", send_at: null });
    stored = { ...stored, id: 104, state: "running", send_at: writes[2].send_at };
    await refresh.click();
    await expect(dialog).toContainText("발송 처리 중");
    await expect(input).toHaveCount(0);
    stored = { ...stored, state: "finished", accepted: 3, failed: 1 };
    await refresh.click();
    await expect(dialog).toContainText("푸시 서비스 접수 3대 · 실패 1대");
    await expect(dialog).toContainText("실제 수신이나 열람");
    expect(state.mutations).toEqual([]);
  });
}

for (const role of ["owner", "teacher", "staff"] as const) {
  const mobile = role !== "owner";
  test(`제출함에서 다른 강의의 과제를 찾아 검토 화면으로 바로 연다 ${role}`, async ({ page }) => {
    await page.setViewportSize({ width: mobile ? 390 : 1366, height: 900 });
    const state = await setup(page, role);
    const path = mobile ? "/workspace/mobile/submissions" : "/workspace/results/submissions";
    await gotoAndSettle(page, `${BASE}${path}?page=5`);
    state.failHomeworkList = true;
    await page.getByRole("button", { name: "과제 제출 확인", exact: true }).click();
    await expect(page.getByText("과제 목록을 불러오지 못했습니다", { exact: true })).toBeVisible();
    state.failHomeworkList = false;
    await page.getByRole("button", { name: "다시 시도", exact: true }).click();
    const math = page.getByRole("link", { name: /QA 워크북.*QA 수학/ });
    await expect(math).toBeVisible();
    await expect(page.getByRole("link", { name: /QA 워크북.*QA 영어/ })).toBeVisible();
    await page.reload();
    await expect(math).toBeVisible();
    expect(state.homeworkSubmissionRequests).toEqual([]);
    await math.click();
    await expect(page.getByText("QA 과제 제출 학생", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText("QA 과제 제출 학생", { exact: true })).toBeVisible();
    const missingNotice = page.getByRole("button", { name: "미제출 알림 발송", exact: true });
    await page.route("**/messaging/manual-notification/preview/", route => {
      expect(route.request().postDataJSON()).toMatchObject({
        trigger: "assignment_not_submitted", context_source: { type: "assignment_not_submitted", homework_id: 71 },
      });
      expect(route.request().postDataJSON()).not.toHaveProperty("student_ids");
      const recipients = mobile ? [{
        student_id: 91, student_name: "QA 미제출 학생", full_message_body: "QA 워크북 미제출 안내",
        phone_masked: "010-****-0091", excluded: false,
      }] : [];
      return route.fulfill({ json: { preview_token: recipients.length ? "qa-preview" : null,
        recipients, total_count: recipients.length, sendable_count: recipients.length, excluded_count: 0 } });
    });
    await missingNotice.click();
    if (mobile) {
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("radio")).toHaveCount(1);
      await expect(dialog.getByRole("radio")).toContainText("QA 미제출 학생");
      await expect(dialog.locator(".kakao-alimtalk-preview__body")).toHaveText("QA 워크북 미제출 안내");
    } else {
      await expect(page.getByText("발송 가능한 대상이 없습니다. 제외 사유를 확인해 주세요.")).toBeVisible();
    }
    await page.getByRole("dialog").getByRole("button", { name: "취소", exact: true }).click();
    expect(new Set(state.homeworkSubmissionRequests)).toEqual(new Set([71]));
    await page.goBack();
    await expect(math).toBeVisible();
    await page.getByRole("button", { name: "제출함으로 돌아가기", exact: true }).click();
    await expect(page.getByText("QA 학생 001", { exact: true })).toBeVisible();
    if (mobile) {
      await gotoAndSettle(page, `${BASE}/workspace/mobile/notifications`);
      await page.getByRole("button", { name: "과제 제출 확인", exact: true }).click();
      await expect(math).toBeVisible();
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(state.mutations).toEqual([]);
  });
}

for (const teacher of [false, true]) {
  test(`확인 대기 과제의 빨간 배지가 첫 방문·새로고침·처리 후 건수를 반영한다 ${teacher ? "staff" : "owner"}`, async ({ page }) => {
    await page.setViewportSize({ width: teacher ? 390 : 1366, height: 900 });
    await page.clock.install();
    const state = await setup(page, teacher ? "staff" : "owner");
    state.submissionPending = 0;
    const path = teacher ? "/workspace/mobile/submissions" : "/workspace/results/submissions";
    await gotoAndSettle(page, `${BASE}${path}?homework=pending`);
    await expect(page.getByText("확인 대기 과제가 없습니다", { exact: true })).toBeVisible();

    state.pendingHomework = 1;
    await page.clock.fastForward(31_000);
    const toast = page.getByText("확인 대기 과제 제출 1건 추가", { exact: true });
    await expect(toast).toHaveCount(0);
    const badge = page.getByRole("link", { name: "확인 대기 과제 제출 1건 열기", exact: true });
    await expect(badge).toBeVisible();
    await badge.click();
    const list = page.getByRole("list", { name: "확인 대기 학생 제출물" });
    const mathRow = list.getByRole("listitem").filter({ has: page.getByRole("link", {
      name: "QA 제출 학생 1 · QA 수학 · 첫 차시 · QA 워크북 제출물 열기", exact: true,
    }) });
    const math = mathRow.getByRole("link");
    await expect(math).toContainText("QA 제출 학생 1");
    await expect(mathRow.getByRole("button", { name: "QA 제출 학생 1 제출 파일 2개 미리보기", exact: true })).toHaveText("파일 2개");
    await expect(math).toHaveAttribute("href", /reviewEnrollment=10/);
    await expect(list.getByRole("link", { name: /QA 영어/ })).toHaveCount(0);
    expect(state.homeworkSubmissionRequests).toEqual([]);

    await page.reload();
    await expect(math).toBeVisible();
    await expect(badge).toBeVisible();
    await expect(toast).toHaveCount(0);
    if (teacher) {
      await page.getByRole("button", { name: "알림 1건", exact: true }).click();
    } else {
      await page.getByRole("button", { name: "알림", exact: true }).click();
    }
    const pendingItem = page.getByRole("button", { name: /확인 대기 과제 제출/ });
    await expect(pendingItem).toContainText("1건");
    await pendingItem.click();
    await expect(math).toBeVisible();
    state.pendingHomework = null;
    await page.clock.fastForward(31_000);
    await expect(page.getByText("확인 대기 제출물을 불러오지 못했습니다", { exact: true })).toBeVisible();
    state.pendingHomework = 2;
    await page.getByRole("button", { name: "다시 시도", exact: true }).click();
    await expect(page.getByText("확인 대기 2건", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /QA 제출 학생 2.*QA 영어/ })).toBeVisible();
    await expect(page.getByText(/확인 대기 과제 제출 \d건 추가/)).toHaveCount(0);
    state.pendingHomework = 0;
    await page.clock.fastForward(31_000);
    await expect(page.getByText("확인 대기 과제가 없습니다", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /확인 대기 과제 제출 .*건 열기/ })).toHaveCount(0);
  });
}

for (const mobile of [false, true]) {
  test(`과제 사진 자동 표시와 일괄 통과의 일부 충돌 복구 ${mobile ? "390px" : "desktop"}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: mobile ? 390 : 1366, height: 900 });
    await setup(page, mobile ? "teacher" : "owner");
    const rows = [11, 12, 13].map((id, i) => ({
      id, enrollment_id: id, student_id: id + 30, student_name: `QA 학생 ${id}`,
      status: "submitted", submitted_at: "2026-10-09T00:00:00Z", teacher_accepted: false,
      teacher_accepted_updated_at: null, media_set_fingerprint: "a".repeat(64),
      files: [{ id: String(id), position: 0, media_kind: "image", mime_type: "image/png",
        original_filename: "풀이.png", status: i === 2 ? "uploading" : "uploaded" }],
    }));
    const calls: number[] = [];
    await page.route(/\/submissions\/submissions\/homework\/71\/\?/, route =>
      route.fulfill({ json: { count: rows.length, results: rows, next: null } }));
    const picture = await readFile(new URL("../fixtures/documents/public-resource-bars.png", import.meta.url));
    await page.route("**/submissions/submissions/homework/71/media/*/preview/", route =>
      route.fulfill({ json: { url: `data:image/png;base64,${picture.toString("base64")}`, expires_in: 600, media_kind: "image" } }));
    await page.route("**/submissions/submissions/homework/71/acceptance/", route => {
      const body = route.request().postDataJSON();
      const row = rows.find(item => item.enrollment_id === body.enrollment_id)!;
      calls.push(row.enrollment_id);
      expect(body.accepted).toBe(true);
      expect(body.expected_media_set_fingerprint).toBe(row.media_set_fingerprint);
      if (row.enrollment_id === 12 && calls.filter(id => id === 12).length === 1) {
        row.media_set_fingerprint = "b".repeat(64);
        return route.fulfill({ status: 409, json: { detail: "제출 파일이 변경되었습니다." } });
      }
      row.teacher_accepted = true;
      return route.fulfill({ json: { teacher_accepted: true } });
    });
    const path = mobile ? "/workspace/mobile/submissions" : "/workspace/results/submissions";
    await gotoAndSettle(page, `${BASE}${path}`);
    await page.getByRole("button", { name: "과제 제출 확인", exact: true }).click();
    await page.getByRole("link", { name: /QA 워크북.*QA 수학/ }).click();
    const photo = page.getByRole("img", { name: "1번 제출 사진" }).first();
    await expect(photo).toBeVisible();
    await expect.poll(() => photo.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await page.getByLabel(/통과 대상 전체 선택/).check();
    await expect(page.getByLabel("QA 학생 13 통과 대상 선택")).toHaveCount(0);
    if (!mobile) {
      const first = await page.locator("article").filter({ has: page.getByLabel("QA 학생 11 통과 대상 선택") }).boundingBox();
      const second = await page.locator("article").filter({ has: page.getByLabel("QA 학생 12 통과 대상 선택") }).boundingBox();
      expect(first && second && second.x > first.x && Math.abs(second.y - first.y) < 2).toBe(true);
    }
    await testInfo.attach("homework-bulk-selection", { body: await page.screenshot(), contentType: "image/png" });
    await page.getByText("QA 학생 13", { exact: true }).scrollIntoViewIfNeeded();
    await expect(page.getByRole("group", { name: "과제 일괄 통과" })).toBeInViewport();
    await page.getByRole("button", { name: "선택 2명 통과" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "2명 통과 처리" }).click();
    await expect(page.getByText("통과 1명 · 저장 실패 1명")).toBeVisible();
    await expect(page.getByLabel("QA 학생 12 통과 대상 선택")).not.toBeChecked();
    await page.getByLabel("QA 학생 12 통과 대상 선택").check();
    await page.getByRole("button", { name: "선택 1명 통과" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "1명 통과 처리" }).click();
    await expect(page.getByText("통과 인정됨", { exact: true })).toHaveCount(2);
    await page.reload();
    await expect(page.getByText("통과 인정됨", { exact: true })).toHaveCount(2);
    expect(calls.slice().sort()).toEqual([11, 12, 12]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  });
}
for (const mobile of [false, true]) {
  test(`같은 이름 과제의 학생별 제출물과 다음 제출·목록 위치를 유지한다 ${mobile ? "390px" : "desktop"}`, async ({ page }) => {
    await page.setViewportSize({ width: mobile ? 390 : 1366, height: 900 });
    const state = await setup(page, mobile ? "staff" : "owner");
    state.pendingHomework = 32;
    state.submissionPending = 0;
    const submittedAt = "2026-10-09T00:00:00Z";
    const queue = Array.from({ length: 32 }, (_, index) => ({
      homework_id: index === 31 ? 72 : 71,
      enrollment_id: 100 + index,
      student_name: `QA 대기 학생 ${index + 1}`,
      homework_title: "QA 워크북",
      lecture_title: index === 31 ? "QA 영어" : "QA 수학",
      session_title: "첫 차시",
      submitted_at: submittedAt,
      file_count: 1,
    }));
    await page.route(/\/homework\/review-queue\/\?/, route => {
      const current = Number(new URL(route.request().url()).searchParams.get("page"));
      return route.fulfill({ json: { page: current, pages: 2, count: 32, results: queue.slice((current - 1) * 30, current * 30) } });
    });
    await page.route("**/homeworks/72/", route => route.fulfill({ json: {
      id: 72, title: "QA 워크북", homework_type: "regular", session: 32,
    } }));
    const scopedRequests: string[] = [];
    await page.route(/\/submissions\/submissions\/homework\/(71|72)\/\?/, route => {
      const url = new URL(route.request().url());
      const homework = Number(url.pathname.split("/").at(-2));
      const enrollment = Number(url.searchParams.get("enrollment_id"));
      scopedRequests.push(`${homework}/${enrollment}`);
      const matching = queue.filter(row => row.homework_id === homework && row.enrollment_id === enrollment);
      const results = matching.map(row => ({
        ...row, id: row.enrollment_id, student_id: row.enrollment_id + 200, status: "submitted",
        created_at: submittedAt, homework_lecture_title: row.lecture_title, teacher_accepted: false,
        media_set_fingerprint: "a".repeat(64), files: [{
          id: String(row.enrollment_id), position: 0, media_kind: "image", mime_type: "application/pdf",
          original_filename: `${row.student_name} 풀이.pdf`, status: "uploaded", file_size: 1024,
        }],
      }));
      return route.fulfill({ json: { count: results.length, results, next: null } });
    });

    const path = mobile ? "/workspace/mobile/submissions" : "/workspace/results/submissions";
    await gotoAndSettle(page, `${BASE}${path}`);
    await page.getByRole("link", { name: "확인 대기 과제 제출 32건 열기", exact: true }).click();
    const pager = page.getByRole("navigation", { name: "제출 목록 페이지" });
    await pager.getByRole("button", { name: "다음", exact: true }).click();
    await expect(page).toHaveURL(/[?&]queuePage=2(?:&|$)/);
    await expect(pager).toContainText("2 / 2");
    const list = page.getByRole("list", { name: "확인 대기 학생 제출물" });
    const math = list.getByRole("link").filter({ hasText: "QA 수학" });
    const english = list.getByRole("link").filter({ hasText: "QA 영어" });
    await expect(math).toContainText("QA 대기 학생 31");
    await expect(english).toContainText("QA 대기 학생 32");
    await expect(math).toContainText("QA 워크북");
    await expect(english).toContainText("QA 워크북");
    await math.click();

    async function expectFocused(index: number) {
      const row = queue[index];
      await expect(page).toHaveURL(new RegExp(`reviewEnrollment=${row.enrollment_id}.*queuePage=2`));
      await expect(page.getByText(`${row.student_name} 풀이.pdf`, { exact: true })).toBeVisible();
      await expect(page.getByText(`${row.lecture_title} · ${row.session_title}`, { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "미리보기", exact: true })).toHaveCount(1);
      await expect(page.getByRole("group", { name: "과제 일괄 통과" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "전체 과제 보기", exact: true })).toBeVisible();
      expect(scopedRequests).toContain(`${row.homework_id}/${row.enrollment_id}`);
    }

    await expectFocused(30);
    await page.getByRole("link", { name: "다음 대기 제출 · QA 대기 학생 32", exact: true }).click();
    await expectFocused(31);
    await expect(page.getByText("QA 대기 학생 31 풀이.pdf", { exact: true })).toHaveCount(0);
    const refreshedRow = queue[31];
    await Promise.all([
      page.waitForResponse(response => {
        const url = new URL(response.url());
        return response.ok() && url.pathname.endsWith(`/submissions/submissions/homework/${refreshedRow.homework_id}/`)
          && url.searchParams.get("enrollment_id") === String(refreshedRow.enrollment_id);
      }),
      page.reload(),
    ]);
    await expectFocused(31);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.getByRole("button", { name: mobile ? "뒤로 가기" : "과제 목록으로 돌아가기", exact: true }).click();
    await expect(page).toHaveURL(/homework=pending.*queuePage=2|queuePage=2.*homework=pending/);
    await expect(math).toBeVisible();
    await expect(english).toBeVisible();
    expect(state.mutations).toEqual([]);
  });
}

test("390px 교사는 공유 시험의 조회 차시와 저장된 수강 성적을 구분한다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page, "teacher");
  await page.route("**/api/v1/submissions/submissions/pending/**", async route => {
    const row = { id: 811, target_type: "exam", target_id: 71, target_title: "공유 시험",
      target_resolved: true, status: "done", student_name: "이수강", enrollment_id: 10,
      lecture_id: null, session_id: null, session_resolution: "ambiguous", session_origin_recorded: false,
      score_lecture_id: 21, source: "online", created_at: "2026-10-09T00:00:00Z", session_choices: [
        { lecture_id: 21, lecture_title: "수학 A", session_id: 31, session_title: "첫 차시" },
        { lecture_id: 22, lecture_title: "수학 B", session_id: 32, session_title: "둘째 차시" },
      ] };
    await route.fulfill({ json: { results: [row], count: 1, page: 1, pages: 1, page_size: 50,
      has_next: false, has_previous: false, summary: { failed: 0, real_failed: 0, discarded: 0 } } });
  });
  await page.route("**/api/v1/exams/71/", route => route.fulfill({ json: { id: 71, title: "공유 시험", session_ids: [31, 32] } }));
  await page.route("**/api/v1/lectures/sessions/32/", route => route.fulfill({ json: { id: 32, title: "둘째 차시" } }));
  let storedScore = 81;
  const writes: number[] = [];
  const resultScopes: Array<string | null> = [];
  await page.route("**/api/v1/results/admin/exams/71/results/**", route => {
    resultScopes.push(new URL(route.request().url()).searchParams.get("lecture_id"));
    return route.fulfill({ json: [
    { enrollment_id: 10, student_name: "이수강", exam_max_score: 100, final_score: storedScore, lecture_title: "수학 A", correction_session_id: 31 },
    { enrollment_id: 11, student_name: "다른학생", final_score: 72, lecture_title: "수학 B", correction_session_id: 32 },
  ] }); });
  await page.route("**/api/v1/exams/?**", route => route.fulfill({ json: { results: [{ id: 71, title: "공유 시험", max_score: 100 }] } }));
  await page.route("**/api/v1/enrollments/session-enrollments/**", route => route.fulfill({ json: { results: [
    { enrollment: 10, student_name: "이수강" }, { enrollment: 11, student_name: "다른학생" },
  ] } }));
  await page.route("**/api/v1/results/admin/sessions/31/scores/**", route => route.fulfill({ json: {
    meta: { exams: [{ exam_id: 71, title: "공유 시험", max_score: 100 }], homeworks: [] },
    rows: [{ enrollment_id: 10, student_name: "이수강", exams: [{ exam_id: 71, block: { score: storedScore, max_score: 100 } }], homeworks: [] }],
  } }));
  await page.route("**/api/v1/results/admin/sessions/31/score-draft/**", route => route.fulfill({ json: { changes: [] } }));
  await page.route("**/api/v1/results/admin/exams/71/enrollments/10/score/", route => {
    expect(route.request().method()).toBe("PATCH");
    expect(route.request().headers()["x-score-session-id"]).toBe("31");
    storedScore = route.request().postDataJSON().score;
    writes.push(storedScore);
    return route.fulfill({ json: { ok: true, saved: true, projection_ready: true } });
  });
  await gotoAndSettle(page, `${BASE}/workspace/mobile/submissions?filter=done`);
  await expect(page.getByText("응시 차시 미확인", { exact: true })).toBeVisible();
  const result = page.getByRole("button", { name: "결과", exact: true });
  await expect(result).toBeDisabled();
  await page.getByRole("combobox", { name: "열어볼 강의·차시" }).selectOption({ label: "수학 B · 둘째 차시" });
  await result.click();
  await expect(page.getByText("조회 차시 · 둘째 차시")).toBeVisible();
  expect(resultScopes).toContain("21");
  await expect(page.getByRole("heading", { name: "이수강 · 저장된 성적" })).toBeVisible();
  await expect(page.getByText("다른학생", { exact: true })).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "저장된 수강 성적 입력" }).click();
  await expect(page).toHaveURL(/\/mobile\/scores\/31\?exam=71&reviewEnrollment=10$/);
  const score = page.getByRole("textbox", { name: "이수강 합산 점수 입력" });
  await expect(score).toHaveValue("81");
  await expect(page.getByText("다른학생", { exact: true })).toHaveCount(0);
  await score.fill("85");
  await score.blur();
  await expect.poll(() => writes).toEqual([85]);
  await page.reload();
  await expect(score).toHaveValue("85");
});

for (const width of [1366, 1100, 390]) {
  test(`과제 대기목록의 파일 확인·다음 제출·부분 통과 복구 ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const state = await setup(page, "owner");
    state.submissionPending = 0;
    const submittedAt = "2026-11-25T07:24:00Z";
    const picture = await readFile(new URL("../fixtures/documents/public-resource-bars.png", import.meta.url));
    const inputs = [
      { homework: 71, enrollment: 201, name: "김서윤", lecture: "중등수학 A반", session: "4차시", title: "개념 확인", fileCount: 2 },
      { homework: 72, enrollment: 201, name: "김서윤", lecture: "중등수학 A반", session: "5차시", title: "응용 문제", fileCount: 1 },
      { homework: 73, enrollment: 202, name: "김서윤", lecture: "중등수학 B반", session: "4차시", title: "개념 확인", fileCount: 1 },
      { homework: 71, enrollment: 203, name: "이현우", lecture: "중등수학 A반", session: "4차시", title: "개념 확인", fileCount: 1 },
      { homework: 73, enrollment: 204, name: "박지민", lecture: "중등수학 B반", session: "4차시", title: "개념 확인", fileCount: 1 },
    ];
    const rows = inputs.map((input, i) => ({
      homework_id: input.homework, enrollment_id: input.enrollment, student_id: input.enrollment + 400,
      student_name: input.name, lecture_title: input.lecture, session_title: input.session, homework_title: input.title,
      submitted_at: submittedAt, file_count: input.fileCount, teacher_accepted: false, teacher_reviewed: false,
      teacher_accepted_updated_at: null, media_set_fingerprint: String(i + 1).repeat(64),
      files: Array.from({ length: input.fileCount }, (_, j) => ({
        id: String(7000 + i * 10 + j), position: j, status: "uploaded", media_kind: "image", mime_type: "image/png",
        original_filename: `${input.lecture} ${input.title} 풀이 ${j + 1}.png`, file_size: picture.length,
      })),
    }));
    state.pendingHomework = rows.length;
    const failedIndex = 2;
    const attempted: string[] = [];
    const detailReads: string[] = [];
    await page.route(/\/submissions\/submissions\/homework\/review-queue\/\?/, route => {
      const remaining = rows.filter(r => !r.teacher_accepted);
      return route.fulfill({ json: { count: remaining.length, page: 1, pages: 1, results: remaining } });
    });
    await page.route(/\/homeworks\/(71|72|73)\/$/, route => {
      const id = Number(new URL(route.request().url()).pathname.split("/").at(-2));
      return route.fulfill({ json: { id, title: rows.find(r => r.homework_id === id)!.homework_title, homework_type: "regular", session: id - 40 } });
    });
    await page.route(/\/submissions\/submissions\/homework\/(71|72|73)\/\?/, route => {
      const url = new URL(route.request().url());
      const id = Number(url.pathname.split("/").at(-2));
      const enrollment = Number(url.searchParams.get("enrollment_id"));
      detailReads.push(`${id}/${enrollment}`);
      const results = rows.filter(r => r.homework_id === id && r.enrollment_id === enrollment).map(r => ({
        ...r, id: r.student_id, homework_lecture_title: r.lecture_title, status: "submitted", created_at: submittedAt,
      }));
      return route.fulfill({ json: { count: results.length, results, next: null } });
    });
    await page.route(/\/homework\/(71|72|73)\/media\/\d+\/preview\//, route =>
      route.fulfill({ json: { url: `data:image/png;base64,${picture.toString("base64")}`, media_kind: "image", expires_in: 600 } }));
    await page.route(/\/homework\/(71|72|73)\/acceptance\//, route => {
      const id = Number(new URL(route.request().url()).pathname.split("/").at(-3));
      const body = route.request().postDataJSON();
      const row = rows.find(r => r.homework_id === id && r.enrollment_id === body.enrollment_id)!;
      const key = `${id}/${row.enrollment_id}`;
      expect(body).toMatchObject({ accepted: true, expected_media_set_fingerprint: row.media_set_fingerprint });
      attempted.push(key);
      if (row === rows[failedIndex] && attempted.filter(k => k === key).length === 1) {
        row.media_set_fingerprint = "b".repeat(64);
        return route.fulfill({ status: 409, json: { detail: "제출 파일이 변경되었습니다." } });
      }
      row.teacher_accepted = true;
      state.pendingHomework = rows.filter(entry => !entry.teacher_accepted).length;
      return route.fulfill({ json: { teacher_accepted: true } });
    });
    const path = "/workspace/results/submissions?homework=pending";
    const list = page.getByRole("list", { name: "확인 대기 학생 제출물" });
    const baseline = process.env.E2E_HOMEWORK_QUEUE_BASELINE_URL;
    if (baseline) {
      expect(new URL(baseline).hostname).toBe("127.0.0.1");
      await gotoAndSettle(page, `${baseline}${path}`);
      await expect(list.getByRole("link")).toHaveCount(rows.length);
      await page.screenshot({ path: testInfo.outputPath(`queue-before-${width}.png`), animations: "disabled" });
    }
    await gotoAndSettle(page, `${BASE}${path}`);
    await expect(list.getByRole("link")).toHaveCount(rows.length);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`queue-after-${width}.png`), animations: "disabled" });

    function checkbox(i: number) {
      const r = rows[i];
      return list.getByRole("checkbox", { name: `${r.student_name} · ${r.lecture_title} · ${r.session_title} · ${r.homework_title} 선택`, exact: true });
    }
    const first = list.getByRole("listitem").filter({ has: page.getByRole("checkbox", { name: "김서윤 · 중등수학 A반 · 4차시 · 개념 확인 선택", exact: true }) });
    await first.getByRole("button", { name: "김서윤 제출 파일 2개 미리보기" }).click();
    await expect(first.getByRole("button", { name: "미리보기", exact: true })).toHaveCount(2);
    const photo = first.getByRole("img", { name: "1번 제출 사진" });
    await expect.poll(() => photo.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await first.getByRole("button", { name: "미리보기", exact: true }).nth(1).click();
    const modal = page.getByRole("dialog");
    await expect(modal).toContainText(rows[0].files[1].original_filename);
    await expect(modal).toContainText("김서윤 · 중등수학 A반 · 4차시 · 개념 확인");
    const fullImage = modal.getByRole("img", { name: `${rows[0].files[1].original_filename} 과제 제출 미리보기` });
    await expect.poll(() => fullImage.evaluate(el => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await modal.getByRole("button", { name: "닫기", exact: true }).last().click();
    await first.getByRole("link").click();
    await expect(page.getByText(rows[0].files[1].original_filename, { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "다음 대기 제출 · 김서윤", exact: true }).click();
    await expect(page).toHaveURL(/homework=72.*reviewEnrollment=201/);
    await expect(page.getByText(rows[1].files[0].original_filename, { exact: true })).toBeVisible();
    expect(detailReads).toContain("71/201");
    expect(detailReads).toContain("72/201");
    await page.getByRole("button", { name: "과제 목록으로 돌아가기", exact: true }).click();

    await page.getByRole("checkbox", { name: "이 페이지 전체 선택" }).check();
    const accept = page.getByRole("button", { name: "선택 5건 통과", exact: true });
    await expect(accept).toBeEnabled();
    for (let i = 0; i < rows.length; ++i) await expect(checkbox(i)).toBeChecked();
    await accept.click();
    await page.getByRole("button", { name: "5건 통과 처리", exact: true }).click();
    await expect(page.getByText("통과 4건 · 저장 실패 1건", { exact: true })).toBeVisible();
    await expect(list.getByRole("link")).toHaveCount(1);
    await expect(checkbox(failedIndex)).not.toBeChecked();
    await page.reload();
    await expect(list.getByRole("link")).toHaveCount(1);
    await checkbox(failedIndex).check();
    await page.getByRole("button", { name: "선택 1건 통과", exact: true }).click();
    await page.getByRole("button", { name: "1건 통과 처리", exact: true }).click();
    await expect(page.getByText("확인 대기 과제가 없습니다", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText("확인 대기 과제가 없습니다", { exact: true })).toBeVisible();
    expect(attempted.sort()).toEqual(["71/201", "71/203", "72/201", "73/202", "73/202", "73/204"]);
    expect(state.mutations).toEqual([]);
  });
}

test("파일 조회 중 다음 제출을 선택하고 해제한 행은 응답 뒤에도 통과하지 않는다", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  const state = await setup(page, "owner");
  state.pendingHomework = 2;
  const started: number[] = [];
  const saved: number[] = [];
  let allowResponse!: () => void;
  const interactionComplete = new Promise<void>(resolve => { allowResponse = resolve; });
  let releaseFirst!: () => void;
  const firstResponse = new Promise<void>(resolve => { releaseFirst = resolve; });
  await page.route(/\/submissions\/submissions\/homework\/(71|72)\/\?/, async route => {
    const id = Number(new URL(route.request().url()).searchParams.get("enrollment_id"));
    started.push(id);
    await Promise.all([interactionComplete, new Promise(resolve => setTimeout(resolve, 300))]);
    if (id === 10) await firstResponse;
    return route.fulfill({ json: { count: 1, next: null, results: [{
      id, enrollment_id: id, student_id: id, student_name: `학생 ${id}`, status: "submitted",
      teacher_accepted: false, teacher_accepted_updated_at: null, media_set_fingerprint: "a".repeat(64),
      files: [0, 1].map(position => ({ id: String(id * 10 + position), position, media_kind: "image",
        mime_type: "image/png", status: "uploaded", original_filename: `풀이 ${position + 1}.png` })),
    }] } });
  });
  await page.route(/\/submissions\/submissions\/homework\/(71|72)\/acceptance\//, route => {
    const body = route.request().postDataJSON();
    expect(new URL(route.request().url()).pathname).toMatch(/\/homework\/72\/acceptance\/$/);
    expect(body).toMatchObject({ enrollment_id: 11, accepted: true, expected_media_set_fingerprint: "a".repeat(64) });
    saved.push(body.enrollment_id);
    return route.fulfill({ json: { teacher_accepted: true } });
  });
  await gotoAndSettle(page, `${BASE}/workspace/results/submissions?homework=pending`);
  const list = page.getByRole("list", { name: "확인 대기 학생 제출물" });
  const first = list.getByRole("checkbox", { name: /QA 제출 학생 1/ });
  const second = list.getByRole("checkbox", { name: /QA 제출 학생 2/ });
  const response = (id: number) => page.waitForResponse(r => r.ok()
    && new URL(r.url()).pathname.endsWith(`/homework/${id === 10 ? 71 : 72}/`)
    && new URL(r.url()).searchParams.get("enrollment_id") === String(id));
  try {
    await first.check();
    await expect.poll(() => started).toContain(10);
    await expect(second).toBeEnabled();
    await second.check();
    await expect.poll(() => started).toContain(11);
    await expect(page.getByRole("button", { name: "파일 확인 중…" })).toBeDisabled();
    await first.uncheck();
    await expect(first).not.toBeChecked();
    await expect(second).toBeChecked();
    await Promise.all([response(11), Promise.resolve().then(allowResponse)]);
    await Promise.all([response(10), Promise.resolve().then(releaseFirst)]);
  } finally {
    allowResponse();
    releaseFirst();
  }
  const accept = page.getByRole("button", { name: "선택 1건 통과", exact: true });
  await expect(accept).toBeEnabled();
  await expect(first).not.toBeChecked();
  await accept.click();
  await page.getByRole("button", { name: "1건 통과 처리", exact: true }).click();
  await expect(page.getByText("통과 1건", { exact: true })).toBeVisible();
  expect(saved).toEqual([11]);
  expect(state.mutations).toEqual([]);
});

for (const { mobile, recorded } of [
  { mobile: false, recorded: false }, { mobile: true, recorded: false },
  { mobile: false, recorded: true }, { mobile: true, recorded: true },
]) {
  test(`철회된 차시의 저장된 성적을 읽고 다시 시도한다 ${mobile ? "390px" : "desktop"} ${recorded ? "B1 기록" : "차시 미확인"}`, async ({ page }) => {
    await page.setViewportSize({ width: mobile ? 390 : 1366, height: 900 });
    await setup(page, mobile ? "teacher" : "owner");
    const row = { id: 812, target_type: "exam", target_id: 71, target_title: "과거 공유 시험",
      target_resolved: true, status: "done", student_name: "이수강", enrollment_id: 10,
      lecture_id: recorded ? 22 : null, lecture_title: recorded ? "기록 강의 B" : "",
      session_id: recorded ? 32 : null, session_title: recorded ? "철회된 B1" : "", score_lecture_id: recorded ? 22 : 21, session_history_only: true,
      session_choices: [], session_origin_recorded: recorded, source: "online", created_at: "2026-10-09T00:00:00Z" };
    await page.route("**/api/v1/submissions/submissions/pending/**", route => route.fulfill({ json: {
      results: [row], count: 1, pages: 1, page: 1, page_size: 50, has_next: false, has_previous: false,
      summary: { failed: 0, real_failed: 0, discarded: 0 },
    } }));
    const requests: string[] = [];
    await page.route("**/api/v1/submissions/submissions/exams/71/**", route => {
      const url = new URL(route.request().url());
      requests.push(route.request().method() + " " + url.pathname + url.search);
      const n = requests.length;
      return route.fulfill({ json: [{ id: n === 1 ? 850 : 812, enrollment_id: n === 2 ? 11 : 10,
        status: "done", score: n <= 2 ? 99 : n === 3 ? 0 : null }] });
    });
    const path = mobile ? "/workspace/mobile/submissions" : "/workspace/results/submissions";
    await gotoAndSettle(page, BASE + path + "?filter=done");
    if (recorded) {
      const card = page.getByTestId("submission-inbox-812");
      await expect(card).toContainText("철회된 B1");
      await expect(card.getByText("응시 차시 미확인")).toHaveCount(0);
      await expect(card.getByRole("button", { name: /^(결과 보기|결과|폐기|학생 지정|답안 검토·복구)$/ })).toHaveCount(0);
      await expect(card.getByText("원본 시험 없음")).toHaveCount(0);
    } else {
      await expect(page.getByText("응시 차시 미확인", { exact: true })).toBeVisible();
    }
    await expect(page.getByText("현재 조회 가능한 차시 없음", { exact: true })).toBeVisible();
    const open = page.getByRole("button", { name: "저장된 성적 보기" });
    await open.click();
    const dialog = page.getByRole("dialog", { name: "저장된 성적", exact: true });
    await expect(dialog.getByRole("alert")).toContainText("저장된 성적을 불러오지 못했습니다");
    await dialog.getByRole("button", { name: "다시 시도" }).click();
    await expect.poll(() => requests.length).toBe(2);
    await expect(dialog.getByRole("alert")).toBeVisible();
    await dialog.getByRole("button", { name: "다시 시도" }).click();
    await expect(dialog).toContainText("이 제출의 저장 점수: 0점");
    await expect(dialog).toContainText("과거 공유 시험 · 이수강");
    await expect(dialog.getByRole("spinbutton")).toHaveCount(0);
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await dialog.getByRole("button", { name: "닫기", exact: true }).last().click();
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeVisible();
    if (!mobile) {
      await page.route("**/results/admin/landing-stats/**", route => route.fulfill({ json: {
        recent_done_top: [row], pending_top: [], active_exams: 1, active_lectures: 1,
      } }));
      await gotoAndSettle(page, BASE + "/workspace/results");
      await expect(page.getByRole("heading", { name: "최근 채점 완료" })).toBeVisible();
      if (recorded) {
        await expect(page.getByText("기록 강의 B · 철회된 B1", { exact: true })).toBeVisible();
        await expect(page.getByText("응시 차시 미확인", { exact: true })).toHaveCount(0);
      }
    }
    await open.click();
    await expect(dialog).toContainText("이 제출에 저장된 점수가 없습니다.");
    expect(requests).toEqual(Array(4).fill("GET /api/v1/submissions/submissions/exams/71/?focus_id=812"));
  });
}
