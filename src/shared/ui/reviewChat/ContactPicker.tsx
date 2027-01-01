import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getApiErrorMessage } from "@/shared/api/errorMessage";
import { contactsKey, listContacts, openDirect, roleLabel, type Contact, type Room } from "./api";
import styles from "./ReviewChat.module.css";

export default function ContactPicker({ userId, staff, rooms, studentPolicy, onOpen, onCancel }: {
  userId: number; staff: boolean; studentPolicy: boolean; rooms: Room[]; onOpen: (rooms: Room[]) => void; onCancel: () => void;
}) {
  const [audience, setAudience] = useState(staff ? "student" : "staff");
  const [query, setQuery] = useState("");
  const [lecture, setLecture] = useState("");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Contact[]>([]);
  const contacts = useQuery({
    queryKey: contactsKey(userId, audience, query.trim(), lecture, offset),
    queryFn: () => listContacts(audience, query.trim(), lecture, offset),
    refetchInterval: studentPolicy ? 8000 : false,
  });
  const create = useMutation({
    mutationFn: openDirect, onSuccess: onOpen,
    onError: () => { if (studentPolicy) void contacts.refetch(); },
  });
  // Older servers returned unfiltered staff. Only use additional recipients
  // explicitly authorized for this student by the chat service.
  const entries = contacts.data?.contacts ?? [];
  const permitted = entries.filter(person => person.can_send === true);
  const owners = entries.filter(person => person.role === "owner" && person.can_send === undefined);
  const people = permitted.length ? permitted : owners.length === 1 && !contacts.data?.has_more ? owners : [];
  const paged = offset > 0 || Boolean(contacts.data?.has_more);
  const onlyOwner = people.length === 1 && people[0].role === "owner" && !paged;
  const lectures = rooms.filter(room => room.kind === "lecture" && room.lecture_id != null);
  function select(person: Contact) {
    setSelected(previous => previous.some(item => item.member_id === person.member_id)
      ? previous.filter(item => item.member_id !== person.member_id) : staff ? [...previous, person] : [person]);
  }
  if (studentPolicy) return <section className={styles.picker} aria-label="새 대화">
    <div className={styles.bar}><h3>새 대화</h3><button type="button" onClick={onCancel} disabled={create.isPending}>닫기</button></div>
    {contacts.isSuccess && people.length > 0 && <p>{onlyOwner
      ? "정성원 선생님께만 메시지를 보낼 수 있어요." : "개인 메시지를 보낼 상대를 선택하세요."}</p>}
    {contacts.isPending ? <p role="status">대화 상대를 확인하고 있습니다.</p> :
      contacts.isError || !people.length ? <p role="alert">선생님 계정을 확인하지 못했습니다. <button type="button" onClick={() => {
        if (offset) setOffset(0); else void contacts.refetch();
      }}>다시 시도</button></p> :
        <div className={styles.recipients}>{people.map(person => <button key={person.member_id} type="button"
          className={onlyOwner ? styles.primary : undefined} disabled={create.isPending}
          onClick={() => create.mutate([person.member_id])}>
          {person.role === "owner" ? "정성원 선생님과 대화 시작" : person.name + " · " + roleLabel(person.role) + " 대화 시작"}
        </button>)}</div>}
    {paged && permitted.length > 0 && <div className={styles.bar}>
      <button type="button" disabled={offset === 0} onClick={() => setOffset(offset - 50)}>이전 연락처</button>
      <button type="button" disabled={!contacts.data?.has_more} onClick={() => setOffset(offset + 50)}>다음 연락처</button></div>}
    {create.isError && <p role="alert">{getApiErrorMessage(create.error, "대화방을 열지 못했습니다.")}</p>}
  </section>;
  return <section className={styles.picker} aria-label="새 대화">
    <div className={styles.bar}><h3>새 대화</h3><button type="button" onClick={onCancel} disabled={create.isPending}>닫기</button></div>
    {staff && <div className={styles.filters}>{[["student", "학생"], ["parent", "학부모"], ["staff", "교직원"]].map(([key, label]) =>
      <button key={key} type="button" disabled={create.isPending} aria-pressed={audience === key} onClick={() => {
        if (audience === key) return;
        setAudience(key); setLecture(""); setQuery(""); setOffset(0); setSelected([]); create.reset();
      }}>{label}</button>)}</div>}
    {staff && (audience === "student" || audience === "parent") && lectures.length > 0 && <label>반 선택<select value={lecture} onChange={event => { setLecture(event.target.value); setOffset(0); }}>
      <option value="">전체 반</option>{lectures.map(room => <option key={room.id} value={room.lecture_id ?? ""}>{room.title}</option>)}</select></label>}
    <label>이름 검색<input type="search" value={query} onChange={event => { setQuery(event.target.value); setOffset(0); }} /></label>
    {staff && selected.length > 0 && <section className={styles.chosen} aria-label="선택한 대화 상대">
      <div className={styles.bar}>
        <strong aria-live="polite">선택 {selected.length}명 / 50명</strong>
        <button type="button" disabled={create.isPending} onClick={() => setSelected([])}>전체 해제</button>
      </div>
      <div>{selected.map(person =>
        <button type="button" key={person.member_id} disabled={create.isPending}
          aria-label={person.name + " 선택 해제"} onClick={() => select(person)}>
          {person.name} <span aria-hidden="true">×</span>
        </button>)}</div>
      {selected.length > 1 && <small>각각의 대화방을 만들고 첫 번째 대화방을 엽니다.</small>}
    </section>}
    {contacts.isPending && <p role="status">연락처를 불러오는 중입니다.</p>}
    {contacts.isError && <p role="alert">연락처를 불러오지 못했습니다. <button type="button" onClick={() => void contacts.refetch()}>다시 시도</button></p>}
    {contacts.isSuccess && <div className={styles.contacts}>
      {contacts.data.contacts.length === 0 && <p>조건에 맞는 대화 상대가 없습니다.</p>}
      {contacts.data.contacts.map(person => <label key={person.member_id}><input type={staff ? "checkbox" : "radio"} name="chat-contact"
        checked={selected.some(item => item.member_id === person.member_id)} onChange={() => select(person)}
        disabled={create.isPending || (selected.length >= 50 && !selected.some(item => item.member_id === person.member_id))} />
        {person.name}<small>{roleLabel(person.role)}</small></label>)}
    </div>}
    {(offset > 0 || contacts.data?.has_more) && <div className={styles.bar}>
      <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>이전 연락처</button>
      <button type="button" disabled={!contacts.data?.has_more} onClick={() => setOffset(offset + 50)}>다음 연락처</button></div>}
    {create.isError && <p role="alert">{getApiErrorMessage(create.error, "대화방을 열지 못했습니다.")}</p>}
    <button type="button" className={styles.primary} disabled={!selected.length || create.isPending}
      onClick={() => create.mutate(selected.map(person => person.member_id))}>{create.isPending ? "여는 중…" : selected.length > 1 ? selected.length + "명과 각각 대화 시작" : "1:1 대화 시작"}</button>
  </section>;
}
