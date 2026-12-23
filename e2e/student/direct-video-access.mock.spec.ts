import type { Page, Route } from "@playwright/test";

import { expect, test } from "../fixtures/strictTest";
import { syntheticLongVideoAsset } from "../../scripts/run-development-release-canary.mjs";

const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:5174";
const CLOCK_START = new Date("2026-08-29T14:00:00.000Z");

function jwt(): string {
  const payload = Buffer.from(JSON.stringify({
    exp: Math.floor(CLOCK_START.getTime() / 1000) + 3600,
    tenant_code: "tenant-one",
    user_id: 502,
  })).toString("base64url");
  return `e30.${payload}.sig`;
}

type Evidence = {
  playbackRequests: number;
  renewalRequests: number;
  manifestRenewals: Array<string | null>;
  accessChecks: number;
  requestedPaths: string[];
  mutationPaths: string[];
  activityBodies: Array<Record<string, unknown>>;
};

type PlaybackMode = "direct" | "enrolled" | "failure" | "pending";

async function installApp(
  page: Page,
  mode: PlaybackMode = "direct",
  viewer: "student" | "parent" = "student",
  loadMedia = false,
): Promise<{ evidence: Evidence; revoke: () => void }> {
  const evidence: Evidence = {
    playbackRequests: 0,
    renewalRequests: 0,
    manifestRenewals: [],
    accessChecks: 0,
    requestedPaths: [],
    mutationPaths: [],
    activityBodies: [],
  };
  let revoked = false;
  const baseEpoch = Math.floor(CLOCK_START.getTime() / 1000);
  // For the short direct grant, let the player mount before the first renewal tick.
  // Start in the past so pauseAt can safely advance to the fixture epoch.
  const pauseForCheckpoint = mode === "direct" && !loadMedia;
  await page.clock.install({ time: pauseForCheckpoint ? new Date(CLOCK_START.getTime() - 60_000) : CLOCK_START });
  if (pauseForCheckpoint) await page.clock.pauseAt(CLOCK_START);
  await page.addInitScript(({ token, parent }) => {
    localStorage.setItem("access", token);
    localStorage.setItem("refresh", `${token}-refresh`);
    localStorage.setItem("tenant_code", "tenant-one");
    if (parent) localStorage.setItem("parent_selected_student_id_tenant-one_602", "502");
    sessionStorage.setItem("tenantCode", "tenant-one");
  }, { token: jwt(), parent: viewer === "parent" });

  await page.route("https://cdn.example.test/direct/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === "/direct/master.m3u8") evidence.manifestRenewals.push(url.searchParams.get("renewed"));
    if (loadMedia) {
      const asset = syntheticLongVideoAsset(path.replace("/direct/", "/__qa__/video-long/"));
      await route.fulfill({ body: asset.body, contentType: asset.contentType, headers: { "access-control-allow-origin": "*" } });
      return;
    }
    // Keep media loading pending so this contract exercises direct access and
    // token refresh without coupling it to a browser codec or HLS transmuxer.
    await new Promise<void>((resolveClose) => page.once("close", resolveClose));
    try {
      await route.abort();
    } catch {
      // Page teardown may already have disposed the intercepted request.
    }
  });

  const handler = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const json = (body: unknown, status = 200) => route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    evidence.requestedPaths.push(path);
    if (!["GET", "HEAD"].includes(request.method())) evidence.mutationPaths.push(path);

    if (path === "/students/me/activity/" && request.method() === "POST") {
      evidence.activityBodies.push(request.postDataJSON());
      return json({ ok: true });
    }

    if (path === "/core/program/") {
      return json({ tenantCode: "tenant-one", display_name: "테스트 학원", feature_flags: {}, is_active: true });
    }
    if (path === "/core/me/") {
      return json(viewer === "parent" ? {
        id: 602,
        username: "direct-parent",
        name: "개별영상학부모",
        is_staff: false,
        is_superuser: false,
        tenantRole: "parent",
        linkedStudents: [{ id: 502, name: "개별영상학생" }],
        must_change_password: false,
      } : {
        id: 502,
        username: "direct-student",
        name: "개별영상학생",
        is_staff: false,
        is_superuser: false,
        tenantRole: "student",
        must_change_password: false,
      });
    }
    if (path === "/student/video/videos/902/playback/" && url.searchParams.get("access_check") === "1") {
      evidence.accessChecks += 1;
      if (revoked) return json({ detail: "현재 이 영상을 시청할 권한이 없습니다." }, 403);
      return json({ ok: true, access_mode: "FREE_REVIEW", monitoring_enabled: false, policy_version: 1 });
    }
    if (path === "/student/video/videos/902/playback/") {
      evidence.playbackRequests += 1;
      if (mode === "failure") return json({ detail: "현재 이 영상을 시청할 권한이 없습니다." }, 403);
      if (mode === "pending") {
        await new Promise<void>((resolveClose) => page.once("close", resolveClose));
        try {
          await route.abort();
        } catch {
          // Page teardown may already have disposed the intercepted request.
        }
        return;
      }
      if (revoked) return json({ detail: "현재 이 영상을 시청할 권한이 없습니다." }, 403);
      const expiresAt = evidence.playbackRequests === 1 && !loadMedia ? baseEpoch + 70 : baseEpoch + 670;
      return json({
        video: {
          id: 902,
          session_id: 802,
          enrollment_id: mode === "enrolled" ? 702 : null,
          title: "개별 허용된 중간고사 해설",
          status: "READY",
          source_type: "s3",
          duration: 600,
          progress: 0,
          completed: false,
          last_position: 0,
          allow_skip: true,
          max_speed: 1,
          show_watermark: false,
          access_mode: "FREE_REVIEW",
          view_count: 0,
          like_count: 0,
          comment_count: 0,
          is_liked: false,
        },
        hls_url: "https://cdn.example.test/direct/master.m3u8",
        play_url: "https://cdn.example.test/direct/master.m3u8",
        playback_token: `direct-token-${evidence.playbackRequests}`,
        playback_session_id: null,
        playback_expires_at: expiresAt,
        policy_version: 1,
        policy: {
          access_mode: "FREE_REVIEW",
          monitoring_enabled: false,
          allow_seek: true,
          playback_rate: { max: 1, ui_control: true },
          source: { type: "s3", provider: "uploaded" },
        },
      });
    }
    if (path === "/media/playback/renew/") {
      evidence.renewalRequests += 1;
      if (revoked) return json({ detail: "현재 이 영상을 시청할 권한이 없습니다." }, 403);
      return json({
        ok: true,
        playback_token: `direct-renewed-token-${evidence.renewalRequests}`,
        playback_session_id: null,
        playback_expires_at: baseEpoch + 670,
        access_mode: "FREE_REVIEW",
        monitoring_enabled: false,
        policy_version: 1,
        play_url: "https://cdn.example.test/direct/master.m3u8?renewed=1",
      });
    }
    if (path === "/student/video/sessions/802/videos/") {
      return json({
        items: [{
          id: 902,
          session_id: 802,
          enrollment_id: mode === "enrolled" ? 702 : null,
          title: "개별 허용된 중간고사 해설",
          status: "READY",
          source_type: "s3",
          duration: 600,
          progress: 0,
          completed: false,
          last_position: 0,
          allow_skip: true,
          max_speed: 1,
          show_watermark: false,
          access_mode: "FREE_REVIEW",
        }],
      });
    }
    if (path === "/staffs/currently-working/") return json([]);
    if (path === "/media/videos/public-session/") return json(null);
    return json({});
  };

  await page.route("**/api/v1/**", handler);
  await page.context().route("**/api/v1/**", handler);
  return { evidence, revoke: () => { revoked = true; } };
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
test.skip(!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/.test(BASE), "로컬 route-mock 전용");

test("개별 영상 학생 재생은 canonical bootstrap·exact-only·로컬 이어보기·짧은 갱신 경계를 지킨다", async ({ page }) => {
  const { evidence, revoke } = await installApp(page);
  await page.goto(`${BASE}/student/video/play?video=902&session=802`, {
    waitUntil: "domcontentloaded",
    timeout: 45_000,
  });

  // Tick rendering and query callbacks while the HLS controller attaches. Even
  // 30s of polling advances < 1s in the player. Never park a live POST behind
  // the checkpoint, since XHR timeouts run on wall time and trigger a retry.
  await expect.poll(async () => {
    await page.clock.runFor(16);
    return evidence.manifestRenewals;
  }, { timeout: 30_000, intervals: [20, 50, 100, 250, 750] }).toEqual([null]);
  await expect(page.getByRole("heading", { name: "개별 허용된 중간고사 해설" })).toBeVisible();
  await expect(page.getByText("개별 영상 권한 · 이 기기에서만 이어보기", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /좋아요/ })).toHaveCount(0);
  const video = page.locator("video");
  await expect(video).toHaveCount(1);
  await video.evaluate((element) => {
    Object.defineProperty(element, "currentTime", { configurable: true, get: () => 125 });
    Object.defineProperty(element, "duration", { configurable: true, get: () => 600 });
    element.dispatchEvent(new Event("seeking"));
    const hidden = Object.getOwnPropertyDescriptor(document, "hidden");
    const visibility = Object.getOwnPropertyDescriptor(document, "visibilityState");
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    if (hidden) Object.defineProperty(document, "hidden", hidden);
    else Reflect.deleteProperty(document, "hidden");
    if (visibility) Object.defineProperty(document, "visibilityState", visibility);
    else Reflect.deleteProperty(document, "visibilityState");
  });
  const storedPosition = () => page.evaluate(() => {
    const key = Object.keys(localStorage).find((item) => item.includes("student-video-position:902:enrollment:self"));
    if (!key) return null;
    return JSON.parse(localStorage.getItem(key) || "null")?.pos ?? null;
  });
  await expect.poll(storedPosition).toBe(125);

  expect(evidence.renewalRequests).toBe(0);
  await page.clock.runFor(2_100);
  await expect.poll(() => evidence.renewalRequests).toBe(1);
  await page.clock.resume();
  await expect(page.getByText("댓글", { exact: true })).toHaveCount(0);
  // A retry of the old manifest must not count as a successful source switch.
  await expect.poll(() => evidence.manifestRenewals).toEqual([null, "1"]);
  await page.clock.runFor(26_000);
  await expect.poll(storedPosition).toBe(125);
  expect(evidence.mutationPaths.filter(
    (path) => path === "/student/video/videos/902/playback/",
  )).toHaveLength(1);
  expect(evidence.mutationPaths.filter(
    (path) => path === "/media/playback/renew/",
  )).toHaveLength(1);
  expect(evidence.requestedPaths.filter((path) => (
    path.includes("/progress")
    || path.includes("/comments")
    || path.includes("/like")
  ))).toEqual([]);
  expect(evidence.mutationPaths.filter((path) => (
    path.includes("progress")
    || path.includes("comments")
    || path.includes("like")
    || path.includes("activity")
  ))).toEqual([]);

  revoke();
  await page.clock.runFor(30_000);
  await expect(page.getByRole("heading", { name: "재생을 시작할 수 없어요" })).toBeVisible();
  await expect(page.getByText("현재 이 영상을 시청할 권한이 없습니다.", { exact: true })).toBeVisible();
  expect(evidence.accessChecks).toBeGreaterThanOrEqual(2);
  expect(evidence.playbackRequests).toBe(1);
  expect(evidence.renewalRequests).toBe(1);
  await expect.poll(
    () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(1);
});

test("개별 영상에서 처음으로 돌아가면 이전 기기 위치를 복원하지 않는다", async ({ page }) => {
  const { evidence } = await installApp(page, "direct", "student", true);
  const url = `${BASE}/student/video/play?video=902&session=802`;
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
  const video = page.locator("video");
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState)).toBeGreaterThan(0);
  const currentTime = () => video.evaluate((element: HTMLVideoElement) => element.currentTime);
  const savePosition = async (position: number) => {
    await video.evaluate(async (element: HTMLVideoElement, position) => {
      const seeked = new Promise<void>((resolve) => element.addEventListener("seeked", () => resolve(), { once: true }));
      element.currentTime = position;
      await seeked;
    }, position);
    await expect.poll(currentTime).toBe(position);
    await video.evaluate(() => {
      const hidden = Object.getOwnPropertyDescriptor(document, "hidden");
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
      if (hidden) Object.defineProperty(document, "hidden", hidden);
      else Reflect.deleteProperty(document, "hidden");
    });
  };
  const storedPosition = () => page.evaluate(() => {
    const key = Object.keys(localStorage).find((item) => item.includes("student-video-position:902:enrollment:self"));
    return key ? JSON.parse(localStorage.getItem(key) || "null")?.pos : null;
  });
  await savePosition(125);
  await expect.poll(storedPosition).toBe(125);
  await savePosition(0);
  await expect.poll(storedPosition).toBe(0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState)).toBeGreaterThan(0);
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBe(0);
  await expect.poll(storedPosition).toBe(0);
  expect(evidence.requestedPaths.filter((path) => path.includes("/progress"))).toEqual([]);
});

test("기존 수강 재생은 canonical bootstrap 뒤 화면 활동을 한 번만 기록하고 만료 전에 갱신한다", async ({ page }) => {
  const { evidence } = await installApp(page, "enrolled");
  await page.goto(`${BASE}/student/video/play?video=902&enrollment=702&session=802`, {
    waitUntil: "domcontentloaded",
    timeout: 45_000,
  });

  await expect(page.getByRole("heading", { name: "개별 허용된 중간고사 해설" })).toBeVisible();
  await expect.poll(
    () => evidence.activityBodies.filter((body) => body.screen_id === "student.video.player").length,
  ).toBe(1);
  await page.clock.runFor(5_000);
  expect(evidence.activityBodies.filter((body) => body.screen_id === "student.video.player")).toHaveLength(1);

  await page.clock.runFor(21_000);
  await expect.poll(() => evidence.renewalRequests).toBe(1);
  expect(evidence.playbackRequests).toBe(1);
});

test("학부모 영상 재생은 학생 전용 화면 활동 API를 호출하지 않는다", async ({ page }) => {
  const { evidence } = await installApp(page, "enrolled", "parent");
  await page.goto(`${BASE}/student/video/play?video=902&enrollment=702&session=802`, {
    waitUntil: "domcontentloaded",
    timeout: 45_000,
  });

  await expect(page.getByRole("heading", { name: "개별 허용된 중간고사 해설" })).toBeVisible();
  await page.clock.runFor(5_000);
  expect(evidence.activityBodies).toEqual([]);
  expect(evidence.requestedPaths.filter((path) => path === "/students/me/activity/")).toEqual([]);
});

test("bootstrap 실패는 학생 화면 활동을 기록하지 않는다", async ({ page }) => {
  const { evidence } = await installApp(page, "failure");
  await page.goto(`${BASE}/student/video/play?video=902&session=802`, {
    waitUntil: "domcontentloaded",
    timeout: 45_000,
  });

  await expect(page.getByRole("heading", { name: "재생을 시작할 수 없어요" })).toBeVisible();
  expect(evidence.activityBodies.filter((body) => body.screen_id === "student.video.player")).toEqual([]);
});

test("bootstrap 중 화면을 떠나면 학생 화면 활동을 기록하지 않는다", async ({ page }) => {
  const { evidence } = await installApp(page, "pending");
  await page.goto(`${BASE}/student/video/play?video=902&session=802`, {
    waitUntil: "domcontentloaded",
    timeout: 45_000,
  });
  await expect.poll(() => evidence.playbackRequests).toBeGreaterThan(0);

  await page.evaluate(() => {
    history.pushState({}, "", "/student/dashboard");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page).toHaveURL(/\/student\/dashboard$/);
  await page.clock.runFor(1_000);
  expect(evidence.activityBodies.filter((body) => body.screen_id === "student.video.player")).toEqual([]);
});
