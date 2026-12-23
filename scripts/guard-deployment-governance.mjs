import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workflowRoot = path.join(root, ".github", "workflows");
const failures = [];

for (const entry of fs.readdirSync(workflowRoot, { withFileTypes: true })) {
  if (!entry.isFile() || !/\.ya?ml$/.test(entry.name)) continue;
  const source = fs.readFileSync(path.join(workflowRoot, entry.name), "utf8");
  for (const job of source.split(/^  (?=[\w-]+:[ \t]*\r?$)/m)) {
    const runner = job.match(/^    runs-on: (ubuntu-[\w.-]+)/m)?.[1];
    if (runner && runner !== "ubuntu-24.04" && /\bplaywright install\b[^\r\n]*--with-deps\b/.test(job)) {
      failures.push(`${entry.name}: ${job.split(":")[0]} must install Playwright system dependencies on ubuntu-24.04`);
    }
  }
  for (const match of source.matchAll(/uses:\s+([^\s#]+)/g)) {
    const action = match[1];
    if (!action.startsWith("./") && !/@[0-9a-f]{40}$/.test(action)) {
      failures.push(`${entry.name}: action is not commit-pinned: ${action}`);
    }
  }
}

const quality = fs.readFileSync(
  path.join(workflowRoot, "quality-gate.yml"),
  "utf8",
).replaceAll("\r\n", "\n");
const e2e = fs
  .readFileSync(path.join(workflowRoot, "e2e.yml"), "utf8")
  .replaceAll("\r\n", "\n");
const visualAuditPath = path.join(workflowRoot, "visual-audit.yml");
const visualAudit = fs.existsSync(visualAuditPath)
  ? fs.readFileSync(visualAuditPath, "utf8").replaceAll("\r\n", "\n")
  : "";
for (const forbidden of [
  "CLOUDFLARE_API_KEY",
  "CLOUDFLARE_EMAIL",
  "X-Auth-Key",
  "X-Auth-Email",
]) {
  if (quality.includes(forbidden)) {
    failures.push(`quality-gate.yml: forbidden global Cloudflare credential marker ${forbidden}`);
  }
}
for (const required of [
  "environment: preview",
  "environment: production",
  "environment: production-rollback",
  "CLOUDFLARE_PREVIEW_API_TOKEN",
  "CLOUDFLARE_PRODUCTION_API_TOKEN",
  "CLOUDFLARE_INFRA_API_TOKEN",
  "run: pnpm audit --prod",
  "permissions:\n  contents: read",
  "github.event.pull_request.user.login != 'dependabot[bot]'",
  "cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
  "needs: [quality-check, hangul-companion-check, candidate-preview, development-canary]",
  "needs.development-canary.result == 'success'",
  "needs.quality-check.outputs.release_required == 'true'",
  "node scripts/release-required.mjs",
  "workflow_dispatch:",
  "node scripts/run-development-release-canary.mjs",
  "node scripts/wait-development-backend.mjs",
  "needs: [quality-check, hangul-companion-check, candidate-preview, backend-readiness]",
  "E2E_RELEASE_API_MODE: readonly",
  'E2E_ALLOW_PRODUCTION_WRITES: "0"',
]) {
  if (!quality.includes(required)) {
    failures.push(`quality-gate.yml: missing deployment governance marker ${required}`);
  }
}
const productionJob = quality.split("\n  e2e-roundtrip:")[1]?.split("\n  rollback-on-e2e-failure:")[0] || "";
if (!productionJob || /notice-roundtrip|qna-roundtrip|clinic-roundtrip|E2E_ALLOW_PRODUCTION_WRITES: "1"/.test(productionJob)) {
  failures.push("quality-gate.yml: automatic production canary must not create synthetic business rows");
}
for (const required of [
  "E2E_ALLOW_PRODUCTION_WRITES=0",
  'E2E_ALLOW_PRODUCTION_WRITES: "1"',
  "controlled_write_canaries",
  "run: pnpm test:e2e:controlled-writes --reporter=github,html",
  "name: E2E closed-proxy route mocks",
  "VITE_DEV_PROXY_TARGET: http://127.0.0.1:9",
  "run: pnpm test:e2e:gate:readonly --reporter=github,html",
  "run: pnpm test:e2e:gate:mock --reporter=github,html",
  "--shard=${{ matrix.shard }}/3",
  "shard: [1, 2, 3, webkit]",
  "if: matrix.shard != 'webkit'",
  "if: matrix.shard == 'webkit'",
  "run: pnpm test:e2e:gate:iphone-webkit --reporter=github,list",
  "fail-fast: false",
  "needs: [pr-route-mock-shards]",
  "SHARDS_RESULT: ${{ needs.pr-route-mock-shards.result }}",
  'run: test "$SHARDS_RESULT" = "success"',
  "github.event.pull_request.user.login != 'dependabot[bot]'",
]) {
  if (!e2e.includes(required)) {
    failures.push(`e2e.yml: missing write-boundary marker ${required}`);
  }
}
for (const required of [
  "name: Weekly Live Visual Audit",
  'cron: "0 19 * * 5"',
  "name: Live visual audit",
  "E2E_BASE_URL=https://hakwonplus.com",
  "E2E_ALLOW_PRODUCTION_WRITES=0",
  "e2e/visual/design-system-route-audit.spec.ts",
  "--retries=0",
  "retention-days: 14",
]) {
  if (!visualAudit.includes(required)) {
    failures.push(`visual-audit.yml: missing live visual audit marker ${required}`);
  }
}
if (visualAudit.includes("matrix:")) {
  failures.push("visual-audit.yml: route surfaces must reuse one serial job instead of repeated matrix setup");
}
if (!fs.existsSync(path.join(root, ".github", "dependabot.yml"))) {
  failures.push("frontend Dependabot configuration is missing");
}

if (failures.length > 0) {
  console.error(
    "Deployment governance guard failed:\n" +
      failures.map((failure) => `- ${failure}`).join("\n"),
  );
  process.exit(1);
}
console.log("Deployment governance guard PASS");
