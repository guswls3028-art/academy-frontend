import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures/strictTest";
import { installTenantOneInitScript } from "../helpers/localAuthApiStubs";
import { gotoAndSettle } from "../helpers/wait";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:5174").replace(/\/+$/, "");
const date = "2027-01-12";
test.use({ serviceWorkers: "block", timezoneId: "Asia/Seoul" });
test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(BASE), "Local synthetic API only");

async function setup(page: Page) {
  await installTenantOneInitScript(page);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = `${encode({ alg: "none" })}.${encode({ exp: 2_000_000_000, tenant_code: "hakwonplus", user_id: 12 })}.sig`;
  await page.addInitScript((jwt) => {
    localStorage.setItem("access", jwt);
    localStorage.setItem("refresh", jwt);
  }, token);
  const state = {
    attempts: [] as Record<string, unknown>[], external: [] as string[], created: false,
    blocked: false, conflict: false, loseResponse: false,
  };
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/v1/, "");
    const json = (body: unknown, status = 200) => route.fulfill({ json: body, status });
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/core/program/") return json({ tenantCode: "hakwonplus", display_name: "합성 학원",
      is_active: true, ui_config: {}, feature_flags: {} });
    if (path === "/core/me/") return json({ id: 12, name: "예약 담당자", username: "schedule_admin", is_staff: true,
      tenantRole: "admin", must_change_password: false, first_login_guide_required: false });
    if (path === "/core/subscription/") return json({ plan: "all", subscription_status: "active", is_subscription_active: true, days_remaining: 30 });
    if (path === "/clinic/settings/") return json({ colors: [], auto_approve_booking: true, booking_mode: "fixed_slot",
      booking_interval_minutes: 60, booking_max_stay_minutes: 240 });
    if (path === "/clinic/sessions/") return json(state.created ? [{
      id: 32, title: "합성 회차", date, start_time: "16:00:00", duration_minutes: 60, location: "301호",
      max_participants: 8, booked_count: 0, participant_count: 0, allow_multi_slot_booking: false,
    }] : []);
    if (path === "/clinic/participants/") return json([]);
    if (path === "/clinic/schedule-commands/preview/") {
      const { command } = req.postDataJSON();
      const operation = command.includes("생성") ? "create" : command.includes("삭제") ? "delete"
        : command.includes("조회") ? "inspect" : "move";
      const items = operation === "create" ? [date, "2027-01-14"] : [date];
      return json({
        operation, proof: state.blocked || operation === "inspect" ? null : "reviewed-state", valid_seconds: 600,
        rows: items.map((day) => ({
          date: day, title: operation === "create" ? "" : "수학 클리닉", location: "301호", capacity: 8,
          booking_mode: "fixed_slot", notification_teacher: "합성 담당자",
          before: operation === "create" ? null : { start: `${day}T15:00`, end: `${day}T16:00` },
          after: ["move", "create"].includes(operation) ? { start: `${day}T16:00`, end: `${day}T17:00` } : null,
          participants: operation === "inspect" ? [{ name: "예약한 학생", status: "booked" }] : [],
          blocked: state.blocked ? ["등록된 예약 안내 이력이 있습니다."] : [],
        })),
      });
    }
    if (path === "/clinic/schedule-commands/confirm/") {
      const data = req.postDataJSON();
      state.attempts.push(data);
      if (state.conflict) return json({ detail: "일정이 변경되었습니다. 미리보기를 다시 확인해 주세요." }, 409);
      const replayed = state.created;
      if (data.confirm_operation === "create") state.created = true;
      if (state.loseResponse) {
        state.loseResponse = false;
        return json({ detail: "일시적 오류" }, 504);
      }
      return json({ operation: data.confirm_operation, count: data.confirm_count, replayed, first_date: date });
    }
    if (req.method() === "POST" && /teacher-drafts|messaging|clinic\/sessions/.test(path)) state.external.push(path);
    return json({ count: 0, next: null, results: [] });
  });
  await gotoAndSettle(page, `${BASE}/workspace/clinic/schedule?date=${date}`);
  await page.getByRole("button", { name: "문장으로 일정 관리 Beta" }).click();
  return state;
}

for (const width of [1366, 1100, 390]) {
  test(`클리닉 일정 문장 ${width}px · 검토와 충돌, 결과 유실 복구`, async ({ page }) => {
    await page.setViewportSize({ width, height: 890 });
    const state = await setup(page);
    const dialog = page.getByRole("dialog");
    const preview = async (label: string) => {
      await dialog.getByRole("button", { name: `${label} 예시` }).click();
      await dialog.getByRole("button", { name: "일정 미리보기" }).click();
      await expect(dialog.getByRole("region", { name: "일정 검토 결과" })).toBeVisible();
    };
    await preview("조회");
    await expect(dialog.getByText(/예약한 학생 · 예약/)).toBeVisible();
    await expect(dialog.getByText(/예약 알림 담당 · 합성 담당자/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: /확정/ })).toHaveCount(0);
    state.blocked = true;
    await preview("삭제");
    await expect(dialog.getByText(/등록된 예약 안내/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: /삭제 확정/ })).toHaveCount(0);
    state.blocked = false;
    await preview("삭제");
    await expect(dialog.getByRole("button", { name: "1회차 삭제 확정" })).toBeDisabled();
    await dialog.getByLabel("일정 문장").fill("내일 전체 조회");
    await expect(dialog.getByRole("button", { name: /삭제 확정/ })).toHaveCount(0);
    await preview("이동");
    await expect(dialog.getByText("변경 전 15:00–16:00")).toBeVisible();
    await expect(dialog.getByText("변경 후 16:00–17:00")).toBeVisible();
    await dialog.getByRole("checkbox").check();
    expect(state.attempts).toHaveLength(0);
    state.conflict = true;
    await dialog.getByRole("button", { name: "1회차 이동 확정" }).click();
    await expect(dialog.getByRole("alert")).toContainText("변경되었습니다");
    await expect(dialog.getByRole("checkbox")).toHaveCount(0);
    state.conflict = false;
    state.loseResponse = true;
    await preview("생성");
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "2회차 생성 확정" }).click();
    await expect(dialog.getByRole("alert")).toContainText("다시 확인");
    await dialog.getByRole("button", { name: "같은 요청 다시 확인" }).click();
    await expect(dialog).toHaveCount(0);
    expect(state.attempts[2]).toEqual(state.attempts[1]);
    expect(state.attempts[1]).toMatchObject({ confirm_count: 2, confirm_operation: "create", proof: "reviewed-state" });
    await expect(page.getByRole("heading", { name: "합성 회차" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "합성 회차" })).toBeVisible();
    expect(state.external).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
  });
}
