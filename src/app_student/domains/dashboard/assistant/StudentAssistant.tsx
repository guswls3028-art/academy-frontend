import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useSearchParams } from "react-router";
import { ArrowUp, ChevronRight, MessageCircleMore, X } from "lucide-react";
import { useJeongseongwonProgram } from "@/shared/program";
import { ICON } from "@/shared/ui/ds";
import { useDialogSurface } from "@/shared/ui/overlays/useDialogSurface";
import { academyNotice, messageSettings, replyTo, suggestions, type Reply } from "./answers";
import { PendingWork, type StudyTasks } from "./PendingWork";
import { StudentPushToggle } from "./StudentPushToggle";
import styles from "./StudentAssistant.module.css";

type Turn = { id: number; question: string; reply: Reply };

type Audience = { study: StudyTasks; parentName?: never } | { parentName: string; study?: never };

export function StudentAssistant(audience: Audience) {
  const jsw = useJeongseongwonProgram();
  const [search, setSearch] = useSearchParams();
  const fromPush = !!audience.study && search.get("assistant") === "pending";
  const [opened, setOpened] = useState(false);
  const open = opened || fromPush;
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLElement>(null);
  function close() {
    setOpened(false);
    if (fromPush) {
      const next = new URLSearchParams(search);
      next.delete("assistant");
      setSearch(next, { replace: true });
    }
  }
  useDialogSurface(open, dialog, close);
  return <>
    <button type="button" ref={trigger} className={styles.launch} aria-label="학습 도우미에게 물어보기"
      onClick={() => setOpened(true)} aria-haspopup="dialog" aria-expanded={open}>
      <MessageCircleMore size={ICON.md} aria-hidden />물어보기
    </button>
    {open && createPortal(<div className={styles.shade} onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <section className={styles.dialog} ref={dialog} role="dialog" aria-label="학습 도우미" aria-modal="true">
        <header className={styles.header}>
          <MessageCircleMore size={ICON.md} aria-hidden /><strong>학습 도우미</strong>
          <button type="button" aria-label="닫기" onClick={close}><X size={ICON.md} aria-hidden /></button>
        </header>
        {audience.study && !jsw && <StudentPushToggle />}
        <Conversation {...audience} fromPush={fromPush} />
      </section>
    </div>, trigger.current?.closest(".student-layout") ?? document.querySelector(".student-layout") ?? document.body)}
  </>;
}

const parentSuggestions = (weekly: boolean) => ["출결 어떻게 봐요?", weekly ? "주간지 분석표" : "과제 현황", "시험 성적", "선생님께 문의"];
function parentReply(question: string, weekly: boolean): Exclude<Reply, "pending"> {
  const q = question.replace(/\s+/g, "");
  if (weekly) {
    const notice = academyNotice(q);
    if (notice) return notice;
    if (/알림|푸시/.test(q)) return messageSettings(true);
  }
  if (/출결|출석|지각|결석/.test(q)) return { text: "날짜별 출석 상태를 확인할 수 있어요.", links: [["출결 확인", "/student/attendance"]] };
  if (!weekly && /주간지|과제|숙제|코멘트/.test(q)) return { text: "과제 현황에서 제출 여부와 선생님 피드백을 확인하세요.", links: [["과제 현황", "/student/grades?view=homework"]] };
  if (/주간지|과제|숙제|코멘트/.test(q)) return { text: "숙제에서 해당 주차를 열면 채점 결과와 선생님 코멘트를 볼 수 있어요.", links: [["주간지 보기", "/student/submit/assignment"], ["과제 현황", "/student/grades?view=homework"]] };
  if (/시험|성적|점수|오답|실모/.test(q)) return { text: "공개된 시험을 선택해 성적과 문항별 결과를 확인하세요.", links: [["시험 성적", "/student/grades"]] };
  if (/시간|수업|일정/.test(q)) return { text: "수업 일정을 날짜별로 확인하세요.", links: [["수업 일정", "/student/sessions"]] };
  if (/상담|선생|문의|메시지/.test(q)) return { text: "메시지에서 새 대화를 열고 담당 선생님을 선택하세요.", links: [["선생님께 문의", "/student/messages"]] };
  return { text: "선택한 자녀의 출결, 과제, 시험 성적과 수업 일정 확인 방법을 안내해요.", links: [["사용 가이드", "/student/guide"]] };
}

function Conversation({ study, fromPush, parentName }: Audience & { fromPush: boolean }) {
  const weekly = useJeongseongwonProgram();
  const [input, setInput] = useState("");
  const [turns, setTurns] = useState<Turn[]>(() =>
    fromPush ? [{ id: 0, question: suggestions[0], reply: "pending" }] : []);
  const latest = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const id = useRef(0);
  useEffect(() => { latest.current?.scrollIntoView({ block: "start" }); }, [turns]);

  function ask(value: string) {
    const question = value.trim();
    if (!question) return;
    const reply = study ? replyTo(question, weekly) : parentReply(question, weekly);
    if (reply === "pending") study?.refresh();
    const next = { question, reply, id: ++id.current };
    // Keep only one live list so a later question can't leave stale submission links.
    setTurns(history => [...history.filter(turn => turn.reply !== "pending").slice(-7), next]);
    if (value === input) {
      setInput("");
      field.current?.focus({ preventScroll: true });
    }
  }

  return <>
    <div className={styles.history} role="log" aria-label="질문과 답변">
      <div className={styles.intro}>
        <h2>무엇이 궁금해요?</h2>
        <p>{study ? "제출할 일을 확인하고 필요한 화면을 찾아드려요." : parentName + " 학생의 학습 현황을 확인하는 방법을 안내해요."}</p>
      </div>
      {turns.map(({ question, reply, id: key }, index) => (
        <div className={styles.turn} key={key} ref={index === turns.length - 1 ? latest : undefined}>
          <p className={styles.question}>{question}</p>
          <div className={styles.reply}>
            {reply === "pending" ? study && <PendingWork study={study} /> : <>
              <p>{reply.text}</p>
              {reply.links.map(([label, to]) => <Link key={to} className={styles.task} to={to}>
                {label}<ChevronRight size={ICON.sm} aria-hidden />
              </Link>)}
            </>}
          </div>
        </div>
      ))}
      <div className={styles.suggestions} aria-label="추천 질문">
        {(study ? suggestions : parentSuggestions(weekly)).map(text => <button type="button" key={text} onClick={() => ask(text)}>{text}</button>)}
      </div>
    </div>
    <form className={styles.form} onSubmit={e => {
      e.preventDefault();
      if (!composing.current) ask(input);
    }}>
      <input ref={field} type="text" value={input} aria-label="질문 입력" placeholder="궁금한 걸 물어보세요"
        autoComplete="off" maxLength={200} enterKeyHint="send" onChange={e => setInput(e.target.value)}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={e => { if (e.key === "Enter" && e.nativeEvent.isComposing) e.preventDefault(); }} />
      <button type="submit" aria-label="보내기" disabled={!input.trim()}><ArrowUp size={ICON.md} aria-hidden /></button>
    </form>
  </>;
}
