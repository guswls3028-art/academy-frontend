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

export function recipientDescription(
  trigger: string,
  studentFirst: boolean,
  original: string,
  paymentReady?: boolean | "off",
) {
  const detail = clinic[trigger];
  if (!studentFirst) return original;
  if (trigger === "registration_approved_parent") return "첫 수강을 확정할 때 학부모 안내를 별도로 선택한 경우에만 발송합니다.";
  if (trigger === "payment_complete") {
    if (paymentReady === "off") {
      return "자동 안내가 꺼져 있습니다. 켜면 이후 새로 완납한 건만 학생에게 안내합니다. 학생 휴대폰이 없으면 연결된 학부모 계정과 일치하는 번호로만 보냅니다.";
    }
    return paymentReady
      ? "새로 완납한 건만 학생에게 안내합니다. 학생 휴대폰이 없으면 연결된 학부모 계정과 일치하는 번호로만 보냅니다."
      : "현재 결제 완료 알림톡을 보낼 수 없습니다. 학생과 학부모는 수납/결제에서 납부 내역을 확인할 수 있습니다.";
  }
  const specific = detail ?? ({
    registration_approved_student: "첫 수강을 확정할 때 학생 로그인 정보를 한 번 안내합니다.",
    withdrawal_complete: "퇴원 처리가 완료되면 알립니다.",
    assignment_not_submitted: "과제 미제출을 안내합니다.",
  } as Record<string, string>)[trigger];
  return specific ? specific + " 기본 대상은 학생이며 개인 번호가 없으면 학부모 번호로 대신 보냅니다." : original;
}

export type ClinicContact = {
  role: "student" | "parent";
  phone: string;
  student_fallback?: "parent";
};

export function clinicRecipientHint(sendTo: "student" | "parent" | "both", contacts?: ClinicContact[]) {
  if (!contacts) return "연락처를 확인할 수 없습니다. 클리닉 명단을 새로 불러와 주세요.";
  const student = contacts.find(contact => contact.role === "student");
  const parent = contacts.find(contact => contact.role === "parent");
  const label = (contact: ClinicContact) =>
    (contact.role === "student" ? "학생" : "학부모") + " 번호 끝 " + contact.phone.replace(/\D/g, "").slice(-4);
  if (sendTo === "parent") {
    return parent ? label(parent) + "로 보냅니다." : "학부모 번호가 없어 보낼 수 없습니다.";
  }
  if (!student && parent?.student_fallback === "parent") {
    return "학생 개인 번호가 없어 " + label(parent) + "로 대신 보냅니다.";
  }
  if (sendTo === "student") {
    return student ? label(student) + "로 보냅니다." : "수신 가능한 학생 번호가 없습니다. 학생 정보를 확인해 주세요.";
  }
  if (student && parent) return label(student) + " 및 " + label(parent) + "로 보냅니다.";
  if (student) return "학부모 번호가 없어 " + label(student) + "로만 보냅니다.";
  if (parent) return "학생 번호를 확인해야 합니다. " + label(parent) + "로만 보냅니다.";
  return "등록된 수신 번호가 없습니다.";
}
