import type { StudentPhoneNote } from "./studentExcel";

const reasons = {
  shared: {
    label: "학부모 번호와 동일",
    hint: "같은 번호는 학부모 연락처로만 사용합니다. 학생 번호가 따로 있으면 학생 칸을 수정한 뒤 파일을 다시 선택하세요.",
  },
  blank: {
    label: "학생 번호 빈칸",
    hint: "학생 휴대폰이 없으면 빈칸으로 두셔도 됩니다.",
  },
  noColumn: {
    label: "학생 전화번호 열을 찾지 못함",
    hint: "번호를 입력했다면 열 제목을 ‘학생전화번호’로 바꾸고 파일을 다시 선택하세요.",
  },
  identifier: {
    label: "8자리 식별번호",
    hint: "신규 학생은 입력한 8자리 앞에 010을 붙여 아이디로 사용합니다. 휴대폰 번호라면 010 포함 11자리로 입력하세요.",
  },
};

export function phoneNoteGroups(notes: StudentPhoneNote[]) {
  return (Object.keys(reasons) as StudentPhoneNote["reason"][])
    .map(reason => ({ reason, ...reasons[reason], rows: notes.filter(note => note.reason === reason) }))
    .filter(group => group.rows.length);
}

export function phoneReviewItems(notes: StudentPhoneNote[]) {
  if (!notes.length) return [];
  return [{
    label: "별도 아이디 사용",
    value: phoneNoteGroups(notes).map(({ label, rows }) => `${label} ${rows.length}명`).join(" · "),
  }];
}
