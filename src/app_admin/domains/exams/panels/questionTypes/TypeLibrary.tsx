import { useState } from "react";
import { Button } from "@/shared/ui/ds";
import { useConfirm } from "@/shared/ui/confirm";
import {
  definitionName, importTypes, inspectTypes, removeDefinition, saveDefinition, template,
  type Catalog, type Definition, type Preview, type TypeFields,
} from "../../api/questionTypes";
import styles from "./QuestionTypes.module.css";

const empty: TypeFields = { subject: "", unit: "", name: "" };
type Props = {
  catalog: Catalog;
  run: (operation: () => Promise<void>) => void;
  saved: (next: Catalog) => void;
  dirty: (edited: boolean) => void;
};

export function TypeLibrary({ catalog, run, saved, dirty }: Props) {
  const confirm = useConfirm();
  const [values, setValues] = useState(empty);
  const [edit, setEdit] = useState<Definition>();
  const [filter, setFilter] = useState("");
  const [preview, setPreview] = useState<{ file: File; plan: Preview }>();
  const visible = catalog.items.filter((item) => definitionName(item).toLowerCase().includes(filter.trim().toLowerCase()));
  const pending = !!(edit || values.subject || values.unit || values.name);
  const reset = () => {
    setValues(empty);
    setEdit(undefined);
    setPreview(undefined);
    dirty(false);
  };
  const read = (file: File) => run(async () => {
    setPreview(undefined);
    dirty(false);
    if (file.size > 2 * 1024 * 1024) throw new Error("2MB 이하의 파일을 선택해 주세요.");
    const plan = await inspectTypes(file);
    setPreview({ file, plan });
    dirty(true);
  });
  return <>
    <p>학원 전체에서 사용하는 사전입니다. 같은 이름도 과목과 단원으로 구분합니다.</p>
    <div className={styles.line}>
      {(["subject", "unit", "name"] as const).map((key, i) =>
        <label key={key} className={styles.grow}>{["과목 (선택)", "단원", "유형"][i]}
          <input className="ds-input" disabled={!!preview} value={values[key]} maxLength={i ? 100 : 60}
            onChange={(event) => {
              const next = { ...values, [key]: event.currentTarget.value };
              setValues(next);
              dirty(!!edit || Object.values(next).some(Boolean));
            }} />
        </label>)}
      <Button type="button" size="sm" intent="primary" disabled={!values.unit.trim() || !values.name.trim() || !!preview}
        onClick={() => run(async () => {
          if (edit?.usage_count && !await confirm({
            title: "유형 이름을 변경할까요?", message: `연결된 ${edit.usage_count}문항과 기존 분석에 새 이름이 표시됩니다.`,
            confirmText: "변경",
          })) return;
          const next = await saveDefinition(values, catalog.version, edit?.id);
          reset();
          setFilter("");
          saved(next);
        })}>{edit ? "수정 저장" : "유형 등록"}</Button>
      {pending && <Button type="button" size="sm" intent="ghost" onClick={reset}>입력 취소</Button>}
    </div>
    <details className={styles.excel}>
      <summary>엑셀 일괄 등록</summary>
      <p>한 시트에 과목·단원·유형을 적어 주세요. 단원과 유형은 필수입니다. .xlsx 한 파일에 최대 500행, 2MB입니다.</p>
      <div className={styles.line}>
        <Button type="button" intent="secondary" size="sm" onClick={() => run(template)}>양식 다운로드</Button>
        <input type="file" disabled={pending} accept=".xlsx" aria-label="유형 엑셀 선택" onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) read(file);
        }} />
      </div>
      {preview && <>
        <strong>{preview.file.name} · 새 유형 {preview.plan.rows.filter((r) => r.status === "new").length}개</strong>
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead><tr><th>행</th><th>입력 내용</th><th>확인 결과</th></tr></thead>
            <tbody>{preview.plan.rows.map((row) => <tr key={row.row}>
              <td>{row.row}</td><td>{definitionName(row)}</td><td>{row.reason || "새 유형"}</td>
            </tr>)}</tbody>
          </table>
        </div>
        {!preview.plan.can_apply && <p role="alert">등록 가능한 새 유형이 없거나 입력 오류가 있습니다. 파일을 수정해 다시 선택하세요.</p>}
        <div className={styles.line}>
          <Button type="button" size="sm" intent="primary" disabled={!preview.plan.can_apply}
            onClick={() => run(async () => {
              const next = await importTypes(preview.file, preview.plan.version);
              reset();
              setFilter("");
              saved(next);
            })}>새 유형만 등록</Button>
          <Button type="button" size="sm" intent="secondary" onClick={() => read(preview.file)}>다시 검사</Button>
          <Button type="button" size="sm" intent="ghost" onClick={reset}>파일 취소</Button>
        </div>
      </>}
    </details>
    <label>등록 유형 {catalog.items.length}개
      <input className="ds-input" placeholder="과목, 단원, 유형 검색" value={filter} onChange={(e) => setFilter(e.target.value)} />
    </label>
    <div className={styles.scroll}>
      {!visible.length && <p>{filter ? "검색 결과가 없습니다." : "직접 입력하거나 엑셀 양식으로 첫 유형을 등록하세요."}</p>}
      {visible.map((item) => <div className={styles.entry} key={item.id}>
        <span>{definitionName(item)} <small>· {item.usage_count}문항</small></span>
        <Button type="button" intent="ghost" size="sm" disabled={pending || !!preview} onClick={() => {
          setEdit(item);
          setValues({ subject: item.subject, unit: item.unit, name: item.name });
          dirty(true);
        }}>수정</Button>
        {!item.usage_count && <Button type="button" size="sm" intent="ghost" disabled={pending || !!preview}
          onClick={() => run(async () => {
            if (await confirm({ title: "사용하지 않는 유형을 삭제할까요?", message: definitionName(item), confirmText: "삭제", danger: true })) {
              saved(await removeDefinition(item.id, catalog.version));
            }
          })}>삭제</Button>}
      </div>)}
    </div>
  </>;
}
