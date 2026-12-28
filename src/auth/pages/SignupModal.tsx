import { useJeongseongwonProgram } from "@/shared/program";
import { contactError } from "@/shared/product/students/contactError";
import { NoStudentPhone } from "@/shared/product/students/StudentContact";
import { useState, useEffect, useCallback, useRef, useLayoutEffect } from "react";
import { CircleHelp } from "lucide-react";
import {
  submitRegistrationRequest,
  sendExistingCredentials,
  checkSignupDuplicate,
} from "@/shared/api/contracts/publicRegistration";
import { PhoneInput010Blocks } from "@/shared/ui/PhoneInput010Blocks";
import { useSchoolLevelMode } from "@/shared/hooks/useSchoolLevelMode";
import type { SchoolType } from "@/shared/hooks/useSchoolLevelMode";
import styles from "./LoginPage.module.css";
import { useRegistrationPasswordConfirmation } from "@/shared/product/students/RegistrationPasswordConfirmation";
import { useConfirm } from "@/shared/ui/confirm";
import { useSignupDialogFocus } from "./useSignupDialogFocus";

interface SignupModalProps {
  open: boolean;
  onClose: () => void;
}

const INITIAL_FORM = {
  name: "",
  username: "",
  initialPassword: "",
  passwordConfirmation: "",
  parentPhone: "",
  phone: "",
  schoolType: "HIGH" as SchoolType,
  elementarySchool: "",
  highSchool: "",
  middleSchool: "",
  highSchoolClass: "",
  major: "",
  grade: "",
  gender: "",
  address: "",
  originMiddleSchool: "",
  memo: "",
};

type SignupField = keyof typeof INITIAL_FORM;
type SignupErrors = Partial<Record<SignupField, string>>;
type SignupConflict =
  | { code: "already_registered"; phone: string; name: string }
  | { code: "registration_pending" | "recovery_requested" };

const signupFields = new Map<string, SignupField>([
  ["name", "name"], ["gender", "gender"], ["username", "username"], ["ps_number", "username"],
  ["initial_password", "initialPassword"], ["password_confirmation", "passwordConfirmation"],
  ["phone", "phone"], ["parent_phone", "parentPhone"], ["school_type", "schoolType"],
  ["elementary_school", "elementarySchool"], ["middle_school", "middleSchool"], ["high_school", "highSchool"],
  ["grade", "grade"], ["high_school_class", "highSchoolClass"], ["major", "major"],
  ["origin_middle_school", "originMiddleSchool"], ["address", "address"],
]);

const cx = (...classes: Array<string | false | null | undefined>) => classes.filter(Boolean).join(" ");

export default function SignupModal({ open, onClose }: SignupModalProps) {
  const slm = useSchoolLevelMode();
  const confirmPasswords = useRegistrationPasswordConfirmation();
  const confirm = useConfirm();
  const jsw = useJeongseongwonProgram();
  const [noPhone, setNoPhone] = useState(false);
  const [form, setForm] = useState<typeof INITIAL_FORM>({ ...INITIAL_FORM, schoolType: slm.defaultSchoolType });
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<SignupErrors>({});
  const focusError = useRef(false);
  const [pending, setPending] = useState(false);
  const [success, setSuccess] = useState<"approved" | "pending" | null>(null);
  const [duplicateInfo, setDuplicateInfo] = useState<SignupConflict | null>(null);
  const [usernameCheck, setUsernameCheck] = useState<{ available: boolean; reason?: string } | null>(null);
  const [phoneCheck, setPhoneCheck] = useState<{ available: boolean; reason?: string } | null>(null);
  const [checkingUsername, setCheckingUsername] = useState(false);
  const [checkingPhone, setCheckingPhone] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [usernameCheckError, setUsernameCheckError] = useState(false);
  const [phoneCheckError, setPhoneCheckError] = useState(false);
  const usernameRequest = useRef(0);
  const phoneRequest = useRef(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closingRef = useRef(false);
  const submissionRef = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const duplicateTitleRef = useRef<HTMLParagraphElement>(null);
  const phonesComplete = /^010\d{8}$/.test(form.phone) && (jsw || /^010\d{8}$/.test(form.parentPhone));
  const sharesParentPhone = phonesComplete && form.phone === form.parentPhone;
  const checks = {
    username: { check: usernameCheck, checking: checkingUsername, failed: usernameCheckError, label: "아이디" },
    phone: { check: phoneCheck, checking: checkingPhone, failed: phoneCheckError, label: "전화번호" },
  };

  useEffect(() => {
    if (duplicateInfo) duplicateTitleRef.current?.focus();
  }, [duplicateInfo]);

  function showErrors(fields: SignupErrors, message = "") {
    focusError.current = true;
    setFieldErrors(fields);
    setError(message);
  }

  function focusInvalid(message: string, field: SignupField) {
    showErrors({ [field]: message });
  }

  // Wait for the field messages to be mounted and the final confirmation to close.
  useLayoutEffect(() => {
    if (!focusError.current) return;
    focusError.current = false;
    let target = dialogRef.current?.querySelector<HTMLElement>(
      '[aria-describedby^="signup-error-"], [data-signup-error]',
    );
    if (!target) return;
    if (target instanceof HTMLInputElement && target.inputMode === "numeric" && target.value.length === 4) {
      const last = target.nextElementSibling;
      if (last instanceof HTMLInputElement && last.value.length < 4) target = last;
    }
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [fieldErrors]);

  function updateField<K extends SignupField>(field: K, value: typeof INITIAL_FORM[K]) {
    setForm((f) => ({ ...f, [field]: value, ...(field === "schoolType" ? { grade: "" } : {}) }));
    setFieldErrors((current) => {
      if (!Object.keys(current).length) return current;
      const next = { ...current };
      delete next[field];
      if (field === "initialPassword") delete next.passwordConfirmation;
      if (field === "schoolType") {
        delete next.grade;
        delete next.highSchool;
        delete next.middleSchool;
        delete next.elementarySchool;
        delete next.major;
        delete next.originMiddleSchool;
      }
      return next;
    });
  }

  function validationProps(field: SignupField) {
    if (fieldErrors[field]) return { "aria-invalid": true, "aria-describedby": "signup-error-" + field };
    if (sharesParentPhone && !fieldErrors.phone && (field === "phone" || field === "parentPhone")) {
      return { "aria-describedby": "signup-check-phone" };
    }
    if (field === "passwordConfirmation" && form.passwordConfirmation) {
      return { "aria-invalid": form.passwordConfirmation !== form.initialPassword, "aria-describedby": "signup-pw-confirm-status" };
    }
    if (field === "username" || field === "phone") {
      const { check, checking, failed } = checks[field];
      if (check && !checking && !failed) {
        return { "aria-invalid": !check.available, "aria-describedby": "signup-check-" + field };
      }
    }
    return {};
  }

  function fieldError(field: SignupField) {
    return fieldErrors[field] && (
      <span id={"signup-error-" + field} role="alert" className={cx(styles.signupValidationStatus, styles.signupValidationBlocked)}>
        {fieldErrors[field]}
      </span>
    );
  }

  function duplicateStatus(field: "username" | "phone") {
    if (field === "phone" && sharesParentPhone) {
      return (
        <span id="signup-check-phone" role="status" className={cx(styles.signupValidationStatus, styles.signupValidationMuted)}>
          {jsw ? "학생 번호와 다른 번호를 입력해 주세요." : "같은 번호는 학부모 연락처로만 사용합니다."}
        </span>
      );
    }
    const { check, checking, failed, label } = checks[field];
    if (checking) return <span className={cx(styles.signupValidationStatus, styles.signupValidationMuted)}>확인 중...</span>;
    if (failed) return <span role="status" className={styles.signupValidationStatus}>중복 확인을 마치지 못했습니다. 가입 신청 시 다시 확인합니다.</span>;
    if (!check) return null;
    return (
      <span id={"signup-check-" + field} role="status" className={cx(styles.signupValidationStatus, check.available ? styles.signupValidationAvailable : styles.signupValidationBlocked)}>
        {check.available ? "사용 가능한 " + label + "입니다." : check.reason || "사용할 수 없는 " + label + "입니다."}
      </span>
    );
  }

  const handleClose = useCallback(async () => {
    if (pending || submissionRef.current || closingRef.current) return;
    closingRef.current = true;
    try {
      const hasInput = Object.entries(form).some(([key, value]) => key !== "schoolType" && value !== "");
      if (!success && !duplicateInfo && hasInput && !await confirm({
        title: "가입 작성을 그만둘까요?",
        message: "닫으면 입력한 내용이 지워집니다.",
        confirmText: "닫기", cancelText: "계속 작성",
      })) return;
      onClose();
      setError("");
      setSuccess(null);
    } finally {
      closingRef.current = false;
    }
  }, [onClose, pending, form, success, duplicateInfo, confirm]);

  const resetPhoneCheck = useCallback(() => {
    phoneRequest.current += 1;
    setCheckingPhone(false);
    setPhoneCheck(null);
    setPhoneCheckError(false);
  }, []);

  const resetDuplicateChecks = useCallback(() => {
    usernameRequest.current += 1;
    setCheckingUsername(false);
    setUsernameCheck(null);
    setUsernameCheckError(false);
    resetPhoneCheck();
  }, [resetPhoneCheck]);

  // 모달 열릴 때 폼 초기화 (defaultSchoolType 반영)
  useEffect(() => {
    if (open) {
      setForm({ ...INITIAL_FORM, schoolType: slm.defaultSchoolType });
      setError("");
      setSuccess(null);
      setDuplicateInfo(null);
      setFieldErrors({});
      setShowGuide(false);
      setNoPhone(false);
      resetDuplicateChecks();
      submissionRef.current = false;
    }
  }, [open, slm.defaultSchoolType, resetDuplicateChecks]);

  async function handleCheckUsername() {
    const request = ++usernameRequest.current;
    const val = form.username.trim();
    if (!val) { setUsernameCheck(null); return; }
    setCheckingUsername(true);
    setUsernameCheckError(false);
    try {
      const res = await checkSignupDuplicate({ username: val });
      if (request === usernameRequest.current) setUsernameCheck(res.username ?? null);
    } catch { if (request === usernameRequest.current) setUsernameCheckError(true); }
    finally { if (request === usernameRequest.current) setCheckingUsername(false); }
  }

  async function handleContactBlur(event: React.FocusEvent<HTMLDivElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node)) return;
    if (!phonesComplete || sharesParentPhone || checkingPhone || phoneCheck) return;
    const request = ++phoneRequest.current;
    setCheckingPhone(true);
    setPhoneCheckError(false);
    try {
      const res = await checkSignupDuplicate({ phone: form.phone });
      if (request === phoneRequest.current) setPhoneCheck(res.phone ?? null);
    } catch { if (request === phoneRequest.current) setPhoneCheckError(true); }
    finally { if (request === phoneRequest.current) setCheckingPhone(false); }
  }

  useSignupDialogFocus(open, dialogRef, nameRef, handleClose);
  useEffect(() => () => {
    usernameRequest.current += 1;
    phoneRequest.current += 1;
  }, [open]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || submissionRef.current) return;
    setError("");
    setFieldErrors({});

    if (!form.name.trim()) { focusInvalid("이름을 입력해 주세요.", "name"); return; }
    if (!form.gender.trim()) { focusInvalid("성별을 선택해 주세요.", "gender"); return; }
    if (!form.username.trim()) { focusInvalid("아이디를 입력해 주세요.", "username"); return; }
    if (!form.initialPassword.trim() || form.initialPassword.length < 4) {
      focusInvalid("초기 비밀번호를 4자 이상 입력해 주세요.", "initialPassword"); return;
    }
    if (form.passwordConfirmation !== form.initialPassword) {
      focusInvalid("비밀번호가 일치하지 않습니다.", "passwordConfirmation"); return;
    }
    const phone = form.phone.replace(/\D/g, "");
    if (jsw) {
      const issue = contactError(phone, form.parentPhone, noPhone);
      if (issue) {
        focusInvalid(issue, !noPhone && phone.length !== 11 ? "phone" : "parentPhone");
        return;
      }
    }
    if (!jsw && (phone.length !== 11 || !phone.startsWith("010"))) {
      focusInvalid("휴대전화를 010 뒤 8자리로 입력해 주세요.", "phone"); return;
    }
    const parentPhone = form.parentPhone.replace(/\D/g, "");
    if (!jsw && (parentPhone.length !== 11 || !parentPhone.startsWith("010"))) {
      focusInvalid("학부모 전화번호를 010 뒤 8자리로 입력해 주세요.", "parentPhone"); return;
    }
    if (form.schoolType === "HIGH") {
      if (!form.highSchool.trim()) { focusInvalid("고등학교명을 입력해 주세요.", "highSchool"); return; }
    } else if (form.schoolType === "MIDDLE") {
      if (!form.middleSchool.trim()) { focusInvalid("중학교명을 입력해 주세요.", "middleSchool"); return; }
    } else if (form.schoolType === "ELEMENTARY") {
      if (!form.elementarySchool.trim()) { focusInvalid("초등학교명을 입력해 주세요.", "elementarySchool"); return; }
    }
    const allowedGrades = slm.gradeRange(form.schoolType);
    const gradeNum = form.grade.trim() ? Number(form.grade) : NaN;
    if (!form.grade.trim() || isNaN(gradeNum) || !allowedGrades.includes(gradeNum)) {
      focusInvalid(`학년을 입력해 주세요. (1~${allowedGrades[allowedGrades.length - 1]})`, "grade"); return;
    }
    if (slm.showOriginMiddleSchool(form.schoolType) && !form.originMiddleSchool.trim()) {
      focusInvalid("출신중학교를 입력해 주세요.", "originMiddleSchool"); return;
    }
    if (!form.address.trim()) { focusInvalid("주소를 입력해 주세요.", "address"); return; }

    submissionRef.current = true;
    setPending(true);
    try {
      const choice = await confirmPasswords({ title: "가입 신청 최종 확인", message: "학생 비밀번호는 입력한 값으로 유지합니다. 신규 학부모 계정의 비밀번호 방식을 선택해 주세요.", confirmText: "가입 신청", parentPhone, studentAlreadySelected: true, publicSignup: true });
      if (!choice) return;
      const result = await submitRegistrationRequest({
        name: form.name.trim(),
        username: form.username.trim() || undefined,
        initialPassword: form.initialPassword,
        parentInitialPasswordMode: choice.parentInitialPasswordMode,
        parentInitialPassword: choice.parentInitialPassword,
        passwordConfirmation: form.passwordConfirmation,
        parentPhone: parentPhone,
        noPhone: jsw && noPhone,
        phone,
        schoolType: form.schoolType,
        highSchool: form.highSchool.trim() || undefined,
        middleSchool: form.middleSchool.trim() || undefined,
        elementarySchool: form.elementarySchool.trim() || undefined,
        highSchoolClass: form.highSchoolClass.trim(),
        major: form.major.trim() || undefined,
        grade: gradeNum,
        gender: form.gender.trim(),
        address: form.address.trim(),
        originMiddleSchool: form.originMiddleSchool.trim() || undefined,
        memo: form.memo.trim() || undefined,
      });
      setSuccess(result);
    } catch (err: unknown) {
      const res = err && typeof err === "object" && "response" in err
        ? (err as { response?: { data?: Record<string, unknown>; status?: number } }).response
        : null;
      const data = res?.data as Record<string, unknown> | undefined;
      const status = res?.status;

      if (status === 409 && (data?.code === "already_registered" || data?.code === "registration_pending")) {
        resetDuplicateChecks();
        // Older servers may include another student's details. Use only the submitted values.
        setDuplicateInfo(data.code === "already_registered"
          ? { code: "already_registered", phone, name: form.name.trim() }
          : { code: "registration_pending" });
        return;
      }

      const details = data?.detail && typeof data.detail === "object" && !Array.isArray(data.detail)
        ? data.detail : data;
      const fields: SignupErrors = {};
      const messages: string[] = [];
      for (const [key, value] of Object.entries(details ?? {})) {
        const message = Array.isArray(value) ? value.filter((v) => typeof v === "string").join(" ") : value;
        if (typeof message !== "string" || !message) continue;
        const field = signupFields.get(key);
        if (field && (field !== "originMiddleSchool" || slm.showOriginMiddleSchool(form.schoolType))
          && (field !== "major" || slm.showTrack(form.schoolType))
          && (field !== "highSchool" || form.schoolType === "HIGH")
          && (field !== "middleSchool" || form.schoolType === "MIDDLE")
          && (field !== "elementarySchool" || form.schoolType === "ELEMENTARY")) {
          fields[field] = message;
        } else if (field || key === "detail" || key === "non_field_errors" || key === "parent_initial_password" || key === "parent_initial_password_mode") {
          messages.push(message);
        }
      }
      if (!messages.length && !Object.keys(fields).length) {
        messages.push(typeof data?.error === "string" ? data.error
          : !data && err instanceof Error ? err.message
          : status === 400 ? "입력값을 확인해 주세요." : "제출에 실패했습니다.");
      }
      showErrors(fields, messages.join(" "));
    } finally {
      submissionRef.current = false;
      setPending(false);
    }
  }

  async function requestCredentials() {
    if (duplicateInfo?.code !== "already_registered" || pending || submissionRef.current) return;
    submissionRef.current = true;
    setPending(true);
    setError("");
    try {
      await sendExistingCredentials({ phone: duplicateInfo.phone, name: duplicateInfo.name });
      setDuplicateInfo({ code: "recovery_requested" });
    } catch {
      showErrors({}, "요청 결과를 확인하지 못했습니다. 잠시 후 다시 요청해 주세요.");
    } finally {
      submissionRef.current = false;
      setPending(false);
    }
  }

  if (!open) return null;

  return (
    <div ref={dialogRef} className={styles.overlay} role="dialog" aria-modal="true" aria-labelledby="signup-modal-title">
      <div className={`${styles.overlayCard} ${styles.overlayCardWide}`} onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className={styles.overlayClose}
          onClick={handleClose}
          aria-label="닫기"
          disabled={pending}
        >
          ✕
        </button>
        <div className={styles.signupTitleRow}>
          <h2 id="signup-modal-title" className={styles.overlayTitle}>학생 회원가입</h2>
          <button
            type="button"
            className={styles.signupHelpButton}
            aria-label="회원가입 안내 보기"
            aria-expanded={showGuide}
            aria-controls="signup-guide-panel"
            title="회원가입 안내"
            onClick={() => setShowGuide((v) => !v)}
          >
            <CircleHelp size={16} aria-hidden />
          </button>
        </div>
        <p className={styles.overlaySubtitle}>
          {success || duplicateInfo ? "가입 신청 결과를 확인해 주세요." : "필수 정보를 입력해 가입을 신청해 주세요."}
        </p>
        {showGuide && (
          <div id="signup-guide-panel" className={styles.signupGuidePanel}>
            <p className={styles.signupGuideLead}>학생이 직접 가입을 신청하는 화면입니다.</p>
            <ul className={styles.signupGuideList}>
              <li>{jsw ? "학생 휴대폰이 없는 경우에만 학부모 번호로 대신 연락합니다." : "학생 휴대전화가 없으면 휴대전화와 학부모 연락처에 같은 학부모 번호를 입력하세요."}</li>
              <li>학부모는 등록된 휴대폰 번호로 로그인합니다.</li>
              <li>대표·선생님 계정은 학원에서 받은 아이디를 사용합니다.</li>
              <li>신청 결과에 따라 로그인하거나 선생님 승인을 기다려 주세요.</li>
            </ul>
          </div>
        )}
        {duplicateInfo ? (
          <div className={styles.signupDuplicatePanel}>
            <p ref={duplicateTitleRef} tabIndex={-1} className={styles.signupDuplicateTitle}>
              {duplicateInfo.code === "registration_pending" ? "승인 대기 중인 신청이 있습니다."
                : duplicateInfo.code === "recovery_requested" ? "계정 안내를 요청했습니다."
                : "이미 등록된 정보가 있습니다."}
            </p>
            {duplicateInfo.code === "registration_pending" ? (
              <p className={styles.signupDuplicateDescription}>
                선생님의 승인을 기다려 주세요. 입력한 정보가 다르면 돌아가서 수정해 주세요.
              </p>
            ) : (
              <>
                <p className={styles.signupDuplicateDescription}>
                  입력한 이름과 휴대전화 번호가 등록 정보와 일치하면 해당 번호로 아이디와 임시 비밀번호를 보내드립니다.
                </p>
                {duplicateInfo.code === "recovery_requested" && (
                  <p role="status" className={styles.signupStatusSuccessSpaced}>
                    알림톡이 오지 않으면 돌아가서 이름과 휴대전화 번호를 확인한 뒤 다시 요청해 주세요.
                  </p>
                )}
                <p className={styles.signupDuplicateDescription}>
                  카카오톡을 사용할 수 없으면 선생님에게 ‘학생 상세 → 비밀번호 초기화’를 요청해 주세요.
                </p>
                {error && <div role="alert" data-signup-error tabIndex={-1} className={`${styles.error} ${styles.signupDuplicateError}`}>{error}</div>}
              </>
            )}
            <button
              type="button"
              className={cx(styles.signupBtnSubmit, styles.signupFullWidthAction, styles.signupDuplicateSendButton)}
              disabled={pending}
              onClick={duplicateInfo.code === "already_registered" ? requestCredentials : handleClose}
            >
              {duplicateInfo.code === "already_registered" ? (pending ? "요청 중..." : "카카오 알림톡으로 계정 안내 요청") : "확인"}
            </button>
            <button
              type="button"
              className={cx(styles.signupBtnCancel, styles.signupFullWidthAction)}
              disabled={pending}
              onClick={() => {
                setDuplicateInfo(null);
                setError("");
                requestAnimationFrame(() => usernameRef.current?.focus());
              }}
            >
              돌아가기
            </button>
          </div>
        ) : success ? (
          <>
            <p role="status" className={styles.signupStatusSuccess}>
              {success === "approved"
                ? "가입이 완료되었습니다. 지금 로그인할 수 있습니다."
                : "신청이 완료되었습니다. 승인 후 로그인해 주세요."}
            </p>
            <div className={`${styles.signupActions} ${styles.signupSuccessActions}`}>
              <button type="button" className={styles.signupBtnSubmit} onClick={handleClose}>
                {success === "approved" ? "로그인하기" : "확인"}
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={onSubmit}>
            <div className={styles.signupFields}>
            <div className={styles.signupColumn}>
            {/* 기본 정보 */}
            <section className={styles.signupSection} aria-labelledby="signup-basic">
              <h3 id="signup-basic" className={styles.signupSectionTitle}>기본 정보</h3>
              <div className={styles.signupNameGenderRow}>
                <div className={styles.signupInputRow}>
                  <label htmlFor="signup-name" className={styles.signupInputLabel}>
                    이름 <span className={styles.signupRequired}>*</span>
                  </label>
                  <input
                    id="signup-name"
                    ref={nameRef}
                    {...validationProps("name")}
                    className={styles.signupInput}
                    placeholder="홍길동"
                    value={form.name}
                    onChange={(e) => updateField("name", e.target.value)}
                    aria-required
                  />
                  {fieldError("name")}
                </div>
                <div className={styles.signupInputRow}>
                  <span className={styles.signupInputLabel}>성별 <span className={styles.signupRequired}>*</span></span>
                  <div className={styles.signupSegmentWrap} role="group" aria-label="성별">
                    {[
                      { key: "M", label: "남" },
                      { key: "F", label: "여" },
                    ].map((g) => (
                      <button
                        key={g.key}
                        type="button"
                        className={`${styles.signupSegmentBtn} ${form.gender === g.key ? styles.isSelected : ""}`}
                        {...validationProps("gender")}
                        aria-pressed={form.gender === g.key}
                        onClick={() => updateField("gender", g.key)}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>
                  {fieldError("gender")}
                </div>
              </div>
              <div className={styles.signupInputRow}>
                <label htmlFor="signup-username" className={styles.signupInputLabel}>
                  로그인 아이디 <span className={styles.signupRequired}>*</span>
                </label>
                <input
                  id="signup-username"
                  ref={usernameRef}
                  {...validationProps("username")}
                  className={styles.signupInput}
                  placeholder="영문·숫자 조합"
                  value={form.username}
                  onChange={(e) => { usernameRequest.current += 1; setCheckingUsername(false); setUsernameCheckError(false); updateField("username", e.target.value); setUsernameCheck(null); }}
                  onBlur={handleCheckUsername}
                  autoComplete="username"
                />
                <div className={styles.signupCheckSlot}>
                  {fieldError("username") || duplicateStatus("username")}
                </div>
              </div>
              <div className={styles.signupInputRow}>
                <label htmlFor="signup-pw" className={styles.signupInputLabel}>
                  비밀번호 <span className={styles.signupRequired}>*</span>
                </label>
                <input
                  id="signup-pw"
                  {...validationProps("initialPassword")}
                  className={styles.signupInput}
                  type="password"
                  placeholder="4자리 이상"
                  value={form.initialPassword}
                  onChange={(e) => updateField("initialPassword", e.target.value)}
                  aria-required
                  autoComplete="new-password"
                />
                {fieldError("initialPassword")}
                <span className={`${styles.signupInputLabel} ${styles.signupHelperText}`}>숫자 또는 영문 사용 가능</span>
              </div>
              <div className={styles.signupInputRow}>
                <label htmlFor="signup-pw-confirm" className={styles.signupInputLabel}>
                  비밀번호 확인 <span className={styles.signupRequired}>*</span>
                </label>
                <input
                  id="signup-pw-confirm"
                  {...validationProps("passwordConfirmation")}
                  className={styles.signupInput}
                  type="password"
                  placeholder="비밀번호를 한 번 더 입력"
                  value={form.passwordConfirmation}
                  onChange={(e) => updateField("passwordConfirmation", e.target.value)}
                  aria-required
                  autoComplete="new-password"
                />
                {fieldError("passwordConfirmation") || (form.passwordConfirmation && (
                  <span
                    id="signup-pw-confirm-status"
                    role="status"
                    aria-live="polite"
                    className={`${styles.signupValidationStatus} ${
                      form.passwordConfirmation === form.initialPassword
                        ? styles.signupValidationAvailable
                        : styles.signupValidationBlocked
                    }`}
                  >
                    {form.passwordConfirmation === form.initialPassword
                      ? "비밀번호가 일치합니다."
                      : "비밀번호가 일치하지 않습니다."}
                  </span>
                ))}
              </div>
            </section>

            {/* 연락처 */}
            <section className={styles.signupSection} aria-labelledby="signup-contact">
              <h3 id="signup-contact" className={styles.signupSectionTitle}>연락처</h3>
              {jsw && <NoStudentPhone checked={noPhone} disabled={pending} onChange={checked => {
                resetPhoneCheck();
                setNoPhone(checked);
                if (checked) updateField("phone", "");
              }} />}
              {!noPhone && <div className={styles.signupPhoneRow} onBlur={handleContactBlur}>
                <span className={styles.signupInputLabel}>휴대전화 <span className={styles.signupRequired}>*</span></span>
                <PhoneInput010Blocks
                  {...validationProps("phone")}
                  value={form.phone}
                  onChange={(v) => { resetPhoneCheck(); updateField("phone", v); }}
                  blockClassName={styles.signupPhoneBlock}
                  inputClassName={styles.signupPhoneBlockInput}
                  aria-label="휴대전화"
                />
                <div className={styles.signupCheckSlot}>
                  {fieldError("phone") || duplicateStatus("phone")}
                </div>
              </div>}
              <div className={styles.signupPhoneRow} onBlur={handleContactBlur}>
                <span className={styles.signupInputLabel}>학부모 연락처 {jsw && !noPhone ? "(선택)" : <span className={styles.signupRequired}>*</span>}</span>
                <PhoneInput010Blocks
                  {...validationProps("parentPhone")}
                  value={form.parentPhone}
                  onChange={(v) => {
                    if (sharesParentPhone || v === form.phone) resetPhoneCheck();
                    updateField("parentPhone", v);
                  }}
                  blockClassName={styles.signupPhoneBlock}
                  inputClassName={styles.signupPhoneBlockInput}
                  data-invalid={form.parentPhone.replace(/\D/g, "").length !== 11 && form.parentPhone.length > 0}
                  aria-label="학부모 연락처"
                />
                {fieldError("parentPhone")}
              </div>
            </section>

            </div>
            <div className={styles.signupColumn}>
            {/* 학교 정보 */}
            <section className={styles.signupSection} aria-labelledby="signup-school">
              <h3 id="signup-school" className={styles.signupSectionTitle}>학교 정보</h3>
              <div className={styles.signupSegmentWrap} role="group" aria-label="학교 유형">
                {slm.schoolTypes.map((st) => (
                  <button
                    key={st}
                    type="button"
                    className={`${styles.signupSegmentBtn} ${form.schoolType === st ? styles.isSelected : ""}`}
                    {...validationProps("schoolType")}
                    aria-pressed={form.schoolType === st}
                    onClick={() => updateField("schoolType", st)}
                  >
                    {slm.labels[st]}
                  </button>
                ))}
              </div>
              {fieldError("schoolType")}
              {form.schoolType === "ELEMENTARY" && (
                <div className={styles.signupGrid2}>
                  <div className={styles.signupGrid2Full}>
                    <label htmlFor="signup-elementary" className={styles.signupInputLabel}>초등학교명 <span className={styles.signupRequired}>*</span></label>
                    <input id="signup-elementary" {...validationProps("elementarySchool")} className={styles.signupInput} placeholder="학교명 입력" value={form.elementarySchool} onChange={(e) => updateField("elementarySchool", e.target.value)} />
                    {fieldError("elementarySchool")}
                  </div>
                  <div>
                    <label htmlFor="signup-grade-elem" className={styles.signupInputLabel}>학년 <span className={styles.signupRequired}>*</span></label>
                    <select
                      id="signup-grade-elem"
                      {...validationProps("grade")}
                      className={styles.signupInput}
                      value={form.grade}
                      onChange={(e) => updateField("grade", e.target.value)}
                    >
                      <option value="">학년 선택</option>
                      {slm.gradeRange("ELEMENTARY").map((g) => (
                        <option key={g} value={String(g)}>{g}학년</option>
                      ))}
                    </select>
                    {fieldError("grade")}
                  </div>
                  <div>
                    <label htmlFor="signup-class-elem" className={styles.signupInputLabel}>반</label>
                    <input id="signup-class-elem" className={styles.signupInput} placeholder="선택" {...validationProps("highSchoolClass")} value={form.highSchoolClass} onChange={(e) => updateField("highSchoolClass", e.target.value)} />
                    {fieldError("highSchoolClass")}
                  </div>
                </div>
              )}
              {form.schoolType === "MIDDLE" && (
                <div className={styles.signupGrid2}>
                  <div className={styles.signupGrid2Full}>
                    <label htmlFor="signup-middle" className={styles.signupInputLabel}>중학교명 <span className={styles.signupRequired}>*</span></label>
                    <input id="signup-middle" {...validationProps("middleSchool")} className={styles.signupInput} placeholder="학교명 입력" value={form.middleSchool} onChange={(e) => updateField("middleSchool", e.target.value)} />
                    {fieldError("middleSchool")}
                  </div>
                  <div>
                    <label htmlFor="signup-grade-middle" className={styles.signupInputLabel}>학년 <span className={styles.signupRequired}>*</span></label>
                    <select
                      id="signup-grade-middle"
                      {...validationProps("grade")}
                      className={styles.signupInput}
                      value={form.grade}
                      onChange={(e) => updateField("grade", e.target.value)}
                    >
                      <option value="">학년 선택</option>
                      {slm.gradeRange("MIDDLE").map((g) => (
                        <option key={g} value={String(g)}>{g}학년</option>
                      ))}
                    </select>
                    {fieldError("grade")}
                  </div>
                  <div>
                    <label htmlFor="signup-class-middle" className={styles.signupInputLabel}>반</label>
                    <input id="signup-class-middle" className={styles.signupInput} placeholder="선택" {...validationProps("highSchoolClass")} value={form.highSchoolClass} onChange={(e) => updateField("highSchoolClass", e.target.value)} />
                    {fieldError("highSchoolClass")}
                  </div>
                </div>
              )}
              {form.schoolType === "HIGH" && (
                <div className={styles.signupGrid2}>
                  <div className={styles.signupGrid2Full}>
                    <label htmlFor="signup-high" className={styles.signupInputLabel}>고등학교명 <span className={styles.signupRequired}>*</span></label>
                    <input id="signup-high" {...validationProps("highSchool")} className={styles.signupInput} placeholder="학교명 입력" value={form.highSchool} onChange={(e) => updateField("highSchool", e.target.value)} />
                    {fieldError("highSchool")}
                  </div>
                  <div>
                    <label htmlFor="signup-grade" className={styles.signupInputLabel}>학년 <span className={styles.signupRequired}>*</span></label>
                    <select
                      id="signup-grade"
                      {...validationProps("grade")}
                      className={styles.signupInput}
                      value={form.grade}
                      onChange={(e) => updateField("grade", e.target.value)}
                    >
                      <option value="">학년 선택</option>
                      {slm.gradeRange("HIGH").map((g) => (
                        <option key={g} value={String(g)}>{g}학년</option>
                      ))}
                    </select>
                    {fieldError("grade")}
                  </div>
                  <div>
                    <label htmlFor="signup-class" className={styles.signupInputLabel}>반</label>
                    <input id="signup-class" className={styles.signupInput} placeholder="선택" {...validationProps("highSchoolClass")} value={form.highSchoolClass} onChange={(e) => updateField("highSchoolClass", e.target.value)} />
                    {fieldError("highSchoolClass")}
                  </div>
                  {slm.showTrack("HIGH") && (
                    <div className={styles.signupGrid2Full}>
                      <label htmlFor="signup-major" className={styles.signupInputLabel}>계열</label>
                      <input id="signup-major" className={styles.signupInput} placeholder="선택" {...validationProps("major")} value={form.major} onChange={(e) => updateField("major", e.target.value)} />
                      {fieldError("major")}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* 추가 정보 */}
            <section className={styles.signupSection} aria-labelledby="signup-extra">
              <h3 id="signup-extra" className={styles.signupSectionTitle}>주소·출신 학교</h3>
              {slm.showOriginMiddleSchool(form.schoolType) && (
                <div className={styles.signupInputRow}>
                  <label htmlFor="signup-origin" className={styles.signupInputLabel}>출신중학교 <span className={styles.signupRequired}>*</span></label>
                  <input id="signup-origin" {...validationProps("originMiddleSchool")} className={styles.signupInput} placeholder="출신 중학교명 입력" value={form.originMiddleSchool} onChange={(e) => updateField("originMiddleSchool", e.target.value)} />
                  {fieldError("originMiddleSchool")}
                </div>
              )}
              <div className={styles.signupInputRow}>
                <label htmlFor="signup-address" className={styles.signupInputLabel}>주소 <span className={styles.signupRequired}>*</span></label>
                <input id="signup-address" {...validationProps("address")} className={styles.signupInput} placeholder="주소 입력" value={form.address} onChange={(e) => updateField("address", e.target.value)} />
                {fieldError("address")}
              </div>
            </section>

            </div>
            </div>
            <div className={styles.signupSectionDivider} aria-hidden />
            <p className={styles.signupLegalNotice}>
              가입 시{" "}
              <a href="/terms" target="_blank" rel="noopener noreferrer">이용약관</a>
              {" "}및{" "}
              <a href="/privacy" target="_blank" rel="noopener noreferrer">개인정보처리방침</a>
              에 동의한 것으로 간주합니다.
              <br />
              만 14세 미만 학생은 보호자(학부모)의 동의가 필요하며, 학원을 통해 등록해 주세요.
            </p>
            {error && <div role="alert" data-signup-error tabIndex={-1} className={styles.error}>{error}</div>}
            <div className={styles.signupActions}>
              <button type="button" className={styles.signupBtnCancel} onClick={handleClose}>취소</button>
              <button type="submit" className={styles.signupBtnSubmit} disabled={pending}>
                {pending ? "제출 중..." : "가입 신청"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
