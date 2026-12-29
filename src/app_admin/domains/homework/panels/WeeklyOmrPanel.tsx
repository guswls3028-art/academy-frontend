import { useState } from "react";
import { assessmentKeys } from "@/shared/api/assessmentKeys";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/shared/api/axios";
import type { WeeklyOmrReport, WeeklyOmrStaffState } from "@/shared/api/contracts/weeklyOmr";
import WeeklyOmrReportDetails from "@/shared/ui/assessment/WeeklyOmrReportDetails";
import { photoMarkCounts, photoMarks } from "@/shared/ui/assessment/weeklyOmrChoices";
import { Button } from "@/shared/ui/ds";
import WeeklyOmrPhotoReview from "./WeeklyOmrPhotoReview";
import { WeeklyOmrSettingsDiff } from "./WeeklyOmrSettingsDiff";
import styles from "@/shared/ui/assessment/WeeklyOmr.module.css";
import { extractApiError } from "@/shared/utils/extractApiError";
import { downloadWeeklyOmrReport } from "./downloadWeeklyOmrReport";

type StaffDay = NonNullable<WeeklyOmrStaffState["day"]>;

function Settings({ day, revision, edit, save, pending, conflict }: {
  day: StaffDay | null; revision: string | null; edit: () => void;
  save: (values: Record<string, unknown>) => void; pending: boolean;
  conflict?: { latest: StaffDay; resume: () => void; discard: () => void };
}) {
  const [values, setValues] = useState<FormData>();
  return <form onChange={event => {
    setValues(new FormData(event.currentTarget));
    edit();
  }} onSubmit={(event) => {
    event.preventDefault();
    if (pending || conflict) return;
    const data = new FormData(event.currentTarget);
    const answerKey = String(data.get("answer_key") ?? "").replace(/\s/g, "");
    const input = event.currentTarget.elements.namedItem("question_types") as HTMLTextAreaElement;
    const labels = input.value.split(/\r?\n/);
    while (labels.length && !labels[labels.length - 1].trim()) labels.pop();
    if (labels.length > answerKey.length) {
      input.closest("details")!.open = true;
      input.setCustomValidity("문항 유형의 줄 수가 정답 수보다 많습니다.");
      input.reportValidity();
      input.setCustomValidity("");
      return;
    }
    save({
      week: Number(data.get("week")), day: Number(data.get("day")), first_number: Number(data.get("first_number")),
      threshold: Number(data.get("threshold")), online: data.has("online"), revision,
      answer_key: answerKey,
      question_types: labels.length ? Array.from(answerKey, (_, i) => labels[i] ?? "") : [],
    });
  }}>
    {conflict && values && <div className={styles.conflict}>
      <p role="alert">다른 곳에서 설정을 변경했습니다. 입력한 내용은 아래에 그대로 있습니다.</p>
      <details><summary>최신 설정과 비교하기</summary>
        <WeeklyOmrSettingsDiff values={values} latest={conflict.latest} />
        <p>내 입력으로 계속하면 다음 저장 시 최신 설정 전체를 바꾸고 다시 채점합니다.</p>
        <div className={styles.actions}>
          <Button type="button" size="sm" disabled={pending} onClick={conflict.resume}>내 입력으로 편집 계속</Button>
          <Button type="button" size="sm" disabled={pending} onClick={conflict.discard}>내 입력을 버리고 최신 설정 사용</Button>
        </div>
      </details>
    </div>}
    <fieldset aria-label="Day OMR 설정" className={styles.day} disabled={pending}>
      <div className={styles.fields}>
        <label>주차<input name="week" type="number" defaultValue={day?.week ?? 1} min="1" max="52" required /></label>
        <label>Day<input name="day" type="number" defaultValue={day?.day ?? 1} min="1" max="7" required /></label>
        <label>시작 문항 번호<input name="first_number" type="number" defaultValue={day?.first_number ?? 1} min="1" max="9900" required /></label>
        <label>Day 달성 기준 (%)<input name="threshold" type="number" defaultValue={day?.threshold ?? 80} min="0" max="100" required /></label>
      </div>
      <label>문항 순서대로 정답 입력 <input className={styles.key} name="answer_key" aria-label="OMR 정답" defaultValue={day?.answer_key ?? ""} placeholder="예: 1 3 2 5 4" pattern="[1-5 ]+" required /></label>
      <details className={styles.paste}><summary>분석표에 사용할 문항 유형</summary>
        <label>첫 문항부터 한 줄에 한 유형을 입력하세요. 출처는 유형 뒤에 넣어 주세요. 예) 어법 | 고2 11월 29번
          <textarea className={styles.typeInput} rows={5} name="question_types" aria-label="문항별 유형" defaultValue={day?.question_types?.join("\n") ?? ""} placeholder={"주제\n빈칸\n어법"} />
        </label>
      </details>
      <label><input name="online" type="checkbox" defaultChecked={day?.online ?? true} /> 온라인 OMR 제출 허용</label>
      <div><Button type="submit" intent="primary" disabled={pending || !!conflict}>{revision ? "정답 저장·재채점" : "Day OMR 등록"}</Button></div>
    </fieldset>
  </form>;
}

export default function WeeklyOmrPanel({ homeworkId }: { homeworkId: number }) {
  const qc = useQueryClient();
  // Keep the form's original values and key while a teacher compares newer server settings.
  const [draft, setDraft] = useState<{ day: StaffDay | null; revision: string | null }>();
  const url = `/homeworks/${homeworkId}/weekly-omr/`;
  const key = ["weekly-omr-staff", homeworkId] as const;
  const state = useQuery({ queryKey: key, queryFn: async () => (await api.get<WeeklyOmrStaffState>(url)).data });
  const mutation = useMutation({
    mutationFn: async ({ method, data }: { method: "put" | "patch"; data: Record<string, unknown> }) =>
      (await api.request<WeeklyOmrStaffState>({ method, url, data })).data,
    onSuccess: async (value, { method }) => {
      await qc.cancelQueries({ queryKey: key, exact: true });
      qc.setQueryData(key, value);
      if (method === "put") setDraft(undefined);
      void qc.invalidateQueries({ queryKey: assessmentKeys.weekly("staff") });
    },
  });
  const payload = state.data;
  const day = payload?.day;
  const initialDay = draft ? draft.day : day ?? null;
  const revision = draft ? draft.revision : day?.revision ?? null;
  const stale = !!draft && revision !== (day?.revision ?? null);
  const graded = payload?.rows.filter((row) => row.response?.correct != null).length ?? 0;
  const achieved = payload?.rows.filter((row) => row.response?.achieved).length ?? 0;
  return <section className={styles.panel} aria-label="주간지 숙제 OMR">
    <header className={styles.header}><h2>주간지 숙제 OMR</h2><Button size="sm" disabled={mutation.isPending || state.isFetching} onClick={() => void state.refetch()}>새로고침</Button></header>
    {state.isPending && <p role="status">설정을 불러오는 중…</p>}
    {state.isError && <p role="alert">{extractApiError(state.error, "설정을 불러오지 못했습니다.")}</p>}
    {mutation.isError && !stale && <p role="alert" className={styles.error}>{extractApiError(mutation.error, "저장하지 못했습니다. 최신 상태를 확인해 주세요.")}</p>}
    {mutation.isPending && <p role="status">저장 중입니다…</p>}
    {mutation.isSuccess && <p role="status">{mutation.variables.method === "patch" ? "사진 채점 결과를 저장했습니다." : "Day 설정을 저장했습니다."}</p>}
    {draft && !mutation.isPending && !stale && <p role="status">아직 저장하지 않은 Day 설정이 있습니다.</p>}
    {payload && <Settings key={initialDay?.revision ?? "new"} day={initialDay} revision={revision}
      conflict={stale && day ? {
        latest: day,
        resume: () => { mutation.reset(); setDraft({ day: initialDay, revision: day.revision }); },
        discard: () => { mutation.reset(); setDraft(undefined); },
      } : undefined}
      edit={() => {
        if (!draft) setDraft({ day: initialDay, revision });
        if (mutation.isSuccess || mutation.isError) mutation.reset();
      }}
      pending={mutation.isPending} save={(data) => mutation.mutate({ method: "put", data })} />}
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
        {row.response?.mode === "photo" && row.response.photo_id ? <WeeklyOmrPhotoReview key={row.response.revision} day={day} row={row}
          pending={mutation.isPending} confirm={(data) => mutation.mutateAsync({ method: "patch", data })} />
          : row.response && <p>제출 답안 {row.response.choices.split("").join(" · ")}</p>}
        <WeeklyOmrReportDetails week={day.week} homeworkId={homeworkId} enrollmentId={row.enrollment_id} name={row.student_name} viewer="staff"
          load={async () => (await api.get<WeeklyOmrReport>(url + "report/", { params: { enrollment_id: row.enrollment_id } })).data} />
      </details>)}
      <details className={styles.disclosure}><summary>문항별 선택 분포와 정답률</summary>
        <div className={styles.ledger}><table><thead><tr>{["문항","①","②","③","④","⑤",...photoMarks.map((m) => m.label),"정답률"].map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{payload.distribution.map((counts, i) => <tr key={i}><th>{day.first_number + i}번</th>{[...counts, ...photoMarkCounts(payload.rows, i)].map((c, j) => <td key={j}>{c}</td>)}
            <td>{graded ? Math.round(100 * counts[Number(day.answer_key[i]) - 1] / graded) + "%" : "—"}</td></tr>)}</tbody>
        </table></div>
      </details>
    </>}
  </section>;
}
