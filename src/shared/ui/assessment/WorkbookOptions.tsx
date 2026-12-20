import { useProgram } from "@/shared/program";
import { isJeongseongwon } from "@/shared/tenant/jeongseongwon";
import type { DocumentOptions } from "@/shared/api/contracts/wrongNoteDocument";
import styles from "./WorkbookOptions.module.css";

export default function WorkbookOptions({value, onChange, disabled}: {
  value?: DocumentOptions; onChange: (options?: DocumentOptions) => void; disabled: boolean;
}) {
  const { program } = useProgram();
  if (!isJeongseongwon(program)) return null;
  return <fieldset className={styles.options} disabled={disabled}>
    <legend>오답노트 양식</legend>
    <label><input type="checkbox" checked={!!value} onChange={e=>onChange(e.target.checked
      ? { title:"정성원영어 오답노트",accent:"#713039",writing_space_mm:25 } : undefined)} /> 학원 양식으로 만들기</label>
    {value && <div>
      <label>표지 제목<input type="text" maxLength={80} value={value.title}
        onChange={e=>onChange({...value,title:e.target.value})} placeholder="오답노트" /></label>
      <label>강조색<input type="color" value={value.accent} onChange={e=>onChange({...value,accent:e.target.value})} /></label>
      <label>풀이 공간 {value.writing_space_mm}mm<input type="range" min="0" max="60" step="5" value={value.writing_space_mm}
        onChange={e=>onChange({...value,writing_space_mm:Number(e.target.value)})} /></label>
    </div>}
  </fieldset>;
}
