import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { classifyAssets, staticAssetRoutes, startupChunk } from "../asset-access.mjs";

function asset(entry, dependencies = [], lazy = []) {
  return { entry, modules: entry ? [entry] : [], dependencies, lazy };
}

test("compiled dependencies inherit every role that needs them across modern and legacy builds", () => {
  for (const suffix of [".js", "-legacy.js"]) {
    const entry = "shell" + suffix;
    const nodes = new Map([
      [entry, asset("main.tsx", ["vendor.js"], ["full", "mobile", "home", "console", "publish"])],
      ["full", asset("app_admin/app/AdminRouter.tsx", ["full.css", "shared"])],
      ["mobile", asset("app_teacher/app/TeacherRouter.tsx", ["shared"])],
      ["home", asset("app_student/app/StudentRouter.tsx", ["shared", "home.css"], ["photos"])],
      ["photos", asset("shared/ui/media/photos.ts", ["decode-worker.js"])],
      ["console", asset("app_dev/app/DevAppRouter.tsx", ["vendor.js"])],
      ["publish", asset("landing/pages/VideoStudioPage.tsx", ["poster.png"])],
      ...["vendor.js", "full.css", "shared", "home.css", "decode-worker.js", "poster.png"].map(name => [name, asset()]),
    ]);
    assert.deepEqual(classifyAssets(nodes, [entry]), {
      ["/" + entry]: 1, "/full": 2, "/mobile": 2, "/full.css": 2,
      "/home": 4, "/home.css": 4, "/photos": 4, "/decode-worker.js": 4,
      "/shared": 6, "/console": 8, "/publish": 16, "/poster.png": 16, "/vendor.js": 1,
    });
  }
});

test("unclassified files, missing imports and role UI accidentally merged into an open chunk stop the build", () => {
  const root = asset("main.tsx");
  assert.throws(() => classifyAssets(new Map([["root", root], ["orphan", asset()]]), ["root"]), /Unclassified/);
  assert.throws(() => classifyAssets(new Map([["root", asset("main.tsx", ["missing"])]]), ["root"]), /Missing asset/);
  const leaked = { ...root, modules: [...root.modules, "app_student/domains/videos/pages/WatchPage.tsx"] };
  assert.throws(() => classifyAssets(new Map([["root", leaked]]), ["root"]), /wider audience/);
  assert.throws(() => classifyAssets(new Map([
    ["root", asset("main.tsx", [], ["home"])],
    ["home", asset("app_student/app/StudentRouter.tsx", ["merged"])],
    ["merged", asset("app_admin/domains/scores/ScoreEditor.tsx")],
  ]), ["root"]), /wider audience/);
  for (const publisherModule of ["landing/api/videoPublishing.ts", "landing/api/resourcePublishing.ts"]) {
    assert.throws(() => classifyAssets(new Map([
      ["root", asset("main.tsx", ["reader"])], ["reader", asset(publisherModule)],
    ]), ["root"]), /wider audience/);
  }
  const student = asset("app_student/app/StudentRouter.tsx", ["staff"]);
  const staff = asset("app_teacher/app/TeacherRouter.tsx");
  assert.throws(() => classifyAssets(new Map([
    ["root", asset("main.tsx", [], ["student", "staff"])], ["student", student], ["staff", staff],
  ]), ["root"]), /wider audience/);
});


test("startup groups preserve exact role boundaries and cannot introduce import cycles", () => {
  const family = "app_student/shared/hooks/useLearningClock.ts";
  const staff = "core/navigation/workspaceSections.ts";
  const common = "shared/utils/mediaQueryListener.ts";
  assert.equal(startupChunk("C:\\build\\src\\" + family), "family-home");
  assert.equal(startupChunk("/build/src/" + staff), "staff-overview");
  assert.equal(startupChunk("/build/src/" + common), "school-shell");
  assert.equal(startupChunk("/build/src/app_student/app/StudentRouter.tsx"), null);
  const nodes = new Map([
    ["root", asset("main.tsx", [], ["home", "admin"])],
    ["home", asset("app_student/app/StudentRouter.tsx", ["family", "common"])],
    ["admin", asset("app_admin/app/AdminRouter.tsx", ["staff", "common"])],
    ["family", asset(family)], ["staff", asset(staff)], ["common", asset(common)],
  ]);
  assert.deepEqual(classifyAssets(nodes, ["root"]), {
    "/root": 1, "/family": 4, "/home": 4, "/admin": 2, "/staff": 2, "/common": 6,
  });
  for (const file of ["family", "staff", "common"]) {
    assert.throws(() => classifyAssets(nodes, ["root", file]), /Startup audience changed/);
  }
  nodes.get("family").dependencies.push("home");
  assert.throws(() => classifyAssets(nodes, ["root"]), /Startup import cycle/);
});

test("Pages skips Functions only for this build's literal public files and fixed static endpoints", () => {
  const names = ["entry.js", "legacy.js", "public.css", "staff.js", "family.js", "admin.js", "shared.js",
    "publish.js", "bad*.js", "x".repeat(95) + ".js"];
  const nodes = new Map(names.map(name => ["assets/" + name, asset()]));
  const roots = ["assets/entry.js", "assets/legacy.js"];
  nodes.get(roots[0]).dependencies = names.slice(2).map(name => "assets/" + name);
  const masks = [1, 1, 1, 2, 4, 8, 6, 16, 1, 1];
  const policy = Object.fromEntries(names.map((name, i) => ["/assets/" + name, masks[i]]));
  const base = JSON.parse(readFileSync("public/_routes.json", "utf8"));
  const headers = readFileSync("public/_headers", "utf8");
  const result = staticAssetRoutes(nodes, roots, policy, base, headers);
  assert.deepEqual(result.routes.include, ["/*"]);
  const files = ["/assets/entry.js", "/assets/legacy.js", "/assets/public.css"];
  assert.deepEqual(result.routes.exclude, [
    "/omr-sheet", "/omr-sheet.html", "/version.json", "/sw.js", "/teacher-sw.js", "/student-sw.js", "/pwa-navigation.js", ...files,
  ]);
  assert.ok(result.headers.startsWith(headers.trimEnd()));
  for (const file of files) {
    assert.ok(result.headers.includes(file + "\n  ! Cache-Control\n  Cache-Control: public, max-age=31536000, immutable\n"));
  }
  assert.match(headers, /\/version\.json\s+Cache-Control: no-store/);
  assert.match(headers, /^\/pwa-navigation\.js\s+Cache-Control: no-cache$/m);
  assert.match(readFileSync("public/_redirects", "utf8"), /^\/pwa-navigation\.js\s+\/pwa-navigation\.js\s+200$/m);
  assert.match(headers, /^\/student-sw\.js\s+Cache-Control: no-cache\s+Service-Worker-Allowed: \/student\/$/m);
  assert.match(readFileSync("public/_redirects", "utf8"), /^\/student-sw\.js\s+\/student-sw\.js\s+200$/m);
  assert.match(headers, /\/assets\/\*\s+Cache-Control: private, no-store/);
  assert.throws(() => staticAssetRoutes(nodes, roots, policy, { ...base, exclude: ["/assets/*"] }, headers), /baseline/);
  assert.throws(() => staticAssetRoutes(nodes, roots, {}, base, headers), /Missing public/);
});

test("both Pages budgets prioritize HTML and eager files before common public dependencies", () => {
  const nodes = new Map([
    ["assets/app.js", asset(null, ["assets/start.css"], ["assets/a.js", "assets/b.js"])],
    ["assets/start.css", asset()],
    ["assets/a.js", asset(null, ["assets/cold.js", "assets/shared.js"])],
    ["assets/b.js", asset(null, ["assets/shared.js"])],
    ["assets/cold.js", asset()],
    ["assets/shared.js", asset()],
  ]);
  const policy = classifyAssets(nodes, ["assets/app.js"]);
  const rules = Array.from({length: 97}, (_, i) => "/fixed-" + i);
  for (const [exclude, headers] of [
    [[], rules.map(rule => rule + "\n  Cache-Control: no-cache").join("\n")],
    [rules.slice(0, 96), ""],
  ]) {
    const { routes } = staticAssetRoutes(nodes, ["assets/app.js"], policy, { include: ["/*"], exclude }, headers);
    assert.deepEqual(routes.exclude.slice(exclude.length), ["/assets/app.js", "/assets/start.css", "/assets/shared.js"]);
  }
});

test("student reminders ignore payloads and open the student assistant without navigating an active tab", async () => {
  const handlers = new Map();
  const origin = "https://academy.example";
  const notices = [];
  const opened = [];
  const self = {
    location: { origin },
    addEventListener: (type, handler) => handlers.set(type, handler),
    registration: { showNotification: async (title, options) => notices.push({ title, ...options }) },
    clients: { openWindow: async url => opened.push(url) },
  };
  const scope = {
    self, URL, Response,
    importScripts: path => {
      assert.equal(path, "/pwa-navigation.js");
      runInNewContext(readFileSync("public" + path, "utf8"), scope);
    },
  };
  runInNewContext(readFileSync("public/student-sw.js", "utf8"), scope);
  assert.equal(handlers.has("fetch"), true);
  const payload = { title: "private", body: "private", url: "https://elsewhere.example/" };
  const tasks = [];
  const waitUntil = promise => tasks.push(promise);
  let closed = false;
  handlers.get("push")({ data: { json: () => payload }, waitUntil });
  handlers.get("notificationclick")({ notification: { data: payload, close: () => { closed = true; } }, waitUntil });
  await Promise.all(tasks);
  assert.equal(tasks.length, 2);
  assert.equal(notices.length, 1);
  assert.match(notices[0].title, /학습/);
  assert.doesNotMatch(JSON.stringify(notices), /private|elsewhere/);
  assert.ok(closed);
  assert.deepEqual(opened, [origin + "/student/dashboard?assistant=pending"]);
});

test("chat push flags the installed app, wakes only student windows and opens a fixed inbox", async () => {
  const handlers = new Map();
  const origin = "https://academy.example";
  const notices = [], opened = [], signals = [];
  let flags = 0;
  const self = {
    location: { origin }, navigator: { setAppBadge: async () => flags++ },
    addEventListener: (type, handler) => handlers.set(type, handler),
    registration: { showNotification: async (title, options) => notices.push({ title, ...options }) },
    clients: {
      openWindow: async url => opened.push(url),
      matchAll: async () => ["/student/dashboard", "/workspace"].map(path => ({
        url: origin + path, postMessage: data => signals.push([path, data.type]),
      })),
    },
  };
  runInNewContext(readFileSync("public/student-sw.js", "utf8"), { self, URL, importScripts() {} });
  let task;
  const waitUntil = promise => { task = promise; };
  handlers.get("push")({ data: { json: () => ({ type: "chat-message", body: "private", url: "https://elsewhere/" }) }, waitUntil });
  await task;
  assert.equal(flags, 1);
  assert.deepEqual(signals, [["/student/dashboard", "chat-message"]]);
  assert.doesNotMatch(JSON.stringify(notices), /private|elsewhere/);
  handlers.get("notificationclick")({ notification: { ...notices[0], close() {} }, waitUntil });
  await task;
  assert.deepEqual(opened, [origin + "/student/messages"]);
});
