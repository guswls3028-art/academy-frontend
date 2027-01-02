import { developmentAssetBoundary } from "./asset-release-boundary.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { createPlaybackEndProxy, PLAYBACK_END_PROXY_PATH, PLAYBACK_V2_END_PROXY_PATH, SCORE_EXIT_PROXY_PATH } from "./release-playback-end-proxy.mjs";
import { binarySafeSsmEnvironment } from "./binary-safe-ssm.mjs";
import { createFixedQaRunner, writeQaCheckpoint } from "./development-qa-operations.mjs";
import { accountProbeParameters, accountProbeResult, createAccountProbeHandler } from "./development-account-probe.mjs";
export { createFixedQaRunner, observeFixedOperationResult, setupTenantIdFromOperation, fixedOperationParameters } from "./development-qa-operations.mjs";
import { developmentRealUseCases } from "../e2e/suites.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REGION = "ap-northeast-2";
const ACCOUNT = "809466760795";
const QA_DOCUMENT = "academy-frontend-development-qa";
const PORT_DOCUMENT = "academy-frontend-development-api-port";
const PASSWORD_PARAMETER = "/academy/api/development/ymath-realuse-password";
// The tunnel must outlive the Playwright run it serves. It used to have a
// shorter timeout (25min) than the tests (30min); a suite that ran long
// would have its SSM port-forward killed out from under still-in-flight
// requests, surfacing as unexplained transport failures indistinguishable
// from a stale-socket drop. 5 minutes of margin covers tunnel startup
// (before the tests start) and the tests' own teardown (after they finish).
// Run 45431752643 completed 41 cases in 71.5 minutes before the
// 85-minute parent deadline interrupted the final 17-minute video case.
// Allow the full video budget and variation in the preceding cases. The
// backend-owned tunnel lifetime and CI credential duration are checked separately.
const REAL_USE_SUITE_TIMEOUT_MS = 105 * 60_000;
const TUNNEL_TIMEOUT_MS = REAL_USE_SUITE_TIMEOUT_MS + 5 * 60_000;
const WEB_ORIGIN = "http://localhost:4173";
const API_ORIGIN = "http://127.0.0.1:18000";

export function developmentPlaywrightNodeArgs(args) {
  // Bound only this owned QA transport; Node forks preserve the explicit flag.
  return ["--max-http-header-size=65536", ...args];
}

export function readDiagnosticFullSuiteMode(env = process.env) {
  const flag = env.ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE;
  if (flag === undefined || flag === "0") return false;
  if (flag !== "1") throw new Error("Invalid development diagnostic full-suite flag");
  if (env.GITHUB_EVENT_NAME !== "workflow_dispatch") throw new Error("Development diagnostic full suite requires workflow_dispatch");
  return true;
}

export const EXCEL_LEARNING_HOMEWORK_SPECS = Object.freeze([
  "student/student-parent-assessment-realuse.spec.ts",
  "student/student-parent-learning-realuse.spec.ts",
  "student/student-parent-homework-realuse.spec.ts",
]);
export const VIDEO_MULTIPART_STORAGE_SPEC = "admin/video-multipart-storage-realuse.spec.ts";
const VIDEO_MULTIPART_BYTES = 105906176;
const VIDEO_MULTIPART_CASES = Object.freeze({ [path.basename(VIDEO_MULTIPART_STORAGE_SPEC)]: 1 });

function observeDiagnosticScope(env) {
  const scope = env.ACADEMY_RELEASE_DIAGNOSTIC_SCOPE;
  if (scope === undefined || scope === "full-suite") return "full-suite";
  return ["excel-learning-homework", "video-multipart-storage"].includes(scope) ? scope : null;
}

export function readDiagnosticScope(env = process.env) {
  const scope = observeDiagnosticScope(env);
  if (scope === null) throw new Error("Invalid development diagnostic scope");
  if (scope !== "full-suite" && !readDiagnosticFullSuiteMode(env)) {
    throw new Error("Targeted development diagnostics require diagnostic mode");
  }
  return scope;
}

const FLOW_COUNTS = Object.freeze(Object.fromEntries(
  Object.entries(developmentRealUseCases).map(([file, count]) => [path.basename(file), count]),
));
const LONG_VIDEO_CHECKPOINT_STAGES = [
  "context-created", "routes-installed", "authenticated", "navigated",
  "bootstrap-observed", "access-observed", "playlist-observed", "video-mounted",
  "poster-loaded", "metadata-ready", "marker-set", "playback-state-checked",
  "play-control-visible", "play-clicked", "playback-running", "playback-started", "position-530",
  "renewal-observed", "renewal-advanced", "playback-690", "progress-observed",
  "reload-bootstrap", "reload-playlist", "reload-metadata", "reload-progress", "completed",
];
const SYNTHETIC_LONG_VIDEO_PATH = "qa-fixtures/video-long/master.m3u8";
const VIDEO_RUNTIME_FIELDS = [
  "videos", "video_accesses", "proctored_video_accesses", "video_progresses",
  "playback_sessions", "active_playback_sessions", "playback_events", "player_errors",
  "violated_events",
];
const SYNTHETIC_LONG_VIDEO_INIT_GZIP = "H4sIAAAAAAACCpVRP0sDMRx913YqikUqOnSoUMFBj95Zby516eCqILjES2pDE++4pEHdHQRHv4EO+i0cHJz8AG5ujo5u1UsV04qCj8u9/Mj7/QdQ6+mTlKtkEyggZ66SSKatACiWZZIYAEKaPsUEii+WPPt9w5tUTdtt/IkCUJjVGRkA2NcDm7P4R/T/5a0DmLdmg1GtANSYUPqHh715Z5JykntJOt37uIude0vrfSqyrxfDKXOVu5yypEuOqGC5xmtKftQDUDXSBnXLbNDxW41mrOeUMjPMRP3z/qr0gfjQXiutqKO5JCYOfh1SHfPoAvZYxcI2MXEU+mHoB82gLvjBcRi1HI+l0QiAT0y85XXuyqNnLB527spPK28XpXa+E/u7uj+/8VDqP849AKikRKWf+fNTUdoO+QsVpVXs2FWl1elUpRWl48SxV6Vhx3kHOrMMJ74LMqQ6X9aeZJZzLLuLkZRnJE2F67TGx9tv3OoksYMn1tkG3yamF4V+5AfNjXcsVg90JgMAAA==";
const SYNTHETIC_LONG_VIDEO_MEDIA_GZIP = "H4sIAAAAAAACCu2ZQYscRRiGv5mQBUMQkURymMMHiWIg01vdOzusAwUbQzAXiSDkpp2aqurtYru7eqpr3ZmclrCHHLwFPIyXIPgbPAmLN3+BBnIwF9GLQq4RIzWbrUXw4E0iXx/mebum662HnkMXPQBwqfOLtu5UCQAQWHdmDgCjzqh5D1ZHD2Ab/uHoAbx/FZ4CHKxOB4e1tQUAvFEXpTq9ZlB5J8L4wIfxPmyddvZ3eseLXPCF8r2/1Q9G3u01AGs9gDOHAIPPw/X94y/PvZxHJBKJRCLx1eOb9DwnEolEIpGe50QikUgkEul5TiQSif+Ob39dK+EB+h+vnX3x4vaTm79++/PjW998ce1HfHz5t9/n2XiEQ5TWaUzHm+g2smwD2WiLySnDId5KsvFo/cOPbn4wHOH1OzdQWqUlDvGGbReVLjxmjG0MM5Zt4hBL79vJ+vr+/n7ymVHaVqJJrNtZD6skpa8rHKJtvbFNN0EppkJyhk4XPEWlp5WVu5xN2IShaES16HQ4w1pzZQR2e9Nac4Ztt+Bp+Myd4mnC2IQljGFt5lrloSvMyJ1odjRPxyhLZ2uR15qn6J2uKtNxhlvzLSU9ZyhnNWeotFD3bKN5ll5LUyxE5/O22zUtT08KZm1ui6LTYZIvnRaq4ylW1u6KUguVn451lZH6dIBh41ZLSFMLHzRM47WrhNSKM5xWe04scmnrVqyEbNN5J0yjVW4a70S4pnCi1qFqX5ud0rec4a5emMbzbPMk5rVpwupSN1ruharV9HBLnO7KcKMll67AeuqdDndSuoJnGwnDWVids2TMcNaGmhXFnI/fw1nbed3yEZo2d8Iby9NkxFDMOFv9y31ePzicvPMuvNb//odPAWDt+hIvfHV0nLYvnqS7MR3E9Cimo5h+eutl+hJiwpi2Y7ob00FMj2I6iin2LWPfMvYtY98y9i1j3zL2LWMf+ZEf+ZEf+ZEf+ZHf/8nvdf3gfu/ele8O4M8/Hsa93EXay5Ef+ZEf+ZEf+ZEf+b0ae7nDs788PAdnnj+7/cmc9nLkR37kR37kR37kR370Xo5+K/IjP/Ijv//a7y/rfhtCdUIAAA==";
const RELEASE_BOUNDARY_CODES = new Set([
  "api-origin", "context-disposed", "cors", "credentials", "mutation", "observation-schema",
  "origin", "redirect", "public-video-redirect", "tenant", "transport", "fetch-transport", "fulfill-transport",
  "resource-manifest", "resource-scope", "resource-format", "resource-status", "resource-size",
  "resource-signature", "resource-type", "resource-disposition",
]);
// Mirrors e2e/helpers/releaseApiBoundary.ts's SESSION_DELETE_BLOCKER_LABELS /
// LECTURE_ONLY_DELETE_BLOCKER_LABELS (itself mirroring the fixed label
// vocabulary raised by SessionViewSet.destroy / LectureViewSet.destroy in
// the backend). Closed set, never user content.
const OMR_SESSION_DELETE_BLOCKER_LABELS = [
  "session enrollments", "attendance records", "exams", "homework enrollments",
  "homework assignments", "homeworks", "homework scores", "session progress",
  "lecture progress references", "clinic links", "risk logs", "videos",
  "video folders", "score edit drafts",
];
const OMR_DELETE_BLOCKER_LABELS = new Set([
  ...OMR_SESSION_DELETE_BLOCKER_LABELS,
  "lecture enrollments", "lecture progress", "clinic sessions", "section assignments",
  ...OMR_SESSION_DELETE_BLOCKER_LABELS.map((label) => `sessions with ${label}`),
]);
const SAFE_FAILURE_SOURCE_FILES = new Set([
  ...Object.keys(FLOW_COUNTS),
  "firstLoginGuide.ts", "qaStudentParentScenario.ts", "releaseApiBoundary.ts", "strictBrowser.ts", "wait.ts",
  "verifyAssessmentCopy.ts",
  "verifyOnlineWrittenSubmission.ts",
  "qrAttendanceRealuse.ts", "qrCameraInput.ts",
  "excelEnrollmentRealuse.ts", "excelAssessmentRealuse.ts", "excelImport.ts",
  "attendanceExcelRealuse.ts", "homeworkCriteriaRealuse.ts", "verifyScoreCorrectionWhileEditing.ts", "verifyMixedHomeworkScoreEdit.ts",
]);
const assessmentScheduleSpec = "student-parent-assessment-realuse.spec.ts";
const assessmentOnlyFailureSources = new Set(["verifySessionSchedules.ts", "verifySubmissionInbox.ts"]);
const isSafeFailureSource = (source, spec) => SAFE_FAILURE_SOURCE_FILES.has(source)
  || (spec === "student-parent-learning-realuse.spec.ts" && source === "firstLessonRecoveryRealuse.ts")
  || (spec === assessmentScheduleSpec && assessmentOnlyFailureSources.has(source));
const ASSESSMENT_SCHEDULE_FAILURE_PHASES = new Set([
  "assessment-schedule-setup-roster",
  "assessment-schedule-initial-create",
  "assessment-schedule-admin-attendance",
  "assessment-schedule-admin-scores",
  "assessment-schedule-student-projection",
  "assessment-schedule-transfer",
  "assessment-schedule-conflict-removal",
  "assessment-schedule-cleanup",
]);
const FLOW_FAILURE_KINDS = new Set(["boundary", "assertion", "locator-timeout", "transport", "other"]);
const LEARNING_FAILURE_PHASES = new Set([
  "teacher-thumbnail", "teacher-classes-open", "teacher-classes-persisted",
  "teacher-attendance-save", "teacher-attendance-undo", "teacher-session-summary",
  "teacher-video-list", "teacher-video-reload", "teacher-attendance-export",
  "attendance-prepare", "attendance-submit", "attendance-download", "attendance-workbook", "attendance-restore",
]);
const HOMEWORK_FAILURE_PHASES = new Set([
  "feedback-setup", "feedback-score-edit", "feedback-correction", "feedback-order", "feedback-report", "feedback-results",
  "feedback-restore-order", "feedback-criteria", "feedback-post-criteria", "criteria-setup", "criteria-open", "criteria-invalid-input",
  "criteria-save", "criteria-reload", "criteria-api", "criteria-parent", "criteria-preview",
  "preview-compose", "preview-preflight", "preview-personalization", "preview-final",
  "notice-inbox", "notice-preview", "notice-grade", "notice-student",
]);
const SAFE_FAILURE_STATIC_ENDPOINTS = new Set([
  "/api/v1/clinic/idcard/",
  "/api/v1/clinic/participants/",
  "/api/v1/clinic/participants/bulk-create/",
  "/api/v1/clinic/participants/by_session/",
  "/api/v1/clinic/sessions/",
  "/api/v1/clinic/sessions/tree/",
  "/api/v1/clinic/sessions/locations/",
  "/api/v1/core/tenant/by-host/",
  "/api/v1/media/playback/end/",
  "/api/v1/media/playback/events/",
  "/api/v1/media/playback/v2/events/",
  "/api/v1/media/playback/v2/end/",
  "/api/v1/media/playback/heartbeat/",
  "/api/v1/media/playback/refresh/",
  "/api/v1/media/playback/renew/",
  "/api/v1/media/playback/start/",
  "/api/v1/storage/inventory/",
  "/api/v1/storage/inventory/upload/",
  "/api/v1/student/video/me/",
  "/api/v1/students/me/activity/",
  "/api/v1/students/me/activity/homework-open/",
  "/api/v1/token/",
  "/api/v1/token/refresh/",
  "/clinic/participants/",
  "/clinic/sessions/",
  "/lectures/lectures/",
  "/lectures/sessions/",
  "/students/",
  "/students/registration_requests/",
  "/students/bulk_delete/",
  "/students/bulk_permanent_delete/",
]);
const SAFE_FAILURE_ENDPOINT_SHAPES = [
  [/^\/api\/v1\/clinic\/participants\/[1-9][0-9]*\/$/, "/api/v1/clinic/participants/:id/"],
  [/^\/api\/v1\/clinic\/participants\/[1-9][0-9]*\/set_status\/$/, "/api/v1/clinic/participants/:id/set_status/"],
  [/^\/api\/v1\/clinic\/participants\/[1-9][0-9]*\/change-booking\/$/, "/api/v1/clinic/participants/:id/change-booking/"],
  [/^\/api\/v1\/clinic\/sessions\/[1-9][0-9]*\/$/, "/api/v1/clinic/sessions/:id/"],
  [/^\/api\/v1\/clinic\/sessions\/[1-9][0-9]*\/availability\/$/, "/api/v1/clinic/sessions/:id/availability/"],
  [/^\/api\/v1\/student\/video\/sessions\/[1-9][0-9]*\/videos\/$/, "/api/v1/student/video/sessions/:id/videos/"],
  [/^\/api\/v1\/student\/video\/videos\/[1-9][0-9]*\/progress\/$/, "/api/v1/student/video/videos/:id/progress/"],
  [/^\/api\/v1\/student\/video\/videos\/[1-9][0-9]*\/playback\/$/, "/api/v1/student/video/videos/:id/playback/"],
  [/^\/api\/v1\/storage\/inventory\/files\/[1-9][0-9]*\/$/, "/api/v1/storage/inventory/files/:id/"],
  [/^\/api\/v1\/storage\/inventory\/folders\/[1-9][0-9]*\/$/, "/api/v1/storage/inventory/folders/:id/"],
  [/^\/storage\/inventory\/files\/[1-9][0-9]*\/$/, "/storage/inventory/files/:id/"],
  [/^\/storage\/inventory\/folders\/[1-9][0-9]*\/$/, "/storage/inventory/folders/:id/"],
  [/^\/clinic\/participants\/[1-9][0-9]*\/$/, "/clinic/participants/:id/"],
  [/^\/clinic\/sessions\/[1-9][0-9]*\/$/, "/clinic/sessions/:id/"],
  [/^\/lectures\/lectures\/[1-9][0-9]*\/$/, "/lectures/lectures/:id/"],
  [/^\/lectures\/sessions\/[1-9][0-9]*\/$/, "/lectures/sessions/:id/"],
];
const SAFE_REQUEST_TRANSPORT_TEMPLATES = new Set([
  ...SAFE_FAILURE_STATIC_ENDPOINTS,
  ...SAFE_FAILURE_ENDPOINT_SHAPES.map(([, template]) => template),
]);
const SAFE_FAILURE_QUERY_KEYS = new Set([
  "access_check", "enrollment", "enrollment_id", "filter", "ids", "include_support",
  "limit", "page", "page_size", "q", "scope", "status", "student_ps",
]);
const LONG_VIDEO_ERROR_PATTERNS = [
  ["test-timeout", /Test timeout of [0-9]+ms exceeded/i],
  ["fixture-timeout", /Fixture ["'][^"']+["'] timeout of [0-9]+ms exceeded/i],
  ["context-closed", /Target page, context or browser has been closed|Test ended\.?/i],
  ["page-crashed", /Page crashed|browser has disconnected/i],
  ["playback-below-690", /toBeGreaterThanOrEqual[\s\S]{0,500}(?:Expected:\s*>=\s*690|690)/i],
  ["poll-timeout", /Timeout [0-9]+ms exceeded while waiting on the predicate/i],
  ["video-evaluate-failed", /locator\.evaluate/i],
  ["route-handler-failed", /route\.(?:fetch|fulfill|fallback)/i],
];
const PROCESS_STOP_REASONS = new Set(["exited", "external-signal", "spawn-error", "stdout-limit", "timeout", "requested"]);
const PROCESS_SIGNALS = new Set(["SIGABRT", "SIGBUS", "SIGFPE", "SIGHUP", "SIGILL", "SIGINT", "SIGKILL", "SIGPIPE", "SIGQUIT", "SIGSEGV", "SIGTERM", "SIGTRAP"]);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
const canonical = (value) => JSON.stringify(value, function (_key, item) {
  return item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item;
});
const PREFLIGHT_STAGES = ["process", "bundle", "governance", "iam", "document", "host", "ssm"];
const PREFLIGHT_CHECKS = PREFLIGHT_STAGES.slice(1);

function initialPreflightEvidence(frontendSha, diagnosticOnly, diagnosticScope) {
  return {
    frontendSha: /^[a-f0-9]{40}$/.test(frontendSha || "") ? frontendSha : null,
    diagnosticOnly,
    diagnosticScope,
    selectedSpecs: diagnosticScope === "excel-learning-homework" ? [...EXCEL_LEARNING_HOMEWORK_SPECS]
      : diagnosticScope === "video-multipart-storage" ? [VIDEO_MULTIPART_STORAGE_SPEC] : null,
    backendGovernanceSha: null, backendReleaseId: null, apiDigest: null, instanceId: null,
    tenantCode: null, artifactSha256: null, cases: null, documentSha256: {}, cleanup: null,
    crossTenantCleanup: null,
    crossPostCleanupInspectObservation: null,
    operationObservation: null, cleanupObservation: null, inspectObservation: null,
    postCleanupInspectOperationObservation: null, postCleanupInspectObservation: null,
    realUseObservation: null,
    realUseProcessObservation: null,
    apiTunnelProcessObservation: null,
    videoRuntimeObservation: null,
    postPlaybackInspectObservation: null,
    preflightStage: "process",
    preflightChecks: Object.fromEntries(PREFLIGHT_CHECKS.map((name) => [name, false])),
    terminalOutcome: "preflight_running", passed: false,
    failures: ["development preflight unfinished; cleanup not proven",
      ...(diagnosticOnly ? ["diagnostic full suite is non-promotable; normal release gate remains required"] : [])],
  };
}

function observeLongVideoBrowserEvidence(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const expectedKeys = [
    "bootstrapCount", "consoleErrorCount", "contexts", "desktop", "endBeforeRenewCount",
    "horizontalOverflowCount", "initialMasterLoadCount", "initialMediaLoadCount",
    "maxReloadDriftSeconds", "minimumPlaybackSeconds", "minimumRenewalAdvanceSeconds",
    "minimumWallSeconds", "mobile", "pageErrorCount", "posterLoadCount", "progressPersistedCount",
    "renewCount", "requestErrorCount", "sameDomCount", "sameSessionCount", "schema",
    "sourceReloadCount", "tokenRotationCount",
    "bootstrapPolicyObservedCount", "bootstrapPolicyMonitoringTrueCount", "bootstrapPolicyProctoredCount",
  ];
  if (Object.keys(payload).sort().join(",") !== expectedKeys.sort().join(",")) return null;
  if (payload.schema !== "student-video-renewal/v1") return null;
  const numericKeys = expectedKeys.filter((key) => key !== "schema");
  if (numericKeys.some((key) => !Number.isInteger(payload[key]) || payload[key] < 0 || payload[key] > 10_000)) return null;
  if (payload.contexts !== 2 || payload.desktop !== 1 || payload.mobile !== 1
    || payload.minimumPlaybackSeconds < 690 || payload.minimumPlaybackSeconds > 900
    || payload.minimumWallSeconds < 690 || payload.minimumWallSeconds > 1_000
    || payload.bootstrapCount !== 2 || payload.renewCount !== 2 || payload.endBeforeRenewCount !== 0
    || payload.initialMasterLoadCount < 2 || payload.initialMediaLoadCount < 4
    || payload.posterLoadCount < 2
    || payload.minimumRenewalAdvanceSeconds < 5 || payload.sourceReloadCount !== 0
    || payload.sameDomCount !== 2 || payload.sameSessionCount !== 2 || payload.tokenRotationCount !== 2
    || payload.progressPersistedCount !== 2 || payload.maxReloadDriftSeconds > 2
    || payload.consoleErrorCount !== 0 || payload.pageErrorCount !== 0
    || payload.requestErrorCount !== 0 || payload.horizontalOverflowCount !== 0
    || payload.bootstrapPolicyMonitoringTrueCount > payload.bootstrapPolicyObservedCount
    || payload.bootstrapPolicyProctoredCount > payload.bootstrapPolicyObservedCount) return null;
  return {
    schemaMatches: true,
    contextCount: payload.contexts,
    desktopCount: payload.desktop,
    mobileCount: payload.mobile,
    minimumPlaybackSeconds: payload.minimumPlaybackSeconds,
    minimumWallSeconds: payload.minimumWallSeconds,
    bootstrapCount: payload.bootstrapCount,
    renewCount: payload.renewCount,
    endBeforeRenewCount: payload.endBeforeRenewCount,
    initialMasterLoadCount: payload.initialMasterLoadCount,
    initialMediaLoadCount: payload.initialMediaLoadCount,
    posterLoadCount: payload.posterLoadCount,
    minimumRenewalAdvanceSeconds: payload.minimumRenewalAdvanceSeconds,
    sourceReloadCount: payload.sourceReloadCount,
    sameDomCount: payload.sameDomCount,
    sameSessionCount: payload.sameSessionCount,
    tokenRotationCount: payload.tokenRotationCount,
    progressPersistedCount: payload.progressPersistedCount,
    maxReloadDriftSeconds: payload.maxReloadDriftSeconds,
    consoleErrorCount: payload.consoleErrorCount,
    pageErrorCount: payload.pageErrorCount,
    requestErrorCount: payload.requestErrorCount,
    horizontalOverflowCount: payload.horizontalOverflowCount,
    bootstrapPolicyObservedCount: payload.bootstrapPolicyObservedCount,
    bootstrapPolicyMonitoringTrueCount: payload.bootstrapPolicyMonitoringTrueCount,
    bootstrapPolicyProctoredCount: payload.bootstrapPolicyProctoredCount,
  };
}

function observeLongVideoFailure(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  if (Object.keys(payload).sort().join(",") !== "contexts,schema"
    || payload.schema !== "student-video-renewal-failure/v1"
    || !Array.isArray(payload.contexts) || payload.contexts.length !== 2) return null;
  const expectedKeys = [
    "accessCheckCount", "bootstrapCount", "consoleErrorCount", "currentTime", "duration", "ended",
    "latestProgress", "masterLoads", "mediaLoads", "networkState", "pageErrorCount", "paused",
    "progressCount", "readyState", "renewCount", "requestErrorCount", "responseFailureCode", "responseFailureKind", "videoMounted", "viewport",
    "wallSeconds",
  ];
  const numericKeys = [
    "accessCheckCount", "bootstrapCount", "consoleErrorCount", "masterLoads", "mediaLoads",
    "pageErrorCount", "progressCount", "renewCount", "requestErrorCount", "wallSeconds",
  ];
  const nullableNumericKeys = ["currentTime", "duration", "latestProgress", "networkState", "readyState"];
  const nullableBooleanKeys = ["ended", "paused"];
  const responseCaptureKinds = new Set([
    "bootstrap", "access", "session-list", "video-home", "renewal", "progress", "other",
  ]);
  const responseFailureCodes = new Set([
    "api-origin", "method", "session-identity", "items-shape",
    "current-item", "poster", "playback-contract", "other",
  ]);
  const contexts = payload.contexts.map((context) => {
    if (!context || typeof context !== "object" || Array.isArray(context)
      || Object.keys(context).sort().join(",") !== expectedKeys.sort().join(",")
      || !["desktop", "mobile"].includes(context.viewport)
      || typeof context.videoMounted !== "boolean"
      || numericKeys.some((key) => !Number.isInteger(context[key]) || context[key] < 0 || context[key] > 10_000)
      || nullableNumericKeys.some((key) => context[key] !== null
        && (!Number.isInteger(context[key]) || context[key] < 0 || context[key] > 10_000))
      || nullableBooleanKeys.some((key) => context[key] !== null && typeof context[key] !== "boolean")
      || (context.responseFailureCode !== null && !responseFailureCodes.has(context.responseFailureCode))
      || (context.responseFailureKind !== null && !responseCaptureKinds.has(context.responseFailureKind))) return null;
    return Object.fromEntries(expectedKeys.map((key) => [key, context[key]]));
  });
  if (contexts.some((context) => context === null)
    || contexts.filter((context) => context.viewport === "desktop").length !== 1
    || contexts.filter((context) => context.viewport === "mobile").length !== 1) return null;
  return { schemaMatches: true, contexts };
}

function safePathTemplate(rawPath) {
  if (typeof rawPath !== "string" || rawPath.length < 1 || rawPath.length > 300 || !rawPath.startsWith("/")) return null;
  let target;
  try { target = new URL(rawPath, "https://release.invalid"); } catch { return null; }
  if (!/^[A-Za-z0-9_./:-]+$/.test(target.pathname)) return null;
  const pathTemplate = SAFE_REQUEST_TRANSPORT_TEMPLATES.has(target.pathname)
    ? target.pathname
    : SAFE_FAILURE_ENDPOINT_SHAPES.find(([pattern]) => pattern.test(target.pathname))?.[1] ?? null;
  if (!pathTemplate) return null;
  const queryKeys = [...new Set([...target.searchParams.keys()])]
    .filter((key) => SAFE_FAILURE_QUERY_KEYS.has(key))
    .sort();
  return { pathTemplate, queryKeys };
}

function observeFailureDiagnostics(messages) {
  const diagnostics = new Map();
  const add = (diagnostic) => {
    const key = JSON.stringify(diagnostic);
    diagnostics.set(key, diagnostic);
  };
  for (const message of messages) {
    for (const match of message.matchAll(/Release request rejected \[([a-z-]+)\]\s+(GET|HEAD|OPTIONS|POST|PUT|PATCH|DELETE)\s+(\/[^\s]*)/g)) {
      const boundaryCode = RELEASE_BOUNDARY_CODES.has(match[1]) ? match[1] : null;
      const path = safePathTemplate(match[3]);
      if (boundaryCode && path) add({
        code: "boundary", boundaryCode, method: match[2],
        pathTemplate: path.pathTemplate, queryKeys: path.queryKeys, status: null,
      });
    }
    for (const match of message.matchAll(/(?:^|\s)(GET|HEAD|OPTIONS|POST|PUT|PATCH|DELETE)\s+(\/[^\s]*)\s+returned\s+(\d{3})(?::|\s|$)/g)) {
      const path = safePathTemplate(match[2]);
      const status = Number(match[3]);
      if (path && status >= 100 && status <= 599) add({
        code: "api-status", boundaryCode: null, method: match[1],
        pathTemplate: path.pathTemplate, queryKeys: path.queryKeys, status,
      });
    }
  }
  return [...diagnostics.values()].sort((a, b) => a.code.localeCompare(b.code)
    || String(a.boundaryCode).localeCompare(String(b.boundaryCode))
    || a.method.localeCompare(b.method) || a.pathTemplate.localeCompare(b.pathTemplate)
    || a.queryKeys.join(",").localeCompare(b.queryKeys.join(",")) || Number(a.status) - Number(b.status));
}

function observeRequestTransportDiagnostic(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)
    || Object.keys(payload).sort().join(",") !== "method,pathTemplate,requestKind,stage,transportCode"
    || !["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"].includes(payload.method)
    || !SAFE_REQUEST_TRANSPORT_TEMPLATES.has(payload.pathTemplate)
    || !["read", "mutation"].includes(payload.requestKind)
    || !["initial", "retry"].includes(payload.stage)
    || !["context-disposed", "timeout", "transport"].includes(payload.transportCode)
    || (["GET", "HEAD", "OPTIONS"].includes(payload.method) !== (payload.requestKind === "read"))
    || (payload.requestKind === "mutation" && payload.stage !== "initial")) return null;
  return Object.fromEntries(["method", "pathTemplate", "requestKind", "stage", "transportCode"]
    .map((key) => [key, payload[key]]));
}

function validPublicVideoPlayback(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = ["paused", "ended", "readyState", "networkState", "width", "height", "currentTime", "initialTime", "duration",
    "mediaError", "adShowing", "adInterrupting", "playerState", "identityMatches", "errorVisible", "errorClass"];
  const integer = (item, max) => typeof item === "number" && Number.isSafeInteger(item) && item >= 0 && item <= max;
  const time = item => item === null || (typeof item === "number" && Number.isFinite(item) && item >= 0 && item <= 604800);
  return Object.keys(value).sort().join(",") === keys.sort().join(",")
    && ["paused", "ended", "adShowing", "adInterrupting", "errorVisible"].every(key => typeof value[key] === "boolean")
    && integer(value.readyState, 4) && integer(value.networkState, 3) && integer(value.width, 16384) && integer(value.height, 16384)
    && time(value.currentTime) && time(value.initialTime) && time(value.duration)
    && (value.mediaError === null || (typeof value.mediaError === "number" && [1, 2, 3, 4].includes(value.mediaError)))
    && (value.playerState === null || (typeof value.playerState === "number" && [-1, 0, 1, 2, 3, 5].includes(value.playerState)))
    && (value.identityMatches === null || typeof value.identityMatches === "boolean")
    && typeof value.errorClass === "string" && ["none", "bot-check", "unavailable", "embedding-disabled", "other"].includes(value.errorClass);
}

function validPublicVideoAvailability(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || value.schema !== "public-video-availability/v1" || ![1366, 390].includes(value.viewport)) return false;
  if (value.outcome === "not-demonstrated") return Object.keys(value).sort().join(",") === "outcome,phase,playback,reason,schema,viewport"
    && ["ready", "play", "pause"].includes(value.phase)
    && ["provider-state", "observation-timeout", "control-timeout"].includes(value.reason)
    && (value.playback === null || (validPublicVideoPlayback(value.playback) && value.playback.identityMatches !== false));
  if (Object.keys(value).sort().join(",") !== "outcome,playback,schema,viewport"
    || !validPublicVideoPlayback(value.playback)) return false;
  const p = value.playback;
  if (p.identityMatches !== true || p.mediaError !== null || p.adShowing || p.adInterrupting || !p.paused || p.ended) return false;
  if (value.outcome === "bot-confirmation") return p.errorVisible && p.errorClass === "bot-check"
    && p.playerState === -1 && p.readyState === 0 && p.currentTime === 0 && p.initialTime !== null;
  return value.outcome === "played-paused" && !p.errorVisible && p.errorClass === "none"
    && p.playerState === 2 && p.readyState >= 2 && p.width > 0 && p.height > 0
    && p.currentTime !== null && p.initialTime !== null && p.currentTime > p.initialTime + 1;
}

export function assertPublicVideoAvailability(observation) {
  assert.equal(observation.rejectedPublicVideoAvailabilityCount, 0, "Invalid public video availability evidence");
  const values = observation.publicVideoAvailability;
  assert.ok(Array.isArray(values) && values.length === 2, "Both public video viewports require provider evidence");
  assert.deepEqual(values.map(value => value.viewport).sort((a, b) => a - b), [390, 1366]);
  for (const { specFile, resultOrdinal, ...value } of values) {
    assert.equal(specFile, "public-video-realuse.spec.ts");
    assert.ok(Number.isSafeInteger(resultOrdinal) && resultOrdinal > 0);
    assert.ok(validPublicVideoAvailability(value), "Provider outcome cannot imply unobserved playback");
  }
}

function observeReleaseContextSnapshot(payload) {
  const record = (value) => value && typeof value === "object" && !Array.isArray(value);
  const count = (value, max = 1_000_000) => Number.isSafeInteger(value) && value >= 0 && value <= max;
  const keys = ["schema", "observationOrdinal", "contextOrdinal", "snapshotSequence", "events",
    "droppedEventCount", "droppedRequestTransportDiagnosticCount", "unknownPathEventCounts"];
  const phases = ["route-fetch", "route-fulfill", "api-request"];
  if (!record(payload) || Object.keys(payload).sort().join(",") !== [...keys].sort().join(",")
    || payload.schema !== "release-context-observation/v1"
    || !count(payload.observationOrdinal) || payload.observationOrdinal < 1
    || !count(payload.snapshotSequence) || payload.snapshotSequence < 1
    || (payload.contextOrdinal !== null && (!count(payload.contextOrdinal) || payload.contextOrdinal < 1))
    || !count(payload.droppedEventCount) || !count(payload.droppedRequestTransportDiagnosticCount)
    || !record(payload.unknownPathEventCounts)
    || Object.keys(payload.unknownPathEventCounts).sort().join(",") !== [...phases].sort().join(",")
    || phases.some((phase) => !count(payload.unknownPathEventCounts[phase]))
    || !Array.isArray(payload.events) || payload.events.length > 128) return null;
  const required = ["phase", "stage", "elapsedMs", "closing", "activeRouteCount"];
  const timingKeys = ["requestOrdinal", "requestStartedElapsedMs", "attemptDurationMs"];
  const pageKeys = ["pageOrdinal", "startDocumentLoadOrdinal", "endDocumentLoadOrdinal", "startNavigationOrdinal", "endNavigationOrdinal"];
  const optional = ["method", "pathTemplate", "nativeCode", "nativeKind", "category", "sourceKind", "externalOrigin", "publicProvider", "publicEmbedRequestIdentity", ...timingKeys, ...pageKeys];
  const embedIdentityOrdinals = new Set();
  for (const event of payload.events) {
    if (!record(event) || required.some((key) => !Object.hasOwn(event, key))
      || Object.keys(event).some((key) => !required.includes(key) && !optional.includes(key))
      || ![...phases, "route-handler", "browser-console", "browser-pageerror", "page-close", "page-crash", "context-close", "browser-disconnected", "public-embed-request-identity"].includes(event.phase)
      || !["initial", "retry", "recovered", "terminal"].includes(event.stage)
      || !count(event.elapsedMs, 2 * 60 * 60_000) || !count(event.activeRouteCount) || typeof event.closing !== "boolean"
      || (Object.hasOwn(event, "method") && !["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE", "other"].includes(event.method))
      || (Object.hasOwn(event, "pathTemplate") && event.pathTemplate !== null && !SAFE_REQUEST_TRANSPORT_TEMPLATES.has(event.pathTemplate))
      || (Object.hasOwn(event, "nativeCode") && !["ECONNRESET", "ECONNREFUSED", "EPIPE", "ETIMEDOUT", "timeout", "context-disposed", "other"].includes(event.nativeCode))
      || (Object.hasOwn(event, "nativeKind") && !["http-header-overflow", "socket-hang-up", "response-aborted", "decompression", "ECONNRESET", "ECONNREFUSED", "EPIPE", "ETIMEDOUT", "timeout", "context-disposed", "other"].includes(event.nativeKind))
      || timingKeys.some((key) => Object.hasOwn(event, key) && !count(event[key], 2 * 60 * 60_000))
      || pageKeys.some((key) => Object.hasOwn(event, key) && event[key] !== null && !count(event[key]))
      || (Object.hasOwn(event, "category") && !["cors", "chunk", "network", "resource", "runtime", "other"].includes(event.category))
      || (Object.hasOwn(event, "sourceKind") && !["local", "api", "vendor", "unknown"].includes(event.sourceKind))) return null;
    if (event.phase === "public-embed-request-identity") {
      const identity = event.publicEmbedRequestIdentity;
      const identityKeys = ["refererPresent", "refererMatchesEmbeddingOrigin", "originParamMatches"];
      if (payload.contextOrdinal === null || event.stage !== "initial"
        || Object.keys(event).sort().join(",") !== [...required, "requestOrdinal", "publicEmbedRequestIdentity"].sort().join(",")
        || !count(event.requestOrdinal) || event.requestOrdinal < 1
        || !record(identity) || Object.keys(identity).sort().join(",") !== [...identityKeys].sort().join(",")
        || identityKeys.some(key => typeof identity[key] !== "boolean") || !identity.originParamMatches
        || (identity.refererMatchesEmbeddingOrigin && !identity.refererPresent)
        || embedIdentityOrdinals.size >= 2 || embedIdentityOrdinals.has(event.requestOrdinal)) return null;
      embedIdentityOrdinals.add(event.requestOrdinal);
      continue;
    }
    if (Object.hasOwn(event, "publicEmbedRequestIdentity")) return null;
    if (Object.hasOwn(event, "publicProvider")) {
      const provider = event.publicProvider;
      const responseObservation = event.phase === "route-fetch";
      const hasDuration = record(provider) && Object.hasOwn(provider, "fetchDurationMs");
      if ((!responseObservation && event.phase !== "route-handler") || event.stage !== "terminal" || Object.hasOwn(event, "externalOrigin")
        || !record(provider) || Object.keys(provider).sort().join(",") !== ["httpStatus", "operation", "providerClass", "resourceKind", ...(hasDuration ? ["fetchDurationMs"] : [])].sort().join(",")
        || !["youtube.com", "youtube-nocookie.com", "ytimg.com", "googlevideo.com", "gstatic.com", "google.com", "googleapis.com", "googleusercontent.com", "ggpht.com", "doubleclick.net", "googlesyndication.com", "googleadservices.com"].includes(provider.providerClass)
        || !["thumbnail", "embed", "player"].includes(provider.resourceKind)
        || !["headers", "fetch", "redirect", "fulfill"].includes(provider.operation)
        || (responseObservation ? provider.operation !== "fetch" || !Number.isSafeInteger(provider.httpStatus) || provider.httpStatus < 400 || provider.httpStatus > 599
          : ["headers", "fetch"].includes(provider.operation) ? provider.httpStatus !== null
            : !Number.isSafeInteger(provider.httpStatus) || provider.httpStatus < 100 || provider.httpStatus > 599)
        || (hasDuration && (!responseObservation || !count(provider.fetchDurationMs, 30_000)))
        || (provider.operation === "redirect" && (provider.httpStatus < 300 || provider.httpStatus >= 400))) return null;
    }
    if (Object.hasOwn(event, "externalOrigin")) {
      const external = event.externalOrigin;
      const booleans = ["frameExists", "frameAdmitted", "frameExactEmbed", "trustedAncestor", "hasPort", "hasHash", "hasCredentials"];
      const externalKeys = [...booleans, "providerClass", "resourceType", "frameDetached", "protocol"];
      if (event.phase !== "route-handler" || event.stage !== "terminal" || !record(external)
        || Object.keys(external).sort().join(",") !== externalKeys.sort().join(",")
        || booleans.some(key => typeof external[key] !== "boolean")
        || (external.frameDetached !== null && typeof external.frameDetached !== "boolean")
        || !["youtube.com", "youtube-nocookie.com", "ytimg.com", "googlevideo.com", "gstatic.com", "google.com", "googleapis.com", "googleusercontent.com", "ggpht.com", "doubleclick.net", "googlesyndication.com", "googleadservices.com", "other"].includes(external.providerClass)
        || !["document", "image", "script", "stylesheet", "font", "media", "xhr", "fetch", "other"].includes(external.resourceType)
        || !["https", "http", "other"].includes(external.protocol)) return null;
    }
    if (phases.includes(event.phase) || event.phase === "route-handler") {
      if (!Object.hasOwn(event, "method") || !Object.hasOwn(event, "pathTemplate")) return null;
      if (event.phase === "route-handler" && event.stage !== "terminal") return null;
    } else if (event.stage !== "terminal") return null;
  }
  return { ...Object.fromEntries(keys.map((key) => [key, payload[key]])),
    events: payload.events.map((event) => ({ ...event })), unknownPathEventCounts: { ...payload.unknownPathEventCounts } };
}

export function observeReleaseTestResult(stdout) {
  const observation = {
    reportStatus: "unparsed",
    stats: { expected: null, skipped: null, unexpected: null, flaky: null },
    failedFiles: [], failureLocations: [], boundaryCodes: [], failureDiagnostics: [], runnerErrorCount: null,
    readFetchRetries: null, mutationReplays: null, suppressedAnalyticsBatches: null,
    suppressedAnalyticsEvents: null, suppressedCloudflareBeacons: null,
    requestTransportDiagnostics: [],
    contextObservations: [], rejectedContextObservationCount: 0, droppedContextObservationCount: 0,
    reportedTestErrors: [], testFailureObservations: [], omrCleanupStatuses: [], crossTenantDenialProbes: [],
    learningFlowFailures: [], homeworkFlowFailures: [], studentExamEntryObservations: [],
    strictBrowserDefects: [], strictBrowserSuppressions: [], clinicInteractionTimings: [],
    publicVideoAvailability: [], rejectedPublicVideoAvailabilityCount: 0,
    rejectedFailureObservationCount: 0, droppedFailureObservationCount: 0,
    longVideo: null, longVideoFailure: null, longVideoErrorCodes: [], longVideoResult: null,
    longVideoCheckpoint: { desktop: null, mobile: null },
    longVideoPagehideListener: {
      desktop: { "playback-running": null, "before-reload": null },
      mobile: { "playback-running": null, "before-reload": null },
    },
  };
  let report;
  try { report = JSON.parse(typeof stdout === "string" ? stdout : ""); }
  catch { return observation; }
  observation.reportStatus = "parsed";
  const safeCount = (value) => Number.isInteger(value) && value >= 0 && value <= 1000 ? value : null;
  observation.stats = Object.fromEntries(Object.keys(observation.stats)
    .map((name) => [name, safeCount(report?.stats?.[name])]));
  observation.runnerErrorCount = safeCount(Array.isArray(report?.errors) ? report.errors.length : null);
  const failedFiles = new Set();
  const failureLocations = new Map();
  const messages = [];
  const transportKeys = [
    "readFetchRetries", "mutationReplays", "suppressedAnalyticsBatches",
    "suppressedAnalyticsEvents", "suppressedCloudflareBeacons",
  ];
  const transportTotals = Object.fromEntries(transportKeys.map((key) => [key, 0]));
  const transportEvidenceCounts = Object.fromEntries(transportKeys.map((key) => [key, 0]));
  const longVideoEvidence = [];
  const longVideoFailureEvidence = [];
  const longVideoResults = [];
  const longVideoMessages = [];
  const requestTransportDiagnostics = new Map();
  const contextObservations = new Map();
  const httpStatus = (value) => Number.isInteger(value) && value >= 100 && value <= 599;
  const exactKeys = (value, keys) => value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).sort().join(",") === [...keys].sort().join(",");
  const addFailureObservation = (name, value) => {
    if (observation[name].length < 128) observation[name].push(value);
    else observation.droppedFailureObservationCount++;
  };
  let resultOrdinal = 0;
  const collectErrors = (errors) => {
    for (const error of Array.isArray(errors) ? errors : []) {
      if (typeof error?.message === "string") messages.push(error.message);
    }
  };
  const collectFailureLocation = (error, specFile) => {
    const source = path.basename(String(error?.location?.file || ""));
    const line = error?.location?.line;
    const column = error?.location?.column;
    if (!Object.hasOwn(FLOW_COUNTS, specFile) || !isSafeFailureSource(source, specFile)
      || !Number.isInteger(line) || line < 1 || line > 100_000
      || !Number.isInteger(column) || column < 1 || column > 10_000) return;
    const key = `${specFile}:${source}:${line}:${column}`;
    failureLocations.set(key, { specFile, sourceFile: source, line, column });
  };
  collectErrors(report?.errors);
  const visit = (suite) => {
    for (const spec of Array.isArray(suite?.specs) ? suite.specs : []) {
      const file = path.basename(String(spec.file || suite.file || ""));
      for (const test of Array.isArray(spec.tests) ? spec.tests : []) {
        const results = Array.isArray(test.results) ? test.results : [];
        const failed = test.expectedStatus !== "passed" || test.status !== "expected"
          || results.length !== 1 || results[0]?.status !== "passed";
        if (failed && Object.hasOwn(FLOW_COUNTS, file)) failedFiles.add(file);
        if (failed && file === "video-playback-renewal.realuse.spec.ts") {
          const result = results.length === 1 ? results[0] : null;
          const allowedTestStatuses = new Set(["expected", "unexpected", "flaky", "skipped"]);
          const allowedResultStatuses = new Set(["passed", "failed", "timedOut", "skipped", "interrupted"]);
          const configuredTimeouts = Array.isArray(report?.config?.projects)
            ? report.config.projects.map((project) => project?.timeout)
              .filter((timeout) => Number.isInteger(timeout)
                && timeout >= 0 && timeout <= 2 * 60 * 60_000)
            : [];
          const configuredTimeoutMs = configuredTimeouts.length === 1 ? configuredTimeouts[0] : null;
          const durationMs = Number.isInteger(result?.duration)
            && result.duration >= 0 && result.duration <= 2 * 60 * 60_000 ? result.duration : null;
          const resultErrors = [
            ...(Array.isArray(result?.errors) ? result.errors : []),
            ...(result?.error ? [result.error] : []),
          ];
          longVideoResults.push({
            configuredTimeoutMs,
            expectedStatus: test.expectedStatus === "passed" ? "passed" : null,
            testStatus: allowedTestStatuses.has(test.status) ? test.status : null,
            resultCount: results.length,
            resultStatus: allowedResultStatuses.has(result?.status) ? result.status : null,
            durationMs,
            errorCount: safeCount(resultErrors.length),
          });
        }
        for (const result of results) {
          resultOrdinal++;
          const resultErrors = [
            ...(Array.isArray(result?.errors) ? result.errors : []),
            ...(result?.error ? [result.error] : []),
          ];
          collectErrors(resultErrors);
          if (failed) for (const error of resultErrors) collectFailureLocation(error, file);
          if (failed && Object.hasOwn(FLOW_COUNTS, file)) {
            // `error` aliases the first entry of `errors` in Playwright JSON.
            // Preserve reported order once; an overwritten JS error needs its
            // explicit source marker, not a fabricated "first assertion".
            const orderedErrors = Array.isArray(result.errors) && result.errors.length ? result.errors : result.error ? [result.error] : [];
            for (const [index, error] of orderedErrors.entries()) {
              const message = typeof error?.message === "string" ? error.message : "";
              const firstLine = message.replace(/\u001b\[[0-9;]*m/g, "").trim().split(/\r?\n/, 1)[0];
              const statuses = observeFailureDiagnostics([message]).filter((item) => item.code === "api-status");
              const kind = statuses.length === 1 ? "http-status"
                : /Release API boundary failed:|Release request rejected/.test(firstLine) ? "boundary"
                : /expect\(|Expected values|AssertionError/.test(firstLine) ? "assertion"
                : /^(?:Test timeout of \d+ms exceeded\.|".+" hook timeout of \d+ms exceeded\.|Tearing down ".+" exceeded the test timeout of \d+ms\.)$/.test(firstLine) ? "test-timeout"
                : /locator\.[a-z]+:.*(?:Timeout|timeout)/.test(firstLine) ? "locator-timeout" : "other";
              const source = path.basename(String(error?.location?.file || ""));
              addFailureObservation("reportedTestErrors", { specFile: file, resultOrdinal, errorOrdinal: index + 1,
                sourceFile: isSafeFailureSource(source, file) ? source : null, kind,
                expectedStatus: null, receivedStatus: statuses.length === 1 ? statuses[0].status : null });
            }
          }
          if (file === "video-playback-renewal.realuse.spec.ts") {
            for (const error of resultErrors) {
              if (typeof error?.message === "string") longVideoMessages.push(error.message);
            }
          }
          const flowFailureCounts = { learningFlowFailures: 0, homeworkFlowFailures: 0 };
          for (const output of Array.isArray(result?.stdout) ? result.stdout : []) {
            const text = typeof output === "string" ? output : output?.text;
            for (const line of typeof text === "string" ? text.split(/\r?\n/) : []) {
              let payload;
              try { payload = JSON.parse(line); } catch { continue; }
              if (Object.hasOwn(payload ?? {}, "releaseStudentExamEntry")) {
                const entry = payload.releaseStudentExamEntry;
                const valid = file === assessmentScheduleSpec && exactKeys(payload, ["releaseStudentExamEntry"])
                  && exactKeys(entry, ["issue", "detailStatus", "listStatus", "sessionCount", "listCount",
                    "targetInSession", "targetListed", "identityMatches"])
                  && ["detail", "identity", "target-in-session", "list", "target-in-list", "link", "selection"].includes(entry.issue)
                  && [entry.detailStatus, entry.listStatus].every(status => status === null || httpStatus(status))
                  && [entry.sessionCount, entry.listCount].every(count => count === null || (Number.isInteger(count) && count >= 0 && count <= 99))
                  && [entry.targetInSession, entry.targetListed, entry.identityMatches].every(flag => flag === null || typeof flag === "boolean");
                if (valid) addFailureObservation("studentExamEntryObservations", { specFile: file, resultOrdinal, ...entry });
                else observation.rejectedFailureObservationCount++;
                continue;
              }
              if (Object.hasOwn(payload ?? {}, "publicVideoAvailability")) {
                const value = payload.publicVideoAvailability;
                if (file !== "public-video-realuse.spec.ts" || !validPublicVideoAvailability(value)
                  || observation.publicVideoAvailability.length >= 2
                  || observation.publicVideoAvailability.some(previous => previous.viewport === value.viewport)) {
                  observation.rejectedPublicVideoAvailabilityCount++;
                } else observation.publicVideoAvailability.push({ specFile: file, resultOrdinal, ...value });
              }
              for (const name of ["releaseTestFailure", "omrCleanupStatus", "crossTenantDenialProbe",
                "releaseStrictBrowserDefect", "releaseStrictBrowserSuppression", "clinicInteractionTiming",
                "releaseLearningFlowFailure", "releaseHomeworkFlowFailure"]) {
                if (!Object.hasOwn(payload ?? {}, name)) continue;
                const value = payload[name];
                let valid = Object.hasOwn(FLOW_COUNTS, file);
                let destination;
                if (name === "releaseLearningFlowFailure") {
                  destination = "learningFlowFailures";
                  valid &&= file === "student-parent-learning-realuse.spec.ts"
                    && exactKeys(value, ["schema", "phase", "viewport", "kind"])
                    && value.schema === "learning-flow-failure/v1"
                    && LEARNING_FAILURE_PHASES.has(value.phase)
                    && [null, 390, 1366].includes(value.viewport) && FLOW_FAILURE_KINDS.has(value.kind);
                } else if (name === "releaseHomeworkFlowFailure") {
                  destination = "homeworkFlowFailures";
                  const setup = value?.phase === "feedback-setup";
                  const noThreshold = typeof value?.phase === "string"
                    && (value.phase.startsWith("feedback-") || value.phase.startsWith("notice-") || value.phase === "criteria-setup");
                  valid &&= file === "student-parent-homework-realuse.spec.ts"
                    && exactKeys(value, ["schema", "phase", "viewport", "threshold", "kind"])
                    && value.schema === "homework-flow-failure/v1"
                    && HOMEWORK_FAILURE_PHASES.has(value.phase) && FLOW_FAILURE_KINDS.has(value.kind)
                    && (setup ? value.viewport === null : [390, 1366].includes(value.viewport))
                    && (noThreshold ? value.threshold === null : [95, 90].includes(value.threshold))
                    && (value.phase !== "criteria-invalid-input" || value.threshold === 95);
                } else if (name === "clinicInteractionTiming") {
                  destination = "clinicInteractionTimings";
                  const elapsed = (ms) => Number.isInteger(ms) && ms >= 0 && ms <= 2 * 60 * 60_000;
                  valid &&= exactKeys(value, ["schema", "action", "viewport", "responseMs", "listVisibleMs"])
                    && value.schema === "release-clinic-interaction/v1"
                    && ((value.action === "manual-add" && file === "clinic-roundtrip.spec.ts")
                      || (value.action === "manual-pass" && file === "student-clinic-required-cancel-realuse.spec.ts"))
                    && [390, 1366].includes(value.viewport)
                    && elapsed(value.responseMs) && elapsed(value.listVisibleMs)
                    && value.listVisibleMs >= value.responseMs;
                } else if (name === "releaseStrictBrowserDefect") {
                  destination = "strictBrowserDefects";
                  const hasVendorDiagnostic = Object.hasOwn(value ?? {}, "vendorDiagnostic");
                  valid &&= exactKeys(value, ["schema", "category", "source", "count", ...(hasVendorDiagnostic ? ["vendorDiagnostic"] : [])])
                    && value.schema === "strict-browser-defect/v1"
                    && ["net-err", "cors", "chunk", "resource", "runtime", "other"].includes(value.category)
                    && ["local", "api", "vendor", "unknown"].includes(value.source)
                    && Number.isInteger(value.count) && value.count >= 1 && value.count <= 1000;
                  if (valid && hasVendorDiagnostic) {
                    const diagnostic = value.vendorDiagnostic;
                    valid &&= value.source === "vendor" && exactKeys(diagnostic, ["eventKind", "providerClass", "errorFamily"])
                      && diagnostic.eventKind === "console-error"
                      && ["youtube.com", "youtube-nocookie.com", "ytimg.com", "googlevideo.com", "gstatic.com", "google.com", "googleapis.com", "googleusercontent.com", "ggpht.com", "doubleclick.net", "googlesyndication.com", "googleadservices.com", "other"].includes(diagnostic.providerClass)
                      && ["postmessage-origin", "permissions-policy", "autoplay-policy", "player-error", "other"].includes(diagnostic.errorFamily);
                  }
                } else if (name === "releaseStrictBrowserSuppression") {
                  destination = "strictBrowserSuppressions";
                  const smallCount = (count) => Number.isInteger(count) && count >= 0 && count <= 1000;
                  valid &&= exactKeys(value, ["schema", "suppressedNetErrDefects", "recoveredTransportCount", "closingAbortCount"])
                    && value.schema === "strict-browser-suppression/v1"
                    && smallCount(value.suppressedNetErrDefects) && smallCount(value.recoveredTransportCount) && smallCount(value.closingAbortCount)
                    && value.suppressedNetErrDefects <= value.recoveredTransportCount + value.closingAbortCount;
                } else if (name === "releaseTestFailure") {
                  destination = "testFailureObservations";
                  const publicVideoPrimary = value.phase === "public-video-primary";
                  const schedulePhase = ASSESSMENT_SCHEDULE_FAILURE_PHASES.has(value.phase);
                  const hasPlayback = Object.hasOwn(value, "playback");
                  valid &&= exactKeys(value, ["schema", "phase", "kind", "expectedStatus", "receivedStatus", ...(publicVideoPrimary ? ["journeyStage"] : []), ...(hasPlayback ? ["playback"] : [])])
                    && value.schema === "release-test-failure/v1"
                    && (schedulePhase || ["video-primary", "public-video-primary", "context-check", "assessment-copy", "assessment-copy-cleanup"].includes(value.phase))
                    && (value.phase !== "video-primary" || file === "video-playback-renewal.realuse.spec.ts")
                    && (!publicVideoPrimary || (file === "public-video-realuse.spec.ts"
                      && ["publisher-login", "showcase-edit", "video-register", "video-publish", "public-catalog", "public-detail", "player-ready", "player-playing", "player-paused", "video-edit", "video-hide", "video-delete", "video-reregister"].includes(value.journeyStage)))
                    && (!hasPlayback || (publicVideoPrimary && ["player-playing", "player-paused"].includes(value.journeyStage) && validPublicVideoPlayback(value.playback)))
                    && (!(schedulePhase || value.phase.startsWith("assessment-copy")) || file === assessmentScheduleSpec)
                    && ["boundary", "assertion", "locator-timeout", "transport", "other"].includes(value.kind)
                    && value.expectedStatus === null && value.receivedStatus === null;
                } else if (name === "omrCleanupStatus") {
                  destination = "omrCleanupStatuses";
                  valid &&= file === "omr-review-realuse.spec.ts"
                    && exactKeys(value, ["schema", "stage", "expectedStatuses", "receivedStatus", "blocker"])
                    && value.schema === "release-omr-cleanup-status/v1"
                    && ["remove", "verify-absent", "archive-action", "verify-archive"].includes(value.stage)
                    && Array.isArray(value.expectedStatuses) && value.expectedStatuses.length > 0 && value.expectedStatuses.length <= 4
                    && value.expectedStatuses.every(httpStatus) && (value.receivedStatus === null || httpStatus(value.receivedStatus))
                    && (value.blocker === null || (typeof value.blocker === "string" && OMR_DELETE_BLOCKER_LABELS.has(value.blocker)));
                } else {
                  destination = "crossTenantDenialProbes";
                  valid &&= file === "clinic-roundtrip.spec.ts" && exactKeys(value, ["schema", "status", "errorCode"])
                    && value.schema === "release-cross-tenant-denial/v1" && httpStatus(value.status) && value.errorCode === null;
                }
                if (valid) {
                  if (Object.hasOwn(flowFailureCounts, destination) && flowFailureCounts[destination]++ >= 3) {
                    observation.droppedFailureObservationCount++;
                  } else addFailureObservation(destination, { specFile: file, resultOrdinal, ...value });
                } else observation.rejectedFailureObservationCount++;
              }
              if (Object.hasOwn(payload ?? {}, "releaseContextObservation")) {
                const snapshot = observeReleaseContextSnapshot(payload.releaseContextObservation);
                const workerIndex = result.workerIndex;
                if (!snapshot || !Object.hasOwn(FLOW_COUNTS, file)
                  || (snapshot.events.some(event => event.phase === "public-embed-request-identity") && file !== "public-video-realuse.spec.ts")
                  || !Number.isInteger(workerIndex) || workerIndex < 0 || workerIndex > 1000) {
                  observation.rejectedContextObservationCount += 1;
                } else {
                  const key = `${workerIndex}:${snapshot.observationOrdinal}`;
                  const previous = contextObservations.get(key);
                  if (!previous && contextObservations.size >= 128) observation.droppedContextObservationCount += 1;
                  else if (!previous || snapshot.snapshotSequence > previous.snapshotSequence) {
                    contextObservations.set(key, { emittingSpecFile: file, workerIndex, ...snapshot });
                  }
                }
              }
              if (["development", "readonly"].includes(payload?.releaseApiMode)) {
                for (const key of transportKeys) {
                  const value = safeCount(payload?.transport?.[key]);
                  if (value !== null) {
                    transportTotals[key] += value;
                    transportEvidenceCounts[key] += 1;
                  }
                }
                for (const diagnostic of Array.isArray(payload?.requestTransportDiagnostics)
                  ? payload.requestTransportDiagnostics : []) {
                  const observed = observeRequestTransportDiagnostic(diagnostic);
                  if (observed) requestTransportDiagnostics.set(JSON.stringify(observed), observed);
                }
              }
              const longVideo = observeLongVideoBrowserEvidence(payload?.longVideoRealUse);
              if (longVideo) longVideoEvidence.push(longVideo);
              const longVideoFailure = observeLongVideoFailure(payload?.longVideoFailure);
              if (longVideoFailure) longVideoFailureEvidence.push(longVideoFailure);
              const checkpoint = payload?.longVideoCheckpoint;
              if (checkpoint && typeof checkpoint === "object" && !Array.isArray(checkpoint)
                && Object.keys(checkpoint).sort().join(",") === "schema,stage,viewport"
                && checkpoint.schema === "student-video-renewal-checkpoint/v1"
                && ["desktop", "mobile"].includes(checkpoint.viewport)
                && LONG_VIDEO_CHECKPOINT_STAGES.includes(checkpoint.stage)) {
                const current = observation.longVideoCheckpoint[checkpoint.viewport];
                if (current === null || LONG_VIDEO_CHECKPOINT_STAGES.indexOf(checkpoint.stage)
                  > LONG_VIDEO_CHECKPOINT_STAGES.indexOf(current)) {
                  observation.longVideoCheckpoint[checkpoint.viewport] = checkpoint.stage;
                }
              }
              const pagehideListener = payload?.longVideoPagehideListener;
              const smallCount = (value) => value === null || (Number.isInteger(value) && value >= 0 && value <= 1000);
              if (pagehideListener && typeof pagehideListener === "object" && !Array.isArray(pagehideListener)
                && Object.keys(pagehideListener).sort().join(",") === "added,live,removed,schema,stage,viewport"
                && pagehideListener.schema === "student-video-renewal-pagehide-listener/v1"
                && ["desktop", "mobile"].includes(pagehideListener.viewport)
                && ["playback-running", "before-reload"].includes(pagehideListener.stage)
                && smallCount(pagehideListener.added) && smallCount(pagehideListener.removed)
                && pagehideListener.live === (pagehideListener.added !== null && pagehideListener.removed !== null
                  ? pagehideListener.added - pagehideListener.removed : null)) {
                observation.longVideoPagehideListener[pagehideListener.viewport][pagehideListener.stage] = {
                  added: pagehideListener.added, removed: pagehideListener.removed, live: pagehideListener.live,
                };
              }
            }
          }
        }
      }
    }
    for (const child of Array.isArray(suite?.suites) ? suite.suites : []) visit(child);
  };
  for (const suite of Array.isArray(report?.suites) ? report.suites : []) visit(suite);
  observation.failedFiles = [...failedFiles].sort();
  observation.failureLocations = [...failureLocations.values()]
    .sort((a, b) => a.specFile.localeCompare(b.specFile)
      || a.sourceFile.localeCompare(b.sourceFile) || a.line - b.line || a.column - b.column);
  observation.boundaryCodes = [...new Set(messages.flatMap((message) =>
    [...message.matchAll(/Release request rejected \[([a-z-]+)\]/g)].map((match) => match[1])
      .filter((code) => RELEASE_BOUNDARY_CODES.has(code))))].sort();
  observation.failureDiagnostics = observeFailureDiagnostics(messages);
  for (const key of transportKeys) {
    observation[key] = transportEvidenceCounts[key] > 0 ? transportTotals[key] : null;
  }
  observation.requestTransportDiagnostics = [...requestTransportDiagnostics.values()]
    .sort((a, b) => a.method.localeCompare(b.method) || a.pathTemplate.localeCompare(b.pathTemplate)
      || a.stage.localeCompare(b.stage) || a.transportCode.localeCompare(b.transportCode));
  observation.contextObservations = [...contextObservations.values()]
    .sort((a, b) => a.workerIndex - b.workerIndex || a.observationOrdinal - b.observationOrdinal);
  observation.longVideo = longVideoEvidence.length === 1 ? longVideoEvidence[0] : null;
  observation.longVideoFailure = longVideoFailureEvidence.length === 1 ? longVideoFailureEvidence[0] : null;
  observation.longVideoResult = longVideoResults.length === 1 ? longVideoResults[0] : null;
  observation.longVideoErrorCodes = [...new Set(LONG_VIDEO_ERROR_PATTERNS
    .filter(([, pattern]) => longVideoMessages.some((message) => pattern.test(message)))
    .map(([code]) => code))].sort();
  return observation;
}

export function assertClinicInteractionTimings(observation) {
  assert.deepEqual(observation.clinicInteractionTimings.map(({ action }) => action).sort(),
    ["manual-add", "manual-pass"], "Clinic interaction timing evidence missing or duplicated");
}

export async function runPreflightStages(stages, persist, frontendSha, env = process.env) {
  // Record only closed requested mode/scope values before validation, never raw environment values.
  const evidence = initialPreflightEvidence(frontendSha,
    env.ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE === "1", observeDiagnosticScope(env));
  persist(evidence);
  try {
    evidence.diagnosticOnly = readDiagnosticFullSuiteMode(env);
    evidence.diagnosticScope = readDiagnosticScope(env);
    assert.deepEqual(stages.map(([name]) => name), PREFLIGHT_STAGES, "Unexpected development preflight stages");
    for (const [name, check] of stages) {
      evidence.preflightStage = name;
      persist(evidence);
      await check();
      if (Object.hasOwn(evidence.preflightChecks, name)) evidence.preflightChecks[name] = true;
      persist(evidence);
    }
    evidence.preflightStage = "complete";
    evidence.terminalOutcome = "qa_running";
    persist(evidence);
    return evidence;
  } catch (error) {
    evidence.terminalOutcome = "preflight_failed";
    if (error instanceof GovernanceMetadataError) evidence.governanceFailure = error.observation;
    persist(evidence);
    throw error;
  }
}

export function inspectMatchObservation(payload, manifest) {
  return {
    statusMatches: payload?.status === "DEVELOPMENT_QA_IDENTITY_PASS",
    remainingZero: canonical(payload?.remaining) === canonical({ tenants: 0, users: 0 }),
    releaseMatches: payload?.release_id === manifest?.releaseImageTag,
    digestMatches: payload?.digest === manifest?.images?.["academy-api"]?.digest,
  };
}

export function assertLongVideoSetup(payload) {
  assert.equal(payload?.status, "YMATH_REALUSE_SCENARIO_READY");
  assert.ok(Number.isSafeInteger(payload?.tenant_id) && payload.tenant_id > 0);
  assert.ok(Array.isArray(payload.student_ids) && payload.student_ids.length === 2
    && payload.student_ids.every((id) => Number.isInteger(id) && id > 0));
  assert.ok(Array.isArray(payload.session_ids) && payload.session_ids.length === 2
    && payload.session_ids.every((id) => Number.isInteger(id) && id > 0));
  const fixture = payload.synthetic_long_video;
  assert.equal(fixture?.access_mode, "PROCTORED_CLASS");
  assert.equal(fixture?.duration_seconds, 900);
  assert.equal(fixture?.hls_path, SYNTHETIC_LONG_VIDEO_PATH);
  assert.equal(fixture?.video_accesses, 2);
  assert.ok(Number.isSafeInteger(fixture?.video_id) && fixture.video_id > 0);
  return fixture;
}

export function observeLongVideoRuntime(state) {
  assert.ok(state && typeof state === "object" && !Array.isArray(state));
  assert.ok(VIDEO_RUNTIME_FIELDS.every((key) => Number.isInteger(state[key]) && state[key] >= 0 && state[key] <= 1_000_000));
  assert.equal(state.videos, 1);
  assert.equal(state.video_accesses, 2);
  assert.equal(state.proctored_video_accesses, 2);
  assert.equal(state.video_progresses, 2);
  assert.equal(state.playback_sessions, 4);
  assert.equal(state.active_playback_sessions, 0);
  assert.ok(state.playback_events >= 4);
  assert.equal(state.player_errors, 0);
  assert.equal(state.violated_events, 0);
  return {
    videoCount: state.videos,
    videoAccessCount: state.video_accesses,
    progressCount: state.video_progresses,
    playbackSessionCount: state.playback_sessions,
    activePlaybackSessionCount: state.active_playback_sessions,
    playbackEventCount: state.playback_events,
    playerErrorCount: state.player_errors,
    violatedEventCount: state.violated_events,
  };
}

export function observePostPlaybackInspect(payload, tenantId, videoId, manifest) {
  const numericState = (state) => {
    if (!state || typeof state !== "object" || Array.isArray(state)
      || Object.keys(state).sort().join(",") !== [...VIDEO_RUNTIME_FIELDS].sort().join(",")
      || VIDEO_RUNTIME_FIELDS.some((key) => !Number.isSafeInteger(state[key]) || state[key] < 0 || state[key] > 1_000_000)) return null;
    return Object.fromEntries(VIDEO_RUNTIME_FIELDS.map((key) => [key, state[key]]));
  };
  return {
    ...inspectMatchObservation(payload, manifest),
    tenantIdMatches: Number.isSafeInteger(tenantId) && tenantId > 0 && payload?.tenant_id === tenantId,
    videoIdMatches: Number.isSafeInteger(videoId) && videoId > 0 && payload?.synthetic_video_id === videoId,
    aggregateVideoState: numericState(payload?.video_state),
    syntheticVideoState: numericState(payload?.synthetic_video_state),
  };
}

export function assertPostPlaybackInspect(observation) {
  assert.deepEqual({ statusMatches: observation?.statusMatches, remainingZero: observation?.remainingZero,
    releaseMatches: observation?.releaseMatches, digestMatches: observation?.digestMatches }, {
    statusMatches: true, remainingZero: false, releaseMatches: true, digestMatches: true,
  });
  assert.equal(observation?.tenantIdMatches, true, "Post-playback Inspect must match the exact Setup tenant");
  assert.equal(observation?.videoIdMatches, true, "Post-playback Inspect must match the exact Setup video");
  return observeLongVideoRuntime(observation.syntheticVideoState);
}

const SYNTHETIC_LONG_VIDEO_ASSETS = new Map([
  ["/__qa__/video-long/master.m3u8", {
    contentType: "application/vnd.apple.mpegurl",
    body: Buffer.from([
      "#EXTM3U", "#EXT-X-VERSION:7", "#EXT-X-TARGETDURATION:900",
      "#EXT-X-MEDIA-SEQUENCE:0", "#EXT-X-PLAYLIST-TYPE:VOD",
      '#EXT-X-MAP:URI="init.mp4"', "#EXTINF:900.0,", "media.m4s", "#EXT-X-ENDLIST", "",
    ].join("\n")),
  }],
  ["/__qa__/video-long/init.mp4", {
    contentType: "video/mp4",
    body: gunzipSync(Buffer.from(SYNTHETIC_LONG_VIDEO_INIT_GZIP, "base64")),
  }],
  ["/__qa__/video-long/media.m4s", {
    contentType: "video/iso.segment",
    body: gunzipSync(Buffer.from(SYNTHETIC_LONG_VIDEO_MEDIA_GZIP, "base64")),
  }],
]);

export function syntheticLongVideoAsset(pathname) {
  const asset = SYNTHETIC_LONG_VIDEO_ASSETS.get(pathname);
  assert.ok(asset, "Unknown synthetic long-video asset");
  return asset;
}

export function assertReadOnlyAssessmentSource(source) {
  assert.ok(source.includes('from "../fixtures/strictTest"'), "Assessment must use the release-aware strict fixture");
  assert.ok(!/productionWriteOptInSkipReason|test\.skip|request\.(?:post|put|patch|delete)|["'](?:POST|PUT|PATCH|DELETE)["']/.test(source),
    "Reviewed assessment cannot add business writes or skip its required read-only assertions");
}

export function assertReleaseSummary(report, expected = FLOW_COUNTS) {
  const counts = {};
  const visit = (suite) => {
    for (const spec of suite.specs || []) {
      const file = path.basename(String(spec.file || suite.file || ""));
      assert.ok(Object.hasOwn(expected, file), "Unexpected release spec");
      assert.equal(spec.tests?.length, 1, "Exactly one project is required");
      for (const test of spec.tests) {
        assert.equal(test.expectedStatus, "passed", "Skipped/expected-failure case cannot satisfy release");
        assert.equal(test.status, "expected", "Unexpected/flaky release case");
        assert.equal(test.results?.length, 1, "Retries cannot satisfy release");
        assert.equal(test.results[0].status, "passed", "Non-passed release case");
        counts[file] = (counts[file] || 0) + 1;
      }
    }
    for (const child of suite.suites || []) visit(child);
  };
  visit(report);
  assert.deepEqual(counts, expected, "Missing or duplicate release cases");
  assert.equal(report.errors?.length, 0, "Release runner errors");
  assert.equal(report.stats?.skipped, 0, "Release skips are forbidden");
  assert.equal(report.stats?.unexpected, 0);
  assert.equal(report.stats?.flaky, 0);
  assert.equal(report.stats?.expected, Object.values(expected).reduce((a, b) => a + b, 0));
  return counts;
}

export function assertMultipartBrowserReport(report) {
  const counts = assertReleaseSummary(report, VIDEO_MULTIPART_CASES);
  const attachments = [];
  const visit = (suite) => {
    for (const spec of suite.specs || []) {
      const file = String(spec.file || suite.file).replaceAll("\\", "/");
      assert.ok(file === VIDEO_MULTIPART_STORAGE_SPEC || file.endsWith("/" + VIDEO_MULTIPART_STORAGE_SPEC));
      const [test] = spec.tests;
      assert.equal(test.projectName, "chromium");
      attachments.push(...(test.results[0].attachments || []).filter((item) => item.name === "multipart-storage-browser"));
    }
    for (const child of suite.suites || []) visit(child);
  };
  visit(report);
  assert.equal(attachments.length, 1, "Expected one multipart browser receipt");
  const [{ body, contentType }] = attachments;
  assert.equal(contentType, "application/json");
  assert.ok(typeof body === "string" && body.length <= 2048, "Invalid multipart browser receipt encoding");
  const value = JSON.parse(Buffer.from(body, "base64").toString("utf8"));
  assert.deepEqual(Object.keys(value).sort(), ["ackLossCount", "completionStatus", "expectedBytes", "persistedStatus", "samePartRetried", "schema", "successfulPutCount", "uploadedPartCount"]);
  assert.equal(value.schema, "development-video-multipart-browser/v2");
  assert.equal(value.ackLossCount, 1);
  assert.equal(value.samePartRetried, true);
  assert.equal(value.successfulPutCount, 3);
  assert.equal(value.uploadedPartCount, 2);
  assert.equal(value.expectedBytes, VIDEO_MULTIPART_BYTES);
  assert.ok([200, 503].includes(value.completionStatus));
  assert.equal(value.persistedStatus, value.completionStatus === 200 ? "UPLOADED" : "FAILED");
  return { counts, browser: value };
}

export function assertMultipartSetup(payload) {
  const scope = payload?.synthetic_multipart_video;
  assert.equal(payload?.status, "YMATH_REALUSE_SCENARIO_READY");
  assert.equal(payload?.r2_scope_proven, true);
  assert.ok(Number.isSafeInteger(scope?.session_id) && scope.session_id > 0, "Missing sealed multipart session");
  assert.ok(Number.isSafeInteger(scope?.lecture_id) && scope.lecture_id > 0, "Missing sealed multipart lecture");
  assert.deepEqual(scope, { session_id: scope.session_id, lecture_id: scope.lecture_id, objects: 0, uploads: 0 });
  return scope;
}

export function assertMultipartReadback(payload, scope, browser) {
  assert.ok(scope, "Missing multipart session seal");
  const expected = browser ? {
    session_id: scope.session_id, objects: 1, uploads: 0, content_length: VIDEO_MULTIPART_BYTES,
    batch_submitted: false, status: browser.persistedStatus,
  } : { session_id: scope.session_id, objects: 0, uploads: 0 };
  assert.deepEqual(payload?.synthetic_multipart_video, expected, "Multipart readback did not match the sealed scenario");
  return expected;
}

function isDeletionCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function cleanupEvidence(payload, tenantCode, tenantId, includeTenantId = false) {
  if (!payload) return null;
  const report = { tenantCode, remaining: payload.remaining };
  if (includeTenantId) report.tenantId = tenantId;
  const count = payload.deleted?.clinic_mock_receipts;
  if (payload.tenant_code === tenantCode && payload.tenant_id === tenantId && isDeletionCount(count)) {
    report.deleted = { clinic_mock_receipts: count };
  }
  return report;
}

export function assertCleanup(payload, tenantCode, tenantId) {
  assert.equal(payload.tenant_code, tenantCode, "Wrong cleanup tenant");
  assert.equal(payload.tenant_id, tenantId, "Wrong cleanup tenant id");
  assert.ok(Number.isSafeInteger(tenantId) && tenantId > 0, "Cleanup tenant id must be a positive integer");
  assert.ok(["YMATH_REALUSE_SCENARIO_DESTROYED", "YMATH_REALUSE_SCENARIO_ABSENT"].includes(payload.status));
  assert.deepEqual(payload.remaining, { tenants: 0, users: 0 }, "Cleanup residue must be numeric zero");
  if (payload.deleted && Object.hasOwn(payload.deleted, "clinic_mock_receipts")) {
    assert.ok(isDeletionCount(payload.deleted.clinic_mock_receipts), "Invalid clinic mock receipt deletion count");
  }
  assert.equal(payload.ai_scope_proven, true, "Cleanup must prove owned AI scope");
  for (const field of ["ai_jobs", "ai_results", "ai_redis_keys"]) {
    assert.equal(payload.residue?.[field], 0, `Cleanup ${field} must be numeric zero`);
  }
}

export function assertPostCleanupInspect(payload, tenantCode, tenantId, manifest) {
  const observation = {
    statusMatches: payload?.status === "DEVELOPMENT_QA_IDENTITY_PASS",
    tenantIdMatches: payload?.tenant_id === tenantId,
    tenantRemainingZero: payload?.remaining?.tenants === 0,
    userRemainingZero: payload?.remaining?.users === 0,
    r2ScopeProven: payload?.r2_scope_proven === true,
    aiScopeProven: payload?.ai_scope_proven === true,
    aiJobsZero: payload?.residue?.ai_jobs === 0,
    aiResultsZero: payload?.residue?.ai_results === 0,
    aiRedisKeysZero: payload?.residue?.ai_redis_keys === 0,
    activityAuditsZero: payload?.residue?.activity_audits === 0,
    outstandingTokensZero: payload?.residue?.outstanding_tokens === 0,
    r2ObjectsZero: payload?.residue?.r2_objects === 0,
    processesZero: payload?.residue?.processes === 0,
    listenersZero: payload?.residue?.listeners === 0,
    releaseMatches: payload?.release_id === manifest.releaseImageTag,
    digestMatches: payload?.digest === manifest.images["academy-api"].digest,
  };
  assert.equal(payload?.tenant_code, tenantCode, "Wrong post-cleanup Inspect tenant");
  assert.ok(Number.isSafeInteger(tenantId) && tenantId > 0, "Inspect tenant id must be a positive integer");
  assert.ok(Object.values(observation).every(Boolean), "Post-cleanup Inspect must prove exact identity and zero runtime residue");
  return observation;
}

export function isOwnedSessionTerminal(active, history, sessionId, target) {
  if (!Array.isArray(active) || active.length !== 0 || !Array.isArray(history) || history.length !== 1) return false;
  if (typeof sessionId !== "string" || !sessionId.startsWith("academy-fe-qa-")) return false;
  const session = history[0];
  return session?.SessionId === sessionId
    && session?.Target === target
    && session?.EndDate != null
    && ["Terminated", "Terminating"].includes(session?.Status);
}

export function assertManifest(manifest) {
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.complete, true);
  assert.equal(manifest.status, "successful");
  assert.match(manifest.gitSha, /^[a-f0-9]{40}$/);
  assert.match(manifest.releaseImageTag, new RegExp(`^sha-${manifest.gitSha}-run-[0-9]+-[0-9]+$`));
  assert.match(manifest.images?.["academy-api"]?.digest, /^sha256:[a-f0-9]{64}$/);
}

export function assertDevelopmentHostIam({ policyNames, attachedPolicyArns, runtimePolicy,
  expectedBoundary, homeworkPolicy, expectedHomeworkPolicy }) {
  assert.deepEqual([...policyNames].sort(), ["academy-api-development-runtime", "academy-homework-preview-development"]);
  assert.deepEqual(attachedPolicyArns, ["arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"]);
  for (const statement of expectedBoundary.Statement) {
    assert.equal(canonical(runtimePolicy.Statement.find((item) => item.Sid === statement.Sid)), canonical(statement),
      "Development parameter deny is not applied");
  }
  assert.equal(canonical(homeworkPolicy), canonical(expectedHomeworkPolicy), "Development homework SubmitJob policy drift");
}

export function assertDevelopmentInstanceIdentity(instance) {
  const tags = Object.fromEntries((instance.Tags || []).map(({ Key, Value }) => [Key, Value]));
  for (const [key, value] of Object.entries({ Name: "academy-v1-api-development", ManagedBy: "academy-api-development",
    Environment: "development", Lifecycle: "active" })) {
    assert.equal(tags[key], value, `Wrong development ${key}`);
  }
  assert.equal(instance.State?.Name, "running");
  assert.equal(instance.IamInstanceProfile?.Arn, `arn:aws:iam::${ACCOUNT}:instance-profile/academy-api-development`);
  assert.match(instance.InstanceId, /^i-[a-f0-9]+$/);
}

export function assertActiveInstance(instances, manifest) {
  assertManifest(manifest);
  assert.equal(instances.length, 1, "Exactly one active development instance is required");
  const instance = instances[0];
  assertDevelopmentInstanceIdentity(instance);
  const tags = Object.fromEntries((instance.Tags || []).map(({ Key, Value }) => [Key, Value]));
  for (const key of ["ReleaseId", "VerifiedReleaseId"]) {
    assert.equal(tags[key], manifest.releaseImageTag, `Wrong development ${key}`);
  }
  return instance;
}

function aws(args) {
  try {
    return JSON.parse(execFileSync("aws", [...args, "--region", REGION, "--output", "json"], {
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 * 1024 * 1024,
      timeout: 20_000, killSignal: "SIGKILL",
    }));
  } catch { throw new Error(`AWS operation failed: ${args[0]} ${args[1]}`); }
}

class GovernanceMetadataError extends Error {
  constructor(source, reason, status = null) {
    super("Public governance metadata unavailable");
    this.observation = { source, reason, status };
  }
}

export async function publicJson(url, { fetchImpl = fetch, token = process.env.GH_TOKEN } = {}) {
  const target = new URL(url);
  const githubApi = target.origin === "https://api.github.com"
    && target.pathname.startsWith("/repos/guswls3028-art/academy-backend/");
  const source = githubApi ? "github-api" : target.origin === "https://raw.githubusercontent.com"
    ? "github-raw" : "other";
  const headers = {};
  if (githubApi) {
    headers.Accept = "application/vnd.github+json";
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  let response;
  try {
    response = await fetchImpl(url, { headers, redirect: "error", signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new GovernanceMetadataError(source, "transport");
  }
  const status = Number.isInteger(response.status) && response.status >= 100 && response.status <= 599
    ? response.status : null;
  if (status !== 200) throw new GovernanceMetadataError(source, "http", status);
  try {
    return await response.json();
  } catch {
    throw new GovernanceMetadataError(source, "json", status);
  }
}

export function artifactFingerprint(directory) {
  const entries = [];
  const visit = (folder) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      assert.ok(!entry.isSymbolicLink(), "Artifact cannot contain symbolic links");
      if (entry.isDirectory()) visit(file);
      else entries.push([path.relative(directory, file).replaceAll("\\", "/"), sha(fs.readFileSync(file))]);
    }
  };
  visit(directory);
  assert.ok(entries.length > 1, "Deploy artifact is empty");
  return sha(canonical(entries.sort(([a], [b]) => a.localeCompare(b))));
}

export async function serveArtifact(directory, playbackBoundary, accountBoundary) {
  const playbackProxy = createPlaybackEndProxy(playbackBoundary);
  const accountProbe = accountBoundary && createAccountProbeHandler(accountBoundary);
  const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json",
    ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".webp": "image/webp",
    ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".mp4": "video/mp4", ".vtt": "text/vtt; charset=utf-8" };
  const guardAssets = await developmentAssetBoundary(directory, playbackBoundary);
  const server = http.createServer(async (request, response) => {
    if (request.url?.startsWith("/__qa__/account-registration")) {
      if (accountProbe) void accountProbe(request, response);
      else response.writeHead(404).end();
      return;
    }
    if (request.url?.startsWith(PLAYBACK_END_PROXY_PATH) || request.url?.startsWith(PLAYBACK_V2_END_PROXY_PATH) || request.url?.startsWith(SCORE_EXIT_PROXY_PATH)) {
      playbackProxy.handle(request, response);
      return;
    }
    try {
      if (await guardAssets(request, response)) return;
      assert.ok(["GET", "HEAD"].includes(request.method));
      const route = decodeURIComponent(new URL(request.url, WEB_ORIGIN).pathname);
      if (route.startsWith("/__qa__/video-long/")) {
        const asset = syntheticLongVideoAsset(route);
        response.writeHead(200, {
          "content-type": asset.contentType,
          "cache-control": "no-store",
          "access-control-allow-origin": "*",
        });
        response.end(request.method === "HEAD" ? undefined : asset.body);
        return;
      }
      let file = path.resolve(directory, `.${route}`);
      assert.ok(file.startsWith(`${directory}${path.sep}`) || file === directory);
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        assert.ok(!path.extname(route), "Missing artifact asset");
        file = path.join(directory, "index.html");
      }
      response.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
      response.end(request.method === "HEAD" ? undefined : fs.readFileSync(file));
    } catch { response.writeHead(404); response.end(); }
  });
  server.closePlaybackProxy = () => playbackProxy.close();
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(4173, "127.0.0.1", () => resolve(server));
  });
}

export function createRunOwnership(env) {
  assert.match(env.GITHUB_RUN_ID || "", /^[0-9]+$/);
  assert.match(env.GITHUB_RUN_ATTEMPT || "", /^[0-9]+$/);
  const tenant = `qa-ymath-realuse-fe-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}-${crypto.randomBytes(6).toString("hex")}`;
  assert.ok(tenant.length <= 50, "QA tenant exceeds the database code boundary");
  return { tenant, capability: crypto.randomBytes(32).toString("hex") };
}

export function ownedProcess(command, args, options = {}, timeout = 240_000, killGrace = 5_000) {
  const startedAt = Date.now();
  const child = spawn(command, args, { cwd: ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32", windowsHide: true, ...options });
  let escalation;
  let closed = false;
  let stopReason = null;
  const kill = (signal) => {
    if (closed || !child.pid) return;
    try {
      if (process.platform === "win32") child.kill(signal);
      else process.kill(-child.pid, signal);
    } catch { /* already exited */ }
  };
  const stop = (reason = "requested") => {
    // An exited group leader can leave a descendant holding the output pipes.
    // Wait for close, not exitCode, before considering the whole process reaped.
    if (closed || !child.pid) return;
    stopReason ??= reason;
    kill("SIGTERM");
    escalation ??= setTimeout(() => kill("SIGKILL"), killGrace);
  };
  let stdout = "";
  let failed = false;
  child.stdout.on("data", (data) => { stdout += data; if (stdout.length > 16 * 1024 * 1024) { failed = true; stop("stdout-limit"); } });
  // Raw stderr may contain request payloads or credentials. Never relay it.
  child.stderr.resume();
  const timer = setTimeout(() => { failed = true; stop("timeout"); }, timeout);
  const done = new Promise((resolve) => {
    child.once("error", () => {
      closed = true; failed = true; stopReason ??= "spawn-error";
      clearTimeout(timer); clearTimeout(escalation);
      resolve({ code: -1, stdout, signal: null, stopReason, durationMs: Date.now() - startedAt });
    });
    child.once("close", (code, signal) => {
      closed = true;
      clearTimeout(timer); clearTimeout(escalation);
      const safeSignal = PROCESS_SIGNALS.has(signal) ? signal : null;
      stopReason ??= safeSignal ? "external-signal" : "exited";
      resolve({ code: failed ? -1 : code, stdout, signal: safeSignal,
        stopReason: PROCESS_STOP_REASONS.has(stopReason) ? stopReason : null,
        durationMs: Date.now() - startedAt });
    });
  });
  return { child, done, stop, output: () => stdout };
}

export function observeOwnedProcessResult(result) {
  const exitCode = Number.isInteger(result?.code) && result.code >= -1 && result.code <= 255 ? result.code : null;
  const durationMs = Number.isInteger(result?.durationMs)
    && result.durationMs >= 0 && result.durationMs <= 2 * 60 * 60_000 ? result.durationMs : null;
  return {
    exitCode,
    signal: PROCESS_SIGNALS.has(result?.signal) ? result.signal : null,
    stopReason: PROCESS_STOP_REASONS.has(result?.stopReason) ? result.stopReason : null,
    durationMs,
  };
}

async function assertFreePort(port) {
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", () => reject(new Error("Required loopback port is already owned")));
    probe.listen(port, "127.0.0.1", resolve);
  });
  await new Promise((resolve) => probe.close(resolve));
}

async function waitPort(port, interrupted) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    assert.equal(interrupted(), false, "Development run interrupted");
    const open = await new Promise((resolve) => {
      const socket = net.connect({ host: "127.0.0.1", port });
      socket.once("connect", () => { socket.destroy(); resolve(true); });
      socket.once("error", () => resolve(false));
    });
    if (open) return;
    await delay(1_000);
  }
  throw new Error("Owned development tunnel did not become ready");
}

export function assertOfficialReleaseContext(env) {
  assert.equal(env.GITHUB_ACTIONS, "true", "Official CI only; no implicit local synthetic run");
  assert.ok(["push", "workflow_dispatch"].includes(env.GITHUB_EVENT_NAME), "Only main delivery events may run release QA");
  assert.equal(env.GITHUB_REF, "refs/heads/main");
  assert.match(env.GITHUB_SHA || "", /^[a-f0-9]{40}$/);
}

export async function run() {
  const evidencePath = path.join(ROOT, "test-results/development-release.json");
  const persistEvidence = (evidence) => {
    fs.mkdirSync(path.dirname(evidencePath), { recursive: true });
    writeQaCheckpoint(evidencePath, evidence);
  };
  let identity;
  let bundle;
  let fingerprint;
  let revision;
  let raw;
  let manifest;
  let expectedDocuments;
  let instance;
  let instanceId;
  let tenant;
  let capability;
  let crossTenant;
  let crossCapability;
  let portTransport;
  const evidence = await runPreflightStages([
    ["process", () => {
      assertOfficialReleaseContext(process.env);
      portTransport = binarySafeSsmEnvironment(process.env.ACADEMY_SSM_TOOLCHAIN_DIR);
      identity = aws(["sts", "get-caller-identity"]);
      assert.equal(identity.Account, ACCOUNT);
      assert.match(identity.Arn, /:assumed-role\/academy-frontend-development-qa\/academy-fe-qa-[0-9-]+$/);
      ({ tenant, capability } = createRunOwnership(process.env));
      ({ tenant: crossTenant, capability: crossCapability } = createRunOwnership(process.env));
      assert.notEqual(crossTenant, tenant);
      assert.notEqual(crossCapability, capability);
      assert.ok(identity.Arn.endsWith(`/academy-fe-qa-${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}`));
    }],
    ["bundle", () => {
      bundle = path.join(ROOT, ".deploy-bundle");
      fingerprint = artifactFingerprint(bundle);
      assert.equal(JSON.parse(fs.readFileSync(path.join(bundle, "dist/version.json"), "utf8")).version, process.env.GITHUB_SHA);
    }],
    ["governance", async () => {
      const backend = "https://api.github.com/repos/guswls3028-art/academy-backend/commits/main";
      revision = (await publicJson(backend)).sha;
      assert.match(revision, /^[a-f0-9]{40}$/);
      raw = `https://raw.githubusercontent.com/guswls3028-art/academy-backend/${revision}/`;
      manifest = await publicJson(`${raw}docs/reports/release-manifest.latest.json`);
      assertManifest(manifest);
    }],
    ["iam", async () => {
      const expectedBoundary = await publicJson(`${raw}scripts/v1/templates/iam/policy_api_development_parameter_boundary.json`);
      const expanded = JSON.parse(JSON.stringify(expectedBoundary).replaceAll("__REGION__", REGION).replaceAll("__ACCOUNT_ID__", ACCOUNT));
      const expectedHomework = await publicJson(`${raw}scripts/v1/templates/iam/policy_homework_preview_development_submit.json`);
      const expandedHomework = JSON.parse(JSON.stringify(expectedHomework).replaceAll("__REGION__", REGION).replaceAll("__ACCOUNT_ID__", ACCOUNT));
      const hostRole = "academy-api-development-role";
      const policyNames = aws(["iam", "list-role-policies", "--role-name", hostRole]).PolicyNames;
      const attachments = aws(["iam", "list-attached-role-policies", "--role-name", hostRole]).AttachedPolicies;
      const hostPolicy = aws(["iam", "get-role-policy", "--role-name", hostRole, "--policy-name", "academy-api-development-runtime"]).PolicyDocument;
      const homeworkPolicy = aws(["iam", "get-role-policy", "--role-name", hostRole, "--policy-name", "academy-homework-preview-development"]).PolicyDocument;
      assertDevelopmentHostIam({ policyNames, attachedPolicyArns: attachments.map((item) => item.PolicyArn),
        runtimePolicy: hostPolicy, expectedBoundary: expanded, homeworkPolicy, expectedHomeworkPolicy: expandedHomework });
    }],
    ["document", async () => {
      const documents = [[QA_DOCUMENT, "frontend_development_qa.json"], [PORT_DOCUMENT, "frontend_development_api_port.json"]];
      expectedDocuments = new Map();
      for (const [name, file] of documents) {
        const expected = await publicJson(`${raw}scripts/v1/templates/ssm/${file}`);
        if (name === PORT_DOCUMENT) {
          assert.equal(expected.inputs?.maxSessionDuration, String(TUNNEL_TIMEOUT_MS / 60_000),
            "Backend SSM port lifetime must match the local tunnel deadline");
        }
        const actual = aws(["ssm", "get-document", "--name", name, "--document-format", "JSON"]);
        assert.equal(actual.DocumentType, "Session");
        assert.equal(actual.Status, "Active");
        assert.equal(canonical(JSON.parse(actual.Content)), canonical(expected), "Fixed SSM document content drift");
        expectedDocuments.set(name, canonical(expected));
      }
    }],
    ["host", () => {
      const discovered = aws(["ec2", "describe-instances", "--filters", "Name=tag:Name,Values=academy-v1-api-development", "Name=tag:Lifecycle,Values=active", "Name=instance-state-name,Values=running"]);
      instance = assertActiveInstance(discovered.Reservations.flatMap((item) => item.Instances), manifest);
      instanceId = instance.InstanceId;
      assert.equal(aws(["ec2", "describe-instance-attribute", "--instance-id", instanceId, "--attribute", "disableApiTermination"]).DisableApiTermination.Value, true);
      const groups = aws(["ec2", "describe-security-groups", "--group-ids", ...instance.SecurityGroups.map((item) => item.GroupId)]).SecurityGroups;
      assert.ok(groups.length > 0 && groups.every((group) => group.IpPermissions.length === 0), "Development ingress must be zero");
    }],
    ["ssm", () => {
      const online = aws(["ssm", "describe-instance-information", "--filters", `Key=InstanceIds,Values=${instanceId}`]).InstanceInformationList;
      assert.equal(online.length, 1);
      assert.equal(online[0].PingStatus, "Online");
    }],
  ], persistEvidence, process.env.GITHUB_SHA, process.env);
  const diagnosticOnly = evidence.diagnosticOnly;
  const diagnosticScope = evidence.diagnosticScope;
  const selectedSpecs = evidence.selectedSpecs;
  evidence.binarySafePortTransport = portTransport.manifest;
  const ownerParameters = (ownerTenant, ownerCapability, syntheticLongVideo) => ({
    TenantCode: [ownerTenant], OwnershipCapability: [ownerCapability],
    ReleaseId: [manifest.releaseImageTag], ApiDigest: [manifest.images["academy-api"].digest],
    SyntheticLongVideo: [syntheticLongVideo ? "true" : "false"],
  });
  const multipartOnly = diagnosticScope === "video-multipart-storage";
  const common = {
    ...ownerParameters(tenant, capability, !multipartOnly),
    ...(multipartOnly ? { SyntheticMultipartVideo: ["true"] } : {}),
  };
  const crossCommon = ownerParameters(crossTenant, crossCapability, false);
  const sessions = new Set();
  const processes = [];
  let operationObservation = null;
  let cleanupObservation = null;
  let inspectObservation = null;
  let postCleanupInspectOperationObservation = null;
  let postCleanupInspectObservation = null;
  let crossPostCleanupInspectObservation = null;
  let postPlaybackInspectObservation = null;
  let scenarioTenantId = null;
  let crossScenarioTenantId = null;
  let primaryFailed = false;
  function session(name, parameters = {}) {
    const current = aws(["ssm", "get-document", "--name", name, "--document-format", "JSON"]);
    assert.equal(canonical(JSON.parse(current.Content)), expectedDocuments.get(name), "Fixed document changed before operation");
    const process = ownedProcess("aws", ["ssm", "start-session", "--region", REGION, "--target", instanceId,
      "--document-name", name, "--parameters", JSON.stringify(parameters)],
    { stdio: ["pipe", "pipe", "pipe"], ...(name === PORT_DOCUMENT ? { env: portTransport.env } : {}) },
    name === PORT_DOCUMENT ? TUNNEL_TIMEOUT_MS : 240_000);
    processes.push(process);
    return process;
  }
  function remember(process) {
    const match = process.output().match(/Starting session with SessionId:\s*([A-Za-z0-9_.:-]+)/);
    assert.ok(match, "Owned session ID is missing");
    assert.ok(match[1].startsWith("academy-fe-qa-"), "Unexpected session ownership");
    sessions.add(match[1]);
  }
  const operationStates = {};
  const checkpointOperation = (key, snapshot) => {
    operationStates[key] = snapshot;
    writeEvidence(false, ["development attempt unfinished; cleanup not proven"]);
  };
  const primaryRunner = createFixedQaRunner({
    common, session: (parameters) => session(QA_DOCUMENT, parameters), remember,
    interrupted: () => interrupted,
    checkpoint: (snapshot) => checkpointOperation("primary", snapshot),
    observe: ({ action, observed, tenantId, context }) => {
      scenarioTenantId = tenantId;
      if (action === "Cleanup") cleanupObservation = observed.observation;
      else if (context === "post-cleanup") postCleanupInspectOperationObservation = observed.observation;
      else if (context !== "pre-cleanup") operationObservation = observed.observation;
      if (context === "post-playback") {
        postPlaybackInspectObservation = observePostPlaybackInspect(observed.payload,
          scenario?.tenant_id, scenario?.synthetic_long_video?.video_id, manifest);
      }
      writeEvidence(false, ["development attempt unfinished; cleanup not proven"]);
    },
  });
  const crossRunner = createFixedQaRunner({
    common: crossCommon, session: (parameters) => session(QA_DOCUMENT, parameters), remember,
    interrupted: () => interrupted,
    checkpoint: (snapshot) => checkpointOperation("cross", snapshot),
    observe: ({ tenantId }) => { crossScenarioTenantId = tenantId; },
  });
  const operation = (action, tenantId, context = "operation", videoId) =>
    primaryRunner.run(action, tenantId, { context, videoId });
  const crossOperation = (action, tenantId) => crossRunner.run(action, tenantId);
  let server;
  let setupAttempted = false;
  let crossSetupAttempted = false;
  let cleanup;
  let crossTenantCleanup;
  let counts;
  let realUseObservation;
  let realUseProcessObservation;
  let apiTunnelProcessObservation;
  let videoRuntimeObservation;
  const multipartStorage = { setup: null, browser: null, inspect: null, cleanup: null, postCleanup: null };
  let scenario;
  let tests;
  let interrupted = false;
  let finalizing = false;
  const failures = [];
  const interrupt = () => {
    interrupted = true;
    if (!finalizing) {
      tests?.stop();
      for (const process of processes) process.stop();
    }
  };
  const writeEvidence = (passed, errors = failures, terminalOutcome = "qa_running") => {
    Object.assign(evidence, { frontendSha: process.env.GITHUB_SHA, backendGovernanceSha: revision,
      backendReleaseId: manifest.releaseImageTag, apiDigest: manifest.images["academy-api"].digest,
      instanceId, tenantCode: tenant, artifactSha256: fingerprint, cases: counts || null,
      documentSha256: Object.fromEntries([...expectedDocuments].map(([name, content]) => [name, sha(content)])),
      cleanup: cleanupEvidence(cleanup, tenant, scenarioTenantId),
      operationObservation, cleanupObservation, inspectObservation, operationStates,
      postCleanupInspectOperationObservation, postCleanupInspectObservation,
      crossTenantCleanup: cleanupEvidence(crossTenantCleanup, crossTenant, crossScenarioTenantId, true),
      crossPostCleanupInspectObservation,
      realUseObservation: realUseObservation || null,
      realUseProcessObservation: realUseProcessObservation || null,
      apiTunnelProcessObservation: apiTunnelProcessObservation || null,
      videoRuntimeObservation: videoRuntimeObservation || null,
      postPlaybackInspectObservation,
      ...(multipartOnly ? { multipartStorage } : {}),
      terminalOutcome, diagnosticOnly, diagnosticScope, selectedSpecs, passed: passed && !diagnosticOnly, failures: errors });
    persistEvidence(evidence);
    return evidence;
  };
  // A killed/lost runner cannot turn an unfinished attempt into cleanup success.
  writeEvidence(false, ["development attempt unfinished; cleanup not proven"]);
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  try {
    await assertFreePort(18000);
    await assertFreePort(4173);
    const inspected = await operation("Inspect");
    inspectObservation = inspectMatchObservation(inspected, manifest);
    assert.equal(inspected.status, "DEVELOPMENT_QA_IDENTITY_PASS");
    assert.deepEqual(inspected.remaining, { tenants: 0, users: 0 }, "Never reuse an existing QA tenant");
    assert.equal(inspected.release_id, manifest.releaseImageTag);
    assert.equal(inspected.digest, manifest.images["academy-api"].digest);
    setupAttempted = true;
    scenario = await operation("Setup");
    assert.ok(Number.isSafeInteger(scenario.tenant_id) && scenario.tenant_id > 0, "Setup tenant_id must be a positive integer");
    assert.equal(scenarioTenantId, scenario.tenant_id, "Setup tenant id capture drift");
    if (multipartOnly) {
      multipartStorage.setup = assertMultipartSetup(scenario);
    } else {
      const crossInspected = await crossOperation("Inspect");
      assert.equal(crossInspected.status, "DEVELOPMENT_QA_IDENTITY_PASS");
      assert.deepEqual(crossInspected.remaining, { tenants: 0, users: 0 }, "Never reuse the cross-tenant QA tenant");
      crossSetupAttempted = true;
      const crossScenario = await crossOperation("Setup");
      assert.ok(Number.isSafeInteger(crossScenario.tenant_id) && crossScenario.tenant_id > 0, "Cross Setup tenant_id must be a positive integer");
      assert.equal(crossScenarioTenantId, crossScenario.tenant_id, "Cross Setup tenant id capture drift");
    }
    const longVideo = multipartOnly ? null : assertLongVideoSetup(scenario);
    const tunnel = session(PORT_DOCUMENT);
    void tunnel.done.then((result) => {
      apiTunnelProcessObservation = observeOwnedProcessResult(result);
    });
    await waitPort(18000, () => interrupted);
    remember(tunnel);
    const accountCapability = crypto.randomBytes(32).toString("hex");
    const accountScope = sha(JSON.stringify([tenant, scenario.tenant_id, manifest.releaseImageTag, manifest.images["academy-api"].digest]));
    server = await serveArtifact(path.join(bundle, "dist"), {
      apiOrigin: API_ORIGIN, webOrigin: WEB_ORIGIN, tenantCodes: multipartOnly ? [tenant] : [tenant, crossTenant],
      onFailure: (code) => failures.push(`development native playback proxy failed [${code}]`),
    }, multipartOnly ? undefined : {
      capability: accountCapability, tenantId: scenario.tenant_id, scope: accountScope,
      onFailure: (code) => failures.push(`development account probe failed [${code}]`),
      execute: async (input) => {
        assert.equal(interrupted, false, "Development run interrupted");
        const probe = session(QA_DOCUMENT, accountProbeParameters(common, scenario.tenant_id, input));
        const result = await probe.done;
        remember(probe);
        assert.equal(interrupted, false, "Development run interrupted");
        return accountProbeResult(result, accountScope, input);
      },
    });
    const secret = aws(["ssm", "get-parameter", "--name", PASSWORD_PARAMETER, "--with-decryption"]);
    assert.equal(secret.Parameter.Name, PASSWORD_PARAMETER);
    assert.ok(secret.Parameter.Value);
    assert.equal(interrupted, false, "Development run interrupted");
    tests = ownedProcess(process.execPath, developmentPlaywrightNodeArgs([path.join(ROOT, "node_modules/@playwright/test/cli.js"), "test", "--config=playwright.development-release.config.ts"]), {
      env: { ...process.env, E2E_ASSET_ACCESS_MAP: path.join(bundle, "generated", "asset-access.json"), E2E_BASE_URL: WEB_ORIGIN, E2E_API_URL: API_ORIGIN, API_BASE_URL: API_ORIGIN,
        E2E_RELEASE_API_MODE: "development", E2E_ALLOW_PRODUCTION_WRITES: "0", E2E_STRICT: "strict",
        E2E_STUDENT_PARENT_REALUSE: "1", E2E_ALLOW_REAL_ALIMTALK: "0",
        E2E_ACCOUNT_PROBE_CAPABILITY: multipartOnly ? "" : accountCapability,
        E2E_TENANT_CODE: tenant, E2E_ADMIN_USER: "ymath-qa-teacher", E2E_STUDENT_USER: "ymath-qa-student-01",
        E2E_CROSS_TENANT_CODE: multipartOnly ? "" : crossTenant,
        E2E_STUDENT2_USER: "ymath-qa-student-02", E2E_LONG_VIDEO_TENANT_ID: String(scenario.tenant_id),
        E2E_OMR_R2_TENANT_ID: String(scenario.tenant_id),
        E2E_LONG_VIDEO_ID: longVideo ? String(longVideo.video_id) : "",
        E2E_LONG_VIDEO_HLS_PATH: longVideo?.hls_path || "",
        E2E_VIDEO_MULTIPART_SESSION_ID: multipartOnly ? String(multipartStorage.setup.session_id) : undefined,
        E2E_VIDEO_MULTIPART_LECTURE_ID: multipartOnly ? String(multipartStorage.setup.lecture_id) : undefined,
        E2E_ADMIN_PASS: secret.Parameter.Value, E2E_STUDENT_PASS: secret.Parameter.Value,
        E2E_STUDENT2_PASS: secret.Parameter.Value },
    }, REAL_USE_SUITE_TIMEOUT_MS);
    const progressHeartbeat = setInterval(() => console.log("Development real-use remains active"), 60_000);
    let result;
    try { result = await tests.done; }
    finally { clearInterval(progressHeartbeat); }
    realUseProcessObservation = observeOwnedProcessResult(result);
    realUseObservation = observeReleaseTestResult(result.stdout);
    assert.equal(result.code, 0, "Required development real-use failed (raw credential-bearing report is not published)");
    if (multipartOnly) {
      const receipt = assertMultipartBrowserReport(JSON.parse(result.stdout));
      counts = receipt.counts;
      multipartStorage.browser = receipt.browser;
      await server.closePlaybackProxy();
      const inspectedMultipart = await operation("Inspect", scenario.tenant_id, "post-multipart");
      assert.equal(inspectedMultipart.status, "DEVELOPMENT_QA_IDENTITY_PASS");
      assert.equal(inspectedMultipart.tenant_code, tenant);
      assert.equal(inspectedMultipart.tenant_id, scenario.tenant_id);
      assert.equal(inspectedMultipart.release_id, manifest.releaseImageTag);
      assert.equal(inspectedMultipart.digest, manifest.images["academy-api"].digest);
      assert.equal(inspectedMultipart.r2_scope_proven, true);
      multipartStorage.inspect = assertMultipartReadback(inspectedMultipart, multipartStorage.setup, receipt.browser);
    } else {
      counts = assertReleaseSummary(JSON.parse(result.stdout));
      assertPublicVideoAvailability(realUseObservation);
      assertClinicInteractionTimings(realUseObservation);
      assert.ok(realUseObservation.longVideo, "Long-video browser evidence missing or invalid");
      await server.closePlaybackProxy();
      await operation("Inspect", scenario.tenant_id, "post-playback", longVideo.video_id);
      videoRuntimeObservation = assertPostPlaybackInspect(postPlaybackInspectObservation);
    }
  } catch { primaryFailed = true; failures.push("development identity/setup/real-use failed"); }
  finally {
    finalizing = true;
    // No test process may still mutate the scenario while Cleanup is running.
    if (tests) { tests.stop(); await tests.done; }
    if (server) await server.closePlaybackProxy();
    if (interrupted) failures.push("development run interrupted; promotion forbidden");
    if (setupAttempted) {
      if (!Number.isSafeInteger(scenarioTenantId) || scenarioTenantId < 1) {
        failures.push("development cleanup refused without exact Setup tenant id");
      } else {
        if (primaryFailed && scenario && diagnosticScope === "full-suite") {
          // A failed browser action can leave a paper's indexing or print job completing on its worker.
          // The owned Inspect waits outside the tenant write lock. Cleanup independently checks ownership and leases.
          try { await operation("Inspect", scenarioTenantId, "pre-cleanup"); }
          catch { failures.push("development worker completion before cleanup was not proven"); }
        }
        try {
          cleanup = await operation("Cleanup", scenarioTenantId);
          assertCleanup(cleanup, tenant, scenarioTenantId);
          if (multipartOnly) multipartStorage.cleanup = assertMultipartReadback(cleanup, multipartStorage.setup);
        } catch { failures.push("development cleanup failed or zero residue not proven"); }
        try {
          const postCleanup = await operation("Inspect", scenarioTenantId, "post-cleanup");
          postCleanupInspectObservation = assertPostCleanupInspect(postCleanup, tenant, scenarioTenantId, manifest);
          if (multipartOnly) multipartStorage.postCleanup = assertMultipartReadback(postCleanup, multipartStorage.setup);
        } catch { failures.push("development post-cleanup Inspect failed or runtime residue not proven zero"); }
      }
    }
    if (crossSetupAttempted) {
      if (!Number.isSafeInteger(crossScenarioTenantId) || crossScenarioTenantId < 1) {
        failures.push("cross-tenant development cleanup refused without exact Setup tenant id");
      } else {
        try {
          crossTenantCleanup = await crossOperation("Cleanup", crossScenarioTenantId);
          assertCleanup(crossTenantCleanup, crossTenant, crossScenarioTenantId);
        } catch { failures.push("cross-tenant development cleanup failed or zero residue not proven"); }
        try {
          const crossPostCleanup = await crossOperation("Inspect", crossScenarioTenantId);
          crossPostCleanupInspectObservation = assertPostCleanupInspect(
            crossPostCleanup,
            crossTenant,
            crossScenarioTenantId,
            manifest,
          );
        } catch { failures.push("cross-tenant post-cleanup Inspect failed or runtime residue not proven zero"); }
      }
    }
    for (const process of processes) {
      try { remember(process); } catch { failures.push("session ownership readback failed"); }
      process.stop();
      await process.done;
    }
    for (const sessionId of sessions) {
      try {
        const filters = ["--filters", `key=SessionId,value=${sessionId}`];
        if (aws(["ssm", "describe-sessions", "--state", "Active", ...filters]).Sessions.length) {
          assert.equal(aws(["ssm", "terminate-session", "--session-id", sessionId]).SessionId, sessionId);
        }
        let terminated = false;
        for (let attempt = 0; attempt < 10; attempt += 1) {
          const active = aws(["ssm", "describe-sessions", "--state", "Active", ...filters]).Sessions;
          const history = aws(["ssm", "describe-sessions", "--state", "History", ...filters]).Sessions;
          if (isOwnedSessionTerminal(active, history, sessionId, instanceId)) { terminated = true; break; }
          await delay(1_000);
        }
        assert.equal(terminated, true, "Owned session termination readback missing");
      } catch { failures.push("owned SSM session cleanup not proven"); }
    }
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    try { if (artifactFingerprint(bundle) !== fingerprint) failures.push("deployment artifact changed during QA"); }
    catch { failures.push("deployment artifact final readback failed"); }
    if (interrupted && !failures.some((failure) => failure.includes("interrupted"))) failures.push("development run interrupted; promotion forbidden");
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
    const diagnosticPassed = multipartOnly && diagnosticOnly && failures.length === 0 && Boolean(counts)
      && Boolean(postCleanupInspectObservation) && Object.values(multipartStorage).every(Boolean);
    if (diagnosticOnly && !diagnosticPassed) failures.push("diagnostic full suite is non-promotable; normal release gate remains required");
    const passed = !diagnosticOnly && failures.length === 0 && Boolean(counts) && Boolean(cleanup)
      && Boolean(postCleanupInspectObservation) && Boolean(realUseObservation?.longVideo)
      && Boolean(videoRuntimeObservation) && Boolean(crossTenantCleanup)
      && Boolean(crossPostCleanupInspectObservation);
    const resultEvidence = writeEvidence(passed, failures, diagnosticPassed ? "diagnostic_passed" : passed ? "passed" : "qa_failed");
    if (diagnosticPassed) return;
    assert.equal(resultEvidence.passed, true, "Development release gate failed; see PII-free evidence");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch(() => { console.error("Development release gate failed closed; no production promotion authorized."); process.exitCode = 1; });
}
