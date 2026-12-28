import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { initVideoUpload, runWithVideoUploadGuard, uploadFileToR2AndComplete, videoContentType, videoFileAccept, type InitVideoResult } from "@admin/domains/videos/public/transfer";
import { createYoutubeVideo, teacherVideoQueryKeys } from "@teacher/domains/videos/public/agent";
import type { TeacherTaskScope } from "@teacher/shared/hooks/useTeacherTaskScope";
import { FolderPlus, Paperclip, X } from "@teacher/shared/ui/Icons";
import { ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { directVideoSource, importDirectVideo, isApiError } from "@/shared/api/axios";
import { extractApiError } from "@/shared/utils/extractApiError";
import { createRandomUuid } from "@/shared/utils/randomUuid";
import { SelectTarget, type Audience } from "./SelectTarget";
import { youtubeLink } from "../source";
import s from "./TeacherAgentPage.module.css";

type Item = {
  key: string; file?: File; url?: string; imported?: boolean; title: string; init?: InitVideoResult;
  id?: number; progress?: string; error?: string; uncertain?: boolean;
};
const asLink = (url: string): Item => ({ key: url, url, title: "" });

export default function AgentVideo({ scope, links, sources, lock }: {
  scope: TeacherTaskScope; links: string[]; sources: string[]; lock: (value: boolean) => void;
}) {
  const cache = useQueryClient();
  const [batchId] = useState(() => "assistant-" + createRandomUuid());
  const [target, setTarget] = useState<Audience>();
  const [items, setItems] = useState<Item[]>(() => links.map(asLink));
  const [link, setLink] = useState(sources[0] || "");
  const [queue, setQueue] = useState(sources.slice(1));
  const [importing, setImporting] = useState(false);
  const [received, setReceived] = useState(0);
  const controller = useRef<AbortController | undefined>(undefined);
  const importIndex = useRef(0);
  const source = youtubeLink(link) ? null : directVideoSource(link);
  useEffect(() => () => controller.current?.abort(), []);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const pending = items.filter(item => !item.id && !item.uncertain);
  const locked = busy || items.some(item => item.id || item.init || item.uncertain);
  const valid = pending.length > 0 && pending.every(item => item.title.trim().length > 0 && item.title.length <= 200);
  const patch = (key: string, changes: Partial<Item>) =>
    setItems(old => old.map(item => item.key === key ? { ...item, ...changes } : item));

  function addFiles(batch: FileList | null) {
    if (!batch?.length || locked || importing) return;
    const seen = new Set(items.map(row => row.key));
    const added: Item[] = [];
    for (const file of Array.from(batch)) {
      const key = [file.webkitRelativePath || file.name, file.size, file.lastModified].join("/");
      if (seen.has(key) || !file.size || !videoContentType(file)) continue;
      seen.add(key);
      added.push({ key, file, title: file.name.replace(/\.[^.]+$/, "") });
    }
    const excluded = batch.length - added.length;
    setMessage(excluded ? "영상이 아니거나 비어 있는 파일, 중복 파일 " + excluded + "개를 제외했습니다." : "");
    setItems([...items, ...added]);
  }

  function advance() {
    setLink(queue[0] || "");
    setQueue(queue.slice(1));
  }

  async function addLink() {
    if (locked || controller.current || !scope.current()) return;
    const url = youtubeLink(link);
    if (url) {
      if (items.some(row => row.url === url)) return setMessage("이미 추가한 영상입니다.");
      setItems([...items, asLink(url)]);
      advance();
      setMessage("");
      return;
    }
    if (!source) return setMessage("YouTube 또는 공개 HTTPS 영상 링크를 확인해 주세요.");
    const request = new AbortController();
    controller.current = request;
    const signal = request.signal;
    lock(true);
    setReceived(0);
    setImporting(true);
    setMessage("");
    try {
      const remaining = 100 * 1024 * 1024 - items.reduce((sum, row) => sum + (row.imported ? row.file?.size || 0 : 0), 0);
      const file = await importDirectVideo(source.href, remaining, signal, setReceived);
      if (!scope.current() || signal.aborted) return;
      setItems([...items, { key: "import-" + ++importIndex.current, imported: true, file, title: "" }]);
      advance();
    } catch {
      if (scope.current() && !signal.aborted) {
        setMessage("링크를 읽지 못했습니다. 접근 제한, 파일 형식이나 용량을 확인하거나 영상을 직접 선택해 주세요.");
      }
    } finally {
      controller.current = undefined;
      if (scope.current()) {
        setImporting(false);
        lock(false);
      }
    }
  }

  async function execute() {
    if (running.current || controller.current || !target?.session_id || !valid || !scope.current()) return;
    const session = target.session_id;
    running.current = true;
    setBusy(true);
    lock(true);
    setMessage("");
    try {
      await runWithVideoUploadGuard(async () => {
        for (const row of pending) {
          if (!scope.current()) break;
          const title = row.title.trim();
          const update = (changes: Partial<Item>) => patch(row.key, changes);
          update({ progress: "등록 중…", error: undefined });
          let init = row.init;
          try {
            let id: number;
            if (row.file) {
              const file = row.file;
              init ??= await initVideoUpload({
                sessionId: session, file, title, showWatermark: true, allowSkip: false, maxSpeed: 1,
                // Progress is visible here. Keep the global workbox available without covering the list.
                batchId, itemId: createRandomUuid(),
              }, scope.config);
              update({ init });
              if (!scope.current()) break;
              id = await uploadFileToR2AndComplete(init, file, !!row.init, ({ bytes, phase }) => {
                if (scope.current()) update({ progress: phase === "confirming" ? "접수 확인 중…"
                  : phase === "retrying" ? "전송 재시도 중…" : "전송 " + Math.floor(bytes * 100 / file.size) + "%" });
              });
            } else {
              const video = await createYoutubeVideo({ session, title, url: row.url!, show_watermark: true, allow_skip: false, max_speed: 1 }, scope.config);
              if (!Number.isSafeInteger(video?.id) || video.id <= 0) throw new Error();
              id = video.id;
            }
            if (!scope.current()) break;
            update({ id, init: undefined, file: undefined, progress: row.file ? "전송 완료 · 처리 상태 확인" : "링크 등록 완료" });
          } catch (error) {
            if (!scope.current()) break;
            const status = isApiError(error) ? error.response?.status : undefined;
            const uncertain = !init && (!status || status >= 500 || status === 408);
            update({ progress: undefined, uncertain, error: uncertain
              ? "등록 여부를 확인할 수 없습니다. 중복 등록을 막으려면 영상 목록에서 먼저 확인하세요."
              : extractApiError(error, "영상 등록에 실패했습니다. 연결과 파일을 확인한 후 다시 시도해 주세요.") });
          }
        }
      });
    } finally {
      running.current = false;
      if (scope.current()) {
        setBusy(false);
        lock(false);
        void cache.invalidateQueries({ queryKey: teacherVideoQueryKeys.list });
      }
    }
  }

  if (!target) return <SelectTarget scope={scope} allowWhole={false} onPick={setTarget} />;
  return <div className={s.stack}>
    <div className={s.row}><b>{target.label}</b>{!locked && !importing &&
      <button className={s.link} onClick={() => setTarget(undefined)}>차시 변경</button>}</div>
    {!locked && <>
      <h2>올릴 영상을 선택해 주세요.</h2>
      <p className={s.hint}>경로만으로 기기 파일을 열 수 없습니다. 파일이나 폴더를 선택하세요. YouTube 링크나 공개 HTTPS 영상도 추가할 수 있습니다.</p>
      <div className={s.actions}>
        <input type="file" aria-label="영상 파일" hidden ref={files} accept={videoFileAccept} multiple
          onChange={event => { addFiles(event.target.files); event.target.value = ""; }} />
        <button className={s.secondary} disabled={importing} onClick={() => files.current?.click()}><Paperclip size={ICON_FOR_BUTTON.md} />영상 파일 선택</button>
        {"webkitdirectory" in document.createElement("input") && <>
          <input type="file" aria-label="영상 폴더" hidden ref={folder} multiple {...{ webkitdirectory: "" }}
            onChange={event => { addFiles(event.target.files); event.target.value = ""; }} />
          <button className={s.secondary} disabled={importing} onClick={() => folder.current?.click()}><FolderPlus size={ICON_FOR_BUTTON.md} />폴더 선택</button>
        </>}
      </div>
      <div className={s.row}>
        <input className={s.input} aria-label="영상 링크" placeholder="YouTube 또는 HTTPS 링크" autoComplete="off" spellCheck={false}
          disabled={importing} value={link} onChange={event => { setLink(event.target.value); setMessage(""); }} />
        {importing ? <button className={s.secondary} onClick={() => controller.current?.abort()}>가져오기 취소</button>
          : <button className={s.secondary} onClick={() => void addLink()}>{source ? "직접 가져오기" : "링크 추가"}</button>}
      </div>
      {source && <p className={s.hint}>가져오면 이 기기가 {source.hostname}에 직접 연결합니다. 이용 권한이 있는 공개 MP4·WebM만 가능하며 링크 파일은 합계 100MB까지입니다. 로그인이 필요하면 파일을 직접 선택하세요.</p>}
      {(link || queue.length > 0) && !importing && <button className={s.link} onClick={advance}>이 링크 제외{queue.length ? " · 다음 " + queue.length + "개" : ""}</button>}
      {importing && <p role="status">영상 가져오는 중… {received > 0 && received + "MB 수신"}</p>}
      {message && <p role="status" className={s.hint}>{message}</p>}
    </>}
    {items.length > 0 && <>
      <h2>영상 {items.length}개 중 {items.filter(row => row.id).length}개 접수</h2>
      {items.map((row, index) => <div className={s.stack} key={row.key}>
        {row.id ? <Link className={s.choice} to={"/workspace/mobile/videos/" + row.id}><span>{row.title}<small>{row.progress}</small></span></Link> : <>
          <div className={s.row}>
            <label className={s.field}>{index + 1}. {row.file?.name || row.url}
              <input className={s.input} aria-label={"영상 제목 " + (index + 1)} maxLength={200} placeholder="영상 제목"
                value={row.title} disabled={busy || importing || !!row.init || row.uncertain} onChange={event => patch(row.key, { title: event.target.value })} />
            </label>
            {!busy && !importing && !row.init && !row.uncertain && <button className={s.link} aria-label={index + 1 + "번 영상 제외"}
              onClick={() => setItems(items.filter(item => item !== row))}><X size={ICON_FOR_BUTTON.md} /></button>}
          </div>
          {row.progress && <p role="status">{row.progress}</p>}
          {row.error && <p role="alert" className={s.error}>{row.error}</p>}
        </>}
      </div>)}
      {!!pending.length && <>
        <p className={s.hint}>{!valid ? "모든 영상의 제목을 200자 안에서 작성해 주세요." :
          link.trim() || queue.length ? "입력한 링크를 추가하거나 제외해 주세요." : "선택한 차시에 순서대로 등록합니다. 전송이 끝날 때까지 이 창을 열어 두세요."}</p>
        <button className={s.primary} disabled={busy || importing || !valid || !!link.trim() || !!queue.length} onClick={() => void execute()}>
          {busy ? "등록 중…" : pending.some(item => item.error) ? "실패한 영상만 다시 시도" : "영상 " + pending.length + "개 등록"}
        </button>
      </>}
    </>}
    {!busy && <Link className={s.link} to="/workspace/mobile/videos">영상 목록에서 처리 상태 확인</Link>}
  </div>;
}
