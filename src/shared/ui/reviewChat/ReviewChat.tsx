import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { listRooms, roomLabel, roomsKey, type Room } from "./api";
import ContactPicker from "./ContactPicker";
import RoomConversation, { type Draft } from "./RoomConversation";
import styles from "./ReviewChat.module.css";

export default function ReviewChat({ userId, staff, ownerOnly = false, settingsAction }: {
  userId: number; staff: boolean; ownerOnly?: boolean; settingsAction?: ReactNode;
}) {
  const cache = useQueryClient();
  const [params, setParams] = useSearchParams();
  const selected = params.get("room");
  const [picking, setPicking] = useState(false);
  const [filter, setFilter] = useState("all");
  const [drafts, setDrafts] = useState<Record<string, Draft | undefined>>({});
  const [created, setCreated] = useState(0);
  const query = useQuery({ queryKey: roomsKey(userId), queryFn: listRooms, refetchInterval: 8000 });
  const rooms = query.data ?? [];
  const active = rooms.find(room => room.id === selected);
  const readOnly = active && (active.can_send === false || (ownerOnly &&
    (active.kind === "direct" ? active.peer_role !== "owner"
      : !["lecture", "section"].includes(active.kind) || active.can_send !== true)));
  const shown = rooms.filter(room => {
    if (filter === "all") return true;
    if (room.kind !== "direct") return filter === (room.kind === "staff" ? "staff" : "student");
    const peer = room.peer_role;
    return filter === (peer === "student" || peer === "parent" ? peer : "staff");
  });
  function choose(id: string | null) {
    setPicking(false);
    setParams(previous => { const next = new URLSearchParams(previous); if (id) next.set("room", id); else next.delete("room"); return next; });
  }
  function opened(newRooms: Room[]) {
    if (!newRooms.length) return;
    cache.setQueryData<Room[]>(roomsKey(userId), previous => [...newRooms, ...(previous ?? []).filter(room => !newRooms.some(added => added.id === room.id))]);
    setFilter("all"); setCreated(newRooms.length); choose(newRooms[0].id);
    void cache.invalidateQueries({ queryKey: roomsKey(userId) });
  }
  return <div className={styles.shell} data-detail={Boolean(selected) || picking}>
    <section className={styles.list} aria-label="대화 목록">
      <div className={styles.bar}><h2>대화방</h2><button type="button" className={styles.primary} onClick={() => { setPicking(true); setCreated(0); }}>새 대화</button></div>
      {staff && <div className={styles.filters} role="group" aria-label="대화방 분류">{[["all", "전체"], ["student", "학생"], ["parent", "학부모"], ["staff", "교직원"]].map(([key, label]) =>
        <button key={key} type="button" aria-pressed={filter === key} onClick={() => {
          if (key === filter) return;
          setFilter(key);
          if (selected && !picking) choose(null);
        }}>{label}</button>)}</div>}
      {settingsAction}
      {query.isPending ? <p role="status">대화방을 불러오는 중입니다.</p> : query.isError ? <p role="alert">대화방을 불러오지 못했습니다. <button type="button" onClick={() => void query.refetch()}>다시 시도</button></p> :
        shown.length ? <ul>{shown.map(room => <li key={room.id}><button className={styles.room} type="button" aria-current={room.id === selected && !picking ? "true" : undefined} onClick={() => { setCreated(0); choose(room.id); }}>
          <span className={styles.roomTitle}>{room.title}</span>
          {room.unread_count > 0 && <span className={styles.unread} aria-label={"안 읽은 메시지 " + room.unread_count + "개"}>{room.unread_count}</span>}
          <small>{roomLabel(room)}</small><span className={styles.last}>{room.last_message?.body ?? "아직 메시지가 없습니다."}</span>
        </button></li>)}</ul> : <p>표시할 대화방이 없습니다.</p>}
    </section>
    <div className={styles.detail}>
      {created > 1 && <p role="status">{created}명의 개인 대화방을 열었습니다.</p>}
      {picking ? <ContactPicker ownerOnly={ownerOnly} userId={userId} staff={staff} rooms={rooms} onOpen={opened} onCancel={() => setPicking(false)} /> :
        active && query.isSuccess ? <RoomConversation key={active.id} userId={userId} room={active} draft={drafts[active.id]}
          readOnly={Boolean(readOnly)}
          onDraft={value => setDrafts(previous => ({ ...previous, [active.id]: value }))}
          onSent={clientId => setDrafts(previous => previous[active.id]?.clientId === clientId
            ? { ...previous, [active.id]: undefined } : previous)}
          onBack={() => choose(null)} /> :
        selected ? <p role="status">{query.isPending ? "대화방을 확인하고 있습니다." : "이 대화방을 확인할 수 없습니다."} <button type="button" onClick={() => choose(null)}>목록으로</button></p> :
        <p className={styles.placeholder}>목록에서 대화방을 선택하세요.</p>}
    </div>
  </div>;
}
