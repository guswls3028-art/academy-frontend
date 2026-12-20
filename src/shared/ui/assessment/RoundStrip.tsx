import styles from "./RoundStrip.module.css";

export default function RoundStrip({ rounds, weekly=false }: {
  rounds?: { number: number; complete: boolean }[]; weekly?: boolean;
}) {
  if (!rounds?.length) return null;
  const last = Math.max(0, ...rounds.filter(r => r.complete).map(r => r.number));
  const action = weekly ? "제출" : "응시";
  return <section className={styles.block} aria-label={weekly ? "주차별 제출" : "회차별 응시"}>
    <strong>{weekly ? "주차별 제출" : "회차별 응시"}</strong>
    <ol>{rounds.map(({number,complete})=>{
      const recent = complete && last === number;
      const label = number + (weekly ? "주차" : "회차") + " · " + (complete ? action : "미"+action) + (recent ? " · 최근" : "");
      return <li key={number} aria-label={label} title={label} data-complete={complete} data-latest={recent}>{number}</li>;
    })}</ol>
    <small>✓ {action} · 점선 미{action} · 진한 테두리 최근 {action}</small>
  </section>;
}
