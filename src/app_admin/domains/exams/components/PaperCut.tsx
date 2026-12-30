import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Button } from "@/shared/ui/ds";
import { applyDrag, clamp01, HANDLE_CURSOR, type DraftBox, type DragMode } from "@/shared/ui/assessment/cropGeometry";
import { openLocalPdf } from "@/shared/ui/assessment/manualPdfCrop";
import { uploadExamImage } from "../api/examAsset.api";
import styles from "./PaperCut.module.css";

type Props = {
  examId: number;
  initialFile?: File;
  initialPage?: number;
  imageRatio?: number;
  onSaveCut?: (file: File) => Promise<void>;
  items: { id: number; label: string; existing: boolean }[];
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onImage: (id: number, key: string, url: string) => void;
};
const cropLabels = { x:"왼쪽", y:"위", w:"너비", h:"높이" };
type Point = { x: number; y: number };

function PageNavigation({ page, count, busy, onChange }: {
  page: number;
  count: number;
  busy: boolean;
  onChange: (value: number) => void;
}) {
  const [input, setInput] = useState(String(page));
  const [invalid, setInvalid] = useState(false);
  function go() {
    const value = Number(input);
    if (!Number.isInteger(value) || value < 1 || value > count) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    onChange(value);
  }
  return <div className={styles.pages}>
    <Button type="button" size="sm" disabled={busy || page === 1} onClick={() => onChange(page - 1)}>이전 쪽</Button>
    <span aria-live="polite">{page} / {count}</span>
    <Button type="button" size="sm" disabled={busy || page === count} onClick={() => onChange(page + 1)}>다음 쪽</Button>
    <div className={styles.jump}>
      <input type="number" aria-label="이동할 쪽" min={1} max={count} inputMode="numeric"
        disabled={busy} value={input} aria-invalid={invalid}
        onChange={e => { setInvalid(false); setInput(e.target.value); }}
        onKeyDown={e => {
          if (e.key === "Enter") { e.preventDefault(); go(); }
        }} />
      <Button type="button" size="sm" disabled={busy} onClick={go}>쪽 이동</Button>
    </div>
    {invalid && <span role="alert">1~{count} 사이의 쪽 번호를 입력해 주세요.</span>}
  </div>;
}

export default function PaperCut({ examId, initialFile, initialPage, imageRatio = 1, items, busy, onBusy, onImage, onSaveCut }: Props) {
  const area = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{start: Point; mode: DragMode; box: DraftBox} | null>(null);
  const [file,setFile] = useState<File | null>(initialFile ?? null);
  const [page,setPage] = useState(initialPage ?? 1);
  const [count,setCount] = useState(0);
  const [ready,setReady] = useState(false);
  const [message,setMessage] = useState("");
  const [error,setError] = useState("");
  const [box,setBox] = useState<DraftBox | null>(null);
  const [id,setId] = useState(() => items.find(q=>!q.existing)?.id ?? items[0]?.id);
  const item = items.find(q => q.id === id);
  const pdf = useRef<ReturnType<typeof openLocalPdf> | null>(null);
  // One loading task per file. Page changes only cancel the previous canvas render.
  useEffect(() => {
    if (!file || file.size > 50 * 1024 * 1024 ||
        !(file.type === "application/pdf" || /\.pdf$/i.test(file.name))) return;
    const task = openLocalPdf(file);
    pdf.current = task;
    return () => {
      pdf.current = null;
      void task.then(doc => doc.loadingTask.destroy()).catch(() => undefined);
    };
  }, [file]);

  useEffect(() => {
    if (!file || !canvas.current) return;
    let active = true;
    let cancel: (() => void) | undefined;
    setError(""); setReady(false); setBox(null); setMessage("");
    const target = canvas.current;
    void (async () => {
      const layer = document.createElement("canvas");
      const ctx = layer.getContext("2d");
      if (!ctx || file.size > 50 * 1024 * 1024) throw new Error();
      if (pdf.current) {
        const doc = await pdf.current;
        if (!active) return;
        setCount(doc.numPages);
        if (page > doc.numPages) { setPage(1); return; }
        const source = await doc.getPage(page);
        if (!active) return;
        const base = source.getViewport({ scale:1 });
        const viewport = source.getViewport({ scale: Math.min(3, 3200 / Math.max(base.width, base.height)) });
        layer.width = Math.ceil(viewport.width); layer.height = Math.ceil(viewport.height);
        const render = source.render({canvas:layer, canvasContext:ctx, viewport});
        cancel = () => render.cancel();
        await render.promise;
        cancel = undefined;
      } else {
        const image = await createImageBitmap(file);
        if (!active) { image.close(); return; }
        setCount(1);
        const height = Math.max(1, Math.round(image.height * clamp01(imageRatio)));
        const scale = Math.min(1,3200/Math.max(image.width, height));
        layer.width = image.width * scale; layer.height = height * scale;
        ctx.drawImage(image,0,0,image.width,height,0,0,layer.width,layer.height); image.close();
      }
      if (!active) return;
      target.width = layer.width; target.height = layer.height;
      target.getContext("2d")!.drawImage(layer,0,0);
      setReady(true);
    })().catch(() => { if (active) setError("파일을 표시하지 못했습니다. 50MB 이하 PDF, JPG, PNG를 다시 선택하세요."); });
    return () => { active=false; cancel?.(); };
  },[file,page,imageRatio]);

  function point(e:PointerEvent) {
    const b = area.current!.getBoundingClientRect();
    return {x:clamp01((e.clientX-b.left)/b.width), y:clamp01((e.clientY-b.top)/b.height)};
  }
  function start(e:PointerEvent,mode:DragMode) {
    if (!ready || busy || e.button !== 0 || !e.isPrimary) return;
    e.stopPropagation();
    const p=point(e);
    const initial = mode==="draw" || !box ? { ...p,w:0,h:0,pageIndex:page-1 } : box;
    drag.current={start:p,mode,box:initial};
    area.current!.setPointerCapture(e.pointerId);
    setBox(initial);
  }
  async function attach() {
    if (!ready || !box || !item || busy || item.existing || !canvas.current) return;
    const source=canvas.current;
    onBusy(true); setError(""); setMessage("");
    try {
      const out=document.createElement("canvas");
      out.width=Math.round(source.width*box.w); out.height=Math.round(source.height*box.h);
      if (Math.min(out.width,out.height)<16) throw new Error();
      out.getContext("2d")!.drawImage(source,source.width*box.x,source.height*box.y,out.width,out.height,0,0,out.width,out.height);
      const blob=await new Promise<Blob|null>(resolve=>out.toBlob(resolve,"image/png"));
      if (!blob) throw new Error();
      const png = new File([blob],"question-"+item.id+".png",{type:"image/png"});
      if (onSaveCut) return await onSaveCut(png);
      const result = await uploadExamImage(examId,png);
      onImage(item.id,result.image_key,result.image_url);
      setMessage(item.label+" 문항에 넣었습니다. 아래에서 이미지를 확인한 후 이미지·해설을 저장하세요.");
      const next=items.find(q=>q.id!==id&&!q.existing);
      if(next) setId(next.id);
      setBox(null);
    } catch { setError("영역이 너무 작거나 업로드하지 못했습니다. 자른 부분을 확인하고 다시 시도하세요."); }
    finally { onBusy(false); }
  }
  return <section className={styles.editor} aria-label={onSaveCut ? "이미지 직접 자르기" : "문제지 직접 자르기"}>
    {!onSaveCut && <label>문제지 PDF 또는 사진 <input disabled={busy} type="file" accept="application/pdf,image/png,image/jpeg"
      onChange={e=>{const next=e.target.files?.[0]; if(next){setPage(1); setCount(0); setFile(next);} e.target.value="";}} /></label>}
    {file && <p className="break-all">열린 파일 · {file.name}</p>}
    <p>{onSaveCut ? "저장할 영역을 드래그하세요." : "문항을 선택하고 영역을 드래그하세요."} 모서리로 크기를 조절하고 안쪽을 끌어 옮길 수 있습니다.</p>
    {file && <><div className={styles.tools}>
      {count > 1 && <PageNavigation key={page} page={page} count={count} busy={busy} onChange={setPage} />}
      {!onSaveCut && <select aria-label="잘라 넣을 문항" value={id} disabled={busy} onChange={e=>setId(Number(e.target.value))}>
        {items.map(q=><option key={q.id} value={q.id}>{q.label}{q.existing?" · 이미지 있음":""}</option>)}
      </select>}
      <Button intent="primary" size="sm" disabled={busy||!ready||!item||item.existing||!box||box.w<.01||box.h<.01} onClick={()=>void attach()}>{onSaveCut ? "선택 영역 저장" : "선택 문항에 넣기"}</Button>
    </div>
    {item?.existing && <p>기존 이미지가 있습니다. 교체하려면 아래 목록에서 해당 이미지를 먼저 해제하세요.</p>}
    {message && <p role="status">{message}</p>}
    <div className={styles.paper} ref={area} hidden={!ready}
      onPointerDown={e=>start(e,"draw")} onLostPointerCapture={()=>{drag.current=null;}}
      onPointerMove={e=>{const d=drag.current; if(d && e.currentTarget.hasPointerCapture(e.pointerId)) setBox(applyDrag(d.mode,d.box,d.start,point(e)));}}>
      <canvas ref={canvas} aria-label="문제지 원본" />
      {box && <div className={styles.selection} onPointerDown={e=>start(e,"move")}
        /* eslint-disable-next-line no-restricted-syntax */
        style={{left:box.x*100+"%",top:box.y*100+"%",width:box.w*100+"%",height:box.h*100+"%"}}>
        {(Object.keys(HANDLE_CURSOR) as (keyof typeof HANDLE_CURSOR)[]).map(k=>
          <span key={k} data-handle={k} onPointerDown={e=>start(e,k)} />)}
      </div>}
    </div>
    {file && !ready && !error && <p role="status">이미지 준비 중…</p>}
    {ready && <Button size="sm" disabled={busy} onClick={()=>setBox({x:.05,y:.05,w:.9,h:.9,pageIndex:page-1})}>영역 초기화</Button>}
    {box && <div className={styles.metrics}>{(["x","y","w","h"] as const).map(k=><label key={k}>{cropLabels[k]}
      <input aria-label={cropLabels[k]+" %"} type="number" min="0" max="100" disabled={busy} value={Math.round(100*box[k])}
        onChange={e=>{const n=clamp01(Number(e.target.value)/100); const limit={x:1-box.w,y:1-box.h,w:1-box.x,h:1-box.y};
          setBox({...box,[k]:Math.min(n,limit[k])});}} />%</label>)}</div>}
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
