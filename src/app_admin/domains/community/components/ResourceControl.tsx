import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/shared/ui/ds";
import { useConfirm } from "@/shared/ui/confirm";
import api from "@/shared/api/axios";
import { getApiErrorMessage } from "@/shared/api/errorMessage";
import { adminCommunityQueryKeys as keys } from "../queryKeys";
import styles from "./ResourceControl.module.css";

type Folder = { id: number; name: string; post_count: number };
type Directory = { items: Folder[]; version: string };
type Settings = {
  version: string; draft: boolean; folder_id: number | null;
  attachments: { id: number; original_name: string; watermark: string; can_watermark: boolean }[];
};
type Reader = {
  actor_role: string; student_name: string; student_id: number; watermark_code: string | null;
  preview_count: number; download_count: number; last_preview_at: string | null; last_download_at: string | null;
  unusual: boolean;
};
const folders = "/community/resource-folders/";
const root = (id: number) => "/community/posts/" + id + "/";
const date = (value: string | null) => value ? new Date(value).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" }) : "기록 없음";

function History({ postId, id }: { postId: number; id: number }) {
  const history = useQuery({
    queryKey: keys.readers(postId, id),
    queryFn: async () => (await api.get<{ items: Reader[] }>(root(postId) + "attachments/" + id + "/activity/")).data,
    retry: false, gcTime: 0, staleTime: 0,
  });
  return <div className={styles.history}>
    <Button intent="ghost" size="sm" disabled={history.isFetching} onClick={() => void history.refetch()}>기록 새로고침</Button>
    <p>같은 사용자의 같은 동작은 30초 안에 한 번만 집계합니다. 10분 안에 5회 이상 다운로드한 경우 확인이 필요합니다.</p>
    {history.isError && <p role="alert">기록을 불러오지 못했습니다. 새로고침해 주세요.</p>}
    {history.isFetching ? <p role="status">불러오는 중…</p> : !history.isError && history.data && (
      history.data.items.length === 0 ? <p>아직 열람 기록이 없습니다.</p> :
        history.data.items.map((row, index) => <div className={styles.reader} key={index}>
          <span>{row.student_name} · #{row.student_id} {row.actor_role === "parent" ? "보호자" : "학생"}
            {row.unusual && <strong> · 반복 다운로드 확인</strong>}</span>
          <span>미리보기 {row.preview_count}회<small>{date(row.last_preview_at)}</small></span>
          <span>다운로드 {row.download_count}회<small>{date(row.last_download_at)}</small></span>
          <span>{row.watermark_code ?? "코드 없음"}</span>
        </div>)
    )}
  </div>;
}

function Controls({ id }: { id: number }) {
  const confirm = useConfirm();
  const client = useQueryClient();
  const path = root(id) + "resource-settings/";
  const key = keys.resources(id);
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: key, staleTime: 0, retry: false, refetchOnWindowFocus: false,
    queryFn: async () => {
      const [dir, settings] = await Promise.all([api.get<Directory>(folders), api.get<Settings>(path)]);
      return { dir: dir.data, settings: settings.data };
    },
  });
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [rename, setRename] = useState<number>();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [activity, setActivity] = useState<number>();
  const reload = () => { setError(""); setSaved(""); setName(""); setRename(undefined); void refetch(); };
  if (isError) return <p role="alert">관리 정보를 불러오지 못했습니다. <Button onClick={reload}>다시 시도</Button></p>;
  if (!data) return <p role="status">폴더와 공개 설정 확인 중…</p>;
  const { dir, settings } = data;
  const disabled = busy || isFetching || !!error;
  const run = async (task: () => Promise<unknown>, message: string) => {
    if (disabled) return;
    setBusy(true);
    setSaved("");
    try {
      await task();
      setName("");
      setRename(undefined);
      await Promise.all([refetch({ throwOnError: true }), ...[keys.post(id), keys.noticePosts, keys.materialsPosts]
        .map(queryKey => client.invalidateQueries({ queryKey }))]);
      setSaved(message);
    } catch (e) { setError(getApiErrorMessage(e, "설정을 저장하지 못했습니다.")); }
    finally { setBusy(false); }
  };
  const change = (input: object, message: string) => run(() => api.put(path,
    { expected_version: settings.version, ...input }), message);
  const remove = async (folder: Folder) => {
    if (await confirm({ title: "폴더 삭제", message: folder.name + " 폴더에서 글 " + folder.post_count +
      "건을 꺼냅니다. 게시물과 첨부파일은 그대로 남습니다.", confirmText: "폴더만 삭제" })) {
      await run(() => api.delete(folders + folder.id + "/", { params: { expected_version: dir.version } }), "폴더를 삭제했습니다.");
    }
  };
  const toggle = async (fileId: number, level: string) => {
    if (level === "off" && !await confirm({ title: "워터마크 해제", message: "이후 내려받는 파일에는 개인별 표시가 없습니다.",
      confirmText: "해제" })) return;
    await change({ attachments: [{ id: fileId, watermark: level }] }, "워터마크 설정을 저장했습니다.");
  };
  const publish = async () => {
    const total = settings.attachments.length;
    const marked = settings.attachments.filter(item => item.watermark !== "off").length;
    if (await confirm({ title: "초안 게시", message: "첨부 " + total + "개 중 워터마크 적용 " + marked +
      "개입니다. 글의 공개 대상과 파일을 모두 확인했나요?", confirmText: "설정대로 게시" })) {
      await change({ publish: true }, "게시했습니다.");
    }
  };
  return <div className={styles.body}>
    <div className={styles.row}>
      <strong>{settings.draft ? "비공개 초안" : "폴더와 열람 설정"}</strong>
      <Button size="sm" intent="ghost" disabled={busy || isFetching} onClick={reload}>최신 설정 불러오기</Button>
    </div>
    {error && <p role="alert">{error} 최신 설정을 불러와 다시 확인하세요.</p>}
    {saved && <p role="status">{saved}</p>}
    <label className={styles.row}>이 글의 폴더
      <select value={settings.folder_id ?? ""} disabled={disabled}
        onChange={e => void change({ folder_id: Number(e.target.value) || null }, "폴더를 변경했습니다.")}>
        <option value="">폴더 없음</option>
        {dir.items.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
      </select>
    </label>
    <details>
      <summary>폴더 관리</summary>
      <div className={styles.row}>
        <input aria-label="폴더 이름" maxLength={60} placeholder="폴더 이름" value={name} disabled={disabled}
          onChange={e => setName(e.target.value)} />
        <Button size="sm" intent="secondary" disabled={disabled || !name.trim()}
          onClick={() => void run(() => rename
            ? api.patch(folders + rename + "/", { name: name.trim(), expected_version: dir.version })
            : api.post(folders, { name: name.trim() }), "폴더를 저장했습니다.")}>{rename ? "이름 저장" : "폴더 추가"}</Button>
        {rename && <Button size="sm" intent="ghost" onClick={() => { setRename(undefined); setName(""); }}>취소</Button>}
      </div>
      {dir.items.map(folder => <div className={styles.row} key={folder.id}>
        <span>{folder.name} · 글 {folder.post_count}건</span>
        <Button size="sm" intent="ghost" disabled={disabled}
          onClick={() => { setRename(folder.id); setName(folder.name); }}>이름 변경</Button>
        <Button size="sm" intent="ghost" disabled={disabled} onClick={() => void remove(folder)}>폴더 삭제</Button>
      </div>)}
    </details>
    <p>20MB·200쪽 이하 PDF에 개인별 코드를 표시합니다. 이미 발급한 주소는 최대 1시간 동안 유효합니다.
      공개 전 보호가 필요하면 새 글을 비공개 초안으로 저장해 설정하세요.</p>
    {settings.attachments.map(item => <div className={styles.file} key={item.id}>
      <strong>{item.original_name}</strong>
      <div className={styles.row}>
        {item.can_watermark ? <label className={styles.row}>워터마크
          <select value={item.watermark} disabled={disabled} aria-label={item.original_name + " 워터마크"}
            onChange={e => void toggle(item.id, e.target.value)}>
            <option value="off">없음</option><option value="light">연하게</option>
            <option value="normal">보통</option><option value="strong">진하게</option>
          </select>
        </label> : <span>워터마크 미지원</span>}
        <Button size="sm" intent="secondary" onClick={() => setActivity(activity === item.id ? undefined : item.id)}>
          {activity === item.id ? "기록 닫기" : "열람 기록"}
        </Button>
      </div>
      {activity === item.id && <History postId={id} id={item.id} />}
    </div>)}
    {settings.draft && <Button intent="primary" size="sm" disabled={disabled} onClick={() => void publish()}>초안 게시</Button>}
  </div>;
}

export default function ResourceControl({ id, draft }: { id: number; draft: boolean }) {
  const [open, setOpen] = useState(draft);
  return <details className={styles.box} open={open} onToggle={e => {
    if (e.target === e.currentTarget) setOpen(e.currentTarget.open);
  }}>
    <summary>{draft ? "비공개 초안 · " : ""}폴더·워터마크·열람 기록</summary>
    {open && <Controls id={id} />}
  </details>;
}
