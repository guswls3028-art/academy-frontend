import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SlidersHorizontal } from "lucide-react";
import { getApiErrorMessage } from "@/shared/api/errorMessage";
import { getStudentPolicy, saveStudentPolicy, roleLabel, type StudentPolicyInput } from "./api";
import styles from "./StudentMessageSettings.module.css";

export default function StudentMessageSettings({ userId }: { userId: number }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={styles.trigger} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <SlidersHorizontal size={16} aria-hidden />학생 메시지 설정
    </button>
    {open && <PolicyDialog userId={userId} onDismiss={() => setOpen(false)} />}
  </>;
}

function PolicyDialog({ userId, onDismiss }: { userId: number; onDismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cache = useQueryClient();
  const queryKey = ["jsw-review-chat", userId, "settings"] as const;
  const settings = useQuery({
    queryKey, queryFn: getStudentPolicy, retry: false, gcTime: 0,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const [draft, setDraft] = useState<StudentPolicyInput | null>(null);
  const save = useMutation({
    mutationFn: saveStudentPolicy, retry: false,
    onSuccess: data => {
      cache.setQueryData(queryKey, data);
      setDraft(null);
    },
  });

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  const current = settings.data;
  const value = draft ?? current;
  const conflict = (save.error as { response?: { status?: number } } | null)?.response?.status === 409;
  const locked = save.isPending || settings.isFetching || conflict;
  const dirty = draft && current && (draft.allow_group_messages !== current.allow_group_messages ||
    draft.additional_member_ids.length !== current.additional_member_ids.length ||
    draft.additional_member_ids.some(id => !current.additional_member_ids.includes(id)));
  function update(patch: Partial<StudentPolicyInput>) {
    if (!value || locked) return;
    save.reset();
    setDraft({
      version: value.version, additional_member_ids: value.additional_member_ids,
      allow_group_messages: value.allow_group_messages, ...patch,
    });
  }
  function refresh() {
    setDraft(null);
    save.reset();
    void settings.refetch();
  }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="student-message-title"
    onCancel={event => { event.preventDefault(); if (!save.isPending) onDismiss(); }}>
    <header className={styles.header}>
      <h2 id="student-message-title">학생 메시지 설정</h2>
      <p>정성원영어의 모든 학생에게 적용됩니다.</p>
    </header>
    <div className={styles.body}>
      {settings.isFetching ? <p role="status">설정을 불러오는 중입니다.</p> :
        settings.isError || !current || !value ? <p role="alert">설정을 불러오지 못했습니다. <button type="button" onClick={refresh}>다시 시도</button></p> :
        <>
          <fieldset disabled={locked} className={styles.choices}>
            <legend>학생이 1:1 메시지를 보낼 수 있는 사람</legend>
            <div className={styles.owner}><strong>정성원 선생님</strong><small>항상 허용</small></div>
            {current.staff.map(person => <label key={person.member_id} className={styles.person}>
              <input type="checkbox" checked={value.additional_member_ids.includes(person.member_id)}
                onChange={event => update({ additional_member_ids: event.currentTarget.checked
                  ? [...value.additional_member_ids, person.member_id]
                  : value.additional_member_ids.filter(id => id !== person.member_id) })} />
              <span>{person.name}</span><small>{roleLabel(person.role)}</small>
            </label>)}
            {!current.staff.length && <p>추가로 선택할 수 있는 직원이 없습니다.</p>}
          </fieldset>
          <div className={styles.group}>
            <label><strong>반 단체방에서 학생 발신 허용</strong>
              <input type="checkbox" role="switch" checked={value.allow_group_messages} disabled={locked}
                aria-describedby="group-posting-note" onChange={event => update({ allow_group_messages: event.currentTarget.checked })} />
            </label>
            <p id="group-posting-note">{value.allow_group_messages
              ? "학생이 보낸 글을 같은 반 학생과 교직원이 볼 수 있습니다."
              : "학생은 단체방에서 메시지를 읽을 수만 있습니다."}</p>
          </div>
        </>}
    </div>
    {save.isError && <p className={styles.error} role="alert">{conflict
      ? "다른 곳에서 설정을 변경했습니다. 최신 설정에서 다시 선택해 주세요."
      : getApiErrorMessage(save.error, "저장하지 못했습니다. 다시 시도해 주세요.")}
      <button type="button" onClick={refresh}>최신 설정 불러오기</button>
    </p>}
    {save.isSuccess && <p className={styles.saved} role="status">학생 메시지 설정을 저장했습니다.</p>}
    <footer className={styles.footer}>
      <button type="button" onClick={onDismiss} disabled={save.isPending}>{dirty ? "취소" : "닫기"}</button>
      <button type="button" className={styles.submit} disabled={!dirty || locked || settings.isError}
        onClick={() => draft && save.mutate(draft)}>{save.isPending ? "저장 중…" : "설정 저장"}</button>
    </footer>
  </dialog>;
}
