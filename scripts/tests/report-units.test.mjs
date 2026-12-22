import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { SourceTextModule } from "node:vm";

const load = name => new SourceTextModule(stripTypeScriptTypes(readFileSync(
  new URL("../../src/app_admin/domains/scores/utils/" + name + ".ts", import.meta.url), "utf8")));
const parser = load("reportUnits");
const analysis = load("reportUnitAnalysis");
await parser.link(() => { throw new Error("Unexpected parser dependency"); });
await parser.evaluate();
await analysis.link(spec => load(spec));
await analysis.evaluate();
const { parseUnits, examUnitSignature } = parser.namespace;
const { summarizeUnits, renderUnitAnalysis } = analysis.namespace;
const questions = [1, 2, 3, 4, 5].map(number => ({ number, question_id: 10 + number, max_score: 4 }));
const exam = { questions };

test("unit ranges accept pasted columns, repeated labels and partial assignments", () => {
  const parsed = parseUnits(exam, "1 ~ 2, 4\t인수분해\n3번 함수\n5: 인수분해");
  assert.equal(parsed.error, "");
  assert.equal(parsed.assigned, 5);
  assert.deepEqual(parsed.groups.get("인수분해"), [1, 2, 4, 5]);
  assert.equal(parsed.units[13], "함수");
  assert.deepEqual(parseUnits(exam, "2 대수").units, { 12: "대수" });
  assert.deepEqual(parseUnits(exam, "").units, {});
  for (const invalid of ["1-3 지수\n2 로그", "0 대수", "6 함수", "2-1 대수", "1~9999999999 대수", "1, 대수", "1-", "가나다", "1 " + "수".repeat(21)]) {
    assert.ok(parseUnits(exam, invalid).error, invalid);
  }
  assert.notEqual(examUnitSignature(exam), examUnitSignature({ questions: questions.map(q => ({ ...q, question_id: q.question_id + 1 })) }));
  assert.equal(examUnitSignature(exam), examUnitSignature({ questions: questions.slice().reverse() }));
});

test("unit scores use earned points, skip missing marks, and never impute class rates", () => {
  const items = [
    { unit: "계산", number: 1, question_id: 11, score: 2, max_score: 5, valid: true },
    { unit: "계산", number: 2, question_id: 12, score: 1, max_score: 1, valid: true },
    { unit: "<b>미지수</b>", number: 3, question_id: 13, score: 0, max_score: 1, valid: true },
    { unit: "비어 있음", number: 4, question_id: 14, score: 0, max_score: 0, valid: false },
    { question_id: 15, number: 5, score: 0, max_score: 5, valid: true },
  ];
  const result = summarizeUnits(items, { 11: 100, 13: 0 });
  assert.equal(result.length, 2);
  assert.equal(result[0].pct, 50);
  assert.equal(result[0].classAccuracy, null);
  assert.equal(result[1].classAccuracy, 0);
  assert.equal(summarizeUnits(items, { 11: 100, 12: 50 })[0].classAccuracy, 75);
  const html = renderUnitAnalysis(result, "#123456", items.length);
  assert.match(html, /계산 · 감점 3점 · 1번/);
  assert.match(html, /&lt;b&gt;미지수/);
  assert.match(html, /5문항 중 3문항/);
  assert.doesNotMatch(html, /unit-radar|<b>미지수/);
});
