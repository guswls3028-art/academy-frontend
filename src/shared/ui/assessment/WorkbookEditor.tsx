import { useProgram } from "@/shared/program";
import { useEffect, useRef, useState } from "react";
import { journalDefaults, type DocumentOptions, type PrintBoxes, type WorkbookForm, type WorkbookFormat } from "@/shared/api/contracts/wrongNoteDocument";
import { archiveWorkbookForm, downloadWorkbookSample, fetchWorkbookForms, saveWorkbookForm } from "@/shared/api/workbookForms";
import { useConfirm } from "@/shared/ui/confirm";
import { Button } from "@/shared/ui/ds";
import { AdminModal, ModalBody, ModalFooter, ModalHeader } from "@/shared/ui/modal";
import { downloadBlob } from "@/shared/utils/safeDownload";
import { extractApiError } from "@/shared/utils/extractApiError";
import { readWorkbook, type PageImage } from "./readWorkbook";
import { PlacementControls, PlacementSheet } from "./WorkbookPlacement";
import { PagePicture } from "./WorkbookPreview";
import styles from "./WorkbookOptions.module.css";

type Mode = "design" | "library" | "upload";
const modes = { design: "기본 디자인", library: "학원 공용", upload: "파일 가져오기" };
const maxBytes = 4 * 1024 * 1024;
const initialBoxes: PrintBoxes = { 문제: [0.09, 0.23, 0.82, 0.47] };
const formKind = { design: "기본 디자인", hwpx: "한글", pdf: "PDF" };

export default function WorkbookEditor({ value, onApply, onClose }: {
  value: DocumentOptions;
  onApply: (value: DocumentOptions, format?: WorkbookFormat, label?: string) => void;
  onClose: () => void;
}) {
  const confirm = useConfirm();
  const [items, setItems] = useState<WorkbookForm[]>([]);
  const [mode, setMode] = useState<Mode>(value.template_id ? "library" : "design");
  const [selected, setSelected] = useState(value.template_id);
  const [draft, setDraft] = useState<DocumentOptions>(() => {
    const copy = { ...value };
    delete copy.template_id;
    return copy;
  });
  const [name, setName] = useState("");
  const [fileName, setFileName] = useState("");
  const alert = useRef<HTMLDivElement | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [source, setSource] = useState<PageImage>();
  const [boxes, setBoxes] = useState<PrintBoxes>({});
  const [active, setActive] = useState("문제");
  const parsing = useRef<AbortController | null>(null);
  const item = items.find(row => row.id === selected);
  const pdf = source?.file.name.toLowerCase().endsWith(".pdf");
  const placement = { boxes, active, onChange: setBoxes };
  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetchWorkbookForms().then(data => { if (alive) setItems(data); })
      .catch(() => { if (alive) setError("공용 양식을 불러오지 못했습니다."); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; parsing.current?.abort(); };
  }, [reload]);

  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: "nearest" });
  }, [error]);

  function changeMode(next: Mode) {
    if (next === mode) return;
    if (mode === "upload") setFileName(name);
    setMode(next); setNote(""); setError(""); setName(next === "upload" ? fileName : "");
  }
  function choose(row: WorkbookForm) {
    setSelected(row.id);
    setError("");
    if (row.kind === "design") {
      setDraft({ ...journalDefaults, ...row.settings });
      setMode("design");
      setName("");
      setNote(row.name + " 양식을 불러왔습니다. 수정한 디자인은 새 이름으로 저장할 수 있습니다.");
    }
  }
  async function load(file?: File) {
    if (!file) return;
    setSource(undefined); setError(""); setNote(""); setActive("문제"); setName(""); setFileName("");
    setBoxes(/\.pdf$/i.test(file.name) ? initialBoxes : {});
    if (!/\.(pdf|hwpx?)$/i.test(file.name) || !file.size || file.size > maxBytes) {
      setError("4MB 이하의 HWP, HWPX 또는 PDF 파일을 선택하세요.");
      return;
    }
    setName(file.name.replace(/\.[^.]+$/, "").slice(0, 64));
    parsing.current?.abort();
    const controller = new AbortController();
    parsing.current = controller;
    setReading(true);
    try {
      const image = await readWorkbook(file, 1, controller.signal, true);
      if (controller.signal.aborted) return;
      if (image.file.size > maxBytes) return setError("변환한 파일이 4MB를 넘습니다. 양식에 들어간 그림을 줄여 주세요.");
      if (/\.pdf$/i.test(file.name) && image.count !== 1) return setError("PDF는 빈 양식 한 쪽만 저장해 선택하세요.");
      if (!image.marked && image.count !== 1) return setError("위치를 지정하려면 한글 양식을 한 쪽만 남겨 다시 저장하세요.");
      setSource(image);
      if (/\.hwp$/i.test(file.name)) setNote("HWP를 편집 가능한 HWPX로 변환했습니다. 표와 줄바꿈을 확인하세요.");
    } catch {
      if (!controller.signal.aborted) setError("파일을 열 수 없습니다. 암호를 해제하고 HWPX 또는 PDF로 다시 저장하세요.");
    } finally {
      if (!controller.signal.aborted) setReading(false);
    }
  }
  async function run(action: () => Promise<void>) {
    setBusy(true); setError(""); setNote("");
    try { await action(); }
    catch (e) { setError(extractApiError(e, "양식 작업을 마치지 못했습니다. 다시 시도해 주세요.")); }
    finally { setBusy(false); }
  }
  async function save() {
    const row = mode === "upload" && source
      ? await saveWorkbookForm(name.trim(), source.marked ? {} : { boxes }, source.file)
      : await saveWorkbookForm(name.trim(), draft);
    setItems(prev => [row, ...prev]);
    setName("");
    setMode("library"); setSelected(row.id);
    setNote(row.name + " 양식을 학원에 저장했습니다.");
    setSource(undefined); setFileName("");
  }
  async function archive(row: WorkbookForm) {
    if (!await confirm({ title: "공용 양식을 보관할까요?", message: "모든 교직원의 목록에서 사라집니다. 이미 요청한 문서는 그대로 생성됩니다.", confirmText: "보관" })) return;
    await run(async () => {
      await archiveWorkbookForm(row.id);
      setItems(prev => prev.filter(r => r.id !== row.id));
      if (row.id === selected) setSelected(undefined);
      if (value.template_id === row.id) onApply(draft);
      setNote("목록에서 보관했습니다.");
    });
  }
  function apply() {
    if (mode === "library" && item) {
      if (item.kind === "design") onApply({ ...journalDefaults, ...item.settings });
      else onApply({ ...draft, template_id: item.id }, item.kind, item.name);
    } else if (mode === "design") onApply(draft);
  }
  const canSave = !busy && !reading && !loading && name.trim() &&
    (mode === "design" || (source && (source.marked || boxes.문제)));
  const journal = draft.layout === "journal";
  const fileGuide = <div className={styles.stack}>
    <p>학생 정보가 없는 한 쪽짜리 한글 또는 PDF 양식 위에 문제와 해설을 배치하세요. 한 문항마다 같은 양식이 반복됩니다.</p>
    <p>한글은 한 구역으로 저장해 주세요. PDF는 회전과 주석이 없는 파일을 사용하세요.</p>
    <Button onClick={() => void run(async () => downloadBlob(await downloadWorkbookSample(), "오답노트_빈_양식.hwpx"))}>한글 빈 양식 받기</Button>
  </div>;
  return <AdminModal open size="xwide" zIndex={1150} onClose={onClose} closeDisabled={busy} noMinimize trapFocus>
    <ModalHeader title="오답노트 양식 편집" description="학원에 저장하면 강사와 조교가 함께 사용할 수 있습니다." />
    <ModalBody>
      <fieldset className={styles.form} disabled={busy}>
        <div className={styles.tabs}>
          {(Object.keys(modes) as Mode[]).map(m => <button key={m} type="button" aria-pressed={mode===m}
            disabled={reading} onClick={() => changeMode(m)}>{modes[m]}</button>)}
        </div>
        {error && <div ref={alert} role="alert" className={styles.error}>{error}
          {error === "공용 양식을 불러오지 못했습니다." &&
            <Button size="sm" onClick={() => { setError(""); setReload(n => n + 1); }}>다시 불러오기</Button>}
        </div>}
        {note && <p role="status" className={styles.notice}>{note}</p>}
        {mode === "library" ? <div className={styles.stack}>
          {loading ? <p role="status">공용 양식을 불러오는 중…</p>
            : !items.length ? <p>아직 저장한 양식이 없습니다. 기본 디자인을 꾸미거나 빈 양식을 가져오세요.</p>
            : items.map(row => <div className={styles.row} key={row.id}>
              <button type="button" aria-pressed={selected === row.id} onClick={() => choose(row)}>
                <strong>{row.name}</strong>
                <span>{formKind[row.kind]} · {row.kind === "design" ? "수정 가능" :
                  (row.settings.fields ?? Object.keys(row.settings.boxes ?? {})).join(" · ")}</span>
              </button>
              <Button size="sm" intent="ghost" aria-label={row.name + " 보관"} onClick={() => void archive(row)}>보관</Button>
            </div>)}
          {item && item.kind !== "design" && <p>선택한 원본에 맞춰 {formKind[item.kind]} 형식으로 출력됩니다. {item.settings.boxes ? "위치를 바꾸려면 파일 가져오기에서 원본을 다시 열어 새 이름으로 저장하세요." : "문서에 넣어 둔 표시를 사용합니다."}</p>}
        </div> : <div className={styles.columns} data-placement={mode === "upload" && source && !source.marked}>
          <div className={styles.stack}>
            {mode === "design" ? <>
              <label>구성<select value={draft.layout} onChange={e => setDraft({ ...draft, layout: e.target.value as DocumentOptions["layout"] })}>
                <option value="journal">한 문항씩 · 풀이형</option><option value="compact">문제와 해설 분리 · 모아보기</option>
              </select></label>
              <label>표지 제목<input type="text" maxLength={80} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
              {journal && <label>풀이 안내<input type="text" maxLength={60} value={draft.prompt ?? ""} placeholder={journalDefaults.prompt}
                onChange={e => setDraft({ ...draft, prompt: e.target.value })} /></label>}
              <label>강조색<input type="color" value={draft.accent} onChange={e => setDraft({ ...draft, accent: e.target.value })} /></label>
              <label>풀이 공간 {draft.writing_space_mm}mm<input type="range" min={0} max={60} step={1} value={draft.writing_space_mm}
                onChange={e => setDraft({ ...draft, writing_space_mm: Number(e.target.value) })} /></label>
            </> : <>
              <label>빈 양식 파일 · 최대 4MB
                <span className={styles.file}>
                  <span>{source ? source.file.name : "HWP · HWPX · PDF"}</span>
                  <strong>{source ? "파일 변경" : "파일 선택"}</strong>
                  <input aria-label="빈 양식 파일" type="file" accept=".pdf,.hwp,.hwpx" disabled={reading}
                    onChange={e => { void load(e.target.files?.[0]); e.target.value = ""; }} />
                </span>
              </label>
              {reading ? <p role="status">원본을 읽는 중…</p> : !source ? fileGuide :
                source.marked ? <p>기존 한글 양식의 문제 표시를 찾았습니다. 표와 문단에 넣어 둔 표시를 사용합니다.</p> :
                  <PlacementControls {...placement} onSelect={setActive} />}
            </>}
            <div className={styles.save}>
              <label>양식 이름<input type="text" maxLength={64} placeholder="예) 중등 독해 복습" value={name} onChange={e => setName(e.target.value)} /></label>
              {mode === "design" && <Button disabled={!canSave} onClick={() => void run(save)}>공용으로 저장</Button>}
            </div>
          </div>
          <div className={styles.proof}>
            {mode === "design" ? <DesignSample value={draft} /> :
              !source ? <p>원본을 선택하면 이곳에서 인쇄할 위치를 지정할 수 있습니다. 한글은 HWPX로, PDF는 PDF로 출력합니다.</p>
              : <div className={styles.stack}>
                <strong className={styles.fileInfo}>{pdf ? "PDF" : "한글(HWPX)"} · {source.marked ? "첫 쪽 미리보기" : "원본에 위치 지정"}</strong>
                {source.marked ? <PagePicture picture={source.picture} />
                  : <PlacementSheet {...placement} picture={source.picture} label={pdf ? "PDF" : "한글"} />}
              </div>}
          </div>
        </div>}
      </fieldset>
    </ModalBody>
    <ModalFooter right={<>
      <Button disabled={busy} onClick={onClose}>닫기</Button>
      {mode === "upload" ? <Button intent="primary" disabled={!canSave} loading={busy} onClick={() => void run(save)}>공용으로 저장</Button>
        : <Button intent="primary" disabled={busy || (mode === "library" && !item)} onClick={apply}>적용하기</Button>}
    </>} />
  </AdminModal>;
}

function DesignSample({ value }: { value: DocumentOptions }) {
  const { program } = useProgram();
  const journal = value.layout === "journal";
  const border = { borderColor: value.accent };
  const space = { height: value.writing_space_mm * 1.4 };
  return <div className={styles.sample}>
    <small>디자인 예시</small>
    <div className={styles.paper} style={border}>
      <span>{program?.display_name || "학원"}  /  오답노트</span>
      <strong>{value.title || "오답노트"}</strong>
      <b>김예시 · 3차시 · 5번</b>
      <p>다음 글의 주제로 가장 적절한 것은?</p>
      <div className={styles.lines} />
      {journal ? <>
        <span>RETRY {value.prompt || journalDefaults.prompt}</span>
        <div className={styles.memo} style={space} />
        <span>CHECK  정답 ③</span>
      </> : <p>문제를 먼저 모으고 정답과 해설은 뒤에 따로 싣습니다.</p>}
    </div>
  </div>;
}
