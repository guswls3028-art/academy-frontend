import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { useConfirm } from "@/shared/ui/confirm";
import { Button } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import { AdminModal, ModalBody, ModalFooter, ModalHeader, MODAL_WIDTH } from "@/shared/ui/modal";
import { extractApiError } from "@/shared/utils/extractApiError";
import { fetchExamOnlineAccess, saveExamOnlineAccess, type ExamAccessRow } from "../../api/examOnlineAccess";
import { adminExamsQueryKeys } from "../../queryKeys";
import styles from "./ExamOnlineAccess.module.css";

type Draft = Map<number, ExamAccessRow>;
const method = (online: boolean) => online ? "온라인 허용" : "현장만";
const description = (row: ExamAccessRow) => [
  row.school,
  row.grade ? `${row.grade}학년` : "",
  `${row.next_attempt}차`,
].filter(Boolean).join(" · ");

export default function ExamOnlineAccess({ examId, disabled }: { examId: number; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" size="sm" intent="secondary" disabled={disabled} onClick={() => setOpen(true)}>
      온라인 응시 설정
    </Button>
    {open && <AccessModal examId={examId} close={() => setOpen(false)} />}
  </>;
}

function AccessModal({ examId, close }: { examId: number; close: () => void }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const key = adminExamsQueryKeys.examOnlineAccess(examId);
  const roster = useQuery({
    queryKey: key, queryFn: () => fetchExamOnlineAccess(examId),
    gcTime: 0, staleTime: Infinity, retry: false,
  });
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<Draft>(new Map());
  const [showChanges, setShowChanges] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false);
  const rows = useMemo(() => roster.data ?? [], [roster.data]);
  const query = search.trim().toLocaleLowerCase();
  const filtered = rows.filter(row => showChanges ? draft.has(row.student_id)
    : !query || [row.student_name, row.school, String(row.grade ?? "")].some(text => text?.toLocaleLowerCase().includes(query)));
  const editable = filtered.filter(row => row.can_change);
  const allowed = (row: ExamAccessRow) => draft.get(row.student_id)?.online_allowed ?? row.online_allowed;
  const onlineCount = rows.filter(row => row.can_change && allowed(row)).length;
  const totalEditable = rows.filter(row => row.can_change).length;
  const busy = saving || roster.isFetching;
  const setAccess = (targets: ExamAccessRow[], online: boolean) => {
    setDraft(previous => {
      const next = new Map(previous);
      for (const row of targets) {
        if (!row.can_change) continue;
        if (online === row.online_allowed) next.delete(row.student_id);
        else next.set(row.student_id, { ...row, online_allowed: online });
      }
      return next;
    });
    if (!conflict) setNotice("");
  };
  const dismiss = async () => {
    if (saving) return;
    if (!draft.size || await confirm({
      title: "응시 설정을 닫을까요?", message: `저장하지 않은 ${draft.size}명의 변경이 사라집니다.`,
      confirmText: "변경 취소", danger: true,
    })) close();
  };
  const reload = async () => {
    const latest = await roster.refetch();
    if (!latest.isSuccess || !latest.data) return;
    const retained = new Map<number, ExamAccessRow>();
    for (const row of latest.data) {
      const prior = draft.get(row.student_id);
      if (prior && row.can_change && row.version === prior.version && row.enrollment_id === prior.enrollment_id) {
        retained.set(row.student_id, prior);
      }
    }
    const removed = draft.size - retained.size;
    setDraft(retained);
    setNotice(removed ? `응시 상태나 대상이 바뀐 ${removed}명은 최신 설정을 유지했습니다. 명단을 다시 확인하세요.` : "");
    setConflict(false);
    setShowChanges(false);
    setSearch("");
  };
  const save = async () => {
    if (!draft.size || conflict || busy || roster.isError) return;
    if (!showChanges) { setShowChanges(true); return; }
    setSaving(true);
    try {
      const data = await saveExamOnlineAccess(examId, Array.from(draft.values(), row => ({
        enrollment_id: row.enrollment_id, online_allowed: row.online_allowed, expected_version: row.version,
      })));
      qc.setQueryData(key, data);
      feedback.success(`${draft.size}명의 다음 응시 설정을 저장했습니다.`);
      close();
    } catch (error) {
      const stale = isAxiosError(error) && [404, 409].includes(error.response?.status ?? 0);
      setConflict(stale);
      setNotice(stale ? "명단이나 응시 상태가 바뀌어 저장하지 않았습니다. 바뀐 학생의 설정은 다시 선택해 주세요."
        : extractApiError(error, "저장 결과를 확인하지 못했습니다. 최신 명단을 확인하거나 다시 시도해 주세요."));
    } finally {
      setSaving(false);
    }
  };
  return (
    <AdminModal open type="action" width={MODAL_WIDTH.default} onClose={() => void dismiss()} closeDisabled={saving} trapFocus>
      <ModalHeader type="action" title="온라인 응시 설정" description="이 시험을 함께 쓰는 모든 차시에서 학생별로 다음 한 번에 적용합니다. 재배정해도 유지되며 마감과 재시험 횟수는 그대로입니다." />
      <ModalBody>
        <div className={styles.body}>
          {roster.isLoading && <p role="status">응시 명단을 불러오는 중…</p>}
          {roster.isError && <p role="alert">{extractApiError(roster.error, "응시 명단을 불러오지 못했습니다.")}</p>}
          {notice && <p role="alert">{notice}</p>}
          {(notice || roster.isError) && <Button type="button" intent="secondary" disabled={busy} onClick={() => void reload()}>최신 명단 불러오기</Button>}
          {roster.isSuccess && <>
            <p className={styles.summary} aria-live="polite">
              <b>온라인 허용 {onlineCount}명</b> · 현장만 {totalEditable - onlineCount}명 · 변경 불가 {rows.length - totalEditable}명
            </p>
            {showChanges ? (
              <p>아래 {draft.size}명의 설정만 바뀝니다. 온라인을 허용해도 현장 답안은 제출할 수 있습니다.</p>
            ) : <>
              <input className="ds-input w-full" type="search" aria-label="응시 대상 검색" placeholder="학생 이름, 학교, 학년 검색"
                value={search} onChange={event => setSearch(event.target.value)} />
              <div className={styles.controls}>
                <span>{query ? "검색 결과" : "전체"} 중 {editable.length}명</span>
                {[false, true].map(online => <Button key={String(online)} type="button" size="sm" intent="secondary"
                  disabled={busy || conflict || !editable.length} onClick={() => setAccess(editable, online)}>
                  {method(online)} 일괄 적용
                </Button>)}
              </div>
            </>}
            <ul className={styles.list} aria-label={showChanges ? "응시 방법 변경 확인" : "응시 방법 명단"}>
              {filtered.map(row => (
                <li key={row.student_id} className={styles.row} data-changed={draft.has(row.student_id)}>
                  <div className={styles.name}>
                    <strong>{row.student_name}</strong>
                    <span>{description(row)}</span>
                  </div>
                  {!row.can_change ? <span className={styles.reason}>{row.reason || "변경 불가"}</span> :
                    showChanges ? <b>{method(row.online_allowed)} → {method(allowed(row))}</b> :
                    <label className={styles.toggle}>
                      <input type="checkbox" checked={allowed(row)} disabled={busy || conflict}
                        aria-label={`${row.student_name} ${description(row)} 온라인 응시 허용`}
                        onChange={event => setAccess([row], event.target.checked)} />
                      {method(allowed(row))}
                    </label>}
                </li>
              ))}
            </ul>
            {!filtered.length && <p>{rows.length ? "검색 결과가 없습니다." : "배정된 응시 대상이 없습니다."}</p>}
          </>}
        </div>
      </ModalBody>
      <ModalFooter
        left={<Button type="button" intent="secondary" disabled={saving}
          onClick={() => showChanges ? setShowChanges(false) : void dismiss()}>{showChanges ? "다시 편집" : "닫기"}</Button>}
        right={<Button type="button" intent="primary" disabled={busy || conflict || !roster.isSuccess || !draft.size}
          onClick={() => void save()}>{saving ? "저장 중…" : `${draft.size}명 ${showChanges ? "변경 저장" : "변경 확인"}`}</Button>}
      />
    </AdminModal>
  );
}
