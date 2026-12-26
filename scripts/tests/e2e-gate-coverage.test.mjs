import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  controlledWriteSpecs,
  criticalInteractionSpecs,
  criticalStateTransitionSpecs,
  e2eGateSpecs,
  routeMockSpecs,
  developmentRealUseCases,
} from "../../e2e/suites.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const e2eRoot = path.join(root, "e2e");
const gateSpecs = new Set(e2eGateSpecs);
const e2eWorkflow = fs.readFileSync(
  path.join(root, ".github", "workflows", "e2e.yml"),
  "utf8",
);
const packageJson = JSON.parse(read("package.json"));
const allMenuAudit = read("e2e/stability/all-menu-button-click-audit.spec.ts");
const authHelper = read("e2e/helpers/auth.ts");
const prGateConfig = read("playwright.pr-gate.config.ts");

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

function collectMockSpecs(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory() && ["_archive", "_local"].includes(entry.name)) return [];
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) return collectMockSpecs(absolutePath);
    if (!entry.name.endsWith(".mock.spec.ts")) return [];
    return [path.relative(root, absolutePath).replaceAll(path.sep, "/")];
  });
}

test("every active route-mock spec is part of the PR gate", () => {
  const mockSpecs = collectMockSpecs(e2eRoot);
  const missing = mockSpecs.filter((spec) => !gateSpecs.has(spec));

  assert.deepEqual(missing, []);
  assert.deepEqual(
    routeMockSpecs.filter((spec) => spec.endsWith(".mock.spec.ts")).sort(),
    mockSpecs.sort(),
  );
  for (const spec of mockSpecs) {
    const source = fs.readFileSync(path.join(root, spec), "utf8");
    assert.match(source, /page\.route\(/, `${spec} must install route mocks`);
    assert.match(source, /api\/v1\//, `${spec} must intercept the API boundary`);
  }
});

test("the current homework score contract cannot fall out of the PR gate", () => {
  assert.ok(gateSpecs.has("e2e/admin/score-entry-autosave.spec.ts"));
});

test("the official clinic PDF contract cannot fall out of the PR gate", () => {
  assert.ok(gateSpecs.has("e2e/clinic-pdf-download.spec.ts"));
});

test("workspace quick navigation cannot fall out of the route-mock PR gate", () => {
  assert.ok(gateSpecs.has("e2e/admin/workspace-quick-navigation.mock.spec.ts"));
});

test("critical mobile interactions share the executable surface contract", () => {
  for (const spec of criticalInteractionSpecs) {
    assert.ok(gateSpecs.has(spec), `${spec} must run in the PR gate`);
    assert.match(read(spec), /assertInteractiveSurface/);
    assert.match(read(spec), /width:\s*390/);
  }
});

test("save, reload, stale, and valid-zero contracts cannot fall out of the PR gate", () => {
  for (const spec of criticalStateTransitionSpecs) {
    assert.ok(gateSpecs.has(spec), `${spec} must run in the PR gate`);
  }
  assert.match(read("e2e/admin/assessment-operations-workspace.mock.spec.ts"), /0점 합격 기준/);
  assert.match(read("e2e/admin/assessment-operations-workspace.mock.spec.ts"), /동시 수정/);
  assert.match(read("e2e/admin/assessment-operations-workspace.mock.spec.ts"), /같은 계정/);
  assert.match(read("e2e/admin/score-entry-autosave.spec.ts"), /0점은 입력된 데이터/);
  assert.match(read("e2e/student/numeric-short-answer.spec.ts"), /같은 계정 재조회/);
  assert.match(read("e2e/student/numeric-short-answer.spec.ts"), /앞자리 0을 정규화/);
});

test("manual E2E reuses the isolated read-only and closed-proxy gates", () => {
  assert.equal(packageJson.scripts["test:e2e:release"], undefined);
  assert.equal(fs.existsSync(path.join(root, "playwright.release.config.ts")), false);
  assert.equal(
    packageJson.scripts["test:e2e:controlled-writes"],
    "playwright test --config=playwright.controlled-write.config.ts",
  );
  assert.match(e2eWorkflow, /name: Run production read-only gate/);
  assert.match(
    e2eWorkflow,
    /pr-route-mock-shards:[\s\S]{0,160}if: github\.event_name == 'pull_request' \|\| github\.event_name == 'workflow_dispatch'/,
  );
  assert.match(e2eWorkflow, /pr-route-mocks:[\s\S]{0,250}if: always\(\) && \(github\.event_name == 'pull_request' \|\| github\.event_name == 'workflow_dispatch'\)/);
  assert.match(e2eWorkflow, /needs: \[pr-route-mock-shards\]/);
  assert.match(e2eWorkflow, /run: test "\$SHARDS_RESULT" = "success"/);
  assert.match(e2eWorkflow, /run: pnpm test:e2e:controlled-writes --reporter=github,html/);
});

test("the exhaustive menu audit reuses one serial runner setup", () => {
  assert.match(e2eWorkflow, /name: All-menu audit\n/);
  assert.match(e2eWorkflow, /name: All-menu audit[\s\S]{0,400}timeout-minutes: 240/);
  assert.match(e2eWorkflow, /e2e\/stability\/all-menu-button-click-audit\.spec\.ts/);
  assert.match(e2eWorkflow, /--retries=0/);
  assert.match(e2eWorkflow, /needs: \[e2e, pr-route-mocks\]/);
  assert.doesNotMatch(e2eWorkflow, /All-menu audit \(\$\{\{ matrix\.scope \}\}\)/);
});

test("focused menu diagnostics cannot replace the default full audit", () => {
  assert.match(e2eWorkflow, /all_menu_scope:[\s\S]{0,180}default: all[\s\S]{0,180}- teacher/);
  assert.match(e2eWorkflow, /all_menu_route_filter:[\s\S]{0,160}default: ""/);
  assert.match(e2eWorkflow, /E2E_CLICK_AUDIT_SCOPE: \$\{\{ inputs\.all_menu_scope \|\| 'all' \}\}/);
  assert.match(e2eWorkflow, /E2E_CLICK_AUDIT_ROUTE_FILTER: \$\{\{ inputs\.all_menu_route_filter \|\| '' \}\}/);
  assert.match(allMenuAudit, /AUDIT_SCOPE === "all" \|\| AUDIT_SCOPE === scope/);
  assert.equal((allMenuAudit.match(/test\.skip\(!auditScopeIncludes\(/g) ?? []).length, 3);
});

test("the exhaustive menu audit owns canonical routes and explicit dynamic redirects", () => {
  assert.doesNotMatch(allMenuAudit, /path: "\/workspace\/counsel"/);
  assert.doesNotMatch(allMenuAudit, /path: "\/workspace\/developer"/);
  assert.match(
    allMenuAudit,
    /path: "\/student\/video\/courses\/public"[\s\S]{0,120}settlesAt: \/\^\\\/student\\\/video\\\/sessions\\\/\\d\+\$\//,
  );
  assert.match(allMenuAudit, /PRODUCT_ANALYTICS_BATCH_PATH = "\/api\/v1\/core\/product-analytics\/events\/batch\/"/);
  assert.match(allMenuAudit, /const openError = await openDrawerMenu\(page\)/);
  assert.match(allMenuAudit, /menuButton\s*\.waitFor\(\{ state: "visible", timeout: 20_000 \}\)/);
  assert.doesNotMatch(allMenuAudit, /menuButton\.isVisible\(\{ timeout:/);
});

test("the exhaustive menu audit settles once before each usability assertion", () => {
  const assertionOwner = allMenuAudit.match(
    /async function assertSettledUsablePage[\s\S]*?\n}\n\nasync function gotoRoute/,
  )?.[0];

  assert.ok(assertionOwner, "settled usability assertion owner must remain explicit");
  assert.doesNotMatch(
    assertionOwner,
    /Promise<void> \{\n\s*await waitForSettledPage\(page\);/,
  );
  assert.match(assertionOwner, /if \(normalized\.length < 2\) \{\n\s*await waitForSettledPage\(page, 3_000\);/);
  assert.match(
    allMenuAudit,
    /await waitForSettledPage\(page, networkIdleTimeout\);[\s\S]{0,120}return undefined;/,
  );
  assert.equal((allMenuAudit.match(/await assertSettledUsablePage\(/g) ?? []).length, 3);
});

test("PR read-only and route-mock gates keep separate runtime boundaries", () => {
  for (const workflowOwner of [
    ".github/workflows/e2e.yml",
    "playwright.pr-gate.config.ts",
    "playwright.controlled-write.config.ts",
    "e2e/suites.mjs",
    "scripts/guard-e2e-safety.mjs",
    "scripts/guard-deployment-governance.mjs",
    "scripts/tests/e2e-gate-coverage.test.mjs",
  ]) {
    assert.match(e2eWorkflow, new RegExp(workflowOwner.replaceAll(".", "\\.")));
  }
  assert.match(e2eWorkflow, /name: E2E closed-proxy route mocks/);
  assert.match(e2eWorkflow, /VITE_DEV_PROXY_TARGET: http:\/\/127\.0\.0\.1:9/);
  assert.ok(e2eWorkflow.includes("shard: [1, 2, 3, webkit]"));
  assert.ok(e2eWorkflow.includes("playwright install --with-deps ${{ matrix.shard == 'webkit' && 'webkit' || 'chromium' }}"));
  const steps = e2eWorkflow.split("  pr-route-mock-shards:")[1].split("  pr-route-mocks:")[0].split("      - name: ");
  for (const [command, condition] of [
    ["pnpm test:e2e:gate:mock ", "!= 'webkit'"],
    ["pnpm test:e2e:gate:iphone-webkit ", "== 'webkit'"],
    ["pnpm build", "== 3"],
    ["pnpm preview ", "== 3"],
    ["pnpm test:e2e:bundle-smoke", "== 3"],
    ["pnpm exec playwright test e2e/visual/theme-control-states.spec.ts", "== 3"],
  ]) {
    const matches = steps.filter(step => step.includes(command));
    assert.equal(matches.length, 1, command);
    assert.equal(matches[0].split("\n")[1].trim(), "if: matrix.shard " + condition, command);
    assert.doesNotMatch(matches[0], /continue-on-error|E2E_ALLOW_PRODUCTION_WRITES: "1"|E2E_ALLOW_REAL_ALIMTALK: "1"/);
  }
  const excelStep = e2eWorkflow.match(/      - name: Verify synthetic Excel and score message contracts[\s\S]*?(?=      - name:)/)?.[0] ?? "";
  assert.match(excelStep, /if: matrix.shard == 1/);
  assert.match(excelStep, /playwright test e2e\/admin\/excel-import-compatibility.spec.ts e2e\/admin\/score-alimtalk-payload-vars.spec.ts --project=chromium --workers=1 --retries=0/);
  assert.doesNotMatch(excelStep, /secrets\.|continue-on-error|E2E_ALLOW_PRODUCTION_WRITES: "1"/);
  // Only the synthetic parser/message contracts run exclusively on shard 1.
  assert.doesNotMatch(e2eWorkflow.replace(excelStep, ""), /matrix.shard == 1/);
  assert.match(e2eWorkflow, /run: pnpm test:e2e:gate:readonly --reporter=github,html/);
  assert.match(e2eWorkflow, /run: pnpm test:e2e:gate:mock --reporter=github,html/);
  assert.match(prGateConfig, /workers: process\.env\.CI \? 3 : 2/);
  assert.match(prGateConfig, /retries: 0/);
  assert.doesNotMatch(prGateConfig, /fullyParallel:\s*true/);
  assert.match(prGateConfig, /name: "pr-route-mocks",[\s\S]*?screenshot: "only-on-failure",[\s\S]*?trace: "retain-on-failure",[\s\S]*?video: "off"/);
  assert.equal((prGateConfig.match(/video: "off"/g) || []).length, 1);
  for (const project of ["pr-route-mocks", "pr-iphone-webkit", "pr-homework-webkit", "pr-modal-webkit"]) {
    const use = prGateConfig.match(new RegExp(`name: "${project}",[\\s\\S]*?use: \\{([^}]+)\\}`))?.[1];
    assert.ok(use, `${project} must declare its own browser options`);
    assert.match(use, /serviceWorkers: "block"/, `${project} must keep route interception authoritative`);
  }
});

test("runtime assets, lockfile and development gate inputs trigger PR E2E", () => {
  const paths = e2eWorkflow.match(/  pull_request:[\s\S]*?    paths:\r?\n([\s\S]*?)(?=\r?\n\S)/)?.[1] ?? "";
  for (const input of [
    "public/**", "functions/**", "edge/**", "generated/**", "pnpm-lock.yaml",
    "scripts/asset-access.mjs", "scripts/tests/build-asset-access.test.mjs",
    "scripts/check-publish-files.mjs", "scripts/tests/check-publish-files.test.mjs",
    "playwright.development-release.config.ts", "scripts/run-development-release-canary.mjs",
  ]) {
    assert.ok(paths.includes(`- "${input}"`), `PR E2E must cover ${input}`);
  }
});

test("development inventory preserves all required real-use cases and unique files", () => {
  const entries = Object.entries(developmentRealUseCases);
  assert.equal(entries.length, 27);
  assert.equal(entries.reduce((sum, [, count]) => sum + count, 0), 47);
  assert.equal(developmentRealUseCases["admin/ppt-generation-realuse.spec.ts"], 2);
  assert.equal(developmentRealUseCases["auth/app-asset-access.realuse.spec.ts"], 1);
  assert.equal(developmentRealUseCases["admin/lecture-range-wrong-notes.realuse.spec.ts"], 1);
  assert.equal(developmentRealUseCases["flows/survey-collection.realuse.spec.ts"], 1);
  assert.equal(developmentRealUseCases["admin/board-attachments-realuse.spec.ts"], 2);
  assert.equal(new Set(entries.map(([file]) => path.basename(file))).size, entries.length);
  for (const [file, count] of entries) {
    assert.ok(Number.isSafeInteger(count) && count > 0);
    assert.ok(fs.existsSync(path.join(e2eRoot, file)), `Missing development spec: ${file}`);
  }
  assert.equal(developmentRealUseCases["admin/public-resource-realuse.spec.ts"], 2);
  assert.equal(developmentRealUseCases["admin/public-video-realuse.spec.ts"], 1);
  assert.equal(developmentRealUseCases["admin/alimtalk-withdrawal-realuse.spec.ts"], 1);
  assert.equal(developmentRealUseCases["admin/omr-review-realuse.spec.ts"], 3);
  assert.equal(developmentRealUseCases["admin/fees-overdue-realuse.spec.ts"], 1);
  assert.equal(developmentRealUseCases["admin/staff-payroll-realuse.spec.ts"], 1);
  assert.equal(developmentRealUseCases["student/video-playback-renewal.realuse.spec.ts"], 1);
  assert.equal(developmentRealUseCases["student/student-parent-registration-realuse.spec.ts"], 8);
  assert.equal(developmentRealUseCases["teacher/teacher-score-parent-realuse.spec.ts"], 1);
  assert.equal(developmentRealUseCases["teacher/weekly-class-guide.realuse.spec.ts"], 1);
});

test("production auth retries only throttle and transport failures within one bounded owner", () => {
  assert.equal((authHelper.match(/\/api\/v1\/token\//g) ?? []).length, 1);
  assert.match(authHelper, /LOGIN_TOKEN_MAX_ATTEMPTS = 5/);
  assert.match(authHelper, /catch \(error\)[\s\S]{0,260}await sleep\(Math\.min\(1_000 \* \(2 \*\* attempt\), 5_000\)\)/);
  assert.match(authHelper, /resp\.status\(\) !== 429 \|\| attempt === LOGIN_TOKEN_MAX_ATTEMPTS - 1/);
});
