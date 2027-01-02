// PATH: src/app_admin/domains/students/components/StudentFilterModal.tsx
import { useEffect, useMemo, useState } from "react";
import { AdminModal, ModalBody, ModalFooter, ModalHeader, MODAL_WIDTH } from "@/shared/ui/modal";
import { Button } from "@/shared/ui/ds";
import { useSchoolLevelMode } from "@/shared/hooks/useSchoolLevelMode";
import type { StudentFilters } from "../api/students.api";

interface Props {
  open: boolean;
  onClose: () => void;
  filters: StudentFilters;
  onApply: (next: StudentFilters) => void;
}

function normalize(next: StudentFilters): StudentFilters {
  Object.keys(next).forEach((k) => {
    const v = next[k];
    if (v === "" || v == null) delete next[k];
  });

  if (typeof next.is_managed === "string") {
    if (next.is_managed === "true") next.is_managed = true;
    else if (next.is_managed === "false") next.is_managed = false;
    else delete next.is_managed;
  }

  if (typeof next.grade === "string" && next.grade.trim()) {
    const n = Number(next.grade);
    if (Number.isFinite(n)) next.grade = n;
    else delete next.grade;
  }

  if (typeof next.school_type === "string" && !next.school_type.trim()) {
    delete next.school_type;
  }

  return next;
}

function inputValue(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

function managedValue(value: unknown): string {
  if (value === true) return "true";
  if (value === false) return "false";
  return typeof value === "string" ? value : "";
}

export default function StudentFilterModal({
  open,
  onClose,
  filters,
  onApply,
}: Props) {
  const slm = useSchoolLevelMode();
  const [local, setLocal] = useState<StudentFilters>(filters || {});
  const title = useMemo(() => "고급 필터", []);

  useEffect(() => {
    if (!open) return;
    setLocal(filters || {});
  }, [open, filters]);

  function update(key: string, value: unknown) {
    setLocal((prev) => ({ ...prev, [key]: value }));
  }

  const level = slm.schoolTypes.find((type) => type === local.school_type);
  const grades = slm.gradeRange(level ?? "ELEMENTARY");

  function apply() {
    const next = normalize({ ...local });
    onApply(next);
  }

  function reset() {
    setLocal({});
  }

  return (
    <AdminModal open={open} onClose={onClose} type="action" width={MODAL_WIDTH.md} onEnterConfirm={apply}>
      <ModalHeader
        type="action"
        title={title}
        description="조건에 맞는 학생만 조회합니다."
      />

      <ModalBody>
        <div className="modal-scroll-body modal-scroll-body--compact">
          <div className="modal-form-row modal-form-row--3">
            <input
              className="ds-input"
              placeholder="이름"
              value={inputValue(local.name)}
              onChange={(e) => update("name", e.target.value)}
            />
            <input
              className="ds-input"
              placeholder="아이디"
              value={inputValue(local.ps_number)}
              onChange={(e) => update("ps_number", e.target.value)}
            />
            <select
              className="ds-select"
              value={inputValue(local.gender)}
              onChange={(e) => update("gender", e.target.value)}
            >
              <option value="">성별 전체</option>
              <option value="M">남</option>
              <option value="F">여</option>
            </select>
          </div>
          <div className="modal-form-row modal-form-row--3">
            <input
              className="ds-input"
              placeholder="학생 전화번호"
              value={inputValue(local.student_phone)}
              onChange={(e) => update("student_phone", e.target.value)}
            />
            <input
              className="ds-input"
              placeholder="학부모 전화번호"
              value={inputValue(local.parent_phone)}
              onChange={(e) => update("parent_phone", e.target.value)}
            />
            <select
              className="ds-select"
              value={managedValue(local.is_managed)}
              onChange={(e) => update("is_managed", e.target.value)}
            >
              <option value="">관리 대상 전체</option>
              <option value="true">관리 중</option>
              <option value="false">관리 제외</option>
            </select>
          </div>
          <div className="modal-form-row modal-form-row--3">
            <select
              className="ds-select"
              aria-label="학교급"
              value={inputValue(local.school_type)}
              onChange={(e) => {
                const schoolType = e.target.value;
                const selected = slm.schoolTypes.find((type) => type === schoolType);
                setLocal((prev) => ({
                  ...prev,
                  school_type: schoolType,
                  grade: selected && !slm.gradeRange(selected).includes(Number(prev.grade)) ? "" : prev.grade,
                }));
              }}
            >
              <option value="">학교급 전체</option>
              {slm.schoolTypes.map((st) => (
                <option key={st} value={st}>{slm.labels[st]}</option>
              ))}
            </select>
            <select
              className="ds-select"
              aria-label="학년"
              value={inputValue(local.grade)}
              onChange={(e) => update("grade", e.target.value)}
            >
              <option value="">학년 전체</option>
              {grades.map((g) => <option key={g} value={String(g)}>{g}학년</option>)}
            </select>
            {slm.schoolTypes.includes("HIGH") && (
              <input
                className="ds-input"
                placeholder="계열"
                value={inputValue(local.major)}
                onChange={(e) => update("major", e.target.value)}
              />
            )}
          </div>
          <div className="modal-form-row modal-form-row--3">
            {slm.schoolTypes.map((type) => {
              const key = type.toLowerCase() + "_school";
              return (
                <input
                  key={type}
                  className="ds-input"
                  placeholder={type === "ELEMENTARY" ? "초등학교" : type === "MIDDLE" ? "중학교" : "고등학교"}
                  value={inputValue(local[key])}
                  onChange={(e) => update(key, e.target.value)}
                />
              );
            })}
          </div>
        </div>
      </ModalBody>

      <ModalFooter
        left={
          <Button intent="ghost" onClick={reset}>
            초기화
          </Button>
        }
        right={
          <>
            <Button intent="secondary" onClick={onClose}>
              취소
            </Button>
            <Button intent="primary" onClick={apply}>
              적용
            </Button>
          </>
        }
      />
    </AdminModal>
  );
}
