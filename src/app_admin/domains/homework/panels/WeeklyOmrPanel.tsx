import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/shared/api/axios";
import type { WeeklyOmrStaffState } from "@/shared/api/contracts/weeklyOmr";
import { Button } from "@/shared/ui/ds";
import WeeklyOmrPhoto from "@/shared/ui/assessment/WeeklyOmrPhoto";
import styles from "@/shared/ui/assessment/WeeklyOmr.module.css";
import { extractApiError } from "@/shared/utils/extractApiError";
import { downloadWeeklyOmrReport } from "./downloadWeeklyOmrReport";

type StaffDay = NonNullable<WeeklyOmrStaffState["day"]>;
type StaffRow = WeeklyOmrStaffState["rows"][number];

function Settings({ day, save, pending }: {
  day: StaffDay | null; save: (values: Record<string, unknown>) => void; pending: boolean;
}) {
  return <form className={styles.day} onSubmit={(event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    save({
      week: Number(data.get("week")), day: Number(data.get("day")), first_number: Number(data.get("first_number")),
      threshold: Number(data.get("threshold")), online: data.has("online"), revision: day?.revision ?? null,
      answer_key: String(data.get("answer_key") ?? "").replace(/\s/g, ""),
    });
  }}>
    <div className={styles.fields}>
      <label>주차<input name="week" type="number" defaultValue={day?.week ?? 1} min="1" max="52" required /></label>
      <label>Day<input name="day" type="number" defaultValue={day?.day ?? 1} min="1" max="7" required /></label>
      <label>시작 문항 번호<input name="first_number" type="number" defaultValue={day?.first_number ?? 1} min="1" max="9900" required /></label>
      <label>Day 달성 기준 (%)<input name="threshold" type="number" defaultValue={day?.threshold ?? 80} min="0" max="100" required /></label>
    </div>
    <label>문항 순서대로 정답 입력 <input className={styles.key} name="answer_key" aria-label="OMR 정답" defaultValue={day?.answer_key ?? ""} placeholder="예: 1 3 2 5 4" pattern="[1-5 ]+" required /></label>
    <label><input name="online" type="checkbox" defaultChecked={day?.online ?? true} /> 온라인 OMR 제출 허용</label>
    <div><Button type="submit" intent="primary" disabled={pending}>{day ? "정답 저장·재채점" : "Day OMR 등록"}</Button></div>
  </form>;
}

function PhotoReview({ day, row, confirm, pending }: {
  day: StaffDay; row: StaffRow; confirm: (data: Record<string, unknown>) => void; pending: boolean;
}) {
  const response = row.response!;
  return <div className={styles.day}>
    {response.photo_id && <WeeklyOmrPhoto load={async () =>
      (await api.get<{ url: string }>(`/submissions/submissions/homework/${day.homework_id}/media/${response.photo_id}/preview/`)).data.url} />}
    <form className={styles.actions} onSubmit={(event) => {
      event.preventDefault();
      const choices = String(new FormData(event.currentTarget).get("choices")).replace(/\s/g, "");
      confirm({ enrollment_id: row.enrollment_id, choices, revision: response.revision, day_revision: day.revision });
    }}>
      <label>사진에서 확인한 {day.count}개 답 <input className={styles.key} name="choices" defaultValue={response.choices} pattern="[1-5 ]+" required /></label>
      <Button type="submit" disabled={pending}>답안 확인·채점</Button>
    </form>
  </div>;
}

export default function WeeklyOmrPanel({ homeworkId }: { homeworkId: number }) {
  const qc = useQueryClient();
  const url = `/homeworks/${homeworkId}/weekly-omr/`;
  const key = ["weekly-omr-staff", homeworkId] as const;
  const state = useQuery({ queryKey: key, queryFn: async () => (await api.get<WeeklyOmrStaffState>(url)).data });
  const mutation = useMutation({
    mutationFn: async ({ method, data }: { method: "put" | "patch"; data: Record<string, unknown> }) =>
      (await api.request<WeeklyOmrStaffState>({ method, url, data })).data,
    onSuccess: (value) => { qc.setQueryData(key, value); },
  });
  const payload = state.data;
  const day = payload?.day;
  const graded = payload?.rows.filter((row) => row.response?.correct != null).length ?? 0;
  const achieved = payload?.rows.filter((row) => row.response?.achieved).length ?? 0;
  return <section className={styles.panel} aria-label="주간지 숙제 OMR">
    <header className={styles.header}><h2>주간지 숙제 OMR</h2><Button size="sm" onClick={() => void state.refetch()}>새로고침</Button></header>
    {state.isPending && <p role="status">설정을 불러오는 중…</p>}
    {state.isError && <p role="alert">{extractApiError(state.error, "설정을 불러오지 못했습니다.")}</p>}
    {mutation.isError && <p role="alert" className={styles.error}>{extractApiError(mutation.error, "저장하지 못했습니다. 최신 상태를 확인해 주세요.")}</p>}
    {mutation.isSuccess && <p role="status">저장했습니다.</p>}
    {payload && <Settings key={day?.revision ?? "new"} day={day ?? null} pending={mutation.isPending} save={(data) => mutation.mutate({ method: "put", data })} />}
    {payload && day && <>
      <h3>Day {day.day} 제출·채점</h3>
      <div className={styles.actions}>
        <Button size="sm" onClick={() => downloadWeeklyOmrReport(payload, false)}>학생 답안·오답·석차 내려받기</Button>
        <Button size="sm" onClick={() => downloadWeeklyOmrReport(payload, true)}>문항별 통계 내려받기</Button>
      </div>
      <p>배정 {payload.rows.length}명 · 제출 {payload.rows.filter((r) => r.response).length}명 · 지각 {payload.rows.filter((r) => r.response?.late).length}명 · 채점 {graded}명 · 달성 {achieved}명</p>
      {!payload.rows.length && <p>과제 대상 학생을 등록하면 제출 현황을 볼 수 있습니다.</p>}
      {payload.rows.map((row) => <details key={row.enrollment_id} className={styles.disclosure}>
        <summary>{row.student_name} · {row.response ? row.response.correct == null ? "사진 확인 대기" : `${row.response.correct}/${day.count} · ${row.response.achieved ? "달성" : "미달성"}` : "미제출"}{row.response?.late ? " · 지각" : ""}</summary>
        {row.response?.mode === "photo" ? <PhotoReview key={row.response.revision} day={day} row={row} pending={mutation.isPending} confirm={(data) => mutation.mutate({ method: "patch", data })} />
          : row.response && <p>제출 답안 {row.response.choices.split("").join(" · ")}</p>}
      </details>)}
      <details className={styles.disclosure}><summary>문항별 선택 분포와 정답률</summary>
        <div className={styles.ledger}><table><thead><tr>{["문항","①","②","③","④","⑤","정답률"].map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{payload.distribution.map((counts, i) => <tr key={i}><th>{day.first_number + i}번</th>{counts.map((c, j) => <td key={j}>{c}</td>)}
            <td>{graded ? Math.round(100 * counts[Number(day.answer_key[i]) - 1] / graded) + "%" : "—"}</td></tr>)}</tbody>
        </table></div>
      </details>
    </>}
  </section>;
}
