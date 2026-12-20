import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getApiErrorMessage } from "@/shared/api/errorMessage";
import { listContacts, openDirect, roleLabel, type Room } from "./api";
import styles from "./ReviewChat.module.css";

export default function ContactPicker({ userId, staff, rooms, onOpen, onCancel }: {
  userId: number; staff: boolean; rooms: Room[]; onOpen: (rooms: Room[]) => void; onCancel: () => void;
}) {
  const [audience, setAudience] = useState(staff ? "student" : "staff");
  const [query, setQuery] = useState("");
  const [lecture, setLecture] = useState("");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<number[]>([]);
  const contacts = useQuery({
    queryKey: ["jsw-review-chat", userId, "contacts", audience, query.trim(), lecture, offset],
    queryFn: () => listContacts(audience, query.trim(), lecture, offset),
  });
  const create = useMutation({ mutationFn: openDirect, onSuccess: onOpen });
  const lectures = rooms.filter(room => room.kind === "lecture" && room.lecture_id != null);
  function select(id: number) {
    setSelected(previous => previous.includes(id) ? previous.filter(item => item !== id) : staff ? [...previous, id] : [id]);
  }
  return <section className={styles.picker} aria-label="새 대화">
    <div className={styles.bar}><h3>새 대화</h3><button type="button" onClick={onCancel} disabled={create.isPending}>닫기</button></div>
    {staff && <div className={styles.filters}>{[["student", "학생"], ["parent", "학부모"], ["staff", "교직원"]].map(([key, label]) =>
      <button key={key} type="button" aria-pressed={audience === key} onClick={() => { setAudience(key); setLecture(""); setOffset(0); setSelected([]); }}>{label}</button>)}</div>}
    {staff && (audience === "student" || audience === "parent") && lectures.length > 0 && <label>반 선택<select value={lecture} onChange={event => { setLecture(event.target.value); setOffset(0); }}>
      <option value="">전체 반</option>{lectures.map(room => <option key={room.id} value={room.lecture_id ?? ""}>{room.title}</option>)}</select></label>}
    <label>이름 검색<input type="search" value={query} onChange={event => { setQuery(event.target.value); setOffset(0); }} /></label>
    {contacts.isPending && <p role="status">연락처를 불러오는 중입니다.</p>}
    {contacts.isError && <p role="alert">연락처를 불러오지 못했습니다. <button type="button" onClick={() => void contacts.refetch()}>다시 시도</button></p>}
    {contacts.isSuccess && <div className={styles.contacts}>
      {contacts.data.contacts.length === 0 && <p>조건에 맞는 대화 상대가 없습니다.</p>}
      {contacts.data.contacts.map(person => <label key={person.member_id}><input type={staff ? "checkbox" : "radio"} name="chat-contact"
        checked={selected.includes(person.member_id)} onChange={() => select(person.member_id)} disabled={create.isPending || (!selected.includes(person.member_id) && selected.length >= 50)} />
        {person.name}<small>{roleLabel(person.role)}</small></label>)}
    </div>}
    {(offset > 0 || contacts.data?.has_more) && <div className={styles.bar}>
      <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>이전 연락처</button>
      <button type="button" disabled={!contacts.data?.has_more} onClick={() => setOffset(offset + 50)}>다음 연락처</button></div>}
    {create.isError && <p role="alert">{getApiErrorMessage(create.error, "대화방을 열지 못했습니다.")}</p>}
    <button type="button" className={styles.primary} disabled={!selected.length || create.isPending}
      onClick={() => create.mutate(selected)}>{create.isPending ? "여는 중…" : selected.length > 1 ? selected.length + "명과 각각 대화 시작" : "1:1 대화 시작"}</button>
  </section>;
}
