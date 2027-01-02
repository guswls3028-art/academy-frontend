import fs from "node:fs";
import path from "node:path";

const PUBLIC = 1;
const STAFF = 2;
const STUDENT = 4;
const DEVELOPER = 8;
const PUBLISHER = 16;
const SIGNED_IN = STAFF | STUDENT | DEVELOPER;

// Each transition corresponds to a lazy import behind the matching runtime gate.
// All other dependencies inherit the consumers that actually load their chunk.
const boundaries = new Map([
  ["app_admin/app/AdminRouter.tsx", STAFF],
  ["app_teacher/app/TeacherRouter.tsx", STAFF],
  ["app_admin/domains/videos/VideoUploadWorkspace.tsx", STAFF],
  ["shared/api/contracts/accountPasswordDefaults.ts", STAFF],
  ["features/staff-clock/StaffClockInChoiceDialog.tsx", STAFF],
  ["auth/components/AccountOnboardingPrompt.tsx", SIGNED_IN],
  ["auth/components/FirstLoginGuideModal.tsx", SIGNED_IN],
  ["auth/components/ForcePasswordChangeModal.tsx", SIGNED_IN],
  ["shared/ui/feedback/BugReportDialog.tsx", SIGNED_IN],
  ["landing/components/LandingRoleActions.tsx", SIGNED_IN],
  ["auth/components/SubscriptionNoticeGate.tsx", STAFF],
  ["app_student/app/StudentRouter.tsx", STUDENT],
  ["app_student/domains/dashboard/pages/DashboardPage.tsx", STUDENT],
  ["app_dev/app/DevAppRouter.tsx", DEVELOPER],
  ["app_dev/shared/components/ImpersonationBanner.tsx", SIGNED_IN],
  ["landing/admin/LandingMatchupBoardAdminPage.tsx", STAFF],
  ["landing/components/ResourcePublisherActions.tsx", PUBLISHER],
  ["landing/pages/VideoStudioPage.tsx", PUBLISHER],
  ["landing/pages/VideoEditorPage.tsx", PUBLISHER],
  ["landing/pages/PublicResourceWritePage.tsx", PUBLISHER],
  ["landing/pages/LandingBoardWritePage.tsx", SIGNED_IN],
  ["landing/pages/LandingBoardEditPage.tsx", SIGNED_IN],
  ["landing/pages/LandingCommunityWritePage.tsx", SIGNED_IN],
  ["landing/pages/LandingReviewWritePage.tsx", SIGNED_IN],
]);

function sourcePath(id) {
  return id?.replaceAll("\\", "/").split("/src/").at(-1);
}

// Keep the small modules used together on first navigation in the same request.
// No recursive capture. Other imports keep their original lazy and role boundaries.
const startupGroups = [
  ["family-home", STUDENT, [
    "app_student/domains/exams/api/exams.api.ts",
    "app_student/domains/exams/hooks/useStudentExams.ts",
    "app_student/domains/exams/queryKeys.ts",
    "app_student/domains/grades/hooks/useMyGradesSummary.ts",
    "app_student/domains/grades/public/examPassStatus.ts",
    "app_student/domains/grades/public/homeworkStats.ts",
    "app_student/domains/grades/public/homeworkSubmission.ts",
    "app_student/domains/sessions/hooks/useStudentSessions.ts",
    "app_student/domains/sessions/queryKeys.ts",
    "app_student/domains/video/utils/format.ts",
    "app_student/domains/video/utils/recentStudentVideo.ts",
    "app_student/domains/video/utils/videoAccess.ts",
    "app_student/domains/video/utils/videoPlaybackStorage.ts",
    "app_student/shared/hooks/useLearningClock.ts",
    "app_student/shared/utils/date.ts",
  ]],
  ["school-shell", STAFF | STUDENT, [
    "shared/api/contracts/schoolReports.ts",
    "shared/api/contracts/studentGradeReportLayout.ts",
    "shared/product/schoolReports/period.ts",
    "shared/product/sessions/sessionOrdering.ts",
    "shared/scoring/achievement.ts",
    "shared/scoring/assessmentStatusDisplay.ts",
    "shared/ui/badges/attendanceStatus.ts",
    "shared/ui/guide/GuideBookPresets.ts",
    "shared/ui/overlays/useDialogSurface.ts",
    "shared/utils/mediaQueryListener.ts",
  ]],
  ["staff-overview", STAFF, [
    "app_admin/domains/exams/api/examNormalize.ts",
    "core/navigation/workspaceSections.ts",
    "shared/api/contracts/arrivalOverview.ts",
    "shared/api/contracts/assessmentPages.ts",
    "shared/hooks/useIsMobile.ts",
    "shared/notifications/messageTemplateQueryKey.ts",
    "shared/product/sessions/sessionScheduleDisplay.ts",
  ]],
];

const startupModules = new Map(startupGroups.flatMap(([name, audience, files]) =>
  files.map(file => [file, { name, audience }])
));

export function startupChunk(id) {
  return startupModules.get(sourcePath(id))?.name ?? null;
}


const publicStaffSources = new Set([
  "app_admin/domains/legal/config/platformLegalConfig.ts",
  "app_admin/domains/legal/pages/LegalPage.module.css",
  "app_admin/domains/legal/pages/PrivacyPage.tsx",
  "app_admin/domains/legal/pages/TermsPage.tsx",
  "app_admin/domains/maintenance/pages/MaintenancePage.tsx",
]);

function sourceAudience(id) {
  if (boundaries.has(id)) return boundaries.get(id);
  if (publicStaffSources.has(id)) return;
  if (id === "landing/api/resourcePublishing.ts" || id === "landing/api/videoPublishing.ts") return PUBLISHER;
  if (id === "app_dev/shared/components/ImpersonationBanner.module.css") return SIGNED_IN;
  // Both staff and families read the student handbook in their workspaces.
  if (id === "app_student/domains/guide/data/studentQuickGuide.ts" || id.startsWith("app_student/domains/guide/images/")) return STAFF | STUDENT;
  if (id.startsWith("app_student/")) return STUDENT;
  if (id.startsWith("app_dev/")) return DEVELOPER;
  if (["app_admin/", "app_teacher/", "landing/admin/", "landing/editor/"].some((prefix) => id.startsWith(prefix))) return STAFF;
}

export function classifyAssets(nodes, roots) {
  const access = new Map();
  const queue = roots.map((file) => [file, PUBLIC]);
  for (let i = 0; i < queue.length; i++) {
    const [file, audience] = queue[i];
    const node = nodes.get(file);
    if (!node) throw new Error("Missing asset dependency: " + file);
    const old = access.get(file) ?? 0;
    if ((old & audience) === audience || old === PUBLIC) continue;
    access.set(file, audience & PUBLIC ? PUBLIC : old | audience);
    for (const name of node.dependencies) queue.push([name, audience]);
    for (const name of node.lazy) {
      const target = nodes.get(name);
      // Rolldown can omit the facade when one module is both statically and
      // dynamically imported (e.g. registration password defaults).
      const entry = target?.entry ?? (target?.modules.length === 1 ? target.modules[0] : undefined);
      queue.push([name, boundaries.get(entry) ?? audience]);
    }
  }
  for (const [file, node] of nodes) {
    const audience = access.get(file);
    if (!audience) throw new Error("Unclassified emitted asset: " + file);
    for (const id of node.modules) {
      // Packing is never a grant. Check both the original source policy and
      // the audience of the dependencies we deliberately grouped together.
      const group = startupModules.get(id);
      if (group && audience !== group.audience) {
        throw new Error("Startup audience changed for " + id + " in " + file + " (" + audience + ")");
      }
      const required = sourceAudience(id);
      if (required && (audience & ~required)) {
        throw new Error("Private module in a wider audience chunk: " + id + " in " + file + " (" + audience + ")");
      }
    }
  }
  // A static import back into a manual group can change initialization order.
  for (const [file, node] of nodes) {
    if (!node.modules.some(id => startupModules.has(id))) continue;
    const imports = new Set(node.dependencies);
    for (const name of imports) {
      if (name === file) throw new Error("Startup import cycle: " + file);
      for (const next of nodes.get(name).dependencies) imports.add(next);
    }
  }
  return Object.fromEntries([...access].sort(([a], [b]) => a.localeCompare(b)).map(([name, mask]) => ["/" + name, mask]));
}

// Pages accepts at most 100 routing rules and 100 header blocks. Only emit
// literal paths from this build, never an audience-wide prefix or extension.
export function staticAssetRoutes(nodes, entries, policy, routes, headers) {
  const headerRules = headers.split(/\r?\n/).filter(line => /^\S/.test(line) && !line.startsWith("#")).length;
  const budget = Math.min(100 - headerRules, 100 - routes.include.length - routes.exclude.length);
  if (budget < 1 || routes.exclude.some(rule => rule.startsWith("/assets") || rule.includes("*"))) {
    throw new Error("Invalid Pages static routing baseline");
  }

  // Prefer shell resources from both HTML entries and their eager imports.
  // Fill spare rules with public dependencies shared by many lazy routes.
  const ordered = new Set(entries);
  for (const file of ordered) {
    for (const dependency of nodes.get(file).dependencies) ordered.add(dependency);
  }
  const uses = new Map();
  for (const node of nodes.values()) {
    for (const file of node.dependencies) uses.set(file, (uses.get(file) ?? 0) + 1);
  }
  for (const [file] of [...uses].sort((a, b) => b[1] - a[1])) ordered.add(file);
  const paths = [...ordered].map(name => "/" + name).filter(name =>
    policy[name] === PUBLIC && name.length <= 100 && /^\/assets\/[\w.-]+\.(?:m?js|css|woff2?|png|svg|webp)$/.test(name)
  ).slice(0, budget);
  if (!paths.length) throw new Error("Missing public Pages entry files");

  return {
    routes: { ...routes, exclude: [...routes.exclude, ...paths] },
    headers: headers.trimEnd() + "\n\n" + paths.map(name =>
      name + "\n  ! Cache-Control\n  Cache-Control: public, max-age=31536000, immutable"
    ).join("\n\n") + "\n",
  };
}

export function assetAccessPlugin() {
  const nodes = new Map();
  const entries = new Set();
  let failed = false;
  let root;
  let outDir;
  return {
    name: "academy-asset-access",
    apply: "build",
    enforce: "post",
    configResolved(config) {
      if (config.build.sourcemap) throw new Error("Source maps disabled for Pages builds");
      root = config.root;
      outDir = path.resolve(root, config.build.outDir);
    },
    buildEnd(error) {
      failed = Boolean(error);
    },
    writeBundle: {
      order: "post",
      handler(_options, bundle) {
        for (const item of Object.values(bundle)) {
          const file = item.fileName;
          if (!file.startsWith("assets/")) continue;
          if (item.type === "asset") {
            if (!nodes.has(file)) nodes.set(file, { modules: [], dependencies: [], lazy: [] });
            continue;
          }
          // Vite handles modern CSS and URL assets via metadata. Our legacy CSS
          // extractor and Vite's separate worker build emit literal asset URLs.
          // Only match absolute URLs here. The preload lookup table also contains
          // relative filenames of private lazy imports; those are not eager edges.
          const urls = [...item.code.matchAll(/["'`]\/(assets\/[A-Za-z0-9_.-]+)["'`]/g)].map(match => match[1]);
          const metadata = item.viteMetadata;
          nodes.set(file, {
            entry: sourcePath(item.facadeModuleId),
            modules: item.moduleIds.map(sourcePath),
            dependencies: [...item.imports, ...(item.referencedFiles ?? []), ...(metadata?.importedCss ?? []), ...(metadata?.importedAssets ?? []), ...urls],
            lazy: item.dynamicImports,
          });
        }
      },
    },
    closeBundle() {
      if (failed) return;
      if (!nodes.size) throw new Error("Missing compiled asset graph");
      const html = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
      for (const match of html.matchAll(/\b(?:src|href|data-src)="\/(assets\/[^"?#]+)"/g)) entries.add(match[1]);
      if (!entries.size) throw new Error("Missing emitted HTML entry assets");
      // Static copies and third-party plugins can bypass bundle metadata. An
      // unknown file must stop publication, including source maps and workers.
      const assetFiles = fs.readdirSync(path.join(outDir, "assets"), { recursive: true, withFileTypes: true });
      for (const file of assetFiles) {
        if (!file.isFile()) continue;
        const name = path.relative(outDir, path.join(file.parentPath, file.name)).replaceAll("\\", "/");
        if (!nodes.has(name)) throw new Error("Asset outside build graph: " + name);
      }
      const policy = classifyAssets(nodes, [...entries]);
      const staticRules = staticAssetRoutes(
        nodes, entries, policy,
        JSON.parse(fs.readFileSync(path.join(outDir, "_routes.json"), "utf8")),
        fs.readFileSync(path.join(outDir, "_headers"), "utf8"),
      );
      fs.writeFileSync(path.join(outDir, "_routes.json"), JSON.stringify(staticRules.routes, null, 2) + "\n");
      fs.writeFileSync(path.join(outDir, "_headers"), staticRules.headers);
      fs.mkdirSync(path.join(root, "generated"), { recursive: true });
      fs.writeFileSync(path.join(root, "generated", "asset-access.json"), JSON.stringify(policy) + "\n");
    },
  };
}
