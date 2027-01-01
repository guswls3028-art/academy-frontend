import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getApiErrorMessage } from "@/shared/api/errorMessage";
import { createRandomUuid } from "@/shared/utils/randomUuid";
import { listMessages, markRead, messagePageKey, messagesKey, roomLabel, roomsKey, sendMessage, type Room } from "./api";
import styles from "./ReviewChat.module.css";

export type Draft = { text: string; clientId: string };
const messageClock = new Intl.DateTimeFormat("ko-KR", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Seoul" });

export default function RoomConversation({ userId, room, readOnly, draft, onDraft, onSent, onBack }: {
  userId: number; room: Room; readOnly: boolean; draft?: Draft; onDraft: (draft: Draft) => void; onSent: (clientId: string) => void; onBack: () => void;
}) {
  const cache = useQueryClient();
  const [history, setHistory] = useState<number[]>([]);
  const before = history[history.length - 1];
  const current = useQuery({
    queryKey: messagePageKey(userId, room.id, before),
    queryFn: () => listMessages(room.id, before), refetchInterval: before ? false : 5000,
  });
  const latest = current.data?.messages[current.data.messages.length - 1]?.id;
  const scrollBox = useRef<HTMLDivElement>(null);
  const lastLine = useRef<HTMLDivElement>(null);
  const followTail = useRef(true);
  const recorded = useRef(0);
  const [readRetry, setReadRetry] = useState(0);
  const [readError, setReadError] = useState(false);
  const [sendError, setSendError] = useState("");
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useLayoutEffect(() => {
    if (followTail.current && scrollBox.current) scrollBox.current.scrollTop = scrollBox.current.scrollHeight;
  }, [latest, before]);
  useEffect(() => {
    const marker = lastLine.current;
    if (!latest || before || !room.unread_count || !marker || !current.isSuccess) return;
    let active = true;
    let visible = false;
    let pending = false;
    function record() {
      if (!latest || !active || pending || !visible || document.visibilityState !== "visible" || recorded.current >= latest) return;
      pending = true;
      void markRead(room.id, latest).then(result => {
        recorded.current = Math.max(recorded.current, result.last_read_id);
        if (active) setReadError(false);
        void cache.invalidateQueries({ queryKey: roomsKey(userId) });
      }).catch(() => { if (active) setReadError(true); }).finally(() => { pending = false; });
    }
    const observer = new IntersectionObserver(entries => { visible = entries[0]?.isIntersecting ?? false; record(); });
    observer.observe(marker);
    document.addEventListener("visibilitychange", record);
    return () => { active = false; observer.disconnect(); document.removeEventListener("visibilitychange", record); };
  }, [latest, before, room.id, room.unread_count, userId, cache, readRetry, current.isSuccess]);
  const send = useMutation({
    mutationFn: (item: Draft) => sendMessage(room.id, item.clientId, item.text.trim()),
    onSuccess: async (_, sent) => {
      onSent(sent.clientId);
      if (alive.current) { setHistory([]); followTail.current = true; setSendError(""); }
      await Promise.all([cache.invalidateQueries({ queryKey: messagesKey(userId, room.id) }), cache.invalidateQueries({ queryKey: roomsKey(userId) })]);
    },
    onError: error => {
      if (alive.current) setSendError(getApiErrorMessage(error, "전송하지 못했습니다. 다시 시도해 주세요."));
      void cache.invalidateQueries({ queryKey: roomsKey(userId) });
    },
  });
  function submit() {
    if (!readOnly && draft?.text.trim() && !send.isPending && !current.isError) send.mutate(draft);
  }
  return <section className={styles.thread} aria-label={room.title + " 대화"}>
    <div className={styles.bar}><button type="button" onClick={onBack} aria-label="대화 목록으로">← 목록</button>
      <div className={styles.heading}><h3>{room.title}</h3><small>{roomLabel(room)}</small></div></div>
    {current.isError ? <p role="alert">대화 내용을 불러오지 못했습니다. <button type="button" onClick={() => void current.refetch()}>다시 시도</button></p> :
      current.isPending ? <p role="status">대화를 불러오는 중입니다.</p> : <>
        <div className={styles.historyControls}>
          {current.data.has_more && <button type="button" onClick={() => { const first = current.data.messages[0]; if (first) { followTail.current = true; setHistory([...history, first.id]); } }}>이전 대화</button>}
          {before && <button type="button" onClick={() => { followTail.current = true; setHistory(history.slice(0, -1)); }}>다음 대화</button>}
          {history.length > 1 && <button type="button" onClick={() => { followTail.current = true; setHistory([]); }}>최신 대화</button>}
        </div>
        <div ref={scrollBox} className={styles.stream} tabIndex={0} aria-label="메시지 내역" onScroll={event => {
          const box = event.currentTarget; followTail.current = box.scrollHeight - box.scrollTop - box.clientHeight < 50;
        }}>
          {!current.data.messages.length && <p>{readOnly ? "아직 받은 메시지가 없습니다." : "첫 메시지를 보내세요."}</p>}
          {current.data.messages.map(message => <article key={message.id} className={message.mine ? styles.mine : styles.theirs}>
            <small>{message.mine ? "나" : message.sender_name} · <time dateTime={message.created_at}>{messageClock.format(new Date(message.created_at))}</time></small>
            <p>{message.body}</p></article>)}
          <div ref={lastLine} className={styles.tail} aria-hidden />
        </div>
      </>}
    {readError && <p role="alert">읽음 상태를 저장하지 못했습니다. <button type="button" onClick={() => setReadRetry(readRetry + 1)}>다시 시도</button></p>}
    {readOnly ? <p role="status">이 대화방에서는 메시지를 읽을 수만 있어요. 새 대화에서 보낼 수 있는 상대를 확인해 주세요.</p> :
    <form className={styles.composer} onSubmit={event => { event.preventDefault(); submit(); }}>
      <textarea aria-label="메시지 내용" placeholder="메시지 입력" maxLength={2000} rows={2} disabled={send.isPending}
        value={draft?.text ?? ""} onChange={event => { setSendError(""); onDraft({ text: event.target.value, clientId: createRandomUuid() }); }}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) { event.preventDefault(); submit(); }
        }} />
      <button type="submit" className={styles.primary} disabled={!draft?.text.trim() || send.isPending || !current.isSuccess}>
        {send.isPending ? "보내는 중…" : sendError ? "다시 보내기" : "보내기"}</button>
    </form>}
    {!readOnly && sendError && <p role="alert">{sendError}</p>}
  </section>;
}
