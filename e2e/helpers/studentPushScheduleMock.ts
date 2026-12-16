import { expect, type Page } from "../fixtures/strictTest";

/** Verify the staff-only schedule against the exact server target, including conflict-free readback. */
export async function verifyStudentPushSchedule(page: Page, target: string, title: string, audience: RegExp) {
  const launch = page.getByRole("button", { name: "학생 앱 알림 예약", exact: true });
  await expect(launch).toBeVisible({ timeout: 30_000 });
  const year = new Date().getUTCFullYear() + 1;
  const instant = year + "-03-01T15:30:00.000Z";
  const localTime = year + "-03-02T00:30";
  const calls: string[] = [];
  let stored = { id: null as number | null, state: "none", send_at: null as string | null, accepted: 0, failed: 0 };
  const schedule = (url: URL) => /^\/api\/v1\/teacher-app\/push\/(school-report|survey|exam|homework)\//.test(url.pathname);
  await page.route(schedule, async route => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    const url = new URL(request.url());
    expect(url.pathname + url.search).toBe("/api/v1/teacher-app/push/" + target);
    calls.push(request.method());
    if (calls.length === 1) return route.fulfill({ status: 403, json: { detail: "예약 권한을 확인해 주세요." } });
    if (request.method() === "PUT") {
      const cancel = stored.state === "scheduled";
      const sendAt = cancel ? null : instant;
      expect(request.postDataJSON()).toEqual({ send_at: sendAt, expected_id: stored.id, expected_state: stored.state });
      stored = { ...stored, id: 301, state: cancel ? "cancelled" : "scheduled", send_at: sendAt };
    }
    return route.fulfill({ json: stored });
  });

  await launch.click();
  const dialog = page.getByRole("dialog").filter({ hasText: "학생 앱 알림 예약" });
  await expect(dialog).toContainText(title);
  await expect(dialog).toContainText(audience);
  await expect(dialog.getByRole("alert")).toContainText("예약 권한");
  const save = dialog.getByRole("button", { name: "예약 저장" });
  await expect(save).toHaveCount(0);
  await dialog.getByRole("button", { name: "최신 상태 확인" }).click();
  const field = dialog.getByLabel("발송 일시 (한국 시간)");
  await expect(field).toHaveValue("");
  await field.fill(localTime);
  await save.click();
  await expect(dialog).toContainText("예약을 저장했습니다.");
  await dialog.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(dialog).toBeHidden();
  await launch.click();
  await expect(field).toHaveValue(localTime);
  await expect(dialog).toContainText("03-02 00:30");
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const cancel = dialog.getByRole("button", { name: "예약 취소" });
  await expect(cancel).toBeInViewport();
  await cancel.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "취소 확정" }).click();
  await expect(dialog).toContainText("예약 취소됨");
  await expect(field).toHaveValue("");
  await dialog.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(calls).toEqual(["GET", "GET", "PUT", "GET", "GET", "PUT", "GET"]);
  await page.unroute(schedule);
}
