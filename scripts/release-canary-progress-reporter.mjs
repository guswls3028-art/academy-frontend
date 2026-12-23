import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { developmentRealUseCases } from "../e2e/suites.mjs";

const output = fileURLToPath(new URL("../test-results/development-release-progress.json", import.meta.url));
const allowed = new Set(Object.keys(developmentRealUseCases).map((file) => path.basename(file)));
const statuses = new Set(["passed", "failed", "timedOut", "skipped", "interrupted"]);

// Only these fixed, file-specific test.step names may leave the Playwright process.
// The registration, lecture and score scenarios own independent synthetic fixtures.
const firstLessonStages = new Map([
  ["student-parent-registration-realuse.spec.ts", ["student-register-ui"]],
  ["student-parent-learning-realuse.spec.ts", ["lecture-create-ui"]],
  ["teacher-score-parent-realuse.spec.ts", [
    "students-api", "lecture-session-api", "enroll-api", "exam-assign-api",
    "teacher-open-ui", "exam-select-ui", "score-save-ui", "score-reload-ui",
    "student-result-ui", "parent-result-ui",
  ]],
]);

function durationMs(value) {
  return Number.isFinite(value) && value >= 0 && value <= 2 * 60 * 60_000 ? Math.round(value) : null;
}

// This diagnostic is not acceptance evidence. The complete JSON report and
// exact cleanup-zero assertions remain the only release gate.
export default class ReleaseCanaryProgressReporter {
  constructor() {
    this.completed = [];
    this.active = null;
    this.firstLesson = [];
    this.currentStage = null;
  }
  identify(test) {
    const file = path.basename(test.location.file);
    const line = test.location.line;
    return allowed.has(file) && Number.isSafeInteger(line) && line > 0 ? { file, line } : null;
  }
  persist() {
    fs.mkdirSync(path.dirname(output), { recursive: true });
    const progress = { schema: "release-canary-progress/v1", diagnosticOnly: true,
      active: this.active, completed: this.completed, firstLesson: this.firstLesson, updatedAt: new Date().toISOString() };
    fs.writeFileSync(output, JSON.stringify(progress, null, 2));
  }
  onBegin() { this.persist(); }
  onTestBegin(test) { this.active = this.identify(test); this.persist(); }
  onStepBegin(test, _result, step) {
    if (step.category !== "test.step" || this.currentStage || !this.active) return;
    const identity = this.identify(test);
    if (!identity || identity.file !== this.active.file || identity.line !== this.active.line) return;
    const stage = firstLessonStages.get(identity.file)?.find((name) => step.title === `first-lesson/${name}`);
    if (!stage || this.firstLesson.some((entry) => entry.stage === stage)) return;
    const entry = { stage, status: "running", durationMs: null };
    this.firstLesson.push(entry);
    this.currentStage = { entry, started: performance.now() };
    this.persist();
  }
  onStepEnd(test, _result, step) {
    const entry = this.currentStage?.entry;
    if (!entry || step.category !== "test.step" || step.title !== `first-lesson/${entry.stage}`) return;
    const identity = this.identify(test);
    if (!identity || identity.file !== this.active?.file || identity.line !== this.active.line) return;
    entry.durationMs = durationMs(step.duration);
    entry.status = step.error ? "failed" : entry.durationMs === null ? "interrupted" : "passed";
    this.currentStage = null;
    this.persist();
  }
  onTestEnd(test, result) {
    // A timeout or worker interruption can leave a step without a matching end event.
    if (this.currentStage) {
      const { entry, started } = this.currentStage;
      entry.status = result.status === "timedOut" ? "timedOut" : "interrupted";
      entry.durationMs = durationMs(performance.now() - started);
      this.currentStage = null;
    }
    const identity = this.identify(test);
    const elapsed = durationMs(result.duration);
    if (identity && statuses.has(result.status) && elapsed !== null && this.completed.length < 64) {
      this.completed.push({ ...identity, status: result.status, durationMs: elapsed });
    }
    this.active = null;
    this.persist();
  }
}
