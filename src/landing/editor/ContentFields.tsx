import { moved } from "./order";
import { useEffect, useState } from "react";
import api, { type ApiRequestConfig } from "@/shared/api/axios";
import type { HeroCarouselItem, HitReportShowcaseItem, LandingSection, SectionType } from "../types";
import { SECTION_META } from "../types";
import { DESTINATIONS, hasStudioContent } from "../templates/studio";
import { SvgIcon } from "../templates/shared";
import { HitReportPicker, HitReportPublishedUntilEditor } from "./ReportFields";
import { Field, Move, Photo, type EditorProps } from "./StudioFields";
import styles from "./LandingEditorPage.module.css";

const icons = ["book", "chart", "users", "star", "shield", "clock", "check", "heart", "target", "award"];
const iconNames = ["책", "그래프", "사람", "별", "방패", "시계", "체크", "하트", "목표", "반짝임"];

export function Organizer({ draft, patch, edit }: Pick<EditorProps, "draft" | "patch"> & { edit: (type: SectionType) => void }) {
  const ordered = [...draft.sections].sort((a, b) => a.order - b.order);
  const active = ordered.filter(s => s.enabled);
  const inactive = ordered.filter(s => !s.enabled);
  const save = (sections: LandingSection[]) => patch({ sections: sections.map((s, order) => ({ ...s, order })) });
  return <div data-testid="landing-section-organizer" className={styles.organizer}>
    <div className={styles.spread}><h2>현재 보이는 모듈</h2><small>{active.length}개 모듈 사용 중</small></div>
    <p>순서를 바꾸거나 제목을 눌러 편집하세요. 뺀 내용은 보관됩니다.</p>
    <ol>
      {active.map((s, index) => {
        const label = SECTION_META[s.type].label;
        return <li key={s.type} data-section-type={s.type} className={styles.row}>
          <button className={styles.name} aria-label={label + " 내용 편집"} onClick={() => edit(s.type)}>{label}{draft.studio && !hasStudioContent(s) && <small>내용 필요</small>}</button>
          <Move index={index} count={active.length} label={label} move={by => save([...moved(active, index, by), ...inactive])} />
          <button title={label + " 빼기"} aria-label="홈페이지에서 빼기"
            onClick={() => save([...active.filter(a => a !== s), { ...s, enabled: false }, ...inactive])}>빼기</button>
        </li>;
      })}
    </ol>
    <h2>모듈 라이브러리</h2>
    {!inactive.length && <p>모든 모듈을 사용 중입니다.</p>}
    {inactive.map(s => <article key={s.type} data-section-type={s.type} className={styles.row}>
      <button className={styles.name} onClick={() => edit(s.type)}>{SECTION_META[s.type].label}</button>
      <button aria-label="홈페이지에 추가" onClick={() => save([...active, { ...s, enabled: true }, ...inactive.filter(a => a !== s)])}>＋ 추가</button>
    </article>)}
  </div>;
}

function PostChoice({ id, add }: { id: number; add?: () => void }) {
  const [title, setTitle] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    api.get("/community/landing/public-posts/", { params: { ids: id }, skipAuth: true } as ApiRequestConfig)
      .then(r => { if (current) setTitle(r.data?.posts?.find((p: { id: number }) => p.id === id)?.title || ""); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [id, retry]);
  if (failed) return <p role="alert">글을 가져오지 못했습니다. <button onClick={() => { setFailed(false); setRetry(i => i + 1); }}>다시 시도</button></p>;
  if (title === undefined) return <p>게시글 확인 중…</p>;
  if (!title) return <p>공개 가능한 교직원 게시글을 찾을 수 없습니다.</p>;
  return <div className={styles.spread}><strong>{title}</strong>{add && <button onClick={add}>이 글 추가</button>}</div>;
}

type Item = Record<string, string | number | string[] | undefined>;

export default function ContentFields({ draft, patch, uploading, section, prefill }: EditorProps & { section: LandingSection; prefill: number }) {
  const type = section.type;
  const update = (values: Partial<LandingSection>) => patch({
    sections: draft.sections.map(s => s.type === type ? { ...s, ...values } : s),
  });
  const contact = draft.contact || { phone: "", email: "", address: "" };
  const items = (section.items || []) as unknown as Item[];
  const save = (list: Item[]) => update({ items: list as unknown as LandingSection["items"] });
  const reports = (section.items || []) as HitReportShowcaseItem[];
  const cards = (section.items || []) as HeroCarouselItem[];
  const posts = type === "hero_carousel";
  const add = (item: Item) => {
    if (posts && !section.enabled && !items.length) update({ enabled: true, items: [item] as unknown as HeroCarouselItem[] });
    else save([...items, item]);
  };
  const canAdd = items.length < 12;
  const textOnly = type === "notice" || type === "about";

  return <>
    <h2>{SECTION_META[type].label}</h2>
    {!section.enabled && <div className={styles.note}>지금은 홈페이지에서 숨겨져 있습니다. <button onClick={() => update({ enabled: true })}>홈페이지에 표시</button></div>}
    {type === "contact" ? <>
      <Field label="대표 전화" value={contact.phone} change={phone => patch({ contact: { ...contact, phone } })} placeholder="학원 대표번호" />
      <Field label="이메일" value={contact.email} change={email => patch({ contact: { ...contact, email } })} />
      <Field label="주소" value={contact.address} change={address => patch({ contact: { ...contact, address } })} />
    </> : null}
    {!posts && type !== "testimonials" && <Field label="영역 제목" value={section.title} change={title => update({ title })} />}
    {(textOnly || ["instructor_profile", "hit_reports", "management_system", "process_timeline"].includes(type)) &&
      <Field label="내용" value={section.description} max={1500} multiline change={description => update({ description })} />}
    {type === "hit_reports" ? <>
      <HitReportPicker selectedIds={reports.map(x => x.report_id)}
        onChange={ids => update({ items: ids.map(id => reports.find(r => r.report_id === id) ?? { report_id: id }) })} />
      <HitReportPublishedUntilEditor items={reports} onChange={list => update({ items: list })} />
    </> : !textOnly && type !== "contact" && <>
      {posts && <>
        <p>공지나 수업 소식을 사진과 함께 올려 보세요. 사진은 가로 16:9가 잘 맞습니다.</p>
        {prefill > 0 && canAdd && !cards.some(c => c.kind === "post" && c.post_id === prefill) &&
          <PostChoice id={prefill} key={prefill} add={() => add({ kind: "post", post_id: prefill })} />}
      </>}
      {items.map((item, i) => {
        const assign = (key: string, value: string | string[]) => save(items.map((x, index) => index === i ? { ...x, [key]: value } : x));
        const text = (key: string, label: string, multiline = false, max = multiline ? 1000 : 100) =>
          <Field label={label} multiline={multiline} max={max} value={String(item[key] ?? "")} change={value => assign(key, value)} />;
        return <article key={i} className={styles.item}>
          <div className={styles.row}>
            <strong>{posts ? "게시물" : "항목"} {i + 1}</strong>
            <Move label={"항목 " + (i + 1)} count={items.length} index={i} move={by => save(moved(items, i, by))} />
            <button onClick={() => save(items.filter((_, n) => n !== i))}>삭제</button>
          </div>
          {posts && (item.kind === "post" ?
            <PostChoice id={Number(item.post_id)} key={Number(item.post_id)} /> :
            item.kind === "hit_report" ? <p>적중 보고서 · 공개된 결과만 표시됩니다.</p> : <>
              <Photo label="게시물 사진" src={String(item.image_url || "")} uploading={uploading} set={url => assign("image_url", url)} />
              {text("category", "분류", false, 16)}
              {text("title", "게시물 제목")}
              {text("subtitle", "게시물 내용", true)}
              <label className={styles.field}>연결할 메뉴
                <select value={String(item.cta_link || "")} onChange={e => assign("cta_link", e.target.value)}>
                  <option value="">링크 없음</option>
                  {DESTINATIONS.map(d => <option key={d.key} value={d.to}>{d.label}</option>)}
                  {item.cta_link && !DESTINATIONS.some(d => d.to === item.cta_link) && <option value={String(item.cta_link)}>기존 연결</option>}
                </select>
              </label>
              {item.cta_link && text("cta_label", "버튼 문구", false, 30)}
            </>)}
          {type === "instructor_profile" && <>
            <Photo label="프로필 사진" uploading={uploading} src={String(item.photo_url || "")} set={url => assign("photo_url", url)} />
            {text("name", "이름")}{text("title", "직함")}{text("bio", "강사 소개", true)}
            <Field label="경력 (한 줄에 하나씩)" multiline max={1000} value={Array.isArray(item.experience) ? item.experience.join("\n") : ""}
              change={value => assign("experience", value.split("\n"))} />
          </>}
          {(type === "features" || type === "management_system") && <div className={styles.choices}>
            {icons.map((icon, n) => <button key={icon} aria-pressed={icon === item.icon} aria-label={iconNames[n]}
              onClick={() => assign("icon", icon)}><SvgIcon name={icon} size={16} /></button>)}
          </div>}
          {type === "process_timeline" && text("step_label", "단계", false, 5)}
          {["features", "programs", "management_system", "process_timeline"].includes(type) && <>
            {text("title", "제목")}{text("description", "설명", true)}
            {type === "programs" && text("badge", "표시 문구", false, 20)}
          </>}
          {type === "faq" && <>{text("question", "질문")}{text("answer", "답변", true)}</>}
          {type === "testimonials" && <>{text("name", "이름")}{text("role", "구분")}{text("text", "후기", true)}</>}
        </article>;
      })}
      {canAdd ? <button className={styles.add} onClick={() => add(posts ? { kind: "custom", category: "공지" } : type === "instructor_profile" ? { experience: [] } : { icon: "book" })}>
        {posts ? "＋ 게시물 추가" : "＋ 항목 추가"}
      </button> : <p>최대 12개까지 등록할 수 있습니다.</p>}
      {posts && canAdd && <details><summary>적중 보고서 연결</summary>
        <HitReportPicker selectedIds={cards.flatMap(c => c.kind === "hit_report" && c.report_id ? [c.report_id] : [])}
          onChange={ids => {
            const keep = cards.filter(c => c.kind !== "hit_report" || (c.report_id && ids.includes(c.report_id)));
            const added = ids.filter(id => !cards.some(c => c.report_id === id)).map(report_id => ({ kind: "hit_report" as const, report_id }));
            update({ items: [...keep, ...added] });
          }} />
      </details>}
    </>}
  </>;
}

export function PopupFields({ draft, patch }: Pick<EditorProps, "draft" | "patch">) {
  const popup = draft.notice_popup ?? {};
  const update = (values: typeof popup) => patch({ notice_popup: { ...popup, ...values } });
  const expiry = new Date(popup.expire_at || "");
  const local = Number.isFinite(+expiry) ? new Date(+expiry - expiry.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
  return <>
    <h2>공지 팝업</h2>
    <label><input type="checkbox" checked={!!popup.enabled} onChange={e => update({ enabled: e.target.checked })} /> 처음 방문할 때 공지 표시</label>
    <Field label="공지 제목" value={popup.title} max={80} change={title => update({ title })} />
    <Field label="공지 내용" value={popup.content} max={1000} multiline change={content => update({ content })} />
    <Field label="연결 주소 (선택)" value={popup.link} max={500} change={link => update({ link })} placeholder="https://" />
    <label className={styles.field}>종료 일시 (선택)
      <input type="datetime-local" value={local} onChange={e => update({ expire_at: e.target.value ? new Date(e.target.value).toISOString() : undefined })} />
    </label>
  </>;
}
