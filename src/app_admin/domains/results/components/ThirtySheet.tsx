import { assessmentKeys } from "@/shared/api/assessmentKeys";
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "@/shared/api/axios";
import { Button } from "@/shared/ui/ds";
import { readThirty } from "./readThirty";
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

async function openScan(file:File, canvas:HTMLCanvasElement){
  if(file.size>25*1024*1024) throw new Error("25MB 이하 파일을 선택하세요.");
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
  return readThirty(ctx.getImageData(0,0,canvas.width,canvas.height));
}

export default function ThirtySheet({examId,disabled,onPrepare}:{
  examId:number;disabled:boolean;onPrepare:(file:File,revision:string)=>void;
}){
  const [id,setId]=useState(0);
  const [choices,setChoices]=useState<string[]>([]);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const canvas=useRef<HTMLCanvasElement>(null);
  const roster=useQuery({queryKey:assessmentKeys.roster(examId),queryFn:()=>loadStudents(examId),retry:false});
  const student=roster.data?.find(r=>r.id===id);
  const identical=student && roster.data?.filter(r=>r.name===student.name).length !== 1;
  async function scan(file:File){
    if(!canvas.current)return;
    setBusy(true);setChoices([]);setMessage("");setId(0);
    try {setChoices(await openScan(file,canvas.current));}
    catch(e) {setMessage(e instanceof Error ? e.message : "원본 파일을 다시 확인하세요.");}
    finally{setBusy(false);}
  }
  async function prepare(){
    if(!student || identical || choices.length!==30 || choices.some(c=>!c))return;
    setBusy(true);setMessage("");
    try {
      const {correct,revision}=await currentSheetKey(examId);
      const {createWorkbook,addArrayWorksheet}=await import("@/shared/utils/excelWorkbook");
      const book=createWorkbook();
      addArrayWorksheet(book,"모의고사",[
        ["수강등록ID","응시 여부",...choices.map((_,i)=>i+1)],
        [student.id,"응시",...choices.map((c,i)=>c===correct[i]?"O":"X")],
      ]);
      const bytes=await book.xlsx.writeBuffer();
      onPrepare(new File([bytes],"정성원_모의고사_30문항.xlsx",{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),revision);
    }catch(e){setMessage(e instanceof Error?e.message:"정답 확인에 실패했습니다. 다시 시도하세요.");}
    finally{setBusy(false);}
  }
  const missing=choices.filter(c=>!c).length;
  return <fieldset disabled={disabled || busy} className={styles.box}>
    <legend>정성원 모의고사 · 30문항</legend>
    <p>답란 20개와 10개가 나란히 있는 가로 양식입니다. 1명씩 네 모서리가 보이는 스캔을 선택하세요. 원본과 연락처는 전송하지 않습니다.</p>
    <input type="file" accept="image/png,image/jpeg,application/pdf" aria-label="30문항 OMR 스캔" onChange={e=>{
      const file=e.target.files?.[0]; if(file)void scan(file); e.target.value="";
    }} />
    {busy && <p role="status">답안 확인 중…</p>}
    {message && <p role="alert">{message}</p>}
    <div className={styles.sheet} hidden={!choices.length}><canvas ref={canvas} aria-label="학생 답안지 원본" /></div>
    {choices.length>0 && <>
      {roster.isError ? <p role="alert">시험 명단을 불러오지 못했습니다. <Button size="sm" onClick={()=>void roster.refetch()}>다시 시도</Button></p>
        : roster.isLoading ? <p role="status">명단 확인 중…</p>
        : !roster.data?.length ? <p role="status">먼저 시험에 학생을 등록하세요.</p>
        : <label>답안지의 학생 <select value={id} onChange={e=>setId(Number(e.target.value))}>
          <option value={0}>학생 선택</option>
          {roster.data.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
        </select></label>}
      {identical && <p role="alert">이름, 학교와 강의가 같은 학생이 여럿입니다. 수강등록ID를 확인하고 전용 양식으로 반영하세요.</p>}
      <p role="status">{missing ? "빈칸·중복 등 확인할 문항 "+missing+"개" : "30문항을 원본과 대조하세요. 정오와 점수만 반영됩니다."}</p>
      <div className={styles.answers}>{choices.map((c,i)=><label key={i} data-missing={!c}>{i+1}번
        <select value={c} onChange={e=>setChoices(choices.map((old,k)=>k===i?e.target.value:old))}>
          <option value="">확인</option>{[1,2,3,4,5].map(v=><option key={v}>{v}</option>)}
        </select></label>)}</div>
      <Button size="sm" disabled={!!missing||!student||!!identical} onClick={()=>void prepare()}>대조 완료 · 채점 미리보기</Button>
    </>}
  </fieldset>;
}