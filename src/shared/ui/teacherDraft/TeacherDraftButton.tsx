import { lazy, Suspense, useState } from "react";
import { useAuthContext } from "@/auth/context/AuthContext";
import { useProgram } from "@/shared/program";
import { isJeongseongwon } from "@/shared/tenant/jeongseongwon";
import { Button } from "@/shared/ui/ds";
import { getTenantUserLocalKey } from "@/shared/utils/safeLocalStorage";
import type { TeacherTask, TeacherDraft } from "@/shared/api/teacherDraft";
import styles from "./TeacherDraft.module.css";

const TeacherDraftDialog = lazy(() => import("./TeacherDraftDialog"));
const labels = { feedback: "AI 피드백", grading: "AI 서술형 채점", reply: "AI 답변", clinic: "AI 일정" };

export type TeacherDraftProps = {
  task: TeacherTask;
  source: string;
  loadText?: () => Promise<string>;
  initialText?: string;
  maxScore?: number;
  answerKey?: string;
  disabled?: boolean;
  onApply: (result: TeacherDraft) => void;
};

export function useCanDraft() {
  const { program } = useProgram();
  const { user } = useAuthContext();
  const sandbox = program?.tenantCode.startsWith("qa-ymath-realuse-fe-") && program.feature_flags?.teacher_drafts_qa === true;
  return (isJeongseongwon(program) || sandbox) && ["owner", "admin", "staff", "teacher"].includes(user?.tenantRole ?? "");
}

export function TeacherDraftButton(props: TeacherDraftProps) {
  const { user } = useAuthContext();
  const canDraft = useCanDraft();
  if (!canDraft || !user) return null;
  const scope = getTenantUserLocalKey("teacher-draft:" + props.source, user.id);
  return scope ? <Entry key={scope} {...props} scope={scope} /> : null;
}

function Entry(props: TeacherDraftProps & { scope: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button size="sm" type="button" disabled={props.disabled} onClick={() => setOpen(true)}>
      {labels[props.task]} <span className={styles.beta}>Beta</span>
    </Button>
    {open && <Suspense fallback={<span role="status">편집기 여는 중…</span>}>
      <TeacherDraftDialog {...props} title={labels[props.task]} onClose={() => setOpen(false)} />
    </Suspense>}
  </>;
}
