import { useRef, useState } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { isApiError } from "@/shared/api/axios";
import { extractApiError } from "@/shared/utils/extractApiError";
import { teacherCommsQueryKeys } from "@teacher/domains/comms/public/agent";
import type { TeacherTaskScope } from "@teacher/shared/hooks/useTeacherTaskScope";
import { confirmNotice, previewNotice, type Plan, type Preview } from "../agentApi";
import { SelectTarget, type Audience } from "./SelectTarget";
import s from "./TeacherAgentPage.module.css";

export default function AgentNotice({ scope, plan, lock }: {
  scope: TeacherTaskScope; plan: Plan; lock: (value: boolean) => void;
}) {
  const cache = useQueryClient();
  const [target, setTarget] = useState<Audience>();
  const [title, setTitle] = useState(plan.title || "");
  const [body, setBody] = useState(plan.content || "");
  const [preview, setPreview] = useState<Preview>();
  const [post, setPost] = useState<number>();
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const valid = !!title.trim() && !!body.trim() && title.length <= 120 && body.length <= 3000;
  async function submit() {
    if (!target || !valid || pending.current || !scope.current()) return;
    pending.current = true;
    setBusy(true);
    lock(true);
    setError("");
    try {
      if (preview) {
        const id = await confirmNotice(preview.token, scope.config);
        if (!scope.current()) return;
        setPost(id);
        void cache.invalidateQueries({ queryKey: teacherCommsQueryKeys.posts });
      } else {
        const result = await previewNotice({
          lecture_id: target.lecture_id, session_id: target.session_id,
          title: title.trim(), content: body.trim(),
        }, scope.config);
        if (scope.current()) setPreview(result);
      }
    } catch (error) {
      if (!scope.current()) return;
      const status = isApiError(error) ? error.response?.status : undefined;
      if (preview && (!status || status >= 500 || status === 408)) {
        setUncertain(true);
        setError("게시 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인하면 중복 게시되지 않습니다.");
      } else {
        setUncertain(false);
        setPreview(undefined);
        setError(extractApiError(error, "공지 대상과 내용을 확인한 뒤 다시 시도해 주세요."));
      }
    } finally {
      pending.current = false;
      setBusy(false);
      lock(false);
    }
  }

  if (post) return <div className={s.stack}>
    <h2 role="status">공지를 게시했습니다.</h2>
    <p>{target?.label} · {title}</p>
    <Link className={s.primary} to={"/workspace/mobile/comms?tab=notices&id=" + post}>게시된 공지 확인·수정·삭제</Link>
  </div>;
  if (!target) return <SelectTarget allowWhole scope={scope} onPick={setTarget} />;
  return <div className={s.stack}>
    {preview ? <>
      <h2>이 공지를 게시할까요?</h2>
      <dl className={s.paper}>
        <dt>강의</dt><dd>{preview.lecture_title}</dd>
        <dt>게시 위치</dt><dd>{preview.session_id === null ? "강의 전체"
          : "차시 · " + [preview.session_title || preview.order + "차시", preview.date].filter(Boolean).join(" · ")}</dd>
        <dt>공개 대상</dt>
        <dd><strong>이 강의 수강생 전체와 연결된 학부모</strong><span className={s.hint}>알림톡은 따로 발송하지 않습니다.</span></dd>
        <dt>제목</dt><dd><b>{preview.title}</b></dd>
        <dt>내용</dt><dd>{preview.content}</dd>
      </dl>
    </> : <>
      <div className={s.row}><b>{target.label}</b><button className={s.link} disabled={busy}
        onClick={() => { setError(""); setTarget(undefined); }}>대상 변경</button></div>
      <h2>어떤 내용을 전할까요?</h2>
      {(plan.title || plan.content) && <p className={s.hint}>AI 초안을 검토하고 날짜와 준비물이 정확한지 확인해 주세요.</p>}
      <label className={s.field}>공지 제목<input className={s.input} maxLength={120} disabled={busy} value={title}
        placeholder="예) 다음 수업 준비물" onChange={event => setTitle(event.target.value)} /></label>
      <label className={s.field}>공지 내용<textarea className={s.input} rows={6} maxLength={3000} disabled={busy}
        placeholder="학생에게 전달할 내용을 적어 주세요." value={body} onChange={event => setBody(event.target.value)} /></label>
      {!valid && <p className={s.hint}>제목은 120자, 내용은 3,000자 안에서 두 항목을 모두 작성해 주세요.</p>}
    </>}
    {error && <p role="alert" className={s.error}>{error}</p>}
    <div className={s.actions}>
      {preview && !uncertain && <button className={s.secondary} disabled={busy} onClick={() => { setPreview(undefined); setError(""); }}>수정</button>}
      {uncertain && <Link className={s.link} to="/workspace/mobile/comms?tab=notices">공지 목록 확인</Link>}
      <button className={s.primary} disabled={!valid || busy} onClick={() => void submit()}>
        {busy ? "확인 중…" : uncertain ? "같은 요청 다시 확인" : preview ? "확인하고 게시" : "공지 미리보기"}
      </button>
    </div>
  </div>;
}
