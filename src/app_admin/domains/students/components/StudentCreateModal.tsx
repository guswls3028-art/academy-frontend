import { useJeongseongwonProgram } from "@/shared/program";
import { contactError } from "@/shared/product/students/contactError";
import { NoStudentPhone } from "@/shared/product/students/StudentContact";
// PATH: src/app_admin/domains/students/components/StudentCreateModal.tsx
// 학생 등록 모달 — 초기 선택(1명만 등록 / 엑셀 업로드) 후 해당 폼 표시

import { useEffect, useId, useRef, useState } from "react";
import ExcelRowIssues from "@/shared/ui/excel/ExcelRowIssues";
import { FiCheckCircle, FiInfo, FiMessageSquare, FiSmartphone, FiUsers } from "react-icons/fi";
import { AdminModal, ModalBody, ModalFooter, ModalHeader, MODAL_WIDTH } from "@/shared/ui/modal";
import { FeatureHelp } from "@/shared/ui/guide/FeatureHelp";
import { Button } from "@/shared/ui/ds";
import { SessionBlockView } from "@/shared/ui/session-block";
import { PhoneInput010Blocks } from "@/shared/ui/PhoneInput010Blocks";
import ExcelUploadZone from "@/shared/ui/excel/ExcelUploadZone";
import {
  createStudent,
  studentCreationIdentity,
  uploadStudentBulkFromExcel,
  bulkResolveConflicts,
  getStudentDetail,
  mapStudent,
  type ClientStudent,
  type ClientStudentCustomFieldDefinition,
  type StudentCustomFieldValues,
} from "../api/students.api";
import {
  downloadStudentExcelTemplate,
  parseStudentExcel,
  type ParseStudentExcelResult,
} from "../excel/studentExcel";
import { asyncStatusStore } from "@/shared/ui/asyncStatus";
import { type SchoolType, useSchoolLevelMode } from "@/shared/hooks/useSchoolLevelMode";
import { feedback } from "@/shared/ui/feedback/feedback";
import { useConfirm } from "@/shared/ui/confirm";
import { formatPhone } from "@/shared/utils/formatPhone";
import { useRegistrationPasswordConfirmation, type RegistrationPasswordChoice } from "@/shared/product/students/RegistrationPasswordConfirmation";
import StudentCustomFieldsForm from "./StudentCustomFieldsForm";
import { presentStudentLoginReadback } from "./studentLoginReadback";
import styles from "./StudentCreateModal.module.css";

interface Props {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  onBulkProgress?: (progress: { current: number; total: number } | null) => void;
  customFieldDefinitions?: ClientStudentCustomFieldDefinition[];
}

type RegisterMode = "choice" | "single" | "excel";
type StudentCreateForm = {
  name: string;
  psNumber: string;
  gender: string;
  initialPassword: string;
  parentInitialPassword: string;
  studentPhone: string;
  omrCode: string;
  parentPhone: string;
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

type EditableStudentCreateField = Exclude<keyof StudentCreateForm, "active" | "customFields">;

const schoolSuffix: Record<SchoolType, string> = { ELEMENTARY: "초", MIDDLE: "중", HIGH: "고" };

function createInitialForm(defaultSchoolType: SchoolType): StudentCreateForm {
  return {
    name: "",
    psNumber: "",
    gender: "",
    initialPassword: "",
    parentInitialPassword: "",
    studentPhone: "",
    omrCode: "",
    parentPhone: "",
    schoolType: defaultSchoolType,
    school: "",
    grade: "",
    schoolClass: "",
    major: "",
    originMiddleSchool: "",
    address: "",
    memo: "",
    active: true,
    customFields: {},
  };
}

/* ── 첫 수강 계정 안내 알림톡 고정 안내 ── */

function WelcomeMessageNotice() {
  const jsw = useJeongseongwonProgram();
  return (
    <div className={styles.welcomeToggle} data-checked="true">
      <div className={styles.welcomeIcon} data-checked="true">
        <FiMessageSquare size={15} aria-hidden />
      </div>
      <div className={styles.welcomeContent}>
        <span className={styles.welcomeTitle} data-checked="true">
          첫 수강 확정 시 계정 안내 발송
        </span>
        <div className={styles.welcomeDescription}>
          {jsw ? "처음 수강할 때 학생에게 계정 안내를 보냅니다. 휴대폰이 없는 학생은 학부모 번호로 받습니다." : "학생 명부 등록만으로는 발송되지 않으며, 실제 강의의 수강생으로 처음 확정될 때 학생·학부모에게 알림톡이 발송됩니다."}
        </div>
      </div>
    </div>
  );
}

/* ── 백엔드 필드명 → 사용자 친화 이름 ── */
const fieldLabel: Record<string, string> = {
  ps_number: "아이디",
  parent_phone: "학부모 연락처",
  phone: "학생 연락처",
  name: "이름",
  omr_code: "OMR 코드",
  school: "학교",
  grade: "학년",
  gender: "성별",
};

/* ── 메인 모달 ── */

export default function StudentCreateModal({
  open,
  onClose,
  onSuccess,
  onBulkProgress,
  customFieldDefinitions = [],
}: Props) {
  const slm = useSchoolLevelMode();
  const loginHintId = useId();
  const schoolHintId = useId();
  const confirm = useConfirm();
  const jsw = useJeongseongwonProgram();
  const [noPhone, setNoPhone] = useState(false);
  const confirmPasswords = useRegistrationPasswordConfirmation();
  const confirmationInFlightRef = useRef(false);
  const excelReadVersionRef = useRef(0);
  const excelSubmissionRef = useRef(false);
  const [mode, setMode] = useState<RegisterMode>("choice");
  const [busy, setBusy] = useState(false);
  const [selectedExcelFile, setSelectedExcelFile] = useState<File | null>(null);
  const [parsedExcel, setParsedExcel] = useState<ParseStudentExcelResult | null>(null);
  const [deletedStudentConflict, setDeletedStudentConflict] = useState<{ student: ClientStudent; formData: StudentCreateForm & RegistrationPasswordChoice } | null>(null);
  const [submitError, setSubmitError] = useState("");

  const [form, setForm] = useState<StudentCreateForm>(() =>
    createInitialForm(slm.defaultSchoolType)
  );

  useEffect(() => {
    excelReadVersionRef.current += 1;
    if (!open) return;
    setMode("choice");
    setNoPhone(false);
    setBusy(excelSubmissionRef.current);
    confirmationInFlightRef.current = false;
    onBulkProgress?.(null);
    setSelectedExcelFile(null);
    setParsedExcel(null);
    setSubmitError("");
    setForm(createInitialForm(slm.defaultSchoolType));
    return () => { excelReadVersionRef.current += 1; };
  }, [open, onBulkProgress, slm.defaultSchoolType]);

  async function handleExcelFileSelect(file: File) {
    if (busy) return;
    const readVersion = ++excelReadVersionRef.current;
    setBusy(true);
    setSelectedExcelFile(null);
    setParsedExcel(null);
    try {
      const parsed = await parseStudentExcel(file, true, jsw);
      if (readVersion !== excelReadVersionRef.current) return;
      if (!parsed.rows.length && !parsed.issues?.length) {
        feedback.error("등록할 학생 데이터가 없습니다.");
        return;
      }
      setSelectedExcelFile(file);
      setParsedExcel(parsed);
    } catch (error) {
      if (readVersion !== excelReadVersionRef.current) return;
      feedback.error(error instanceof Error ? error.message : "엑셀 파일을 읽지 못했습니다.");
    } finally {
      if (readVersion === excelReadVersionRef.current) setBusy(false);
    }
  }

  function withSchoolType(current: StudentCreateForm, schoolType: SchoolType | undefined) {
    if (!schoolType || schoolType === current.schoolType) return current;
    const grade = slm.gradeRange(schoolType).includes(Number(current.grade)) ? current.grade : "";
    return { ...current, schoolType, grade };
  }

  function handleChange(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) {
    const { name, value } = e.target;
    setForm((p) => {
      const field = name as EditableStudentCreateField;
      const next = { ...p, [field]: value };
      if (name === "school") {
        const school = value.trim();
        return withSchoolType(next, slm.schoolTypes.find(type => school.endsWith(schoolSuffix[type])));
      }
      return next;
    });
  }

  function validate(): string | null {
    if (!String(form.name || "").trim()) return "이름을 입력해 주세요.";
    if (form.initialPassword && form.initialPassword.length < 4) {
      return "학생 초기 비밀번호를 4자 이상 입력해 주세요.";
    }
    if (form.parentInitialPassword && form.parentInitialPassword.length < 4) return "학부모 초기 비밀번호를 4자 이상 입력해 주세요.";

    const parent = String(form.parentPhone || "").trim();
    if (jsw) return contactError(form.studentPhone, parent, noPhone);
    if (!parent || parent.length !== 11) return "학부모 전화번호를 입력해 주세요. (010 뒤 8자리)";
    if (!/^010\d{8}$/.test(parent)) return "학부모 전화번호는 010 뒤 8자리 숫자여야 합니다.";

    const phone = String(form.studentPhone || "").trim();
    if (phone.length > 0 && phone.length < 11) return "학생 전화는 비우거나 010 뒤 8자리를 입력해 주세요.";
    if (phone.length === 11 && !/^010\d{8}$/.test(phone)) return "학생 전화번호는 010 뒤 8자리 숫자여야 합니다.";

    return null;
  }

  async function handleSubmit() {
    if (busy || confirmationInFlightRef.current) return;

    const err = validate();
    if (err) {
      setSubmitError(err);
      feedback.error(err);
      return;
    }
    setSubmitError("");

    const identity = studentCreationIdentity(form);
    const { studentPhone, parentPhone, psNumber } = identity;
    const schoolSummary = [
      String(form.school || "").trim(),
      (form.school.trim() || form.grade) && slm.getLabel(form.schoolType),
      form.grade ? `${form.grade}학년` : "",
    ].filter(Boolean).join(" · ") || "미입력";
    confirmationInFlightRef.current = true;
    const passwordChoice = await confirmPasswords({
      title: "학생 등록 최종 확인",
      message: "계정과 연락처를 확인하고 학생·학부모 비밀번호 방식을 선택해 주세요.",
      studentPhone,
      parentPhone,
      studentPassword: form.initialPassword,
      parentPassword: form.parentInitialPassword,
      review: {
        eyebrow: "학생 명부 등록 검토",
        items: [
          { label: "학생", value: String(form.name || "").trim(), tone: "accent" },
          { label: "로그인 ID", value: psNumber || "자동 부여" },
          { label: "학부모 연락처", value: formatPhone(parentPhone) },
          {
            label: "학생 연락처",
            value: studentPhone ? formatPhone(studentPhone) : form.studentPhone ? "없음 (학부모와 동일)" : "미입력",
          },
          { label: "학교·학년", value: schoolSummary },
        ],
        note: "지금은 학생 명부와 계정만 준비합니다. 강의 수강과 계정 안내 알림톡은 아직 발생하지 않습니다.",
      },
      confirmText: "확인하고 등록",
      cancelText: "다시 확인",
    });
    confirmationInFlightRef.current = false;
    if (!passwordChoice || busy) return;

    const registration = { ...form, ...identity, ...passwordChoice };
    setBusy(true);
    try {
      const student = await createStudent(registration);
      const loginId = String(student?.psNumber || "").trim();
      const readbackError = await presentStudentLoginReadback({
        confirm,
        studentId: student.id,
        expectedLoginId: psNumber || null,
        loginId,
        parentPhone,
      });
      if (readbackError) setSubmitError(readbackError);
      onSuccess();
      onClose();
    } catch (e: unknown) {
      const err = e as { response?: { data?: Record<string, unknown>; status?: number }; message?: string };
      if (err?.response?.status === 409 && err.response.data?.code === "deleted_student_exists" && err.response.data?.deleted_student) {
        setDeletedStudentConflict({
          student: mapStudent(err.response.data.deleted_student),
          formData: registration,
        });
        setBusy(false);
        return;
      }
      if (err?.response?.status === 409 && err.response.data?.code === "duplicate_student") {
        const message = "이미 있는 학생입니다.";
        setSubmitError(message);
        feedback.error(message);
        setBusy(false);
        return;
      }
      const data = err?.response?.data;
      let msg: string;
      if (data && typeof data === "object") {
        const detail = data.detail;
        if (typeof detail === "string") {
          msg = detail;
        } else {
          const parts = (Object.entries(data) as [string, unknown][])
            .filter(([k]) => k !== "code" && k !== "deleted_student")
            .map(([k, v]) => {
              const label = fieldLabel[k] ?? k;
              const val = Array.isArray(v) ? v.join(" ") : String(v ?? "");
              return val ? `${label}: ${val}` : label;
            });
          msg = parts.length ? parts.join("\n") : "입력값을 확인해 주세요.";
        }
      } else {
        msg = err instanceof Error ? err.message : "등록 요청 중 오류가 발생했습니다.";
      }
      setSubmitError(msg);
      feedback.error(msg);
    } finally {
      setBusy(false);
    }
  }

  async function handleRestoreDeletedStudent() {
    if (!deletedStudentConflict || busy) return;
    setBusy(true);
    try {
      const result = await bulkResolveConflicts(
        deletedStudentConflict.formData.initialPassword,
        [{
          row: 1,
          student_id: deletedStudentConflict.student.id,
          action: "restore",
          student_data: { ...deletedStudentConflict.formData },
        }],
        deletedStudentConflict.formData.parentInitialPassword,
        deletedStudentConflict.formData,
      );
      if (result.restored < 1) {
        const reason = result.failed[0]?.error;
        feedback.error(reason || "복원에 실패했습니다.");
        return;
      }
      feedback.success("학생이 복원되었습니다.");
      setDeletedStudentConflict(null);
      onSuccess();
      onClose();
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: string } }; message?: string };
      feedback.error(err?.response?.data?.detail || err?.message || "복원에 실패했습니다.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePermanentDeleteAndReregister() {
    if (!deletedStudentConflict || busy || confirmationInFlightRef.current) return;
    confirmationInFlightRef.current = true;
    const confirmed = await confirm({
      title: "학생 영구삭제 후 재등록 확인",
      message: "삭제 대기 중인 기존 기록을 영구삭제한 뒤 현재 입력값으로 새 학생을 등록합니다.",
      review: {
        eyebrow: "복구할 수 없는 작업 검토",
        items: [
          { label: "기존 학생", value: deletedStudentConflict.student.name || "이름 없음", tone: "warning" },
          { label: "기존 ID", value: deletedStudentConflict.student.psNumber || "자동 부여 ID" },
          { label: "학부모 연락처", value: formatPhone(deletedStudentConflict.student.parentPhone || "") || "미입력" },
          { label: "새 학생", value: deletedStudentConflict.formData.name.trim(), tone: "accent" },
        ],
        note: "기존 학생은 복구할 수 없습니다. 서버가 영구삭제와 새 계정 생성을 한 작업으로 처리하며, 새 등록이 실패하면 영구삭제도 취소합니다. 가능하면 먼저 ‘복원’을 사용하세요.",
      },
      confirmText: "영구삭제 후 재등록",
      cancelText: "취소",
      danger: true,
    });
    confirmationInFlightRef.current = false;
    if (!confirmed || busy) return;
    setBusy(true);
    try {
      const result = await bulkResolveConflicts(
        deletedStudentConflict.formData.initialPassword,
        [{
          row: 1,
          student_id: deletedStudentConflict.student.id,
          action: "delete",
          student_data: { ...deletedStudentConflict.formData },
        }],
        deletedStudentConflict.formData.parentInitialPassword,
        deletedStudentConflict.formData,
      );
      const resolvedStudentId = result.resolved.find((row) => row.state === "created")?.student_id;
      if (!resolvedStudentId) {
        throw new Error(result.failed[0]?.error || "영구삭제 후 재등록에 실패했습니다.");
      }
      const student = await getStudentDetail(resolvedStudentId);
      const loginId = (student?.psNumber ?? deletedStudentConflict.formData.psNumber?.trim()) || "(자동 부여됨)";
      const parentPhone = String(deletedStudentConflict.formData.parentPhone || "").trim();
      await presentStudentLoginReadback({
        confirm,
        studentId: student.id,
        expectedLoginId: deletedStudentConflict.formData.psNumber || null,
        loginId,
        parentPhone,
      });
      setDeletedStudentConflict(null);
      onSuccess();
      onClose();
    } catch (e: unknown) {
      const err = e as { response?: { data?: Record<string, unknown>; status?: number }; message?: string };
      const data = err?.response?.data;
      let msg: string;
      if (data && typeof data === "object") {
        const detail = data.detail;
        if (typeof detail === "string") {
          msg = detail;
        } else {
          const parts = (Object.entries(data) as [string, unknown][])
            .map(([k, v]) => {
              const label = fieldLabel[k] ?? k;
              const val = Array.isArray(v) ? v.join(" ") : String(v ?? "");
              return val ? `${label}: ${val}` : label;
            });
          msg = parts.length ? parts.join("\n") : "입력값을 확인해 주세요.";
        }
      } else {
        msg = err instanceof Error ? err.message : "등록 요청 중 오류가 발생했습니다.";
      }
      feedback.error(msg);
    } finally {
      setBusy(false);
    }
  }

  async function handleExcelRegister() {
    if (busy || excelSubmissionRef.current || confirmationInFlightRef.current || !selectedExcelFile || !parsedExcel?.rows.length) return;
    const readVersion = excelReadVersionRef.current;
    const eligibleCount = parsedExcel.rows.length;
    confirmationInFlightRef.current = true;
    const passwordChoice = await confirmPasswords({
      title: "학생 일괄 등록 최종 확인",
      studentPhoneAvailable: parsedExcel.rows.every((row) => !row.usesIdentifier && /^010\d{8}$/.test(row.studentPhone)),
      skipParent: jsw && parsedExcel.rows.every(row => !row.parentPhone),
      parentPhoneAvailable: parsedExcel.rows.every((row) => /^010\d{8}$/.test(row.parentPhone)),
      message: "파일과 등록 인원을 확인해 주세요. 확인 후 작업박스에서 처리 결과를 볼 수 있습니다.",
      review: {
        eyebrow: "학생 명부 일괄 등록 검토",
        items: [
          { label: "파일", value: selectedExcelFile.name },
          { label: "전체 행", value: `${parsedExcel.rows.length + (parsedExcel.issues?.length ?? 0)}명` },
          { label: "등록 요청", value: `${eligibleCount}명`, tone: "accent" },
          ...(parsedExcel.issues?.length ? [{ label: "입력 오류", value: `${parsedExcel.issues.length}명 · 해당 행은 등록되지 않습니다`, tone: "warning" as const }] : []),
        ],
        note: "학생 명부 등록 요청이며 강의 수강은 만들지 않습니다. 계정 안내 알림톡은 첫 수강 확정 때 별도로 발송됩니다.",
      },
      confirmText: `${eligibleCount}명 등록 요청`,
      cancelText: "다시 확인",
    });
    if (!passwordChoice || busy || excelSubmissionRef.current || readVersion !== excelReadVersionRef.current) {
      confirmationInFlightRef.current = false;
      return;
    }

    excelSubmissionRef.current = true;
    setBusy(true);
    try {
      const { job_id } = await uploadStudentBulkFromExcel(
        selectedExcelFile,
        passwordChoice,
      );
      if (!job_id) {
        feedback.error("작업 ID를 받지 못했습니다. 다시 시도해 주세요.");
        return;
      }
      asyncStatusStore.addWorkerJob(
        "학생 일괄 등록",
        job_id,
        "excel_parsing",
        undefined,
        { expectsCredentialDownload: passwordChoice.initialPasswordMode === "random" },
      );
      feedback.success(
        "등록 요청을 받았습니다. 작업박스에서 신규·기존·확인 필요 인원을 확인해 주세요.",
      );
      onSuccess();
      onClose();
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: string }; status?: number }; message?: string };
      const msg =
        typeof err?.response?.data?.detail === "string"
          ? err.response.data.detail
          : err?.response?.data?.detail
            ? String(err.response.data.detail)
            : err instanceof Error
              ? err.message
              : "등록 요청 중 오류가 발생했습니다.";
      feedback.error(msg);
    } finally {
      confirmationInFlightRef.current = false;
      excelSubmissionRef.current = false;
      setBusy(false);
    }
  }

  const handleClose = () => {
    if (excelSubmissionRef.current) return;
    excelReadVersionRef.current += 1;
    setDeletedStudentConflict(null);
    onClose();
  };

  const enterConfirm =
    busy || deletedStudentConflict
      ? undefined
      : mode === "single"
        ? handleSubmit
        : mode === "excel" && selectedExcelFile
          ? handleExcelRegister
          : undefined;
  const excelRowCount = parsedExcel?.rows.length ?? 0;
  const excelIssues = parsedExcel?.issues ?? [];
  const invalidExcelStudentPhoneNames = parsedExcel?.rows
    .filter((row) => row.usesIdentifier || !/^010\d{8}$/.test(row.studentPhone))
    .map((row) => row.name || "(이름 없음)") ?? [];
  const excelStudentPhoneCount = parsedExcel?.rows.filter((row) => !row.usesIdentifier).length ?? 0;
  const excelEligibleRowCount = excelRowCount;

  return (
    <AdminModal open={open} onClose={handleClose} type="action" width={MODAL_WIDTH.md} onEnterConfirm={enterConfirm}>
      <ModalHeader
        type="action"
        title="학생 등록"
        titleAction={<FeatureHelp tone="admin" title="학생 등록 안내" ariaLabel="학생 등록 도움말"
          topic={mode === "excel" ? "bulk-students" : "register-student"} />}
        description={mode === "choice" ? undefined : mode === "single" ? "학생 한 명 직접 등록" : "엑셀로 여러 명 등록"}
      />

      {mode === "choice" ? (
        <ModalBody>
          <div className="modal-scroll-body grid gap-6 w-full max-w-full box-border">
            <div>
              <div className="modal-section-label mb-3">등록 방식</div>
              <div className={styles.modeChoices}>
                <SessionBlockView
                  variant="n1"
                  className="session-block--card-sm"
                  compact={false}
                  selected={false}
                  showCheck={false}
                  title="1명만 등록"
                  desc="학생 정보 직접 입력"
                  onClick={() => setMode("single")}
                  ariaLabel="1명만 등록"
                />
                <SessionBlockView
                  variant="supplement"
                  className="session-block--card-sm"
                  compact={false}
                  selected={false}
                  showCheck={false}
                  title="엑셀 업로드"
                  desc="여러 명 한 번에 등록"
                  onClick={() => setMode("excel")}
                  ariaLabel="엑셀 업로드"
                />
              </div>
            </div>
          </div>
        </ModalBody>
      ) : null}

      {mode !== "choice" ? (
        <>
          <ModalBody key={mode}>
            {deletedStudentConflict ? (
          <div className={`modal-scroll-body modal-scroll-body--compact ${styles.conflictPanel}`}>
            <div className={styles.conflictTitle}>
              삭제 대기중인 학생입니다. 복구하시겠습니까?
            </div>
            <div className={styles.conflictCard}>
              <div className={styles.conflictField}>
                <strong>이름:</strong> {deletedStudentConflict.student.name || "-"}
              </div>
              <div className={styles.conflictField}>
                <strong>PS 번호:</strong> {deletedStudentConflict.student.psNumber || "-"}
              </div>
              <div className={styles.conflictField}>
                <strong>학부모 전화:</strong> {deletedStudentConflict.student.parentPhone || "-"}
              </div>
              {deletedStudentConflict.student.studentPhone && (
                <div>
                  <strong>학생 전화:</strong> {deletedStudentConflict.student.studentPhone}
                </div>
              )}
            </div>
            <div className={styles.conflictActions}>
              <Button
                intent="primary"
                onClick={handleRestoreDeletedStudent}
                disabled={busy}
                className={styles.fullWidth}
              >
                복원
              </Button>
              <Button
                onClick={handlePermanentDeleteAndReregister}
                disabled={busy}
                className={styles.fullWidth}
              >
                즉시삭제 후 재등록
              </Button>
              <Button
                onClick={() => setDeletedStudentConflict(null)}
                disabled={busy}
                className={styles.fullWidth}
              >
                취소
              </Button>
            </div>
          </div>
        ) : mode === "single" ? (
        <div className={`modal-scroll-body modal-scroll-body--compact ${styles.singleStack}`}>
          {/* 알림톡 발송 안내 */}
          <WelcomeMessageNotice />

          {submitError && (
            <div className={styles.submitError} role="alert" aria-live="assertive">
              <strong>등록 결과를 확인해 주세요.</strong>
              <span>{submitError}</span>
            </div>
          )}

          {/* 첫 블록: 이름(우측에 성별) · 로그인 아이디 · 초기 비밀번호 · 학부모 전화 */}
          <div className="modal-form-group">
            <div className={`modal-form-row modal-form-row--1-auto ${styles.nameRow}`}>
              <input
                name="name"
                placeholder="이름"
                value={form.name ?? ""}
                onChange={handleChange}
                className={`ds-input ${styles.nameInput}`}
                data-required="true"
                data-invalid={!String(form.name || "").trim() ? "true" : "false"}
                disabled={busy}
                autoFocus
              />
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
            <div className={styles.fieldWithHint}>
              <input
                name="psNumber"
                placeholder="로그인 아이디 (선택)"
                aria-label="로그인 아이디 (선택)"
                aria-describedby={loginHintId}
                value={form.psNumber ?? ""}
                onChange={handleChange}
                className="ds-input"
                disabled={busy}
              />
              <p id={loginHintId} className="modal-phone-desc">
                비우면 학생 전화번호를 아이디로 사용합니다. 학생 본인 번호가 없으면 아이디가 자동으로 정해집니다.
              </p>
            </div>
            <p className="modal-hint">{jsw ? "등록 전 계정과 초기 비밀번호를 확인합니다." : "등록 마지막 확인창에서 학생과 학부모의 초기 비밀번호를 각각 선택합니다."}</p>
            {jsw && <NoStudentPhone checked={noPhone} disabled={busy} onChange={checked => {
              setSubmitError("");
              setNoPhone(checked);
              if (checked) setForm(p => ({ ...p, studentPhone: "" }));
            }} />}
            {!noPhone && (
            <div className="modal-phone-row">
              <span className="modal-phone-label">{jsw ? "학생 전화번호 (필수)" : "학생 전화번호 (선택)"}</span>
              {!jsw && <span className="modal-phone-desc">학부모와 같은 번호는 학생 연락처로 저장하지 않습니다.</span>}
              <PhoneInput010Blocks
                value={form.studentPhone ?? ""}
                onChange={(v) => { setSubmitError(""); setForm((p) => ({ ...p, studentPhone: v })); }}
                disabled={busy}
                blockClassName="modal-phone-block"
                inputClassName="modal-phone-block-input"
                aria-label="학생 전화"
              />
            </div>
            )}
            <div className="modal-phone-row">
              <span className="modal-phone-label">{jsw && !noPhone ? "학부모 전화번호 (선택)" : "학부모 전화번호 (필수)"}</span>
              <span className="modal-phone-desc">{jsw ? noPhone ? "학생 대신 연락받을 번호입니다." : "학부모를 선택한 경우에만 연락합니다." : "알림톡·연락 수신용입니다."}</span>
              <PhoneInput010Blocks
                value={form.parentPhone ?? ""}
                onChange={(v) => { setSubmitError(""); setForm((p) => ({ ...p, parentPhone: v })); }}
                disabled={busy}
                blockClassName="modal-phone-block"
                inputClassName="modal-phone-block-input"
                data-invalid={String(form.parentPhone ?? "").trim().length > 0 && String(form.parentPhone ?? "").trim().length !== 11}
                aria-label="학부모 전화"
              />
            </div>
          </div>

          {/* 선택 입력 블록 */}
          <div className="modal-form-group modal-form-group--neutral">
            <div className={`modal-form-row modal-form-row--1-auto-auto ${styles.schoolRow}`}>
              <input
                name="school"
                placeholder="학교명"
                aria-label="학교명"
                aria-describedby={schoolHintId}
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
                  const type = slm.schoolTypes.find(option => option === e.target.value);
                  setForm(current => withSchoolType(current, type));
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
              <p id={schoolHintId} className="modal-phone-desc">
                학교명 끝 글자({slm.schoolTypes.map(type => schoolSuffix[type]).join("·")})에 맞춰 학교급을 자동으로 선택합니다.
              </p>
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
              rows={1}
              placeholder="메모"
              value={form.memo ?? ""}
              onChange={handleChange}
              className={`ds-textarea ${styles.memoTextarea}`}
              disabled={busy}
            />
          </div>

          <StudentCustomFieldsForm
            definitions={customFieldDefinitions}
            values={form.customFields}
            onChange={(key, value) => setForm((previous) => ({
              ...previous,
              customFields: { ...previous.customFields, [key]: value },
            }))}
            disabled={busy}
          />

        </div>
        ) : (
        <div className={`modal-scroll-body modal-scroll-body--compact ${styles.excelStack}`}>
          {/* 상단: 등록방식 변경 */}
          <div className={styles.backModeWrapper}>
            <button
              type="button"
              onClick={() => setMode("choice")}
              className={`modal-hint ${styles.modeBackButton}`}
            >
              &larr; 등록 방식 변경
            </button>
          </div>

          {/* 알림톡 발송 안내 */}
          <div className={styles.sectionSpacing}>
            <WelcomeMessageNotice />
          </div>

          <section className={styles.excelSection} aria-labelledby="student-excel-file-heading">
            <div className={styles.excelSectionHeader}>
              <div>
                <span className={styles.stepLabel}>1</span>
                <span id="student-excel-file-heading" className={styles.excelSectionTitle}>
                  학생 명단 선택
                </span>
              </div>
              <span className={styles.excelSectionDescription}>{jsw ? "이름과 학생 전화번호를 입력하세요. 학생 휴대폰이 없으면 학생 번호를 비우고 학부모 번호를 입력하세요." : "이름·학부모 전화번호 필수"}</span>
            </div>
            <Button
              intent="secondary"
              onClick={() => {
                void downloadStudentExcelTemplate(slm.mode, customFieldDefinitions, jsw)
                  .catch(() => feedback.error("엑셀 양식 다운로드에 실패했습니다."));
              }}
              disabled={busy}
            >
              엑셀 양식 다운로드
            </Button>
            <ExcelUploadZone
              onFileSelect={handleExcelFileSelect}
              selectedFile={selectedExcelFile}
              onClearFile={() => {
                excelReadVersionRef.current += 1;
                setSelectedExcelFile(null);
                setParsedExcel(null);
              }}
              disabled={busy}
              hintText="안전한 .xlsx 파일 · 최대 10MB"
            />
            {busy && !parsedExcel ? (
              <p className="modal-hint" role="status">엑셀 파일을 읽고 있습니다…</p>
            ) : null}

            {parsedExcel ? (
              <div
                className={styles.fileReview}
                data-tone={excelIssues.length ? "warning" : "ready"}
                role="region"
                aria-label="엑셀 파일 확인 결과"
                aria-live="polite"
              >
                <div className={styles.fileReviewHeading}>
                  {excelIssues.length ? <FiInfo aria-hidden /> : <FiCheckCircle aria-hidden />}
                  <strong>{excelIssues.length ? "확인 필요한 행이 있습니다" : "파일을 읽었습니다"}</strong>
                  <span>{excelIssues.length ? `정상 ${excelRowCount}명 · 입력 확인 ${excelIssues.length}명` : "등록 전에 아래 인원을 확인해 주세요."}</span>
                </div>
                <div className={styles.fileMetrics}>
                  <div className={styles.fileMetric}>
                    <FiUsers aria-hidden />
                    <span>읽은 학생</span>
                    <strong>{excelRowCount + excelIssues.length}명</strong>
                  </div>
                  <div className={styles.fileMetric}>
                    <FiSmartphone aria-hidden />
                    <span>학생 전화번호 있음</span>
                    <strong>{excelStudentPhoneCount}명</strong>
                  </div>
                  <div
                    className={styles.fileMetric}
                    data-tone={invalidExcelStudentPhoneNames.length > 0 ? "notice" : "neutral"}
                  >
                    <FiInfo aria-hidden />
                    <span>없음·식별번호 사용</span>
                    <strong>{invalidExcelStudentPhoneNames.length}명</strong>
                  </div>
                </div>
                {excelIssues.length > 0 ? (
                  <div className={styles.phoneCoverageNotice} data-tone="warning" role="alert">
                    <strong>입력 확인 필요 {excelIssues.length}명</strong>
                    <p>{excelRowCount > 0
                      ? `아래 행은 등록되지 않습니다. 파일을 수정해 다시 선택하거나 정상 ${excelRowCount}명만 먼저 등록할 수 있습니다.`
                      : "등록 가능한 행이 없습니다. 아래 오류를 수정한 뒤 파일을 다시 선택해 주세요."}</p>
                    <ExcelRowIssues issues={excelIssues} />
                  </div>
                ) : null}
                {invalidExcelStudentPhoneNames.length > 0 ? (
                  <div
                    className={styles.phoneCoverageNotice}
                    data-tone="ready"
                  >
                    {invalidExcelStudentPhoneNames.length}명도 자동 아이디를 받아 함께 등록됩니다.
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>

          <section className={styles.excelSection} aria-labelledby="student-excel-password-heading">
            <div className={styles.excelSectionHeader}>
              <div>
                <span className={styles.stepLabel}>2</span>
                <span id="student-excel-password-heading" className={styles.excelSectionTitle}>
                  신규 학생 비밀번호
                </span>
              </div>
              <span className={styles.excelSectionDescription}>기존 계정의 비밀번호는 바뀌지 않음</span>
            </div>
            <p className="modal-hint">{jsw ? "등록할 계정의 초기 비밀번호를 마지막에 선택합니다." : "등록 마지막 확인창에서 학생·학부모 각각의 초기 비밀번호 방식을 선택합니다."}</p>
          </section>

          <aside className={styles.identityGuide} aria-label="기존 학생 확인 규칙">
            <div className={styles.identityGuideTitle}>
              <FiInfo aria-hidden />
              기존 학생을 이렇게 확인합니다
            </div>
            <ul>
              <li>학생 전화번호가 있으면 같은 번호의 기존 학생을 먼저 찾습니다.</li>
              <li>번호가 없거나 다르면 <strong>이름 전체 + 학부모 전화번호</strong>로 확인합니다.</li>
              <li><strong>김지우a·김지우1·괄호 표기도 이름 그대로</strong>이며, 형제·자매는 학부모 번호가 같아도 됩니다.</li>
            </ul>
          </aside>
        </div>
        )}
      </ModalBody>
      </>
      ) : null}

      <ModalFooter
        left={
          mode === "choice" ? null : mode === "excel" ? (
            <span className={`modal-hint ${styles.footerHint}`}>
              {parsedExcel
                ? `정상 ${excelRowCount}명${excelIssues.length ? ` · 입력 확인 ${excelIssues.length}명` : " · 전원 등록 요청 가능"}`
                : "엑셀 파일을 선택하면 등록 인원을 먼저 확인합니다"}
            </span>
          ) : null
        }
        right={
          <>
            <Button intent="secondary" onClick={handleClose} disabled={busy}>
              취소
            </Button>
            {mode === "single" && (
              <Button intent="primary" onClick={handleSubmit} disabled={busy}>
                {busy ? "등록 중…" : "등록"}
              </Button>
            )}
            {mode === "excel" && selectedExcelFile && (
              <Button
                intent="primary"
                onClick={handleExcelRegister}
                disabled={busy || excelEligibleRowCount === 0}
              >
                {busy ? "요청 중…" : `${excelEligibleRowCount}명 등록 요청`}
              </Button>
            )}
          </>
        }
      />
    </AdminModal>
  );
}
