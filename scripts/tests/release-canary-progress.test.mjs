import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import Reporter from "../release-canary-progress-reporter.mjs";

test("timeout progress retains only safe case identity, status and bounded duration", () => {
  const reporter = new Reporter();
  const snapshots = [];
  reporter.persist = () => snapshots.push(JSON.stringify({ active: reporter.active, completed: reporter.completed }));
  const item = { title: "SECRET_TITLE", location: { file: "/private/omr-review-realuse.spec.ts", line: 1420 } };
  reporter.onBegin();
  reporter.onTestBegin(item);
  assert.deepEqual(JSON.parse(snapshots.at(-1)).active, { file: "omr-review-realuse.spec.ts", line: 1420 });
  reporter.onTestEnd(item, { status: "timedOut", duration: 600000, error: "SECRET_ERROR", stdout: "SECRET_TOKEN" });
  assert.deepEqual(reporter.completed, [{ file: "omr-review-realuse.spec.ts", line: 1420, status: "timedOut", durationMs: 600000 }]);
  assert.doesNotMatch(snapshots.join(""), /SECRET|private/);
  reporter.onTestBegin({ location: { file: "private-user-file.ts", line: 1 } });
  assert.equal(reporter.active, null);
  reporter.onTestEnd(item, { status: "passed", duration: Infinity });
  reporter.onTestEnd(item, { status: "passed", duration: Number.MAX_SAFE_INTEGER });
  reporter.onTestEnd(item, { status: "SECRET", duration: 1 });
  assert.equal(reporter.completed.length, 1);
});

test("first lesson emits only exact file and step matches, including a blocked step", () => {
  const reporter = new Reporter();
  const snapshots = [];
  reporter.persist = () => snapshots.push(JSON.stringify(reporter.firstLesson));
  const item = { title: "SECRET_NAME", location: { file: "/private/teacher-score-parent-realuse.spec.ts", line: 650 } };
  const step = { category: "test.step", title: "first-lesson/exam-select-ui", duration: 74.6, url: "SECRET_URL" };
  reporter.onTestBegin(item);
  reporter.onStepBegin(item, {}, { ...step, category: "expect" });
  reporter.onStepBegin(item, {}, { ...step, title: "first-lesson/student-register-ui" });
  reporter.onStepBegin(item, {}, { ...step, title: "first-lesson/exam-select-ui SECRET_NAME" });
  assert.deepEqual(reporter.firstLesson, []);
  reporter.onStepBegin(item, {}, step);
  assert.deepEqual(JSON.parse(snapshots.at(-1)), [{ stage: "exam-select-ui", status: "running", durationMs: null }]);
  reporter.onStepEnd(item, {}, { ...step, title: "SECRET_STEP" });
  reporter.onStepEnd(item, {}, step);
  reporter.onStepBegin(item, {}, step);
  const blocked = { ...step, title: "first-lesson/score-save-ui", error: { message: "SECRET_TEXT" } };
  reporter.onStepBegin(item, {}, blocked);
  reporter.onStepEnd(item, {}, blocked);
  reporter.onTestEnd(item, { status: "failed", duration: 705, stdout: "SECRET_TOKEN" });
  assert.deepEqual(reporter.firstLesson, [
    { stage: "exam-select-ui", status: "passed", durationMs: 75 },
    { stage: "score-save-ui", status: "failed", durationMs: 75 },
  ]);
  assert.doesNotMatch(snapshots.join(""), /SECRET|private/);
});

test("first lesson does not report an interrupted stage as a pass", () => {
  const reporter = new Reporter();
  reporter.persist = () => {};
  const item = { location: { file: "student-parent-learning-realuse.spec.ts", line: 1 } };
  const step = { title: "first-lesson/lecture-create-ui", category: "test.step" };
  reporter.onTestBegin(item);
  reporter.onStepBegin(item, {}, step);
  reporter.onTestEnd(item, { status: "timedOut", duration: 12000 });
  assert.equal(reporter.firstLesson[0].status, "timedOut");
  assert.ok(Number.isSafeInteger(reporter.firstLesson[0].durationMs));
  const other = { location: { file: "student-parent-registration-realuse.spec.ts", line: 2 } };
  const incomplete = { ...step, title: "first-lesson/student-register-ui", duration: -1 };
  reporter.onTestBegin(other);
  reporter.onStepBegin(other, {}, incomplete);
  reporter.onStepEnd(other, {}, incomplete);
  assert.deepEqual(reporter.firstLesson[1], { stage: "student-register-ui", status: "interrupted", durationMs: null });
});

test("first lesson observes each existing UI and API milestone exactly once", () => {
  const reporter = new Reporter();
  reporter.persist = () => {};
  for (const file of ["student/student-parent-registration-realuse.spec.ts",
    "student/student-parent-learning-realuse.spec.ts", "teacher/teacher-score-parent-realuse.spec.ts"]) {
    const item = { location: { file, line: 1 } };
    reporter.onTestBegin(item);
    const source = readFileSync(new URL(`../../e2e/${file}`, import.meta.url), "utf8");
    for (const [, title] of source.matchAll(/test\.step\("(first-lesson\/[^"]+)"/g)) {
      const step = { category: "test.step", title, duration: 1 };
      const count = reporter.firstLesson.length;
      reporter.onStepBegin(item, {}, step);
      reporter.onStepEnd(item, {}, step);
      assert.equal(reporter.firstLesson.length, count + 1);
    }
    reporter.onTestEnd(item, { status: "passed", duration: 100 });
  }
  assert.deepEqual(reporter.firstLesson.map((entry) => entry.stage), [
    "student-register-ui", "lecture-create-ui", "students-api", "lecture-session-api", "enroll-api", "exam-assign-api",
    "teacher-open-ui", "exam-select-ui", "score-save-ui", "score-reload-ui", "student-result-ui", "parent-result-ui",
  ]);
});
