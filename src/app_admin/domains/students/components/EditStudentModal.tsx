import { useJeongseongwonProgram } from "@/shared/program";
import { contactError } from "@/shared/product/students/contactError";
import { NoStudentPhone } from "@/shared/product/students/StudentContact";
// PATH: src/app_admin/domains/students/components/EditStudentModal.tsx
// 디자인: StudentCreateModal(1명 등록)과 동일 구조·클래스 — 쌍둥이 UX

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AdminModal, ModalBody, ModalFooter, ModalHeader, MODAL_WIDTH } from "@/shared/ui/modal";
import { Badge, Button } from "@/shared/ui/ds";
import { PhoneInput010Blocks } from "@/shared/ui/PhoneInput010Blocks";
import {
  fetchStudentCustomFields,
  type ClientStudent,
  type StudentCustomFieldValues,
  updateStudent,
} from "../api/students.api";
import { feedback } from "@/shared/ui/feedback/feedback";
import { getApiErrorMessage } from "@/shared/api/errorMessage";
import { schoolLevelError, schoolLevelFromName } from "@/shared/product/students/schoolLevel";
import { type SchoolType, useSchoolLevelMode } from "@/shared/hooks/useSchoolLevelMode";
import { adminStudentsQueryKeys } from "../queryKeys";
import StudentCustomFieldsForm from "./StudentCustomFieldsForm";
import styles from "./EditStudentModal.module.css";

interface Props {
  open: boolean;
  initialValue: ClientStudent;
  onClose: () => void;
  onSuccess: () => void;
}

type StudentEditForm = {
  name: string;
  gender: string;
  psNumber: string;
  studentPhone: string;
  parentPhone: string;
  parentInitialPassword: string;
  schoolType: SchoolType;
  school: string;
  grade: string;
  schoolClass: string;
  major: string;
  originMiddleSchool: string;
  address: string;
  memo: string;
  active: boolean;
  customFields: StudentCustomFieldValues;
};

type ApiErrorWithStatus = {
  response?: {
    status?: number;
    data?: unknown;
  };
};

const SCHOOL_TYPES = new Set<SchoolType>(["ELEMENTARY", "MIDDLE", "HIGH"]);

function normalizeSchoolType(value: unknown, fallback: SchoolType): SchoolType {
  return typeof value === "string" && SCHOOL_TYPES.has(value as SchoolType)
    ? value as SchoolType
    : fallback;
}

function toEditForm(student: ClientStudent, defaultSchoolType: SchoolType): StudentEditForm {
  return {
    name: student.name || "",
    gender: student.gender || "",
    psNumber: student.psNumber || "",
    studentPhone: student.studentPhone || "",
    parentPhone: student.parentPhone || "",
    parentInitialPassword: "",
    schoolType: normalizeSchoolType(student.schoolType, defaultSchoolType),
    school: student.school || "",
    grade: student.grade ? String(student.grade) : "",
    schoolClass: student.schoolClass || "",
    major: student.major || "",
    originMiddleSchool: student.originMiddleSchool || "",
    address: student.address || "",
    memo: student.memo || "",
    active: !!student.active,
    customFields: { ...student.customFields },
  };
}

function asErrorRecord(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function fieldMessage(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    const first = value.find((item) => typeof item === "string");
    return typeof first === "string" ? first : "";
  }
  return "";
}

export default function EditStudentModal({
  open,
  initialValue,
  onClose,
  onSuccess,
}: Props) {
  const jsw = useJeongseongwonProgram();
  const slm = useSchoolLevelMode();
  const [withoutPhone, setWithoutPhone] = useState(false);
  const [busy, setBusy] = useState(false);
  /** 400 응답 시 백엔드 필드별 에러 (backend key -> message). setFields 개념으로 매핑 */
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const customFieldsQuery = useQuery({
    queryKey: adminStudentsQueryKeys.customFields,
    queryFn: () => fetchStudentCustomFields(),
    enabled: open,
  });
  const customFieldDefinitions = customFieldsQuery.data ?? [];

  const [form, setForm] = useState<StudentEditForm>(() =>
    toEditForm(initialValue, slm.defaultSchoolType)
  );

  useEffect(() => {
    if (!open) return;
    setBusy(false);
    setFieldErrors({});
    setWithoutPhone(jsw && !initialValue.studentPhone && !!initialValue.parentPhone);
    setForm(toEditForm(initialValue, slm.defaultSchoolType));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialValue?.id, jsw]);

  /** 백엔드 필드명 -> 프론트 필드명 (setFields 매핑) */
  const backendToFrontendField: Record<string, string> = {
    ps_number: "psNumber",
    phone: "studentPhone",
    parent_phone: "parentPhone",
    parent_initial_password: "parentInitialPassword",
    name: "name",
  };

  function handleChange(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) {
    const { name, value } = e.target;
    setForm((p) => {
      const next = { ...p, [name]: value };
      if (name === "school") {
        const level = schoolLevelFromName(value);
        if (level && slm.schoolTypes.includes(level)) {
          next.schoolType = level;
          if (!slm.gradeRange(level).includes(Number(next.grade))) next.grade = "";
        }
      }
      return next;
    });
    if (fieldErrors[name]) setFieldErrors((prev) => ({ ...prev, [name]: "" }));
  }

  function handlePhoneChange(name: "studentPhone" | "parentPhone", value: string) {
    setForm((p) => ({ ...p, [name]: value }));
    if (fieldErrors[name]) setFieldErrors((prev) => ({ ...prev, [name]: "" }));
  }

  function validate(): string | null {
    const invalidSchool = schoolLevelError(form.school, form.schoolType, slm.schoolTypes);
    if (invalidSchool) return invalidSchool;
    if (!String(form.name || "").trim()) return "이름은 필수 입력입니다.";
    if (!String(form.psNumber || "").trim()) return "아이디(PS 번호)는 필수 입력입니다.";

    const phone = String(form.studentPhone || "").trim();
    if (phone && !/^010\d{8}$/.test(phone)) return "학생 전화번호는 010 뒤 8자리 숫자여야 합니다.";

    const parent = String(form.parentPhone || "").trim();
    if (jsw) {
      const issue = contactError(phone, parent, withoutPhone);
      if (issue) return issue;
    } else if (!parent || parent.length !== 11) return "학부모 전화(010 뒤 8자리)를 입력해 주세요.";
    if (parent && !/^010\d{8}$/.test(parent)) return "학부모 전화번호는 010 뒤 8자리 숫자여야 합니다.";
    const parentPassword = String(form.parentInitialPassword || "");
    if (parentPassword && parentPassword.length < 4) {
      return "학부모 계정 초기 비밀번호는 4자 이상이어야 합니다.";
    }

    return null;
  }

  async function handleSubmit() {
    if (busy || customFieldsQuery.isLoading || customFieldsQuery.isError) {
      if (customFieldsQuery.isError) feedback.error("사용자 정의 필드를 다시 불러온 뒤 저장해 주세요.");
      return;
    }

    const err = validate();
    if (err) {
      feedback.error(err);
      return;
    }

    setBusy(true);
    setFieldErrors({});
    try {
      const noPhone = !String(form.studentPhone || "").trim();
      const activeCustomFields = customFieldsQuery.data
        ? Object.fromEntries(
            customFieldsQuery.data
              .filter((definition) => definition.active)
              .map((definition) => [
                definition.key,
                form.customFields[definition.key] ?? null,
              ]),
          )
        : undefined;
      await updateStudent(initialValue.id, {
        ...form,
        parentInitialPassword: form.parentPhone ? form.parentInitialPassword : undefined,
        customFields: activeCustomFields,
        noPhone: jsw ? noPhone : undefined,
      });
      onSuccess();
      onClose();
    } catch (raw: unknown) {
      const apiError = raw as ApiErrorWithStatus;
      const data = asErrorRecord(apiError.response?.data);
      if (apiError.response?.status === 400 && data) {
        const next: Record<string, string> = {};
        for (const [backendKey, val] of Object.entries(data)) {
          const msg = fieldMessage(val);
          if (!msg) continue;
          const frontKey = backendToFrontendField[backendKey] ?? backendKey;
          next[frontKey] = msg;
        }
        setFieldErrors(next);
        const messages = Object.entries(next)
          .map(([k, v]) => (k === "name" ? "이름" : k === "psNumber" ? "아이디" : k === "studentPhone" ? "학생 전화" : k === "parentPhone" ? "학부모 전화" : k) + ": " + v)
          .join("\n");
        feedback.error(messages);
      } else {
        feedback.error(getApiErrorMessage(raw, "저장에 실패했습니다."));
      }
    } finally {
      setBusy(false);
    }
  }

  const studentPhoneField = (
    <div className="modal-phone-row">
      <span className="modal-phone-label">학생 전화번호{jsw && " (필수)"}</span>
      <span className="modal-phone-desc">학생 본인 번호(010 포함 11자리)를 입력하세요.</span>
      <PhoneInput010Blocks
        value={form.studentPhone ?? ""}
        onChange={(v) => handlePhoneChange("studentPhone", v)}
        disabled={busy}
        blockClassName="modal-phone-block"
        inputClassName="modal-phone-block-input"
        aria-label="학생 전화"
      />
    </div>
  );

  return (
    <AdminModal open={open} onClose={onClose} closeDisabled={busy} type="action" width={MODAL_WIDTH.md} onEnterConfirm={!busy && customFieldsQuery.isSuccess ? handleSubmit : undefined}>
      <ModalHeader
        type="action"
        title="학생 수정"
      />

      <ModalBody>
        <div className="modal-scroll-body modal-scroll-body--compact">
          {/* 필수 입력 — StudentCreateModal과 동일 구조·입체감 */}
          <div className="modal-form-group">
            <span className="modal-section-label">필수 입력</span>
            <input
              name="name"
              placeholder="이름"
              value={form.name ?? ""}
              onChange={handleChange}
              className="ds-input"
              data-required="true"
              data-invalid={!String(form.name || "").trim() ? "true" : "false"}
              disabled={busy}
              autoFocus
            />
            <input
              name="psNumber"
              placeholder="아이디(PS 번호)"
              value={form.psNumber ?? ""}
              onChange={handleChange}
              className="ds-input"
              data-required="true"
              data-invalid={!String(form.psNumber || "").trim() ? "true" : "false"}
              disabled={busy}
            />
            {jsw && <NoStudentPhone checked={withoutPhone} disabled={busy} onChange={checked => {
              setWithoutPhone(checked);
              if (checked) handlePhoneChange("studentPhone", "");
            }} />}
            {jsw && !withoutPhone && studentPhoneField}
            <div className="modal-phone-row">
              <span className="modal-phone-label">{jsw && !withoutPhone ? "학부모 전화번호 (선택)" : "학부모 전화번호 (필수)"}</span>
              <span className="modal-phone-desc">{jsw ? withoutPhone ? "학생 대신 연락받을 번호입니다." : "학부모를 선택한 경우에만 연락합니다." : "알림톡·연락 수신용입니다."}</span>
              <PhoneInput010Blocks
                value={form.parentPhone ?? ""}
                onChange={(v) => handlePhoneChange("parentPhone", v)}
                disabled={busy}
                blockClassName="modal-phone-block"
                inputClassName="modal-phone-block-input"
                data-invalid={(!jsw || withoutPhone) && !form.parentPhone}
                data-required={!jsw || withoutPhone ? "true" : undefined}
                aria-label="학부모 전화"
              />
              {fieldErrors.parentPhone ? (
                <span className="modal-hint" role="alert">{fieldErrors.parentPhone}</span>
              ) : null}
            </div>
            {(!jsw || form.parentPhone) && (
            <div>
              <label className="modal-phone-label" htmlFor="edit-parent-initial-password">
                학부모 계정 초기 비밀번호
              </label>
              <input
                id="edit-parent-initial-password"
                name="parentInitialPassword"
                type="password"
                value={form.parentInitialPassword}
                onChange={handleChange}
                className="ds-input w-full"
                placeholder="새·누락 계정을 만들 때 4자 이상"
                minLength={4}
                autoComplete="new-password"
                disabled={busy}
                aria-invalid={Boolean(fieldErrors.parentInitialPassword)}
              />
              <span className="modal-phone-desc">
                기존 학부모 계정은 연결만 하고 비밀번호를 바꾸지 않습니다. 새 계정이나 누락 계정을 복구할 때만 이 값을 사용합니다.
              </span>
              {fieldErrors.parentInitialPassword ? (
                <span className="modal-hint" role="alert">{fieldErrors.parentInitialPassword}</span>
              ) : null}
            </div>
            )}
            {!jsw && studentPhoneField}
          </div>

          {/* 선택 입력 — 강조색 없음, 입체감만 유지 (Create와 동일) */}
          <div className="modal-form-group modal-form-group--neutral">
            <span className="modal-section-label">선택 입력</span>
            <div className="modal-form-row modal-form-row--1-auto">
              <div className={styles.genderSpacer} aria-hidden />
              <div className={`modal-actions-inline ${styles.genderActions}`}>
                {[{ key: "M", label: "남자" }, { key: "F", label: "여자" }].map((g) => (
                  <button
                    key={g.key}
                    type="button"
                    className={`student-gender-btn student-gender-btn--${g.key === "M" ? "m" : "f"}${form.gender === g.key ? " is-selected" : ""}`}
                    aria-pressed={form.gender === g.key}
                    onClick={() => setForm((p) => ({ ...p, gender: g.key }))}
                    disabled={busy}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="modal-form-row modal-form-row--1-auto-auto">
              <input
                name="school"
                aria-label="학교명"
                placeholder="학교명 (선택)"
                value={form.school ?? ""}
                onChange={handleChange}
                className="ds-input"
                disabled={busy}
              />
              <select
                className={`ds-select ${styles.schoolSelect}`}
                aria-label="학교급"
                value={form.schoolType || slm.defaultSchoolType}
                onChange={(e) => {
                  const schoolType = normalizeSchoolType(e.target.value, form.schoolType);
                  setForm((p) => ({
                    ...p,
                    schoolType,
                    grade: slm.gradeRange(schoolType).includes(Number(p.grade)) ? p.grade : "",
                  }));
                }}
                disabled={busy}
              >
                {slm.schoolTypes.map((st) => (
                  <option key={st} value={st}>{slm.getLabel(st)}</option>
                ))}
              </select>
              <select
                className={`ds-select ${styles.schoolSelect}`}
                aria-label="학년"
                value={form.grade}
                onChange={(e) => setForm((p) => ({ ...p, grade: e.target.value }))}
                disabled={busy}
              >
                <option value="">학년</option>
                {slm.gradeRange(form.schoolType || slm.defaultSchoolType).map((g) => (
                  <option key={g} value={String(g)}>{g}학년</option>
                ))}
              </select>
            </div>
            <div className="modal-form-row modal-form-row--2">
              <input
                name="schoolClass"
                placeholder="반"
                value={form.schoolClass ?? ""}
                onChange={handleChange}
                className="ds-input"
                disabled={busy}
              />
              {slm.showTrack(form.schoolType) && (
                <input
                  name="major"
                  placeholder="계열"
                  value={form.major ?? ""}
                  onChange={handleChange}
                  className="ds-input"
                  disabled={busy}
                />
              )}
            </div>
            {slm.showOriginMiddleSchool(form.schoolType) && (
              <input
                name="originMiddleSchool"
                placeholder="출신중학교 (선택)"
                value={form.originMiddleSchool ?? ""}
                onChange={handleChange}
                className="ds-input"
                disabled={busy}
              />
            )}
            <input
              name="address"
              placeholder="주소 (선택)"
              value={form.address ?? ""}
              onChange={handleChange}
              className="ds-input"
              disabled={busy}
            />
            <textarea
              name="memo"
              rows={2}
              placeholder="메모"
              value={form.memo ?? ""}
              onChange={handleChange}
              className="ds-textarea"
              disabled={busy}
            />
          </div>

          {customFieldsQuery.isLoading ? (
            <div className="modal-hint modal-hint--block">사용자 정의 필드를 불러오는 중입니다.</div>
          ) : customFieldsQuery.isError ? (
            <div role="alert" className="grid gap-2">
              <div className="modal-hint modal-hint--block">사용자 정의 필드를 확인하지 못해 저장을 잠갔습니다.</div>
              <Button intent="secondary" size="sm" onClick={() => void customFieldsQuery.refetch()}>다시 시도</Button>
            </div>
          ) : (
            <StudentCustomFieldsForm
              definitions={customFieldDefinitions}
              values={form.customFields}
              onChange={(key, value) => setForm((previous) => ({
                ...previous,
                customFields: { ...previous.customFields, [key]: value },
              }))}
              disabled={busy}
            />
          )}

          <div className="modal-form-row modal-form-row--1-auto">
            <span className={`modal-hint modal-hint--block ${styles.managementHint}`}>
              상세에서 태그·메모·관리 대상을 설정할 수 있습니다.
            </span>
            <Badge
              as="button"
              variant="solid"
              status={form.active ? "active" : "inactive"}
              ariaPressed={form.active}
              onClick={() => setForm((p) => ({ ...p, active: !p.active }))}
              disabled={busy}
            >
              {form.active ? "관리 중" : "관리 제외"}
            </Badge>
          </div>
        </div>
      </ModalBody>

      <ModalFooter
        right={
          <>
            <Button intent="secondary" onClick={onClose} disabled={busy}>
              취소
            </Button>
            <Button intent="primary" onClick={handleSubmit} disabled={busy || !customFieldsQuery.isSuccess}>
              {busy ? "저장 중…" : "저장"}
            </Button>
          </>
        }
      />
    </AdminModal>
  );
}
