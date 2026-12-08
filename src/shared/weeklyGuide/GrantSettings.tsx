import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/shared/ui/ds";
import { extractApiError } from "@/shared/utils/extractApiError";
import type { GuideApi } from "./api";
import { weeklyGuideQueryKeys } from "./queryKeys";
import styles from "./WeeklyGuide.module.css";

export default function GrantSettings({ api, queryKey }: { api: GuideApi; queryKey: string[] }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const key = weeklyGuideQueryKeys.grants(queryKey);
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => api.grants(signal), enabled: open, retry: false });
  async function change(id: number, enabled: boolean) {
    setBusy(true); setError("");
    try {
      const members = await api.setGrant(id, enabled);
      await client.cancelQueries({ queryKey: key, exact: true });
      client.setQueryData(key, members);
    }
    catch (cause) { setError(extractApiError(cause, "직원 권한을 저장하지 못했습니다.")); }
    finally { setBusy(false); }
  }
  return <details className={styles.section} onToggle={e => setOpen(e.currentTarget.open)}><summary>이 강의의 발송 담당자 관리</summary>
    <p>지정한 직원은 이 강의의 출결 안내와 학부모 주간 리포트를 운영할 수 있습니다.</p>
    {query.isLoading && <p>직원을 불러오고 있습니다.</p>}
    {query.isError && <Button onClick={() => void query.refetch()}>직원 목록 다시 조회</Button>}
    {query.data?.length === 0 && <p>지정할 직원이 없습니다.</p>}
    {query.data?.map(m => <label key={m.membership_id} className={styles.select}><input type="checkbox" disabled={busy} checked={m.granted} onChange={e => void change(m.membership_id, e.target.checked)} />{m.name}</label>)}
    {error && <p role="alert">{error}</p>}
  </details>;
}
