import { assessmentKeys } from "@/shared/api/assessmentKeys";
import { useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "@/shared/api/axios";
import { Button } from "@/shared/ui/ds";
import { photoMarks } from "@/shared/ui/assessment/weeklyOmrChoices";
import { readThirtyDetails } from "./readThirty";
import { currentSheetKey } from "@admin/domains/exams/public/currentSheetKey";
import styles from "./ThirtySheet.module.css";

async function loadStudents(examId:number){
  const {readFirstWorksheetRows} = await import("@/shared/utils/excelWorkbook");
  const {data} = await api.get<Blob>("/results/admin/exams/"+examId+"/result-import/template/",{responseType:"blob"});
  const sheet=await readFirstWorksheetRows(new File([data],"roster.xlsx"));
  const header=sheet.findIndex(row=>row[0]==="수강등록ID" && row[2]==="이름");
  if(header<0) throw new Error("시험 명단의 양식을 확인해 주세요.");
  return sheet.slice(header+1).filter(row=>Number.isSafeInteger(row[0]) && Number(row[0])>0)
    .map(row=>({id:Number(row[0]),name:[row[2],row[1],row[5]].filter(Boolean).join(" · ")}));
}

async function openScan(file:File){
  if(file.size>25*1024*1024) throw new Error("25MB 이하 파일을 선택하세요.");
  const canvas = document.createElement("canvas");
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  if(!ctx)throw new Error("이미지를 열 수 없습니다.");
  if(file.type==="application/pdf" || file.name.toLowerCase().endsWith(".pdf")){
    const {openLocalPdf}=await import("@/shared/ui/assessment/manualPdfCrop");
    const doc=await openLocalPdf(file);
    try{
      if(doc.numPages!==1)throw new Error("답안지는 학생별로 한 장씩 선택하세요.");
      const page=await doc.getPage(1);
      const size=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:2340/Math.max(size.width,size.height)});
      canvas.width=Math.round(viewport.width);canvas.height=Math.round(viewport.height);
      await page.render({canvas,canvasContext:ctx,viewport}).promise;
    }finally{await doc.loadingTask.destroy();}
  }else{
    const source=await createImageBitmap(file);
    try{
      const scale=Math.min(1,2600/Math.max(source.width,source.height));
      canvas.width=source.width*scale;canvas.height=source.height*scale;
      ctx.drawImage(source,0,0,canvas.width,canvas.height);
    }finally{source.close();}
  }
  const details = readThirtyDetails(ctx.getImageData(0,0,canvas.width,canvas.height));
  if (details.choices.length !== 30 || details.rows.length !== 30 ||
    details.choices.some(choice => !/^[1-5]?$/.test(choice))) {
    throw new Error("30문항의 답란을 확인할 수 없습니다. 답안지 전체를 다시 스캔해 주세요.");
  }
  return { canvas, ...details };
}

type Scan = Awaited<ReturnType<typeof openScan>>;

// The detector's rectangles refer to the source pixels, even for a sideways page.
function ScanImage({ scan, index }: { scan: Scan; index?: number }) {
  const target = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const output = target.current;
    const ctx = output?.getContext("2d");
    if (!output || !ctx) return;
    const source = scan.canvas;
    const { x, y, width, height } = index === undefined
      ? { x: 0, y: 0, width: source.width, height: source.height }
      : scan.rows[index];
    const sideways = scan.rotation === 90 || scan.rotation === 270;
    output.width = Math.ceil(sideways ? height : width);
    output.height = Math.ceil(sideways ? width : height);
    ctx.translate(output.width / 2, output.height / 2);
    ctx.rotate(scan.rotation * Math.PI / 180);
    ctx.drawImage(source, x, y, width, height, -width / 2, -height / 2, width, height);
  }, [scan, index]);
  return <canvas ref={target} role="img" aria-label={index === undefined ? "학생 답안지 원본" : `원본 ${index + 1}번 답란`} />;
}

export default function ThirtySheet({examId,disabled,onPrepare}:{
  examId:number;disabled:boolean;onPrepare:(file:File,revision:string)=>void;
}){
  const [id,setId]=useState(0);
  const [source,setSource]=useState<Scan | null>(null);
  const [choices,setChoices]=useState<string[]>([]);
  const [reviewOnly,setReviewOnly]=useState(false);
  const [checked,setChecked]=useState(false);
  const [zoom,setZoom]=useState(false);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const roster=useQuery({queryKey:assessmentKeys.roster(examId),queryFn:()=>loadStudents(examId),retry:false});
  const student=roster.data?.find(r=>r.id===id);
  const identical=student && roster.data?.filter(r=>r.name===student.name).length !== 1;
  const missing = choices.filter(c => !c).length;
  const review = (i: number) => !source?.choices[i] || source.choices[i] !== choices[i];
  const reviewCount = choices.filter((_, i) => review(i)).length;
  const filtered = reviewOnly && reviewCount > 0;
  const special = photoMarks.map(({value, label}) => {
    const count = choices.filter(c => c === value).length;
    return count ? `${label} ${count}개` : "";
  }).filter(Boolean).join(" · ");
  const canPrepare = !!source && roster.isSuccess && !!student && !identical &&
    choices.length === 30 && choices.every(c => /^[1-5*-]$/.test(c)) && (!special || checked);

  // An Excel upload, navigation or a roster change can overtake key lookup or workbook creation.
  const revisionGuard = useRef(0);
  useLayoutEffect(() => () => { revisionGuard.current++; }, [disabled, examId, student, identical, roster.isSuccess]);
  async function scan(file:File){
    if(disabled || busy)return;
    setBusy(true);setMessage("");
    try {
      const result = await openScan(file);
      // Only replace the reviewed sheet after the new scan is readable.
      setSource(result);
      setChoices(result.choices);
      setId(0);setChecked(false);setReviewOnly(false);setZoom(false);
    } catch(e) {
      const problem = e instanceof Error ? e.message : "원본 파일을 다시 확인하세요.";
      setMessage(source ? problem + " 기존 답안지와 수정 내용은 유지했습니다." : problem);
    }
    finally{setBusy(false);}
  }
  async function prepare(){
    if(disabled || busy || !student || !canPrepare)return;
    const guard = revisionGuard.current;
    setBusy(true);setMessage("");
    try {
      const {correct,revision}=await currentSheetKey(examId);
      const {createWorkbook,addArrayWorksheet}=await import("@/shared/utils/excelWorkbook");
      const book=createWorkbook();
      addArrayWorksheet(book,"모의고사",[
        ["수강등록ID","응시 여부",...choices.map((_,i)=>i+1)],
        [student.id,"응시",...choices.map((c,i)=>/^[1-5]$/.test(c) && c===correct[i]?"O":"X")],
      ]);
      const bytes=await book.xlsx.writeBuffer();
      if (guard !== revisionGuard.current) throw new Error("학생이나 파일 상태가 바뀌었습니다. 최신 명단과 답안을 확인해 주세요.");
      onPrepare(new File([bytes],"정성원_모의고사_30문항.xlsx",{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),revision);
      setChecked(false);
    }catch(e){setMessage(e instanceof Error?e.message:"정답 확인에 실패했습니다. 다시 시도하세요.");}
    finally{setBusy(false);}
  }
  return <fieldset disabled={disabled || busy} className={styles.box}>
    <legend>정성원 모의고사 · 30문항</legend>
    <p>답란 20개와 10개가 나란히 있는 가로 양식입니다. 1명씩 네 모서리가 보이는 스캔을 선택하세요. 원본과 연락처는 전송하지 않습니다.</p>
    <input type="file" accept="image/png,image/jpeg,application/pdf" aria-label="30문항 OMR 스캔" onChange={e=>{
      const file=e.target.files?.[0]; if(file)void scan(file); e.target.value="";
    }} />
    {busy && <p role="status">답안 확인 중…</p>}
    {message && <p role="alert">{message}</p>}
    {source && <>
      <div className={styles.toolbar}>
      {roster.isError ? <p role="alert">시험 명단을 불러오지 못했습니다. <Button size="sm" onClick={()=>void roster.refetch()}>다시 시도</Button></p>
        : roster.isLoading ? <p role="status">명단 확인 중…</p>
        : !roster.data?.length ? <p role="status">먼저 시험에 학생을 등록하세요.</p>
        : <label className={styles.student}>답안지의 학생 <select value={student ? id : 0} onChange={e=>{setId(Number(e.target.value));setChecked(false);}}>
          <option value={0}>학생 선택</option>
          {roster.data.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
        </select></label>}
        <Button size="sm" aria-pressed={zoom} onClick={()=>setZoom(!zoom)}>{zoom ? "원본 전체 보기" : "원본 확대"}</Button>
      </div>
      {identical && <p role="alert">이름, 학교와 강의가 같은 학생이 여럿입니다. 수강등록ID를 확인하고 전용 양식으로 반영하세요.</p>}
      <div className={styles.compare}>
        <div className={styles.sheet} data-zoom={zoom} tabIndex={0} role="region" aria-label="답안지 원본 보기">
          <ScanImage scan={source} />
        </div>
        <div className={styles.editor}>
          <div className={styles.toolbar}>
            <p role="status">{missing ? "빈칸·중복 등 확인할 문항 "+missing+"개" : "30문항을 원본과 대조하세요."}</p>
            {reviewCount > 0 && <Button size="sm" aria-pressed={filtered}
              onClick={()=>setReviewOnly(!filtered)}>{filtered ? "전체 보기" : `확인·수정만 보기 (${reviewCount})`}</Button>}
          </div>
          <p className={styles.guide}>무응답과 복수표시는 오답입니다. 흐리면 원본을 확대해 확인하세요.</p>
          <div className={styles.answers}>
            {choices.map((c,i) => {
              const detected = source.choices[i];
              if (filtered && !review(i)) return null;
              return <div key={i} className={styles.row} data-missing={!c} data-edited={!!c && c !== detected}>
                <span>{i+1}번</span>
                <ScanImage scan={source} index={i} />
                <div>
                  <select aria-label={`${i+1}번 답안`} value={c} onChange={e=>{
                    const value=e.target.value;
                    setChoices(choices.map((old,k)=>k===i?value:old));
                    setChecked(false);setMessage("");
                  }}>
                    <option value="">확인 필요</option>{[1,2,3,4,5].map(v=><option key={v}>{v}</option>)}
                    {photoMarks.map(mark=><option key={mark.value} value={mark.value}>{mark.label}</option>)}
                  </select>
                  {c && c !== detected && <small>{detected ? `판독 ${detected} → 수정` : "직접 확인"}</small>}
                </div>
              </div>;
            })}
          </div>
        </div>
      </div>
      <div className={styles.footer}>
        {special && !disabled && <label>
          <input type="checkbox" checked={checked} disabled={!!missing || !student || identical}
            onChange={e=>setChecked(e.target.checked)} />
          {special} 오답 처리를 확인했습니다.
        </label>}
        <Button size="sm" intent="primary" disabled={!canPrepare} onClick={()=>void prepare()}>대조 완료 · 채점 미리보기</Button>
      </div>
    </>}
  </fieldset>;
}
