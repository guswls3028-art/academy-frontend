import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/shared/api/axios";
import { getApiErrorMessage } from "@/shared/api/errorMessage";
import { Button } from "@/shared/ui/ds";
import { adminVideoQueryKeys } from "@admin/domains/videos/queryKeys";
import styles from "./AttendanceDelivery.module.css";

type Student = {
  enrollment_id: number; student_id: number; student_name: string;
  attendance_status: string; override: "blocked" | "allow" | null;
  can_watch: boolean; started: boolean; requested: boolean; can_request: boolean;
};
type Delivery = {
  version: string; allowed_statuses: string[] | null;
  statuses: { value: string; label: string }[]; students: Student[];
};

function status(row: Student) {
  if (row.started) return "시청 시작";
  if (row.requested) return row.can_watch ? "안내 중" : "안내 보류";
  if (!row.can_watch) return "재생 불가";
  return row.can_request ? "미시청" : "계정 확인 필요";
}

export default function AttendanceDelivery({ videoId }: { videoId: number }) {
  const client = useQueryClient();
  const key = adminVideoQueryKeys.attendanceDelivery(videoId);
  const path = "/media/videos/" + videoId + "/";
  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: key,
    queryFn: async () => (await api.get<Delivery>(path + "attendance-delivery/")).data,
    retry: false, refetchOnWindowFocus: false, staleTime: 0,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [change, setChange] = useState<{ version: string; rule: string[] | null }>();
  const [cancel, setCancel] = useState(false);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<{ version: string; ids: number[] }>();
  const clear = () => { setSelected(undefined); setChange(undefined); setMessage(""); setError(""); };
  const reload = () => { clear(); void refetch(); };
  if (isError) return <div role="alert">배부 현황을 불러오지 못했습니다. 강의 상태와 권한을 확인하세요.
    <Button onClick={reload} disabled={isFetching}>다시 시도</Button></div>;
  if (!data) return <p role="status">출결과 재생 기록을 확인하고 있습니다.</p>;

  const rule = change ? change.rule : data.allowed_statuses;
  const stale = (!!change && change.version !== data.version) || (!!selected && selected.version !== data.version);
  const disabled = busy || isFetching || stale || !!error;
  const labels = new Map(data.statuses.map(({ value, label }) => [value, label]));
  const rows = data.students.filter((row) => row.student_name.includes(search.trim()));
  const available = (row: Student) => cancel ? row.requested : row.can_request;
  const ids = rows.filter(available).map((row) => row.enrollment_id);
  const chosen = new Set(selected?.ids ?? []);
  const pick = (next: number[]) => {
    setSelected({ version: data.version, ids: next });
    setMessage("");
  };

  const save = async (kind: "rule" | "request" | "cancel") => {
    if (disabled) return;
    setBusy(true);
    setMessage("");
    try {
      const version = { expected_version: data.version };
      const result = kind === "rule"
        ? await api.put<Delivery>(path + "attendance-delivery/", { ...version, allowed_statuses: rule })
        : await api.post<Delivery>(path + "watch-requests/", { ...version, action: kind, enrollment_ids: [...chosen] });
      client.setQueryData(key, result.data);
      clear();
      setMessage(kind === "rule" ? "배부 기준을 저장했습니다."
        : chosen.size + (kind === "request" ? "명의 영상 탭에 요청을 표시했습니다." : "명의 요청을 취소했습니다."));
      void client.invalidateQueries({ queryKey: adminVideoQueryKeys.permissionStats(videoId) });
      void client.invalidateQueries({ queryKey: adminVideoQueryKeys.statsForVideo(videoId) });
    } catch (e) {
      setError(getApiErrorMessage(e, "저장 결과를 확인하지 못했습니다. 최신 현황을 다시 확인하세요."));
    } finally { setBusy(false); }
  };

  return <section className={styles.wrap} aria-label="출결 배부">
    <header className={styles.row}>
      <strong>수강생 영상 배부</strong>
      <Button size="sm" intent="ghost" onClick={reload} disabled={busy || isFetching}>최신 현황으로 초기화</Button>
    </header>
    {(error || stale) && <p role="alert">{error || "현황이 변경됐습니다."} 최신 현황으로 초기화한 뒤 다시 선택하세요.</p>}
    {message && <p role="status">{message}</p>}
    <p>개별 허용과 차단이 우선합니다. 출결 정정은 다음 재생과 갱신에 반영됩니다. 발급된 재생 주소는 만료 전까지 유효할 수 있습니다.</p>
    <fieldset disabled={disabled} className={styles.row}>
      <legend>차시 출결 기준</legend>
      <label><input type="checkbox" checked={rule === null} onChange={() => {
        setChange({ version: data.version, rule: rule === null ? [] : null }); setSelected(undefined); setMessage("");
      }} /> 출결 제한 없음</label>
      {rule !== null && data.statuses.map(({ value, label }) => (
        <label key={value}><input type="checkbox" checked={rule.includes(value)}
          onChange={() => setChange({ version: data.version,
            rule: rule.includes(value) ? rule.filter((item) => item !== value) : [...rule, value] })} /> {label}</label>
      ))}
      {change && <>
        <Button size="sm" intent="primary" disabled={disabled || rule?.length === 0}
          onClick={() => void save("rule")}>배부 기준 저장</Button>
        <Button size="sm" intent="secondary" onClick={clear}>변경 취소</Button>
      </>}
    </fieldset>
    {change && <p role="status">{rule?.length === 0 ? "허용할 출결을 하나 이상 선택하세요. " : ""}저장 후 아래 현황이 바뀝니다.</p>}
    <strong>미시청 안내</strong>
    <p>학생 앱 영상 탭에 표시됩니다. 재생을 시작하면 사라지고 권한만 잃으면 보류됐다가 복구 시 다시 표시됩니다.</p>
    <div className={styles.row}>
      <input type="search" aria-label="배부 학생 검색" placeholder="학생 이름" value={search} disabled={busy}
        onChange={(e) => { setSearch(e.target.value); setSelected(undefined); }} />
      <label><input type="checkbox" checked={cancel} disabled={busy}
        onChange={() => { setCancel(!cancel); setSelected(undefined); }} /> 안내 취소 모드</label>
      <Button size="sm" intent="secondary" disabled={disabled || !!change || !ids.length}
        onClick={() => pick(ids.slice(0, 500))}>대상 {Math.min(500, ids.length)}명 선택</Button>
      <Button size="sm" intent="primary" disabled={disabled || !!change || !chosen.size}
        onClick={() => void save(cancel ? "cancel" : "request")}>{chosen.size}명 {cancel ? "요청 취소" : "시청 요청"}</Button>
    </div>
    {rows.length === 0 && <p>해당하는 수강생이 없습니다.</p>}
    <ul className={styles.list}>{rows.map((row) => (
      <li key={row.enrollment_id}>
        <label className={styles.person}>
          <input type="checkbox" checked={chosen.has(row.enrollment_id)}
            disabled={disabled || !!change || !available(row) || (chosen.size >= 500 && !chosen.has(row.enrollment_id))}
            onChange={() => { if (chosen.has(row.enrollment_id)) chosen.delete(row.enrollment_id);
              else chosen.add(row.enrollment_id); pick([...chosen]); }} />
          <span>{row.student_name} · #{row.student_id}</span>
          <span>{labels.get(row.attendance_status) ?? row.attendance_status}</span>
          <span>{row.override === "allow" ? "개별 허용" : row.override ? "개별 차단" : "출결 기준"}</span>
          <strong>{status(row)}</strong>
        </label>
      </li>
    ))}</ul>
  </section>;
}
