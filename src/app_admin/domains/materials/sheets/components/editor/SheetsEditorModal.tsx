// ======================================================================================
// FILE: src/features/materials/sheets/components/editor/SheetsEditorModal.tsx
// ======================================================================================
import { useRef } from "react";
import { useDialogSurface } from "@/shared/ui/overlays/useDialogSurface";
import { createPortal } from "react-dom";
import { Button } from "@/shared/ui/ds";
import SheetsEditorBody from "./SheetsEditorBody";

export function SheetsEditorModal({
  open,
  sheetId,
  onClose,
}: {
  open: boolean;
  sheetId: number;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogSurface(open, panelRef, onClose);
  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[1200] bg-black/60 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label="시험지 상품 제작실" className="absolute inset-4 lg:inset-8 bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] rounded-2xl overflow-hidden flex flex-col border shadow-2xl">
        <div className="px-4 py-3 border-b bg-[var(--color-bg-surface)] flex items-center justify-between">
          <div className="text-sm font-extrabold">시험지 상품 제작실</div>
          <Button type="button" intent="ghost" size="sm" onClick={onClose}>
            닫기
          </Button>
        </div>
        <div className="flex-1 overflow-auto">
          <SheetsEditorBody sheetId={sheetId} />
        </div>
      </div>
    </div>,
    document.body
  );
}
