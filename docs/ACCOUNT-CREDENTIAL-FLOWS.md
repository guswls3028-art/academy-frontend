# 계정 자격증명 화면 계약

이 문서는 프론트엔드에서 비밀번호 변경·초기화·계정복구 화면이 선택해야 하는
API와 성공 후 세션 처리를 소유한다. 비밀번호 원문, 토큰, 실제 사용자 식별자는
로그·문서·테스트 산출물에 남기지 않는다.

## 역할별 경로

| 대상 | 사용자 흐름 | 요청 | 성공 후 상태 |
|---|---|---|---|
| 학생·학부모 | 학생 앱 `내 정보 → 비밀번호 변경` | `POST /core/change-password/` + `old_password`, `new_password` | 기존 access·refresh 토큰 폐기 후 새 비밀번호로 재로그인 |
| 대표·관리자·강사·직원 | 관리자 앱 `설정 → 프로필 → 보안` 또는 강사 모바일 `설정 → 비밀번호 변경` | `POST /core/change-password/` + 동일 본문 | 기존 토큰 폐기 후 재로그인 |
| 초기·임시 비밀번호 owner·student·parent | 로그인 직후 변경 권장 모달; 위험 고지 후 `나중에` 가능 | `POST /core/change-password/` + 동일 본문 | 변경하면 `must_change_password` 해제와 기존 토큰 폐기 후 재로그인; 미루면 현재 화면 계속 이용 |
| 직원 비밀번호 설정 | 직원관리에서 한 명 선택 또는 직원 상세 → 비밀번호 변경 | `POST /staffs/{id}/change-password/` + `password` | 대상 기존 토큰 폐기, 설정값으로 즉시 로그인 가능, 변경 강제·권장 없음 |
| 학원 대표 계정복구 | 로그인 화면에서 아이디 또는 비밀번호 찾기 → 학원 대표 | `GET/POST /auth/owner-recovery/`, `POST /auth/owner-recovery/confirm/` | 인증을 마치면 아이디 확인 또는 새 비밀번호 설정 후 직접 로그인 |
| 학생·학부모 계정복구 | 로그인 화면 `아이디 찾기` 또는 `비밀번호 찾기` | `POST /auth/account-recovery/dispatch/` | 존재 여부를 노출하지 않는 공통 응답. 임시 비밀번호는 수신 후 로그인할 때 활성화 |
| 관리자·선생님 아이디 재안내 | 학생 상세에서 `로그인 정보 안내` | `POST /students/{id}/account-notifications/` + `target: student \| parent` | 실제 로그인 가능한 아이디·비밀번호 발송. 기존 비밀번호·세션은 유지하고 과거 원문을 모르면 30일 안내용 로그인 비밀번호 발급 |
| 관리자·선생님 비밀번호 초기화 | 학생 상세에서 `비밀번호 초기화` | staff 학생/학부모 초기화 API + 직접 입력한 `temp_password` | 선택 계정만 입력값으로 초기화하고 승인된 알림톡 발송 |

본인 변경은 역할별 프로필 수정 API에 비밀번호 필드를 섞지 않는다. 프로필
이름·전화번호 저장과 비밀번호 변경을 하나의 제출에 순차 실행하면 후행 요청
실패 시 개인정보만 부분 반영될 수 있으므로, 두 작업은 화면과 요청을 분리한다.
백엔드 호환 경로가 남아 있더라도 신규 화면은 전 역할 공통 본인 변경 API만
사용한다.

로그인 직후의 계정 안내와 비밀번호 변경 권장 창은 제목·본문·버튼 영역을 공유한다. 작은 화면에서 입력과 안내가 길어지면 본문을 스크롤하고 아래 동작 버튼을 바로 사용할 수 있다.

## 학원 선택과 대표 계정 복구

공용 `hakwonplus.com`과 `www`의 로그인 화면에서 **내 학원 로그인 찾기**로 학원명·주소·코드를 검색한다. 전용 링크는 운영 테넌트 레지스트리의 주 도메인만 가리킨다. 공용 `/login/<code>`도 해당 주소로 이동한다. 모르는 코드는 비밀번호를 받지 않고 검색을 다시 제공한다. 쿼리·기존 입력값·세션을 넘기지 않는다. 학원플러스 자체 로그인은 공용 도메인에서 유지한다. 전용 주소는 다른 학원 코드가 붙어도 현재 학원만 사용한다. 휴대폰에서는 이동한 전용 화면을 홈 화면에 추가한다.

아이디·비밀번호 찾기를 열면 현재 학원의 대표 본인 인증 지원 여부만 조회한다. 조회 실패 시 같은 창에서 다시 확인할 수 있다. 개설 때 확인한 대표 이름과 휴대폰 번호로 신청한 뒤 5분 안에 알림톡 인증번호 8자리를 입력한다. 재요청은 60초 후에 가능하다. 비밀번호 변경에는 10자 이상 새 비밀번호와 확인 입력이 필요하다. 오류 시 입력을 유지하고 등록 정보 수정 또는 재요청을 제공한다. 성공 후 **로그인으로**를 누르면 아이디만 채운다. 비밀번호와 인증번호를 저장하거나 자동으로 로그인하지 않는다. 학생·학부모 복구와 일반 교직원의 학원 대표 문의는 그대로 유지한다.

서버 본인 확인·등록·발송 조건은 [계정 복구 정책](../../backend/docs/domain/account-recovery.md)에서 관리한다. `e2e/auth/academy-login.mock.spec.ts`는 등록된 모든 학원 주소, 공용·전용 경계, PC와 390px 대표 인증 오류 후 재시도를 외부 발송 없이 검사한다.

## 공개 로그인 화면

로그인 대표 버튼은 48px다. 계정 복구·학생 가입 대화상자의 이름과 전화번호 입력, 유형 선택, 취소·제출은 데스크톱에서 40px, 좁은 화면과 터치 환경에서 44px다. 전화번호의 앞자리·가운데·끝 블록 높이를 맞추고 터치 입력은 16px로 표시한다. 대화상자 제목은 16px, 닫기는 44px다. 화면이 낮거나 오류·약관이 길면 카드 안에서 스크롤해 내용을 읽고 마지막 버튼까지 이동할 수 있다.

- 공개 홈페이지(`/landing`)와 영상 목록·상세(`/landing/videos`, `/landing/videos/:id`)는
  세션 만료 시 토큰·계정 상태만 폐기하고 방문자로 계속 열어 둔다. 영상 관리·편집과
  나머지 보호 화면의 로그인 이동·복귀 경로 저장은 유지한다. API 권한은 그대로
  서버에서 검증하며 공개 요청에 만료 토큰을 재사용하지 않는다.
- 세션 종료로 로그인 화면에 이동 중일 때는 취소된 모듈 요청의 자동 새로고침이
  그 이동을 덮어쓰지 않는다. 재로그인 시 종료 상태를 초기화하여 정상적인 배포 후
  모듈 복구를 다시 허용한다. WebKit·Chromium에서 보호된 영상 편집 진입의 로그인
  도착과 복귀 경로 보존, 공개 영상 시청 유지, 복구 재활성화를 검증한다.
- 로그인 화면은 테넌트 host를 기준으로 브랜드와 인증 대상을 함께 확정하며,
  아이디·학부모 휴대폰 번호, 비밀번호, 보기/숨기기, Caps Lock 안내, 가입·복구
  진입점을 공통으로 유지한다. 시각 테마 변경은 이 인증·테넌트 계약을 바꾸지 않는다.
- 빈 필드로 제출하면 인증 요청 전에 첫 누락 항목에 포커스와 안내를 준다. 입력한 값은 보존한다.
  비밀번호 칸이나 로그인 버튼에서 제출한 뒤 자격증명 오류가 오면 비밀번호를 선택해 바로 다시 입력할 수 있다.
  응답을 기다리는 동안 다른 곳으로 이동하거나 입력을 고치면 그 위치를 유지한다. 전송 중에는
  중복 제출을 막고, 네트워크·서버 오류 및 요청 제한 안내에서는 입력값을 선택하지 않는다.
- `010`으로 시작하는 11자리 휴대폰형 아이디는 iPhone·Galaxy에서 전각 숫자,
  앞뒤 공백, 하이픈·점·괄호를 제거한 숫자로 제출한다. 정확히 휴대폰형인 경우에만
  정규화하며 `student-010-1234-5678` 같은 사용자 지정 아이디의 구두점은 바꾸지
  않는다. 비밀번호는 어떤 경우에도 정규화하지 않는다.
- Godmin은 흑연 워드마크와 민트 궤도를 사용하는 분할형 로그인 화면을 제공한다.
  데스크톱은 브랜드와 입력 영역을 나란히, 840px 이하는 위아래로 배치하며 390px
  화면에서도 입력·보조 링크·법적 링크가 겹치거나 가로로 넘치지 않아야 한다.
- 배경 장식은 큰 궤도와 빛의 이동만 허용하고, 고립된 점 형태의 입자는 표시하지
  않는다. 첫 진입과 포커스·호버 피드백은 짧은 opacity/transform 전환으로 제공하며
  `prefers-reduced-motion: reduce`에서는 장식과 진입 애니메이션을 정지한다.
- 프로그램 정보 로딩 중에는 잘못된 기본 테넌트가 잠깐 보이지 않도록 기존 빈 상태를
  유지한다. 로그인 실패는 입력과 제출 사이에 서버 오류를 표시하고, 중복 제출은
  진행 중 버튼 비활성화로 막는다.

- 로그인 `429`는 자동 재전송하지 않는다. 입력과 기존 세션을 보존하고 서버의
  `Retry-After` 초를 표시한 뒤 사용자가 다시 제출할 수 있게 한다. 대기값이 없으면
  잠시 후 재시도 안내를 표시한다. 서버 한도와 인증 권한은 그대로 유지하며,
  네트워크·408·5xx의 기존 한정 복구와 구분한다. Chrome·WebKit에서 제한 안내,
  자동 재전송 0회, 명시적 재시도 후 역할 홈·저장된 세션을 검증한다.

## 학생 셀프 회원가입 진입 정책

가입 모달은 같은 필수 항목을 유지하며 640px보다 넓은 화면에서는 학생·연락처와
학교·주소를 두 열로 배치한다. 390px에서는 한 열로 읽고 안내 뒤 신청 버튼을 제공한다.
열 때 이름 입력으로 포커스를 옮기고 키보드 포커스·배경 스크롤을 모달 안에 유지한다.
가입 완료로 입력 폼이 사라져 포커스가 풀려도 다음 Tab/Shift+Tab은 모달 안으로 돌아온다.
작성 중 닫기/Escape에는 **계속 작성** 또는 입력 폐기를 선택할 수 있으며,
서버 실패·최종 확인 취소에는 입력을 유지한다. 비밀번호·개인정보를 브라우저 저장소에
보관하지 않는다. 중복 확인은 현재 입력에 대응하는 최신 응답만 표시하며,
확인 실패를 사용 가능으로 표시하지 않는다. 최종 중복·가입 판정은 서버가 소유한다.
`signup-tenant-policy.mock.spec.ts`는 지연 응답, 폐기 취소·포커스 복귀,
390px/1366px 배치와 기존 가입 성공·승인 대기·실패 복구를 검증한다.

- 공개 가입에서 필수 항목이 빠지면 요청을 보내지 않고 해당 입력 아래에 오류를 표시한다.
  `POST /students/registration_requests/`가 돌려준 항목별 오류도 입력에 연결하고
  화면 순서상 첫 오류로 포커스를 옮긴다. 전화번호는 두 칸에서 같은 설명을 읽을 수 있다.
  값을 바꾸면 그 항목의 오류만 지워지고 다른 입력과 오류는 남는다. 특정 입력에 속하지 않는
  오류는 신청 버튼 위 안내로 이동해 확인한다.
- 아이디·휴대전화 중복 확인은 안내용이다. 입력을 마칠 때 확인 문구가 나타나도 신청 버튼이
  움직이지 않게 한 줄을 확보한다. 최종 중복 응답을 받으면 이전 사용 가능 안내와 늦게 도착한
  확인 결과를 무효화하고 안내 제목으로 포커스를 옮긴다. **돌아가기**는 작성 내용을 유지하고
  로그인 아이디에 포커스를 돌려준다.
- `409 registration_pending`이면 이미 접수된 신청이 승인을 기다리고 있음을 알린다.
  새 신청 완료나 로그인 가능 안내는 표시하지 않는다. **확인**으로 닫거나 돌아가서 수정할 수 있다.
  계정 안내 요청은 제공하지 않는다.
- `409 already_registered`이면 기존 계정 안내를 연다. 사용자가 **카카오 알림톡으로 계정 안내 요청**을
  누를 때만 현재 학원의 `POST /students/send_existing_credentials/`에 직접 제출한 이름과
  학생 휴대전화 번호를 보낸다. 이전 서버 응답의 학생 정보는 표시하거나 재사용하지 않는다.
  요청 중에는 재요청과 닫기를 막고, 실패하면 화면에서 직접 재시도할 수 있다. 200 응답은
  발송 여부를 보장하지 않는다. 등록 정보가 일치할 때만 안내가 간다는 점과 알림톡이 오지 않으면
  돌아가서 입력을 확인하는 방법을 알린다.
- `signup-tenant-policy.mock.spec.ts`와 `account-recovery-modal.spec.ts`에서 390px와 PC의
  승인 대기·오류 위치·포커스·재시도와 구버전 응답의 다른 연락처를 사용하지 않는지 검증한다.
- 테넌트 registry의 `studentSelfRegistrationEnabled=false`는 로그인 화면의
  회원가입 버튼과 모달 진입을 숨긴다. 현재 적용 테넌트는 `godmin`, `tchul`이다.
- 프론트엔드 숨김은 안내 경계이고, 직접 API 요청은 백엔드의 동일 테넌트 정책이
  403으로 최종 차단한다. 별도 회원가입 route는 제공하지 않는다.
- 정책 비활성화는 기존 아이디·비밀번호 로그인과 아이디/비밀번호 찾기 버튼 및
  세션 처리에는 영향을 주지 않는다. 다른 테넌트는 기존 회원가입 흐름을 유지한다.
- 회원가입 비밀번호는 `비밀번호`와 `비밀번호 확인` 두 입력을 사용한다. 확인값은
  입력 즉시 일치 여부를 접근 가능한 상태 문구로 알리고, 불일치 제출은 확인 입력에
  포커스를 옮긴 뒤 API 요청 0건으로 막는다. 일치 시 두 값을 가공하지 않고
  `initial_password`, `password_confirmation`으로 함께 보낸다. 제출 latch와 진행
  버튼 비활성화가 같은 tick의 중복 제출을 한 건으로 제한하며, 390px와 모바일
  키보드에서도 입력·상태 문구가 가로로 넘치지 않아야 한다.
- 가입 결과는 `POST /students/registration_requests/`의 기존 응답으로 구분한다.
  `200 + StudentDetail`이면 가입 완료·즉시 로그인 가능 안내와 `로그인하기` 버튼을,
  `201 + status=pending` 가입신청이면 기존 승인대기 안내와 `확인` 버튼을 표시한다.
  둘 다 버튼을 누르면 원래 테넌트 로그인 화면으로 돌아가며 자동 로그인이나 토큰
  발급을 하지 않는다. 자동승인 여부를 프런트 설정으로 추정하거나 학생 응답을
  승인대기 가입신청으로 변환하지 않는다. 정책과 계정 생성은
  [백엔드 학생 생성 계약](../../backend/docs/domain/student-creation.md)이 소유한다.
- 정상 응답의 식별자가 없거나 지원하지 않는 결과, 비-2xx 응답은 완료로 표시하지
  않는다. 기존 오류·중복가입 안내를 유지하고 입력을 보존한다. 결과 확인이 불가능한
  경우 재신청 전에 선생님에게 확인하도록 안내하며 자동 재시도는 하지 않는다.
  완료 안내와 버튼은 데스크톱·390px에서 잘리지 않아야 한다. 기존
  `signup-tenant-policy.mock.spec.ts`는 200/201 안내, 오류 후 수동 재시도, 테넌트와
  비인증 요청, 로그인 복귀·다시 열기 초기화, DOM 경계와 스크린샷을 검증한다.
  흰 가입 카드의 제목·완료 문구는 카드의 짙은 본문색을 상속하고, 제출·완료 버튼은
  기존 테넌트 그라데이션 위의 어두운 대비층으로 흰 글자를 유지한다. 이 규칙은
  가입 카드 안에만 적용하며 다른 로그인·복구 모달이나 배치·간격은 바꾸지 않는다.
  네 가지 완료 렌더는 제목·문구·버튼의 최소 4.5:1 대비도 함께 검사한다.
  이 로컬 모의 응답 검증은 실제 계정 저장·로그인·승인대기 persistence의 증거가
  아니며, 해당 실사용 검증은 격리된 개발 환경에서 별도로 수행한다.
- 이미 가입된 계정 안내는 승인된 카카오 알림톡 경로를 유지한다. 카카오톡을 사용할
  수 없는 학생에게 SMS 같은 새 fallback을 만들지 않고, 선생님에게
  `학생 상세 → 비밀번호 초기화`를 요청하라고 같은 패널에서 안내한다.

## 삭제 가입 이력의 교사 복구

- 개별 가입 승인에서 백엔드가 `deleted_student_conflict`와 same-tenant 후보를
  반환하면, 가입신청 화면은 자동 복원하지 않고 후보의 등록일·삭제일·수강 이력
  건수를 표시한다. 내부 학생 ID는 선택/요청에만 사용하고 사용자 문구로 노출하지
  않는다.
- 선생님이 radio로 정확히 한 후보를 선택한 뒤에만
  `POST /students/registration_requests/{requestId}/resolve_deleted/`와
  `{ student_id }`를 보낸다. 진행 중에는 후보·확인·닫기·ESC를 잠그고 same-tick
  제출 latch로 복원 요청을 한 건만 허용한다.
- 실패하면 목록을 추측해 바꾸거나 다른 후보를 자동 시도하지 않는다. 모달을 유지해
  운영자가 새로 확인할 수 있게 하고, 성공한 경우에만 가입신청·학생·알림 카운트
  query를 무효화한다. 이 화면은 알림톡 발송 API를 호출하지 않는다.

학생 관리의 삭제 학생 일괄 복원은 별도 복원 모달을 사용한다. 정상 학부모 계정은
기존 비밀번호와 알림 상태를 그대로 보존한다. 누락·사용불가 학부모 계정이 있으면
서버가 `parent_account_password_required`를 반환하며, 모달에서 선생님이 4자 이상
초기 비밀번호를 명시 입력해 그 학생만 다시 시도한다. 새 자격 증명을 만든 경우에만
학부모 알림톡을 예약하고, 예약 실패 시 해당 학생 복원과 계정 생성을 함께 취소한다.

## 입력 편의와 직원 비밀번호 유틸

- 모든 본인 변경·권장 변경·단일 직원 비밀번호 입력은 개별 보기·숨기기 버튼,
  Caps Lock 경고, `4자 이상`·`현재 값과 다름`·`확인 입력과 일치` 체크리스트를
  제공한다. 조건이 충족되기 전에는 제출할 수 없다. 520px 이하 설정 화면은
  편집 행을 1열로 쌓아 390px에서도 입력 폭과 라벨을 온전히 유지한다.
- 직원 등록과 단일 직원 비밀번호 설정은 Web Crypto로 12자 비밀번호를 로컬에서
  만들 수 있다. 대·소문자와 숫자를 포함하고 혼동하기 쉬운 `0`, `O`, `1`, `I`,
  `l`은 제외한다. 생성값은 확인 입력에도 채워져 오타를 줄인다.
- 생성한 비밀번호는 사용자가 명시적으로 누를 때만 클립보드에 복사한다.
  프론트엔드는 비밀번호를 저장하거나 별도 서버·로그·분석 도구로 전송하지
  않는다. 운영자는 안전한 별도 채널로 대상 직원에게 전달한다.
- 직원 프로필 저장과 비밀번호 설정은 서로 다른 버튼과 요청으로 분리한다. 직원
  상세의 `비밀번호 변경`은 현재 상세 대상 한 명을 그대로 사용해 목록 선택을 다시
  요구하지 않는다. 연결 계정이 없는 직원, 퇴사자, 대표 계정에는 표시하지 않고,
  관리자 계정은 대표에게만 표시한다.
  설정 성공 문구는 기존 로그인 만료와 설정값을 계속 사용할 수 있음을 안내한다.
  직원 역할(`admin`, `teacher`, `staff`)에는 과거 토큰이나 DB 상태에
  `must_change_password=true`가 남아 있어도 변경 권장 모달을 표시하지 않는다.
- 학생·학부모 단일/일괄 초기화는 4자 이상 임시 비밀번호를 직원이 직접 입력해야
  한다. 빈값 자동 생성이나 전화번호 파생값은 없으며, 선택한 대상에 입력값을
  적용하고 승인된 알림톡을 발송한다.

## 학생 상세의 계정 안내/초기화 분리

- 관리자 데스크톱 학생 상세 오버레이와 선생님 모바일 학생 상세는 `로그인 정보 안내`와 `비밀번호 초기화`를 서로 다른 버튼과 모달/시트로 표시한다.
- 로그인 정보 안내는 학생, 학부모, 둘 다를 고를 수 있다. `둘 다`는 두 target 요청을 순차적으로 수행하고, 일부 실패를 성공처로 숨기지 않고 대상별로 안내한다.
- 발송 전 실제 마스킹 수신처와 실제 로그인 정보가 전송된다는 설명을 표시한다. 성공 후는 최근 계정 알림 이력을 재조회한다.
- 390px에서 대상 선택, 수신처, 안전 안내, 발송 버튼이 가로 오버플로 없이 한 열로 읽혀야 한다.
- 비밀번호 초기화 화면은 4자 이상 입력 전 실행할 수 없고 대상별 파괴적 변경을 명시하며, 로그인 정보 안내 성공 문구를 재사용하지 않는다.

## 실패와 입력 처리

- 공개 로그인 진입 시 학원 정보 요청이 연결 오류로 끝나면 현재 로그인
  주소에서 재시도 화면을 표시한다. **다시 시도**는 같은 주소를 다시
  불러오므로 경로에서 학원 정보를 읽는 환경에서도 학원 선택과 쿼리가
  유지된다. 연결 복구 뒤 로그인 폼을 다시 표시하며, 연속 실패 중에는
  같은 위치에서 재시도할 수 있다. 고드민 390px 로그인 테스트는 두 경우를
  검증한다.
- 로그인 ID와 비밀번호 입력은 iPhone Safari의 자동 대문자·자동수정·맞춤법
  변형을 끈다. 사용자가 입력한 대소문자와 기호를 그대로 `/token/`에 보내며,
  모바일에서도 역할별 홈으로 이동하기 전에 `/core/me/` 성공을 확인한다.
- build target 안의 Safari는 `color-mix()` 미지원만으로 로그인 전 차단하지 않는다.
  Safari 14~16.1은 정적 학생 surface/tint fallback으로 로그인, 학생 shell, 새로고침과
  cold load를 유지하며, 로그아웃·학생 경로는 교직원 출근 chunk를 요청하지 않는다.
- access·refresh 토큰은 `activeGeneration` pointer와 generation별 단일 envelope로
  관리한다. login은 새 generation envelope를 먼저 쓴 뒤 pointer를 한 번 게시하고,
  refresh·logout·expiry는 자신이 시작한 generation만 변경하거나 제거한다. Web Lock
  미지원 환경에서도 오래된 A 요청이 새 B generation을 덮거나 지울 수 없다.
  pointer 게시 뒤 Safari가 검증 읽기만 막으면 pointer와 candidate envelope의
  self-consistency를 보존한 채 publication-unknown 저장 오류를 표시한다. 저장소
  getter/getItem/setItem/removeItem 오류는 아이디·비밀번호 오류와 구분되는 Safari
  개인정보 보호 설정 안내로 전달하며, logout 제거 실패는 성공 redirect하지 않는다.
- 현재 비밀번호, 4자 이상의 새 비밀번호, 새 비밀번호 확인을 모두 검사한다.
- 현재 비밀번호와 같은 값, 확인값 불일치, 중복 제출은 요청 전에 차단한다.
- 서버의 현재 비밀번호 불일치와 알림톡 전송 실패 문구를 화면에 표시한다.
- 알림톡 전송 실패로 서버가 변경을 롤백하면 현재 화면과 세션을 유지해 다시
  시도할 수 있게 한다.
- 공개 아이디/비밀번호 찾기의 200 응답은 실제 계정 존재나 발송 성공을 뜻하지
  않는 접수 응답이다. 계정 미일치·다건 일치·예약 실패도 같은 문구를 표시해
  사용자 존재 여부를 노출하지 않는다. 네트워크 실패나 공개 계약 밖 5xx는 기존
  오류 상태와 재시도 동작을 유지한다.
- 성공 시 서버가 `token_version`을 올리므로 이전 토큰으로 사용자 정보를 다시
  조회하지 않고 즉시 로컬 토큰을 제거한다.
- access 401에서 refresh가 실패하면 토큰을 한 번만 정리하고 `/login`으로 이동한다.
  현재 pathname/query/hash는 `session_return_path`에 보관해 재로그인 성공 후
  원래 화면으로 복귀하며, 로그인 화면은 `session_expired` 안내를 표시한다.
  localhost·프리뷰처럼 host만으로 테넌트를 확정할 수 없는 환경은 만료 처리 직전의
  정확한 테넌트 코드를 보존해 `/login/{tenantCode}`로 이동한다. 토큰 정리 때문에
  개발용 기본 테넌트로 바뀌거나 `tenant-required` 오류 화면에 고립되면 안 된다.
- 수동 로그아웃은 access·refresh와 현재 인증 generation envelope를 제거한다. 다만
  계정 전환 경쟁에서 새 세션을 지우지 않도록 shared active-generation pointer는 보존한다.
  현재 테넌트 코드는
  비민감 라우팅 컨텍스트로 보존한다. 따라서 학생·학부모가 `/` 공개 화면으로 이동한
  직후의 `/core/program/`을 포함한 API 요청도 같은 `X-Tenant-Code`를 유지하며,
  localhost에서도 다른 학원이나 `tenant-required` 화면으로 이탈하지 않는다.
  임시 preview host는 stale session 값으로 다른 학원을 선택하지 않도록 이 보존값을
  API tenant 근거로 사용하지 않고 `/login/{tenantCode}` 또는 명시적 build env만 허용한다.
- refresh가 200을 반환했더라도 재시도한 원 요청이 다시 401이면 stale 세션으로
  간주한다. 회전된 토큰을 남기거나 요청마다 refresh를 반복하지 않고 같은 세션
  종료 경계로 닫는다.
- 여러 요청이 동시에 401이 되어도 최초 종료만 토큰과 세션 메타데이터를
  변경한다. 후속 실패와 `AuthContext.clearAuth()`는 이미 저장한 만료 표시와
  복귀 경로를 지우지 않는다.
- 선제 갱신과 401 후행 갱신은 한 탭에서 같은 single-flight promise를 사용한다.
  이미 회전이 끝난 뒤 이전 access로 보낸 요청의 401이 늦게 도착하면, 제출 당시와
  현재 generation·tenant가 정확히 같고 현재 access가 유효할 때만 그 토큰으로 한 번
  재요청한다. 새 refresh를 다시 회전하지 않는다. generation이 기록되지 않은 요청은
  이 재사용 경로에 들어가지 않으며, tenant가 바뀌었으면 refresh·재요청 없이 취소한다.
  재요청에도 원래 tenant 경계를 고정한다. 현재 토큰 자체가 거절됐거나 만료/잘못된
  토큰이면 기존 refresh 경로를 유지하고, `_retry` 요청의 401은 기존 단일 세션 종료로
  처리한다. 계정 전환·로그아웃·저장 실패 경계와 다른 탭의 토큰 회전 잠금은 유지한다.
  같은 origin의 여러 탭은 Web Lock으로 refresh token 회전을 직렬화하고, 먼저
  회전한 탭의 새 access/refresh를 재사용한다. 오래된 refresh의 중복 제출 실패가
  다른 탭의 정상 회전 토큰을 지우면 안 된다. Web Lock 미지원 브라우저에서도
  저장 토큰이 이미 바뀌었다면 새 토큰 쌍은 보존하되, 오래된 세대에서 시작한 요청을
  새 세션의 access token으로 전송하지 않고 취소한다.
- 인증 요청은 제출 당시 session generation을 기록한다. A 계정의 지연된 200,
  401, 403, 404, network/timeout이 도착하기 전에 B 계정 로그인이 게시됐다면 모든
  응답은 consumer·query cache에 들어가기 전에 취소한다. 회전 토큰은 generation과
  제출 refresh가 모두 현재값과 정확히 같을 때만 같은 generation envelope에 게시한다.
  다른 탭은 active envelope 제거를 logout/password/session-expiry로 감지해 user/query를
  즉시 폐기하되, inactive generation의 늦은 삭제와 정상 same-account rotation은 무시한다.
- dev impersonation은 원래 token pair를 공용 backup envelope에 보존하고, 시작과 복귀
  모두 fresh generation으로 게시한다. 복귀 뒤 impersonation 이전 generation의 지연
  응답이나 replay는 다시 유효해지지 않는다.
- 새로고침·로그아웃 이동으로 `pagehide`가 발생하면 일반 API 요청은 토큰 갱신 대기
  이후에도 전송 전에 취소한다. BFCache의 `pageshow` 이후 새 요청은 허용하지만,
  떠난 문서 세대에서 대기하던 요청은 되살리지 않는다. 이 취소로 인증 정보를 지우지
  않으며, 명시적으로 검증된 영상 재생 종료 keepalive와 빈 점수 초안 해제는 유지한다.
  `e2e/shared/api-document-exit.mock.spec.ts`가 Chromium·WebKit에서 이 경계를 검증한다.
- `must_change_password=true`는 owner·student·parent의 권장 UI 상태일 뿐이다.
  프론트는 허용된 원래 화면을 먼저 렌더링하고 모달에
  `위험을 이해했고 나중에` 선택을 제공한다. 직원 역할에는 이 모달을 표시하지
  않으며, 백엔드도 이 claim으로 일반 API를 403 차단하지 않는다.
- `위험을 이해했고 나중에` 선택은 현재 tenant·user·인증 generation에만 귀속한다.
  같은 인증 세션의 경로 이동과 새로고침에서는 다시 업무를 막지 않지만, 로그아웃 뒤
  새 로그인, 다른 사용자 또는 다른 tenant에서는 변경 권장을 다시 표시한다.

## 검증

화면의 버튼 존재만 확인하지 않고 실제 method·path·body, 성공 후 토큰 제거,
refresh 후 재요청 401의 단일 세션 종료와 복귀 경로 보존을 검증한다.
`scripts/tests/api-auth-refresh.test.mjs`는 기존 실제 Axios 소스 harness에서 두 원 요청,
첫 refresh 완료, 늦은 이전-token 401, 재요청 응답 순서를 barrier로 제어한다. 재요청
성공/401, 계정·tenant 전환, 로그아웃, untracked 요청, 만료/잘못된 현재 토큰과 선제
refresh를 확인한다. 기존 `guard:test-coverage`가 이 회귀를 실행한다. 브라우저의 같은
계정 두 page 케이스도 응답 barrier로 늦은 401을 강제하며 refresh 정확히 1회, 두 화면의
로그인 이동, envelope 제거·만료 안내·복귀 경로 assertion을 유지한다. 임의 sleep이나
실패 재시도로 순서를 맞추지 않는다.

```powershell
pnpm exec playwright test e2e/auth/account-password-flows.mock.spec.ts e2e/auth/account-recovery-modal.spec.ts e2e/auth/signup-tenant-policy.mock.spec.ts e2e/admin/staff-operations-contract.mock.spec.ts --project=chromium --reporter=list
pnpm exec playwright test e2e/auth/iphone-safari-login.mock.spec.ts e2e/auth/safari-browser-support.mock.spec.ts --config=playwright.pr-gate.config.ts --project=pr-route-mocks --project=pr-iphone-webkit --no-deps --reporter=list
pnpm exec playwright test e2e/auth/godmin-login-visual.mock.spec.ts --project=chromium --reporter=list
pnpm exec playwright test e2e/student/student-content-resilience.mock.spec.ts --project=chromium --grep "학부모 내 비밀번호"
pnpm exec playwright test e2e/admin/student-detail-entrypoints.mock.spec.ts --project=chromium --reporter=list
pnpm typecheck
pnpm guard:legacy-api
pnpm build
```

### persistent-development iPhone 로그인 UAT

backend의 `setup_ymath_realuse_scenario --login-uat` 마지막 JSON에서
`login_manifest`를 별도 artifact로 저장한다. artifact에는 합성 role·username·역할
landing만 있고 비밀번호나 토큰은 없어야 한다. exact frontend checkout을 SSM
loopback API에 연결한 뒤 같은 일회성 비밀번호를 환경 변수로만 전달한다.

```powershell
$env:E2E_LOGIN_UAT_FRONTEND_SHA = (git rev-parse HEAD)
$env:E2E_LOGIN_UAT_BACKEND_SHA = (git -C C:\academy\backend rev-parse HEAD)
$env:E2E_LOGIN_UAT_BACKEND_ROOT = "C:\academy\backend"
$env:E2E_LOGIN_UAT_API_DIGEST = "<candidate-sha256>"
$env:E2E_LOGIN_UAT_AWS_PROFILE = "<approved-operator-profile>"
$env:E2E_LOGIN_UAT_PASSWORD_PARAMETER = "/academy/.../development/..."
$env:E2E_ALLOW_PRODUCTION_WRITES = "0"
pnpm test:e2e:iphone-safari-uat
```

runner는 두 URL이 loopback이고 tenant가 `qa-ymath-realuse-*`, 계정이
student·parent·staff 각 10명일 때만 Chromium·WebKit 390px에서 30계정 전부의
로그인 → `/core/me/` 역할 landing → UI 로그아웃과 access·refresh 제거를 확인한다.
staff 로그아웃은 관리자 헤더의 프로필 메뉴가 아니라 `/workspace/mobile`의
`선생님 메뉴` 드로어에서 실행해 실제 강사 모바일 화면 계약을 검증한다.
조교 출근 선택창이 표시되면 `출근하지 않고 로그인`으로 근무시간을 만들지 않은 채
로그인 완료 상태를 확인한 뒤 같은 드로어에서 로그아웃하고 `/login` 도착을 확인한다.
학생·학부모의 학생 앱 로그아웃은 `/` 도착을 확인한다.
검수 대상 exact SHA의 untracked 포함 깨끗한 checkout만 허용한다. exact SHA에 추적된
`.env.development`·`.env.production`은 허용하지만, Git에 추적되지 않은 `.env*` 로컬
override가 하나라도 남아 있으면 runner가 실패 폐쇄한다. runner가 exact
persistent-development instance id·backend SHA·candidate digest와
`apps.api.config.settings.development`, `academy_api_development`,
`academy_api_development_app`, `academy-development-artifacts`,
`/academy/api/development/env`, `/academy/r2/development/credentials`를 정확 일치로
검증한다. prefix 일치는 허용하지 않으며 SSM parameter의 비밀값은 출력하지 않는다.
`127.0.0.1:18000`이 이미 점유돼 있으면 시작 전에 실패한다. `/healthz`와 `/health`의
HTTP 200 응답과 Windows TCP 바인딩 소유권이 모두 확인될 때만 tunnel을 사용한다.
소유권은 정확한 loopback 주소·포트, 원격 주소 `0.0.0.0`·원격 포트 `0`인 바인딩의
유일한 PID가 새로 띄운 AWS SSM process tree에 속하는지 검사한다. 일부 Windows에서
활성 listener 상태를 `0`/unknown으로 보고하므로 `Listen` 상태명만으로 판정하지 않는다.
일반 클라이언트 연결, 다른 프로세스의 바인딩, 누락·복수 소유자는 통과할 수 없다.
Windows 회귀는 실제 자식 listener의 소유권·종료 후 포트 해제와 다른 프로세스 및
종료된 포트의 거부를 검증한다.
종료 시 Windows process tree 전체를 강제 종료하고 부모 exit를 기다린 뒤 18000 포트가
다시 bind 가능한지 읽어야 한다. API URL과 Vite
proxy를 동일하게 고정하며 `reuseExistingServer=false`인 전용 5174 서버를 소유한다. trace·video·screenshot은
항상 끄고 임시 결과와 표준출력에 일회성 비밀번호가 섞였는지도 검사한다. 필수 환경이
하나라도 없으면 skip이 아니라 nonzero로 종료한다.
Windows runner는 `pnpm.cmd` shim을 직접 spawn하지 않고 `ComSpec`을 통해 Playwright를
시작하며, child-process 시작 오류를 테스트 실패와 구분되는 명시 오류로 반환한다.
합성 로그인 manifest는 Playwright가 실행 시작 시 정리하는 결과 디렉터리의 부모에
별도 보관해 Chromium·WebKit 모두 같은 검증 입력을 읽도록 한다.
실제 실행은 backend/frontend PR 병합과 persistent-development 후보 배포 뒤에만
허용한다. tenant code는 setup 전에 runner가 고정한다. runtime preflight가 실패하면
destructive cleanup을 실행하지 않는다. preflight 성공 뒤 setup SSM dispatch 직전에
cleanup 의무를 활성화하고, 그 뒤 SSM timeout·manifest 누락/손상·Playwright 실패를
포함한 모든 종료 경로에서 backend의
`scripts/v1/destroy-ymath-login-uat-development.ps1`을 같은 instance id로 실행해
`remaining.tenants=0`, `remaining.users=0`을 읽기 전에는 성공으로 기록하지 않는다.
운영 hostname·운영 API·실사용 계정에는 실행하지 않는다.

학생·학부모 권한 경계는 [STUDENT-PARENT-APP-CONTRACT.md](STUDENT-PARENT-APP-CONTRACT.md),
공용 계정복구의 서버 상태 전이는
`backend/docs/domain/account-recovery.md`를 함께 따른다.

## 학생·학부모 초기 비밀번호 (2026-10-02)

설정·저장·서버 우선순위의 정본은 backend [계정 초기 비밀번호 SSOT](../../backend/docs/ssot/account-initial-password-policy.md)다.
관리자 웹의 일반 학생 관리 홈은 검색과 학생 추가를 먼저 보여 준다. 목록 위에 있던
설정 상자를 없애고, 제목 옆 **? → 학생 · 학부모 초기 비밀번호 설정**을 누르면
**학원 정보**(`/workspace/settings/organization#initial-password`)에서 해당 항목을
단독으로 펼쳐 초점을 옮긴다. 다른 설정이 늦게 나타나도 편집 위치가 바뀌지 않으며
**학생 관리로 돌아가기**로 명단을 다시 연다. 목록이나 도움말을 열 때는 비밀번호 설정을 조회하지 않는다.
학원 정보에 직접 들어가면 종전처럼 접혀 있다. 별도 재원생 명부의 **명단 설정**,
기존 저장값과 학원별 접근 권한은 유지한다. 데이터 이전은 없다.
설정 조회 실패 시 **설정 다시 불러오기**로 재시도한다. 방식이나 입력값을 바꾸면
이전 저장 결과와 오류 문구를 지우고 다시 저장할 때 현재 값으로 검증한다.
PC와 390px에서 `student-create-readback.mock.spec.ts`로 도움말 위치와 입력 오류 복구,
격리 개발의 `student-parent-registration-realuse.spec.ts`로 저장·새로고침·등록 확인을 검증한다.

학원 설정에서 학생·학부모 기본값을 각각 직접 입력 / 본인 전화번호 뒤 4자리 / 랜덤 번호 중 저장한다.
미설정은 그대로 표시한다. UI는 바꾼 역할만 PATCH하여 다른 역할·학원의 설정을 덮지 않으며
저장 중 상태, 오류 후 입력 보존, 재시도와 저장 결과를 제공한다.

관리자·강사의 등록 버튼은 최종 확인창을 연다. 학생·학부모 방식은 자동 체크되지 않으며
각각 선택해야 등록한다. 저장된 기본 방식은 참고값으로 보여 준다. 직접 입력은 보기/숨기기와
고정 역할 라벨을 제공하고 4자 이상의 원문을 보낸다. 전화번호는 각자의 본인 번호가 있는 경우에만
선택할 수 있다. 번호가 없거나 학생이 학부모 번호를 공유하면 직접 입력 또는 랜덤 번호를
선택하도록 안내한다. 랜덤 번호는 서버가 선택한 역할에 생성한다. 선택 누락·취소는 요청을 보내지 않는다.

관리자 화면의 학생 추가 → 1명만 등록에서 학생 번호가 학부모 번호와 같으면 최종 확인에
학생 연락처가 없다고 표시한다. `POST /students/`에 `no_phone: true`와 학부모 연락처만
보내며 학생 `phone`은 생략한다. 별도 로그인 ID가 있으면 우선하고, 없으면 학생 본인 번호를
`ps_number`에 사용한다. 둘 다 없으면 키를 생략하고 서버가 부여한 ID를 결과에 표시한다.
로그인 화면과 같은 기준으로 010 휴대폰 형식의 ID에서만 구분자를 제거한다.
일반 ID의 점·하이픈은 유지한다. 학부모 번호를 ID로 직접 입력하거나 중복 ID를 지정하면
서버 오류를 등록창에 남겨 수정할 수 있다. 예상 ID와 실제 저장 ID가 다르면 두 값을
경고창에서 확인한 뒤 학생 화면을 검수할 수 있다. 기존 계정은 변경하지 않는다.

`student-import-review.mock.spec.ts`에서 PC·390px의 검토표, 요청과 저장 결과, 실제 불일치
경고를 확인한다. 격리 개발의 `student-parent-registration-realuse.spec.ts`에서 공유 번호의
자동 ID 및 하이픈 입력 ID를 저장하고 새로고침 뒤 학생·학부모 계정으로 인증을 확인한다.
서버 정책은 [학생 생성 계약](../../backend/docs/domain/student-creation.md)을 따른다.

Excel 등록도 전원 본인 번호가 있을 때만 전화번호 방식을 선택할 수 있고 학생·학부모 방식을
동시에 전송한다. 오류 행은 작업 결과에서 원인과 복구 방법을 제공한다. 가입 신청자는 학생
비밀번호를 이미 정했으므로 이를 유지하고 신규 학부모 방식만 마지막 확인에서 선택한다.

학생 관리 → 학생 추가 → 엑셀 업로드는 파일 선택 직후 정상 인원과 입력 확인 인원을
구분한다. 표지 뒤 명단과 영문 헤더도 서버와 같은 시트 선택 규칙으로 읽는다.
목록에서 내보낸 `1학년`·`남자/여자`, 전각 학년과 male/female도 저장용 정수·M/F로
읽는다. 초등 1~6·중고등 1~3 밖의 학년이나 모르는 성별은 정상 인원에서 제외하고
실제 행 번호와 수정 사유를 표시한다. 학교명에 따른 유형 우선순위도 서버와 맞춘다.
학원별 허용 학교급·계정 중복·맞춤 컬럼의 최종 검증은 서버가 소유한다.
기존 학생만 매칭하는 강의·차시 수강등록에서는 저장하지 않는 학년·성별 오류로
정상 매칭을 막지 않는다.
공유 파일 선택 영역은 Enter/Space로 열리고, 파일 변경 버튼으로 같은 파일을 다시
선택할 수 있다. 읽는 동안 진행 상태를 표시하고 영역과 숨겨진 입력을 함께 비활성화하며, 숨겨진 입력은
탭 이동·스크린리더의 중복 진입 대상에서 제외한다. 선택 후에는 파일 변경 버튼이
키보드 진입점이며 선택 영역 전체를 중첩 버튼으로 표시하지 않는다.
`Guardian Name`·`학부모성명`을 학생 이름으로 사용하지 않는다. 동률 명단이 여러 개이고
활성 시트가 표지이면 등록할 명단을 Excel에서 활성화한 뒤 다시 업로드하도록 안내한다.
학부모 번호 누락을 학생 번호로 대신 채우거나, 잘못된 학생 번호를 번호 없음으로
바꾸지 않는다. 정상 행만 먼저 등록할 수 있으며 원본 파일을 서버에 전송하여 최종 행별
검증·결과를 작업박스에서 확인한다. 오류만 있는 파일은 수정 후 다시 선택한다.
오류 목록에는 빈 행을 포함한 실제 Excel 행 번호와 수정 사유가 표시되며 390px에서도
목록 안 스크롤과 고정 등록 버튼을 사용할 수 있다. 경고 요약은 확인 카드 상단과 최종
확인창에 함께 표시한다. 새 파일 읽기 실패 시 이전 파일과 확인 결과는 비워 오등록을 막는다.
창 닫기·다시 열기·선택 해제 이후에는 앞선 파일 읽기의 성공·실패·로딩 종료를 반영하지
않는다. 이전 비동기 결과가 현재 파일이나 진행 상태를 덮지 않아야 한다.
숫자 셀의 `10XXXXXXXX`는 앞의 0을 복구하고 학생·학부모 번호가 같으면 학생 번호 없음으로
처리하여 전화번호 기반 비밀번호 선택을 제한한다. 학교유형은 서버에도 전달된 원본 열에서
읽는다. 기존 학생·학부모 계정의 비밀번호·형제 연결은 재업로드로 바꾸지 않는다.
백엔드 정책: [학생 생성 계약](https://github.com/guswls3028-art/academy-backend/blob/main/docs/domain/student-creation.md).
검증: `student-detail-entrypoints.mock.spec.ts`의 1366/390px 파일 선택·오류·교체 복구,
`student-parent-account-realuse.spec.ts`의 격리 개발 Excel 업로드 → worker 완료 → 수정 재업로드
→ 명부 재조회 → 학생 로그인·기존 학부모 로그인/자녀 연결 → exact QA 정리.

학생·학부모 선택은 승인 대기 중에도 보존한다. 직원의 승인 확인창은 이미 선택한 역할을
다시 고르게 하지 않으며, 과거 신청처럼 학부모 선택이 없는 경우만 신규 방식을 요구한다.
선택된 신청과 과거 신청의 혼합 일괄 승인에서도 선택된 값을 덮지 않는다.
학생 복원은 학생 자격 증명을 보존하며 필요한 신규·누락 학부모 방식을 선택한다.
사진 도우미는 최종 확인에서 신규·누락 역할만 선택하며 사진에서 비밀번호를 추측하지 않는다.

기존 학부모 계정의 비밀번호는 새 자녀 연결로 초기화하지 않는다. 첫 수강 확정 후 알림톡에는
실제 로그인 가능한 아이디·비밀번호가 들어가고 링크는 해당 학원 primary domain을 사용한다.
정책 저장·일반 학생 조회·알림 이력에는 생성/복구 비밀번호를 넣지 않는다. 종전 전역 전화번호
기본값과 번호 부재 시 랜덤 대체는 사용자가 선택하지 않은 방식을 적용하므로 제거했다.

검증은 관리자/강사 1366·390px에서 미선택 요청0, 취소/복귀, 3방식, 직접 입력 보기·원문,
설정 저장 후 다시 열기와 역할별 부분 PATCH, 실제 요청값·등록 결과·backend JWT 로그인을 확인한다.
공용 채널·템플릿의 승인 절차는 [메시징 정책](../../backend/docs/ssot/messaging-policy.md)을 따른다.

격리 개발의 공개 가입 실사용 검증은 관리자 승인(201)과 자동 승인(200)을 각각 실행한다. 자동 승인은 즉시 로그인 가능한 완료 문구와 학생·학부모의 실제 로그인, 프로필 reload, 최초 선택 암호의 후보 내부 검증까지 완료해야 한다. 신청 설정은 원래 값으로 복원하며 QA 가족과 불변 신청 이력은 소유된 개발 cleanup에서 정리한다.
