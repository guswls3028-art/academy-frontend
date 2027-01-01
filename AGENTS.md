# Academy Frontend — Codex Instructions

Self-contained instructions for the frontend Git root.

## Working and product priorities

- Optimize reliable completion, work efficiency and runtime performance first;
  reduce token waste within that goal. Spend necessary analysis, tool and test
  cost; avoid duplicate work and do not trade verification for fewer tokens.
- Prioritize hidden defects, data/reliability risks and observed latency over
  feature breadth. A confirmed production incident takes precedence: restore
  service with a scoped hotfix or verified rollback, retain release/data gates,
  then verify recovery and prevent recurrence. Suspected risks need evidence.
- Keep the default journey simple: show the primary task and essential status;
  reveal advanced options on deliberate user action. Keep errors, prerequisites,
  safety information and recovery discoverable.
- Incomplete features exposed to users carry Beta before entry, with supported
  scope, limitations and recovery. Beta does not waive safety or excuse a
  regression. Completion requires the affected real-use scenarios, review and
  tests to pass, including persistence, downstream roles and failure recovery.
- Do not substitute inquiry emails, support handoffs or requests for platform
  approval for a working flow. Use supported, already-authorized alternatives;
  preserve mandatory platform controls and report a genuine blocker honestly.
- Never end a task by promising to wait for a security update, new dependency,
  approval or another session. Recheck inherited holds against current evidence.
  Isolate the exact blocked step and immediately try to deliver the requested
  outcome using the verified runtime, existing APIs, a compatible implementation
  or a supported fix. Verify equivalent behavior and keep the required checks.
  Pursue any applicable review for the specific finding. Never infer approval.
- Finish independent changes in parallel, splitting releases where safe. Check
  shared dependencies, workflow triggers and revision requirements first. Keep
  one release executor. Follow running checks to a result and resolve failures.
  Only after exhausting feasible paths, record the blocked step, failed attempts,
  owner and verifiable resumption condition. A date, scheduled check or handoff
  alone never completes the task. Respect explicit user pauses.

## Sources and context

- Entry: `docs/README.md`; backend policy: `../backend/docs/`.
  Workflows/scripts/settings/migrations/runtime readback outrank code/tests,
  then SSOT, owning docs and plans/history/agent guidance.
- Reuse rules already in context; read only relevant changed/missing sections.
  Use scoped searches and bounded output. Save long logs only when needed for
  recovery; reuse passing checks on unchanged relevant inputs, retaining CI.
- Use the selected Codex model and reasoning effort. Delegate independent
  work to a native Codex subagent when parallel work helps. The primary agent
  verifies the result and owns release.
- Detailed reasoning, output recovery and evidence policy:
  `../backend/docs/operations/concurrent-codex-sessions.md` → Execution efficiency.
  Read the needed subsection when these defaults leave a decision unresolved;
  do not reload it for every task/check.
  Without a sibling backend, use
  `git -C C:\academy\backend show origin/main:docs/operations/concurrent-codex-sessions.md` (Codespace root:
  `/workspaces/academy-backend`). Refresh the ref if freshness is unestablished.

## Scope and authority

Diagnosis/review is read-only unless changes are requested. Otherwise, unless
local-only/no-deploy/draft/PR-only, the assignment includes scoped publication,
merge, deployment, verification and owned cleanup. `모든권한` and equivalents
persist until narrowed/revoked; finish the earliest assignment without repeated
permission. Same-user Academy tasks/owned subagents may exchange non-sensitive
scope, paths, SHAs and CI/verification evidence. Standing authorization includes
in-scope authentication and use of configured credentials/secret keys without
repeat confirmation; never print, expose or transfer secrets. External messages,
secret transfers and unresolved destructive targets still need exact scope.
Preserve tenant/user data, current HOLDs, release gates, managed permissions and
higher-priority action-time approvals. Give formal review the exact target,
impact and user instruction; never work around a denial.

Explicit deployment/release/production/rollout continuation also authorizes that
exact run's GitHub `production` approval via the official authenticated API.
Require platform readback before mutation; no protection bypass or unrelated-run
approval. Do not request manual/platform approval as a routine fallback.
Rejection/ineligibility is a technical blocker, not a reconfirmation request. Owner: `../backend/docs/operations/github-governance.md`.

Docs/instruction/local-settings changes require applicable syntax/path/contract/
diff checks and required CI; no separate product build, deployment or mutating
QA solely for prose. Executable changes use their owning gates.

## Delivery responsibility

At the start of release-bound work, check existing Academy deployment chats and
the official deployment queue for the affected repositories. Recheck before a
release-triggering merge or dispatch and coordinate the candidate and release
order with the current executor.

A deployment request remains open until the requested changes are included in
the deployed candidate, its exact live revision and affected flows are verified,
and owned cleanup is complete. Commit/CI/merge/handoff is not completion. Keep
one release executor; transfer outcome responsibility only after the receiver
acknowledges the exact candidate, remaining work and tracking. Use the current
chat to follow the run and carry out assigned fixes, live verification and
cleanup under standing authorization. Diagnose and correct failed gates.
Genuine external waits need a named owner, release condition and verified
existing authorized continuation. Do not leave runnable work for the user to
re-request, create duplicate chats, or imply unverified background work.
Preserve gates and managed denials.
Details: `../backend/docs/operations/concurrent-codex-sessions.md`
→ Delivery completion and continuation. Docs-only scope remains as defined above.

## Product and UI contract

For design, usability, or workflow changes, inspect the current affected UI and
the role's entry → task → saved result → next-screen journey before choosing a
solution. Treat user suggestions as evidence, identify observed friction versus
hypotheses, and prioritize plausible failure, interruption, permission, and
responsive edge cases. Compare proportionate options, then verify the chosen
journey and recovery. If the UI cannot be observed, use code/current evidence
and disclose the gap. The focused method is in
`docs/REAL-USE-REVIEW-MANUAL.md`.

Prepare UI review autonomously from repository routes, runtime/version readback,
configured authentication and existing isolated QA evidence. Start with
`pnpm qa:visual` when the user's browser cannot be inspected; it discovers the
live revision and prepares its synthetic QA captures without customer credentials.
Inspect the local PNGs directly; its optional loopback viewer is not a prerequisite.
Captures do not prove current-candidate interactions. Use the owning isolated
development procedure for those, coordinate shared slots, and retain cleanup zero.
Do not ask the user to supply a URL/account or prepare a tenant before exhausting
these supported paths. Never copy production personal data or bypass a tool denial.

- Preserve tenant/auth/role boundaries in every route/API and user-authored data;
  do not reconstruct backend-owned business decisions.
- Reuse design-system/role-app patterns: `Badge` from `@/shared/ui/ds` (no raw
  `ds-badge`), `ICON.*`, `ICON_FOR_BUTTON.*`, and `ICON_FOR_BADGE.*` tokens.
  Copy is plain Korean without internal IDs/workers.
- Async surfaces need loading/empty/success/failure states. Preserve input and
  working recovery. Disabled actions explain legitimate prerequisites;
  disabling an ordinary supported action does not fix it.
- Polish interactions with brief opacity/transform motion when it clarifies
  state/hierarchy/navigation. Respect `prefers-reduced-motion`, responsive input/
  scroll, and avoid decorative or blocking animation.
- Verify long Korean text, keyboard access, desktop 1100/1366 and 390px where
  exposed. Browser evidence requires DOM assertions and persisted state.

Before changing a shared UI action, trace where the result becomes final. For
an asynchronous action, distinguish request acceptance from the saved result
produced by its consumer. Keep the default path usable when the optional
feature or its data is absent.

For a changed UI/API or worker boundary, use the same frontend artifact in
isolated development with its actual backend. Exercise the ordinary action and
the changed branch with synthetic data. Follow a queued action to the result
visible after reload, including what the user sees on failure or retry. Reuse
the existing journey check and add coverage at the first unverified boundary.

Prove each affected role's ordinary successful journey: CTA → API → saved state
→ reload → consuming screens, plus visible failure/recovery. Guards, notices,
swallowed errors, empty-success fallbacks, screenshots, and green CI alone are
insufficient. Only Beta labeled before entry permits a documented incomplete
path. Preserve legitimate tenant/permission/data/messaging boundaries; inspect
callers/compatibility before removing code. Evidence owners:
`docs/REAL-USE-REVIEW-MANUAL.md` and
`../backend/docs/operations/change-risk-and-release-bundle.md`.

Every behavior change updates its owner in `docs/` or a module README indexed
from `docs/README.md`; link backend policy. Record purpose, actors/entry points,
flow, permissions/states, API/data ownership, loading/empty/error/retry,
responsiveness, verification. Removal/replacement also records reason,
migration/compatibility, persisted-state fate. Behavior-preserving internals
may omit product docs only with a final explanation and supporting verification.

## Delivery and isolation

Keep canonical `C:\academy\frontend` and `C:\academy\backend` on clean `main`.
For local Windows work, export the lifecycle helper from fresh backend
`origin/main` as described in the session owner’s `Start a task` section;
create/inspect an owned current-main worktree. Never bootstrap from a stale
canonical helper. For GitHub Codespace Linux work, use the remote Git worktree procedure in
`/workspaces/academy-backend/docs/operations/concurrent-codex-sessions.md`.
Below 10 GB free on C:, use a Codespace for new installs and builds; local
`Start` refuses unless explicitly limited to lightweight recovery work.
Never mutate a foreign tree. One task owns release; others hand off exact
committed SHA/CI. Close only
clean, merged/patch-equivalent branches; intentional WIP needs a named recovery
commit. Sync after active tasks/releases finish. Owner:
`../backend/docs/operations/concurrent-codex-sessions.md`.

Before release read `docs/DEPLOYMENT-OPERATIONS.md`; executable owner:
`.github/workflows/quality-gate.yml`. Preserve exact current HOLD scope/state
until its owner's release conditions pass, including technical transition
gates. Historical holds/unrelated static findings are not blanket holds. No default 04:00 wait
after old/new API/DB and uninterrupted playback/editing without forced reload.
Unresolved interruption/incompatibility needs a separate window.

- PR E2E is login/read-only/mock. Automatic release QA must use same-artifact
  isolated `development-canary`: non-skipped real-use and exact tenant/user
  cleanup zero before promotion. No production synthetic business rows/old
  production-writing path. Controlled manual canaries retain their gates.
- Authenticated visual QA uses the exact checkout, SSM loopback API, disposable
  `qa-*` tenants/accounts, and cleanup-zero readback per
  `../backend/docs/operations/persistent-development-runtime.md`. Never copy
  production personal data, credentials, rows, or storage.
- Use configured OIDC/API-token secrets and separate Cloudflare preview/
  production/infrastructure scopes/rollback environment. Assigned manual
  workflows may use configured account-root/master credentials when needed;
  never weaken gates or print/copy credentials.
- Verify exact deployed revision/assets, rollback readiness, and affected journeys.
  Authentication/dashboard observation writes are separate from business
  mutation; never report them as total writes zero.
- After propagation inspect affected live desktop/390px routes for hierarchy,
  feedback/motion, loading/errors, overflow, and responsiveness. Own discovered
  defects through correction, relevant checks, redeployment, and verification.

## Verification

Verify the product/UI contract above, request/response, and repeated actions.
Run focused tests, then applicable gates:

```powershell
pnpm typecheck
pnpm guard:legacy-api
pnpm lint
pnpm build
pnpm test:e2e:gate
```

Rules/docs work follows workspace `docs-and-rules-sync` and applicable contract
checks, including `guard:deployment-governance`/`guard:runtime-recovery` for
deployment/E2E guidance. Start/finish with both repository statuses and finish
`git diff --check`. Stage explicit files only; preserve other work.
