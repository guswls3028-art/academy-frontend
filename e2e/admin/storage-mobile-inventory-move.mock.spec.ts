import { expect, test, type Page, type Route } from "../fixtures/strictTest";
import { QueryClient } from "@tanstack/react-query";
import { readTeacherInventoryQueryGuard, teacherStorageQueryKeys } from "../../src/app_teacher/domains/storage/queryKeys";

const BASE = (process.env.E2E_BASE_URL || "http://127.0.0.1:5174").replace(/\/+$/, "");

type WorkspaceRole = "owner" | "admin" | "teacher" | "staff" | "student" | "parent";
type MoveReply = "success" | "conflict" | "error";
type MoveBody = {
  scope: "admin" | "student";
  type: "file" | "folder";
  source_id: string;
  target_folder_id: string | null;
  student_ps?: string;
  on_duplicate?: "overwrite" | "rename";
};

type InventoryState = {
  folders: Array<{ id: string; name: string; parentId: string | null }>;
  files: Array<{
    id: string;
    name: string;
    displayName: string;
    description: string;
    icon: string;
    folderId: string | null;
    sizeBytes: number;
    r2Key: string;
    contentType: string;
    createdAt: string;
  }>;
};

type StorageHarness = {
  moveRequests: MoveBody[];
  deleteRequests: Array<{ scope: string | null; studentPs: string | null; type: string; id: string; recursive: boolean }>;
  unexpectedMutations: string[];
  inventoryReads: Array<{ scope: string | null; studentPs: string | null }>;
  studentWriteHeaders: string[];
  setInventoryAvailable: (available: boolean) => void;
  removeInventoryItem: (scope: "admin" | "student", type: "file" | "folder", id: string) => void;
  renameInventoryItem: (scope: "admin" | "student", type: "file" | "folder", id: string, name: string) => void;
  holdNextInventoryRead: () => void;
  releaseHeldInventoryRead: () => void;
  releaseHeldMove: () => void;
};

function isLocalBase(url: string): boolean {
  const hostname = new URL(url).hostname;
  return hostname === "127.0.0.1" || hostname === "localhost";
}

function fakeJwt(): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  return `${encode({ alg: "none", typ: "JWT" })}.${encode({
    exp: now + 3_600,
    tenant_code: "hakwonplus",
    user_id: 41,
  })}.sig`;
}

function createInventory(prefix: string, includeTarget = true): InventoryState {
  return {
    folders: [
      { id: "101", name: `${prefix} 원본 폴더`, parentId: null },
      { id: "102", name: `${prefix} 하위 폴더`, parentId: "101" },
      ...(includeTarget
        ? [{ id: "201", name: `${prefix} 이동 대상`, parentId: null }]
        : []),
    ],
    files: [
      {
        id: "301",
        name: `${prefix}-mobile-file.pdf`,
        displayName: `${prefix} 모바일 파일.pdf`,
        description: "",
        icon: "file",
        folderId: null,
        sizeBytes: 128,
        r2Key: `e2e/${prefix}-mobile-file.pdf`,
        contentType: "application/pdf",
        createdAt: "2026-08-26T00:00:00Z",
      },
    ],
  };
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: "application/json", json: body });
}

function applyMove(inventory: InventoryState, body: MoveBody) {
  if (body.type === "file") {
    inventory.files = inventory.files.map((file) => (
      file.id === body.source_id
        ? { ...file, folderId: body.target_folder_id }
        : file
    ));
    return;
  }
  inventory.folders = inventory.folders.map((folder) => (
    folder.id === body.source_id
      ? { ...folder, parentId: body.target_folder_id }
      : folder
  ));
}

async function installStorageMocks(
  page: Page,
  options: {
    role?: WorkspaceRole;
    moveReplies?: MoveReply[];
    includeTarget?: boolean;
    inventoryInitiallyAvailable?: boolean;
    holdFirstMoveConflict?: boolean;
    holdFirstMoveReply?: boolean;
    deleteReply?: "success" | "partial";
    deleteTarget?: "file" | "folder";
    withSiblingInventory?: boolean;
    extraFile?: boolean;
    upload?: (form: FormData, inventory: InventoryState, route: Route) => Promise<void>;
    rename?: (scope: string | null, studentPs: string | null, name: string) => boolean;
  } = {},
): Promise<StorageHarness> {
  const role = options.role ?? "owner";
  const moveReplies = [...(options.moveReplies ?? [])];
  const adminInventory = createInventory("관리자", options.includeTarget ?? true);
  const studentInventory = createInventory("학생", options.includeTarget ?? true);
  const siblingInventory = createInventory("다른 학생", options.includeTarget ?? true);
  if (options.extraFile) {
    for (const inventory of [adminInventory, studentInventory]) {
      inventory.files.push({
        ...inventory.files[0], id: "302", name: "move.pdf", displayName: "옮길 학습지.pdf", r2Key: "e2e/move.pdf",
      });
    }
  }
  if (options.deleteTarget === "folder") adminInventory.files[0].folderId = "101";
  const moveRequests: MoveBody[] = [];
  const deleteRequests: StorageHarness["deleteRequests"] = [];
  const unexpectedMutations: string[] = [];
  const inventoryReads: Array<{ scope: string | null; studentPs: string | null }> = [];
  const studentWriteHeaders: string[] = [];
  let inventoryAvailable = options.inventoryInitiallyAvailable ?? true;
  let holdNextInventoryRead = false;
  let releaseHeldInventoryRead: (() => void) | null = null;
  const heldInventoryRead = new Promise<void>((resolve) => {
    releaseHeldInventoryRead = resolve;
  });
  let holdNextMoveReply = options.holdFirstMoveConflict === true || options.holdFirstMoveReply === true;
  let releaseHeldMove: (() => void) | null = null;
  const heldMove = new Promise<void>((resolve) => {
    releaseHeldMove = resolve;
  });

  await page.addInitScript((token) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", `${token}-refresh`);
    localStorage.setItem("tenant_code", "hakwonplus");
    sessionStorage.setItem("tenantCode", "hakwonplus");
  }, fakeJwt());

  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const method = request.method();

    if (method === "OPTIONS") {
      await route.fulfill({ status: 204 });
      return;
    }
    if (path === "/core/program/") {
      return json(route, {
        tenantCode: "hakwonplus",
        display_name: "모바일 이동 학원",
        ui_config: {},
        feature_flags: {},
        is_active: true,
      });
    }
    if (path === "/core/me/") {
      const isWorkspaceStaff = ["owner", "admin", "teacher", "staff"].includes(role);
      return json(route, {
        id: 41,
        username: `storage-${role}`,
        name: `저장소 ${role}`,
        phone: null,
        is_staff: isWorkspaceStaff,
        is_superuser: false,
        tenantRole: role,
        linkedStudents: role === "parent" ? [{ id: 901, name: "학생 사용자" }] : [],
        must_change_password: false,
      });
    }
    if (path === "/student/me/") {
      return json(route, {
        id: 901,
        username: "storage-student",
        name: "학생 사용자",
        ps_number: "PS-001",
        is_student: true,
        isParentReadOnly: role === "parent",
      });
    }
    if (path === "/staffs/me/") {
      return json(route, {
        is_authenticated: true,
        is_owner: role === "owner",
        is_staff: true,
        staff_id: 41,
        assigned_work_types: [],
      });
    }
    if (path === "/storage/quota/") {
      return json(route, { usedBytes: 1_024, limitBytes: 1_048_576, plan: "all" });
    }
    if (path === "/students/" && method === "GET") {
      return json(route, {
        count: options.withSiblingInventory ? 2 : 1,
        page_size: 50,
        results: [{
          id: 901,
          name: "학생 사용자",
          ps_number: "PS-001",
          is_active: true,
        }, ...(options.withSiblingInventory ? [{
          id: 902, name: "다른 학생 사용자", ps_number: "PS-002", is_active: true,
        }] : [])],
      });
    }
    if (path === "/storage/inventory/" && method === "GET") {
      const scope = url.searchParams.get("scope");
      const studentPs = url.searchParams.get("student_ps");
      inventoryReads.push({ scope, studentPs });
      if (holdNextInventoryRead) {
        holdNextInventoryRead = false;
        await heldInventoryRead;
      }
      if (!inventoryAvailable) {
        return json(route, { detail: "temporary_inventory_failure" }, 503);
      }
      if (scope === "student" && options.withSiblingInventory) {
        if (studentPs === "PS-002") return json(route, siblingInventory);
        expect(studentPs).toBe("PS-001");
      }
      return json(route, scope === "student" ? studentInventory : adminInventory);
    }
    if (path === "/matchup/documents/" && method === "GET") {
      return json(route, [{
        id: 11,
        title: "중등 기출",
        category: "중등",
        subject: "수학",
        grade_level: "중3",
        original_name: "middle.pdf",
        size_bytes: 1_024,
        content_type: "application/pdf",
        status: "done",
        ai_job_id: "",
        problem_count: 0,
        error_message: "",
        meta: { upload_intent: "test" },
        inventory_file_id: 900,
        created_at: "2026-08-26T00:00:00Z",
        updated_at: "2026-08-26T00:00:00Z",
      }]);
    }
    if (path === "/matchup/problems/" && method === "GET") {
      return json(route, []);
    }
    if (path === "/storage/inventory/move/" && method === "POST") {
      const body = request.postDataJSON() as MoveBody;
      moveRequests.push(body);
      const reply = moveReplies.shift() ?? "success";
      if ((reply !== "success" || options.holdFirstMoveReply) && holdNextMoveReply) {
        holdNextMoveReply = false;
        await heldMove;
      }
      if (reply === "conflict") {
        return json(route, {
          code: "duplicate",
          existing_name: "같은 이름.pdf",
          detail: "목적지에 같은 이름이 있습니다.",
        }, 409);
      }
      if (reply === "error") {
        return json(route, { detail: "일시적인 이동 실패" }, 503);
      }
      applyMove(body.scope === "student" ? studentInventory : adminInventory, body);
      return json(route, { ok: true });
    }
    if (options.upload && path === "/storage/inventory/presign/" && method === "POST") {
      return json(route, { url: "data:image/png;base64," + png.toString("base64") });
    }
    if (options.rename && path === "/storage/inventory/files/301/" && method === "PATCH") {
      const scope = url.searchParams.get("scope");
      const name = request.postDataJSON().displayName;
      if (!options.rename(scope, url.searchParams.get("student_ps"), name)) {
        return json(route, { detail: "다른 파일 이름을 입력해 주세요." }, 400);
      }
      const inventory = scope === "student" ? studentInventory : adminInventory;
      inventory.files[0].displayName = name;
      return json(route, inventory.files[0]);
    }
    if (path === "/storage/inventory/upload/" && method === "POST") {
      if (options.upload) {
        const form = await new Response(new Uint8Array(request.postDataBuffer()!), {
          headers: { "content-type": request.headers()["content-type"] },
        }).formData();
        return options.upload(form, form.get("scope") === "student" ? studentInventory : adminInventory, route);
      }
      if (role === "parent") studentWriteHeaders.push(request.headers()["x-student-id"] || "");
      const uploaded = {
        id: "901",
        name: "refreshed-file.pdf",
        displayName: "새로고침 파일.pdf",
        description: "",
        icon: "file",
        folderId: null,
        sizeBytes: 32,
        r2Key: "e2e/refreshed-file.pdf",
        contentType: "application/pdf",
        createdAt: "2026-08-28T00:00:00Z",
      };
      adminInventory.files.push(uploaded);
      studentInventory.files.push(uploaded);
      return json(route, uploaded);
    }
    if (options.deleteReply && method === "DELETE" && (
      path === "/storage/inventory/files/301/" || path === "/storage/inventory/folders/101/"
    )) {
      const scope = url.searchParams.get("scope");
      const studentPs = url.searchParams.get("student_ps");
      expect(["admin", "student"]).toContain(scope);
      expect(studentPs).toBe(scope === "student" ? "PS-001" : null);
      const folder = path.includes("/folders/");
      const recursive = url.searchParams.get("recursive") === "true";
      const inventory = scope === "student" ? studentInventory : adminInventory;
      deleteRequests.push({ scope, studentPs, type: folder ? "folder" : "file", id: folder ? "101" : "301", recursive });
      if (folder) {
        expect(recursive).toBe(true);
        inventory.folders = inventory.folders.filter((item) => !["101", "102"].includes(item.id));
        inventory.files = inventory.files.filter((item) => !["101", "102"].includes(item.folderId ?? ""));
      } else {
        inventory.files = inventory.files.filter((item) => item.id !== "301");
      }
      const deleted = folder ? { folders: 2, files: 1, matchup_docs: 0, r2_objects: 0 } : true;
      if (options.deleteReply === "partial") return json(route, {
        ok: false, deleted, code: "inventory_storage_cleanup_pending",
        detail: "목록에서 삭제되었습니다. 원본 파일 정리는 재시도 대기 중입니다. 새로고침으로 목록을 확인해 주세요.",
        storage_cleanup: { pending: 0, failed: 1, cleaned: 0 },
      }, 502);
      if (folder) return json(route, { ok: true, deleted: { ...deleted as object, r2_objects: 1 } });
      return route.fulfill({ status: 204 });
    }
    if (!["GET", "HEAD"].includes(method)) {
      unexpectedMutations.push(`${method} ${path}`);
      return json(route, { detail: "unexpected mutation" }, 500);
    }
    return json(route, { count: 0, results: [] });
  });

  return {
    moveRequests,
    deleteRequests,
    unexpectedMutations,
    inventoryReads,
    studentWriteHeaders,
    setInventoryAvailable: (available) => { inventoryAvailable = available; },
    removeInventoryItem: (scope, type, id) => {
      const inventory = scope === "student" ? studentInventory : adminInventory;
      if (type === "file") inventory.files = inventory.files.filter((file) => file.id !== id);
      else inventory.folders = inventory.folders.filter((folder) => folder.id !== id);
    },
    renameInventoryItem: (scope, type, id, name) => {
      const inventory = scope === "student" ? studentInventory : adminInventory;
      if (type === "file") {
        inventory.files = inventory.files.map((file) => (
          file.id === id ? { ...file, displayName: name } : file
        ));
      } else {
        inventory.folders = inventory.folders.map((folder) => (
          folder.id === id ? { ...folder, name } : folder
        ));
      }
    },
    holdNextInventoryRead: () => { holdNextInventoryRead = true; },
    releaseHeldInventoryRead: () => releaseHeldInventoryRead?.(),
    releaseHeldMove: () => releaseHeldMove?.(),
  };
}

async function expectNoDocumentOverflow(page: Page) {
  await expect.poll(() => page.evaluate(() => ({
    body: document.body.scrollWidth - document.body.clientWidth,
    document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }))).toEqual({ body: 0, document: 0 });
}

async function failInventoryBehindOpenConfirm(
  page: Page,
  harness: StorageHarness,
  failureText: string,
  confirmText = "삭제",
) {
  const readsBeforeFailure = harness.inventoryReads.length;
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  harness.setInventoryAvailable(false);
  await page.clock.fastForward(10_100);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => harness.inventoryReads.length).toBeGreaterThan(readsBeforeFailure);
  await expect(page.getByRole("alert").filter({ hasText: failureText })).toBeVisible();

  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: confirmText, exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.clock.runFor(100);
  expect(harness.unexpectedMutations).toEqual([]);
}

async function startHeldBackgroundInventoryRead(page: Page, harness: StorageHarness) {
  const readsBeforeRefresh = harness.inventoryReads.length;
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await page.clock.fastForward(10_100);
  harness.holdNextInventoryRead();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => harness.inventoryReads.length).toBeGreaterThan(readsBeforeRefresh);
}

async function openMoveDialog(page: Page, sourceName: string) {
  const source = page.getByRole("button", { name: sourceName, exact: true });
  await expect(source).toBeVisible();
  await source.focus();
  await source.press("Space");
  await expect(source).toHaveAttribute("aria-pressed", "true");

  const moveButton = page.getByRole("button", { name: "이동", exact: true });
  await expect(moveButton).toBeVisible();
  expect(await moveButton.evaluate((element) => (element as HTMLElement).tabIndex)).toBe(0);
  const box = await moveButton.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await moveButton.focus();
  await moveButton.press("Enter");

  const dialog = page.getByRole("dialog", { name: "저장소 항목 이동" });
  await expect(dialog).toBeVisible();
  return { source, moveButton, dialog };
}

test.skip(!isLocalBase(BASE), "저장소 모바일 이동 route-mock은 로컬 dev 서버 전용");

test.describe("저장소 모바일 파일·폴더 이동", () => {
  test("teacher storage generation fence는 같은 timestamp의 성공 재조회를 구분한다", () => {
    const queryClient = new QueryClient();
    const fixedTime = Date.parse("2026-08-28T00:00:00Z");
    queryClient.setQueryData(teacherStorageQueryKeys.adminInventory, { files: [] }, { updatedAt: fixedTime });
    const first = readTeacherInventoryQueryGuard(queryClient, teacherStorageQueryKeys.adminInventory);
    queryClient.setQueryData(teacherStorageQueryKeys.adminInventory, { files: [{ id: "new" }] }, { updatedAt: fixedTime });
    const second = readTeacherInventoryQueryGuard(queryClient, teacherStorageQueryKeys.adminInventory);

    expect(queryClient.getQueryState(teacherStorageQueryKeys.adminInventory)?.dataUpdatedAt).toBe(fixedTime);
    expect(second.fence).not.toBe(first.fence);
  });

  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    serviceWorkers: "block",
  });

  test("390px admin: 목록 실패를 빈 저장소로 바꾸지 않고 성공 재조회 전 변경을 잠근다", async ({ page }) => {
    const harness = await installStorageMocks(page, {
      role: "admin",
      inventoryInitiallyAvailable: false,
    });
    await page.goto(`${BASE}/workspace/storage/files`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const failure = page.getByRole("alert");
    await expect(failure).toContainText("저장소를 불러오지 못했습니다", { timeout: 60_000 });
    await expect(page.getByRole("button", { name: "추가", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "파일 관리자 모바일 파일.pdf 선택" })).toHaveCount(0);
    expect(harness.unexpectedMutations).toEqual([]);

    harness.setInventoryAvailable(true);
    await failure.getByRole("button", { name: "다시 시도" }).click();
    await expect(page.getByRole("button", { name: "파일 관리자 모바일 파일.pdf 선택" })).toBeVisible();
    await expect(page.getByRole("button", { name: "추가", exact: true })).toBeEnabled();
    expect(harness.inventoryReads.length).toBeGreaterThan(1);
    expect(harness.unexpectedMutations).toEqual([]);
  });

  test("390px admin: 성공 뒤 재조회 실패는 캐시 선택과 트리 변경을 다시 잠근다", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-08-28T00:00:00Z") });
    const harness = await installStorageMocks(page, { role: "admin" });
    await page.goto(`${BASE}/workspace/storage/files`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const source = page.getByRole("button", { name: "파일 관리자 모바일 파일.pdf 선택" });
    await expect(source).toBeVisible({ timeout: 60_000 });
    await source.focus();
    await source.press("Space");
    await expect(page.getByRole("button", { name: "삭제", exact: true })).toBeVisible();
    const recursiveDeleteButtons = page.locator('button[aria-label="하위 포함 삭제"]');
    await expect(recursiveDeleteButtons).toHaveCount(3);

    const readsBeforeFailure = harness.inventoryReads.length;
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    harness.setInventoryAvailable(false);
    await page.clock.fastForward(10_100);
    await page.evaluate(() => {
      window.dispatchEvent(new Event("online"));
    });
    await expect.poll(() => harness.inventoryReads.length).toBeGreaterThan(readsBeforeFailure);

    const failure = page.getByRole("alert");
    await expect(failure).toContainText("저장소를 불러오지 못했습니다");
    await expect(page.getByRole("button", { name: "삭제", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "이동", exact: true })).toHaveCount(0);
    await expect(recursiveDeleteButtons).toHaveCount(0);
    expect(harness.unexpectedMutations).toEqual([]);

    harness.setInventoryAvailable(true);
    await failure.getByRole("button", { name: "다시 시도" }).click();
    await expect(source).toBeVisible();
    await expect(source).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("button", { name: "삭제", exact: true })).toHaveCount(0);
    expect(harness.unexpectedMutations).toEqual([]);
  });

  for (const surface of [
    {
      name: "admin",
      role: "admin" as const,
      route: "/workspace/storage/files",
      sourceName: "파일 관리자 모바일 파일.pdf 선택",
      scope: "admin" as const,
    },
    {
      name: "student storage",
      role: "teacher" as const,
      route: "/workspace/storage/students/PS-001",
      sourceName: "파일 학생 모바일 파일.pdf 선택",
      scope: "student" as const,
    },
  ]) {
    test(`390px ${surface.name}: background GET 보류 중 이동 대화상자를 잠그고 source 변경 성공은 즉시 닫는다`, async ({ page }) => {
      await page.clock.install({ time: new Date("2026-08-28T00:00:00Z") });
      const harness = await installStorageMocks(page, { role: surface.role });
      await page.goto(`${BASE}${surface.route}`, { waitUntil: "domcontentloaded", timeout: 45_000 });

      const { moveButton, dialog } = await openMoveDialog(page, surface.sourceName);
      await dialog.getByLabel("이동할 폴더").selectOption("201");
      await startHeldBackgroundInventoryRead(page, harness);
      await expect(dialog).toHaveCount(0);
      expect(harness.moveRequests).toEqual([]);

      harness.renameInventoryItem(surface.scope, "file", "301", "갱신된 모바일 파일.pdf");
      harness.releaseHeldInventoryRead();
      await expect(page.getByRole("status")).toContainText("저장소가 변경되어 이동 창을 닫았습니다");
      await expect(dialog).toHaveCount(0);
      await expect(moveButton).toBeFocused();
      expect(harness.moveRequests).toEqual([]);
      expect(harness.unexpectedMutations).toEqual([]);
    });
  }

  for (const surface of [
    {
      name: "admin",
      role: "owner" as const,
      route: "/workspace/storage/files",
      sourceName: "파일 관리자 모바일 파일.pdf 선택",
      confirmName: "선택 항목 삭제",
    },
    {
      name: "student storage",
      role: "owner" as const,
      route: "/workspace/storage/students/PS-001",
      sourceName: "파일 학생 모바일 파일.pdf 선택",
      confirmName: "선택 항목 삭제",
    },
    {
      name: "teacher storage",
      role: "owner" as const,
      route: "/workspace/mobile/storage",
      deleteName: "관리자 모바일 파일.pdf 삭제",
      confirmName: "파일 삭제",
    },
    {
      name: "teacher student inventory",
      role: "owner" as const,
      route: "/workspace/mobile/storage/inventory",
      deleteName: "학생 모바일 파일.pdf 삭제",
      confirmName: "파일 삭제",
      selectStudent: true,
    },
  ]) {
    test(`390px ${surface.name}: 열린 삭제 확인은 background GET 보류 중 mutation 0이다`, async ({ page }) => {
      await page.clock.install({ time: new Date("2026-08-28T00:00:00Z") });
      const harness = await installStorageMocks(page, { role: surface.role });
      await page.goto(`${BASE}${surface.route}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      if (surface.selectStudent) {
        await page.getByRole("button", { name: /학생 사용자/ }).click();
      }

      if (surface.sourceName) {
        const source = page.getByRole("button", { name: surface.sourceName });
        await expect(source).toBeVisible({ timeout: 60_000 });
        await source.press("Space");
        await page.getByRole("button", { name: "삭제", exact: true }).click();
      } else {
        const deleteButton = page.getByRole("button", { name: surface.deleteName! });
        await expect(deleteButton).toBeVisible({ timeout: 60_000 });
        await deleteButton.click();
      }
      const confirmDialog = page.getByRole("alertdialog", { name: surface.confirmName });
      await expect(confirmDialog).toBeVisible();

      await startHeldBackgroundInventoryRead(page, harness);
      if (surface.name === "teacher storage") {
        await expect(page.getByRole("button", { name: "폴더", exact: true })).toBeDisabled();
        await expect(page.getByRole("button", { name: "업로드", exact: true })).toBeDisabled();
      }
      if (surface.name === "teacher student inventory") {
        await expect(page.getByRole("button", { name: "업로드", exact: true })).toHaveCount(0);
        await expect(page.getByRole("button", { name: "학생 모바일 파일.pdf 삭제" })).toHaveCount(0);
      }
      await confirmDialog.getByRole("button", { name: "삭제", exact: true }).click();
      await page.clock.runFor(100);
      expect(harness.unexpectedMutations.filter((request) => request.startsWith("DELETE "))).toEqual([]);
      harness.releaseHeldInventoryRead();
    });
  }

  test("390px admin: 열린 삭제 확인은 재조회 실패 뒤 캐시 ID mutation을 실행하지 않는다", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-08-28T00:00:00Z") });
    const harness = await installStorageMocks(page, { role: "owner" });
    await page.goto(`${BASE}/workspace/storage/files`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const source = page.getByRole("button", { name: "파일 관리자 모바일 파일.pdf 선택" });
    await expect(source).toBeVisible({ timeout: 60_000 });
    await source.press("Space");
    await page.getByRole("button", { name: "삭제", exact: true }).click();
    await expect(page.getByRole("alertdialog", { name: "선택 항목 삭제" })).toBeVisible();

    await failInventoryBehindOpenConfirm(page, harness, "저장소를 불러오지 못했습니다");
  });

  test("390px admin: 열린 하위 폴더 삭제 확인도 재조회 실패 뒤 mutation 0을 유지한다", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-08-28T00:00:00Z") });
    const harness = await installStorageMocks(page, { role: "owner" });
    await page.goto(`${BASE}/workspace/storage/files`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const recursiveDelete = page.locator('button[aria-label="하위 포함 삭제"]').first();
    await expect(recursiveDelete).toHaveCount(1, { timeout: 60_000 });
    await recursiveDelete.dispatchEvent("click");
    await expect(page.getByRole("alertdialog", { name: "하위 포함 폴더 영구 삭제" })).toBeVisible();

    await failInventoryBehindOpenConfirm(page, harness, "저장소를 불러오지 못했습니다", "전부 삭제");
  });

  test("390px admin: 열린 일괄 matchup 확인도 재조회 실패 뒤 mutation 0을 유지한다", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-08-28T00:00:00Z") });
    const harness = await installStorageMocks(page, { role: "owner" });
    await page.goto(`${BASE}/workspace/storage/files`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const source = page.getByRole("button", { name: "파일 관리자 모바일 파일.pdf 선택" });
    await expect(source).toBeVisible({ timeout: 60_000 });
    await source.press("Space");
    await page.locator('[data-testid="storage-bulk-promote-matchup"]').click();
    await expect(page.getByRole("alertdialog", { name: "선택 파일을 매치업으로 등록" })).toBeVisible();

    await failInventoryBehindOpenConfirm(page, harness, "저장소를 불러오지 못했습니다", "등록");
  });

  test("390px student storage: 열린 삭제 확인도 재조회 실패 뒤 mutation 0을 유지한다", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-08-28T00:00:00Z") });
    const harness = await installStorageMocks(page, { role: "owner" });
    await page.goto(`${BASE}/workspace/storage/students/PS-001`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const source = page.getByRole("button", { name: "파일 학생 모바일 파일.pdf 선택" });
    await expect(source).toBeVisible({ timeout: 60_000 });
    await source.press("Space");
    await page.getByRole("button", { name: "삭제", exact: true }).click();
    await expect(page.getByRole("alertdialog", { name: "선택 항목 삭제" })).toBeVisible();

    await failInventoryBehindOpenConfirm(page, harness, "학생 저장소를 불러오지 못했습니다");
  });

  test("390px teacher storage: 열린 파일 삭제 확인은 재조회 실패 뒤 mutation 0을 유지한다", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-08-28T00:00:00Z") });
    const harness = await installStorageMocks(page, { role: "owner" });
    await page.goto(`${BASE}/workspace/mobile/storage`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const deleteButton = page.getByRole("button", { name: "관리자 모바일 파일.pdf 삭제" });
    await expect(deleteButton).toBeVisible({ timeout: 60_000 });
    await deleteButton.click();
    await expect(page.getByRole("alertdialog", { name: "파일 삭제" })).toBeVisible();

    await failInventoryBehindOpenConfirm(page, harness, "자료 저장소를 불러오지 못했습니다");
  });

  test("390px teacher storage: 열린 파일 삭제 확인은 성공 재조회 세대 뒤 mutation 0을 유지한다", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-08-28T00:00:00Z") });
    const harness = await installStorageMocks(page, { role: "owner" });
    await page.goto(`${BASE}/workspace/mobile/storage`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const deleteButton = page.getByRole("button", { name: "관리자 모바일 파일.pdf 삭제" });
    await expect(deleteButton).toBeVisible({ timeout: 60_000 });
    await page.locator('input[type="file"]').setInputFiles({
      name: "refreshed-file.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("refreshed"),
    });
    await deleteButton.dispatchEvent("click");
    const confirmDialog = page.getByRole("alertdialog", { name: "파일 삭제" });
    await expect(confirmDialog).toBeVisible();

    const readsBeforeRefresh = harness.inventoryReads.length;
    // Simulate a late completion behind the inert parent; ordinary pointer input is blocked.
    await page.getByRole("dialog", { name: "업로드 정보", includeHidden: true }).getByRole("button", { name: "업로드", exact: true, includeHidden: true }).dispatchEvent("click");
    await expect.poll(() => harness.inventoryReads.length).toBeGreaterThan(readsBeforeRefresh);
    await expect(page.getByText("새로고침 파일.pdf", { exact: true })).toBeAttached();
    await page.clock.runFor(100);
    await new Promise<void>((resolve) => setTimeout(resolve, 300));
    await confirmDialog.getByRole("button", { name: "삭제", exact: true }).click();
    await page.clock.runFor(100);
    await new Promise<void>((resolve) => setTimeout(resolve, 200));
    expect(harness.unexpectedMutations.filter((request) => request.startsWith("DELETE "))).toEqual([]);
  });

  test("390px teacher student inventory: 열린 파일 삭제 확인도 재조회 실패 뒤 mutation 0을 유지한다", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-08-28T00:00:00Z") });
    const harness = await installStorageMocks(page, { role: "owner" });
    await page.goto(`${BASE}/workspace/mobile/storage/inventory`, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await page.getByRole("button", { name: /학생 사용자/ }).click();

    const deleteButton = page.getByRole("button", { name: "학생 모바일 파일.pdf 삭제" });
    await expect(deleteButton).toBeVisible({ timeout: 60_000 });
    await deleteButton.click();
    await expect(page.getByRole("alertdialog", { name: "파일 삭제" })).toBeVisible();

    await failInventoryBehindOpenConfirm(page, harness, "학생 자료를 불러오지 못했습니다");
  });

  test("390px teacher student inventory: 열린 파일 삭제 확인은 성공 재조회 세대 뒤 mutation 0을 유지한다", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-08-28T00:00:00Z") });
    const harness = await installStorageMocks(page, { role: "owner" });
    await page.goto(`${BASE}/workspace/mobile/storage/inventory`, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await page.getByRole("button", { name: /학생 사용자/ }).click();

    const deleteButton = page.getByRole("button", { name: "학생 모바일 파일.pdf 삭제" });
    await expect(deleteButton).toBeVisible({ timeout: 60_000 });
    await page.locator('input[type="file"]').setInputFiles({
      name: "refreshed-file.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("refreshed"),
    });
    await deleteButton.dispatchEvent("click");
    const confirmDialog = page.getByRole("alertdialog", { name: "파일 삭제" });
    await expect(confirmDialog).toBeVisible();

    const readsBeforeRefresh = harness.inventoryReads.length;
    // Simulate a late completion behind the inert parent; ordinary pointer input is blocked.
    await page.getByRole("dialog", { name: "업로드 정보", includeHidden: true }).getByRole("button", { name: "업로드", exact: true, includeHidden: true }).dispatchEvent("click");
    await expect.poll(() => harness.inventoryReads.length).toBeGreaterThan(readsBeforeRefresh);
    await expect(page.getByText("새로고침 파일.pdf", { exact: true })).toBeAttached();
    await page.clock.runFor(100);
    await new Promise<void>((resolve) => setTimeout(resolve, 300));
    await confirmDialog.getByRole("button", { name: "삭제", exact: true }).click();
    await page.clock.runFor(100);
    await new Promise<void>((resolve) => setTimeout(resolve, 200));
    expect(harness.unexpectedMutations.filter((request) => request.startsWith("DELETE "))).toEqual([]);
  });

  test("390px matchup: 저장소 조회 실패를 alert로 알리고 재시도 성공 전 mutation 0을 유지한다", async ({ page }) => {
    const harness = await installStorageMocks(page, {
      role: "owner",
      inventoryInitiallyAvailable: false,
    });
    await page.goto(`${BASE}/workspace/storage/matchup`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    await page.locator('[data-testid="matchup-category-menu-trigger"]').first().dispatchEvent("click");
    await page.getByRole("menuitem", { name: "저장소에서 가져오기" }).dispatchEvent("click");
    const modal = page.locator('[data-testid="matchup-promote-modal"]');
    const failure = modal.getByRole("alert");
    await expect(failure).toContainText("저장소를 불러오지 못했습니다", { timeout: 60_000 });
    await expect(modal.locator('[data-testid="matchup-promote-submit"]')).toBeDisabled();
    expect(harness.unexpectedMutations).toEqual([]);

    const retryButton = failure.getByRole("button", { name: "다시 시도" });
    expect((await retryButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    harness.setInventoryAvailable(true);
    await retryButton.click();
    await expect(modal.locator('[data-testid="matchup-promote-row"]')).toHaveCount(1);
    expect(harness.unexpectedMutations).toEqual([]);
  });

  test("390px teacher: 내 자료 조회 실패 중 폴더·업로드를 잠그고 재시도한다", async ({ page }) => {
    const harness = await installStorageMocks(page, {
      role: "teacher",
      inventoryInitiallyAvailable: false,
    });
    await page.goto(`${BASE}/workspace/mobile/storage`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const failure = page.getByRole("alert");
    await expect(failure).toContainText("자료 저장소를 불러오지 못했습니다", { timeout: 60_000 });
    await expect(page.getByRole("button", { name: "폴더", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "업로드", exact: true })).toBeDisabled();
    expect(harness.unexpectedMutations).toEqual([]);

    harness.setInventoryAvailable(true);
    await failure.getByRole("button", { name: "다시 시도" }).click();
    await expect(page.getByText("관리자 모바일 파일.pdf", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "폴더", exact: true })).toBeEnabled();
    await expect(page.getByRole("button", { name: "업로드", exact: true })).toBeEnabled();
    expect(harness.unexpectedMutations).toEqual([]);
  });

  test("390px teacher: 학생 자료 조회 실패 중 업로드를 숨기고 같은 학생 범위로 재시도한다", async ({ page }) => {
    const harness = await installStorageMocks(page, {
      role: "teacher",
      inventoryInitiallyAvailable: false,
    });
    await page.goto(`${BASE}/workspace/mobile/storage/inventory`, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await page.getByRole("button", { name: /학생 사용자/ }).click();

    const failure = page.getByRole("alert");
    await expect(failure).toContainText("학생 자료를 불러오지 못했습니다", { timeout: 60_000 });
    await expect(page.getByRole("button", { name: "업로드", exact: true })).toHaveCount(0);
    expect(harness.unexpectedMutations).toEqual([]);

    harness.setInventoryAvailable(true);
    await failure.getByRole("button", { name: "다시 시도" }).click();
    await expect(page.getByText("학생 모바일 파일.pdf", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "업로드", exact: true })).toBeVisible();
    expect(harness.inventoryReads).toContainEqual({ scope: "student", studentPs: "PS-001" });
    expect(harness.unexpectedMutations).toEqual([]);
  });

  test("390px student: 자료함 조회 실패를 빈 상태로 표시하지 않고 재시도 전 변경을 잠근다", async ({ page }) => {
    const harness = await installStorageMocks(page, {
      role: "student",
      inventoryInitiallyAvailable: false,
    });
    await page.goto(`${BASE}/student/inventory`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const failure = page.getByRole("alert");
    await expect(failure).toContainText("자료함을 불러오지 못했습니다", { timeout: 60_000 });
    await expect(page.getByRole("button", { name: "새 폴더", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "파일 업로드", exact: true })).toHaveCount(0);
    expect(harness.unexpectedMutations).toEqual([]);

    harness.setInventoryAvailable(true);
    await failure.getByRole("button", { name: "다시 시도" }).click();
    await expect(page.getByText("학생 모바일 파일.pdf", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "새 폴더", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "파일 업로드", exact: true })).toBeVisible();
    expect(harness.unexpectedMutations).toEqual([]);
  });

  test("390px parent: 선택 자녀 자료함 업로드가 저장되고 reload 뒤 유지된다", async ({ page }) => {
    const harness = await installStorageMocks(page, { role: "parent" });
    await page.goto(`${BASE}/student/inventory`, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await expect(page.getByText("학부모 계정은 열람만 가능합니다.")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "파일 업로드", exact: true })).toBeVisible();
    await page.locator('input[type="file"]').setInputFiles({
      name: "parent-upload.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("parent-selected-child"),
    });
    await expect(page.getByText("새로고침 파일.pdf", { exact: true })).toBeVisible();
    expect(harness.studentWriteHeaders).toEqual(["901"]);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText("새로고침 파일.pdf", { exact: true })).toBeVisible();
    await expectNoDocumentOverflow(page);
    expect(harness.unexpectedMutations).toEqual([]);
  });

  test("390px owner: 키보드 선택, Escape 포커스 복원, 파일 이동 payload를 보존한다", async ({ page }) => {
    const harness = await installStorageMocks(page, { role: "owner" });
    await page.goto(`${BASE}/workspace/storage/files`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const { moveButton, dialog } = await openMoveDialog(page, "파일 관리자 모바일 파일.pdf 선택");
    const destination = dialog.getByLabel("이동할 폴더");
    await expect(destination.locator('option[value="__storage_root__"]')).toHaveAttribute("disabled", "");
    await destination.selectOption("201");

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(moveButton).toBeFocused();
    expect(harness.moveRequests).toEqual([]);

    await moveButton.press("Enter");
    const reopened = page.getByRole("dialog", { name: "저장소 항목 이동" });
    await reopened.getByLabel("이동할 폴더").selectOption("201");
    await reopened.getByRole("button", { name: "이동", exact: true }).click();

    await expect.poll(() => harness.moveRequests).toEqual([{
      scope: "admin",
      type: "file",
      source_id: "301",
      target_folder_id: "201",
    }]);
    await expect(reopened).toHaveCount(0);
    await expect(page.getByRole("button", { name: "파일 관리자 모바일 파일.pdf 선택" })).toHaveCount(0);
    expect(harness.unexpectedMutations).toEqual([]);
    await expectNoDocumentOverflow(page);
  });

  test("390px admin: 다중 선택은 추정하지 않고 폴더 자신·하위를 목적지에서 제외한다", async ({ page }) => {
    const harness = await installStorageMocks(page, { role: "admin" });
    await page.goto(`${BASE}/workspace/storage/files`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const folder = page.getByRole("button", { name: "폴더 관리자 원본 폴더 선택" });
    const file = page.getByRole("button", { name: "파일 관리자 모바일 파일.pdf 선택" });
    await folder.click();
    await file.click({ modifiers: ["Control"] });
    await expect(page.getByText("2개 선택", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "이동", exact: true })).toHaveCount(0);
    expect(harness.moveRequests).toEqual([]);

    await page.getByRole("button", { name: "선택 해제" }).click();
    const { dialog } = await openMoveDialog(page, "폴더 관리자 원본 폴더 선택");
    const destination = dialog.getByLabel("이동할 폴더");
    await expect(destination.locator('option[value="__storage_root__"]')).toHaveAttribute("disabled", "");
    await expect(destination.locator('option[value="101"]')).toHaveAttribute("disabled", "");
    await expect(destination.locator('option[value="102"]')).toHaveAttribute("disabled", "");
    await expect(destination.locator('option[value="201"]')).not.toHaveAttribute("disabled", "");
    await destination.selectOption("201");
    await dialog.getByRole("button", { name: "이동", exact: true }).click();

    await expect.poll(() => harness.moveRequests).toEqual([{
      scope: "admin",
      type: "folder",
      source_id: "101",
      target_folder_id: "201",
    }]);
    expect(harness.unexpectedMutations).toEqual([]);
    await expectNoDocumentOverflow(page);
  });

  test("390px teacher: 학생 파일과 폴더 이동은 정확한 student_ps 범위를 유지한다", async ({ page }) => {
    const harness = await installStorageMocks(page, { role: "teacher" });
    await page.goto(`${BASE}/workspace/storage/students/PS-001`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    let opened = await openMoveDialog(page, "파일 학생 모바일 파일.pdf 선택");
    await opened.dialog.getByLabel("이동할 폴더").selectOption("201");
    await opened.dialog.getByRole("button", { name: "이동", exact: true }).click();
    await expect.poll(() => harness.moveRequests).toHaveLength(1);

    opened = await openMoveDialog(page, "폴더 학생 원본 폴더 선택");
    await opened.dialog.getByLabel("이동할 폴더").selectOption("201");
    await opened.dialog.getByRole("button", { name: "이동", exact: true }).click();

    await expect.poll(() => harness.moveRequests).toEqual([
      {
        scope: "student",
        type: "file",
        source_id: "301",
        target_folder_id: "201",
        student_ps: "PS-001",
      },
      {
        scope: "student",
        type: "folder",
        source_id: "101",
        target_folder_id: "201",
        student_ps: "PS-001",
      },
    ]);
    expect(harness.inventoryReads).toContainEqual({ scope: "student", studentPs: "PS-001" });
    expect(harness.unexpectedMutations).toEqual([]);
    await expectNoDocumentOverflow(page);
  });

  test("390px admin: 409 충돌은 기존 이름 변경 선택으로만 정확히 재시도한다", async ({ page }) => {
    const harness = await installStorageMocks(page, { role: "admin", moveReplies: ["conflict", "success"] });
    await page.goto(`${BASE}/workspace/storage/files`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const { dialog } = await openMoveDialog(page, "파일 관리자 모바일 파일.pdf 선택");
    await dialog.getByLabel("이동할 폴더").selectOption("201");
    await dialog.getByRole("button", { name: "이동", exact: true }).click();

    await expect(page.getByText("이름 충돌", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "이름 변경", exact: true }).click();
    await expect.poll(() => harness.moveRequests).toEqual([
      { scope: "admin", type: "file", source_id: "301", target_folder_id: "201" },
      { scope: "admin", type: "file", source_id: "301", target_folder_id: "201", on_duplicate: "rename" },
    ]);
    expect(harness.unexpectedMutations).toEqual([]);
  });

  for (const surface of [
    {
      name: "admin",
      role: "admin" as const,
      route: "/workspace/storage/files",
      sourceName: "파일 관리자 모바일 파일.pdf 선택",
      failureText: "저장소를 불러오지 못했습니다",
    },
    {
      name: "student storage",
      role: "teacher" as const,
      route: "/workspace/storage/students/PS-001",
      sourceName: "파일 학생 모바일 파일.pdf 선택",
      failureText: "학생 저장소를 불러오지 못했습니다",
    },
  ]) {
    test(`390px ${surface.name}: 보류된 이동 409는 더 최신 조회 503을 지우거나 stale 충돌 mutation을 열지 않는다`, async ({ page }) => {
      await page.clock.install({ time: new Date("2026-08-28T00:00:00Z") });
      const harness = await installStorageMocks(page, {
        role: surface.role,
        moveReplies: ["conflict"],
        holdFirstMoveConflict: true,
      });
      await page.goto(`${BASE}${surface.route}`, { waitUntil: "domcontentloaded", timeout: 45_000 });

      const { dialog } = await openMoveDialog(page, surface.sourceName);
      await dialog.getByLabel("이동할 폴더").selectOption("201");
      await dialog.getByRole("button", { name: "이동", exact: true }).click();
      await expect.poll(() => harness.moveRequests).toHaveLength(1);

      const readsBeforeFailure = harness.inventoryReads.length;
      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      harness.setInventoryAvailable(false);
      await page.clock.fastForward(10_100);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect.poll(() => harness.inventoryReads.length).toBeGreaterThan(readsBeforeFailure);
      const readFailure = page.getByRole("alert").filter({ hasText: surface.failureText });
      await expect(readFailure).toBeVisible();

      harness.releaseHeldMove();
      await expect(readFailure).toBeVisible();
      await expect(page.getByText("이름 충돌", { exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "덮어쓰기", exact: true })).toHaveCount(0);
      expect(harness.moveRequests).toHaveLength(1);
      expect(harness.unexpectedMutations).toEqual([]);
    });
  }

  for (const surface of [
    {
      name: "admin",
      role: "admin" as const,
      route: "/workspace/storage/files",
      sourceName: "파일 관리자 모바일 파일.pdf 선택",
      scope: "admin" as const,
      reply: "conflict" as const,
    },
    {
      name: "student storage",
      role: "teacher" as const,
      route: "/workspace/storage/students/PS-001",
      sourceName: "파일 학생 모바일 파일.pdf 선택",
      scope: "student" as const,
      reply: "error" as const,
    },
  ]) {
    test(`390px ${surface.name}: 성공 재조회로 source가 사라지면 보류된 이동 실패 뒤 stale 대화상자 재시도 mutation 0이다`, async ({ page }) => {
      await page.clock.install({ time: new Date("2026-08-28T00:00:00Z") });
      const harness = await installStorageMocks(page, {
        role: surface.role,
        moveReplies: [surface.reply],
        holdFirstMoveReply: true,
      });
      await page.goto(`${BASE}${surface.route}`, { waitUntil: "domcontentloaded", timeout: 45_000 });

      const { dialog } = await openMoveDialog(page, surface.sourceName);
      await dialog.getByLabel("이동할 폴더").selectOption("201");
      await dialog.getByRole("button", { name: "이동", exact: true }).click();
      await expect.poll(() => harness.moveRequests).toHaveLength(1);

      const readsBeforeRefresh = harness.inventoryReads.length;
      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      harness.removeInventoryItem(surface.scope, "file", "301");
      await page.clock.fastForward(10_100);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect.poll(() => harness.inventoryReads.length).toBeGreaterThan(readsBeforeRefresh);

      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole("status")).toContainText("저장소가 변경되어 이동 창을 닫았습니다");

      harness.releaseHeldMove();
      await page.clock.runFor(100);
      expect(harness.moveRequests).toHaveLength(1);
      await expect(dialog).toHaveCount(0);
      expect(harness.unexpectedMutations).toEqual([]);
    });
  }

  test("390px admin: 5xx는 원래 위치를 복구하고 같은 대화상자에서 재시도한다", async ({ page }) => {
    const harness = await installStorageMocks(page, { role: "admin", moveReplies: ["error", "success"] });
    await page.goto(`${BASE}/workspace/storage/files`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const { dialog } = await openMoveDialog(page, "파일 관리자 모바일 파일.pdf 선택");
    await dialog.getByLabel("이동할 폴더").selectOption("201");
    const submit = dialog.getByRole("button", { name: "이동", exact: true });
    await submit.click();

    await expect.poll(() => harness.moveRequests).toHaveLength(1);
    await expect(dialog).toBeVisible();
    await expect(submit).toBeEnabled();
    await expect(page.getByRole("button", { name: "파일 관리자 모바일 파일.pdf 선택" })).toBeAttached();

    await submit.click();
    await expect.poll(() => harness.moveRequests).toHaveLength(2);
    await expect(dialog).toHaveCount(0);
    expect(harness.moveRequests[0]).toEqual(harness.moveRequests[1]);
    expect(harness.unexpectedMutations).toEqual([]);
  });

  test("390px: 이동 가능한 목적지가 없으면 명시 상태와 mutation 0을 유지한다", async ({ page }) => {
    const harness = await installStorageMocks(page, { role: "owner", includeTarget: false });
    await page.goto(`${BASE}/workspace/storage/files`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const { dialog } = await openMoveDialog(page, "폴더 관리자 원본 폴더 선택");
    await expect(dialog.getByText("현재 항목을 옮길 수 있는 다른 폴더가 없습니다.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "이동", exact: true })).toBeDisabled();
    expect(harness.moveRequests).toEqual([]);
  });

  for (const role of ["student", "parent"] as const) {
    test(`390px ${role}: 통합 저장소 권한 밖에서는 조회·이동하지 않는다`, async ({ page }) => {
      const harness = await installStorageMocks(page, { role });
      await page.goto(`${BASE}/workspace/storage/files`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await expect(page).toHaveURL(/\/student(?:\/|$)/);
      expect(harness.inventoryReads).toEqual([]);
      expect(harness.moveRequests).toEqual([]);
      expect(harness.unexpectedMutations).toEqual([]);
    });
  }
});

test.describe("저장소 데스크톱 drag 계약", () => {
  test.use({ viewport: { width: 1366, height: 900 }, serviceWorkers: "block" });

  for (const scope of ["admin", "student"] as const) {
    test(`${scope} 여러 파일 선택 후 이동하면 남은 파일만 확인하고 삭제한다`, async ({ page }) => {
      const harness = await installStorageMocks(page, {
        extraFile: true, deleteReply: "success", holdFirstMoveReply: true,
      });
      const route = scope === "admin" ? "/workspace/storage/files" : "/workspace/storage/students/PS-001";
      const label = scope === "admin" ? "관리자" : "학생";
      await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded" });
      const retained = page.getByRole("button", { name: `파일 ${label} 모바일 파일.pdf 선택` });
      const moving = page.getByRole("button", { name: "파일 옮길 학습지.pdf 선택" });
      const destination = page.getByRole("button", { name: `폴더 ${label} 이동 대상 선택` });
      await retained.press("Space");
      await moving.click({ modifiers: ["Control"] });
      await expect(page.getByText("2개 선택", { exact: true })).toBeVisible();
      const remove = page.getByRole("button", { name: "삭제", exact: true });
      try {
        await moving.dragTo(destination);
        await expect.poll(() => harness.moveRequests.length).toBe(1);
        await expect(remove).toBeDisabled();
        expect(harness.deleteRequests).toEqual([]);
      } finally {
        harness.releaseHeldMove();
      }
      await expect(remove).toBeEnabled();
      await expect(retained).toHaveAttribute("aria-pressed", "true");
      await expect(moving).toHaveCount(0);
      await remove.click();
      const dialog = page.getByRole("alertdialog", { name: "선택 항목 삭제" });
      await expect(dialog).toContainText("파일 1개");
      await expect(dialog).toContainText(`${label} 모바일 파일.pdf`);
      await expect(dialog).not.toContainText("옮길 학습지.pdf");
      await dialog.getByRole("button", { name: "삭제", exact: true }).click();
      await expect(retained).toHaveCount(0);
      expect(harness.deleteRequests).toEqual([{
        scope, type: "file", id: "301", recursive: false, studentPs: scope === "student" ? "PS-001" : null,
      }]);
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.locator("aside").getByTitle(`${label} 이동 대상`, { exact: true }).click();
      await expect(moving).toHaveAttribute("aria-pressed", "false");
      expect(harness.unexpectedMutations).toEqual([]);
    });
  }

  test("1366px staff: 기존 draggable과 drag payload를 그대로 유지한다", async ({ page }) => {
    const harness = await installStorageMocks(page, { role: "staff" });
    await page.goto(`${BASE}/workspace/storage/files`, { waitUntil: "domcontentloaded", timeout: 45_000 });

    const source = page.getByRole("button", { name: "파일 관리자 모바일 파일.pdf 선택" });
    const target = page.getByRole("button", { name: "폴더 관리자 이동 대상 선택" });
    await expect(source).toHaveAttribute("draggable", "true");
    await expect(target).toHaveAttribute("draggable", "true");
    await source.click({ modifiers: ["Control"] });
    await expect(source).toHaveAttribute("aria-pressed", "true");
    await source.dragTo(target);

    await expect.poll(() => harness.moveRequests).toEqual([{
      scope: "admin",
      type: "file",
      source_id: "301",
      target_folder_id: "201",
    }]);
    await expect(source).toHaveCount(0);
    await expect(page.getByTestId("storage-add")).toBeEnabled();
    await expect(page.getByRole("button", { name: "선택 해제", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "삭제", exact: true })).toHaveCount(0);
    await target.press("Space");
    await expect(page.getByText("1개 선택", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "선택 해제", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "파일 작업" })).toHaveCount(0);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("navigation", { name: "저장소 폴더" }).getByTitle("관리자 이동 대상").click();
    await expect(source).toHaveAttribute("aria-pressed", "false");
    expect(harness.deleteRequests).toEqual([]);
    expect(harness.unexpectedMutations).toEqual([]);
    await expectNoDocumentOverflow(page);
  });
});

for (const width of [1366, 1100, 390]) {
  test.describe(`저장소 폴더 탐색 ${width}px @storage-folder-tree`, () => {
    test.use({ viewport: { width, height: 900 }, serviceWorkers: "block" });

    test("상위 경로 검색, 접힘 복원, 선택한 하위 폴더와 경로 동기화", async ({ page }, info) => {
      const harness = await installStorageMocks(page);
      await page.goto(`${BASE}/workspace/storage/files`, { waitUntil: "domcontentloaded" });
      const tree = page.getByRole("navigation", { name: "저장소 폴더", exact: true });
      const search = tree.getByRole("searchbox", { name: "폴더 검색" });
      const child = tree.getByTitle("관리자 하위 폴더", { exact: true });
      const other = tree.getByTitle("관리자 이동 대상", { exact: true });
      const file = page.getByRole("button", { name: "파일 관리자 모바일 파일.pdf 선택" });
      await file.press("Space");
      await expect(page.getByRole("group", { name: "선택한 항목", exact: true })).toContainText("관리자 모바일 파일.pdf");
      await info.attach(`storage-selected-${width}.png`, { body: await page.screenshot({ animations: "disabled" }), contentType: "image/png" });
      const toggle = tree.getByRole("button", { name: "관리자 원본 폴더 접기" });
      const parent = tree.getByTitle("관리자 원본 폴더", { exact: true });
      await expect(toggle).toBeVisible();
      const arrow = await toggle.boundingBox();
      const label = await parent.boundingBox();
      expect(arrow!.x + arrow!.width).toBeLessThanOrEqual(label!.x);
      expect(arrow!.width).toBeGreaterThanOrEqual(width === 390 ? 44 : 30);
      await toggle.press("Enter");
      await expect(child).toHaveCount(0);
      await expect(parent).not.toHaveAttribute("aria-current", "page");
      await search.fill("원본 하위");
      await expect(tree.getByTitle("관리자 원본 폴더", { exact: true })).toBeVisible();
      await expect(child).toBeVisible();
      await expect(other).toHaveCount(0);
      await expect(file).toHaveAttribute("aria-pressed", "true");
      await search.fill("일치하지 않는 이름");
      await expect(tree.getByRole("status")).toHaveText("일치하는 폴더가 없습니다.");
      await search.press("Escape");
      await expect(search).toHaveValue("");
      await expect(child).toHaveCount(0);
      await expect(other).toBeVisible();

      await search.fill("하위");
      await child.press("Enter");
      await tree.getByRole("button", { name: "검색어 지우기" }).click();
      await expect(search).toBeFocused();
      await expect(child).toHaveAttribute("aria-current", "page");
      await expect(page.getByTestId("storage-selection-move")).toHaveCount(0);
      const path = page.getByRole("navigation", { name: "경로", exact: true });
      await expect(path.getByRole("button")).toHaveText(["내 저장소", "관리자 원본 폴더", "관리자 하위 폴더"]);
      await info.attach(`storage-tree-${width}.png`, { body: await page.screenshot({ animations: "disabled" }), contentType: "image/png" });
      await path.getByRole("button", { name: "관리자 원본 폴더" }).click();
      await page.getByRole("button", { name: "폴더 관리자 하위 폴더 선택" }).press("Space");
      await path.getByRole("button", { name: "내 저장소" }).click();
      await expect(file).toHaveAttribute("aria-pressed", "false");
      await expect(page.getByRole("button", { name: "선택 해제" })).toHaveCount(0);
      await expectNoDocumentOverflow(page);
      expect(harness.moveRequests).toEqual([]);
      expect(harness.unexpectedMutations).toEqual([]);
    });

    test("학생을 바꾸면 이전 학생의 검색과 폴더 위치를 초기화한다", async ({ page }) => {
      const harness = await installStorageMocks(page, { withSiblingInventory: true });
      await page.goto(`${BASE}/workspace/storage/students/PS-001`, { waitUntil: "domcontentloaded" });
      const tree = page.getByRole("navigation", { name: "학생 인벤토리 폴더" });
      const search = tree.getByRole("searchbox", { name: "폴더 검색" });
      await search.fill("하위");
      await tree.getByTitle("학생 하위 폴더", { exact: true }).click();
      await expect(tree.getByTitle("학생 하위 폴더", { exact: true })).toHaveAttribute("aria-current", "page");
      await page.getByRole("button", { name: "다른 학생 사용자 PS-002" }).click();
      await expect(page.getByRole("button", { name: "파일 다른 학생 모바일 파일.pdf 선택" })).toBeVisible();
      await expect(search).toHaveValue("");
      await expect(tree.getByTitle("학생 하위 폴더", { exact: true })).toHaveCount(0);
      await expect(tree.getByRole("button", { name: "하위 포함 삭제" })).toHaveCount(0);
      await expectNoDocumentOverflow(page);
      expect(harness.unexpectedMutations).toEqual([]);
    });
  });
}

for (const width of [1366, 390]) {
  test.describe(`inventory deletion ${width}px @inventory-delete-durability`, () => {
    test.use({ viewport: { width, height: 900 }, serviceWorkers: "block" });
    for (const scope of ["admin", "student"] as const) {
      for (const [entry, reply] of [["menu", "success"], ["menu", "partial"], ["toolbar", "success"], ["toolbar", "partial"]] as const) {
        test(`${scope} file ${entry} ${reply}: visible result and authoritative reload`, async ({ page }, testInfo) => {
          const harness = await installStorageMocks(page, { role: "owner", deleteReply: reply });
          const route = scope === "admin" ? "/workspace/storage/files" : "/workspace/storage/students/PS-001";
          const label = `파일 ${scope === "admin" ? "관리자" : "학생"} 모바일 파일.pdf 선택`;
          await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded" });
          const file = page.getByRole("button", { name: label, exact: true });
          await expect(file).toBeVisible();
          await file.click();
          if (entry === "menu") {
            await page.getByRole("button", { name: "파일 작업", exact: true }).click();
            await expect(page.getByRole("dialog", { name: "파일 작업" })).toBeVisible();
            await page.getByRole("button", { name: "삭제하기", exact: true }).click();
          } else {
            await page.getByRole("button", { name: "삭제", exact: true }).click();
          }
          const readsBefore = harness.inventoryReads.length;
          const response = page.waitForResponse((item) => item.request().method() === "DELETE" && new URL(item.url()).pathname.endsWith("/files/301/"));
          const confirmation = page.getByRole("alertdialog", { name: entry === "menu" ? "파일 삭제" : "선택 항목 삭제" });
          await expect(confirmation).toContainText(scope === "admin" ? "관리자 모바일 파일.pdf" : "학생 모바일 파일.pdf");
          await confirmation.getByRole("button", { name: "삭제", exact: true }).click();
          expect((await response).status()).toBe(reply === "partial" ? 502 : 204);
          if (reply === "partial") {
            const notice = page.locator(".ant-message-notice").filter({ hasText: "목록에서 삭제되었습니다. 원본 파일 정리는 재시도 대기 중입니다." });
            await expect(notice).toBeVisible();
            await notice.screenshot({ path: testInfo.outputPath("partial-notice.png"), animations: "disabled" });
          }
          await expect.poll(() => harness.inventoryReads.length).toBeGreaterThan(readsBefore);
          await expect(file).toHaveCount(0);
          await expect(page.getByRole("button", { name: "삭제하기", exact: true })).toHaveCount(0);
          await expectNoDocumentOverflow(page);
          await page.screenshot({ path: testInfo.outputPath("delete-result.png"), fullPage: true });
          await page.reload({ waitUntil: "domcontentloaded" });
          await expect(page.getByRole("button", { name: "추가", exact: true })).toBeEnabled();
          await expect(file).toHaveCount(0);
          expect(harness.deleteRequests).toEqual([{ scope, studentPs: scope === "student" ? "PS-001" : null, type: "file", id: "301", recursive: false }]);
          expect(harness.unexpectedMutations).toEqual([]);
        });
      }
    }
    for (const reply of ["success", "partial"] as const) {
      test(`recursive folder ${reply}: visible result and authoritative reload`, async ({ page }, testInfo) => {
        const harness = await installStorageMocks(page, { role: "owner", deleteReply: reply, deleteTarget: "folder" });
        await page.goto(`${BASE}/workspace/storage/files`, { waitUntil: "domcontentloaded" });
        const folder = page.getByRole("button", { name: "폴더 관리자 원본 폴더 선택", exact: true });
        await expect(folder).toBeVisible();
        if (reply === "partial") {
          const treeFolder = page.locator("aside").getByTitle("관리자 원본 폴더", { exact: true });
          await treeFolder.click();
          await expect(page.getByRole("button", { name: "파일 관리자 모바일 파일.pdf 선택" })).toBeVisible();
          const treeDelete = page.getByRole("group", { name: "관리자 원본 폴더 작업" })
            .getByRole("button", { name: "하위 포함 삭제", exact: true });
          await treeDelete.focus();
          await treeDelete.press("Enter");
        } else {
          await folder.press("Space");
          await page.getByRole("button", { name: "삭제", exact: true }).click();
        }
        const readsBefore = harness.inventoryReads.length;
        const response = page.waitForResponse((item) => item.request().method() === "DELETE" && new URL(item.url()).pathname.endsWith("/folders/101/"));
        await page.getByRole("alertdialog", { name: reply === "partial" ? "하위 포함 폴더 영구 삭제" : "하위 포함 영구 삭제" }).getByRole("button", { name: "전부 삭제", exact: true }).click();
        expect((await response).status()).toBe(reply === "partial" ? 502 : 200);
        if (reply === "partial") {
          const notice = page.locator(".ant-message-notice").filter({ hasText: "목록에서 삭제되었습니다. 원본 파일 정리는 재시도 대기 중입니다." });
          await expect(notice).toBeVisible();
          await notice.screenshot({ path: testInfo.outputPath("partial-notice.png"), animations: "disabled" });
        }
        else await expect(page.locator(".ant-message-notice").filter({ hasText: "폴더 1개 삭제 완료" })).toBeVisible();
        await expect.poll(() => harness.inventoryReads.length).toBeGreaterThan(readsBefore);
        await expect(folder).toHaveCount(0);
        await expect(page.getByRole("button", { name: "폴더 관리자 이동 대상 선택", exact: true })).toBeVisible();
        await expectNoDocumentOverflow(page);
        await page.screenshot({ path: testInfo.outputPath("delete-result.png"), fullPage: true });
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(page.getByRole("button", { name: "추가", exact: true })).toBeEnabled();
        await expect(folder).toHaveCount(0);
        expect(harness.deleteRequests).toEqual([{ scope: "admin", studentPs: null, type: "folder", id: "101", recursive: true }]);
        expect(harness.unexpectedMutations).toEqual([]);
      });
    }
  });
}

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");

async function openUpload(page: Page) {
  await page.getByTestId("storage-add").click();
  await page.getByRole("button", { name: /^파일 업로드/ }).click();
  const dialog = page.getByRole("dialog", { name: "파일 업로드", exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

for (const [width, scope] of [[1366, "admin"], [390, "student"]] as const) {
  const route = scope === "admin" ? "/workspace/storage/files" : "/workspace/storage/students/PS-001";
  const studentPs = scope === "admin" ? null : "PS-001";
  test.describe(`저장소 저장과 복구 ${width}px ${scope}`, () => {
    test.use({ viewport: { width, height: 844 }, serviceWorkers: "block" });

    test("부분 실패 때 원본과 제목을 보존하고 남은 파일만 재시도한다", async ({ page }, info) => {
      const attempts: string[] = [];
      const harness = await installStorageMocks(page, {
        upload: async (form, inventory, request) => {
          expect(form.get("scope")).toBe(scope);
          expect(form.get("student_ps")).toBe(studentPs);
          expect(form.get("promote_to_matchup")).toBeNull();
          const file = form.get("file") as File;
          attempts.push(file.name);
          if (file.name === "original.png") {
            expect(file.type).toBe("image/png");
            expect(Buffer.from(await file.arrayBuffer()).equals(png)).toBe(true);
            if (attempts.length === 2) {
              harness.setInventoryAvailable(false);
              return json(request, { detail: "일시적으로 저장하지 못했습니다." }, 400);
            }
            expect(form.get("display_name")).toBe("수업 사진");
            expect(form.get("description")).toBe("다시 올리는 자료");
          }
          const saved = {
            ...inventory.files[0], id: String(900 + attempts.length), name: file.name,
            displayName: String(form.get("display_name")), contentType: file.type,
            r2Key: `e2e/${file.name}`, sizeBytes: file.size,
          };
          inventory.files.push(saved);
          return json(request, saved);
        },
      });
      await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded" });
      const dialog = await openUpload(page);
      const reads = harness.inventoryReads.length;
      await dialog.locator('input[type="file"]').setInputFiles([
        { name: "saved.txt", mimeType: "text/plain", buffer: Buffer.from("qa") },
        { name: "original.png", mimeType: "image/png", buffer: png },
      ]);
      await expect(dialog.getByTestId("upload-modal-promote-matchup")).toHaveCount(scope === "admin" ? 1 : 0);
      await dialog.getByRole("button", { name: "2개 업로드" }).click();
      const remaining = dialog.getByTestId("upload-modal-file-list");
      await expect(remaining).toContainText("일시적으로 저장하지 못했습니다.");
      await expect(remaining).toContainText("original.png");
      await expect(remaining).not.toContainText("saved.txt");
      const retry = dialog.getByRole("button", { name: "1개 다시 시도" });
      await expect(retry).toBeDisabled();
      const title = dialog.getByRole("textbox", { name: "제목" });
      await expect(title).toHaveValue("original");
      await title.fill("수업 사진");
      await dialog.getByRole("textbox", { name: "설명" }).fill("다시 올리는 자료");
      const refresh = dialog.getByRole("button", { name: "목록 다시 불러오기" });
      await expect(refresh).toBeVisible();
      expect(attempts).toEqual(["saved.txt", "original.png"]);
      expect(harness.inventoryReads.length).toBeGreaterThan(reads);
      await info.attach(`upload-recovery-${width}.png`, { body: await page.screenshot({ animations: "disabled" }), contentType: "image/png" });
      harness.setInventoryAvailable(true);
      await refresh.click();
      await expect(retry).toBeEnabled();
      await expect(title).toHaveValue("수업 사진");
      const readsBeforeRetry = harness.inventoryReads.length;
      await retry.click();
      await expect(dialog).toHaveCount(0);
      const photo = page.getByRole("button", { name: "파일 수업 사진 선택", exact: true });
      await expect(photo).toBeVisible();
      expect(harness.inventoryReads.length).toBe(readsBeforeRetry + 1);
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(photo).toHaveCount(1);
      await expect(page.getByRole("button", { name: "파일 saved 선택", exact: true })).toHaveCount(1);
      expect(attempts).toEqual(["saved.txt", "original.png", "original.png"]);
      await expectNoDocumentOverflow(page);
      expect(harness.unexpectedMutations).toEqual([]);
    });

    test("파일 메뉴는 명시적으로 열고 이름 변경 실패 뒤 입력으로 복귀한다", async ({ page }, info) => {
      const attempts: string[] = [];
      const harness = await installStorageMocks(page, {
        rename: (target, ps, name) => {
          expect(target).toBe(scope);
          expect(ps).toBe(studentPs);
          attempts.push(name);
          return attempts.length > 1;
        },
      });
      await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded" });
      const row = page.getByRole("button", { name: /파일 .* 모바일 파일\.pdf 선택/ });
      await row.click();
      await page.getByRole("button", { name: "선택 해제", exact: true }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await row.press("Space");
      const actions = page.getByRole("button", { name: "파일 작업", exact: true });
      await actions.press("Enter");
      const menu = page.getByRole("dialog", { name: "파일 작업", exact: true });
      await expect(menu.getByRole("button", { name: "저장하기" })).toBeVisible();
      await expect(menu).toHaveCSS("opacity", "1");
      await info.attach(`storage-actions-${width}.png`, { body: await page.screenshot({ animations: "disabled" }), contentType: "image/png" });
      await menu.getByRole("button", { name: "이름 수정", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "파일 이름 수정" });
      const name = dialog.getByRole("textbox", { name: "파일 이름" });
      await name.fill("고등 수학 수업자료");
      await name.press("Enter");
      await expect(dialog.getByRole("alert")).toBeVisible();
      await expect(name).toHaveValue("고등 수학 수업자료");
      await name.fill("수학 수업자료 2");
      await dialog.getByRole("button", { name: "저장", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      const renamed = page.getByRole("button", { name: "파일 수학 수업자료 2 선택", exact: true });
      await expect(renamed).toBeVisible();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(renamed).toBeVisible();
      await expect(row).toHaveCount(0);
      expect(attempts).toEqual(["고등 수학 수업자료", "수학 수업자료 2"]);
      expect(harness.unexpectedMutations).toEqual([]);
    });
  });
}

test.describe("저장 여부가 불명확한 파일", () => {
  test.use({ viewport: { width: 390, height: 700 }, serviceWorkers: "block" });

  test("저장 직후 504 응답이 와도 자동으로 중복 전송하지 않는다", async ({ page }) => {
    let count = 0;
    const harness = await installStorageMocks(page, {
      upload: async (_form, inventory, request) => {
        count++;
        inventory.files.push({ ...inventory.files[0], id: "902", name: "late.pdf", displayName: "late", sizeBytes: 2 });
        return json(request, {}, 504);
      },
    });
    await page.goto(`${BASE}/workspace/storage/files`, { waitUntil: "domcontentloaded" });
    const dialog = await openUpload(page);
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "late.pdf", mimeType: "application/pdf", buffer: Buffer.from("qa"),
    });
    await dialog.getByRole("button", { name: "업로드", exact: true }).click();
    await expect(dialog.getByRole("checkbox", { name: /중복/ })).toBeVisible();
    await expect(dialog.getByText(/같은 이름과 크기의 파일/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "1개 다시 시도" })).toBeDisabled();
    await dialog.getByRole("button", { name: "취소" }).click();
    await expect(page.getByRole("button", { name: "파일 late 선택", exact: true })).toHaveCount(1);
    expect(count).toBe(1);
    expect(harness.unexpectedMutations).toEqual([]);
  });
});

for (const width of [390, 768, 1366]) {
  test.describe(`student inventory ${width}px @inventory-responsive`, () => {
    test.use({ viewport: { width, height: 900 }, serviceWorkers: "block" });
    for (const reply of ["success", "partial"] as const) {
      test(`${reply}: readable context, keyboard tree, scoped toolbar delete and reload`, async ({ page }, testInfo) => {
        const harness = await installStorageMocks(page, { role: "owner", deleteReply: reply, withSiblingInventory: true });
        await page.goto(`${BASE}/workspace/storage/students/PS-001`, { waitUntil: "domcontentloaded" });
        const selectedStudent = page.getByRole("button", { name: "학생 사용자 PS-001", exact: true });
        const treeFolder = page.locator("aside").getByTitle("학생 원본 폴더", { exact: true });
        await expect(selectedStudent).toBeVisible();
        await expect(treeFolder).toBeVisible();
        await page.getByPlaceholder("이름 검색", { exact: true }).focus();
        await page.keyboard.press("Tab");
        await expect(selectedStudent).toBeFocused();
        // Visible text width is essential: overflow0 alone passed when the tree
        // label was reduced to one or two characters in the old three columns.
        for (const label of [selectedStudent.getByText("학생 사용자", { exact: true }), treeFolder.getByText("학생 원본 폴더", { exact: true })]) {
          expect(await label.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
        }
        const selectedBox = await selectedStudent.boundingBox();
        const studentPanelBox = await selectedStudent.locator("..").locator("..").boundingBox();
        const treeBox = await treeFolder.boundingBox();
        expect(selectedBox).not.toBeNull();
        expect(studentPanelBox).not.toBeNull();
        expect(treeBox).not.toBeNull();
        if (width <= 1023) {
          expect(treeBox!.width).toBeGreaterThan(250);
          expect(treeBox!.y).toBeGreaterThan(studentPanelBox!.y + studentPanelBox!.height);
        } else {
          expect(treeBox!.x).toBeGreaterThan(selectedBox!.x + selectedBox!.width);
        }
        await page.screenshot({ path: testInfo.outputPath("readable-context.png"), fullPage: true });
        await treeFolder.focus();
        await expect(treeFolder).toBeFocused();
        await page.keyboard.press("Enter");
        const breadcrumb = page.getByRole("navigation", { name: "경로", exact: true });
        await expect(breadcrumb.getByRole("button", { name: "학생 원본 폴더", exact: true })).toBeVisible();
        const childFolder = page.getByRole("button", { name: "폴더 학생 하위 폴더 선택", exact: true });
        await expect(childFolder).toBeVisible();
        await page.screenshot({ path: testInfo.outputPath("selected-folder.png"), fullPage: true });
        const rootFolder = page.locator("aside").getByRole("button", { name: "내 저장소 3", exact: true });
        await rootFolder.focus();
        await page.keyboard.press("Space");
        const file = page.getByRole("button", { name: "파일 학생 모바일 파일.pdf 선택", exact: true });
        await expect(file).toBeVisible();
        await file.focus();
        await page.keyboard.press("Space");
        await expect(file).toHaveAttribute("aria-pressed", "true");
        const toolbarDelete = page.getByRole("button", { name: "삭제", exact: true });
        await toolbarDelete.focus();
        await page.keyboard.press("Enter");
        const confirmation = page.getByRole("alertdialog", { name: "선택 항목 삭제", exact: true });
        await expect(confirmation).toBeVisible();
        await expect(confirmation).toContainText("파일 1개");
        await expect(confirmation).toHaveCSS("opacity", "1");
        await page.screenshot({ path: testInfo.outputPath("delete-confirmation.png"), fullPage: true });
        const readsBefore = harness.inventoryReads.length;
        await confirmation.getByRole("button", { name: "삭제", exact: true }).press("Enter");
        if (reply === "partial") {
          const notice = page.locator(".ant-message-notice").filter({ hasText: "목록에서 삭제되었습니다. 원본 파일 정리는 재시도 대기 중입니다." });
          await expect(notice).toBeVisible();
          await notice.screenshot({ path: testInfo.outputPath("partial-notice.png"), animations: "disabled" });
        }
        await expect.poll(() => harness.inventoryReads.length).toBeGreaterThan(readsBefore);
        await expect(file).toHaveCount(0);
        await expect(page.getByRole("button", { name: "삭제하기", exact: true })).toHaveCount(0);
        await page.screenshot({ path: testInfo.outputPath("deleted-result.png"), fullPage: true });
        const sibling = page.getByRole("button", { name: "다른 학생 사용자 PS-002", exact: true });
        await sibling.focus();
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(/\/storage\/students\/PS-002$/);
        await expect(page.getByRole("button", { name: "파일 다른 학생 모바일 파일.pdf 선택", exact: true })).toBeVisible();
        await expect(file).toHaveCount(0);
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(page.getByRole("button", { name: "파일 다른 학생 모바일 파일.pdf 선택", exact: true })).toBeVisible();
        await selectedStudent.click();
        await expect(page).toHaveURL(/\/storage\/students\/PS-001$/);
        await expect(file).toHaveCount(0);
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(page.getByRole("button", { name: "추가", exact: true })).toBeEnabled();
        await expect(file).toHaveCount(0);
        expect(harness.deleteRequests).toEqual([{ scope: "student", studentPs: "PS-001", type: "file", id: "301", recursive: false }]);
        expect(harness.inventoryReads).toContainEqual({ scope: "student", studentPs: "PS-002" });
        expect(harness.unexpectedMutations).toEqual([]);
        await expectNoDocumentOverflow(page);
      });
    }
  });
}
