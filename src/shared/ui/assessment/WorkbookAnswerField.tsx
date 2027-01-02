import { useId } from "react";
import { workbookKeyProblem, workbookLabel, workbookProblem, type WorkbookSpec } from "@/shared/scoring/workbookAnswer";
import styles from "./WorkbookAnswerField.module.css";

type Props = {
  spec: WorkbookSpec;
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  disabled: boolean;
  keyPrefix?: string;
};

export function WorkbookAnswerField({ spec, label, value, onChange, onBlur, disabled, keyPrefix = "" }: Props) {
  const hint = useId();
  const body = keyPrefix && value.startsWith(keyPrefix) ? value.slice(keyPrefix.length) : value;
  const problem = keyPrefix ? workbookKeyProblem({ ...spec, prefix: keyPrefix }, value) : workbookProblem(spec, body);
  const instruction = spec.kind === "order" ? "B, C, D를 한 번씩 붙여 쓰거나 - 또는 →로 이으세요." :
    `/로 구분하세요.${spec.kind === "grammar" ? " 끝 3칸은 주제 ⓐ, ⓑ, ⓒ 순서입니다." : ""}${keyPrefix ? " 같은 칸의 다른 정답은 |로 구분하세요." : " 모르는 칸은 -로 표시하세요."}`;
  return (
    <div className={styles.field}>
      <strong>{keyPrefix && "정답 · "}{workbookLabel(spec)}</strong>
      <textarea
        rows={spec.kind === "order" ? 1 : Math.min(6, 2 + Math.floor(spec.count / 5))}
        aria-label={label}
        aria-describedby={hint}
        aria-invalid={!!problem}
        value={body}
        onChange={event => onChange(keyPrefix + event.target.value)}
        onBlur={onBlur}
        disabled={disabled}
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
      />
      <div id={hint}>
        {instruction}
        {problem && <div className={styles.problem}>{problem}</div>}
      </div>
    </div>
  );
}
