import { useProgram } from "@/shared/program";
import { isJeongseongwon } from "@/shared/tenant/jeongseongwon";
// PATH: src/app_admin/domains/students/components/DeleteConfirmModal.tsx
import { useState } from "react";
import { AdminModal, ModalBody, ModalFooter, ModalHeader, MODAL_DEFAULT_WIDTH } from "@/shared/ui/modal";
import { Button } from "@/shared/ui/ds";
import { deleteStudent } from "../api/students.api";
import { feedback } from "@/shared/ui/feedback/feedback";
import { getApiErrorMessage } from "@/shared/api/errorMessage";
import styles from "./StudentUtilityModals.module.css";

export default function DeleteConfirmModal({
  open,
  id,
  onClose,
  onSuccess,
}: {
  open: boolean;
  id: number;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const retainRecords = isJeongseongwon(useProgram().program);
  const [busy, setBusy] = useState(false);

  const title = retainRecords ? "학생 퇴원 처리" : "학생 삭제";

  async function handleDelete() {
    if (busy) return;
    setBusy(true);
    try {
      await deleteStudent(id);
      onSuccess();
      onClose();
    } catch (err: unknown) {
      feedback.error(getApiErrorMessage(err, "삭제에 실패했습니다."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminModal open={open} onClose={onClose} type="confirm" width={MODAL_DEFAULT_WIDTH} onEnterConfirm={!busy ? handleDelete : undefined}>
      <ModalHeader
        type="confirm"
        title={title}
        description={retainRecords ? "학생 로그인을 정지하고 수강·학습 기록을 계속 보관합니다." : "30일간 계정 로그인을 정지한 뒤 자동 영구 삭제합니다."}
      />

      <ModalBody>
        <div className={styles.deleteMessage}>
          {retainRecords ? "이 학생을 퇴원생 명단으로 옮길까요?" : "해당 학생을 정말 삭제하시겠습니까?"}
        </div>

        <div className={styles.deleteWarning}>
          {retainRecords
            ? "출결·성적·영상 진도는 유지됩니다. 퇴원생 탭에서 복원하면 진행 중인 강의만 퇴원 전 수강 상태로 돌아갑니다."
            : "수강·출결·성적·영상 진도 데이터와 삭제 전 수강 상태는 그대로 보존됩니다. 복원 시 진행 중인 강의만 삭제 전 상태로 돌아가며, 그 사이 종료된 강의는 비활성으로 유지됩니다."}
        </div>
      </ModalBody>

      <ModalFooter
        right={
          <>
            <Button intent="secondary" onClick={onClose} disabled={busy}>
              취소
            </Button>
            <Button intent="danger" onClick={handleDelete} disabled={busy}>
              {retainRecords ? (busy ? "처리 중…" : "퇴원 처리") : (busy ? "삭제 중…" : "삭제")}
            </Button>
          </>
        }
      />
    </AdminModal>
  );
}
