export function contactError(phone: string, parent: string, noPhone: boolean) {
  if (phone === "01000000000" || parent === "01000000000") {
    return "실제 연락 가능한 번호를 입력해 주세요. 학생 번호가 없으면 ‘학생 휴대폰 없음’을 선택해 주세요.";
  }
  if (noPhone && phone) return "학생 휴대폰이 없으면 학생 전화번호를 비워 주세요.";
  if (!noPhone && !/^010\d{8}$/.test(phone)) return "학생 전화번호를 입력하거나 ‘학생 휴대폰 없음’을 선택해 주세요.";
  if ((parent || noPhone) && !/^010\d{8}$/.test(parent)) return "학부모 전화번호를 010 뒤 8자리로 입력해 주세요.";
  if (phone && phone === parent) return "같은 번호는 두 곳에 등록할 수 없어요. 학생 휴대폰이 없다면 ‘학생 휴대폰 없음’을 선택해 주세요.";
  return null;
}
