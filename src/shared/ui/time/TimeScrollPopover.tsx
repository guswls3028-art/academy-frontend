// PATH: src/shared/ui/time/TimeScrollPopover.tsx
// [ 오전 | 24h롤러 ] — 우측 24h 48슬롯 롤링, 좌측 오전/오후 시각+클릭(같은 시각 AM↔PM ±12h).

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import ReactDOM from "react-dom";
import { useFloatingPosition } from "@/shared/ui/floating/useFloatingPosition";
import { minutesToHHmm } from "./timeFormat";
import "@/styles/design-system/components/TimeScrollPopover.css";
import { useDialogSurface } from "@/shared/ui/overlays/useDialogSurface";

const ROW_HEIGHT = 48;
const VISIBLE_ROWS = 5;
const VISIBLE_HEIGHT = ROW_HEIGHT * VISIBLE_ROWS;

function isValidTime(value: string): boolean {
  if (!/^\d{2}:\d{2}$/.test(value)) return false;
  const [hour, minute] = value.split(":").map(Number);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

/** 24h 30분 단위 48슬롯 (00:00~23:30) */
const ALL_SLOTS = (() => {
  const out: string[] = [];
  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m += 30) {
      out.push(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
    }
  }
  return out;
})();

/** 24h "HH:mm" → 시:분만 "12:00", "1:30" (좌측 오전/오후와 중복 방지용) */
function format24To12TimeOnly(hhmm: string): string {
  if (!hhmm) return "12:00";
  const [hStr, mStr] = hhmm.split(":");
  const h = parseInt(hStr ?? "0", 10);
  const m = parseInt(mStr ?? "0", 10);
  const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${h12}:${String(m).padStart(2, "0")}`;
}

function slotIndex(hhmm: string): number {
  const [hStr, mStr] = (hhmm || "00:00").split(":");
  const h = parseInt(hStr ?? "0", 10);
  const m = parseInt(mStr ?? "0", 10);
  const idx = h * 2 + Math.round(m / 30);
  return Math.max(0, Math.min(47, idx));
}

function slotTo24h(idx: number): string {
  const i = ((idx % 48) + 48) % 48;
  return minutesToHHmm(i * 30);
}

/** idx 0-23 = 오전, 24-47 = 오후 */
function isAfternoon(idx: number): boolean {
  return idx >= 24;
}

/** 오전↔오후 토글: 같은 12h 시각, ±12h */
function flipPeriod(idx: number): number {
  if (idx < 24) return idx + 24; // 오전 → 오후
  return idx - 24; // 오후 → 오전
}

// 확대/축소 시 스냅된 scrollTop도 소수다. 중앙에 가장 가까운 행을 선택한다.
function centerRow(top: number): number {
  return Math.round((top + (VISIBLE_HEIGHT - ROW_HEIGHT) / 2) / ROW_HEIGHT);
}

function topForRow(row: number): number {
  return row * ROW_HEIGHT - (VISIBLE_HEIGHT - ROW_HEIGHT) / 2;
}

export interface TimeScrollPopoverProps {
  value: string;
  anchorEl: HTMLElement;
  onSelect: (value: string) => void;
  onClose: () => void;
}

export function TimeScrollPopover({
  value,
  anchorEl,
  onSelect,
  onClose,
}: TimeScrollPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  useDialogSurface(true, popoverRef, onClose);
  const listRef = useRef<HTMLDivElement>(null);
  const initialIdx = slotIndex(value);
  const [selectedIdx, setSelectedIdx] = useState(initialIdx);
  const [manualTime, setManualTime] = useState(isValidTime(value) ? value : "00:00");

  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const selectSlot = useCallback((idx: number) => {
    const time = slotTo24h(idx);
    setManualTime(time);
    onSelectRef.current(time);
  }, []);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const blockLen = ALL_SLOTS.length;
    const blockHeight = blockLen * ROW_HEIGHT;
    const EMIT_DELAY_MS = 120;

    // 열기나 외부 값 동기화는 사용자 선택이 아니다. 19:20 같은 원본도 유지한다.
    setSelectedIdx(initialIdx);
    setManualTime(isValidTime(value) ? value : "00:00");
    if (centerRow(el.scrollTop) !== blockLen + initialIdx) {
      el.scrollTop = topForRow(blockLen + initialIdx);
    }

    let settle: ReturnType<typeof setTimeout> | undefined;
    let wheelTarget: number | undefined;
    let wheelDelta = 0;

    const finishScroll = () => {
      wheelTarget = undefined;
      const idx = centerRow(el.scrollTop) % blockLen;
      if (idx !== initialIdx) selectSlot(idx);
    };
    const hasScrollEnd = "onscrollend" in el;
    const handleScroll = () => {
      clearTimeout(settle);
      const top = el.scrollTop;
      const shift = top < blockHeight * 0.5 ? blockHeight : top > blockHeight * 2.5 ? -blockHeight : 0;
      if (shift) {
        el.scrollTop = top + shift;
        if (wheelTarget !== undefined) wheelTarget += shift;
      }
      setSelectedIdx(centerRow(el.scrollTop) % blockLen);
      // 프레임이 늦어져도 애니메이션 도중의 값을 확정하지 않는다.
      if (!hasScrollEnd) settle = setTimeout(finishScroll, EMIT_DELAY_MS);
    };

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      wheelDelta += event.deltaY;
      if (Math.abs(wheelDelta) < 12) return;
      const steps = Math.trunc(wheelDelta / 100) || Math.sign(wheelDelta);
      wheelDelta = 0;
      clearTimeout(settle);
      // 연속 입력은 애니메이션 중간 위치가 아닌 이전 목표에서 이어간다.
      const row = centerRow(wheelTarget ?? el.scrollTop) + steps;
      wheelTarget = Math.max(0, Math.min(topForRow(row), el.scrollHeight - VISIBLE_HEIGHT));
      el.scrollTo({
        top: wheelTarget,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
    };

    el.addEventListener("scroll", handleScroll, { passive: true });
    el.addEventListener("scrollend", finishScroll);
    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", handleWheel);
      el.removeEventListener("scroll", handleScroll);
      el.removeEventListener("scrollend", finishScroll);
      clearTimeout(settle);
    };
  }, [initialIdx, selectSlot, value]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      if (anchorEl.contains(t) || popoverRef.current?.contains(t)) return;
      onClose();
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [anchorEl, onClose]);

  const handlePeriodClick = useCallback(
    (wantAfternoon: boolean) => {
      const currentlyAfternoon = isAfternoon(selectedIdx);
      if (currentlyAfternoon === wantAfternoon) return;
      const newIdx = flipPeriod(selectedIdx);
      // 시작 시간 없이 종료를 먼저 열어도 목록과 오전·오후를 함께 이동한다.
      if (listRef.current) listRef.current.scrollTop = topForRow(ALL_SLOTS.length + newIdx);
      setSelectedIdx(newIdx);
      selectSlot(newIdx);
    },
    [selectedIdx, selectSlot]
  );

  const isPM = isAfternoon(selectedIdx);
  const applyManualTime = useCallback(() => {
    if (!isValidTime(manualTime)) return;
    onSelectRef.current(manualTime);
    onCloseRef.current();
  }, [manualTime]);

  // anchorEl을 ref-shape으로 래핑 — hook이 RefObject 형태를 요구
  const anchorRef = useRef<HTMLElement | null>(anchorEl);
  anchorRef.current = anchorEl;
  const anchorWidth = Math.max(anchorEl.getBoundingClientRect().width, 292);

  const pos = useFloatingPosition(anchorRef, popoverRef, true, {
    placement: "bottom",
    gap: 8,
    margin: 8,
    estimateHeight: 348,
    estimateWidth: anchorWidth,
  });

  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    el.style.left = `${pos?.left ?? 0}px`;
    el.style.top = `${pos?.top ?? 0}px`;
    el.style.width = `${anchorWidth}px`;
    el.style.visibility = pos ? "visible" : "hidden";
  }, [anchorWidth, pos]);

  const popoverContent = (
    <div
      ref={popoverRef}
      tabIndex={-1}
      data-dialog-popover
      className="time-picker time-picker--portaled time-picker--floating"
      role="dialog"
      aria-label="시간 선택"
    >
      <div className="time-picker__body">
        {/* 좌측: 오전/오후 시각 + 클릭(같은 시각 AM↔PM) */}
        <div className="time-picker__period">
          <button
            type="button"
            className={`time-picker__period-btn ${!isPM ? "time-picker__period-btn--active" : ""}`}
            onClick={() => handlePeriodClick(false)}
          >
            오전
          </button>
          <button
            type="button"
            className={`time-picker__period-btn ${isPM ? "time-picker__period-btn--active" : ""}`}
            onClick={() => handlePeriodClick(true)}
          >
            오후
          </button>
        </div>

        <div className="time-picker__divider" aria-hidden />

        {/* 우측: 24h 롤러 (시:분만 표시) */}
        <div className="time-picker__roller">
          <div className="time-picker__highlight" aria-hidden />
          <div
            ref={listRef}
            className="time-picker__list"
          >
            {[0, 1, 2].map((block) =>
              ALL_SLOTS.map((slot, i) => (
                <button
                  key={`${block}-${slot}`}
                  type="button"
                  className="time-picker__item"
                  onClick={() => {
                    selectSlot(i);
                    onCloseRef.current();
                  }}
                >
                  {format24To12TimeOnly(slot)}
                </button>
              ))
            )}
          </div>
        </div>
      </div>
      <div className="time-picker__manual">
        <div className="time-picker__manual-copy">
          <strong>분 단위 직접 입력</strong>
          <span>예: 오후 7:20 → 19:20</span>
        </div>
        <div className="time-picker__manual-controls">
          <input
            type="time"
            step={60}
            value={manualTime}
            aria-label="분 단위 직접 입력"
            aria-invalid={!isValidTime(manualTime)}
            onChange={(event) => setManualTime(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") applyManualTime();
            }}
          />
          <button type="button" onClick={applyManualTime} disabled={!isValidTime(manualTime)}>
            적용
          </button>
        </div>
        {!isValidTime(manualTime) && (
          <span className="time-picker__manual-error" role="alert">
            00:00부터 23:59 사이의 시간을 입력해 주세요.
          </span>
        )}
      </div>
    </div>
  );

  return ReactDOM.createPortal(popoverContent, document.body);
}
