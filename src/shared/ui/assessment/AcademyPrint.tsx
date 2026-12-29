import type { ReactNode } from "react";
import type { WeeklyOmrReport, Breakdown } from "@/shared/api/contracts/weeklyOmr";
import type { ReadyReport } from "./ReviewExamReport";
import css from "./AcademyPrint.module.css";

const dash = "—";
const pct = (n: number | null | undefined) => n == null ? dash : n.toFixed(1) + "%";
const mean = (rows: (number | null | undefined)[]) => {
  const values = rows.filter((n): n is number => n != null && Number.isFinite(n));
  return values.length ? (values.reduce((a,b) => a+b,0) / values.length).toFixed(1) : dash;
};
type Cell = string | number | null | undefined;
function Grid({ labels, rows, min = 0, summary }: { labels: string[]; rows: Cell[][]; min?: number; summary?: Cell[] }) {
  return <table>
    <thead><tr>{labels.map((label,i) => <th key={i}>{label}</th>)}</tr></thead>
    <tbody>{Array.from({length: Math.max(min, rows.length)}, (_,i) => <tr key={i}>
      {labels.map((_,j) => <td key={j}>{rows[i] ? rows[i][j] ?? dash : " "}</td>)}</tr>)}</tbody>
    {summary && <tfoot><tr>{summary.map((value,i) => <td key={i}>{value}</td>)}</tr></tfoot>}
  </table>;
}
function Band({ name, course, number, weekly = false }: { name: string; course: string; number: number | undefined; weekly?: boolean }) {
  return <header className={css.band}>
    <b>정성원영어</b><div>{weekly && <small>Week</small>}<strong>{number ?? dash}</strong>{!weekly && <small>회차</small>}</div>
    <h1 aria-label={weekly ? "주간지 학습 분석표" : "FINAL 실전 모의고사 분석표"}>{name} <span>{weekly ? "Weekly 과제" : "FINAL 실전 모의고사"}</span> 분석표</h1>
    <aside>{course}</aside>
  </header>;
}
function Section({ title, children, tone }: { title: string; children: ReactNode; tone?: string }) {
  return <section className={css.section} data-tone={tone}><h2>{title}</h2><div>{children}</div></section>;
}
function Comments({ text }: { text: string }) {
  return <footer className={css.comments}><b>●&ensp;Comments</b><div>{text || " "}</div></footer>;
}
function Info({ data, name }: { data: WeeklyOmrReport | ReadyReport; name: string }) {
  return <Section title="학생 정보"><Grid labels={["성명","학교","학년","날짜"]}
    rows={[[name,data.school || dash,data.grade ? data.grade + "학년" : dash,data.date]]} /></Section>;
}
function BreakdownRows({ rows, min, range = false }: { rows: Breakdown[]; min: number; range?: boolean }) {
  const list = rows.filter(row => row.attempted > 0);
  const fraction = (row: Breakdown) => 1 - row.correct / row.attempted;
  const personal = [...list].sort((a,b) => fraction(b) - fraction(a));
  const overall = list.filter(row => row.class_wrong_pct != null).sort((a,b) => b.class_wrong_pct! - a.class_wrong_pct!);
  const details = personal.map(r => [
    personal.findIndex(x => fraction(x) === fraction(r)) + 1, r.question_type || "미지정",
    r.attempted, r.attempted - r.correct, pct(100 * fraction(r)), pct(r.class_wrong_pct),
  ]);
  const labels = ["순위", range ? "내 취약 범위" : "취약 유형", "총 문항수", "총 오답수", "내 오답률", "평균 오답률"];
  if (!range) return <Grid min={min} labels={labels} rows={details} />;
  return <div className={css.ranges}>
    <Grid min={Math.max(min, details.length)} labels={["순위", "전체 취약 범위"]}
      rows={overall.map(r => [overall.findIndex(x => x.class_wrong_pct === r.class_wrong_pct)+1, r.question_type])} />
    <Grid min={min} labels={labels} rows={details} />
  </div>;
}

export function WeeklyPrint({ data, name }: { data: WeeklyOmrReport; name?: string }) {
  const student = data.student_name || name || dash;
  return <article className={css.sheet} data-weekly="true">
    <Band name={student} number={data.week} course={data.lecture} weekly />
    <div className={css.pair}><Info data={data} name={student} />
      <Section title="성적" tone="ink"><Grid min={5} labels={["No.","과제","완료 여부"]}
        rows={data.days.map((d,i) => [String(i+1).padStart(2,"0"),"Day" + d.day,d.achieved == null ? "미채점" : d.achieved ? "YES" : "NO"])} /></Section>
    </div>
    <Section title="취약 유형 분석"><BreakdownRows rows={data.types} min={5} /></Section>
    <Section title="누적 취약 유형 분석" tone="blue"><BreakdownRows rows={data.cumulative_types ?? []} min={10} /></Section>
    <Section title="취약 범위 분석"><BreakdownRows rows={data.sources ?? []} min={5} range /></Section>
    <Section title="누적 취약 범위 분석" tone="blue"><BreakdownRows rows={data.cumulative_sources ?? []} min={10} range /></Section>
    <Comments text={data.comment} />
  </article>;
}

function Trend({ data }: { data: ReadyReport }) {
  const labels = data.trends;
  const x = (i: number) => labels.length === 1 ? 245 : 46 + 398 * i / (labels.length - 1);
  const avg = (r: typeof labels[number]) => r.class.rate == null ? null : r.class.rate * r.max_score / 100;
  const high = Math.max(10, ...labels.flatMap(r => [r.score, avg(r) ?? 0]));
  const step = Math.max(5, Math.ceil(high / 50) * 10);
  const y = (n: number) => 95 - Math.max(0,n) * 81 / (5 * step);
  const interval = Math.max(1, Math.ceil(labels.length / 12));
  const showLabel = (i: number) => (labels.length - 1 - i) % interval === 0;
  return <svg viewBox="0 0 494 137" role="img" aria-label="회차별 내 점수와 평균 점수">
    {[0,1,2,3,4,5].map(i => i * step).map(n => <g key={n}><path d={"M21 " + y(n) + "h460"} stroke="#d6d6d6" strokeWidth=".6"/><text x={2} y={y(n)+2}>{n}</text></g>)}
    {["#969cb6","#e75879"].map((color,series) => {
      const scores = labels.map(r => series ? avg(r) : r.score);
      return <g key={color}>{scores.map((n,i) => {
        if (n == null) return null;
        const prev = scores[i-1];
        const other = series ? labels[i].score : avg(labels[i]);
        const above = other == null || n > other || (n === other && series === 0);
        return <g key={i}>
          {prev != null && <line x1={x(i-1)} y1={y(prev)} x2={x(i)} y2={y(n)} stroke={color} strokeWidth="1.8" />}
          <circle cx={x(i)} cy={y(n)} r={2.8} fill={color} />
          {showLabel(i) && <text textAnchor="middle" x={x(i)} y={y(n)+(above ? -5 : 10)}
            paintOrder="stroke" stroke="#fff" strokeWidth="1.5" fill={series ? "#96344a" : "#454d67"}>{n.toFixed(1)}</text>}
        </g>;
      })}</g>;
    })}
    {labels.map((r,i) => showLabel(i) && <text key={r.exam_id} textAnchor="middle" x={x(i)} y={115}>{r.round}회차
      {r.date && labels.length <= 10 && <tspan x={x(i)} dy={8}>({r.date})</tspan>}</text>)}
    <text x={193} y={135} fill="#646984">● 내 점수</text><text x={253} y={135} fill="#b33953">● 평균 점수</text>
  </svg>;
}

function Ranking({ title, scores }: {title: string; scores?: number[]}) {
  return <div><h3>{title}</h3><Grid labels={["순위","점수"]} min={title.includes("누적") ? 5 : 10}
    rows={scores?.length ? scores.map(n => [scores.indexOf(n)+1, n]) : [[dash, "비공개"]]} /></div>;
}

export function ExamPrint({ data }: { data: ReadyReport }) {
  const last = data.trends[data.trends.length - 1];
  const classScore = (t: ReadyReport["trends"][number]) => t.class.rate == null ? null : t.class.rate*t.max_score/100;
  const comment = data.types.filter(t => t.label && t.correct < t.attempted).map(t => t.label);
  const notes = comment.length ? "집중 복습 유형 " + comment.join(" · ") : "";
  const split = Math.ceil(data.questions.length / 2);
  return <article className={css.sheet} aria-label="개인 실모 분석표">
    <Band name={data.student_name} course={data.lecture} number={last?.round} />
    <div className={css.pair}><Info data={data} name={data.student_name} />
      <Section title="시험 정보"><Grid labels={["범위","구성"]} rows={[[data.exam,data.questions.length + "문항"]]} /></Section>
    </div>
    <Section title="회차별 성적 분석">
      <Grid min={10} labels={["모의고사","문항 수","맞은 개수","내 점수","평균 점수","상위 30%"]}
        rows={data.trends.map(t => [String(t.round).padStart(2,"0")+"회차"+(t.date ? " ("+t.date+")" : ""),t.question_count,t.correct,t.score,classScore(t)?.toFixed(1),t.top30])}
        summary={["평균",mean(data.trends.map(t => t.question_count)),mean(data.trends.map(t => t.correct)),mean(data.trends.map(t => t.score)),mean(data.trends.map(classScore)),mean(data.trends.map(t=>t.top30))]} />
    </Section>
    <Section title="성적 추이 분석"><Trend data={data} /></Section>
    <Section title="취약 유형 분석" tone="ink">
      <BreakdownRows rows={data.types.map(t => ({question_type:t.label,correct:t.cumulative_correct,attempted:t.cumulative_attempted,class_wrong_pct:t.class_wrong_pct}))} min={10} />
    </Section>
    <Comments text={notes} />
    <div className={css.next}>
      <Section title="취약 범위 분석" tone="ink"><BreakdownRows rows={data.sources ?? []} min={19} range /></Section>
      <Section title="문항 채점표" tone="ink"><div className={css.keys}>
        {[0,split].map((start, column) => <table key={column} aria-label={`문항 채점표 ${column + 1}`}>
          <thead><tr><th>문항</th><th>결과</th><th>배점</th><th>유형</th><th>오답률</th></tr></thead>
          <tbody>{Array.from({length:Math.max(27, split)},(_,i) => {
            const q = i < split ? data.questions[start+i] : undefined;
            return <tr key={i} aria-hidden={!q} data-wrong={q?.correct === false}><td>{q?.number}</td>
              <td>{q && (q.correct == null ? "미기록" : q.correct ? "정답" : "오답")}</td>
              <td>{q?.points}</td><td>{q?.label}</td><td>{q ? pct(q.class.rate) : ""}</td></tr>;
          })}</tbody>
        </table>)}
        <div><Ranking title="정성원 상위 점수" scores={data.leaders} />
          <Grid labels={["상위 퍼센트 기준","점수컷"]} rows={[10,20,30,50].map(n => [n+"%",data.percentiles?.[n]])} />
          <Ranking title="정성원 누적 상위 점수" scores={data.cumulative_leaders} />
        </div>
      </div></Section>
      <Comments text={notes} />
    </div>
  </article>;
}
