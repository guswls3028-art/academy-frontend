import { useEffect, useId, useState } from "react";
import type { GuideBookScope } from "./GuideBookPresets";
import type { GuideArticle } from "./types";
import styles from "./ScreenGuide.module.css";

const loadArticles = {
  admin: async () => (await import("./content/adminWorkflows")).ADMIN_WORKFLOWS,
  student: async () => (await import("./content/studentWorkflows")).STUDENT_WORKFLOWS,
  teacher: async () => (await import("./content/teacherWorkflows")).TEACHER_WORKFLOWS,
};

const labels: Record<string, string> = {
  today: "수업", attendance: "출결", scores: "성적",
  "register-student": "한 명 등록", "bulk-students": "엑셀 등록", "create-exam": "시험 준비",
  "grade-exam": "채점", "check-grades": "성적", homework: "과제", "submit-assignment": "과제",
  "submit-score": "성적표", "wrong-notes": "틀린 번호", surveys: "설문",
};

// Only mounted inside an open help surface. Keep the rest of the screen usable if a chunk fails.
export function ScreenGuide({ scope, topics }: { scope: GuideBookScope; topics: string[] }) {
  const [articles, setArticles] = useState<GuideArticle[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState(topics[0]);
  const titleId = useId();
  useEffect(() => {
    let active = true;
    loadArticles[scope]().then(
      items => { if (active) setArticles(items); },
      () => { if (active) setArticles([]); },
    );
    return () => { active = false; };
  }, [scope, attempt]);

  if (!articles) return <p role="status">안내를 불러오는 중…</p>;
  const article = articles.find(item => item.id === selected);
  if (!article) return (
    <div role="alert" className={styles.content}>
      <p>안내를 열 수 없습니다. 연결을 확인하고 다시 시도해 주세요.</p>
      <button type="button" onClick={() => { setArticles(null); setAttempt(value => value + 1); }}>다시 시도</button>
    </div>
  );

  return (
    <div className={styles.content} data-scope={scope}>
      {topics.length > 1 && (
        <div role="group" aria-label="이 화면의 업무" className={styles.choices}>
          {topics.map(id => <button key={id} type="button" aria-pressed={selected === id}
            onClick={() => setSelected(id)}>{labels[id]}</button>)}
        </div>
      )}
      <article key={selected} aria-labelledby={titleId}>
        <h2 id={titleId}>{article.title}</h2>
        <p>{article.summary}</p>
        <section>
          <h3>시작 전에</h3>
          <ul>{article.prerequisites.map(text => <li key={text}>{text}</li>)}</ul>
        </section>
        <section>
          <h3>순서대로 따라하기</h3>
          <ol>{article.steps.map(step => (
            <li key={step.title}><strong>{step.title}</strong><p>{step.description}</p></li>
          ))}</ol>
        </section>
        <section className={styles.completed}>
          <h3>여기까지 확인하면 완료</h3>
          <ul>{article.completion.map(text => <li key={text}>{text}</li>)}</ul>
        </section>
        <section>
          <h3>막혔을 때</h3>
          {article.troubleshooting.map(item => (
            <details key={item.title}><summary>{item.title}</summary><p>{item.description}</p></details>
          ))}
        </section>
      </article>
    </div>
  );
}
