export type DraftBox = {
  pageIndex: number;
  // 모두 0..1 (페이지 정규화)
  x: number;
  y: number;
  w: number;
  h: number;
};

export type DragMode =
  | "draw"   // 새 박스 그리기
  | "move"   // 박스 이동
  | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w"; // 핸들 방향

export const HANDLE_CURSOR: Record<Exclude<DragMode, "draw" | "move">, string> = {
  nw: "nwse-resize", n: "ns-resize", ne: "nesw-resize",
  e: "ew-resize", se: "nwse-resize", s: "ns-resize",
  sw: "nesw-resize", w: "ew-resize",
};

export const MIN_BOX = 0.005; // 최소 0.5%

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

// 드래그 모드별로 시작 박스 + 마우스 델타 기반 새 박스 계산.
// 모든 좌표는 0..1 정규화. 결과는 가시 box (음수 w/h 없음, 최소 크기 유지).
export function applyDrag(
  mode: DragMode,
  startBox: DraftBox,
  startMouse: { x: number; y: number },
  curMouse: { x: number; y: number },
): DraftBox {
  const dx = curMouse.x - startMouse.x;
  const dy = curMouse.y - startMouse.y;
  const sb = startBox;
  const right = sb.x + sb.w;
  const bottom = sb.y + sb.h;

  switch (mode) {
    case "draw": {
      // 자유 드래그 — 시작 = startBox.x/y 그대로 두고 cur 좌표로 사각 만들기
      const x1 = Math.min(sb.x, curMouse.x);
      const y1 = Math.min(sb.y, curMouse.y);
      const x2 = Math.max(sb.x, curMouse.x);
      const y2 = Math.max(sb.y, curMouse.y);
      return { pageIndex: sb.pageIndex, x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    }
    case "move": {
      const nx = Math.max(0, Math.min(1 - sb.w, sb.x + dx));
      const ny = Math.max(0, Math.min(1 - sb.h, sb.y + dy));
      return { ...sb, x: nx, y: ny };
    }
    case "n": {
      const ny = Math.max(0, Math.min(bottom - MIN_BOX, sb.y + dy));
      return { ...sb, y: ny, h: bottom - ny };
    }
    case "s": {
      const nb = Math.max(sb.y + MIN_BOX, Math.min(1, bottom + dy));
      return { ...sb, h: nb - sb.y };
    }
    case "w": {
      const nx = Math.max(0, Math.min(right - MIN_BOX, sb.x + dx));
      return { ...sb, x: nx, w: right - nx };
    }
    case "e": {
      const nr = Math.max(sb.x + MIN_BOX, Math.min(1, right + dx));
      return { ...sb, w: nr - sb.x };
    }
    case "nw": {
      const nx = Math.max(0, Math.min(right - MIN_BOX, sb.x + dx));
      const ny = Math.max(0, Math.min(bottom - MIN_BOX, sb.y + dy));
      return { ...sb, x: nx, y: ny, w: right - nx, h: bottom - ny };
    }
    case "ne": {
      const ny = Math.max(0, Math.min(bottom - MIN_BOX, sb.y + dy));
      const nr = Math.max(sb.x + MIN_BOX, Math.min(1, right + dx));
      return { ...sb, y: ny, w: nr - sb.x, h: bottom - ny };
    }
    case "sw": {
      const nx = Math.max(0, Math.min(right - MIN_BOX, sb.x + dx));
      const nb = Math.max(sb.y + MIN_BOX, Math.min(1, bottom + dy));
      return { ...sb, x: nx, w: right - nx, h: nb - sb.y };
    }
    case "se": {
      const nr = Math.max(sb.x + MIN_BOX, Math.min(1, right + dx));
      const nb = Math.max(sb.y + MIN_BOX, Math.min(1, bottom + dy));
      return { ...sb, w: nr - sb.x, h: nb - sb.y };
    }
  }
}
