import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { SourceTextModule } from "node:vm";

function load(name) {
  const url = new URL(`../../src/app_admin/domains/scores/utils/${name}.ts`, import.meta.url);
  return new SourceTextModule(stripTypeScriptTypes(readFileSync(url, "utf8")));
}

const module = load("passcardPrint");
await module.link((name) => {
  assert.equal(name, "./reportFormat");
  return load("reportFormat");
});
await module.evaluate();
const { buildPasscardHtml, hasPasscardOverflow } = module.namespace;

const doc = { lecture: "수학", session: "2차시", date: "2027-01-01" };
const row = { name: "김하늘", status: "passed", slots: [] };
const htmlFor = (status, slots = []) => buildPasscardHtml({ ...doc, rows: [{ ...row, status, slots }] });

test("one ordered card per student, unique running serials and no blank trailing A4 sheet", () => {
  for (const density of [2, 4, 6]) {
    for (const size of [0, density, density + 1, 120]) {
      const rows = Array.from({ length: size }, (_, index) => ({ ...row, name: `학생${index}` }));
      const html = buildPasscardHtml({ ...doc, rows }, density);
      const pages = html.split('class="passcard-page"').slice(1);
      assert.equal(pages.length, Math.ceil(size / density));
      pages.forEach((page, i) => {
        assert.equal(page.match(/class="passcard"/g).length, Math.min(density, size - i * density));
      });
      assert.deepEqual(Array.from(html.matchAll(/<h1>(.*?)<\/h1>/g), (m) => m[1]), rows.map((r) => r.name));
      if (size === 120) assert.match(html, /003\/120[\s\S]*120\/120/);
    }
  }
  const rows = Array(5).fill(row);
  assert.equal(buildPasscardHtml({ ...doc, rows }), buildPasscardHtml({ ...doc, rows }, 4));
});

test("available times are grouped by local day with both handwritten preferences and all rooms", () => {
  const html = htmlFor("required", [
    { date: "2027-01-04", start: "12:30", end: "13:00", room: "A반" },
    { date: "2027-01-05", start: "14:00", room: "B반" },
    { date: "2027-01-04", start: "13:30", room: "A반" },
    { date: "2027-01-05", start: "14:00", room: "C반" },
    { date: "2028-01-04", start: "12:00" },
  ]);
  assert.match(html, /클리닉 대상/);
  assert.equal(html.match(/1\/4\(월\)/g).length, 1);
  assert.equal(html.match(/A반/g).length, 1);
  assert.match(html, /12:30–13:00.*13:30.*A반.*1\/5\(화\).*14:00.*B반.*14:00.*C반.*2028\/1\/4\(화\).*12:00/);
  assert.match(html, /1지망.*2지망/);
  assert.match(htmlFor("required"), /선생님과 가능한 시간/);
});

test("bookings, pending requests, pass and unknown results never invite a second application", () => {
  const slots = [{ date: "2027-01-05", start: "19:30", room: "402호" }];
  for (const status of ["confirmed", "pending", "passed", "review"]) {
    const html = htmlFor(status, slots);
    assert.doesNotMatch(html, /1지망|2지망/);
    if (status === "confirmed" || status === "pending") {
      assert.match(html, /1\/5\(화\).*19:30.*402호/);
      assert.match(html, status === "confirmed" ? /예약 확정/ : /아직 예약이 확정되지 않았습니다/);
    } else {
      assert.doesNotMatch(html, /19:30|402호/);
      assert.match(html, status === "passed" ? /합격/ : /확인 필요/);
    }
  }
});

test("escapes every supplied field and keeps the full schedule without exporting scores or IDs", () => {
  const slots = Array.from({ length: 40 }, (_, i) => ({
    date: "2027-01-05", start: "12:00", room: `<room>${i}`,
  }));
  const html = buildPasscardHtml({
    lecture: "</title><script>", session: "<b>수학</b>", date: "<date>",
    rows: [{ name: "손&<학생>", status: "required", slots, score: 876543, id: 987654 }],
  }, 6);
  assert.doesNotMatch(html, /<script>|<b>수학|<date>|<학생>|<room>|876543|987654/);
  assert.match(html, /손&amp;&lt;학생&gt;/);
  assert.equal(html.match(/&lt;room&gt;/g).length, 40);
});

test("checks even the final card at print size and always restores screen preview", () => {
  const fit = { clientWidth: 80, clientHeight: 120, scrollWidth: 80, scrollHeight: 120 };
  const classes = new Set();
  function check(last) {
    const result = hasPasscardOverflow({
      documentElement: { classList: { add: (key) => classes.add(key), remove: (key) => classes.delete(key) } },
      querySelectorAll(selector) {
        assert.equal(selector, ".passcard-content");
        assert.ok(classes.has("measure"));
        return [fit, last];
      },
    });
    assert.equal(classes.size, 0);
    return result;
  }
  assert.equal(check(fit), false);
  assert.equal(check({ ...fit, scrollWidth: 81 }), true);
  assert.equal(check({ ...fit, scrollHeight: 121 }), true);
});
