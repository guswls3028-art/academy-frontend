import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, ImagePlus, X } from "lucide-react";
import api from "@/shared/api/axios";
import { createClientRequestKey, uploadCommunityPostAttachments } from "@/shared/api/contracts/community";
import { createSupportTicket, listSupportTickets, supportText } from "@/shared/api/contracts/supportTickets";
import { DESIGN_SUBJECT, designContent, isDesignRequest, referenceUrl, type DesignBrief } from "@/shared/api/contracts/landingDesign";
import { adminDeveloperQueryKeys } from "@admin/domains/developer/queryKeys";
import { Button, ICON, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { AdminModal, ModalBody, ModalFooter, ModalHeader } from "@/shared/ui/modal";
import styles from "./DesignRequest.module.css";

const galleries = [
  { label: "국내", links: [
    ["아임웹", "https://imweb.me/theme"],
    ["크리에이터링크", "https://www.creatorlink.net/template"],
  ] },
  { label: "해외", links: [
    ["Wix", "https://ko.wix.com/website/templates/html/education/classes-courses"],
    ["Framer", "https://www.framer.com/marketplace/templates/categories/education/"],
  ] },
];

export function TemplateLinks() {
  return <div className={styles.galleries}>
    {galleries.map(group => <div key={group.label}>
      <strong>{group.label}</strong>
      {group.links.map(([name, url]) => <a href={url} key={url} target="_blank" rel="noopener noreferrer">
        {name}<ArrowUpRight aria-hidden size={ICON.xs} />
      </a>)}
    </div>)}
  </div>;
}

function Photo({ file, remove }: { file: File; remove: () => void }) {
  const [preview, setPreview] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <div className={styles.photo}>
    {preview && <img src={preview} alt="" />}
    <span>{file.name}</span>
    <Button iconOnly size="sm" aria-label={file.name + " 삭제"} onClick={remove} leftIcon={<X size={ICON_FOR_BUTTON.sm} />} />
  </div>;
}

const feedbackKey = adminDeveloperQueryKeys.posts("dev_feedback");

function History({ tenant }: { tenant: string }) {
  const key = [...feedbackKey, "landing-design", tenant];
  const list = useQuery({
    queryKey: key,
    queryFn: async () => (await listSupportTickets(api, "feedback", "landing-design")).results.filter(item =>
      item.tenant_code === tenant && isDesignRequest(item)),
    retry: false, gcTime: 0, refetchOnMount: "always",
  });
  if (list.isPending) return <p role="status">요청을 불러오는 중…</p>;
  if (list.isError) return <div role="alert">요청 내역을 불러오지 못했습니다. <Button onClick={() => void list.refetch()}>다시 시도</Button></div>;
  return <div className={styles.history}>
    <div className={styles.line}>
      <small>우리 학원에서 보낸 최근 디자인 요청을 최대 200건까지 표시합니다.</small>
      <Button size="sm" loading={list.isFetching} onClick={() => void list.refetch()}>새로고침</Button>
    </div>
    {!list.data.length && <p>표시할 디자인 요청이 없습니다.</p>}
    {list.data.map((item, index) => <details key={item.id} open={index === 0}>
      <summary>
        <strong>{item.status === "resolved" ? "답변 완료" : "답변 대기"}</strong>
        <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString("ko-KR")}</time>
        <span>{item.author_display_name}</span>
      </summary>
      <p>{supportText(item.content)}</p>
      {item.attachments.map(file => <div key={file.id}>첨부 · {file.original_name}</div>)}
      {item.replies.map(reply => <div key={reply.id} className={styles.reply}>
        <strong>{reply.is_platform_reply ? "개발팀 답변" : reply.created_by_display || "교직원"}</strong>
        <p>{supportText(reply.content)}</p>
      </div>)}
    </details>)}
  </div>;
}

const empty = { url: "", style: "", menu: "", notes: "" };
type Attempt = { content: string; key: string; post?: number; uploadKey: string };
type Props = { open: boolean; close: () => void; tenant: string; onState: (value: "busy" | "editing" | "") => void };

export default function DesignRequest({ open, close, tenant, onState }: Props) {
  const [brief, setBrief] = useState<DesignBrief>(empty);
  const [files, setFiles] = useState<File[]>([]);
  const [history, setHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [partial, setPartial] = useState(false);
  const attempt = useRef<Attempt | undefined>(undefined);
  const locked = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error && open && !history) alert.current?.scrollIntoView({ block: "nearest" }); }, [error, open, history]);
  const cache = useQueryClient();
  const dirty = files.length > 0 || Object.values(brief).some(Boolean);
  useEffect(() => { onState(busy ? "busy" : dirty ? "editing" : ""); }, [onState, busy, dirty]);

  const update = (field: keyof DesignBrief, value: string) => {
    setBrief(prev => ({ ...prev, [field]: value }));
    setError("");
  };
  const add = (incoming: FileList) => {
    if (partial || locked.current) return;
    const next = [...files, ...Array.from(incoming)];
    if (next.length > 3) return setError("이미지는 최대 3장까지 첨부할 수 있습니다.");
    if (next.some(file => !["image/jpeg", "image/png", "image/webp"].includes(file.type)
      || !/\.(jpe?g|png|webp)$/i.test(file.name) || !file.size || file.size > 5 * 1024 * 1024)) {
      return setError("장당 5MB 이하인 JPG, PNG, WebP 이미지를 선택해 주세요.");
    }
    setError("");
    setFiles(next);
  };
  const reset = () => {
    setBrief(empty);
    setFiles([]);
    setPartial(false);
    setError("");
    attempt.current = undefined;
  };
  const send = async () => {
    if (locked.current) return;
    if (brief.url.trim() && !referenceUrl(brief.url)) return setError("참고 주소는 로그인 정보가 없는 http 또는 https 전체 주소로 입력해 주세요.");
    const text = designContent(brief);
    if (!text && !files.length) return setError("참고 주소, 이미지, 요청 내용 중 하나 이상을 입력해 주세요.");
    const content = text || "첨부한 이미지를 참고해 주세요.";
    if (content.length > 10000) return setError("요청 내용이 너무 깁니다. 글을 조금 줄여 주세요.");
    if (attempt.current?.content !== content) {
      attempt.current = { content, key: createClientRequestKey(), uploadKey: createClientRequestKey() };
    }
    const current = attempt.current;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      if (!current.post) {
        const ticket = await createSupportTicket(api, {
          type: "feedback", subject: DESIGN_SUBJECT, content, idempotency_key: current.key,
        });
        if (!ticket.id || ticket.tenant_code !== tenant || !isDesignRequest(ticket)) throw new Error();
        current.post = ticket.id;
      }
      if (files.length) {
        const uploaded = await uploadCommunityPostAttachments(api, current.post, files, current.uploadKey);
        if (uploaded.length !== files.length) throw new Error();
      }
      reset();
      setSent(true);
      setHistory(true);
    } catch {
      setPartial(!!current.post);
      setError(current.post
        ? "요청 본문은 접수됐지만 이미지 첨부를 확인하지 못했습니다. 이미지만 다시 보내 주세요."
        : "접수를 확인하지 못했습니다. 요청 내역을 확인하거나 같은 내용으로 다시 시도해 주세요.");
    } finally {
      if (current.post) void cache.invalidateQueries({ queryKey: feedbackKey });
      locked.current = false;
      setBusy(false);
    }
  };

  return <AdminModal open={open} noMinimize trapFocus closeDisabled={busy} size="wide" onClose={close}>
    <ModalHeader title="맞춤 디자인 요청" description="같은 학원 교직원과 개발팀이 볼 수 있습니다. 개인정보나 비공개 접속 정보는 제외해 주세요." />
    <ModalBody>
      <div className={styles.body}>
        <div className={styles.switcher}>
          <button type="button" disabled={busy} aria-pressed={!history} onClick={() => { setHistory(false); setSent(false); }}>요청 작성</button>
          <button type="button" disabled={busy} aria-pressed={history} onClick={() => setHistory(true)}>요청 내역</button>
        </div>
        {history ? <>
          {sent && <div className={styles.receipt} role="status">디자인 요청을 접수했습니다. 답변은 이곳에서 확인하세요.</div>}
          <History tenant={tenant} />
        </> : <div className={styles.write}>
          <section className={styles.samples}>
            <strong>참고할 템플릿 찾기</strong>
            <p>마음에 드는 디자인의 주소를 복사해 주세요. 글이나 사진만 보내셔도 됩니다.</p>
            <TemplateLinks />
          </section>
          <fieldset disabled={busy || partial} className={styles.fields}>
            <label>참고 주소<input value={brief.url} inputMode="url" autoComplete="off" maxLength={2048} placeholder="https://" onChange={e => update("url", e.target.value)} /></label>
            <div className={styles.drop} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); add(e.dataTransfer.files); }}>
              <input hidden type="file" ref={fileInput} aria-label="참고 이미지" accept="image/jpeg,image/png,image/webp" multiple
                onChange={e => { if (e.target.files) add(e.target.files); e.target.value = ""; }} />
              <div className={styles.line}>
                <Button leftIcon={<ImagePlus size={ICON_FOR_BUTTON.sm} />} onClick={() => fileInput.current?.click()}>이미지 추가 ({files.length}/3)</Button>
                <small><span className={styles.dropTip}>여기에 사진을 끌어다 놓아도 됩니다. </span>장당 5MB 이하 JPG, PNG, WebP</small>
              </div>
              {files.map((file, index) => <Photo key={index} file={file} remove={() => {
                setFiles(files.filter((_, i) => i !== index));
                setError("");
              }} />)}
            </div>
            <div className={styles.columns}>
              <label>분위기와 색상<input value={brief.style} maxLength={300} placeholder="예) 차분한 남색에 흰 배경" onChange={e => update("style", e.target.value)} /></label>
              <label>메뉴와 기능<input value={brief.menu} maxLength={500} placeholder="예) 강사 소개, 시간표, 상담 예약" onChange={e => update("menu", e.target.value)} /></label>
            </div>
            <label>추가 요청<textarea rows={3} maxLength={2000} value={brief.notes} placeholder="예) 첫 화면에 강사 사진과 수업 일정을 나란히 보여 주세요." onChange={e => update("notes", e.target.value)} /></label>
          </fieldset>
          <p>개발팀이 검토한 뒤 요청 내역에 답변을 남깁니다. 홈페이지는 자동으로 바뀌지 않습니다.</p>
          {error && <div role="alert" className={styles.problem} ref={alert}>{error}
            {partial && <Button size="sm" onClick={() => {
              if (window.confirm("접수된 요청은 남습니다. 보내지 못한 이미지 첨부를 중단할까요?")) { reset(); setHistory(true); }
            }}>첨부 중단</Button>}
          </div>}
        </div>}
      </div>
    </ModalBody>
    <ModalFooter right={<>
      <Button disabled={busy} onClick={close}>편집기로 돌아가기</Button>
      {!history && <Button intent="primary" loading={busy} onClick={() => void send()}>{busy ? "보내는 중…" : partial ? "이미지만 다시 보내기" : "요청 보내기"}</Button>}
    </>} />
  </AdminModal>;
}
