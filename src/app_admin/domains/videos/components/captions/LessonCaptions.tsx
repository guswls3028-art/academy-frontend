import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/shared/api/axios";
import { getApiErrorMessage } from "@/shared/api/errorMessage";
import { lessonClock } from "@/shared/api/contracts/lessonCaptions";
import { Button } from "@/shared/ui/ds";
import { AdminModal, ModalHeader } from "@/shared/ui/modal";
import { adminVideoQueryKeys } from "../../queryKeys";
import CueTable from "./CueTable";
import { editable, prepare, type Action, type Editor, type InputCue } from "./editor";
import styles from "./LessonCaptions.module.css";

type Confirm = "generate" | "publish" | "load" | "reload" | "close" | "withdraw";
const confirmText: Record<Confirm, string> = {
  generate: "이 영상의 음성을 처리할 권한이 있습니다. 자동 생성본을 새로 만들고 저장된 편집본과 공개본은 유지합니다.",
  publish: "오인식과 개인정보를 확인했습니다. 현재 저장한 초안을 이 차시에서 자유롭게 복습할 수 있는 수강생에게 공개합니다.",
  withdraw: "다음 조회부터 학생에게 숨깁니다. 이미 열린 화면에는 새로 불러올 때까지 남을 수 있습니다.",
  load: "자동 생성본으로 편집창을 채웁니다. 저장 전 수정은 사라지고 서버의 초안은 유지됩니다.",
  reload: "저장 전 수정을 버리고 최신 초안을 불러옵니다.",
  close: "저장하지 않은 수정이 사라집니다. 창을 닫을까요?",
};

export function LessonCaptions({ videoId, title }: { videoId: number; title: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="video-detail-action" onClick={() => setOpen(true)}>자막·목차 Beta</button>
    {open && <EditorDialog key={videoId} videoId={videoId} title={title} close={() => setOpen(false)} />}
  </>;
}

function EditorDialog({ videoId, title, close }: { videoId: number; title: string; close: () => void }) {
  const path = `/media/videos/${videoId}/captions/`;
  const cache = useQueryClient();
  const key = adminVideoQueryKeys.captions(videoId);
  const [pending, setPending] = useState<{ action: Confirm; version?: string } | null>(null);
  const confirm = pending?.action;
  const [changes, setChanges] = useState<{ rows: InputCue[]; version: string } | null>(null);
  const [message, setMessage] = useState("");
  const editor = useQuery({
    queryKey: key, gcTime: 0, retry: false, refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => (await api.get<Editor>(path, { signal })).data,
    refetchInterval: query => ["queued", "running"].includes(query.state.data?.state ?? "") ? 12_000 : false,
  });
  const data = editor.data;
  const ask = (action: Confirm | null) => setPending(action ? { action, version: data?.version } : null);
  const changedDuringReview = !!pending && !["reload", "close"].includes(pending.action)
    && (!pending.version || pending.version !== data?.version);
  const saved = useMemo(() => data?.draft.map(editable) ?? [], [data?.draft]);
  const rows = changes?.rows ?? saved;
  const ready = useMemo(() => prepare(rows, data?.duration ?? 0), [data?.duration, rows]);
  const update = useMutation({
    mutationFn: async ({ action, version }: { action: Action; version: string }) => {
      await cache.cancelQueries({ queryKey: key });
      return (await api.put<Editor>(path, {
        action, expected_version: version,
        ...(action === "save" ? { cues: ready.cues } : { confirmed: true }),
      })).data;
    },
    onSuccess: (next, { action }) => {
      cache.setQueryData(key, next);
      setChanges(null);
      setMessage(({ save: "초안을 저장했습니다.", publish: "저장한 자막을 공개했습니다.",
        withdraw: "학생 공개를 거두었습니다.", generate: "자동 생성 작업을 요청했습니다." })[action]);
    },
  });
  const running = data?.state === "queued" || data?.state === "running";
  const busy = update.isPending;
  const stale = changes && changes.version !== data?.version;
  const edit = (next: InputCue[]) => {
    if (!data) return;
    setChanges({ rows: next, version: changes?.version ?? data.version });
    setMessage("");
    ask(null);
  };
  const proceed = () => {
    if (changedDuringReview) return;
    ask(null);
    if (confirm === "close") close();
    else if (confirm === "reload") {
      update.reset(); setChanges(null); setMessage(""); void editor.refetch();
    } else if (confirm === "load" && data) edit(data.proposal.map(editable));
    else if (pending?.version && (confirm === "generate" || confirm === "withdraw" || confirm === "publish")) {
      update.mutate({ action: confirm, version: pending.version });
    }
  };
  return <AdminModal open size="xwide" onClose={() => { if (!busy) { if (changes) ask("close"); else close(); } }}>
    <ModalHeader title="자막·목차 Beta" description={title} />
    <div className={styles.body}>
      <p>수강생 전용 업로드 영상의 한국어 음성을 분석합니다. 4시간까지 가능하며 수식·문제 번호는 틀릴 수 있습니다. 자동 생성 없이 직접 편집할 수 있습니다.</p>
      {editor.isPending && <p role="status">자막을 불러오는 중입니다.</p>}
      {editor.isError && <p role="alert">{getApiErrorMessage(editor.error, "자막을 불러오지 못했습니다. 새로고침해 주세요.")}</p>}
      {data && <>
        <div className={styles.actions}>
          <strong>{lessonClock(data.duration * 1000)} · {data.published ? data.published_matches ? "저장본 공개 중" : "이전 저장본 공개 중" : "비공개"}</strong>
          <Button size="sm" intent="secondary" disabled={busy || !!changes || running || data.media_changed || data.duration > 14400}
            onClick={() => ask("generate")}>{running ? "음성 처리 중" : "자동 생성"}</Button>
          {data.proposal.length > 0 && <Button size="sm" intent="secondary" disabled={busy || running || data.media_changed}
            onClick={() => ask("load")}>자동 생성본 {data.proposal.length}개 가져오기</Button>}
        </div>
        {running && <p role="status">완료 후 생성본을 가져와 검토해 주세요. 닫아도 작업은 계속됩니다.</p>}
        {data.state === "failed" && <p role="alert">{data.failure === "no_speech" ? "음성을 확인할 수 없습니다." :
          "자동 생성이 완료되지 않았습니다."} 다시 생성하거나 직접 자막을 입력해 주세요.</p>}
        {data.review_limited && <p role="status">복습 횟수가 제한되어 학생은 자막을 볼 수 없습니다. 초안은 계속 편집할 수 있습니다.</p>}
        {data.media_changed && <p role="alert">영상이 변경되어 이전 자막은 비공개입니다. 현재 영상과 대조해 초안을 수정·저장해 주세요.</p>}
        <p>첫 줄부터 끝까지 순서대로 확인해 주세요. 목차와 문제 번호는 필요한 구간에만 넣습니다. 학생은 자유 복습과 구간 이동이 모두 허용될 때 이용할 수 있습니다.</p>
        <CueTable rows={rows} onChange={edit} duration={data.duration} disabled={busy || !!confirm || running} />
        {ready.error && <p role="alert">{(ready.index ?? 0) + 1}번째 · {ready.error}</p>}
        {stale && <p role="alert">최신 버전이 바뀌었습니다. 편집 내용을 복사한 후 새로고침해 주세요.</p>}
      </>}
      {update.isError && <p role="alert">{getApiErrorMessage(update.error, "저장 결과를 확인하지 못했습니다. 초안을 복사하고 새로고침해 주세요.")}</p>}
      {message && <p role="status">{message}</p>}
      {changes && <details><summary>저장 전 편집 내용 복사</summary>
        <textarea readOnly aria-label="편집 내용" value={rows.map(row => Object.values(row).join("\t")).join("\n")}
          onFocus={event => event.target.select()} />
      </details>}
      {confirm ? <div className={styles.confirm}>
        {changedDuringReview ? <p role="alert">확인 중 자막이 변경되었습니다. 돌아가서 최신 내용을 다시 검토해 주세요.</p>
          : <p>{confirmText[confirm]}</p>}
        <Button size="sm" intent="secondary" onClick={() => ask(null)}>돌아가기</Button>
        <Button size="sm" intent="primary" disabled={changedDuringReview} onClick={proceed}>확인하고 진행</Button>
      </div> : <div className={styles.actions}>
        <Button size="sm" intent="ghost" disabled={busy} onClick={() => changes ? ask("close") : close()}>닫기</Button>
        <Button size="sm" intent="secondary" disabled={busy || editor.isFetching}
          onClick={() => changes ? ask("reload") : void editor.refetch()}>새로고침</Button>
        {data && <>
          <Button size="sm" intent="primary" disabled={!changes || busy || !!stale || !ready.cues?.length || running}
            onClick={() => changes && update.mutate({ action: "save", version: changes.version })}>초안 저장</Button>
          <Button size="sm" intent="secondary" disabled={!!changes || busy || !saved.length || data.review_limited || data.media_changed || data.published_matches}
            onClick={() => ask("publish")}>저장본 공개</Button>
          {data.published && <Button size="sm" intent="secondary" disabled={busy || !!changes}
            onClick={() => ask("withdraw")}>공개 철회</Button>}
        </>}
      </div>}
    </div>
  </AdminModal>;
}
