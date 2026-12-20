import { moved } from "./order";
/* eslint-disable no-restricted-syntax */
import { useRef, useState } from "react";
import type { LandingConfig, StudioLink } from "../types";
import { ALLOWED_COLORS } from "../types";
import { uploadLandingImage } from "../api";
import { bannerImages, DESTINATIONS, LABEL_LIMIT, LAYOUTS, MENU_LIMIT, studioMenu } from "../templates/studio";
import styles from "./LandingEditorPage.module.css";

export type UploadState = (running: boolean) => void;
export interface EditorProps {
  draft: LandingConfig;
  patch: (values: Partial<LandingConfig>) => void;
  uploading: UploadState;
}

export function Field({ label, value, change, max = 100, multiline = false, placeholder }: {
  label: string; value?: string; change: (value: string) => void; max?: number; multiline?: boolean; placeholder?: string;
}) {
  const props = { maxLength: max, value: value || "", placeholder };
  return <label className={styles.field}>{label}
    {multiline ? <textarea {...props} rows={3} onChange={e => change(e.target.value)} /> : <input {...props} onChange={e => change(e.target.value)} />}
  </label>;
}

export function Photo({ label, src, set, uploading }: {
  label: string; src?: string; set: (url: string) => void; uploading: UploadState;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState("");
  const [retry, setRetry] = useState<File>();
  const [busy, setBusy] = useState(false);
  async function upload(file?: File) {
    if (!file || busy || input.current?.matches(":disabled")) return;
    setRetry(undefined);
    if (!/\.(png|jpe?g|gif|webp)$/i.test(file.name) || file.size > 5 * 1024 * 1024) {
      setProblem("5MB 이하의 JPG, PNG, GIF, WebP 파일을 선택해 주세요.");
      return;
    }
    setProblem("");
    uploading(true);
    setBusy(true);
    try {
      const result = await uploadLandingImage(file, "asset");
      if (!result.url) throw new Error();
      set(result.url);
    } catch {
      setRetry(file);
      setProblem("사진을 올리지 못했습니다. 파일을 확인하거나 다시 시도해 주세요.");
    } finally {
      setBusy(false);
      uploading(false);
    }
  }
  return (
    <div className={styles.photo} onDragOver={e => e.preventDefault()}
      onDrop={e => { e.preventDefault(); if (!input.current?.matches(":disabled")) void upload(e.dataTransfer.files[0]); }}
      onPaste={e => { if (e.clipboardData.files.length) { e.preventDefault(); void upload(e.clipboardData.files[0]); } }}>
      <input ref={input} hidden aria-label={label} type="file" accept="image/jpeg,image/png,image/gif,image/webp"
        onChange={e => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
      <button type="button" onClick={() => input.current?.click()}>
        {src ? <img src={src} alt="" /> : <span aria-hidden>＋</span>}
        {label} {busy ? "업로드 중…" : src ? "교체" : "추가"}
      </button>
      {src && <button type="button" aria-label={label + " 빼기"} onClick={() => { setRetry(undefined); set(""); setProblem(""); }}>빼기</button>}
      {problem && <div role="alert">{problem} {retry && <button onClick={() => void upload(retry)}>재시도</button>}</div>}
    </div>
  );
}

export function Move({ index, count, label, move }: {
  index: number; count: number; label: string; move: (step: number) => void;
}) {
  return <>
    <button type="button" disabled={!index} aria-label={label + " 위로 이동"} onClick={() => move(-1)}>↑</button>
    <button type="button" disabled={index === count - 1} aria-label={label + " 아래로 이동"} onClick={() => move(1)}>↓</button>
  </>;
}

export function MenuEditor({ draft, patch }: Pick<EditorProps, "draft" | "patch">) {
  const studio = draft.studio;
  if (!studio) return <p>상단 메뉴를 바꾸려면 디자인에서 강사 소개형이나 수업 현장형을 선택해 주세요.</p>;
  const links = studio.menu;
  const save = (menu: StudioLink[]) => patch({ studio: { ...studio, menu } });
  return <>
    <h2>상단 메뉴</h2>
    <p>최대 {MENU_LIMIT}개까지 고를 수 있어요. 모바일에서는 옆으로 넘겨 볼 수 있어요.</p>
    {links.map((link, i) => {
      const dest = DESTINATIONS.find(d => d.key === link.key)!;
      return <div className={styles.row} key={link.key}>
        <label>{dest.label}
          <input aria-label={dest.label + " 메뉴 이름"} value={link.label} placeholder={dest.label} maxLength={LABEL_LIMIT}
            onChange={e => save(links.map(l => l === link ? { ...l, label: e.target.value } : l))} />
        </label>
        <Move index={i} count={links.length} label={dest.label} move={by => save(moved(links, i, by))} />
        <button disabled={links.length === 1} onClick={() => save(links.filter(l => l !== link))} aria-label={dest.label + " 메뉴 빼기"}>빼기</button>
      </div>;
    })}
    <p>메뉴 이름은 8자까지 입력할 수 있어요. 빈칸에는 기본 이름을 씁니다. 하나 이상 남겨 주세요.</p>
    {links.length < MENU_LIMIT && <div className={styles.choices}>
      {DESTINATIONS.filter(d => !links.some(l => l.key === d.key)).map(({ key, label }) =>
        <button key={key} onClick={() => save([...links, { key, label }])}>＋ {label}</button>)}
    </div>}
    <button onClick={() => save(studioMenu(undefined))}>기본 메뉴로 되돌리기</button>
  </>;
}

export function CoverFields({ draft, patch, uploading }: EditorProps) {
  const photos = bannerImages(draft);
  const save = (list: string[]) => patch({ hero_images: list, hero_image_url: list[0] || "" });
  const hero = draft.sections.find(s => s.type === "hero");
  const primary = hero?.hero_primary_cta || draft.hero_primary_cta;
  const action = (update: Partial<LandingConfig>) => patch({
    ...update, hero_primary_cta: undefined,
    sections: draft.sections.map(s => s.type === "hero" ? { ...s, hero_primary_cta: undefined } : s),
  });
  return <>
    <h2>첫 화면</h2>
    <Field label="학원명" value={draft.brand_name} change={brand_name => patch({ brand_name })} max={50} />
    <Field label="한 줄 소개" value={draft.tagline} change={tagline => patch({ tagline })} placeholder={hero?.title || "수업의 특징을 한 문장으로 적어 주세요"} />
    <Field label="소개글" multiline max={500} value={draft.subtitle} change={subtitle => patch({ subtitle })} placeholder={hero?.description} />
    <h3>대표 사진</h3>
    <p>{draft.studio ? LAYOUTS[draft.studio.layout].size : "가로형 사진 권장"} · 최대 6장</p>
    <p>JPG, PNG, GIF, WebP 각 5MB 이하. 사진을 끌어 놓거나 붙여 넣을 수 있어요.</p>
    {photos.map((src, i) => <div key={i} className={styles.row}>
      <Photo label={"사진 " + (i + 1)} src={src} uploading={uploading}
        set={url => save(photos.map((v, n) => n === i ? url : v).filter(Boolean))} />
      <Move index={i} count={photos.length} label={"사진 " + (i + 1)} move={by => save(moved(photos, i, by))} />
    </div>)}
    {photos.length < 6 && <Photo label="대표 사진" uploading={uploading} set={url => save([...photos, url])} />}
    <h3>로고와 강조색</h3>
    <Photo label="로고" uploading={uploading} src={draft.logo_url} set={logo_url => patch({ logo_url })} />
    <div className={styles.palette}>
      {ALLOWED_COLORS.map(({ label, value }) => <button key={value} title={label} aria-label={label}
        aria-pressed={draft.primary_color === value} style={{ backgroundColor: value }} onClick={() => patch({ primary_color: value })} />)}
    </div>
    <h3>대표 버튼</h3>
    <Field label="버튼 문구" max={30} value={primary?.label || draft.cta_text} change={cta_text => action({ cta_text, cta_link: primary?.variant === "matchup" ? "/landing/reports" : primary?.link || draft.cta_link })} />
    <label className={styles.field}>연결할 화면
      <select value={primary?.variant === "matchup" ? "/landing/reports" : primary?.link || draft.cta_link || "/login"}
        onChange={e => action({ cta_link: e.target.value, cta_text: primary?.label || draft.cta_text })}>
        <option value="/login">로그인</option>
        {DESTINATIONS.map(d => <option key={d.key} value={d.to}>{d.label}</option>)}
        <option value="/landing/reports">적중 보고서</option>
        {hero && draft.sections.some(s => s.type === "contact" && s.enabled) && <option value="/landing#contact">상담 문의</option>}
        {([primary?.link || draft.cta_link]).filter(link => link && !["/login", "/landing#contact", "/landing/reports", ...DESTINATIONS.map(d => d.to)].includes(link)).map(link => <option key={link} value={link}>기존 연결</option>)}
      </select>
    </label>
    <details><summary>직접 링크 입력</summary>
      <Field label="버튼 주소" value={primary?.link || draft.cta_link} max={500} change={cta_link => action({ cta_link })} placeholder="https://" />
    </details>
  </>;
}
