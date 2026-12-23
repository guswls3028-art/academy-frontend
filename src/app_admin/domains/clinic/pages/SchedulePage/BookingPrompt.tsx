import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import api from "@/shared/api/axios";
import { getApiErrorMessage } from "@/shared/api/errorMessage";
import { AdminModal, ModalHeader } from "@/shared/ui/modal";
import { Button } from "@/shared/ui/ds";
import { clinicQueryKeys } from "../../queryKeys";
import styles from "./BookingPrompt.module.css";

type Row = { id: number; student_id: number; name: string; lecture: string; requested: boolean; version: string };
type Result = { applied: number; unchanged: number; skipped: number };
type Props = { id: number; label: string };

export function BookingPrompt(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <Button size="sm" intent="secondary" onClick={() => setOpen(true)}>미예약 안내</Button>
    {open && <ChooseStudents {...props} onClose={() => setOpen(false)} />}
  </>;
}

function ChooseStudents({ id, label, onClose }: Props & { onClose: () => void }) {
  const path = `/clinic/sessions/${id}/booking-prompt/`;
  const [showCurrent, setShowCurrent] = useState(false);
  const [selected, setSelected] = useState<Record<number, string>>({});
  const [filter, setFilter] = useState("");
  const preview = useQuery({
    queryKey: clinicQueryKeys.bookingPrompt(id),
    queryFn: async ({ signal }) => (await api.get<{ items: Row[] }>(path, { signal })).data.items,
    retry: false, gcTime: 0, refetchOnWindowFocus: false,
  });
  const update = useMutation({
    mutationFn: async (items: Row[]) => (await api.put<Result>(path, {
      active: !showCurrent, selections: items.map(({ id, version }) => ({ id, version })),
    })).data,
    onSuccess: async () => { setSelected({}); await preview.refetch(); },
  });
  const rows = (preview.data ?? []).filter(row => row.requested === showCurrent);
  const visible = rows.filter(row => [row.name, row.lecture].some(value => value.includes(filter.trim())));
  const picked = rows.filter(row => selected[row.id] === row.version);
  const busy = preview.isFetching || update.isPending;
  const people = new Set(picked.map(item => item.student_id)).size;
  const current = picked.length === Object.keys(selected).length;
  const action = showCurrent ? "안내 거두기" : "학생 홈에 안내";
  return (
    <AdminModal open onClose={() => { if (!update.isPending) onClose(); }} size="md">
      <ModalHeader title="클리닉 미예약 안내" description={label} />
      <div className={styles.body}>
        <p>보충 대상 중 예약 신청이 없고 신청 가능한 학생만 표시합니다. 학생 홈에 일정 확인을 요청합니다. 좌석은 예약되지 않습니다.</p>
        <div className={styles.toolbar}>
          {[false, true].map(value => <Button key={String(value)} size="sm" disabled={busy}
            intent={showCurrent === value ? "primary" : "secondary"} aria-pressed={showCurrent === value}
            onClick={() => { setShowCurrent(value); setFilter(""); setSelected({}); update.reset(); }}>
            {value ? "안내 중" : "미예약"}
          </Button>)}
          <Button size="sm" intent="ghost" disabled={busy} onClick={() => { setSelected({}); void preview.refetch(); }}>새로고침</Button>
        </div>
        {preview.isError ? <p role="alert">{getApiErrorMessage(preview.error, "명단을 불러오지 못했습니다. 새로고침해 주세요.")}</p>
          : preview.isPending ? <p role="status">예약과 수강 상태를 확인하고 있습니다.</p> : <>
            <input type="search" placeholder="이름 또는 강의 검색" aria-label="이름 또는 강의 검색"
              value={filter} onChange={event => setFilter(event.target.value)} />
            {visible.length > 0 && <div className={styles.toolbar}>
              <Button size="sm" intent="secondary" disabled={busy || visible.length > 500}
                onClick={() => setSelected(Object.fromEntries(visible.map(row => [row.id, row.version])))}>
                검색 결과 {visible.length}건만 선택
              </Button>
              <Button size="sm" intent="ghost" disabled={busy} onClick={() => setSelected({})}>선택 해제</Button>
            </div>}
            <div className={styles.list}>
              {visible.map(row => <label key={row.id}>
                <input type="checkbox" disabled={busy} checked={selected[row.id] === row.version}
                  onChange={event => {
                    const next = { ...selected };
                    if (event.target.checked) next[row.id] = row.version;
                    else delete next[row.id];
                    setSelected(next);
                  }} />
                <strong>{row.name}</strong><span>{row.lecture} · 대상 {row.id}</span>
              </label>)}
              {!visible.length && <p>{filter.trim() ? "검색 결과가 없습니다." : showCurrent ? "표시 중인 안내가 없습니다." :
                "접수 기간과 잔여석 조건에 맞는 미예약 대상이 없습니다."}</p>}
            </div>
            {!current && <p role="alert">대상이 변경됐습니다. 선택을 해제하고 다시 확인해 주세요.</p>}
            {(picked.length > 500 || visible.length > 500) && <p>검색을 이용해 한 번에 500건까지 선택해 주세요.</p>}
            {filter && picked.length > 0 && <p>검색에서 보이지 않는 선택도 포함합니다. 검색 결과만 선택하려면 위 버튼을 눌러 주세요.</p>}
          </>}
        {update.isError && <p role="alert">{getApiErrorMessage(update.error, "처리 결과를 확인하지 못했습니다. 새로고침 후 다시 시도해 주세요.")}</p>}
        {update.data && <p role="status">반영 {update.data.applied}건 · 동일 {update.data.unchanged}건 · 예약 또는 상태 변경으로 제외 {update.data.skipped}건</p>}
        <div className={styles.toolbar}>
          <Button size="sm" intent="secondary" disabled={update.isPending} onClick={onClose}>닫기</Button>
          <Button size="sm" intent="primary" disabled={busy || preview.isError || !current || !picked.length || picked.length > 500}
            onClick={() => update.mutate(picked)}>{people}명 · {picked.length}건 {action}</Button>
        </div>
      </div>
    </AdminModal>
  );
}
