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

/** A student finishing an assignment must never turn the reminder into an unrestricted request. */
export async function verifySelectiveReminder(page: Page, target: string) {
  const launch = page.getByRole("button", { name: "학생 앱 알림 예약", exact: true });
  const dialog = page.getByRole("dialog").filter({ hasText: "학생 앱 알림 예약" });
  await page.clock.install();
  let reads = 0;
  const candidates = ["가람", "나래", "다정", "라온", "마루"].map((student_name, index) =>
    ({ student_name, student_id: index + 11 }));
  const writes: number[][] = [];
  const prefix = "/api/v1/teacher-app/push/" + target;
  const match = (url: URL) => url.pathname.startsWith(prefix);
  let stored: Record<string, unknown> = {
    id: null, state: "none", send_at: null, accepted: 0, failed: 0, selected_student_ids: null, selected_count: null,
  };
  await page.route(match, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (request.method() === "GET" && url.searchParams.get("preview") === "1") reads++;
    if (request.method() === "GET") return route.fulfill({ json: {
      ...stored, ...(url.searchParams.get("preview") === "1" ? { candidates } : {}),
    } });
    expect(url.pathname).toBe(prefix + "selection/");
    expect(request.method()).toBe("PUT");
    const body = request.postDataJSON();
    writes.push(body.selected_student_ids);
    if (writes.length === 1) {
      candidates.pop();
      return route.fulfill({ status: 409, json: { detail: "한 학생이 방금 제출했습니다." } });
    }
    stored = { ...stored, id: 300 + writes.length, state: "scheduled", send_at: body.send_at,
      selected_count: body.selected_student_ids.length, selected_student_ids: body.selected_student_ids };
    return route.fulfill({ json: stored });
  });

  await launch.click();
  const time = (new Date().getUTCFullYear() + 1) + "-03-02T00:30";
  const when = dialog.getByLabel("발송 일시 (한국 시간)");
  await when.fill(time);
  await dialog.getByRole("button", { name: "학생 직접 선택" }).click();
  await dialog.getByRole("button", { name: "검색 결과 5명 선택" }).click();
  const auto = dialog.getByRole("checkbox", { name: "미제출 명단 1분마다 확인" });
  await auto.check();
  const missing = candidates.pop()!;
  await page.clock.fastForward(61_000);
  await expect(dialog).toContainText("선택한 학생 중 1명은 더 이상 대상이 아닙니다.");
  await expect(dialog).toContainText("선택한 학생 5명");
  await expect(when).toHaveValue(time);
  candidates.push(missing);
  await page.clock.fastForward(61_000);
  await expect(dialog.getByRole("checkbox", { name: "마루" })).toBeChecked();
  expect(reads).toBe(3);
  await auto.uncheck();
  await page.clock.fastForward(61_000);
  expect(reads).toBe(3);
  expect(writes).toEqual([]);
  const save = dialog.getByRole("button", { name: "예약 저장" });
  await save.click();
  await expect(dialog.getByRole("alert")).toContainText("예약 상태가 바뀌었습니다.");
  await expect(save).toBeDisabled();
  await dialog.getByRole("button", { name: "최신 상태 확인" }).click();
  await dialog.getByRole("button", { name: "대상에서 빠진 학생 제외" }).click();
  await expect(when).toHaveValue(time);
  await expect(dialog).toContainText("선택한 학생 4명");
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await save.click();
  await expect(dialog).toContainText("예약을 저장했습니다.");
  await dialog.getByRole("button", { name: "닫기", exact: true }).click();
  await launch.click();
  await expect(dialog).toContainText("예약 당시 선택 4명");
  await dialog.getByRole("button", { name: "선택 명단 확인" }).click();
  await dialog.getByRole("checkbox", { name: "다정" }).uncheck();
  await dialog.getByRole("button", { name: "예약 변경" }).click();
  await expect(dialog).toContainText("예약 당시 선택 3명");
  expect(writes).toEqual([[11, 12, 13, 14, 15], [11, 12, 13, 14], [11, 12, 14]]);
  await dialog.getByRole("button", { name: "닫기", exact: true }).click();
  await page.unroute(match);
}
