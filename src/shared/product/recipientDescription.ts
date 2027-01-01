const clinic: Record<string, string> = {
  clinic_reservation_created: "클리닉 예약이 완료되면 예약 내용을 안내합니다.",
  clinic_reservation_changed: "예약 일시나 장소가 바뀌면 변경 내용을 안내합니다.",
  clinic_cancelled: "예약이 취소되면 취소 내용을 안내합니다.",
  clinic_check_in: "참석을 확정하면 선택한 수신자에게 입실을 알립니다.",
  clinic_check_out: "하원을 확정하면 선택한 수신자에게 하원 시각을 알립니다.",
  clinic_absent: "결석을 확정하면 선택한 수신자에게 결석을 알립니다.",
  clinic_self_study_completed: "자율학습 완료를 알립니다. 하원 기록과는 별개입니다.",
  clinic_reminder: "클리닉 시작 전 예약 일시와 장소를 안내합니다.",
  clinic_result_notification: "시험·과제 통과로 클리닉 대상에서 해제되면 결과를 알립니다.",
};

export function recipientDescription(trigger: string, studentFirst: boolean, original: string) {
  const detail = clinic[trigger];
  if (!studentFirst) return original;
  if (trigger === "registration_approved_parent") return "첫 수강을 확정할 때 학부모 안내를 별도로 선택한 경우에만 발송합니다.";
  const specific = detail ?? ({
    registration_approved_student: "첫 수강을 확정할 때 학생 로그인 정보를 한 번 안내합니다.",
    withdrawal_complete: "퇴원 처리가 완료되면 알립니다.",
    payment_complete: "청구 금액을 모두 납부하면 완납 사실을 안내합니다.",
    assignment_not_submitted: "과제 미제출을 안내합니다.",
  } as Record<string, string>)[trigger];
  return specific ? specific + " 기본 대상은 학생이며 개인 번호가 없으면 학부모 번호로 대신 보냅니다." : original;
}
