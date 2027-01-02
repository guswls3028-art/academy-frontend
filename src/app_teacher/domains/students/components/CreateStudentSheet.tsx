import { useSchoolLevelMode } from "@/shared/hooks/useSchoolLevelMode";
import { schoolLevelFromName, schoolEntryError, gradeError } from "@/shared/product/students/schoolLevel";
import type { StudentSchoolType } from "@/shared/api/contracts/students";
import { SchoolLevelField } from "./SchoolLevelField";
import { useJeongseongwonProgram } from "@/shared/program";
import { contactError } from "@/shared/product/students/contactError";
import { NoStudentPhone } from "@/shared/product/students/StudentContact";
/* eslint-disable no-restricted-syntax, @typescript-eslint/no-explicit-any */
// PATH: src/app_teacher/domains/students/components/CreateStudentSheet.tsx
// 학생 생성 바텀시트
// R-11: 기존 인라인 style baseline. 마이그레이션은 별도 백로그.
import { useId, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRegistrationPasswordConfirmation, type RegistrationPasswordChoice } from "@/shared/product/students/RegistrationPasswordConfirmation";
import BottomSheet from "@teacher/shared/ui/BottomSheet";
import { MessageSquare } from "@teacher/shared/ui/Icons";
import { Button, ICON } from "@/shared/ui/ds";
import { useConfirmBeforeClose } from "@/shared/ui/overlays/useConfirmBeforeClose";
import { createStudent } from "@/shared/api/contracts/students";
import type { ClientStudent } from "@/shared/api/contracts/students";
import { openStudentSupportPreview } from "@/shared/studentSupport/studentSupport.api";
import { teacherToast } from "@teacher/shared/ui/teacherToast";
import { extractApiError } from "@/shared/utils/extractApiError";
import { teacherStudentsQueryKeys } from "../queryKeys";

interface Props {
  open: boolean;
  onClose: () => void;
}

export default function CreateStudentSheet({ open, onClose }: Props) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const confirmPasswords = useRegistrationPasswordConfirmation();
  const [confirming, setConfirming] = useState(false);
  const submitRef = useRef(false);
  const jsw = useJeongseongwonProgram();
  const [noPhone, setNoPhone] = useState(false);
  const [phone, setPhone] = useState("");
  const [parentPhone, setParentPhone] = useState("");
  const slm = useSchoolLevelMode();
  const [schoolType, setSchoolType] = useState<StudentSchoolType>(slm.defaultSchoolType);
  const [school, setSchool] = useState("");
  const [grade, setGrade] = useState("");
  const [gender, setGender] = useState<"M" | "F" | "">("");
  const [submitError, setSubmitError] = useState("");
  const [createdStudent, setCreatedStudent] = useState<ClientStudent | null>(null);

  function normalizePhone(value: string) {
    return value.replace(/[\s-]/g, "");
  }

  function validate(): string | null {
    const normalizedPhone = normalizePhone(phone);
    const normalizedParentPhone = normalizePhone(parentPhone);
    if (!name.trim()) return "이름을 입력해 주세요.";
    if (normalizedPhone.length > 11 || normalizedParentPhone.length > 11) {
      return "입력한 전화번호가 너무 깁니다. 010을 포함해 11자리로 입력해 주세요.";
    }
    const invalidGrade = schoolEntryError({ school, schoolType }, slm.schoolTypes) || gradeError(grade, schoolType);
    if (invalidGrade) return invalidGrade;
    if (jsw) return contactError(normalizedPhone, normalizedParentPhone, noPhone);
    if (!/^010\d{8}$/.test(normalizedParentPhone)) {
      return "학부모 전화번호를 010 뒤 8자리로 입력해 주세요.";
    }
    if (phone.trim() && !/^010\d{8}$/.test(normalizedPhone)) {
      return "학생 전화는 비우거나 010 뒤 8자리를 입력해 주세요.";
    }
    if (normalizedPhone && normalizedPhone === normalizedParentPhone) {
      return "학생 로그인 ID와 학부모 로그인 ID는 서로 달라야 합니다.";
    }
    return null;
  }

  const mutation = useMutation({
    mutationFn: async (choice: RegistrationPasswordChoice) => {
      const error = validate();
      if (error) throw new Error(error);
      const normalizedPhone = normalizePhone(phone);
      const normalizedParentPhone = normalizePhone(parentPhone);
      return createStudent({
        name: name.trim(),
        ...choice,
        studentPhone: normalizedPhone,
        parentPhone: normalizedParentPhone,
        school: school.trim(),
        schoolType,
        grade: grade.trim(),
        gender: gender || undefined,
        active: true,
      });
    },
    onSuccess: (student) => {
      qc.invalidateQueries({ queryKey: teacherStudentsQueryKeys.teacherStudents });
      const expectedLoginId = normalizePhone(phone);
      const actualLoginId = String(student.psNumber || "").trim();
      if (expectedLoginId && actualLoginId !== expectedLoginId) {
        setSubmitError("예상 로그인 ID와 실제 저장 ID가 다릅니다. 학생 화면을 확인한 뒤 아이디를 안내해 주세요.");
        teacherToast.error("학생은 등록됐지만 로그인 ID 확인이 필요합니다.");
      } else {
        setSubmitError("");
        teacherToast.success(`${name} 학생 등록과 로그인 ID 확인이 완료되었습니다.`);
      }
      setCreatedStudent(student);
    },
    onError: (e) => {
      const message = extractApiError(e, "학생을 등록하지 못했습니다.");
      setSubmitError(message);
      teacherToast.error(message);
    },
    onSettled: () => { submitRef.current = false; },
  });

  const resetAndClose = () => {
    setNoPhone(false); setName(""); setPhone(""); setParentPhone("");
    setSchool(""); setSchoolType(slm.defaultSchoolType); setGrade(""); setGender("");
    setSubmitError(""); setCreatedStudent(null);
    onClose();
  };
  const validationError = validate();
  const formReady = !validationError;
  const requestClose = useConfirmBeforeClose(
    !createdStudent && Boolean(name || phone || parentPhone || school || grade || gender),
    mutation.isPending || confirming, resetAndClose,
  );

  const submit = async () => {
    if (!formReady || submitRef.current || mutation.isPending) return;
    submitRef.current = true;
    setConfirming(true);
    let requested = false;
    try {
      const choice = await confirmPasswords({
        title: "학생 등록 최종 확인",
        message: `${name.trim()} 학생과 학부모의 초기 비밀번호 방식을 선택해 주세요.`,
        confirmText: "등록",
        studentPhone: normalizePhone(phone),
        parentPhone: normalizePhone(parentPhone),
      });
      if (choice) { requested = true; mutation.mutate(choice); }
    } finally {
      if (!requested) submitRef.current = false;
      setConfirming(false);
    }
  };

  return (
    <BottomSheet open={open} onClose={() => void requestClose()} title="학생 추가"
      closeDisabled={mutation.isPending || confirming}
      footer={!createdStudent && <Button intent="primary" className="w-full"
        onClick={() => void submit()} disabled={!formReady || confirming} loading={mutation.isPending}>
        {mutation.isPending ? "등록 중..." : "등록"}
      </Button>}>
      {createdStudent ? (
        <div className="flex flex-col gap-3" style={{ padding: "var(--tc-space-4) 0" }}>
          <div
            role={submitError ? "alert" : "status"}
            style={{
              padding: 14,
              borderRadius: "var(--tc-radius)",
              border: `1px solid ${submitError ? "var(--tc-danger)" : "var(--tc-success)"}`,
              background: submitError ? "var(--tc-danger-bg)" : "var(--tc-success-bg)",
            }}
          >
            <div className="text-sm font-bold" style={{ color: "var(--tc-text)" }}>
              {submitError ? "등록 완료 · 계정 확인 필요" : "등록 완료 · 계정 준비됨"}
            </div>
            <div className="text-[12px] mt-1" style={{ color: "var(--tc-text-secondary)" }}>
              로그인 ID: <strong>{createdStudent.psNumber || "확인되지 않음"}</strong>
            </div>
            {submitError && (
              <div className="text-[12px] mt-2" style={{ color: "var(--tc-danger)" }}>{submitError}</div>
            )}
          </div>
          <button
            type="button"
            className="w-full text-sm font-bold cursor-pointer"
            style={{ padding: 12, borderRadius: "var(--tc-radius)", border: "none", background: "var(--tc-primary)", color: "var(--tc-primary-contrast)" }}
            onClick={() => {
              void openStudentSupportPreview(createdStudent.id).catch((error) => {
                const message = error instanceof Error ? error.message : "학생 화면을 열지 못했습니다.";
                setSubmitError(message);
                teacherToast.error(message);
              });
            }}
          >
            학생 화면 바로 검수
          </button>
          <button
            type="button"
            className="w-full text-sm font-semibold cursor-pointer"
            style={{ padding: 11, borderRadius: "var(--tc-radius)", border: "1px solid var(--tc-border)", background: "var(--tc-surface)", color: "var(--tc-text)" }}
            onClick={resetAndClose}
          >
            확인하고 닫기
          </button>
        </div>
      ) : (
      <fieldset disabled={mutation.isPending} className="flex min-w-0 flex-col gap-2.5 border-0 m-0" style={{ padding: "var(--tc-space-3) 0" }}>
        <Field label="이름 *" value={name} onChange={setName} placeholder="학생 이름" />
        {validationError && (name || phone || parentPhone || grade) && <p role="status" className="text-[12px] font-semibold">{validationError}</p>}
        <p className="text-[11px]">{jsw ? "등록 전에 초기 비밀번호를 선택합니다." : "초기 비밀번호는 등록 마지막 확인창에서 학생·학부모 각각 선택합니다."}</p>
        <div className={jsw ? "flex flex-col gap-2" : "flex gap-2"}>
          {jsw && <NoStudentPhone checked={noPhone} onChange={checked => { setNoPhone(checked); if (checked) setPhone(""); }} />}
          {!noPhone && <Field label={jsw ? "학생 전화 (필수)" : "학생 전화 (로그인 ID)"} value={phone} onChange={setPhone} placeholder="010-" type="tel" />}
          <Field label={jsw && !noPhone ? "학부모 전화 (선택)" : "학부모 전화"} value={parentPhone} onChange={setParentPhone} placeholder="010-" type="tel" />
        </div>
        <div className="text-[11px]" style={{ color: "var(--tc-text-muted)" }}>
          학생 전화를 입력하면 그 번호를 로그인 ID로 사용합니다. 비우면 ID가 자동 부여됩니다.
        </div>

        {submitError && (
          <div
            role="alert"
            aria-live="assertive"
            className="text-[12px] font-semibold"
            style={{ padding: "10px 12px", borderRadius: "var(--tc-radius-sm)", border: "1px solid var(--tc-danger)", background: "var(--tc-danger-bg)", color: "var(--tc-danger)" }}
          >
            {submitError}
          </div>
        )}
        <div
          className="flex items-center gap-2"
          style={{
            padding: "10px 12px",
            borderRadius: "var(--tc-radius-sm)",
            border: "1px solid var(--tc-border-subtle)",
            background: "var(--tc-primary-bg)",
          }}>
          <MessageSquare size={ICON.xs} style={{ color: "var(--tc-primary)" }} />
          <div>
            <div className="text-[13px] font-semibold" style={{ color: "var(--tc-text)" }}>첫 수강 확정 시 계정 안내 발송</div>
            <div className="text-[11px]" style={{ color: "var(--tc-text-muted)" }}>
              {jsw ? "첫 수강 확정 때 학생에게 계정 안내를 보냅니다. 휴대폰이 없으면 학부모가 대신 받습니다." : "학생 명부 등록만으로는 발송되지 않으며, 실제 강의의 수강생으로 처음 확정될 때 학생·학부모에게 알림톡이 발송됩니다."}
            </div>
          </div>
        </div>
        <div className="flex gap-2">
          <Field label="학교" value={school} onChange={value => {
            setSchool(value);
            const type = schoolLevelFromName(value);
            if (type && slm.schoolTypes.includes(type)) setSchoolType(type);
          }} placeholder="학교명" />
          <Field label="학년" value={grade} onChange={setGrade} placeholder="예: 1" />
        </div>

        <SchoolLevelField allowed={slm.schoolTypes} value={schoolType} onChange={setSchoolType} />

        {/* Gender */}
        <div>
          <label className="text-[11px] font-semibold block mb-1" style={{ color: "var(--tc-text-muted)" }}>성별</label>
          <div className="flex gap-2">
            {([["M", "남"], ["F", "여"], ["", "미선택"]] as const).map(([val, label]) => (
              <button key={val} type="button" onClick={() => setGender(val as any)}
                className="flex-1 text-[12px] font-semibold cursor-pointer"
                style={{
                  padding: "7px", borderRadius: "var(--tc-radius)",
                  border: gender === val ? "2px solid var(--tc-primary)" : "1px solid var(--tc-border)",
                  background: gender === val ? "var(--tc-primary-bg)" : "var(--tc-surface-soft)",
                  color: gender === val ? "var(--tc-primary)" : "var(--tc-text-secondary)",
                  textAlign: "center",
                }}>
                {label}
              </button>
            ))}
          </div>
        </div>

      </fieldset>
      )}
    </BottomSheet>
  );
}

function Field({ label, value, onChange, placeholder, type = "text" }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string;
}) {
  const inputId = useId();

  return (
    <div className="flex-1 min-w-0">
      <label htmlFor={inputId} className="text-[11px] font-semibold block mb-1" style={{ color: "var(--tc-text-muted)" }}>{label}</label>
      <input id={inputId} type={type} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        autoComplete={type === "password" ? "new-password" : undefined}
        className="w-full text-sm"
        style={{ minHeight: 44, fontSize: 16, padding: "8px 10px", borderRadius: "var(--tc-radius-sm)", border: "1px solid var(--tc-border-strong)", background: "var(--tc-surface-soft)", color: "var(--tc-text)" }} />
    </div>
  );
}
