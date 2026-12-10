import assert from "node:assert/strict";
import test from "node:test";
import { classifyAssets } from "../asset-access.mjs";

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
