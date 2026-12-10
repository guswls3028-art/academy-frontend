import { useState, useEffect, useCallback, useRef } from "react";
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

const cx = (...classes: Array<string | false | null | undefined>) => classes.filter(Boolean).join(" ");

export default function SignupModal({ open, onClose }: SignupModalProps) {
  const slm = useSchoolLevelMode();
  const confirmPasswords = useRegistrationPasswordConfirmation();
  const confirm = useConfirm();
  const [form, setForm] = useState<typeof INITIAL_FORM>({ ...INITIAL_FORM, schoolType: slm.defaultSchoolType });
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [success, setSuccess] = useState<"approved" | "pending" | null>(null);
  const [duplicateInfo, setDuplicateInfo] = useState<{ phone: string; name: string } | null>(null);
  const [credentialsSent, setCredentialsSent] = useState(false);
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
  const genderRef = useRef<HTMLDivElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const passwordConfirmationRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLDivElement>(null);
  const parentPhoneRef = useRef<HTMLDivElement>(null);
  const elementarySchoolRef = useRef<HTMLInputElement>(null);
  const middleSchoolRef = useRef<HTMLInputElement>(null);
  const highSchoolRef = useRef<HTMLInputElement>(null);
  const gradeRef = useRef<HTMLSelectElement>(null);
  const originMiddleSchoolRef = useRef<HTMLInputElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);

  function focusInvalid(message: string, targetRef: { current: HTMLElement | null }) {
    setError(message);
    window.requestAnimationFrame(() => {
      const target = targetRef.current;
      if (!target) return;
      target.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      const focusTarget = target.matches("input, select, button, textarea")
        ? target
        : target.querySelector<HTMLElement>("input, select, button, textarea");
      focusTarget?.focus({ preventScroll: true });
    });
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

  // 모달 열릴 때 폼 초기화 (defaultSchoolType 반영)
  useEffect(() => {
    if (open) {
      setForm({ ...INITIAL_FORM, schoolType: slm.defaultSchoolType });
      setError("");
      setSuccess(null);
      setDuplicateInfo(null);
      setCredentialsSent(false);
      setUsernameCheck(null);
      setPhoneCheck(null);
      setShowGuide(false);
      usernameRequest.current += 1;
      phoneRequest.current += 1;
      setCheckingUsername(false);
      setCheckingPhone(false);
      setUsernameCheckError(false);
      setPhoneCheckError(false);
      submissionRef.current = false;
    }
  }, [open, slm.defaultSchoolType]);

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

  async function handleCheckPhone() {
    const request = ++phoneRequest.current;
    const val = form.phone.replace(/\D/g, "");
    if (val.length !== 11 || !val.startsWith("010")) { setPhoneCheck(null); return; }
    setCheckingPhone(true);
    setPhoneCheckError(false);
    try {
      const res = await checkSignupDuplicate({ phone: val });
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

    if (!form.name.trim()) { focusInvalid("이름을 입력해 주세요.", nameRef); return; }
    if (!form.username.trim()) { focusInvalid("아이디를 입력해 주세요.", usernameRef); return; }
    if (!form.initialPassword.trim() || form.initialPassword.length < 4) {
      focusInvalid("초기 비밀번호를 4자 이상 입력해 주세요.", passwordRef); return;
    }
    if (form.passwordConfirmation !== form.initialPassword) {
      focusInvalid("비밀번호가 일치하지 않습니다.", passwordConfirmationRef); return;
    }
    const parentPhone = form.parentPhone.replace(/\D/g, "");
    if (parentPhone.length !== 11 || !parentPhone.startsWith("010")) {
      focusInvalid("학부모 전화번호를 010 뒤 8자리로 입력해 주세요.", parentPhoneRef); return;
    }
    const phone = form.phone.replace(/\D/g, "");
    if (phone.length !== 11 || !phone.startsWith("010")) {
      focusInvalid("휴대전화를 010 뒤 8자리로 입력해 주세요.", phoneRef); return;
    }
    if (!form.gender.trim()) { focusInvalid("성별을 선택해 주세요.", genderRef); return; }
    if (form.schoolType === "HIGH") {
      if (!form.highSchool.trim()) { focusInvalid("고등학교명을 입력해 주세요.", highSchoolRef); return; }
      if (slm.showOriginMiddleSchool("HIGH") && !form.originMiddleSchool.trim()) {
        focusInvalid("출신중학교를 입력해 주세요.", originMiddleSchoolRef); return;
      }
    } else if (form.schoolType === "MIDDLE") {
      if (!form.middleSchool.trim()) { focusInvalid("중학교명을 입력해 주세요.", middleSchoolRef); return; }
    } else if (form.schoolType === "ELEMENTARY") {
      if (!form.elementarySchool.trim()) { focusInvalid("초등학교명을 입력해 주세요.", elementarySchoolRef); return; }
    }
    const allowedGrades = slm.gradeRange(form.schoolType);
    const gradeNum = form.grade.trim() ? Number(form.grade) : NaN;
    if (!form.grade.trim() || isNaN(gradeNum) || !allowedGrades.includes(gradeNum)) {
      focusInvalid(`학년을 입력해 주세요. (1~${allowedGrades[allowedGrades.length - 1]})`, gradeRef); return;
    }
    if (!form.address.trim()) { focusInvalid("주소를 입력해 주세요.", addressRef); return; }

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

      // 409: 이미 등록된 학생
      if (status === 409 && data?.code === "already_registered") {
        setDuplicateInfo({
          phone: String(data.student_phone ?? form.phone ?? ""),
          name: String(data.student_name ?? form.name ?? ""),
        });
        setPending(false);
        return;
      }

      let msg: string;
      if (data && typeof data === "object") {
        if (typeof data.detail === "string") {
          msg = data.detail;
        } else if (typeof data.error === "string") {
          msg = data.error;
        } else if (Array.isArray(data.detail)) {
          msg = (data.detail as string[]).join(". ");
        } else if (data.detail && typeof data.detail === "object") {
          const parts: string[] = [];
          for (const [k, v] of Object.entries(data.detail)) {
            const s = Array.isArray(v) ? v.join(", ") : String(v);
            parts.push(s ? `${k}: ${s}` : k);
          }
          msg = parts.join(". ");
        } else {
          const parts: string[] = [];
          for (const [k, v] of Object.entries(data)) {
            if (k === "detail" || k === "error") continue;
            const s = Array.isArray(v) ? (v as string[]).join(", ") : String(v);
            if (s) parts.push(`${k}: ${s}`);
          }
          msg = parts.length ? parts.join(". ") : (status === 400 ? "입력값을 확인해 주세요." : "제출에 실패했습니다.");
        }
      } else {
        msg = err instanceof Error ? err.message : "제출에 실패했습니다.";
      }
      setError(msg);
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
          {success ? "가입 신청 결과를 확인해 주세요." : "필수 정보를 입력해 가입을 신청해 주세요."}
        </p>
        {showGuide && (
          <div id="signup-guide-panel" className={styles.signupGuidePanel}>
            <p className={styles.signupGuideLead}>학생이 직접 가입을 신청하는 화면입니다.</p>
            <ul className={styles.signupGuideList}>
              <li>학부모는 등록된 휴대폰 번호로 로그인합니다.</li>
              <li>대표·선생님 계정은 학원에서 받은 아이디를 사용합니다.</li>
              <li>신청 결과에 따라 로그인하거나 선생님 승인을 기다려 주세요.</li>
            </ul>
          </div>
        )}
        {duplicateInfo ? (
          <div className={styles.signupDuplicatePanel}>
            <p className={styles.signupDuplicateTitle}>
              이미 가입된 아이디입니다.
            </p>
            <p className={styles.signupDuplicateDescription}>
              아이디와 임시 비밀번호를 알림톡으로 받으시겠습니까?
            </p>
            <p className={styles.signupDuplicateDescription}>
              카카오톡을 사용할 수 없으면 선생님에게 ‘학생 상세 → 비밀번호 초기화’를 요청해 주세요.
            </p>
            {credentialsSent ? (
              <p className={styles.signupStatusSuccessSpaced}>
                알림톡이 발송되었습니다. 확인 후 로그인해 주세요.
              </p>
            ) : (
              <>
                {error && <div role="alert" className={`${styles.error} ${styles.signupDuplicateError}`}>{error}</div>}
                <button
                  type="button"
                  className={`${styles.signupBtnSubmit} ${styles.signupFullWidthAction} ${styles.signupDuplicateSendButton}`}
                  disabled={pending}
                  onClick={async () => {
                    setPending(true);
                    setError("");
                    try {
                      await sendExistingCredentials({
                        phone: duplicateInfo.phone,
                        name: duplicateInfo.name,
                      });
                      setCredentialsSent(true);
                    } catch (e: unknown) {
                      const errObj = e as { response?: { data?: { detail?: string } }; message?: string };
                      setError(errObj?.response?.data?.detail || errObj?.message || "발송에 실패했습니다.");
                    } finally {
                      setPending(false);
                    }
                  }}
                >
                  {pending ? "발송 중..." : "카카오 알림톡으로 아이디/임시 비밀번호 발송"}
                </button>
              </>
            )}
            <button
              type="button"
              className={cx(
                styles.signupBtnCancel,
                styles.signupFullWidthAction,
                credentialsSent && styles.signupDuplicateReturnButtonSpaced,
              )}
              onClick={() => {
                if (credentialsSent) {
                  handleClose();
                } else {
                  setDuplicateInfo(null);
                  setError("");
                }
              }}
            >
              {credentialsSent ? "확인" : "돌아가기"}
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
                    className={styles.signupInput}
                    placeholder="홍길동"
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    aria-required
                  />
                </div>
                <div className={styles.signupInputRow}>
                  <span className={styles.signupInputLabel}>성별 <span className={styles.signupRequired}>*</span></span>
                  <div ref={genderRef} className={styles.signupSegmentWrap} role="group" aria-label="성별">
                    {[
                      { key: "M", label: "남" },
                      { key: "F", label: "여" },
                    ].map((g) => (
                      <button
                        key={g.key}
                        type="button"
                        className={`${styles.signupSegmentBtn} ${form.gender === g.key ? styles.isSelected : ""}`}
                        aria-pressed={form.gender === g.key}
                        onClick={() => setForm((f) => ({ ...f, gender: g.key }))}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className={styles.signupInputRow}>
                <label htmlFor="signup-username" className={styles.signupInputLabel}>
                  로그인 아이디 <span className={styles.signupRequired}>*</span>
                </label>
                <input
                  id="signup-username"
                  ref={usernameRef}
                  className={styles.signupInput}
                  placeholder="영문·숫자 조합"
                  value={form.username}
                  onChange={(e) => { usernameRequest.current += 1; setCheckingUsername(false); setUsernameCheckError(false); setForm((f) => ({ ...f, username: e.target.value })); setUsernameCheck(null); }}
                  onBlur={handleCheckUsername}
                  autoComplete="username"
                />
                {checkingUsername && <span className={`${styles.signupValidationStatus} ${styles.signupValidationMuted}`}>확인 중...</span>}
                {usernameCheckError && <span role="status" className={styles.signupValidationStatus}>중복 확인을 마치지 못했습니다. 가입 신청 시 다시 확인합니다.</span>}
                {usernameCheck && !checkingUsername && (
                  <span className={`${styles.signupValidationStatus} ${usernameCheck.available ? styles.signupValidationAvailable : styles.signupValidationBlocked}`}>
                    {usernameCheck.available ? "사용 가능한 아이디입니다." : usernameCheck.reason}
                  </span>
                )}
              </div>
              <div className={styles.signupInputRow}>
                <label htmlFor="signup-pw" className={styles.signupInputLabel}>
                  비밀번호 <span className={styles.signupRequired}>*</span>
                </label>
                <input
                  id="signup-pw"
                  ref={passwordRef}
                  className={styles.signupInput}
                  type="password"
                  placeholder="4자리 이상"
                  value={form.initialPassword}
                  onChange={(e) => setForm((f) => ({ ...f, initialPassword: e.target.value }))}
                  aria-required
                  autoComplete="new-password"
                />
                <span className={`${styles.signupInputLabel} ${styles.signupHelperText}`}>숫자 또는 영문 사용 가능</span>
              </div>
              <div className={styles.signupInputRow}>
                <label htmlFor="signup-pw-confirm" className={styles.signupInputLabel}>
                  비밀번호 확인 <span className={styles.signupRequired}>*</span>
                </label>
                <input
                  id="signup-pw-confirm"
                  ref={passwordConfirmationRef}
                  className={styles.signupInput}
                  type="password"
                  placeholder="비밀번호를 한 번 더 입력"
                  value={form.passwordConfirmation}
                  onChange={(e) => setForm((f) => ({ ...f, passwordConfirmation: e.target.value }))}
                  aria-required
                  aria-invalid={Boolean(form.passwordConfirmation) && form.passwordConfirmation !== form.initialPassword}
                  aria-describedby="signup-pw-confirm-status"
                  autoComplete="new-password"
                />
                {form.passwordConfirmation && (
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
                )}
              </div>
            </section>

            {/* 연락처 */}
            <section className={styles.signupSection} aria-labelledby="signup-contact">
              <h3 id="signup-contact" className={styles.signupSectionTitle}>연락처</h3>
              <div ref={phoneRef} className={styles.signupPhoneRow} onBlur={(e) => {
                // 포커스가 이 row 밖으로 나갈 때만 검사
                if (!e.currentTarget.contains(e.relatedTarget as Node)) handleCheckPhone();
              }}>
                <span className={styles.signupInputLabel}>휴대전화 <span className={styles.signupRequired}>*</span></span>
                <PhoneInput010Blocks
                  value={form.phone}
                  onChange={(v) => { phoneRequest.current += 1; setCheckingPhone(false); setPhoneCheckError(false); setForm((f) => ({ ...f, phone: v })); setPhoneCheck(null); }}
                  blockClassName={styles.signupPhoneBlock}
                  inputClassName={styles.signupPhoneBlockInput}
                  aria-label="휴대전화"
                />
                {checkingPhone && <span className={`${styles.signupValidationStatus} ${styles.signupValidationMuted}`}>확인 중...</span>}
                {phoneCheckError && <span role="status" className={styles.signupValidationStatus}>중복 확인을 마치지 못했습니다. 가입 신청 시 다시 확인합니다.</span>}
                {phoneCheck && !checkingPhone && (
                  <span className={`${styles.signupValidationStatus} ${phoneCheck.available ? styles.signupValidationAvailable : styles.signupValidationBlocked}`}>
                    {phoneCheck.available ? "사용 가능한 전화번호입니다." : phoneCheck.reason}
                  </span>
                )}
              </div>
              <div ref={parentPhoneRef} className={styles.signupPhoneRow}>
                <span className={styles.signupInputLabel}>학부모 연락처 <span className={styles.signupRequired}>*</span></span>
                <PhoneInput010Blocks
                  value={form.parentPhone}
                  onChange={(v) => setForm((f) => ({ ...f, parentPhone: v }))}
                  blockClassName={styles.signupPhoneBlock}
                  inputClassName={styles.signupPhoneBlockInput}
                  data-invalid={form.parentPhone.replace(/\D/g, "").length !== 11 && form.parentPhone.length > 0}
                  aria-label="학부모 연락처"
                />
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
                    aria-pressed={form.schoolType === st}
                    onClick={() => setForm((f) => ({ ...f, schoolType: st, grade: "" }))}
                  >
                    {slm.labels[st]}
                  </button>
                ))}
              </div>
              {form.schoolType === "ELEMENTARY" && (
                <div className={styles.signupGrid2}>
                  <div className={styles.signupGrid2Full}>
                    <label htmlFor="signup-elementary" className={styles.signupInputLabel}>초등학교명 <span className={styles.signupRequired}>*</span></label>
                    <input id="signup-elementary" ref={elementarySchoolRef} className={styles.signupInput} placeholder="학교명 입력" value={form.elementarySchool} onChange={(e) => setForm((f) => ({ ...f, elementarySchool: e.target.value }))} />
                  </div>
                  <div>
                    <label htmlFor="signup-grade-elem" className={styles.signupInputLabel}>학년 <span className={styles.signupRequired}>*</span></label>
                    <select
                      id="signup-grade-elem"
                      ref={gradeRef}
                      className={styles.signupInput}
                      value={form.grade}
                      onChange={(e) => setForm((f) => ({ ...f, grade: e.target.value }))}
                    >
                      <option value="">학년 선택</option>
                      {slm.gradeRange("ELEMENTARY").map((g) => (
                        <option key={g} value={String(g)}>{g}학년</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="signup-class-elem" className={styles.signupInputLabel}>반</label>
                    <input id="signup-class-elem" className={styles.signupInput} placeholder="선택" value={form.highSchoolClass} onChange={(e) => setForm((f) => ({ ...f, highSchoolClass: e.target.value }))} />
                  </div>
                </div>
              )}
              {form.schoolType === "MIDDLE" && (
                <div className={styles.signupGrid2}>
                  <div className={styles.signupGrid2Full}>
                    <label htmlFor="signup-middle" className={styles.signupInputLabel}>중학교명 <span className={styles.signupRequired}>*</span></label>
                    <input id="signup-middle" ref={middleSchoolRef} className={styles.signupInput} placeholder="학교명 입력" value={form.middleSchool} onChange={(e) => setForm((f) => ({ ...f, middleSchool: e.target.value }))} />
                  </div>
                  <div>
                    <label htmlFor="signup-grade-middle" className={styles.signupInputLabel}>학년 <span className={styles.signupRequired}>*</span></label>
                    <select
                      id="signup-grade-middle"
                      ref={gradeRef}
                      className={styles.signupInput}
                      value={form.grade}
                      onChange={(e) => setForm((f) => ({ ...f, grade: e.target.value }))}
                    >
                      <option value="">학년 선택</option>
                      {slm.gradeRange("MIDDLE").map((g) => (
                        <option key={g} value={String(g)}>{g}학년</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="signup-class-middle" className={styles.signupInputLabel}>반</label>
                    <input id="signup-class-middle" className={styles.signupInput} placeholder="선택" value={form.highSchoolClass} onChange={(e) => setForm((f) => ({ ...f, highSchoolClass: e.target.value }))} />
                  </div>
                </div>
              )}
              {form.schoolType === "HIGH" && (
                <div className={styles.signupGrid2}>
                  <div className={styles.signupGrid2Full}>
                    <label htmlFor="signup-high" className={styles.signupInputLabel}>고등학교명 <span className={styles.signupRequired}>*</span></label>
                    <input id="signup-high" ref={highSchoolRef} className={styles.signupInput} placeholder="학교명 입력" value={form.highSchool} onChange={(e) => setForm((f) => ({ ...f, highSchool: e.target.value }))} />
                  </div>
                  <div>
                    <label htmlFor="signup-grade" className={styles.signupInputLabel}>학년 <span className={styles.signupRequired}>*</span></label>
                    <select
                      id="signup-grade"
                      ref={gradeRef}
                      className={styles.signupInput}
                      value={form.grade}
                      onChange={(e) => setForm((f) => ({ ...f, grade: e.target.value }))}
                    >
                      <option value="">학년 선택</option>
                      {slm.gradeRange("HIGH").map((g) => (
                        <option key={g} value={String(g)}>{g}학년</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="signup-class" className={styles.signupInputLabel}>반</label>
                    <input id="signup-class" className={styles.signupInput} placeholder="선택" value={form.highSchoolClass} onChange={(e) => setForm((f) => ({ ...f, highSchoolClass: e.target.value }))} />
                  </div>
                  {slm.showTrack("HIGH") && (
                    <div className={styles.signupGrid2Full}>
                      <label htmlFor="signup-major" className={styles.signupInputLabel}>계열</label>
                      <input id="signup-major" className={styles.signupInput} placeholder="선택" value={form.major} onChange={(e) => setForm((f) => ({ ...f, major: e.target.value }))} />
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
                  <input id="signup-origin" ref={originMiddleSchoolRef} className={styles.signupInput} placeholder="출신 중학교명 입력" value={form.originMiddleSchool} onChange={(e) => setForm((f) => ({ ...f, originMiddleSchool: e.target.value }))} />
                </div>
              )}
              <div className={styles.signupInputRow}>
                <label htmlFor="signup-address" className={styles.signupInputLabel}>주소 <span className={styles.signupRequired}>*</span></label>
                <input id="signup-address" ref={addressRef} className={styles.signupInput} placeholder="주소 입력" value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} />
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
            {error && <div role="alert" className={styles.error}>{error}</div>}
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
