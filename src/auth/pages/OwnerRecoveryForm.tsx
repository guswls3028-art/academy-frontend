import { useEffect, useRef, useState, type FormEvent } from "react";
import { isAxiosError } from "axios";
import { type AccountRecoveryMode, requestOwnerCode, verifyOwnerCode } from "@/auth/api/recovery.api";
import { PhoneInput010Blocks } from "@/shared/ui/PhoneInput010Blocks";
import styles from "./LoginPage.module.css";
import recovery from "./AcademyLogin.module.css";

type Props = {
  mode: AccountRecoveryMode;
  pending: boolean;
  setPending: (value: boolean) => void;
  onClose: () => void;
  onRecovered: (id: string) => void;
  sentAt: number;
  onSent: (time: number) => void;
};

export default function OwnerRecoveryForm({ mode, pending, setPending, onClose, onRecovered, sentAt, onSent }: Props) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [challenge, setChallenge] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [recovered, setRecovered] = useState("");
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  const first = useRef<HTMLInputElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  const elapsed = Math.max(0, Math.floor((now - sentAt) / 1000));
  const waiting = Math.max(0, 60 - elapsed);
  const expired = Boolean(challenge) && elapsed >= 300;
  const reset = mode === "password";

  const ticking = sentAt > 0 && !recovered && !expired && Boolean(challenge || waiting);
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);

  useEffect(() => {
    if (recovered) done.current?.focus();
    else first.current?.focus();
  }, [challenge, recovered]);

  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);

  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const verify = Boolean(challenge && event);
    if (pending || (!verify && waiting > 0)) return;
    if (!verify) {
      if (!name.trim()) return setError("대표자 이름을 입력해 주세요.");
      if (!/^010[0-9]{8}$/.test(phone)) return setError("휴대폰 번호를 010 뒤 8자리로 입력해 주세요.");
    } else {
      if (!/^[0-9]{8}$/.test(code)) return setError("알림톡에 있는 인증번호 8자리를 입력해 주세요.");
      if (reset && (!password.trim() || password.length < 10)) return setError("새 비밀번호를 10자 이상 입력해 주세요.");
      if (reset && password !== confirmation) return setError("새 비밀번호가 서로 다릅니다.");
    }
    setError("");
    setPending(true);
    try {
      if (verify) {
        setRecovered(await verifyOwnerCode(mode, challenge, code, password));
        setCode("");
        setPassword("");
        setConfirmation("");
      } else {
        const next = await requestOwnerCode(mode, name, phone);
        const time = Date.now();
        setNow(time);
        onSent(time);
        setCode("");
        setChallenge(next);
      }
    } catch (err) {
      const status = isAxiosError(err) ? err.response?.status : undefined;
      if (status === 429) setError("요청 횟수를 초과했습니다. 한 시간 뒤 다시 시도해 주세요.");
      else if (verify && status === 400) setError("인증번호를 확인해 주세요. 만료됐다면 새 번호를 받아 주세요.");
      else setError("요청 결과를 확인하지 못했습니다. 연결을 확인하고 다시 시도해 주세요.");
    } finally {
      setPending(false);
    }
  }

  if (recovered) {
    return (
      <>
        <p role="status" className={styles.resetSuccess}>
          {reset ? "비밀번호를 변경했습니다. 새 비밀번호로 로그인해 주세요." : <>대표 아이디는 <strong>{recovered}</strong>입니다.</>}
        </p>
        <button ref={done} type="button" className={styles.btnPrimary} onClick={() => onRecovered(recovered)}>로그인으로</button>
      </>
    );
  }

  return (
    <form className={recovery.ownerForm} onSubmit={submit} noValidate>
      {!challenge ? (
        <>
          <label>대표자 이름
            <input ref={first} className={styles.input} autoComplete="name" maxLength={50} value={name}
              disabled={pending} onChange={(event) => setName(event.target.value)} />
          </label>
          <div className={styles.signupPhoneRow}>
            <span className={styles.signupInputLabel}>등록된 휴대폰 번호</span>
            <PhoneInput010Blocks aria-label="대표 휴대폰 번호" value={phone} onChange={setPhone}
              disabled={pending} blockClassName={styles.signupPhoneBlock} inputClassName={styles.signupPhoneBlockInput} />
          </div>
        </>
      ) : (
        <>
          <p className={recovery.assist} role="status">
            {expired ? "인증 시간이 지났습니다. 새 인증번호를 받아 주세요."
              : "등록 정보가 일치하면 카카오 알림톡이 도착합니다. 5분 안에 입력해 주세요."}
          </p>
          <label>인증번호 8자리
            <input ref={first} type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={8}
              className={styles.input} value={code} disabled={pending || expired}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} />
          </label>
          <div>
            <button type="button" disabled={pending || waiting > 0} onClick={() => void submit()} className={recovery.link}>
              {waiting > 0 ? waiting + "초 뒤 재요청" : "인증번호 다시 받기"}
            </button>
            <button type="button" disabled={pending} className={recovery.link} onClick={() => {
              setChallenge(""); setCode(""); setPassword(""); setConfirmation(""); setError("");
            }}>등록 정보 수정</button>
          </div>
          {reset && (
            <>
              <label>새 비밀번호 (10자 이상)
                <input type="password" className={styles.input} autoComplete="new-password" maxLength={128}
                  value={password} disabled={pending} onChange={(event) => setPassword(event.target.value)} />
              </label>
              <label>새 비밀번호 확인
                <input type="password" className={styles.input} autoComplete="new-password" maxLength={128}
                  value={confirmation} disabled={pending} onChange={(event) => setConfirmation(event.target.value)} />
              </label>
            </>
          )}
        </>
      )}
      {error && <div className={styles.error} ref={alert} tabIndex={-1} role="alert">{error}</div>}
      <div className={styles.overlayActions}>
        <button type="button" className={styles.btnSecondary} disabled={pending} onClick={onClose}>취소</button>
        <button type="submit" className={styles.btnPrimary} disabled={pending || expired || (!challenge && waiting > 0)}>
          {pending ? "처리 중…" : !challenge && waiting > 0 ? waiting + "초 뒤 요청" : !challenge ? "인증번호 받기" : reset ? "비밀번호 변경" : "아이디 확인"}
        </button>
      </div>
    </form>
  );
}
