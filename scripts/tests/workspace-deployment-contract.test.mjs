import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const workflow = readFileSync(
  new URL("../../.github/workflows/quality-gate.yml", import.meta.url),
  "utf8",
);
const e2eWorkflow = readFileSync(
  new URL("../../.github/workflows/e2e.yml", import.meta.url),
  "utf8",
);
const viteConfig = readFileSync(
  new URL("../../vite.config.ts", import.meta.url),
  "utf8",
);
const lectureCreateModalCss = readFileSync(
  new URL("../../src/app_admin/domains/lectures/components/LectureCreateModal.css", import.meta.url),
  "utf8",
);

test("Vite 8 preserves Rolldown shared-module semantics for Ant Design", () => {
  assert.match(viteConfig, /rolldownOptions:\s*\{/);
  assert.match(viteConfig, /codeSplitting:\s*\{/);
  assert.doesNotMatch(viteConfig, /manualChunks\s*\(/);
  assert.doesNotMatch(viteConfig, /name:\s*"vendor-antd"/);
  assert.match(viteConfig, /name:\s*"vendor-core"[\s\S]*?priority:\s*50/);
  assert.match(viteConfig, /name:\s*"vendor-icons"[\s\S]*?priority:\s*45/);
});

test("lecture creation controls remain usable at the 390px operating breakpoint", () => {
  assert.match(lectureCreateModalCss, /\.lecture-create-modal-form\s*\{[\s\S]*?width:\s*100%;[\s\S]*?min-width:\s*0;/);
  assert.match(lectureCreateModalCss, /\.lecture-create-modal-form\s*>\s*\*\s*\{[\s\S]*?min-width:\s*0;/);
  assert.match(lectureCreateModalCss, /@media\s*\(max-width:\s*480px\)/);
  assert.match(lectureCreateModalCss, /\.lecture-create-field-grid\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(lectureCreateModalCss, /\.shared-time-range-grid\s*\{[\s\S]*?grid-template-columns:\s*32px\s+minmax\(0,\s*1fr\)\s+96px/);
});

test("closed-proxy CI boots the production bundle before merge", () => {
  const routeMockIndex = e2eWorkflow.indexOf("- name: Run parallel route-mock gate");
  const buildIndex = e2eWorkflow.indexOf("- name: Build production bundle", routeMockIndex);
  const previewIndex = e2eWorkflow.indexOf("- name: Start production bundle preview", buildIndex);
  const smokeIndex = e2eWorkflow.indexOf("- name: Run production bundle runtime smoke", previewIndex);

  assert.ok(routeMockIndex >= 0, "route-mock gate is missing");
  assert.ok(buildIndex > routeMockIndex, "production build must follow route mocks");
  assert.ok(previewIndex > buildIndex, "production preview must follow the build");
  assert.ok(smokeIndex > previewIndex, "runtime smoke must follow the preview");
  assert.match(e2eWorkflow, /E2E_BASE_URL:\s*http:\/\/127\.0\.0\.1:4173/);
});

test("workspace route contracts run before the deploy artifact is built", () => {
  const contractIndex = workflow.indexOf(
    "- name: Workspace routing and PWA contracts",
  );
  const buildIndex = workflow.indexOf("- name: Build", contractIndex);
  const uploadIndex = workflow.indexOf(
    "- name: Upload build artifact",
    buildIndex,
  );

  assert.ok(contractIndex >= 0, "workspace route contract step is missing");
  assert.ok(buildIndex > contractIndex, "build must follow route contracts");
  assert.ok(uploadIndex > buildIndex, "artifact upload must follow the build");
  assert.match(workflow, /dist\/\s+functions\/\s+generated\/\s+edge\/\s+src\/core\/router\/workspaceRoutes\.ts/);
});

test("an isolated candidate preview gates the production deploy", () => {
  const previewIndex = workflow.indexOf("\n  candidate-preview:");
  const deployIndex = workflow.indexOf("\n  deploy:", previewIndex);

  assert.ok(previewIndex >= 0, "candidate preview job is missing");
  assert.ok(deployIndex > previewIndex, "production deploy must follow preview");
  assert.match(
    workflow,
    /needs: \[quality-check, hangul-companion-check, candidate-preview, development-canary\]/,
  );
  assert.match(workflow, /--branch="\$\{PREVIEW_BRANCH\}"/);
  assert.match(workflow, /for ATTEMPT in \$\(seq 1 60\)/);
  assert.match(workflow, /Preview version did not propagate/);
  assert.match(workflow, /CANDIDATE_SHA: \$\{\{ github\.sha \}\}/);
  assert.match(
    workflow,
    /Candidate artifact version does not match the checked-out revision/,
  );
  assert.match(workflow, /fetch_body_matching/);
  assert.match(
    workflow,
    /curl --silent --show-error --fail-with-body --location "\$\{URL\}"/,
  );
  assert.match(workflow, /grep -qF "\$\{EXPECTED_TEXT\}"/);
  assert.match(workflow, /for ATTEMPT in \$\(seq 1 100\)/);
  assert.match(workflow, /"\/teacher\?candidate=legacy-mobile-root"/);
  assert.match(workflow, /"\/admin\/tools\/omr\?candidate=legacy-omr"/);
  assert.match(workflow, /Built OMR compatibility page has the wrong canonical target/);
  assert.match(workflow, /data-omr-canonical-route="\/workspace\/tools\/omr"/);
});

test("production captures a rollback baseline before atomic promotion", () => {
  const baselineIndex = workflow.indexOf(
    "- name: Capture production baseline and deployment ownership",
  );
  const productionDeployIndex = workflow.indexOf(
    "- name: Deploy to Cloudflare Pages",
    baselineIndex,
  );
  const rollbackIndex = workflow.indexOf(
    "- name: Roll back production after a failed post-deploy check",
    productionDeployIndex,
  );

  assert.ok(baselineIndex >= 0, "production rollback baseline is missing");
  assert.ok(
    productionDeployIndex > baselineIndex,
    "promotion must happen after the baseline is captured",
  );
  assert.ok(
    rollbackIndex > productionDeployIndex,
    "post-deploy failure rollback is missing",
  );
  assert.match(workflow, /canonical_deployment\.id/);
  assert.match(workflow, /source\.config\.production_deployments_enabled/);
  assert.match(workflow, /RESERVED_PRODUCTION_BRANCH="github-actions-production"/);
  assert.match(workflow, /api\.github\.com\/repos\/\$\{GITHUB_REPOSITORY\}\/branches/);
  assert.match(workflow, /Reserved production branch must not exist in GitHub/);
  assert.match(workflow, /--branch="\$\{\{ steps\.production-baseline\.outputs\.production_branch \}\}"/);
  assert.match(workflow, /--commit-hash="\$\{GITHUB_SHA\}"/);
  assert.match(workflow, /--commit-dirty=false/);
  assert.match(workflow, /Production version did not propagate/);
  assert.match(workflow, /deployments\/\$\{BASELINE_DEPLOYMENT_ID\}\/rollback/);
});

test("the production OMR gate accepts only the canonical same-origin redirect", () => {
  const omrIndex = workflow.indexOf(
    "- name: Verify OMR static sheet (post-deploy)",
  );
  const nextStepIndex = workflow.indexOf(
    "- name: Verify developer console domain isolation",
    omrIndex,
  );
  const omrGate = workflow.slice(omrIndex, nextStepIndex);

  assert.ok(omrIndex >= 0, "production OMR gate is missing");
  assert.ok(nextStepIndex > omrIndex, "production OMR gate boundary is missing");
  assert.match(omrGate, /--location --max-redirs 1/);
  assert.match(omrGate, /--proto '=https' --proto-redir '=https'/);
  assert.match(omrGate, /%\{url_effective\}/);
  assert.match(omrGate, /https:\/\/hakwonplus\.com\/omr-sheet\\\?\*/);
  assert.match(omrGate, /Unexpected OMR effective URL/);
});

test("production propagation retries only the interrupted URL within the same deadline", () => {
  const start = workflow.indexOf("- name: Wait for current Cloudflare build to propagate");
  const end = workflow.indexOf("- name: Run production canary (login smoke)", start);
  assert.ok(start >= 0 && end > start);
  const propagation = workflow.slice(start, end);

  assert.match(propagation, /DEADLINE=\$\(\(SECONDS \+ 300\)\)/);
  assert.match(propagation, /case "\$curl_status" in\s+35\|56\) ;;\s+\*\) return "\$curl_status"/);
  assert.match(propagation, /remaining=\$\(\(DEADLINE - SECONDS\)\)\s+if \[ "\$remaining" -le 0 \]; then return "\$curl_status"; fi/);
  assert.match(propagation, /--max-time "\$\(\(remaining < 5 \? remaining : 5\)\)" -o "\$output" "\$url"/);
  assert.match(propagation, /if probe_cloudflare_url "\$VERSION_FILE" "\$\{E2E_BASE_URL\}\/version\.json\?deploy_probe=/);
  assert.match(propagation, /if \[ "\$ACTUAL_VERSION" != "\$EXPECTED_VERSION" \]; then\s+READY=false/);
  assert.match(propagation, /probe_role_asset "\$ASSET" "\$\{E2E_BASE_URL\}\/assets\/\$\{ASSET\}\?deploy_probe=/);
  assert.match(propagation, /probe_role_asset "\$ASSET" "\$\{E2E_BASE_URL\}\/assets\/\$\{ASSET\}"; then/);
  assert.ok(propagation.includes('if (( mask & 1 )); then probe_cloudflare_url /dev/null "$url"'));
  assert.ok(propagation.includes('[[ "$code" == 403 ]]'));
  assert.match(propagation, /if \[ "\$CONSECUTIVE" -ge 3 \]; then/);
  assert.match(propagation, /else\s+CONSECUTIVE=0/);
});

test("a failed authenticated roundtrip also restores the prior deployment", () => {
  assert.match(workflow, /\n  rollback-on-e2e-failure:/);
  assert.match(workflow, /needs: \[deploy, e2e-roundtrip\]/);
  assert.match(workflow, /needs\.e2e-roundtrip\.result == 'failure'/);
  assert.match(
    workflow,
    /BASELINE_DEPLOYMENT_ID: \$\{\{ needs\.deploy\.outputs\.baseline_deployment_id \}\}/,
  );
  assert.match(workflow, /Production rollback verified at \$\{BASELINE_VERSION\}/);
});
