/** Pointer-based double-tap and stacked seeking on the outer 35% of the player. */
import { useCallback, useEffect, useRef, useState } from "react";

const DOUBLE_TAP_MS = 300;
const STACK_WINDOW_MS = 600;
const OVERLAY_FADE_AFTER_MS = 800;
const COOLDOWN_MS = 400;
const DRAG_THRESHOLD_PX = 10;

export type TapZone = 0 | 1 | 2; // 0=left, 1=center, 2=right

export type SeekOverlayState = {
  delta: number;
  side: "left" | "right";
  key: number;
} | null;

type SeekStack = {
  zone: 0 | 2;
  stackUntil: number;
  cooldownUntil: number;
  secondsMoved: number;
  pending: number;
};

function getZone(clientX: number, rect: DOMRect): TapZone {
  const third = rect.width * 0.35;
  if (clientX < rect.left + third) return 0;
  if (clientX > rect.right - third) return 2;
  return 1;
}

function isDrag(e: React.PointerEvent, origin: { x: number; y: number }) {
  return Math.abs(e.clientX - origin.x) + Math.abs(e.clientY - origin.y) > DRAG_THRESHOLD_PX;
}

export interface UseDoubleTapSeekOptions {
  getRect: () => DOMRect | null;
  allowSeek: boolean;
  onSingleTap: (zone: TapZone) => void;
  /** Signed seconds actually moved, or zero when the player stays put. */
  onSeek: (deltaSeconds: number) => number | Promise<number>;
  shouldIgnorePointer: (target: EventTarget | null) => boolean;
  getIsDrag?: () => boolean;
}

export function useDoubleTapSeek({
  getRect,
  allowSeek,
  onSingleTap,
  onSeek,
  shouldIgnorePointer,
  getIsDrag,
}: UseDoubleTapSeekOptions) {
  const [overlay, setOverlayState] = useState<SeekOverlayState>(null);
  const tapRef = useRef<{ at: number; zone: TapZone; timer: ReturnType<typeof setTimeout> } | null>(null);
  const stackRef = useRef<SeekStack | null>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const pointers = pointersRef.current;
    if (!allowSeek) setOverlayState(null);
    return () => {
      if (tapRef.current) clearTimeout(tapRef.current.timer);
      if (hideTimerRef.current !== null) clearTimeout(hideTimerRef.current);
      tapRef.current = null;
      stackRef.current = null;
      hideTimerRef.current = null;
      pointers.clear();
    };
  }, [allowSeek]);

  const seek = useCallback(async (stack: SeekStack) => {
    const delta = stack.zone === 0 ? -10 : 10;
    stack.stackUntil = Date.now() + STACK_WINDOW_MS;
    stack.pending++;
    let moved = 0;
    try {
      moved = await onSeek(delta);
    } catch {
      // The player owns error feedback. A failed seek adds no movement.
    }
    stack.pending--;
    if (stackRef.current !== stack) return;
    if (!Number.isFinite(moved) || Math.sign(moved) !== Math.sign(delta)) {
      if (stack.pending === 0 && stack.secondsMoved === 0) stackRef.current = null;
      return;
    }

    stack.secondsMoved += Math.abs(moved);
    const displaySeconds = Math.round(stack.secondsMoved * 10) / 10;
    if (displaySeconds === 0) return;
    const now = Date.now();
    stack.cooldownUntil = now + OVERLAY_FADE_AFTER_MS + COOLDOWN_MS;
    if (hideTimerRef.current !== null) clearTimeout(hideTimerRef.current);
    setOverlayState({
      delta: displaySeconds,
      side: stack.zone === 0 ? "left" : "right",
      key: now,
    });
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null;
      setOverlayState(null);
    }, OVERLAY_FADE_AFTER_MS);
  }, [onSeek]);

  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    if (!e.isPrimary || e.button !== 0 || shouldIgnorePointer(e.target)) return;
    const rect = getRect();
    if (!rect) return;
    const stack = stackRef.current;
    const now = Date.now();
    if (stack && now >= stack.cooldownUntil && (now >= stack.stackUntil || getZone(e.clientX, rect) !== stack.zone)) {
      // A delayed result must not start a cooldown in the middle of a new touch.
      stackRef.current = null;
    }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }, [getRect, shouldIgnorePointer]);

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    const origin = pointersRef.current.get(e.pointerId);
    if (origin && isDrag(e, origin)) pointersRef.current.delete(e.pointerId);
  }, []);

  const handlePointerUp = useCallback((e: React.PointerEvent) => {
    const origin = pointersRef.current.get(e.pointerId);
    pointersRef.current.delete(e.pointerId);
    if (!origin || isDrag(e, origin) || getIsDrag?.() || shouldIgnorePointer(e.target)) return;
    const rect = getRect();
    if (!rect) return;

    const zone = getZone(e.clientX, rect);
    const now = Date.now();
    const stack = stackRef.current;
    if (stack) {
      if (allowSeek && zone === stack.zone && now < stack.stackUntil) {
        void seek(stack);
        return;
      }
      if (now < stack.cooldownUntil) return;
      // A new gesture supersedes any grant still pending for the previous one.
      stackRef.current = null;
    }

    const first = tapRef.current;
    if (first) {
      clearTimeout(first.timer);
      tapRef.current = null;
      if (zone === first.zone && now - first.at <= DOUBLE_TAP_MS) {
        if (allowSeek && zone !== 1) {
          const next: SeekStack = { zone, stackUntil: 0, cooldownUntil: 0, secondsMoved: 0, pending: 0 };
          stackRef.current = next;
          void seek(next);
        } else {
          onSingleTap(zone);
        }
        return;
      }
      onSingleTap(first.zone);
    }

    const timer = setTimeout(() => {
      tapRef.current = null;
      onSingleTap(zone);
    }, DOUBLE_TAP_MS);
    tapRef.current = { at: now, zone, timer };
  }, [allowSeek, getIsDrag, getRect, onSingleTap, seek, shouldIgnorePointer]);

  const handlePointerCancel = useCallback((e: React.PointerEvent) => {
    pointersRef.current.delete(e.pointerId);
  }, []);

  return {
    onPointerDown: handlePointerDown,
    onPointerUp: handlePointerUp,
    onPointerMove: handlePointerMove,
    onPointerCancel: handlePointerCancel,
    overlay,
  };
}
