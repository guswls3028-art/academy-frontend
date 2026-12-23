import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/shared/api/axios";
import { resolveTenantCodeString } from "@/shared/tenant";
import { useConfirm } from "@/shared/ui/confirm";
import { Button } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import { AdminModal, ModalBody, ModalFooter, ModalHeader, MODAL_WIDTH } from "@/shared/ui/modal";
import { extractApiError } from "@/shared/utils/extractApiError";
import { adminCommunityQueryKeys } from "../queryKeys";

type Routes = {
  version: string; can_manage: boolean; my_pending: number; unassigned_pending: number;
  teachers: { id: number; name: string }[];
  lectures: { id: number; title: string; state: "assigned" | "inactive" | "unassigned"; teacher_id: number | null; teacher_name: string }[];
};
const path = "/community/admin/qna-assignments/";

export function QnaRouting({ viewer }: { viewer?: string | number }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" size="sm" intent="secondary" onClick={() => setOpen(true)}>강의별 담당</Button>
    {open && <RoutingModal viewer={viewer} close={() => setOpen(false)} />}
  </>;
}

function RoutingModal({ viewer, close }: { viewer?: string | number; close: () => void }) {
  const key = adminCommunityQueryKeys.questionRouting(resolveTenantCodeString(), viewer);
  const qc = useQueryClient();
  const [updates, setUpdates] = useState<Record<number, number | null>>({});
  const [filter, setFilter] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const confirm = useConfirm();
  const query = useQuery({
    queryKey: key, queryFn: async () => (await api.get<Routes>(path)).data,
    staleTime: Infinity, gcTime: 0, retry: false,
  });
  const data = query.data;
  const entries = Object.entries(updates);
  const dirty = entries.length > 0;
  const visible = data?.lectures.filter((l) =>
    [l.title, l.teacher_name].some((value) => value?.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase())));
  async function discard() {
    return !saving && (!dirty || await confirm({
      title: "담당 변경을 취소할까요?", message: "저장하지 않은 강의별 담당자 변경이 사라집니다.",
      confirmText: "변경 취소", danger: true,
    }));
  }
  const dismiss = async () => { if (await discard()) close(); };
  const save = async () => {
    if (saving || !data?.can_manage || !dirty) return;
    setSaving(true);
    setError("");
    try {
      const { data: saved } = await api.put<Routes>(path, {
        expected_version: data.version,
        items: entries.map(([id, teacher_id]) => ({ lecture_id: Number(id), teacher_id })),
      });
      qc.setQueryData(key, saved);
      setUpdates({});
      await Promise.all([
        qc.invalidateQueries({ queryKey: adminCommunityQueryKeys.questions }),
        qc.invalidateQueries({ queryKey: adminCommunityQueryKeys.postsRoot }),
      ]);
      feedback.success("강의별 질문 담당자를 저장했습니다.");
    } catch (caught) {
      setError(extractApiError(caught, "담당자 설정을 확인한 뒤 다시 시도하세요."));
    } finally {
      setSaving(false);
    }
  };
  return <AdminModal open type="action" width={MODAL_WIDTH.wide} trapFocus closeDisabled={saving} onClose={() => void dismiss()}>
    <ModalHeader type="action" title="강의별 질문 담당" description="학생이 강의를 선택한 질문에 적용합니다. 미지정 질문도 전체 목록에서 확인할 수 있습니다." />
    <ModalBody>
      <div className="qna-inbox__routing">
        {query.isLoading && <p role="status">강의와 담당자를 확인하고 있습니다.</p>}
        {data && !query.isError && <>
          <p>내 답변 대기 {data.my_pending}건 · 담당자 없는 대기 {data.unassigned_pending}건</p>
          <p>{data.can_manage ? "기존 미답변 질문도 새 담당자의 목록에 표시됩니다. 외부 메시지는 보내지 않습니다."
            : "원장과 관리자만 담당자를 변경할 수 있습니다."}</p>
          <input type="search" className="ds-input" placeholder="강의명 또는 현재 담당자" aria-label="강의와 담당자 검색"
            value={filter} onChange={(event) => setFilter(event.target.value)} />
          {visible?.map((lecture) => {
            const id = lecture.id;
            const changed = Object.prototype.hasOwnProperty.call(updates, id);
            const teacher = changed ? updates[id] : lecture.teacher_id;
            const inactive = lecture.state === "inactive" && !changed;
            return <label key={id} className="qna-inbox__route">
              <span>{lecture.title} · 강의 {id}{changed ? " (변경)" : ""}</span>
              {data.can_manage ? <select className="ds-input" disabled={saving || query.isFetching}
                value={inactive ? "inactive" : teacher ?? ""} onChange={(event) => {
                  const selected = Number(event.target.value) || null;
                  setUpdates((prev) => {
                    const next = { ...prev, [id]: selected };
                    if (selected === lecture.teacher_id && lecture.state !== "inactive") delete next[id];
                    return next;
                  });
                }}>
                <option value="">담당자 없음</option>
                {inactive && <option value="inactive" disabled>재지정 필요</option>}
                {data.teachers.map((person) => <option key={person.id} value={person.id}>
                  {person.name} · {person.id}
                </option>)}
              </select> : <span>{inactive ? "재지정 필요" : lecture.teacher_name || "담당자 없음"}</span>}
            </label>;
          })}
          {!visible?.length && <p>{filter ? "일치하는 강의가 없습니다." : "운영 중인 강의가 없습니다."}</p>}
        </>}
        {(query.isError || error) && <div role="alert">
          <p>{error || extractApiError(query.error, "강의별 담당자를 확인하지 못했습니다.")}</p>
          <Button type="button" size="sm" intent="secondary" onClick={async () => {
            if (await discard()) { setUpdates({}); setError(""); await query.refetch(); }
          }}>최신 설정 다시 불러오기</Button>
        </div>}
      </div>
    </ModalBody>
    <ModalFooter left={<Button type="button" intent="secondary" disabled={saving} onClick={() => void dismiss()}>닫기</Button>}
      right={data?.can_manage && <Button type="button" intent="primary" disabled={saving || !dirty || query.isFetching}
        onClick={() => void save()}>{entries.length}개 강의 저장</Button>} />
  </AdminModal>;
}
