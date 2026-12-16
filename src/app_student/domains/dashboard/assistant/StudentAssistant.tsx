import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useSearchParams } from "react-router";
import { ArrowUp, ChevronRight, MessageCircleMore, X } from "lucide-react";
import { ICON } from "@/shared/ui/ds";
import { useDialogSurface } from "@/shared/ui/overlays/useDialogSurface";
import { replyTo, suggestions, type Reply } from "./answers";
import { PendingWork, type StudyTasks } from "./PendingWork";
import { StudentPushToggle } from "./StudentPushToggle";
import styles from "./StudentAssistant.module.css";

type Turn = { id: number; question: string; reply: Reply };

export function StudentAssistant({ study }: { study: StudyTasks }) {
  const [search, setSearch] = useSearchParams();
  const fromPush = search.get("assistant") === "pending";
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
        <StudentPushToggle />
        <Conversation study={study} fromPush={fromPush} />
      </section>
    </div>, trigger.current?.closest(".student-layout") ?? document.querySelector(".student-layout") ?? document.body)}
  </>;
}

function Conversation({ study, fromPush }: { study: StudyTasks; fromPush: boolean }) {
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
    const reply = replyTo(question);
    if (reply === "pending") study.refresh();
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
        <p>제출할 일을 확인하고 필요한 화면을 찾아드려요.</p>
      </div>
      {turns.map(({ question, reply, id: key }, index) => (
        <div className={styles.turn} key={key} ref={index === turns.length - 1 ? latest : undefined}>
          <p className={styles.question}>{question}</p>
          <div className={styles.reply}>
            {reply === "pending" ? <PendingWork study={study} /> : <>
              <p>{reply.text}</p>
              {reply.links.map(([label, to]) => <Link key={to} className={styles.task} to={to}>
                {label}<ChevronRight size={ICON.sm} aria-hidden />
              </Link>)}
            </>}
          </div>
        </div>
      ))}
      <div className={styles.suggestions} aria-label="추천 질문">
        {suggestions.map(text => <button type="button" key={text} onClick={() => ask(text)}>{text}</button>)}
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
