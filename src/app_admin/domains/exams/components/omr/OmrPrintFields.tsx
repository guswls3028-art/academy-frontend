import type { PrintDraft } from "./printDraft";
import styles from "./OmrSheetBuilder.module.css";

type Props = {
  draft: PrintDraft;
  setDraft: (value: PrintDraft) => void;
  exam: boolean;
  mc: number;
  essays: number;
};

export function OmrPrintFields({ draft, setDraft, exam, mc, essays }: Props) {
  const edit = (field: keyof PrintDraft) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setDraft({ ...draft, [field]: event.currentTarget.value });
  return (
    <details className={styles.paper}>
      <summary>인쇄 설정 · 선지와 식별번호</summary>
      <div className={styles.group}>
        {mc > 0 && <>
          <label className={styles.field}>
            <span>선지 표시</span>
            <select className="ds-input" value={draft.symbols} onChange={edit("symbols")}>
              <option value="digits">1 2 3 4 5</option>
              <option value="latin">A B C D E</option>
              <option value="korean">가 나 다 라 마</option>
              <option value="ox">O X</option>
            </select>
          </label>
          {draft.symbols !== "digits" && <small>
            {draft.symbols === "ox" ? "O는 1번, X는 2번입니다. 모든 객관식 정답이 1번이나 2번인 시험에서 사용하세요."
              : "왼쪽부터 1~5번으로 채점합니다."}
          </small>}
        </>}
        <label className={styles.field}>
          <span>식별번호 안내</span>
          <select className="ds-input" value={draft.identifier} onChange={edit("identifier")}>
            <option value="auto">학생 번호 우선</option>
            <option value="student">학생 번호 뒤 8자리</option>
            <option value="parent">보호자 번호 뒤 8자리</option>
            <option value="code">등록한 OMR 코드</option>
          </select>
        </label>
        {draft.identifier !== "auto" && <small>인쇄 안내만 바뀝니다. 형제자매 등 번호가 겹치면 교사가 학생을 확인합니다.</small>}
        <label className={styles.field}>
          <span>강조색</span>
          <select className="ds-input" value={draft.ink} onChange={edit("ink")}>
            <option value="brand">학원 기본색</option>
            <option value="blue">파랑</option>
            <option value="green">녹색</option>
            <option value="wine">자주</option>
            <option value="gray">회색</option>
          </select>
        </label>
        <label className={styles.field}>
          <span>안내 문구 · 최대 14자</span>
          <input className="ds-input" value={draft.note} maxLength={14} onChange={edit("note")} placeholder="예) 가형 - 3교시" />
        </label>
        {exam && essays > 0 && <>
          <label className={styles.field}>
            <span>서술형 추가 답안지 · Beta</span>
            <select className="ds-input" value={draft.packet} onChange={edit("packet")}>
              <option value="1">기본 한 쪽</option>
              <option value="2">총 2쪽 · 양면 한 장</option>
              <option value="3">총 3쪽 · 단면 세 장</option>
              <option value="4">총 4쪽 · 양면 두 장</option>
            </select>
          </label>
          {draft.packet !== "1" && <>
            <label className={styles.field}>
              <span>부수 · 최대 30부</span>
              <input className="ds-input" value={draft.copies} inputMode="numeric" maxLength={2} onChange={edit("copies")} />
            </label>
            <small>PDF는 부마다 다른 묶음 번호를 인쇄합니다. 복사하지 말고 학생당 한 부씩 나눠 주세요. 첫 쪽만 자동 판독하며 추가 답안은 직접 채점합니다.</small>
            <small>미리보기는 첫 쪽의 답안 칸을 보여줍니다. PDF에서는 로고 자리에 묶음 번호가 들어갑니다. 전체 쪽을 묶음 스캔에서 등록하세요.</small>
          </>}
        </>}
        {!exam && <>
          <label className={styles.field}>
            <span>인쇄 시작 번호</span>
            <input className="ds-input" inputMode="numeric" value={draft.start} maxLength={3} onChange={edit("start")} />
          </label>
          {mc > 0 && essays > 0 && <label className={styles.field}>
            <span>서술형 문항 위치 · {essays}개</span>
            <input className="ds-input" value={draft.essayPositions} onChange={edit("essayPositions")}
              placeholder="비우면 객관식 뒤에 배치" maxLength={100} />
            <small>전체 {mc + essays}문항 중 몇 번째인지 쉼표로 구분해 입력하세요. <span className="whitespace-nowrap">예) 2, 4</span></small>
          </label>}
          <small>시작 번호는 인쇄용입니다. 서술형 별도 번호는 1부터 시작합니다. 자동 채점용은 시험에서 출력하세요.</small>
        </>}
      </div>
    </details>
  );
}
