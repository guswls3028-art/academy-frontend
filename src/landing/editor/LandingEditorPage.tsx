import { useCallback, useEffect, useRef, useState } from "react";
import { useRouteLeaveGuard } from "@/shared/hooks/useRouteLeaveGuard";
import { useSearchParams, type To } from "react-router";
import { resolveTenantCode } from "@/shared/tenant";
import { useProgram } from "@/shared/program";
import { useConfirm } from "@/shared/ui/confirm";
import { fetchLandingAdmin, publishLanding, unpublishLanding, updateLandingDraft } from "../api";
import { VideoPublisherLink } from "../components/VideoLayout";
import type { HeroCarouselItem, LandingAdminResponse, LandingConfig, SectionType, StudioLayout, TemplateKey } from "../types";
import { SECTION_META } from "../types";
import { hasStudioContent, isStudio, LAYOUTS, safeLandingLink, studioMenu } from "../templates/studio";
import { CoverFields, MenuEditor } from "./StudioFields";
import ContentFields, { Organizer, PopupFields } from "./ContentFields";
import LivePreview from "./LivePreview";
import DesignRequest, { TemplateLinks } from "./DesignRequest";
import styles from "./LandingEditorPage.module.css";

const tabs = { design: "디자인", hero: "첫 화면", menu: "메뉴", hero_carousel: "게시물", popup: "팝업" };
const classic = { minimal_tutor: "기본 소개", academic_trust: "학습 관리", program_promo: "강좌 안내", premium_dark: "전용 다크" };

function staysInEditor(to: To) {
  const target = typeof to === "string" ? new URL(to, window.location.href).pathname : to.pathname ?? window.location.pathname;
  return target === "/workspace/settings/landing";
}

function normalize(config: LandingConfig): LandingConfig {
  return { ...config, studio: isStudio(config.studio) ? { ...config.studio, menu: studioMenu(config.studio) } : undefined };
}

function errorText(reason: unknown, fallback: string) {
  const data = (reason as { response?: { data?: { detail?: unknown } } })?.response?.data;
  const message = Array.isArray(data?.detail) ? data.detail[0] : data?.detail;
  return typeof message === "string" && message ? message : fallback;
}

function invalid(draft: LandingConfig, publish: boolean) {
  if (!draft.brand_name?.trim() && publish) return "첫 화면에서 학원명을 입력해 주세요.";
  const hero = draft.sections.find(s => s.type === "hero");
  const posts = draft.sections.find(s => s.type === "hero_carousel");
  const cards = (posts?.items ?? []) as HeroCarouselItem[];
  if (publish && !draft.sections.some(s => s.enabled && (!draft.studio || hasStudioContent(s)))) return "홈페이지에 표시할 모듈을 추가하고 내용을 입력해 주세요.";
  if (publish && posts?.enabled && cards.some(c => c.kind === "custom" && !c.title?.trim() && !c.subtitle?.trim() && !c.image_url)) {
    return "빈 게시물에 사진이나 글을 넣거나 삭제해 주세요.";
  }
  if (draft.cta_link === "/landing#contact" && !draft.sections.some(s => s.type === "contact" && s.enabled)) {
    return "문의 정보를 추가하거나 첫 화면에서 대표 버튼의 연결을 바꿔 주세요.";
  }
  const links = [draft.cta_link, hero?.hero_primary_cta?.link, draft.hero_primary_cta?.link, draft.notice_popup?.link, ...cards.map(c => c.cta_link)];
  if (links.some(link => link && !safeLandingLink(link))) return "버튼과 공지 링크를 확인해 주세요. 내부 경로 또는 https, tel, mailto 주소만 가능합니다.";
  return "";
}

export default function LandingEditorPage() {
  const [params] = useSearchParams();
  const prefill = Number(params.get("prefill_hero_post"));
  const [landing, setLanding] = useState<LandingAdminResponse>();
  const [draft, setDraft] = useState<LandingConfig>();
  const [template, setTemplate] = useState<TemplateKey>("minimal_tutor");
  const [reload, setReload] = useState(0);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState("");
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const [conflict, setConflict] = useState(false);
  const [area, setArea] = useState(prefill > 0 ? "hero_carousel" : "design");
  const [preview, setPreview] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestState, setRequestState] = useState<"busy" | "editing" | "">("");
  const { program, isLoading: programLoading, refetch: refreshProgram } = useProgram();
  const [checkingProgram, setCheckingProgram] = useState(false);
  const previousMenu = useRef<NonNullable<LandingConfig["studio"]>["menu"] | undefined>(undefined);
  const panel = useRef<HTMLDivElement>(null);
  const confirm = useConfirm();
  const approveLeave = useCallback(() => !busy && requestState !== "busy" && window.confirm(requestState
    ? "작성 중인 디자인 요청과 저장하지 않은 홈페이지 변경이 사라집니다. 이동할까요?"
    : "저장하지 않은 홈페이지 변경이 있습니다. 변경을 버리고 이동할까요?"), [busy, requestState]);
  useRouteLeaveGuard(dirty || !!busy || !!requestState, staysInEditor, approveLeave);
  const tenant = resolveTenantCode();
  const dedicated = tenant.ok && ["godmin", "hakwonplus", "9999"].includes(tenant.code);

  useEffect(() => {
    let current = true;
    fetchLandingAdmin().then(data => {
      if (!current) return;
      const config = normalize(data.draft_config);
      if (!data.updated_at && !data.is_published && !config.studio) {
        config.studio = { layout: "portrait", menu: studioMenu(undefined) };
      }
      previousMenu.current = undefined;
      setLanding(data);
      setTemplate(data.template_key);
      setDraft(config);
      setDirty(false);
      setConflict(false);
      setMessage("");
      setProblem("");
    }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [reload]);

  useEffect(() => {
    if (!dirty && !busy && !requestState) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy, requestState]);

  if (failed) return <div role="alert">홈페이지를 불러오지 못했습니다. <button onClick={() => { setFailed(false); setReload(n => n + 1); }}>다시 시도</button></div>;
  if (!landing || !draft) return <p role="status">홈페이지를 불러오는 중…</p>;

  const patch = (values: Partial<LandingConfig>) => {
    setDraft({ ...draft, ...values });
    setDirty(true);
    setMessage("");
    setProblem("");
  };
  const edit = (next: string) => {
    if (busy) return;
    setArea(next);
    setPreview(false);
    panel.current?.scrollTo(0, 0);
  };
  const select = (layout: StudioLayout) => {
    if (draft.studio?.layout === layout) return;
    patch({ studio: { layout, menu: draft.studio?.menu ?? previousMenu.current ?? studioMenu(undefined) } });
  };
  const props = { draft, patch, uploading: (active: boolean) => setBusy(active ? "사진 업로드 중…" : "") };
  const section = draft.sections.find(s => s.type === area);
  const run = async (action: "save" | "publish" | "stop") => {
    if (busy) return;
    const publish = action === "publish";
    const stop = action === "stop";
    const warning = stop ? "" : invalid(draft, publish);
    if (warning) { setProblem(warning); return; }
    if (stop && !(await confirm({ title: "홈페이지 게시를 중단할까요?", message: "공개 페이지가 닫히고 저장한 초안은 남습니다.", confirmText: "게시 중단", cancelText: "취소" }))) return;
    setProblem("");
    setMessage("");
    setBusy(stop ? "중단 중…" : "저장 중…");
    let fallback = stop ? "게시 중단에 실패했습니다. 다시 시도해 주세요." : "초안을 저장하지 못했습니다. 다시 시도해 주세요.";
    try {
      if (stop) {
        const result = await unpublishLanding(landing.updated_at ?? undefined);
        setLanding({ ...landing, ...result });
        setMessage("게시를 중단했습니다.");
        return;
      }
      let saved = landing;
      if (dirty || !landing.updated_at || !publish) {
        const config = normalize(draft);
        const response = await updateLandingDraft({ template_key: template, draft_config: config, expected_updated_at: landing.updated_at });
        saved = { ...landing, ...response };
        setLanding(saved);
        setDraft(normalize(saved.draft_config));
        setDirty(false);
        setMessage("초안이 저장되었습니다. 게시하면 공개 화면에 반영됩니다.");
      }
      if (publish) {
        if (!saved.updated_at) throw new Error();
        setBusy("게시 중…");
        fallback = "초안은 저장됐지만 게시하지 못했습니다. 다시 게시해 주세요.";
        const result = await publishLanding(saved.updated_at);
        setLanding({ ...saved, ...result, published_config: { ...saved.draft_config, template_key: template } });
        setMessage("게시했습니다. 공개 화면을 확인해 보세요.");
      }
    } catch (error) {
      if ((error as { response?: { status?: number } }).response?.status === 409) setConflict(true);
      setProblem(errorText(error, fallback));
    } finally {
      setBusy("");
    }
  };
  const choose = <div className={styles.layouts}>
    {(["portrait", "classroom"] as const).map(key =>
      <button key={key} aria-pressed={draft.studio?.layout === key} onClick={() => select(key)}>
        <span data-design={key} className={styles.mini} aria-hidden><i /><i /><i /></span>
        <strong>{LAYOUTS[key].title}</strong><small>{LAYOUTS[key].hint}</small>
      </button>)}
  </div>;
  const addMissing = (type: SectionType) => {
    patch({ sections: [...draft.sections, { type, order: Math.max(-1, ...draft.sections.map(s => s.order)) + 1, enabled: true, items: [] }] });
    edit(type);
  };
  const activeTab = area in tabs ? area : "design";

  return (
    <div className={styles.editor} data-preview={preview}>
      <header className={styles.bar}>
        <div className={styles.heading}>
          <div>
            <h1>홈페이지 꾸미기</h1>
            <small>{landing.is_published ? "현재 게시 중" : "아직 게시하지 않음"}</small>
          </div>
          <button type="button" className={styles.request} aria-haspopup="dialog"
            disabled={programLoading || checkingProgram} onClick={async () => {
            if (!program?.tenantCode) {
              setCheckingProgram(true);
              try { await refreshProgram(); } finally { setCheckingProgram(false); }
            }
            setRequestOpen(true);
          }}>
            {programLoading || checkingProgram ? "학원 확인 중…" : requestState ? "디자인 요청 이어 쓰기" : "맞춤 디자인 요청"}
          </button>
        </div>
        <div className={styles.actions}>
          {(busy || dirty) && <span className={styles.state} role="status">{busy || "저장 전"}</span>}
          <button className={styles.toggle} onClick={() => setPreview(!preview)}>{preview ? "편집" : "미리보기"}</button>
          <button disabled={!!busy} onClick={() => void run("save")}>초안 저장</button>
          <button disabled={!!busy} className={styles.primary} onClick={() => void run("publish")}>{landing.is_published ? "변경사항 게시" : "게시하기"}</button>
        </div>
      </header>
      {requestOpen && !program?.tenantCode && !checkingProgram && !programLoading &&
        <div role="alert" className={styles.error}>학원 정보를 불러오지 못했습니다. 맞춤 디자인 요청을 다시 눌러 주세요.</div>}
      {dedicated && <p className={styles.note}>이 주소는 전용 홈을 사용합니다. 여기서 게시한 설정은 공통 홈페이지에만 적용되며 전용 홈은 바뀌지 않습니다.</p>}
      {problem ? <div role="alert" className={styles.error}>{problem}</div> : message && <div role="status" className={styles.success}>{message}</div>}
      {conflict && <div className={styles.error}>다른 변경이 있습니다. 입력 내용을 따로 보관한 뒤 최신 초안을 확인하세요.
        <button onClick={async () => {
          if (!await confirm({ title: "최신 초안을 불러올까요?", message: "이 화면의 미저장 내용이 사라집니다.", confirmText: "불러오기", cancelText: "계속 편집" })) return;
          setReload(n => n + 1);
        }}>최신 초안 불러오기</button></div>}
      <div className={styles.work}>
        <fieldset disabled={!!busy} className={styles.controls}>
          <div className={styles.tabs}>
            {Object.entries(tabs).map(([key, label]) => <button type="button" aria-pressed={activeTab === key} key={key} onClick={() => edit(key)}>{label}</button>)}
          </div>
          <div className={styles.panel} ref={panel}>
            <div key={area} className={styles.fields}>
              {area === "design" ? <>
                <h2>템플릿 선택</h2>
                {choose}
                <p>템플릿을 바꿔도 사진과 글은 유지됩니다.</p>
                <section className={styles.references}>
                  <h3>국내외 템플릿 둘러보기</h3>
                  <TemplateLinks />
                  <p>원하는 디자인의 주소를 복사해 상단의 맞춤 디자인 요청으로 보내 주세요.</p>
                </section>
                {draft.studio && draft.sections.some(s => s.type === "hero" && !s.enabled) &&
                  <button onClick={() => edit("hero")}>숨긴 메인 배너 확인</button>}
                <details>
                  <summary>{draft.studio ? "기존 디자인 선택" : "현재 디자인 · " + classic[template]}</summary>
                  <div className={styles.choices}>
                    {(Object.keys(classic) as TemplateKey[]).filter(key => key !== "premium_dark" || (tenant.ok && tenant.code === "tchul")).map(key =>
                      <button key={key} aria-pressed={!draft.studio && template === key} onClick={() => { if (draft.studio) previousMenu.current = draft.studio.menu; setTemplate(key); patch({ studio: undefined }); }}>{classic[key]}</button>)}
                  </div>
                  <p>기존 디자인은 메뉴와 게시물 배치가 고정되어 있습니다.</p>
                </details>
                <Organizer draft={draft} patch={patch} edit={edit} />
                {!draft.sections.some(s => s.type === "notice") && <button onClick={() => addMissing("notice")}>공지 띠 추가</button>}
                <div className={styles.spread}>
                  <VideoPublisherLink manage />
                  {landing.is_published && <button onClick={() => void run("stop")}>게시 중단</button>}
                </div>
              </> : area === "hero" ? <>
                {section && !section.enabled && <button onClick={() => patch({ sections: draft.sections.map(s => s === section ? { ...s, enabled: true } : s) })}>숨긴 메인 배너 표시</button>}
                <CoverFields {...props} />
              </> : area === "menu" ? <>
                {!draft.studio && choose}<MenuEditor {...props} />
              </> : area === "popup" ? <PopupFields {...props} /> : <>
                <button onClick={() => edit("design")}>← 구성으로</button>
                {area === "hero_carousel" && !draft.studio && <><p>사진과 글을 게시물로 배치하려면 템플릿을 선택하세요.</p>{choose}</>}
                {section ? <ContentFields {...props} section={section} prefill={prefill} />
                  : area === "hero_carousel" && <button onClick={() => addMissing("hero_carousel")}>{SECTION_META.hero_carousel.label} 사용</button>}
              </>}
            </div>
          </div>
        </fieldset>
        <LivePreview draft={draft} template={template} edit={edit} expanded={preview} toggle={() => setPreview(!preview)} focus={area} />
      </div>
      <footer className={styles.foot}>
        {dirty && <button disabled={!!busy} onClick={async () => {
          if (!await confirm({ title: "저장 전 변경을 되돌릴까요?", message: "최근에 저장한 초안으로 돌아갑니다. 공개 화면은 바뀌지 않습니다.", confirmText: "되돌리기", cancelText: "취소" })) return;
          previousMenu.current = undefined;
          setDraft(normalize(landing.draft_config));
          setTemplate(landing.template_key);
          setDirty(false);
          setProblem("");
          edit("design");
        }}>변경 취소</button>}
        <span>초안은 게시할 때까지 방문자에게 보이지 않습니다.</span>
        {landing.is_published && <a href="/landing" target="_blank" rel="noreferrer">공개 화면 열기 ↗</a>}
      </footer>
      {program?.tenantCode && <DesignRequest key={program.tenantCode} tenant={program.tenantCode}
        open={requestOpen} close={() => setRequestOpen(false)} onState={setRequestState} />}
    </div>
  );
}
