import { expect, test } from "../fixtures/strictTest";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const jwt = () => `e30.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.sig`;

test.skip(!/^http:\/\/(127\.0\.0\.1|localhost)/.test(BASE), "local route mock only");
test.use({ serviceWorkers: "block" });

for (const scenario of ["즉시 완료", "접수 복구", "확정 응답 유실", "검증 오류"]) {
test(`선생님이 사진 실행표를 390px에서 확인하고 ONLINE 영상 권한을 확정한다 · ${scenario}`, async ({ page }) => {
  const replay = scenario === "접수 복구";
  const lost = scenario === "확정 응답 유실";
  const invalid = scenario === "검증 오류";
  const savedIds = () => page.evaluate(() => Object.keys(sessionStorage)
    .filter((key) => key.startsWith("teacher:assistant:"))
    .map((key) => sessionStorage.getItem(key)));
  let statusReads = 0;
  let offline = replay;
  let receipt: Record<string, unknown> | undefined;
  const executionId = "00000000-0000-0000-0000-000000000001";
  const analyzeBodies: string[] = [];
  const confirmBodies: Array<Record<string, unknown>> = [];
  // A click can finish before the asynchronous confirm request reaches the mock.
  let releaseConfirmRequest!: () => void;
  const confirmRequestGate = new Promise<void>((resolve) => { releaseConfirmRequest = resolve; });
  const analyticsEvents: Array<Record<string, unknown>> = [];
  let analyzeCount = 0;
  await page.setViewportSize({ width: 390, height: 844 });
  await installTenantOneInitScript(page);
  await page.addInitScript((token) => { localStorage.setItem("access", token); localStorage.setItem("refresh", token); }, jwt());
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url()); const path = url.pathname.replace(/^\/api\/v1/, "");
    const json = (body: unknown) => route.fulfill({ json: body });
    if (path === "/core/program/") return json({ tenantCode: "hakwonplus", display_name: "테스트 학원", feature_flags: { product_usage_analytics_enabled: true }, is_active: true });
    if (path === "/core/me/") return json({ id: 7, username: "teacher", name: "담당교사", is_staff: true, tenantRole: "teacher", must_change_password: false });
    if (path === "/core/product-analytics/events/batch/" && route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { events?: Array<Record<string, unknown>> };
      analyticsEvents.push(...(body.events ?? []));
      return route.fulfill({ status: 202, json: { accepted: body.events?.length ?? 0 } });
    }
    if (path === "/teacher-app/ops-assistant/analyze/") {
      analyzeBodies.push(route.request().postData() || "");
      analyzeCount += 1;
      const isNew = analyzeCount === 3;
      const restore = analyzeCount === 2;
      return json({ execution_id: scenario === "즉시 완료" ? undefined : executionId, proposal_token: `signed-preview-${analyzeCount}`, privacy: "원본 사진은 저장하지 않았습니다.", lecture_options: [{ id: 31, title: "해솔고1 과학반" }], rows: [{ row_id: "synthetic-row", name: "가온별", student_phone: isNew ? "" : "01033334444", parent_phone: "01011112222", initial_password_required: isNew, school: "해솔고", school_type: "HIGH", grade: "1", selected_lecture_id: 31, session_order: 1, remove_enrollment_id: null, actions: { register_student: true, enroll_lecture: true, open_video: true, send_account_notice: true, correct_enrollment: false }, student_match: { status: isNew ? "new" : restore ? "restore" : "existing", id: isNew ? null : 81, basis: isNew ? ["no_existing_match"] : restore ? ["name", "phone"] : ["name", "parent_phone", "school"] }, profile_changes: isNew ? [] : ["student.phone", "student.ps_number", "user.phone"], attendance_target: "ONLINE", correction_options: [], issues: [], can_confirm: true }] });
    }
    if (path === "/teacher-app/ops-assistant/confirm/") { await confirmRequestGate; confirmBodies.push(route.request().postDataJSON() as Record<string, unknown>); receipt = { execution_id: executionId, idempotent_replay: false, provider_receipt_note: "공급사 접수와 카카오 열람은 다릅니다.", rows: [{ row_id: "synthetic-row", student_login_id: "AUTO-2026", account_creation: "created", profile_link: { state: "unchanged" }, enrollment: { correct_active_count: 1, wrong_active_removed: false }, attendance: { status: "ONLINE" }, video_access: [{ access_mode: "PROCTORED_CLASS", monitoring: true }], account_notice: { state: "provider_received", provider_evidence: { accepted_count: 2, expected_count: 2 } }, real_playback_canary: { state: "not_run", reason: "separate_safe_boundary_required" } }] };
      if (invalid) return route.fulfill({ status: 400, json: { proposal_token: ["확인 정보가 만료되었습니다."] } });
      if (lost) return route.fulfill({ status: 503, json: {} });
      if (!replay) return json(receipt);
      return route.fulfill({ status: 202, json: { execution_id: executionId, status: "processing", idempotent_replay: true } });
    }
    if (path === `/teacher-app/ops-assistant/executions/${executionId}/`) {
      statusReads++;
      if (lost && statusReads === 1) return route.fulfill({ status: 404, json: {} });
      if (replay && statusReads === 1) return json({ status: "processing", rows: [] });
      if (offline) return route.fulfill({ status: 503, json: {} });
      return json({ ...receipt, status: "succeeded" });
    }
    return json({ count: 0, results: [] });
  });
  await page.goto(`${BASE}/workspace/mobile/assistant`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "학생 업무 도우미" })).toBeVisible();
  await expect.poll(() => analyticsEvents.find((event) => event.event_type === "screen_view"), { timeout: 8_000 }).toMatchObject({
    event_type: "screen_view",
    feature_id: "students.directory",
    screen_id: "teacher.students.assistant",
    surface: "teacher",
    route_template: "/workspace/mobile/assistant",
    synthetic: false,
  });
  const screenView = analyticsEvents.find((event) => event.event_type === "screen_view");
  expect(screenView).not.toHaveProperty("user_id");
  expect(screenView).not.toHaveProperty("username");
  expect(screenView).not.toHaveProperty("tenant_id");
  await page.locator('input[type="file"]').setInputFiles({ name: "student.png", mimeType: "image/png", buffer: Buffer.from("synthetic-image") });
  await page.getByPlaceholder(/숙명에 등록/).fill("신규 여부 먼저 확인하고 영상 열어줘");
  await page.getByRole("button", { name: "실행표 만들기" }).click();
  await expect(page.getByText("기존 학생 · 이름 · 학부모 전화 · 학교")).toBeVisible();
  await expect(page.getByText("온라인 출석 · 모니터링")).toBeVisible();
  expect(analyzeBodies[0]).not.toContain("previous_proposal_token");
  await page.getByPlaceholder(/숙명에 등록/).fill("새 사진을 독립적으로 확인해줘");
  await expect(page.getByRole("button", { name: "1명 확정하고 실행" })).toHaveCount(0);
  await page.getByRole("button", { name: "실행표 만들기" }).click();
  await expect.poll(() => analyzeBodies.length).toBe(2);
  expect(analyzeBodies[1]).not.toContain("previous_proposal_token");
  await expect(page.getByText("퇴원 학생 복구 예정 · 이름 · 전화번호")).toBeVisible();
  await expect(page.getByText("신규 생성", { exact: true })).toHaveCount(0);
  await page.getByPlaceholder(/숙명에 등록/).fill("이 친구도 영상 열어줘");
  await page.getByRole("button", { name: "실행표 만들기" }).click();
  await expect.poll(() => analyzeBodies.length).toBe(3);
  expect(analyzeBodies[2]).toContain("previous_proposal_token");
  expect(analyzeBodies[2]).toContain("signed-preview-2");
  await expect(page.getByText("비밀번호 방식은 확정 마지막 확인창에서 선택합니다.")).toBeVisible();
  await page.getByRole("button", { name: "1명 확정하고 실행" }).click();
  const confirmation = page.getByRole("alertdialog", { name: "학생 계정 최종 확인" });
  await expect(confirmation.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(confirmation.getByRole("group", { name: "학생 초기 비밀번호", exact: true }).getByRole("radio", { name: "전화번호 뒤 4자리", exact: true })).toBeDisabled();
  await confirmation.getByRole("group", { name: "학생 초기 비밀번호", exact: true }).getByRole("radio", { name: "직접 입력", exact: true }).check();
  await confirmation.getByLabel("학생 직접 입력 비밀번호", { exact: true }).fill("teacher-choice-0982");
  await confirmation.getByRole("group", { name: "학부모 초기 비밀번호", exact: true }).getByRole("radio", { name: "전화번호 뒤 4자리", exact: true }).check();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await confirmation.getByRole("button", { name: "확정하고 실행", exact: true }).click();
  await expect(page.getByRole("button", { name: "다시 잠그고 확인 중…" })).toBeDisabled();
  await expect(page.getByPlaceholder(/숙명에 등록/)).toBeDisabled();
  await expect(page.locator('input[type="file"]')).toBeDisabled();
  if (scenario !== "즉시 완료") expect(await savedIds()).toEqual([executionId]);
  releaseConfirmRequest();
  await expect.poll(() => confirmBodies.length).toBe(1);
  expect((confirmBodies[0].rows as Array<Record<string, unknown>>)[0].initial_password).toBe("teacher-choice-0982");
  expect((confirmBodies[0].rows as Array<Record<string, unknown>>)[0].student_phone).toBe("");
  if (invalid) {
    await expect(page.getByText("확인 정보가 만료되었습니다.")).toBeVisible();
    expect(await savedIds()).toEqual([]);
    await expect(page.getByRole("button", { name: "실행표 만들기" })).toBeEnabled();
    expect(statusReads).toBe(0);
    return;
  }
  if (lost) {
    await expect(page.getByText("실행 결과 확인 중")).toBeVisible();
    await expect(page.getByRole("button", { name: "1명 확정하고 실행" })).toHaveCount(0);
  }
  if (replay) {
    await expect(page.getByText("실행 결과 확인 중")).toBeVisible();
    await expect(page.getByText("요청을 실행했습니다")).toHaveCount(0);
    const retry = page.getByRole("button", { name: "기존 결과 다시 확인" });
    await expect(retry).toBeVisible({ timeout: 15000 });
    offline = false;
    await retry.click();
  }
  await expect(page.getByText("AUTO-2026", { exact: true })).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByText("AUTO-2026", { exact: true })).toBeVisible({ timeout: 30000 });
  expect(confirmBodies).toHaveLength(1);
  expect(statusReads).toBeGreaterThanOrEqual(replay ? 4 : lost ? 3 : 1);
  await expect(page.getByText("신규 계정 생성")).toBeVisible();
  await expect(page.getByText("온라인 출석 · 영상 수업 모니터링 적용")).toBeVisible();
  await expect(page.getByText("알림톡 공급사 접수 2/2")).toBeVisible();
  await expect(page.getByText("이번 실행에서 미검증")).toBeVisible();
  await page.setViewportSize({ width: 1100, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1366, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
}
