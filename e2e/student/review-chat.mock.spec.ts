import { expect, test, type Page } from "../fixtures/strictTest";
import { createLocalJwt } from "../helpers/localAuthApiStubs";
import { installPreviewOrigin } from "../helpers/jeongseongwonPreviewOrigin";

const base = process.env.E2E_BASE_URL ?? "http://127.0.0.1:5173";
type Role = "teacher" | "student";
type Stored = { id: number; body: string; sender_role: Role; sender_name: string; created_at: string };
const name = { teacher: "QA 강사", student: "QA 학생" };

function syntheticChat(tenant: string) {
  const rooms = new Set(["lecture-7"]);
  const streams = new Map<string, Stored[]>();
  const attempts = new Map<string, Stored>();
  const read = new Map<string, number>();
  let nextId = 1;
  let failAfterSave = true;
  return async function install(page: Page, role: Role) {
    const token = createLocalJwt(tenant);
    const origin = await installPreviewOrigin(page, base, tenant === "hakwonplus" ? "hakwonplus.com" : undefined, { token, role });
    await page.addInitScript(({ token, tenant }) => {
      localStorage.setItem("access", token); localStorage.setItem("refresh", token); localStorage.setItem("tenant_code", tenant);
    }, { token, tenant });
    const render = (item: Stored) => ({ ...item, mine: item.sender_role === role });
    const room = (id: string) => {
      const items = streams.get(id) ?? [];
      const last = items[items.length - 1];
      return { id, kind: id === "lecture-7" ? "lecture" : "direct", title: id === "lecture-7" ? "QA 영어반" : role === "student" ? name.teacher : id === "direct-2" ? "QA 학생 둘" : name.student,
        peer_role: id === "lecture-7" ? null : role === "student" ? (tenant === "jeongseongwon-lab" ? "owner" : "teacher") : "student", lecture_id: id === "lecture-7" ? 7 : null,
        last_message: last ? render(last) : null, unread_count: items.filter(item => item.sender_role !== role && item.id > (read.get(role + id) ?? 0)).length };
    };
    await page.route("**/api/v1/**", async route => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace("/api/v1", "");
      const json = (value: unknown, status = 200) => route.fulfill({ status, json: value });
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204 });
      if (path === "/core/program/") return json({ tenantCode: tenant, learning_features_enabled: true, display_name: "QA 학원", ui_config: {}, feature_flags: {}, is_active: true });
      if (path === "/core/me/" || path === "/student/me/") return json({ id: role === "teacher" ? 12 : 13, username: "qa-" + role, name: name[role], is_staff: role === "teacher", is_student: role === "student", tenantRole: role, is_superuser: false });
      if (path === "/community/review-chat/rooms/") return json({ rooms: [
        ...[...rooms].filter(id => role === "teacher" || id !== "direct-2").map(room),
        ...(role === "teacher" ? [{ ...room("direct-3"), title: "QA 보호자", peer_role: "parent" }] : []),
      ] });
      if (path === "/community/review-chat/contacts/") return json({ contacts: [
        { member_id: 1, name: name.student, role: "student" }, { member_id: 2, name: "QA 학생 둘", role: "student" },
      ].filter(item => !url.searchParams.get("lecture_id") || item.member_id === 2), has_more: false });
      if (path === "/community/review-chat/direct/") {
        expect(req.postDataJSON().member_ids).toEqual([1, 2]);
        for (const id of ["direct-1", "direct-2"]) rooms.add(id);
        return json({ rooms: ["direct-1", "direct-2"].map(room) });
      }
      const match = path.match(/^\/community\/review-chat\/rooms\/([\w-]+)\/(messages|read)\/$/);
      if (match) {
        const [, id, verb] = match;
        if (verb === "read") { const through = req.postDataJSON().message_id; read.set(role + id, through); return json({ last_read_id: through }); }
        const items = streams.get(id) ?? [];
        if (req.method() === "GET") return json({ messages: items.map(render), has_more: false });
        const { client_id, body } = req.postDataJSON();
        let message = attempts.get(client_id);
        if (!message) {
          message = { id: nextId++, body, sender_name: name[role], sender_role: role, created_at: new Date().toISOString() };
          attempts.set(client_id, message); streams.set(id, [...items, message]);
        }
        if (failAfterSave) { failAfterSave = false; return json({ detail: "저장 응답을 받지 못했습니다." }, 503); }
        return json(render(message));
      }
      if (path.includes("messaging/info")) return json({ alimtalk_available: true });
      return json({ count: 0, results: [], items: [] });
    });
    return origin;
  };
}

test.describe("학원별 대화방", () => {
  test.skip(!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base), "합성 개발 주소 전용");
  test.use({ serviceWorkers: "block" });
  test("메시지 수 누락을 읽음으로 처리하지 않고 다시 확인한다", async ({ page }) => {
    const origin = await syntheticChat("jeongseongwon-lab")(page, "student");
    let damaged = true;
    await page.route("**/api/v1/community/review-chat/rooms/", route => damaged
      ? route.fulfill({ json: { rooms: [{ id: "lecture-7" }] } })
      : route.fallback());
    await page.goto(origin + "/student/messages", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("link", { name: "메시지, 새 메시지 수 확인 실패" })).toBeVisible({ timeout: 20000 });
    const alert = page.getByRole("alert").filter({ hasText: "대화방을 불러오지 못했습니다" });
    damaged = false;
    await alert.getByRole("button", { name: "다시 시도" }).click();
    await expect(page.getByRole("button", { name: /QA 영어반/ })).toBeVisible();
    await expect(page.getByRole("link", { name: "메시지", exact: true })).toBeVisible();
  });

  for (const parent of [false, true]) {
    test((parent ? "학부모" : "학생") + " 메시지 알림 동의·저장·차단·해제", async ({ page }, info) => {
      await page.setViewportSize({ width: parent ? 390 : 1366, height: 844 });
      const origin = await syntheticChat("jeongseongwon-lab")(page, "student");
      if (parent) {
        await page.route("**/api/v1/community/review-chat/rooms/", route => route.fulfill({ json: { rooms: [] } }));
        await page.route("**/api/v1/core/me/**", route => route.fulfill({ json: {
          id: 24, name: "QA 보호자", username: "qa-guardian", tenantRole: "parent", is_parent: true,
          linkedStudents: [{ id: 13, name: "QA 학생" }],
        } }));
      }
      await page.addInitScript(() => {
        const endpoint = "https://web.push.apple.com/qa-device";
        const subscription = () => ({
          endpoint, getKey: () => new Uint8Array([1, 2, 3]).buffer,
          unsubscribe: async () => { sessionStorage.removeItem("qa-sub"); return true; },
        });
        Object.defineProperty(window, "Notification", { value: {
          get permission() { return sessionStorage.getItem("qa-permission") ?? "default"; },
          requestPermission: async () => {
            sessionStorage.setItem("qa-permission", "granted");
            return "granted";
          },
        } });
        Object.defineProperty(window, "PushManager", { value: class {} });
        const registration = {
          scope: location.origin + "/student/", getNotifications: async () => [],
          active: { state: "activated", scriptURL: location.origin + "/student-sw.js" },
          pushManager: {
            getSubscription: async () => sessionStorage.getItem("qa-sub") ? subscription() : null,
            subscribe: async () => { sessionStorage.setItem("qa-sub", "1"); return subscription(); },
          },
        };
        Object.defineProperty(navigator, "serviceWorker", { value: Object.assign(new EventTarget(), {
          register: async () => registration, getRegistration: async () => registration,
        }) });
      });
      let saved = false;
      let changes = 0;
      await page.route("**/api/v1/student/push/**", route => {
        const request = route.request();
        if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
        const url = new URL(request.url());
        expect(url.searchParams.get("chat")).toBe("1");
        if (url.pathname.endsWith("/vapid-key/")) return route.fulfill({ json: { public_key: "BA" + "A".repeat(85) } });
        expect(request.postDataJSON().endpoint).toBe("https://web.push.apple.com/qa-device");
        if (url.pathname.endsWith("/subscribe/")) { saved = true; changes++; }
        if (url.pathname.endsWith("/unsubscribe/")) { saved = false; changes++; }
        return route.fulfill({ json: { subscribed: saved } });
      });
      await page.goto(origin + "/student/messages", { waitUntil: "domcontentloaded" });
      const bar = page.getByRole("button", { name: /메시지 알림/ });
      await expect(bar).toContainText("꺼짐");
      expect(changes).toBe(0);
      await bar.click();
      const dialog = page.getByRole("dialog", { name: "이 기기의 알림 설정" });
      await expect(dialog).toContainText(parent ? "학부모님께 직접" : "선생님의 새 메시지");
      await dialog.getByRole("button", { name: "알림 켜기" }).click();
      await expect(dialog).toContainText("연결됨");
      expect(changes).toBe(1);
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(bar).toContainText("연결됨");
      await page.screenshot({ path: info.outputPath("connected.png"), animations: "disabled" });
      await page.evaluate(() => { sessionStorage.setItem("qa-permission", "denied"); window.dispatchEvent(new Event("focus")); });
      await expect(bar).toContainText("차단됨");
      await page.evaluate(() => { sessionStorage.setItem("qa-permission", "granted"); window.dispatchEvent(new Event("focus")); });
      await expect(bar).toContainText("연결됨");
      await bar.click();
      await dialog.getByRole("button", { name: "알림 끄기" }).click();
      await expect(dialog).toContainText("꺼짐");
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(bar).toContainText("꺼짐");
      expect(changes).toBe(2);
    });
  }
  test("전송 응답 전에 같은 대화방으로 돌아와 입력한 글은 지우지 않는다", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 860 });
    const origin = await syntheticChat("jeongseongwon-lab")(page, "teacher");
    let release: () => void = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    let requested = false;
    const messages: Stored[] = [];
    await page.route("**/review-chat/rooms/lecture-7/messages/", async route => {
      if (route.request().method() === "POST") {
        requested = true;
        await gate;
        messages.push({ id: 1, sender_role: "teacher", sender_name: name.teacher,
          body: route.request().postDataJSON().body, created_at: new Date().toISOString() });
        return route.fulfill({ status: 201, json: { ...messages[0], mine: true } });
      }
      if (route.request().method() !== "GET") return route.fallback();
      return route.fulfill({ json: { messages: messages.map(message => ({ ...message, mine: true })), has_more: false } });
    });
    await page.goto(origin + "/workspace/mobile/chat", { waitUntil: "domcontentloaded" });
    const room = page.getByRole("button", { name: /QA 영어반/ });
    const input = page.getByRole("textbox", { name: "메시지 내용" });
    await room.click();
    await input.fill("첫 공지");
    await page.getByRole("button", { name: "보내기", exact: true }).click();
    try {
      await expect.poll(() => requested).toBe(true);
      await page.getByRole("button", { name: "대화 목록으로" }).click();
      await room.click();
      await input.fill("두 번째 공지 작성 중");
    } finally { release(); }
    await expect(page.locator("article p").filter({ hasText: "첫 공지" })).toBeVisible();
    await expect(input).toHaveValue("두 번째 공지 작성 중");
  });

  for (const width of [390, 1366]) test(`정성원영어 학생 메시지 설정 저장·변경 충돌·허용 취소 ${width}px`, async ({ page, browser }, info) => {
    const viewport = { width, height: 900 };
    await page.setViewportSize(viewport);
    const install = syntheticChat("jeongseongwon-lab");
    const admin = await install(page, "teacher");
    const staff = [
      { member_id: 31, name: "QA 실장", role: "admin" },
      { member_id: 32, name: "QA 조교", role: "staff" },
    ];
    let policy = { version: 0, additional_member_ids: [] as number[], allow_group_messages: false };
    let saves = 0;
    await page.route("**/api/v1/core/me/", route => route.fulfill({ json: {
      id: 12, name: "QA 원장", username: "qa-owner", tenantRole: "owner", is_staff: true, must_change_password: false,
    } }));
    await page.route("**/review-chat/settings/", route => {
      const req = route.request();
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204 });
      if (req.method() === "PUT") {
        const input = req.postDataJSON();
        expect(input.version).toBe(policy.version);
        expect(input).not.toHaveProperty("staff");
        saves++;
        if (saves === 1) {
          policy = { ...policy, version: 1 };
          return route.fulfill({ status: 409, json: { detail: "새 설정이 있습니다." } });
        }
        if (saves === 2) return route.fulfill({ status: 503, json: { detail: "잠시 후 다시 저장해 주세요." } });
        policy = { ...input, version: input.version + 1 };
      }
      return route.fulfill({ json: { ...policy, staff } });
    });
    await page.goto(admin + (width === 390 ? "/workspace/mobile/chat" : "/workspace/message"), { waitUntil: "domcontentloaded" });
    const open = page.getByRole("button", { name: "학생 메시지 설정", exact: true });
    await open.click();
    const dialog = page.getByRole("dialog", { name: "학생 메시지 설정" });
    const director = dialog.getByRole("checkbox", { name: /QA 실장/ });
    const assistant = dialog.getByRole("checkbox", { name: /QA 조교/ });
    const group = dialog.getByRole("switch", { name: "반 단체방에서 학생 발신 허용" });
    const save = dialog.getByRole("button", { name: "설정 저장" });
    await expect(dialog.getByText("항상 허용")).toBeVisible();
    await expect(director).not.toBeChecked();
    await expect(assistant).not.toBeChecked();
    await expect(group).not.toBeChecked();
    await expect(save).toBeDisabled();
    await assistant.check();
    await save.click();
    await expect(dialog.getByRole("alert")).toContainText("다른 곳에서 설정을 변경했습니다");
    await expect(save).toBeDisabled();
    await dialog.getByRole("button", { name: "최신 설정 불러오기" }).click();
    await expect(assistant).not.toBeChecked();
    await director.check();
    await group.click();
    await expect(dialog.getByText(/같은 반 학생과 교직원/)).toBeVisible();
    await save.click();
    await expect(dialog.getByRole("alert")).toContainText("잠시 후 다시 저장해 주세요.");
    await expect(director).toBeChecked();
    await save.click();
    await expect(dialog.getByRole("status")).toContainText("저장했습니다");
    expect(policy).toEqual({ version: 2, additional_member_ids: [31], allow_group_messages: true });
    await dialog.getByRole("button", { name: "닫기" }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    await open.click();
    await expect(director).toBeChecked();
    await expect(assistant).not.toBeChecked();
    await expect(group).toBeChecked();
    await expect(dialog).toBeInViewport({ ratio: 0.99 });
    expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`student-policy-${width}.png`), animations: "disabled" });

    const context = await browser.newContext({ viewport, serviceWorkers: "block" });
    try {
      const student = await context.newPage();
      const origin = await install(student, "student");
      const dm = () => ({ id: "direct-31", title: "QA 실장", kind: "direct", peer_role: "admin", unread_count: 0,
        can_send: policy.additional_member_ids.includes(31) });
      await student.route("**/review-chat/rooms/", route => route.fulfill({ json: { rooms: [
        dm(), { id: "lecture-7", title: "QA 영어반", kind: "lecture", unread_count: 0, can_send: policy.allow_group_messages },
      ] } }));
      await student.route("**/review-chat/contacts/**", route => route.fulfill({ json: { contacts: [
        { member_id: 25, name: "QA 원장", role: "owner", can_send: true },
        ...staff.filter(person => policy.additional_member_ids.includes(person.member_id)).map(person => ({ ...person, can_send: true })),
      ], has_more: false } }));
      await student.route("**/review-chat/direct/", route => {
        expect(route.request().postDataJSON()).toEqual({ member_ids: [31] });
        return route.fulfill({ json: { rooms: [dm()] } });
      });
      await student.goto(origin + "/student/messages", { waitUntil: "domcontentloaded" });
      await student.getByRole("button", { name: "새 대화", exact: true }).click();
      const picker = student.getByRole("region", { name: "새 대화" });
      await expect(picker.getByRole("button", { name: /QA 조교/ })).toHaveCount(0);
      await picker.getByRole("button", { name: /QA 실장/ }).click();
      const thread = student.getByRole("region", { name: "QA 실장 대화" });
      await expect(thread.getByRole("textbox")).toBeVisible();
      await thread.getByRole("button", { name: "대화 목록으로" }).click();
      await student.getByRole("button", { name: /QA 영어반/ }).click();
      const classroom = student.getByRole("region", { name: "QA 영어반 대화" });
      await expect(classroom.getByRole("textbox")).toBeVisible();

      await group.click();
      await save.click();
      await expect(dialog.getByRole("status")).toContainText("저장했습니다");
      expect(policy).toEqual({ version: 3, additional_member_ids: [31], allow_group_messages: false });
      await student.reload({ waitUntil: "domcontentloaded" });
      await expect(classroom.getByText(/읽을 수만 있어요/)).toBeVisible();
      await classroom.getByRole("button", { name: "대화 목록으로" }).click();
      await student.getByRole("button", { name: /QA 실장/ }).click();
      await expect(thread.getByRole("textbox")).toBeVisible();
      await director.uncheck();
      await save.click();
      await expect(dialog.getByRole("status")).toContainText("저장했습니다");
      await student.reload({ waitUntil: "domcontentloaded" });
      await expect(thread.getByText(/읽을 수만 있어요/)).toBeVisible();
      await expect(thread.getByRole("textbox")).toHaveCount(0);
      await thread.getByRole("button", { name: "대화 목록으로" }).click();
      await student.getByRole("button", { name: "새 대화", exact: true }).click();
      await expect(picker.getByRole("button", { name: "정성원 선생님과 대화 시작" })).toBeVisible();
      await expect(picker.getByRole("button", { name: /QA 실장/ })).toHaveCount(0);
      await expect(student.getByRole("button", { name: "학생 메시지 설정" })).toHaveCount(0);
    } finally { await context.close(); }
  });

  for (const width of [390, 1366]) test(`정성원영어 학생의 발신 대상과 이전 대화 ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 880 });
    const origin = await syntheticChat("jeongseongwon-lab")(page, "student");
    const room = { id: "direct-1", title: "QA 원장", kind: "direct", peer_role: "owner", unread_count: 0, can_send: true };
    const rooms = [
      { ...room, id: "direct-7", title: "QA 조교", peer_role: "staff", can_send: undefined },
      { ...room, id: "direct-8", title: "QA 이전 원장", can_send: false },
    ];
    let opens = 0, lookups = 0;
    await page.route("**/review-chat/rooms/", route => route.fulfill({ json: { rooms } }));
    await page.route("**/review-chat/contacts/**", route => route.fulfill({ json: { contacts: [
      { member_id: 72, role: "admin", name: "QA 실장" }, { member_id: 73, role: "staff", name: "QA 조교" },
      ...(lookups++ ? [{ member_id: 71, role: "owner", name: "QA 원장" }] : []),
    ], has_more: false } }));
    await page.route("**/review-chat/direct/", route => {
      expect(route.request().postDataJSON()).toEqual({ member_ids: [71] });
      opens++;
      rooms.push(room);
      return route.fulfill({ json: { rooms: [room] } });
    });
    await page.goto(origin + "/student/messages", { waitUntil: "domcontentloaded" });
    for (const title of [/QA 조교/, /QA 이전 원장/]) {
      await page.getByRole("button", { name: title }).click();
      await expect(page.getByText(/메시지를 읽을 수만 있어요/)).toBeVisible();
      await expect(page.getByRole("textbox", { name: "메시지 내용" })).toHaveCount(0);
      await page.getByRole("button", { name: "대화 목록으로" }).click();
    }
    await page.getByRole("button", { name: "새 대화", exact: true }).click();
    const picker = page.getByRole("region", { name: "새 대화" });
    await expect(picker.getByRole("alert")).toContainText("선생님 계정을 확인하지 못했습니다.");
    await picker.getByRole("button", { name: "다시 시도" }).click();
    const start = picker.getByRole("button", { name: "정성원 선생님과 대화 시작" });
    await expect(start).toBeVisible();
    await expect(picker).not.toContainText(/QA 조교|QA 실장/);
    await page.screenshot({ path: info.outputPath(`owner-${width}.png`), animations: "disabled" });
    await start.click();
    await expect(page.getByRole("textbox", { name: "메시지 내용" })).toBeVisible();
    expect(opens).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  for (const width of [1366, 1100, 390, 320]) {
    test(width + "px 학생과 교직원 대화·읽음·응답 유실 후 재전송", async ({ browser, page }, testInfo) => {
      const install = syntheticChat(width === 320 ? "hakwonplus" : "jeongseongwon-lab");
      const viewport = { width, height: 900 };
      await page.setViewportSize(viewport);
      const teacher = await install(page, "teacher");
      const studentContext = await browser.newContext({ viewport, serviceWorkers: "block" });
      try {
        const student = await studentContext.newPage();
        const studentOrigin = await install(student, "student");
        await page.goto(teacher + (width === 390 ? "/workspace/mobile/chat" : "/workspace/message"), { waitUntil: "domcontentloaded" });
        const compose = page.getByRole("button", { name: "새 대화", exact: true });
        await expect(compose).toBeVisible({ timeout: 30_000 });
        await expect(page.getByRole("button", { name: "학생 메시지 설정" })).toHaveCount(0);
        const filter = page.getByRole("group", { name: "대화방 분류" });
        await filter.getByRole("button", { name: "학부모" }).click();
        await expect(page.getByRole("button", { name: /QA 보호자/ })).toBeVisible();
        await filter.getByRole("button", { name: "교직원" }).click();
        await expect(page.getByRole("button", { name: /QA 보호자/ })).toHaveCount(0);
        await filter.getByRole("button", { name: "전체", exact: true }).click();
        await compose.click();
        await page.getByRole("checkbox", { name: /QA 학생(?! 둘)/ }).check();
        await page.getByRole("combobox", { name: /반 선택/ }).selectOption("7");
        await expect(page.getByRole("checkbox", { name: /QA 학생(?! 둘)/ })).toHaveCount(0);
        await page.getByRole("button", { name: "QA 학생 선택 해제", exact: true }).click();
        await expect(page.getByRole("button", { name: "1:1 대화 시작" })).toBeDisabled();
        await page.getByRole("combobox", { name: /반 선택/ }).selectOption("");
        await page.getByRole("checkbox", { name: /QA 학생(?! 둘)/ }).check();
        await page.getByRole("checkbox", { name: /QA 학생 둘/ }).check();
        await page.screenshot({ path: testInfo.outputPath("review-contacts-" + width + ".png"), animations: "disabled" });
        await page.getByRole("button", { name: "2명과 각각 대화 시작" }).click();
        await expect(page.getByText("2명의 개인 대화방을 열었습니다.")).toBeVisible();
        const input = page.getByRole("textbox", { name: "메시지 내용" });
        await input.fill("다음 시간 자료를 확인하세요.");
        await input.press("Enter");
        await expect(page.getByRole("alert").filter({ hasText: "저장 응답을 받지 못했습니다." })).toBeVisible();
        await page.getByRole("button", { name: "다시 보내기" }).click();
        await expect(page.locator("article p").filter({ hasText: "다음 시간 자료" })).toHaveCount(1);
        await student.goto(studentOrigin + "/student/messages", { waitUntil: "domcontentloaded" });
        const dm = student.getByRole("button", { name: /QA 강사.*안 읽은 메시지 1개/ });
        await expect(dm).toBeVisible({ timeout: 30_000 });
        const bar = student.getByRole("navigation", { name: "하단 메뉴" });
        if (width !== 320) {
          await expect(bar.getByRole("link", { name: "메시지, 안 읽은 메시지 1개" })).toBeVisible();
          const setup = student.getByRole("button", { name: /메시지 알림/ });
          await setup.click();
          const dialog = student.getByRole("dialog", { name: "이 기기의 알림 설정" });
          await expect(dialog).toBeVisible();
          await expect(dialog).toBeInViewport({ ratio: 0.98 });
          await student.screenshot({ path: testInfo.outputPath("message-setup-" + width + ".png"), animations: "disabled" });
          await dialog.getByRole("button", { name: "나중에" }).click();
          await expect(setup).not.toContainText("앱 설치 · 알림 설정");
        } else {
          await expect(student.getByRole("button", { name: /메시지 알림/ })).toHaveCount(0);
        }
        await dm.click();
        await expect(student.locator("article p").filter({ hasText: "다음 시간 자료" })).toHaveCount(1);
        await expect(bar.getByRole("link", { name: "메시지", exact: true })).toBeVisible();
        await student.getByRole("textbox", { name: "메시지 내용" }).fill("확인했습니다.");
        await student.getByRole("button", { name: "보내기", exact: true }).click();
        await expect(student.locator("article p").filter({ hasText: "확인했습니다." })).toBeVisible();
        await student.reload({ waitUntil: "domcontentloaded" });
        await expect(student.locator("article p").filter({ hasText: "확인했습니다." })).toBeVisible();
        const direct = student.getByRole("region", { name: "QA 강사 대화", exact: true });
        await direct.getByRole("button", { name: "대화 목록으로" }).click();
        await expect(direct).toHaveCount(0);
        await expect(student.getByRole("button", { name: /QA 강사/ })).not.toContainText("안 읽은");
        await expect(student.locator('[aria-label="안 읽은 메시지 1개"]')).toHaveCount(0);
        await student.getByRole("button", { name: /QA 영어반/ }).click();
        const classroom = student.getByRole("region", { name: "QA 영어반 대화", exact: true });
        const classMessage = width === 320 ? "반 과제도 제출했습니다." : "반 과제 공지입니다.";
        if (width === 320) {
          await classroom.getByRole("textbox", { name: "메시지 내용" }).fill(classMessage);
          await classroom.getByRole("button", { name: "보내기", exact: true }).click();
          await expect(classroom.locator("article p").filter({ hasText: classMessage })).toBeVisible();
        } else {
          await expect(classroom.getByText(/메시지를 읽을 수만 있어요/)).toBeVisible();
          await expect(classroom.getByRole("textbox", { name: "메시지 내용" })).toHaveCount(0);
        }
        await page.reload({ waitUntil: "domcontentloaded" });
        const teacherDirect = page.getByRole("region", { name: "QA 학생 대화", exact: true });
        await expect(teacherDirect.locator("article p").filter({ hasText: "확인했습니다." })).toBeVisible();
        await expect(teacherDirect.getByText(classMessage, { exact: true })).toHaveCount(0);
        await teacherDirect.getByRole("button", { name: "대화 목록으로" }).click();
        await expect(teacherDirect).toHaveCount(0);
        await page.getByRole("button", { name: /QA 영어반/ }).click();
        const teacherClass = page.getByRole("region", { name: "QA 영어반 대화", exact: true });
        if (width !== 320) {
          const announcement = teacherClass.getByRole("textbox", { name: "메시지 내용" });
          await announcement.fill(classMessage);
          await announcement.press("Enter");
        }
        await expect(teacherClass.locator("article p").filter({ hasText: classMessage })).toBeVisible();
        if (width !== 320) {
          await student.reload({ waitUntil: "domcontentloaded" });
          await expect(classroom.locator("article p").filter({ hasText: classMessage })).toBeVisible();
          await expect(classroom.getByRole("textbox", { name: "메시지 내용" })).toHaveCount(0);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
        await page.screenshot({ path: testInfo.outputPath("review-chat-" + width + ".png"), animations: "disabled" });
      } finally { await studentContext.close(); }
    });
  }
});
