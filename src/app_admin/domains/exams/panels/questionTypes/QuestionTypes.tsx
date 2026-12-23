import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { useConfirm } from "@/shared/ui/confirm";
import { Button } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import { AdminModal, ModalBody, ModalFooter, ModalHeader, MODAL_WIDTH } from "@/shared/ui/modal";
import { extractApiError } from "@/shared/utils/extractApiError";
import { readCatalog, readLinks, saveLinks, type Assignments, type Catalog } from "../../api/questionTypes";
import { adminExamsQueryKeys } from "../../queryKeys";
import { TypeComparison } from "./TypeComparison";
import { TypeLibrary } from "./TypeLibrary";
import { TypeMapping } from "./TypeMapping";
import styles from "./QuestionTypes.module.css";

type Props = {
  examId: number; lecture: number; title: string;
  students: { enrollment_id: number; student_name: string }[];
};
const sections = { compare: "유형별 성과", mapping: "문항 분류", library: "유형 사전" };

export default function QuestionTypes(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" size="sm" intent="secondary" onClick={() => setOpen(true)}>문항 유형과 취약점</Button>
    {open && <Dialog {...props} close={() => setOpen(false)} />}
  </>;
}

function Dialog({ examId, lecture, students, title, close }: Props & { close: () => void }) {
  const [tab, setTab] = useState<keyof typeof sections>("compare");
  const [draft, setDraft] = useState<Assignments>();
  const [editing, setEditing] = useState(false);
  const [catalog, setCatalog] = useState<Catalog>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const confirm = useConfirm();
  const library = useQuery({
    queryKey: adminExamsQueryKeys.typeLibrary(examId, revision),
    queryFn: readCatalog, enabled: tab !== "compare" && !catalog, staleTime: Infinity, gcTime: 0, retry: false,
  });
  const links = useQuery({
    queryKey: adminExamsQueryKeys.typeLinks(examId, revision),
    queryFn: () => readLinks(examId), enabled: tab === "mapping", staleTime: Infinity, gcTime: 0, retry: false,
  });
  const list = catalog ?? library.data;
  const selected = draft ?? links.data;
  const problem = (tab === "mapping" && links.error) || (tab !== "compare" && !catalog && library.error);
  const discard = async () => !saving.current && (!(draft || editing) || await confirm({
    title: "저장하지 않은 입력을 지울까요?", message: "저장한 유형과 문항 연결은 유지됩니다.", confirmText: "입력 지우기", danger: true,
  }));
  const reset = (next?: Catalog) => {
    setError("");
    setDraft(undefined);
    setEditing(false);
    setCatalog(next);
    setRevision((value) => value + 1);
  };
  const run = async (action: () => Promise<void>) => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try { await action(); }
    catch (caught) {
      setError(isAxiosError(caught) ? extractApiError(caught, "작업을 마치지 못했습니다. 입력 내용을 확인하고 다시 시도하세요.")
        : caught instanceof Error ? caught.message : "작업을 마치지 못했습니다.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  const dismiss = async () => { if (await discard()) close(); };
  return (
    <AdminModal open type="action" width={MODAL_WIDTH.xwide} trapFocus closeDisabled={busy} onClose={() => void dismiss()}>
      <ModalHeader type="action" title="문항 유형과 취약점" description={title + " · 교직원 전용"} />
      <ModalBody>
        <div className={styles.body} aria-busy={busy}>
          <div className={styles.tabs} role="group" aria-label="유형 분석 작업">
            {(Object.keys(sections) as (keyof typeof sections)[]).map((key) =>
              <button key={key} type="button" aria-pressed={key === tab} disabled={busy} onClick={async () => {
                if (tab !== key && await discard()) { reset(); setTab(key); }
              }}>{sections[key]}</button>)}
          </div>
          {(error || problem) && <div role="alert" className={styles.line}>
            <span>{error || extractApiError(problem, "유형을 불러오지 못했습니다.")}</span>
            <Button type="button" intent="secondary" size="sm" disabled={busy}
              onClick={async () => { if (await discard()) reset(); }}>최신 정보 다시 불러오기</Button>
          </div>}
          {tab === "compare" && <TypeComparison examId={examId} lecture={lecture} students={students} />}
          {tab !== "compare" && !problem && <fieldset className={styles.body} disabled={busy}>
            {!list || (tab === "mapping" && !selected) ? <p role="status">유형을 불러오는 중입니다.</p>
              : tab === "library" ? <TypeLibrary key={revision} catalog={list} run={(action) => void run(action)}
                  dirty={setEditing} saved={(next) => { reset(next); feedback.success("유형 사전에 반영했습니다."); }} />
              : selected && <TypeMapping key={revision} links={selected} catalog={list} change={setDraft} />}
          </fieldset>}
        </div>
      </ModalBody>
      <ModalFooter
        right={tab === "mapping" && draft && <Button type="button" intent="primary" disabled={busy} onClick={() => void run(async () => {
          await saveLinks(examId, draft);
          reset();
          feedback.success("문항 분류를 저장했습니다.");
        })}>문항 분류 저장</Button>}
        left={<Button type="button" intent="secondary" disabled={busy} onClick={() => void dismiss()}>닫기</Button>} />
    </AdminModal>
  );
}
