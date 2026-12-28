import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Badge, ICON, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { academyDate, addDaysLocal } from "@/shared/utils/localDate";
import { extractApiError } from "@/shared/utils/extractApiError";
import { useConfirm } from "@/shared/ui/confirm";
import { useTeacherTaskScope, type TeacherTaskScope } from "@teacher/shared/hooks/useTeacherTaskScope";
import { Calendar, Camera, ChevronRight, ClipboardList, Clock, PenSquare, Plus, Send, Sparkles, Video } from "@teacher/shared/ui/Icons";
import { readPlan, startPlan, type Destination, type Intent, type Plan } from "../agentApi";
import { privateInput } from "../source";
import AgentNotice from "./AgentNotice";
import { SelectTarget, type Audience } from "./SelectTarget";
import { AgentRoster, AgentToday } from "./AgentRoster";
import s from "./TeacherAgentPage.module.css";

const AgentVideo = lazy(() => import("./AgentVideo"));
const AgentOmr = lazy(() => import("./AgentOmr"));
const quick = [
  { intent: "clinic_roster", label: "내일 클리닉 예약 명단 보여줘", icon: Calendar },
  { intent: "notice", label: "강의 공지 올려줘", icon: PenSquare },
  { intent: "video", label: "수업 영상 여러 개 올려줘", icon: Video },
  { intent: "omr", label: "OMR 등록하고 채점해 줘", icon: ClipboardList },
  { intent: "today", label: "오늘 처리할 일 알려줘", icon: Clock },
  { intent: "student", label: "사진으로 학생 등록할래", icon: Camera },
] as const;

function Manage({ scope, destination }: { scope: TeacherTaskScope; destination: Destination }) {
  const [target, setTarget] = useState<Audience>();
  if (destination === "scores" || destination === "attendance") {
    const name = destination === "scores" ? "성적" : "출결";
    if (!target) return <SelectTarget prompt={name + "을 입력할 강의를 골라 주세요."}
      scope={scope} allowWhole={false} onPick={setTarget} />;
    return <div className={s.stack}>
      <h2>{target.label}</h2>
      <Link className={s.primary} to={"/workspace/mobile/" + destination + "/" + target.session_id}>{name} 입력·수정 열기</Link>
      <button className={s.link} onClick={() => setTarget(undefined)}>차시 변경</button>
    </div>;
  }
  const [path, label, instructions] = {
    notices: ["comms?tab=notices", "기존 공지 관리", "공지를 선택하고 게시글 작업 메뉴에서 편집 또는 삭제를 확인하세요."],
    videos: ["videos", "기존 영상 관리", "제목으로 영상을 찾아 상세 화면의 메뉴에서 제목을 바꾸거나 삭제할 수 있습니다."],
    clinic: ["clinic", "클리닉 일정 관리", "클리닉 추가로 일정을 만들거나 기존 일정을 선택해 예약을 관리하세요."],
    students: ["students", "학생 관리", "학생을 검색해 상세 정보를 수정하거나 추가로 새 학생을 등록하세요."],
  }[destination];
  return <div className={s.stack}>
    <h2>{label}</h2><p>{instructions}</p>
    <Link className={s.primary} to={"/workspace/mobile/" + path}>{label} 열기</Link>
  </div>;
}

export default function TeacherAgentPage() {
  const scope = useTeacherTaskScope("agent");
  return scope ? <Workspace key={scope.key} scope={scope} /> : <p role="status">로그인 정보를 확인하고 있습니다…</p>;
}

function Workspace({ scope }: { scope: TeacherTaskScope }) {
  const [expired, setExpired] = useState(false);
  const [draft, setDraft] = useState("");
  const [approved, setApproved] = useState(false);
  const [posting, setPosting] = useState(false);
  const [ticket, setTicket] = useState(() => scope.read());
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [plan, setPlan] = useState<Plan>();
  const [locked, setLocked] = useState(false);
  const [request, setRequest] = useState("");
  const [links, setLinks] = useState<string[]>([]);
  const [sources, setSources] = useState<string[]>([]);
  const busy = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const confirm = useConfirm();
  const privacy = privateInput(draft);
  const localVideo = privacy.file && !/omr|답안지|채점/i.test(draft);
  const localChoice = privacy.file || privacy.contact;
  const canAsk = !!draft.trim() && !posting && !ticket && (privacy.file || (!privacy.contact && approved));

  useEffect(() => {
    function check() { if (!scope.current()) setExpired(true); }
    window.addEventListener("storage", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("storage", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [scope]);

  useEffect(() => {
    if (!ticket || expired) return;
    const controller = new AbortController();
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const current = () => !controller.signal.aborted && scope.current();
    async function checkJob() {
      try {
        const result = await readPlan(ticket, scope.config, controller.signal);
        if (!current()) return;
        if (result === "waiting") {
          if (Date.now() - started > 150_000) setError("요청이 지연되고 있습니다. 잠시 후 같은 결과를 확인해 주세요.");
          else timer = setTimeout(() => void checkJob(), 2000);
          return;
        }
        scope.forget();
        setTicket("");
        if (result === "failed") {
          setError("요청을 해석하지 못했습니다. 조금 더 구체적으로 적거나 아래 업무를 선택해 주세요.");
        } else {
          setPlan(result);
        }
      } catch {
        if (current()) setError("결과를 받지 못했습니다. 같은 요청의 결과를 다시 확인해 주세요.");
      }
    }
    void checkJob();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [scope, ticket, refresh, expired]);

  function choose(intent: Intent, label: string) {
    if (!scope.current() || busy.current || locked) return;
    setError("");
    setRequest(label);
    setPlan({ intent, text: "", date: intent === "clinic_roster" ? addDaysLocal(academyDate(), 1) : undefined });
    heading.current?.scrollIntoView({ block: "nearest" });
  }

  async function ask() {
    if (!canAsk || busy.current || !scope.current()) return;
    if (privacy.file) {
      if (localVideo) { setLinks(privacy.links); setSources(privacy.direct); }
      choose(localVideo ? "video" : "omr", localVideo ? "영상 등록" : "OMR 등록과 채점");
      return;
    }
    busy.current = true;
    setError("");
    setPosting(true);
    try {
      const id = await startPlan(draft.trim(), scope.config);
      if (!scope.current()) return;
      setRequest(draft.trim());
      scope.remember(id);
      setTicket(id);
    } catch (err) {
      if (scope.current()) setError(extractApiError(err, "AI에 연결하지 못했습니다. 입력을 유지했습니다. 아래 업무는 바로 시작할 수 있습니다."));
    } finally {
      busy.current = false;
      setPosting(false);
    }
  }

  async function reset() {
    if (locked || posting) return;
    if ((plan?.intent === "notice" || plan?.intent === "video") && !await confirm({
      title: "새 대화를 시작할까요?", message: "작성 중인 내용과 파일 선택이 사라집니다. 완료한 작업은 유지됩니다.", confirmText: "새 대화",
    })) return;
    scope.forget();
    setTicket("");
    setPlan(undefined);
    setRequest("");
    setDraft("");
    setLinks([]);
    setSources([]);
    setApproved(false);
    setError("");
    heading.current?.focus();
  }

  if (expired || !scope.current()) return <p role="alert">로그인 정보가 바뀌었습니다. 현재 계정으로 다시 열어 주세요.</p>;
  const active = !!ticket || !!plan;
  return <section className={s.page} aria-label="AI 업무 도우미">
    <header className={s.row}>
      <h1 tabIndex={-1} ref={heading} className={s.title}><Sparkles size={ICON.lg} />AI 업무 도우미<Badge tone="primary" size="xs">Beta</Badge></h1>
      {active && <button className={s.link} disabled={locked} onClick={() => void reset()}>
        <Plus size={ICON_FOR_BUTTON.sm} />새 대화
      </button>}
    </header>
    {active && <div className={s.dialogue}>
      {!!request && <p className={s.bubble}>{request}</p>}
      {ticket && (!error ? <p role="status">요청을 확인하고 있습니다…</p> :
        <div className={s.stack}>
          <p role="alert" className={s.error}>{error}</p>
          <button className={s.secondary} onClick={() => { setError(""); setRefresh(value => value + 1); }}>결과 다시 확인</button>
        </div>)}
      {plan && <div className={s.answer}>
        <Suspense fallback={<p role="status">업무 화면을 불러오고 있습니다…</p>}>
          {plan.intent === "notice" && <AgentNotice scope={scope} plan={plan} lock={setLocked} />}
          {plan.intent === "video" && <AgentVideo scope={scope} links={links} sources={sources} lock={setLocked} />}
          {plan.intent === "omr" && <AgentOmr scope={scope} lock={setLocked} />}
          {plan.intent === "clinic_roster" && <AgentRoster scope={scope} initial={plan.date} />}
          {plan.intent === "today" && <AgentToday />}
          {plan.intent === "manage" && plan.destination && <Manage scope={scope} destination={plan.destination} />}
          {plan.intent === "student" && <div className={s.stack}>
            <h2>학생 정보가 있는 사진을 준비해 주세요.</h2>
            <p>학생별로 수강·영상 권한·계정 안내를 확인하고 실행할 수 있습니다.</p>
            <Link className={s.primary} to="/workspace/mobile/assistant">학생 업무 도우미 열기 <Badge size="xs">Beta</Badge></Link>
          </div>}
          {plan.intent === "help" && <p>{plan.text}</p>}
          {locked && <p className={s.hint}>진행 중인 업무를 마치면 새 대화를 시작할 수 있습니다.</p>}
        </Suspense>
      </div>}
    </div>}
    {!active && <form className={s.compose} onSubmit={event => { event.preventDefault(); void ask(); }}>
      <h2>어떤 일을 도와드릴까요?</h2>
      <label className={s.composer}>
        <textarea aria-label="업무 요청" maxLength={1000} rows={3} value={draft} disabled={posting}
          placeholder="예) 금요일 수업에 공책을 챙겨 오라는 공지를 써 줘"
          onChange={event => { setDraft(event.target.value); setApproved(false); setError(""); }} />
      </label>
      <div className={s.row}>
        {!localChoice ? <label className={s.consent}>
          <input type="checkbox" checked={approved} disabled={posting} onChange={event => setApproved(event.target.checked)} />
          외부 AI로 보낼 요청에서 이름·연락처 등 개인정보를 제외했습니다.
        </label> : <p className={s.hint}>{privacy.file
          ? localVideo && (privacy.links.length || privacy.direct.length) ? "링크를 AI에 보내지 않고 영상 등록을 준비합니다." : "경로·링크는 AI에 보내지 않습니다. 다음 단계에서 파일을 직접 선택해 주세요."
          : "연락처나 개인 정보를 지우거나 아래에서 업무를 선택해 주세요."}</p>}
        <button type="submit" className={s.primary} disabled={!canAsk}>
          <Send size={ICON_FOR_BUTTON.sm} />{posting ? "요청 중…" : localChoice ? "계속" : "보내기"}
        </button>
      </div>
      {error && <p role="alert" className={s.error}>{error}</p>}
    </form>}
    {(!active || plan?.intent === "help") && <div className={s.stack}>
      <h2>바로 시작하기</h2>
      <p className={s.hint}>아래 업무는 외부 AI에 요청을 보내지 않습니다. 등록·게시 전에는 내용을 직접 확인합니다.</p>
      <div className={s.shortcuts}>
        {quick.map(({ intent, label, icon: Icon }) => <button key={intent} disabled={posting} className={s.choice}
          onClick={() => choose(intent, label)}>
          <Icon size={ICON.md} /><span>{label}</span><ChevronRight size={ICON.sm} />
        </button>)}
      </div>
    </div>}
  </section>;
}
