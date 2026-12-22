import { useMemo, useState } from "react";
import useAuth from "@/auth/hooks/useAuth";
import type { SessionScoreMeta } from "@/shared/api/contracts/sessionScores";
import { feedback } from "@/shared/ui/feedback/feedback";
import { getTenantUserLocalKey, requireLocalItem, requireRemoveLocalItem, requireSetLocalItem } from "@/shared/utils/safeLocalStorage";
import { examUnitSignature, parseUnits, type ReportUnits, type UnitDrafts, type UnitExam } from "../utils/reportUnits";

function readDrafts(exams: UnitExam[], scope: string | null) {
  const drafts: UnitDrafts = {};
  let warning = "";
  if (scope) {
    for (const exam of exams) {
      try {
        const raw = requireLocalItem(`${scope}:${exam.exam_id}`);
        if (!raw) continue;
        const saved = JSON.parse(raw);
        if (typeof saved?.text !== "string" || saved.signature !== examUnitSignature(exam) || parseUnits(exam, saved.text).error) {
          warning = "문항 구성과 맞지 않는 단원 설정은 제외했습니다. 단원을 다시 확인해 주세요.";
          continue;
        }
        drafts[exam.exam_id] = saved.text;
      } catch {
        warning = "저장된 단원 설정을 읽지 못했습니다. 다시 입력하거나 단원 없이 출력할 수 있습니다.";
      }
    }
  }
  return { drafts, saved: drafts, warning };
}

export function useReportUnits(meta: SessionScoreMeta, sessionId: number) {
  const { user } = useAuth();
  const exams = useMemo(() => meta.exams.filter(exam => exam.questions?.length), [meta.exams]);
  const scope = meta.lecture_id && sessionId > 0
    ? getTenantUserLocalKey(`report-units:v1:${meta.lecture_id}:${sessionId}`, user?.id)
    : null;
  const identity = useMemo(() => JSON.stringify([scope, exams.map(exam => [exam.exam_id, examUnitSignature(exam)])]), [scope, exams]);
  const [data, setData] = useState(() => ({ identity, ...readDrafts(exams, scope) }));
  const [open, setOpen] = useState(false);
  if (data.identity !== identity) {
    setData({ identity, ...readDrafts(exams, scope) });
    setOpen(false);
  }
  const units = useMemo(() => {
    const maps: ReportUnits = {};
    for (const exam of exams) {
      const draft = data.drafts[exam.exam_id];
      if (draft) maps[exam.exam_id] = parseUnits(exam, draft).units;
    }
    return maps;
  }, [data, exams]);
  const apply = (drafts: UnitDrafts, remember: boolean) => {
    let warning = "";
    // A one-off print can differ from what will be restored after reopening.
    const saved = { ...data.saved };
    if (remember && scope) {
      for (const exam of exams) {
        const text = drafts[exam.exam_id]?.trim();
        if (text === saved[exam.exam_id]) continue;
        const key = `${scope}:${exam.exam_id}`;
        try {
          if (text) {
            requireSetLocalItem(key, JSON.stringify({ signature: examUnitSignature(exam), text }));
            saved[exam.exam_id] = text;
          } else if (saved[exam.exam_id]) {
            requireRemoveLocalItem(key);
            delete saved[exam.exam_id];
          }
        } catch {
          warning = "일부 단원 설정을 저장하지 못했습니다. 이번 출력에는 반영됩니다. 단원 설정에서 다시 저장해 주세요.";
        }
      }
    }
    setData({ identity, drafts, saved, warning });
    setOpen(false);
    if (!warning) feedback.success(remember && scope ? "이 브라우저에 단원 설정을 저장했습니다." : "이번 성적표에 단원 설정을 적용했습니다.");
  };
  return {
    units,
    configured: Object.keys(units).length > 0,
    available: exams.length > 0,
    warning: data.warning,
    edit: () => setOpen(true),
    editor: open ? {
      identity, exams, initial: data.drafts, canSave: !!scope,
      onClose: () => setOpen(false), onApply: apply,
    } : null,
  };
}
