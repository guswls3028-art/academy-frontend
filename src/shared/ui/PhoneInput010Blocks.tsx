/**
 * 전화번호 입력: [010 고정 블록] [4자리] [4자리]
 * 표기는 4+4칸이지만 한 개의 8자리 필드처럼 동작:
 * - 연속으로 8자리 입력 시 앞 4자리 채운 뒤 뒤 4자리로 자연스럽게 이어짐
 * - 두 번째 칸에서 백스페이스 시 뒤 4자리 비어 있으면 앞 4자리 마지막 한 글자 삭제 후 첫 칸으로 포커스
 * - Home/End → 필드 간 이동, Arrow → 필드 간 이동, Ctrl+A → 현재 필드 전체 선택 (브라우저 기본)
 * - 010 블록 클릭 시 첫째 칸 자동 포커스
 * - 010 포함 11자리 / 하이픈 포함 전화번호 붙여넣기 지원
 */
import { useRef, useCallback, useState } from "react";
import { cx } from "@/shared/utils/cx";
import styles from "./PhoneInput010Blocks.module.css";

type Props = {
  value: string; // 11자리 "010xxxxxxxx"
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  blockClassName?: string;
  "data-invalid"?: boolean;
  "data-required"?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
};

/**
 * value는 "010" + (앞 4자리) + (뒤 4자리)로 저장.
 * 숫자는 왼쪽(앞 4자리)부터 채워나감 — 4자리 미만이면 뒷칸은 비어 있음.
 * 예: "0101" → first4="1", last4=""  / "01012345" → first4="1234", last4="5"
 */
function getParts(raw: string): { first4: string; last4: string } {
  const d = String(raw).replace(/\D/g, "");
  const eight = d.startsWith("010") ? d.slice(3, 11) : d.slice(0, 8);
  return { first4: eight.slice(0, 4), last4: eight.slice(4, 8) };
}

export function PhoneInput010Blocks({
  value,
  onChange,
  disabled,
  placeholder = "0000",
  className,
  inputClassName,
  blockClassName,
  "data-invalid": dataInvalid,
  "data-required": dataRequired,
  "aria-label": ariaLabel,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
}: Props) {
  const [numberError, setNumberError] = useState(false);
  const firstInputRef = useRef<HTMLInputElement>(null);
  const secondInputRef = useRef<HTMLInputElement>(null);
  const { first4, last4 } = getParts(value);

  const rejectNumber = useCallback(() => {
    setNumberError(true);
    // Keep optional fields visibly incomplete instead of using a previous contact.
    onChange("010");
    firstInputRef.current?.focus();
  }, [onChange]);

  const setRaw = useCallback(
    (first: string, last: string) => {
      setNumberError(false);
      const f = first.replace(/\D/g, "").slice(0, 4);
      const l = last.replace(/\D/g, "").slice(0, 4);
      onChange(f || l ? "010" + f + l : "");
    },
    [onChange]
  );

  /* ── Change handlers ── */
  const handleFirstChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const digits = e.target.value.replace(/[\s()-]/g, "");
      if (!/^(?:[0-9]{0,8}|010[0-9]{8})$/.test(digits)) return rejectNumber();
      const v = digits.slice(-8);
      if (v.length > 4 && v.length < 8 && last4) return rejectNumber();
      if (v.length <= 4) {
        setRaw(v, last4);
        if (v.length === 4) secondInputRef.current?.focus();
      } else {
        setRaw(v.slice(0, 4), v.slice(4, 8));
        secondInputRef.current?.focus();
      }
    },
    [last4, rejectNumber, setRaw]
  );

  const handleLastChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const v = e.target.value.replace(/[\s()-]/g, "");
      if (/^(?:010)?[0-9]{8}$/.test(v)) return setRaw(v.slice(-8, -4), v.slice(-4));
      if (!/^[0-9]{0,4}$/.test(v)) return rejectNumber();
      setRaw(first4, v);
    },
    [first4, rejectNumber, setRaw]
  );

  // Reject an entire malformed paste before a browser's maxLength can clip it.
  function pasteNumber(e: React.ClipboardEvent<HTMLInputElement>, last: boolean) {
    const digits = e.clipboardData.getData("text").replace(/[\s()-]/g, "");
    if (/^[0-9]{1,4}$/.test(digits)) {
      if (digits.length === 4) {
        e.preventDefault();
        if (last) setRaw(first4, digits);
        else {
          setRaw(digits, last4);
          secondInputRef.current?.focus();
        }
      }
      return;
    }
    e.preventDefault();
    if (!/^(?:010)?[0-9]{8}$/.test(digits)) {
      return rejectNumber();
    }
    const subscriber = digits.slice(-8);
    setRaw(subscriber.slice(0, 4), subscriber.slice(4));
    secondInputRef.current?.focus();
  }

  /* ── KeyDown: first input ── */
  const handleFirstKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      const el = e.currentTarget;
      const pos = el.selectionStart ?? 0;

      if (numberError && (e.key === "Backspace" || e.key === "Delete")) {
        setRaw("", "");
        return;
      }

      // End → 둘째 칸 끝으로
      if (e.key === "End" && !e.shiftKey) {
        e.preventDefault();
        const ref = secondInputRef.current;
        if (ref) {
          ref.focus();
          ref.setSelectionRange(ref.value.length, ref.value.length);
        }
        return;
      }

      // ArrowRight at end → 둘째 칸으로
      if (e.key === "ArrowRight" && pos >= first4.length) {
        e.preventDefault();
        const ref = secondInputRef.current;
        if (ref) {
          ref.focus();
          ref.setSelectionRange(0, 0);
        }
      }
    },
    [first4, numberError, setRaw]
  );

  /* ── KeyDown: second input ── */
  const handleSecondKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      const el = e.currentTarget;
      const selStart = el.selectionStart ?? 0;
      const selEnd = el.selectionEnd ?? 0;
      const hasSelection = selEnd > selStart;

      // Home → 첫째 칸 시작으로
      if (e.key === "Home" && !e.shiftKey) {
        e.preventDefault();
        const ref = firstInputRef.current;
        if (ref) {
          ref.focus();
          ref.setSelectionRange(0, 0);
        }
        return;
      }

      // End at end → 이미 끝이므로 무시 (기본 동작)

      // ArrowLeft at start → 첫째 칸 끝으로
      if (e.key === "ArrowLeft" && selStart === 0 && !hasSelection) {
        e.preventDefault();
        const ref = firstInputRef.current;
        if (ref) {
          ref.focus();
          ref.setSelectionRange(ref.value.length, ref.value.length);
        }
        return;
      }

      if (e.key === "Backspace" || e.key === "Delete") {
        if (hasSelection) {
          // 선택 영역이 있으면 브라우저 기본 동작으로 선택 영역 삭제
          return;
        }

        if (last4 === "" || (e.key === "Backspace" && selStart === 0 && !hasSelection)) {
          // 비어 있거나 커서가 맨 앞에서 Backspace → 앞 칸으로 이동
          if (first4.length > 0) {
            e.preventDefault();
            setRaw(first4.slice(0, -1), last4);
            requestAnimationFrame(() => {
              const ref = firstInputRef.current;
              if (!ref) return;
              ref.focus();
              ref.setSelectionRange(ref.value.length, ref.value.length);
            });
          }
        } else if (e.key === "Backspace" && last4.length === 1) {
          // 마지막 한 자리 삭제 → 앞 칸으로 이동
          e.preventDefault();
          setRaw(first4, "");
          requestAnimationFrame(() => {
            const ref = firstInputRef.current;
            if (!ref) return;
            ref.focus();
            ref.setSelectionRange(ref.value.length, ref.value.length);
          });
        }
      }
    },
    [first4, last4, setRaw]
  );

  /* ── 010 블록 클릭 → 첫째 칸 포커스 ── */
  const handleBlockClick = useCallback(() => {
    if (!disabled) {
      firstInputRef.current?.focus();
    }
  }, [disabled]);

  const invalid = !!dataInvalid || numberError;

  return (<>
    <div
      className={cx(styles.root, className)}
      aria-label={ariaLabel}
      data-required={dataRequired}
    >
      <div
        className={cx(styles.prefixBlock, disabled && styles.prefixBlockDisabled, blockClassName)}
        aria-hidden
        onClick={handleBlockClick}
      >
        010
      </div>
      <input
        ref={firstInputRef}
        type="text"
        inputMode="numeric"
        autoComplete="tel-national"
        placeholder={placeholder}
        value={first4}
        onChange={handleFirstChange}
        onKeyDown={handleFirstKeyDown}
        onPaste={event => pasteNumber(event, false)}
        disabled={disabled}
        className={cx(styles.input, inputClassName)}
        data-invalid={invalid ? "true" : undefined}
        data-required={dataRequired}
        aria-invalid={numberError || ariaInvalid}
        aria-describedby={ariaDescribedBy}
        aria-label={ariaLabel ? `${ariaLabel} 앞 4자리` : "전화번호 앞 4자리"}
      />
      <input
        ref={secondInputRef}
        type="text"
        inputMode="numeric"
        autoComplete="tel-national"
        placeholder={placeholder}
        value={last4}
        onChange={handleLastChange}
        onKeyDown={handleSecondKeyDown}
        onPaste={event => pasteNumber(event, true)}
        disabled={disabled}
        className={cx(styles.input, inputClassName)}
        data-invalid={invalid ? "true" : undefined}
        data-required={dataRequired}
        aria-invalid={numberError || ariaInvalid}
        aria-describedby={ariaDescribedBy}
        aria-label={ariaLabel ? `${ariaLabel} 뒤 4자리` : "전화번호 뒤 4자리"}
      />
    </div>
    {numberError && <span role="alert" className={styles.numberError}>전화번호를 다시 확인해 주세요. 010을 포함한 11자리 또는 뒤 8자리를 붙여 넣을 수 있습니다.</span>}
  </>);
}
