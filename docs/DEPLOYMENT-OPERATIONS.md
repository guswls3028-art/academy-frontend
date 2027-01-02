# 프론트엔드 배포·E2E 운영 계약

**상태:** 현재 실행 계약. 최초 자동 release QA 전환 조건과 확인 이력은 아래 3.1.
**정본:** `.github/workflows/quality-gate.yml`, `.github/workflows/e2e.yml`,
`package.json`, `scripts/guard-e2e-safety.mjs`

## 배포 시점

호환 가능한 패치는 release owner가 기존 게이트를 통과한 exact 후보를 신속히
반영하며 새벽 04시 고정 대기를 요구하지 않는다. 시간 정책의 정본은
[backend 배포 시점과 사용자 연속성](https://github.com/guswls3028-art/academy-backend/blob/main/docs/operations/deployment-modes.md)이다.
이미 열린 앱과 구·신 API/DB의 호환, 활성 영상·입력·업로드의 강제 새로고침 없는
연속성, development-canary/cleanup zero와 승인·rollback 증거를 확인한다.
현재 후보에서 IAM/SSM 격리 검증이 실패하면 해당 원인을 해결한 뒤 진행한다.
과거 시간 약속이나 자동화 재개 시간만으로 새 배포를 지연하지 않는다.

## 1. 배포 순서

공개 공급자 전송 문제의 별도 진단은
`.github/workflows/public-video-provider-diagnostic.yml`가 소유한다. 동일 저장소 PR에
`public-video-provider-diagnostic` 라벨을 명시적으로 추가하거나 해당 workflow를 수동 실행할 때만
정확한 source SHA로 실행한다. 일반 PR/배포 workflow와 필수 check는 변경하지 않는다.
진단은 같은 GitHub runner에서 기존 relay와 별도 검증된 native response controller를 각각
새 익명 context로 한 번만 비교한다. 기존 공개 영상 ID와 localhost origin, iframe 권한,
실사용 spec의 Play → 시간 증가 → Pause 관측 함수를 두 전송 방식에서 그대로 실행한다.
영상 노드가 준비되는 동안에는 빈 목록을 허용하며 일시정지도 같은 영상 ID, 미디어 시간,
상태 코드 2까지 대조한다. 컨트롤러의 초기/OOPIF arming,
frame 신뢰·이탈, 모든 redirect의 원래 제한, deadline, close/drain을 닫힌 fixture로 먼저
검증해야 하며, 준비되지 않은 native 경로 또는 기존 relay만의 단순 재시도는 실행하지 않는다.
`scripts/tests/public-video-native-diagnostic.test.mjs`는 실제 Chromium으로 닫힌 응답·프레임
20건, 종료·설정 실패 6건, 실제 release guard와 정확한 메모리 adapter의 합성
6건, 승인된 열린 body와 아직 응답 헤더를 기다리는 종료 3건, 명시적 요청 취소와
모호하거나 이미 허용된 요청의 실패 경계 4건을 확인한다.
release guard의 `Request` 원본 body 캡처는 앱 origin에만 적용한다. 공급자 iframe의
`Request.clone()`은 원래 생성자 판정과 body·header·credentials·keepalive 의미를 유지하며,
실제 Chromium의 폐쇄 합성 검사로 확인한다. 앱의 pagehide body 보존과 기존 요청 admission,
인증 정보·redirect 제한은 그대로 요구한다. 이 호환성 보강만으로 bot-check 해소를 주장하지 않는다.
합성 검사는 임시 자체 서명 TLS와 loopback만 연결하는 닫힌 proxy에서
실제 HTTPS 분류를 유지하며 외부 공급자에 연결하지 않는다. 두 비교 context의 작업 제한은
각 30초이며 각 정리 단계에는 별도의 최대 5초 제한이 있다. guard/native drain과
독립 close를 단계별로 병행하고, 한쪽 정리가 멈추거나 실패해도 나머지를 수행한다.
승인된 응답의 열린 body만 실제 context 종료로 취소하며 미결 응답 헤더와 redirect 검증은
끝까지 기다린다. 종료 실패나 지연 중 위반은
정리 재시도 후에도 실패로 남고, 실제 context 종료와 모든 대기 작업의 소멸을 확인한다.
종료 중 예상된 취소는 실제 `route.abort` 성공·유일한 요청 신원·검증된 frame이 모두
일치할 때만 구분한다. Network 이벤트의 도착 순서만으로 실패를 면제하지 않는다.

진단 fixture의 영상 등록은 메모리에만 고정하며 실제 QA API 등록을 증명하지 않는다.
운영/QA API·DB·SSM·계정·supplied cookies·UA/IP 변경·공급자 재시도를 사용하지 않는다.
일반 release guard 파일과 실제 공급자 응답은 수정하지 않고, native 실험의 전송 부분만
해당 진단 모듈의 메모리에서 바꾼다. evidence는 source/술어/경계 hash, 단계, 제한된 재생
상태와 controller/cleanup 결과만 담고 원문 header·cookie·오류·응답 본문은 남기지 않는다.
결과는 항상 `diagnosticOnly:true`, `promotable:false`이며 원인 구분을 위한 보충 증거다.
정상 재생이 관측돼도 아래 동일 산출물 47건 전체 성공과 cleanup0, production 승인 및
운영 확인을 대신하지 않는다. 실패 결과를 성공으로 바꾸거나 bot challenge를 자동 해제하지 않는다.

필수 WebKit 게이트에는 `pr-modal-webkit`의 `@dialog-journey` 20건도 포함한다.
학생 취소·이미지 확대, 교사 등록·편집, 관리자 달력의 키보드·포커스·짧은 화면
회귀를 검사한다. 기존 iPhone·숙제 WebKit 프로젝트와 동일한 폐쇄 proxy 및
service worker 차단을 사용하며, 전체 성공을 PR 집계 게이트가 요구한다.

필수 품질 CI는 모든 PR/main push에서 유지한다. `scripts/release-required.mjs`는
정확한 변경 목록이 루트 `AGENTS.md`, `readme.md` 또는 `README.md`, `docs/`의 Markdown이나
`.agents/skills/<name>/SKILL.md`만 포함할 때 preview·개발 실사용·운영 배포를
생략한다. 실행 코드, 테스트, 정책 JSON, 설정과 workflow는 항상 배포 검증 대상이다.
비교 revision을 읽지 못하거나 변경 목록이 비어 있으면 전체 배포 경로를 유지한다.
실패 뒤 재개는 현재 main의 `Frontend Quality Gate`를 `workflow_dispatch`로 실행한다.
이 명시적 재실행은 문서 분류와 관계없이 전체 동일 산출물 검증·승인·rollback을
다시 거치며, 이전 run의 실패나 건너뜀을 성공으로 취급하지 않는다.

1. PR에서 Hangul companion, typecheck, API/E2E safety guard, 전체 저장소 strict
   lint, route/PWA contract, 개발 real-use suite의 `--list` 수집, build를 통과한다.
   수집 단계는 잘못된 import/config를 후보 배포 전에 발견하기 위한 것으로,
   아래 실제 실행·cleanup 검증을 대체하지 않는다. PR E2E 경로에는 `src`뿐 아니라
   `public`·`functions`, lockfile, 개발 real-use config/runner도 포함한다.
2. 같은 build artifact를 `preview` GitHub Environment와
   `CLOUDFLARE_PREVIEW_API_TOKEN`으로 Cloudflare Pages preview에 direct
   upload한다. preview revision, Functions bundle, 핵심 route와 lazy asset을
   검증한다. 학원에 연결되지 않은 preview 호스트에서 같은 출처의 가짜 토큰으로
   `POST /__app-session`을 호출해 403과 앱 쿠키 미발급을 확인한다. 503이면
   Pages의 요청 옵션과 학원 조회를 점검한 뒤 새 후보를 검증한다. 학원·본인·게시
   권한 조회는 `redirect: "manual"`로 다른 주소를 따라가지 않고 3xx를 거부한다.
3. 배포 대상 `main` push 또는 main의 수동 재실행에서는 동일 `deploy-bundle`로 `scripts/run-development-release-canary.mjs`와
   `e2e/suites.mjs`에 등록된 개발 real-use 전체 및 exact tenant/user
   cleanup0을 `development-canary` job에서 먼저 통과한다. 이 job의 success 없이는
   `deploy`가 시작되지 않는다. main 실행은 후속 push로 취소하지 않아 cleanup을 보존한다.
   파일별 필수 개수는 같은 파일의 `developmentRealUseCases`가 소유하며,
   Playwright 대상·실행 결과 검증·진행 기록 allowlist가 이를 함께 사용한다.
   현재 27개 파일·47건(조교의 수업 알림과 학부모 열람 포함)이며 앱 업무 흐름, 재시도 금지와 수업 영상 재생 시간은 유지한다.
   PPT 두 건은 잘못된 원본 거부 뒤 단일·직접 자르기와 일괄 생성·재조회를 검증한다.
   일괄 다운로드는 해당 인증 세션의 업로드 토큰 두 개와 순서, 접수된 작업 및 항목 경로,
   합성 파일명, 개발 학원의 R2 서명과 파일 형식이 일치할 때만 허용한다.
   두 PPT와 ZIP 내부 파일을 대조하고 격리 학원의 작업과 저장소를 정리한다.
   강의 차시 범위 오답노트는 실제 시험·과제 PDF 분리와 승인 뒤 두 학생의 번호를 입력하고, 새로고침 후 내려받은 ZIP에서 두 PDF의 학생명과 정답을 대조한다. 전체 검증이 중단되면 정확한 QA 학원의 Inspect가 문항 색인·출력 작업 완료를 확인하고, Cleanup이 소유권과 작업 종료를 다시 검사한다.
   교사·학부모 시나리오의 fixture 정리 결과는 `teacher-score-fixture-cleanup.json`으로
   따로 보존한다. 고정 작업명·소유 대상 ID·HTTP 상태·보관 여부와 가족 정리 단계별
   요청/응답 여부·학생 순번·삭제 수·저장소 정리 대기/실패 수만 기록하고 원문 응답·
   인증정보·개인정보·전체 trace/report는 업로드하지 않는다. 이 자료는 fixture 실패를
   진단하기 위한 것이며 별도 tenant/user/runtime cleanup0이나 47건 성공을 대신하지 않는다.
   공개 YouTube의 정확한 봇 확인 응답은 아래 `publicVideoAvailability` 계약에 따라
   외부 가용성 결과로 따로 기록한다. 해당 관측만으로 다른 기능의 배포를 막지 않는다.
   기본 실행은 첫 실패 후 `maxFailures=1`로 나머지 시나리오를 중단하고 exact cleanup을 수행한다.
   이때 건너뛴 테스트도 성공 증거로 인정하지 않으며, 운영 승격에는 여전히 47건 모두의
   통과와 cleanup0이 필요하다. 이미 실패한 실행이 장시간 영상 검증까지 계속되는 비용을 줄인다.
   남은 흐름의 증거 수집이 별도로 승인된 경우에만 `workflow_dispatch`의
   `diagnostic_full_suite` 입력(기본값 false)을 true로 지정할 수 있다. 이때만
   `ACADEMY_RELEASE_DIAGNOSTIC_FULL_SUITE=1`과 `maxFailures=0`으로 47건을 계속 수집한다.
   잘못된 플래그나 수동 dispatch 외의 opt-in은 최초 null-safe evidence를 남긴 뒤
   AWS/QA 전에 `preflight_failed`로 종료한다. 진단 실행은 `diagnosticOnly:true`를 기록하고,
   실제 통과·실패·미실행 수와 cleanup 결과를 보존하되 모두 통과해도 최종 `passed:false`,
   non-promotable failure와 비영 종료 코드를 강제한다. 배포 workflow도 진단 실행의 승격을 차단한다.
   재시도 0·strict 경계·105분 suite/130분 job·cleanup 기준을 적용한다. 이전 실행의
   cleanup 완료를 확인한 뒤 단일 QA 소유자가 직렬 실행하며, 수집 결과는 보충 증거로만 쓴다.
   YouTube bot challenge를 우회하거나 해소하는 모드가 아니며, 운영 승격에는 정상 모드의
   동일 산출물 47건 통과와 cleanup0이 계속 필요하다.
   수동 진단의 `diagnostic_scope` 기본값은 `full-suite`이며 기존 47건을 실행한다.
   `excel-learning-homework`는 진단 플래그를 켠 수동 실행에서만 허용하며,
   기존 평가·과제·학습 실사용 spec 3개만 실행한다. 선택 범위와 고정 spec 목록은
   최초 evidence부터 기록하고, 알 수 없거나 빈 범위 및 진단 플래그 없는 선택은
   AWS/QA 전에 거부한다. 세 건이 모두 성공해도 진단은 실패 종료하며 운영 승격의
   47건 조건을 대신하지 않는다. workflow도 수동 범위가 `full-suite`가 아니면
   진단 플래그 값이나 QA 결과와 무관하게 production을 차단한다.
   학습의 교사/출결 단계와 과제의 피드백/기준/최종 미리보기 단계는 실패 시
   정해진 단계·화면 폭·오류 분류만 남긴다. 과제 기준은 테스트의 95/90 값만 허용하며,
   각 결과의 기록은 최대 3개로 제한한다. 원본 오류 메시지·이름·식별자·URL은 저장하지 않는다.
   정리 과정의 추가 실패가 앞선 원인을 가리지 않도록 원인 기록을 먼저 남기며,
   기존 정리 검증과 실패 판정은 그대로 유지한다.
   동일 산출물 서버는 가이드 JPEG·MP4·VTT를 각각 `image/jpeg`, `video/mp4`,
   `text/vtt`로 제공한다. 일반 강사의 첫 접속 안내 확인 뒤 사진·영상·자막을
   검증하는 흐름은 [프로그램 내 사용 가이드](IN-APP-GUIDE.md)를 따른다.
   홈페이지 영상은 두 지정 게시자의 링크 등록·초안 reload·대표 공개·익명 조회·
   다른 게시자 수정·비공개를 동일 산출물의 격리 tenant에서 확인한다.
   직원 급여 흐름은 계정·출퇴근·일괄 시급·날짜 정정·환급·월마감·퇴사 이력을
   격리 QA 테넌트에서 검증한다. 금액과 권한 계약은 [직원 출퇴근·급여 화면](STAFF-CLOCK-IN.md)을 따른다.
   알림톡 시나리오는 desktop·390px에서 합성 학생 퇴원 → 승인 봉투 미리보기 →
   접수 → 같은 토큰 재확인 → 전용 개발 mock worker 기록·reload를 검증한다.
   실제 공급자 호출은 0이며, 문구·설정·합성 가족과 최종 tenant/user를 정리한다.
   수납 시나리오는 격리 학생의 납기 경과 청구를 UI로 생성해 즉시 연체 상태,
   대시보드·390px reload 반영과 생성한 학생·청구·비목의 정리를 확인한다.

   공개 비밀번호 찾기와 가입 요청은 개발 API에서도 동일 IP의
   `AlimtalkEndpointThrottle` 시간당 5회 한도를 공유한다. 연속 후보 검증에서
   `429`가 나오면 해당 실패와 cleanup0 증거를 보존하고 실제 한도 만료 후 새
   QA scope로 전체 실사용을 검증한다. 보안 한도·캐시를 변경하거나 실패한 POST를
   재전송하지 않는다. 가입 응답 검사는 정확한 200/201 조건을 유지하며, 실패
   진단에는 응답의 HTTP 상태만 남기고 원문 응답·계정 정보는 게시하지 않는다.
   등록 실사용의 관리자 UI 로그인도 token 응답 200과 workspace 진입을 각각 검증한다.
   사전 API 로그인과 UI 로그인이 공유하는 계정별 5분 10회 제한에서 실제 429와
   유효한 `Retry-After`(1–300초)를 받은 경우에만 전체 대기시간 후 UI 제출을 한 번
   재시도한다. 그 외 오류, 누락·잘못된 대기시간, 두 번째 429는 상태 코드만 기록하고
   실패한다. 보안 제한·업무 쓰기 재시도 금지·47건 전체 통과 조건은 유지한다.
   가입 실사용 검사는 유효한 입력 후 `가입 신청 최종 확인`에서 학부모 초기
   비밀번호 방식을 명시적으로 선택하고 최종 신청을 누른 뒤 정확한 응답을 기다린다.
   첫 신청 버튼이 최종 POST를 보낸다고 가정하지 않으며 수동·자동 승인과 이후
   학생·학부모 로그인 검증을 모두 유지한다.
4. 기존 운영 deployment id/version과 Pages production
   ownership을 읽고 rollback baseline으로 고정한다.
5. `production` GitHub Environment의 승인 뒤 같은 artifact를
   `CLOUDFLARE_PRODUCTION_API_TOKEN`으로 direct upload한다.
6. 운영 `version.json`, 배포 `index.html`이 직접 참조하는 진입 JS/CSS, 그리고
   route-critical lazy asset이 연속 3회 일치한 뒤 login, tenant availability,
   조회-only session-assessment canary를 실행한다. notice/QnA/clinic 쓰기는 개발
   job에서만 실행한다. 후보마다 실제 IAM/격리 검증과 cleanup0을 통과해야 한다.
   운영 전파 검사 중 TLS 연결 또는 데이터 수신 오류(curl 35/56)는 300초 전체
   한도 안에서 같은 URL을 한 번 재시도한다. 재시도는 최대 5초이며 HTTP 오류,
   잘못된 revision 또는 남은 시간 소진 시 해당 회차를 실패로 기록한다.
   진입 자산을 빼면 새
   HTML만 먼저 전파되어 `index-*.js`가 404인 순간을 안정화 완료로 오인할 수 있다.
운영 테넌트 화면 검사는 모바일과 데스크톱에서 같은 출처의 요청 실패도 수집한다. 학원플러스 홍보 첫 화면의 출결·학생 운영 예시 PNG 두 개는 브라우저가 같은 이미지 요청을 두 번 시작하고 하나를 취소할 수 있다. 이 경우에만 취소된 GET과 별개의 같은 URL 요청이 200으로 완료되고 최종 화면에서 같은 이미지가 실제 크기로 디코딩됐는지 대조한다. 증거가 빠지거나 문서·API·인증·다른 자산 요청이 실패하면 검사를 실패 처리한다.
7. deploy job 내부 검증 실패는 같은 승인 job에서 즉시 baseline으로 rollback한다.
   후속 E2E 실패는 별도 `production-rollback` environment가 승인 대기 없이
   baseline으로 보상하고 실제 version 복귀를 확인한다.

열린 앱은 `version.json`에서 새 배포를 감지해도 자동으로 새로고침하지 않는다.
일반 API 요청과 페이지 종료 시 빈 성적 점유 해제 요청의 `X-Client-Version`은 해당 앱 자산과 함께 빌드된 `version.json.version` 식별자를 전송한다.
학생 영상 재생, 시험·과제 입력, 교직원 성적·출결·클리닉 편집, 파일 업로드처럼
중단 시 상태를 잃거나 업무가 끊기는 흐름을 전역으로 보호하며, 현재 화면을 유지한 채
`새 버전이 준비됐어요` 안내와 사용자가 누르는 `지금 새로고침`만 제공한다.

배포 교체 중 이전 앱 셸이 새 lazy JavaScript 또는 CSS asset을 가리키지 못하면
`vite:preloadError`, window error/rejection, React ErrorBoundary가 같은
`isChunkLoadError` 분류를 사용해 제한된 cache-bust reload를 수행한다.
`Unable to preload CSS`도 배포 자산 경합으로 분류하며, 반복 상한 뒤에는 공통 오류
카드에서 다시 불러오기와 [버그 제보](DEV-INBOX-GUIDE.md#화면-오류에서-바로-제보)를 제공한다.
route-critical CSS는 외부 Google Fonts 같은
CSP 차단 의존성을 두지 않는다.

운영 build에서는 `ErrorBoundary`가 이 복구를 직접 소유한다. 개발자용
`DevErrorBoundary`는 `import.meta.env.DEV`에서만 감싸며, 운영 오류를 먼저 잡아
일반 reload 화면으로 바꾸면 안 된다. 그래야 배포 직후 stale shell의 chunk 오류가
cache-bust 재요청과 최신 자산 전파 확인 경로까지 도달한다.

역할 전용 전역 UI의 lazy chunk는 해당 역할이 인증된 뒤에만 요청한다. 특히 교직원
출근 선택 UI는 로그아웃·학생·학부모 화면에서 import하지 않아, 그 자산의 일시적인
캐시·네트워크 실패가 로그인이나 학생 앱 전체를 업데이트 복구 화면으로 바꾸지 않는다.

브라우저 지원선은 `vite.config.ts`의 build target을 따른다. `color-mix()` 같은 선택적
CSS 표현 기능의 미지원만으로 로그인 전 root를 덮거나 브라우저 교체를 요구하지 않는다.
대신 `data-color-mix="unsupported"`에서 학생 핵심 surface/tint token을 정적 색으로
대체해 로그인, 학생 shell, 탐색과 입력을 그대로 유지한다. 전체화면 복구 안내는 실제
entry module 또는 route-critical asset이 실행되지 못한 경우에만 제한된 cache-bust
재요청과 함께 사용한다.

Cloudflare Git production auto-deploy는 direct-upload workflow와 경쟁하면 안
된다. workflow는 project source 설정과 reserved production branch 부재를
readback하며, drift이면 upload 전에 실패한다.

### 전체 저장소 strict lint

로컬과 CI의 단일 진입점 `pnpm lint`는 기존 ESLint 설정으로 전체 저장소를
검사하며 오류와 경고가 모두 0건이어야 성공한다. CI는 오류를 경고로 바꾸거나
실패를 무시하지 않는다. 파일 이름 변경, 여러 커밋 push, Git 비교 실패와 관계없이
현재 checkout의 모든 ESLint 대상 파일을 검사한다. 기존 생성물 제외 경로는 유지한다.

현재 전체 lint는 오류 0·경고 0이므로 과거 부채를 우회하던 변경 파일 선별기와
그 전용 테스트를 제거했다. 별도 Git 이력 조회나 경로 전달 계층은 필요하지 않다.
실패하면 표시된 소스·설정을 수정하고 `pnpm lint`를 다시 실행한다. 검사 규칙을
끄거나 불필요한 코드를 숨겨 통과시키지 않는다. 전체 정상 실행과 임시 오류·경고
각각의 비정상 종료를 확인했으며, 애플리케이션의 기능 검증은 기존 CI/E2E와 동일
산출물 개발 실사용·cleanup0·운영 검증이 계속 담당한다.

### Windows 한글 도우미 검증 SDK

Windows COM 계약 job은 .NET SDK `8.0.427`을 고정해서 설치하고 release build와
COM 삽입 계약을 모두 실행한다. `8.0.x` 채널의 `aka.ms` 리다이렉트가 HTTP 409를
반환하더라도 공식 Microsoft 버전별 SDK 주소로 설치할 수 있게 한 설정이다.
SDK 갱신은 동일한 Windows build·COM 계약 통과를 확인한 뒤 버전을 올린다.

## 2. 권한과 secret

숙제 호환 영상의 개발 실사용 검증은 개발 API 역할의 inline policy를
`academy-api-development-runtime`과 `academy-homework-preview-development` 두 개로
고정한다. 기존 운영 parameter 접근 거부와 SSM managed policy를 그대로 검증하고,
숙제 policy 전체는 같은 backend revision의
`scripts/v1/templates/iam/policy_homework_preview_development_submit.json`과 비교한다.
전용 개발 queue/definition의 SubmitJob 외 권한·운영 resource·추가 policy는 거부한다.
새 숙제 backend의 공식 배포와 해당 grant 수렴이 완료돼야 이 사전 검사를 통과한다.

전역 Cloudflare API key와 `CLOUDFLARE_EMAIL`은 사용하지 않는다.

| Environment | secret | 최소 범위 |
|-------------|--------|-----------|
| `preview` | `CLOUDFLARE_PREVIEW_API_TOKEN` | 대상 account Pages Edit |
| `production` | `CLOUDFLARE_PRODUCTION_API_TOKEN` | 대상 account Pages Edit |
| `production` | `CLOUDFLARE_INFRA_API_TOKEN` | 대상 account Pages Edit + `hakwonplus.com` Zone Read/DNS Edit |
| `production-rollback` | `CLOUDFLARE_PRODUCTION_API_TOKEN` | production과 같은 Pages 전용 token |

`CLOUDFLARE_ACCOUNT_ID`와 `CLOUDFLARE_PROJECT_NAME`은 기존 account/project
binding을 사용한다. production token과 infra token을 한 token으로 합치지
않는다. `production-rollback`은 main/protected branch 실패 보상 전용이며
일반 deploy job에서 사용하지 않는다.

GitHub ruleset, environment reviewer, Actions commit pin, Dependabot 제어면은
backend `docs/operations/github-governance.md`와
`scripts/v1/converge-github-governance.ps1`이 두 저장소를 함께 소유한다.

## 3. PR E2E와 운영 쓰기 경계

`pnpm test:e2e:gate`는 아래처럼 검토된 login, read-only, route-mock만 소유한다.

- production safety policy
- 관리자/학생 login dashboard
- smoke
- mock account recovery와 first-login guide
- 모든 활성 `*.mock.spec.ts`: 직접 채점, 출결 일괄 안전성, 직원 운영,
  학생 맞춤 컬럼·상세 진입점, 오답노트, 제품 사용 분석, 영상 오류·썸네일,
  선생님 모바일 답변
- 과제별 만점과 저장 payload를 검증하는 로컬 성적 입력 계약

notice/QnA/clinic/password처럼 행을 생성·수정하는 spec은 PR과 수동 기본 gate에서
제외한다. `session-assessment-realuse`는 조회와 생성 모달 열기/취소만 검증하며
생성 버튼을 누르거나 저장하지 않는다. 이 spec에는 production-write opt-in skip을
적용하지 않는다. release 실행에서는 아래 요청 경계가 예상 밖 mutation을 차단한다.
`scripts/guard-e2e-safety.mjs`가 `e2e/suites.mjs`의 분류와 package script
진입점을 검사하므로 production-backed 쓰기 spec을 추가하면 CI가 먼저 실패한다.
`pnpm guard:test-coverage`는 새 활성 `*.mock.spec.ts`가 PR gate에서 빠지거나
API route interception 없이 등록되면 실패한다.
같은 guard는 `criticalInteractionSpecs`의 390px 화면이 공통
`assertInteractiveSurface` 계약을 실행하는지, `criticalStateTransitionSpecs`의
평가·성적·학생 답안 흐름이 PR gate에 남아 있는지도 차단한다. 공통 interaction
계약은 문서/표면 가로 overflow, 화면 밖 컨트롤, primary action 표시와 키보드
focus를 실제 렌더에서 검증한다. 상태 전이 묶음은 저장 후 재조회, 오류 입력 보존,
stale 충돌, 동일 계정 복구와 유효한 0을 소유한다.
PR workflow는 `E2E_ALLOW_PRODUCTION_WRITES=0`을 증거로 남긴다.

PR workflow는 production-backed safety/login/health 네 파일을 한 job의 dependency
chain으로 직렬 실행한다. 별도 세 job은 API proxy를 `http://127.0.0.1:9`로 닫고
route-mock 전체 목록을 Playwright의 `--shard=1/3`, `2/3`, `3/3`으로 나눈다.
Playwright 시스템 패키지(`--with-deps`)를 설치하는 Ubuntu 작업은 `ubuntu-24.04`를 사용한다.
PR과 배포 직후의 읽기 전용 검사는 같은 명령(`pnpm exec playwright install --with-deps chromium`)으로
Chromium을 설치한다. 운영에서 설치가 실패하면 브라우저 검사 시작 전이라도 자동 롤백이 실행된다.
OS를 올릴 때는 PR에서 시스템 패키지 설치와 필수 WebKit 다운로드의 원문 파일명·원본 바이트를 검증한다.
`pr-route-mocks`와 `pr-iphone-webkit`은 `serviceWorkers: "block"`으로 앱의 SW가
등록·응답을 가로채지 않게 한다. [Playwright routing 정본](https://playwright.dev/docs/api/class-browsercontext#browser-context-route)에 따라
모의 API의 요청 interception을 보장하며, 브라우저 offline/online 전환·재생 유지 검사는
기존대로 수행한다. 이 격리 설정만으로 WebKit의 reload 중 취소 오류가 해결됐다고
판정하지 않으며, console/pageerror 검사와 재시도 0·필수 시나리오 목록을 유지한다.
route-mock project는 실패 시 자동 screenshot과 첫 실패 trace를 보존하고,
성공 후 자동 screenshot과 매 실행의 화면 녹화는 생략한다. 각 테스트가 직접
촬영하는 UI 증거는 그대로 남긴다. 이 정책은 mock project에만 적용하며 운영
read-only·WebKit·개발 실사용·수동 UI 검증의 기록 정책과 실행 순서는 유지한다.
`retain-on-failure` 영상도 매번 녹화한 뒤 성공분을 삭제하므로 이 비용을 피한다.
기록 옵션의 의미는 [Playwright 정본](https://playwright.dev/docs/test-use-options#recording-options)을 따른다.
Chromium route-mock은 실행기당 최대 3 worker를 유지하고, 한 shard가 실패해도
나머지 검사를 취소하지 않는다. 별도 실행기의 필수 WebKit gate는 package script에서
`--workers=1`로 직렬 실행한다. 3 worker 실행에서 서로 다른 spec의 network process
충돌과 표시된 버튼의 action 대기 시간 초과가 발생했으므로, 브라우저 자원 경합을
줄이는 [Playwright CI 권고](https://playwright.dev/docs/ci#workers)를 적용한다.
WebKit의 필수 목록·action timeout·재시도 0·실패 기록은 유지하며, 재발하면 trace와
server log로 원인을 확인한다. shard 3은 production bundle smoke와 theme 검증도 수행한다.
Chromium과 WebKit을 연속 실행할 때 두 검사가 모두 통과해도 합산 시간이 90분을 넘어
번들 검증이 중단된 사례가 있었다. PR과 수동 실행에서 Chromium은 기존 세 묶음으로
나누고 WebKit은 같은 커밋의 독립된 네 번째 작업에서 실행한다. 각 실행기는 해당
브라우저와 시스템 의존성만 설치한다. Chromium은 첫 두 묶음도 정상 실행에 70분 이상
걸릴 수 있어 세 작업 모두 90분 한도를 적용한다. WebKit은 75분이며, 개별 검사와
동작·탐색 시간 제한은 유지한다.
필수 검사 `E2E closed-proxy route mocks`는 네 작업의 결과를 합치며,
실패·취소·건너뜀 중 하나라도 있으면 통과하지 않는다. 테스트 목록·재시도·쓰기
경계는 그대로이고 report/server-log는 shard 번호로 구분해 보존한다.
운영 read-only chain과 shard는 독립 실행되며 수동 전 메뉴 감사는 둘 다 성공한
뒤에만 시작한다. `e2e/suites.mjs`가 운영 read-only,
route mock, 통제 쓰기 목록을 한 곳에서 소유하며 safety guard가 production
allowlist, route interception, 중복·누락과 package script 진입점을 함께 차단한다.

Dependabot PR은 GitHub 보안 경계상 repository/environment secret을 받지
않는다. 따라서 해당 PR에서는 Cloudflare preview와 credential 기반 login
spec을 실행하지 않고, 일반 PR과 같은 closed-proxy route-mock job만 실행한다.
Vite API proxy는 `http://127.0.0.1:9`로 고정해 누락된 mock 요청이 운영 API로
나가지 않고 즉시 실패하게 한다. 이 job은 같은 PR gate config의
`pr-route-mocks` project만 dependency 없이 실행하며, typecheck, lint, build,
Hangul companion, E2E safety guard는 일반 PR과 동일하게 유지한다. Dependabot 변경이 main에
들어가면 main workflow의 secret-backed preview와 운영 승인·rollback 경계는
그대로 적용된다.

격리된 인증 시각 QA는 운영 데이터 복제가 아니라 production-shaped development
API와 일회용 `qa-*` 테넌트를 사용한다. 프론트엔드는 검증할 정확한 revision을
실행하고 `VITE_TENANT_CODE`를 그 일회용 테넌트로 명시한다. preview hostname에서는
`/login/{tenantCode}` 경로를 가장 먼저 사용하고, 로그인 뒤 일반 route의 API 요청은
명시한 `VITE_TENANT_CODE`로 이어간다. 이전 sessionStorage의 tenant 값은 preview
fallback으로 사용하지 않는다. 데스크톱과 390px 검증이 끝나면 계정·테넌트와 임시
proxy/tunnel을 삭제하고 backend destroy readback으로 잔여 tenant/user가 0인지
확인한다.

명시적으로 별도 배정한 운영 쓰기 canary는 다음 수동 경로만 사용한다.

- `workflow_dispatch`에서 `controlled_write_canaries=true`를 명시한 수동 실행.
  `playwright.controlled-write.config.ts`는 `e2e/suites.mjs`의 통제 목록과
  `retries=0`을 소유한다:
  `E2E_ALLOW_PRODUCTION_WRITES=1`, 통제 번호, spec별 provider opt-in, 소유
  fixture cleanup을 함께 설정한다.

성공 여부와 무관하게 생성된 `[E2E-*]` residue는 backend exact-token cleanup과
postdeploy canary의 residue 0 증거까지 닫아야 한다.

### 3.1 자동 release QA 경계와 최초 전환 이력

이 checkout의 workflow는 운영 `E2E_ALLOW_PRODUCTION_WRITES=0`과 개발 전용 write
suite를 연결한다. 최초 도입 때는 IAM role/document와 개발 host parameter deny의
실제 수렴·격리 real-use 성공이 전환 조건이었다. 2026-09-28의
[공식 실행 36386831234](https://github.com/guswls3028-art/academy-frontend/actions/runs/36386831234)는
동일 artifact의 실사용 23건·양쪽 QA tenant/user cleanup0·운영 승격까지 통과했다.
최초 전환을 아직 미적용인 상시 HOLD로 해석하지 않는다. 이후 후보도 기존 workflow의
동일 artifact·격리·cleanup·공식 승인·배포 후 검증을 매번 통과해야 한다.
로컬 helper 구현이나 단위 테스트 통과는 IAM 적용, development real-use 통과 또는
배포 승인 증거가 아니다.

완성 조건은 같은 `deploy-bundle`을 재빌드/환경 치환 없이 검증된 상시 개발 API에
연결하여 notice 3개/QnA 4개/clinic 4개 assertion과, 실제 실패 성적으로 생성된 필수
클리닉 대상의 같은 주 2회 예약 중 학생 1회 취소를 모두 실행하는 것이다. 취소 응답은
학생·학부모 2개 대상을 반환하고, 개발 mock outbox/log도 두 대상과 `mock-*` provider
식별자를 각각 남겨 외부 provider 호출이 없음을 증명한다.
클리닉의 네 번째 사례는 desktop의 실제 좌측 달력, 390px의 실제 **일정** overlay를
각각 사용하며 URL로 세션을 바로 열지 않고 달력 날짜→선택일 전체→일정별 **학생 관리**를
거친다. 실제 bulk-create와 reload GET,
`cancelled` 전이와 두 번째 reload, 익명·같은 학원 다른 학생·별도 disposable qa tenant
거부를 모두 통과해야 한다. 학생 fixture 정리는 영구삭제
응답의 `deleted` 수와 `storage_cleanup.pending=0`, `failed=0`을 직접 확인한 뒤에만
성공으로 처리한다. 같은 실행에서 mixed OMR 1개 assertion도 모두 실행한다.
mixed OMR은 격리 시험·학생을 만들고 실제 PDF 다운로드/마킹/브라우저 업로드, 개발 R2와
AI queue/worker 인식, 객관식 부분점수 비공개, 서술형 수기 채점, 390px 재접속 유지와 학생
성적 투영까지 확인한다. 고정 운영 tenant나 mock API만으로 이 assertion을 대체할 수 없다.
skip, 누락, 잘못된 release/image/tenant, cleanup 실패는 승격 실패다. 두 exact
disposable `qa-*` tenant/account를 run별 capability로 각각 생성하고 종료 시 양쪽
tenant/user 모두 숫자 0을 읽어야 한다.
OMR 시험 삭제가 보호된 기록 때문에 `archived`를 반환하면 일반 상세의 404를 삭제 성공으로
간주하지 않는다. `include_inactive=true`로 exact exam id/title과 `is_active=false`를 확인하고,
보존된 exam/session/lecture id는 Setup tenant id와 함께 고정 SSM `Cleanup`에 인계한다.
그 뒤 `Inspect`에서 tenant/user/R2/runtime 잔여가 모두 0이어야만 정리가 완료된다.
운영에는 revision/assets/login/tenant availability, 실제 조회-only assessment,
strict browser 및 기존 exact-baseline rollback 검증이 남는다. 기존 운영 계정만
인증하며 테스트 학생/공지/질문/클리닉 등 업무 데이터를 만들지 않는다.

`e2e/helpers/releaseApiBoundary.ts`와 `strictTest`는 opt-in
`E2E_RELEASE_API_MODE=development|readonly`, `E2E_ALLOW_PRODUCTION_WRITES=0` 경계를
소유한다. 미설정은 기존 비-release 테스트의 동작을 바꾸지 않으며, 설정된 release는
`E2E_STRICT=strict`와 명시된 exact tenant가 필수다. 수동 `browser.newContext()`도
APIRequestContext와 browser request 검사, strict browser assertion을 받는다.
외부 origin, 다른/누락 tenant, 예상 밖 운영 mutation과 API redirect는 실패로 기록한다.
예외를 test에서 catch해도 APIRequestContext 경계 위반은 teardown에서 실패한다.
공개 YouTube 영상의 격리 개발 실사용은 검증된 QA API 응답의 영상 ID로만 고정
썸네일/비자동재생 embed를 등록한다. 실제 Google/YouTube 공급자 요청은 등록된
iframe 내부로 한정하고 프레임이 다른 문서로 이동하면 허용을 종료한다. 앱 인증
헤더와 운영 API, direct APIRequestContext의 외부 접근은 계속 거부한다. native
keepalive도 해당 iframe의 익명 YouTube 통계 endpoint만 redirect 금지로 허용한다.
브라우저 리소스는 실제 공급자 응답을 그대로 전달한다. 등록된 플레이어 내부의 GET/HEAD만 같은 origin·같은 path에서 query가 바뀌는 redirect를 최대 3회, 전체 30초 안에서 hop마다 검사한다. embed/썸네일·POST·다른 origin/path·URL 자격정보·fragment·루프는 후속 요청 전에 차단하고 `public-video-redirect`로 기록한다.
모의 플레이어/응답으로 대체하지 않으며 `release-public-video-boundary.test.mjs`가
정상 리소스와 위조 host·인증 전달·운영 접근·프레임 이탈을 검증한다. 상세 범위는
[공개 영상 계약](PUBLIC-VIDEOS.md)을 따른다.
로그인 전에 호스트별 PWA 메타데이터를 찾는 공개 조회만 예외다. 정확한
`GET /api/v1/core/og-meta/?hostname=<현재 web hostname>` 한 건은 tenant header 없이
허용하고, 다른 hostname, 추가·중복 query, 다른 method와 그 밖의 API 요청은 기존
exact tenant 경계를 그대로 적용한다.
명시적 browser context 종료는 새 요청을 먼저 차단하고, 이미 검사 중인 route를 실제
응답 또는 실패까지 drain한 뒤 경계 결함을 검사하고 context를 닫는다. 따라서 종료와
겹친 정상 요청은 브라우저가 중간 폐기하지 않으며, drain 중 발생한 upstream/CORS 오류는
그대로 실패한다. 종료 차단 이후 새로 시작된 요청만 transport 전에 `aborted`로 취소한다.
이는 명시적 종료의 취소이며, 실행 중 정책 위반의 `blockedbyclient` 거부와 구분한다.
console/pageerror 허용목록이나 strict assertion은 완화하지 않는다.
`development-release-canary.test.mjs`의 실제 Chromium 회귀는 drain 중 새 API·script·navigation의
upstream 도달 0, 취소 코드, 정상 문서 유지와 오류 0을 검증하고, 별도 context의 정책 위반은
계속 거부되고 경계 검증이 실패하는지 확인한다.
drain에서 허용 경로의 transport 실패를 발견한 경우에는 method/path template/read·mutation/
initial·retry/고정 transport code만 담은 진단을 먼저 stdout에 남긴 뒤 같은 경계 assertion으로
테스트를 실패시킨다. assertion이 진단 출력을 건너뛰거나 진단이 실패를 완화하는 것은 허용하지 않는다.
경계 assertion의 실패 문구도 allowlist된 path template만 사용하고, 동적 식별자는 `:id`로
치환한다. allowlist 밖 경로는 method와 고정 실패 code만 남기고 경로 전체를 생략한다.
같은 규칙은 browser route뿐 아니라 direct APIRequestContext의 사전 mutation 거부에도
적용하며, 거부된 요청은 실제 network transport에 도달하지 않아야 한다.
실사용 실패 증거에는 Playwright 원문 대신 통과·실패 수, 고정된 flow 파일명,
allowlist된 경계 단계 코드만 남긴다. browser route의 안전한 조회 재시도 횟수도
숫자로만 남긴다. URL query, header, token, 계정명과 원문 오류는 artifact에 기록하지
않는다.

개발 OMR 스캔 이미지는 별도 최소 경계를 사용한다. runner는 고정 SSM Setup에서 검증한
양의 `tenant_id`를 `E2E_OMR_R2_TENANT_ID`로 전달한다. 운영 모드에는 이 설정을 허용하지
않는다. 브라우저 image GET만 정확한 `af4f2937d73db240e99864b8518265c5.r2.cloudflarestorage.com`
origin의 `academy-development-artifacts/tenants/<Setup tenant id>/ai/submissions/<id>/aligned/<UUID>.jpg`
를 읽는다. SigV4의 `auto/s3/aws4_request` scope, 날짜, 최대 21600초 만료, `host` 단독 서명과
서명 형식을 검증하고 다른 query, traversal, host/bucket/tenant, method와 앱 인증·쿠키를
거부한다. 서명 query는 해당 R2 object GET에만 전달하고 기록하지 않는다. 요청은 JPEG Accept
외의 원본 header를 전달하지 않으며 redirect를 따르지 않는다. 실제 200 JPEG bytes만 돌려주고
Set-Cookie·Location 등 upstream header는 전달하지 않는다. direct APIRequestContext 경계는
확장하지 않는다. SSM template은 모든 R2 bucket이 개발 bucket인지와 isolated runtime을 이미
검증하므로 IAM/SSM 변경은 없다. `release-omr-image-boundary.test.mjs`를 공식 canary 계약
suite가 실행하며, 실제 이미지 decode와 OMR 흐름·cleanup zero는 별도 실사용 gate로 남는다.

회전 재판독 실사용 검증은 격리 시험의 합성 PNG 한 장을 사용한다. 테스트가 접수한
제출 번호, 개발 테넌트의 원본 객체 경로, 업로드한 바이트의 길이와 SHA-256을
고정한다. 이 원본의 서명된 이미지 GET에서 응답 형식과 바이트가 일치해야
미리보기를 표시한다. 270도 재판독 후 새 제출의 워커 답안을 재조회하고 원본
보존을 확인한다. 두 제출과 임시 시험은 기존 시나리오의 정리 대상에 포함한다.

배정 전 OMR 원본 PDF의 미리보기·새 창은 격리 staff의 해당 제출물 preview GET에서
실제 200 JSON, `Cache-Control: no-store`, tenant·CORS 확인을 거쳐 받은 단일 URL로
검증한다. 해당 Setup tenant/제출물의 `ai/submissions/<id>/<32 hex>.pdf`, 개발 bucket,
900초·host 단독 SigV4를 모두 확인한 주소만 그 browser context에서 document GET으로
중계한다. GET은 PDF Accept만 전달하고 redirect를 따르지 않는다. 200 PDF MIME과
10 MiB 이하 `%PDF-` 원본 bytes를 확인한 뒤 안전한 응답 헤더만 반환한다. 미리보기와
새 창의 두 document 응답에 대해 중계한 실제 바이트의 길이와 SHA-256을 각각 업로드한
PDF와 비교한 뒤 학생을 지정한다. headless Chromium에서 PDF가 다운로드돼도 이 검증을
수행한다. 서명 주소는 기록하지 않는다.

과제 실사용은 일반 숫자 셀의 통과 표시와 원점수를 확인한 뒤 교사 완료 확정·비고·학부모
표시와 reload, 미완료 복원 후의 원점수·통과 상태를 검사한다. 학부모 조회 후에는 교사
상세 패널의 닫기 버튼을 누르고 패널이 사라지면 점수 입력을 마친다. 해당 차시의 편집
종료 요청 204와 수정 버튼 복귀를 확인한다. 1366/390px 브라우저 회귀도 같은 전체
보정 helper로 교사·학부모 왕복과 이후 열 순서·합산의 저장 및 복원을 검사한다. 이 단계의 오류는
`feedback-correction`, 이어지는 열 정렬·합산·저장 오류는 `feedback-order`로 구분한다.

과제 PNG 미리보기는 같은 검증된 Setup tenant와 개발 bucket에서만 읽는다.
인증·tenant·실제 CORS 검사를 통과한
`GET /api/v1/submissions/submissions/homework/<id>/media/<media_id>/preview/`의
200 응답이 `image/png`, `media_kind=image`, 600초 만료를 확인한 경우에만 해당
browser context에 **정확한 서명 URL**을 등록한다. 경로는
`tenants/<Setup tenant id>/ai/submissions/<id>/media-<media_id>-<32자리 hex>.png`로
API의 media ID와 일치해야 하며 SigV4 만료는 최대 600초다. 등록 이전·다른 context·
다른 URL/query·tenant·bucket은 계속 차단한다. 등록 뒤에도 image GET만 허용하고
앱 credential/body와 redirect를 거부하며 실제 200 PNG content-type/8-byte signature를
확인한다. 원본 header는 전달하지 않고 PNG Accept와 실제 body만 사용하며 서명 URL은
기록하지 않는다.
이는 격리 실사용의 PNG fixture 검증 범위이며 제품 미리보기 형식을 제한하지 않는다.
`release-homework-image-boundary.test.mjs`가 등록·거부 경계를 검사하고 기존 공식
`student-parent-homework-realuse.spec.ts`가 파일 decode와 reload를 검증한다.

개발 공지·QnA·일반 게시판·자료실·상담 첨부 사진은 인증·QA tenant·CORS를 통과한 정확한
`GET /api/v1/community/posts/<post_id>/`의 200 응답에서 `post_type`이 `notice`,
`qna`, `board`, `materials`, `counsel`인 게시글·첨부 ID를 현재 browser context에 등록한다. `post_type=qna` 목록은
응답의 게시글 유형도 `qna`인 경우만 등록한다. 교사 공지 목록은
`GET /api/v1/community/posts/?post_type=notice&page_size=50&ordering=-created_at`의 인증된 200 응답에서
최대 50개 중 `notice` 유형의 사진만 등록한다. 세 query 값은 각각 한 번씩 있어야 하고
사진 메타데이터에 양수의 크기(최대 5MB)가 필요하다. 학생 상세 화면이
`GET /api/v1/community/posts/<post_id>/attachments/<att_id>/download/`를 호출하면
앞서 등록한 동일 게시글·첨부와 원본 파일명이 일치하는 200 응답의 URL만 추가 등록한다.
URL은 Setup tenant와 해당 게시글의
`community/posts/<post_id>/uploads/` 경로, PNG/JPEG/WebP/HEIC 확장자·MIME,
`response-content-type` 및 최대 3600초 SigV4 host 서명을 모두 만족해야 한다.
다운로드 응답 URL에는 원본 파일명과 일치하는 단일 `response-content-disposition`도 요구한다.
등록된 정확한 image GET과 HEIC 디코딩 XHR을 인증 header 없이 전달하고 redirect·
다른 bucket·tenant·게시글·변형된 서명 query를 거부한다. 200 응답의 MIME과 이미지
시그니처를 검사하고, 등록된 크기가 있으면 실제 bytes와 대조한다. HEIC XHR은 스토리지
응답의 CORS도 확인한다. direct APIRequestContext는 외부 origin을 별도로 검사한다.
`release-community-image-boundary.test.mjs`가 각 유형의 허용·거부와 목록 유형 일치를
검사한다. 공지 실사용은 관리자 사진만 추가·저장·reload와 학생 사진 decode·reload를,
QnA 실사용은 사진 decode, 확대·회전·답변, 학생 화면 반영을 검증하며 모두 cleanup zero를 요구한다.

공개 게시판·후기 사진도 같은 인증·QA tenant·CORS를 통과한 정확한
`GET /landing-public/(board|reviews)/<id>/`의 200 응답과 일치하는 ID에서만 등록한다.
최대 8개 `meta.photos`/`photos` URL 중 개발 버킷의
`landing-public/reviews/<Setup tenant>/users/<positive user>/<sha256>.(png|jpg|jpeg|webp)`와
604800초 host-only SigV4 서명이 일치하는 URL만 위 이미지 전달 경계에 넣는다.
업로드 응답이나 임의 URL, 외부 APIRequestContext 읽기를 허용하지 않는다. 동일 경계
회귀가 다른 tenant·bucket·ID·인증 누락·리다이렉트·잘못된 이미지 bytes를 거부한다.
`e2e/admin/board-attachments-realuse.spec.ts` 2건은 내부 게시판/자료실 생성·사진 수정,
모바일 교사 첨부, 학생 조회 권한과 공개 글/후기 사진 저장·작성자 수정·PC/390px reload,
후기 승인 전후 공개 범위를 실제 API/R2로 확인한다. QA 홈페이지 설정·글·사진은
해당 disposable tenant에만 생성하며 기존 전체 tenant/user/R2 cleanup0 계약에 포함된다.
같은 검증에서 관리자가 맞춤 디자인 요청과 참고 사진을 제출하고 390px에서 다시 열어 저장본과 대조한다.
학생의 비공개 문의·첨부 접근과 일반 학원의 플랫폼 문의함 접근 거부를 확인한다.
문의와 첨부는 해당 검수 학원과 함께 정리한다. 외래 키가 없는 피드백 알림은
[개발 환경 정리 절차](https://github.com/guswls3028-art/academy-backend/blob/main/docs/operations/persistent-development-runtime.md)를 따른다.
홈페이지 꾸미기 단계에서는 관리자 화면으로 대표 사진을 등록하고 메뉴 이름·순서와 글을 수정한다.
초안 저장 후 학생의 공개 조회가 유지되는지 확인하고, 새로고침·재게시 후 PC/390px의 사진·글·메뉴 이동과 학생 조회를 대조한다.
인증된 `core/landing/upload-image/` 응답의 개발용 `landing/{tenantId}/assets/{32자리 hex}.png`에만
인증 헤더 없는 이미지 읽기를 허용한다. 같은 키의 서명 갱신은 해당 설정 응답에서만 허용한다.
검증 후 초기 설정을 복원하며 업로드한 사진은 해당 임시 테넌트 정리 대상이다.

같은 게시판 검증에서 교직원 내부 공지의 작성·수정·대시보드 조회, 조교 댓글, 재시도 중복 방지와 첨부 회수를 확인한다.
개발 브라우저는 격리 API에서 합성 자료를 받고 파일명과 원본 내용을 대조한다. 학생은 다운로드가 거절되고, 회수 후에는 교직원의 다운로드도 거절되는지 확인한다.

설문 실사용의 교사 첨부 묶음은 인증된 응답 목록과 인벤토리 서명 응답이 같은
개발 tenant·학생의 합성 PNG를 가리킬 때만 읽는다. 정확한 300초 서명 URL에 대한
브라우저 GET만 허용하며, 인증 헤더 전달과 리다이렉트는 차단한다. 원본 CORS·타입·파일명과
합성 바이트 해시를 확인한 뒤 실제 파일을 돌려준다. 브라우저의 ZIP 생성·다운로드와
학생 폴더·바이트 검사는 그대로 유지한다.
개발 transport는 artifact가 가리키는 정확한 `https://api.hakwonplus.com/api/`만
SSM의 `http://127.0.0.1:<port>/api/`로 전달한다. 웹 origin은 개발 settings가 실제로
허용하는 `http://localhost:4173`이다. real upstream status/body/header를 전달하고
redirect를 따라가지 않는다. Playwright가 누락된 CORS 헤더를 보완할 수 있으므로
원본의 exact `Access-Control-Allow-Origin`과 credential 허용을 먼저 검사하고
누락/불일치 시 fulfill하지 않는다. 운영 API는 주소를 바꾸지 않고 같은 원본 API의
응답을 검증·전달한다. 운영에서도 maxRedirects=0을 적용하여 307/308이 인증 body를
외부에 전달한 뒤에야 감지되는 일을 막는다. 이것은 원본 CORS header 검증이며 브라우저의
native preflight 전체를 별도로 검증했다는 뜻은 아니다. 가짜 응답이나 CORS/error
무시 규칙으로 통과시키지 않고 기존 strict browser assertion도 유지한다.

Chromium의 `pagehide` native `fetch(keepalive)`는 Playwright route를 우회하며,
교차 origin preflight도 종료 중 사라질 수 있다. 개발 QA는 init script에서 정확한
`POST /api/v1/media/playback/end/`의 유효한 QA tenant·Bearer·JSON 요청만 같은 웹 origin의
`/__qa__/playback-end`로 전송한다. 원본 artifact는 수정하지 않는다. artifact 서버는
정확한 Origin·두 owned QA tenant·token 단독 payload와 크기/시간 제한을 재검사한 뒤
고정된 개발 API에 원본 body bytes를 한 번 전달한다. 운영 주소 fallback과 redirect는
없으며 서버 거부·upstream 오류는 페이지 종료 여부와 무관하게 release 실패로 남는다.
성적표 종료는 별도의 `/__qa__/score-exit/{sessionId}` 경로만 허용한다. 차시 ID는 양의
safe integer이고 tenant는 현재 소유한 disposable QA tenant여야 한다. OMR 검사 중 새로
만든 차시도 이 범위에 포함되며 tenant/session/user/client 소유권은 실제 백엔드가 검사한다.
`X-Score-Editor-Client`를 변경 없이 전달하며 JSON은 정확히
`{"release_lease":true,"release_if_empty":true}`여야 한다. 일반 점수 저장·초안 PUT이나
다른 테넌트에는 이 전송을 사용할 수 없다. 존재하지 않거나 타 tenant 차시에 대한
백엔드 거부도 release 실패로 유지한다. 목적지는 해당 차시의 개발
`score-draft/commit/`으로 고정하고 동일한 Origin/auth/크기/redirect/drain 검사를 적용한다.
브라우저 종료 전달 자체는 best-effort이며 실제 서버의 빈 초안 판정과 현재 client 확인은
백엔드 계약이다. 공유 API의 종료 전용 함수는 현재 token/tenant/client를 동기로 검사하고
정확한 빈 점유 해제 POST를 `fetch` keepalive로 즉시 시작한다. 일반 axios 인터셉터나
토큰 갱신을 기다리지 않으며 URL·body override, redirect, 재시도는 허용하지 않는다.
로컬 성적표 회귀는 실제 reload의 HTTP 도착과 진행 요청·미저장 입력·BFCache
미전송을 검증한다. route-mock 미계수만으로 종료 실패를 단정하지 않는다.
그 밖의 native keepalive는 transport 전에 차단하며, 브라우저 거부 코드는 token 없는
per-tab journal과 binding으로 보존해 reload 뒤 앱이 예외를 catch해도 실패를 유지한다.
proxy의 진행 중 요청은 fixture cleanup 전에 drain한다. 실제 종료 성공은 기존
post-playback `active_playback_sessions=0` readback으로 별도 증명한다. 회귀는
`scripts/tests/release-native-keepalive.test.mjs`의 실제 Chromium reload·서버 도착·격리 검사다.

검증을 통과한 `GET`/`HEAD`/`OPTIONS`의 `route.fetch` 자체가 응답 전에 끊긴 경우에만
같은 URL/header와 `maxRedirects=0`으로 50ms 뒤 정확히 한 번 재시도한다. mutation,
인증/관측 POST, context 폐기, redirect, CORS 불일치, 응답을 받은 뒤의 browser
`fulfill` 실패는 재시도하지 않는다. 두 번째 조회 fetch 실패도 즉시 fail-closed이며,
fetch와 fulfill 실패는 서로 다른 allowlist 단계 코드로 남긴다.

운영 read-only browser canary는 제품 동작과 무관한 자동 telemetry가 검사를
자기 차단하지 않도록 두 경계만 네트워크 전에 로컬 중화한다. 인증 화면의 정확한
`POST /api/v1/core/product-analytics/events/batch/`는 서버와 같은 top-level/event
필드, 1~20건·64KB, UUID·시간·stable ID·route template·조건부 CTA/task 필드,
exact tenant/origin을 모두 만족할 때만 로컬 `202`로 끝내며 운영 API에는 보내지
않는다. Cloudflare가 삽입한 정확한 무자격증명
`GET https://static.cloudflareinsights.com/beacon.min.js/v<32~64-hex>`도 빈 JavaScript
`200`으로 흡수하여 후속 RUM 전송을 만들지 않는다. query, 다른 method/path/host,
Authorization/Cookie/tenant header가 있는 beacon, 잘못된 analytics payload는 계속
fail-closed 한다. 빈 JS는 Cloudflare가 HTML에 삽입한 SRI digest와 의도적으로 다르므로,
release readonly strict browser는 이 exact host/path/SHA-512 mismatch 한 줄만 중화의
자기 생성 신호로 제외한다. 다른 integrity, console error와 pageerror는 그대로
실패한다. 중화한 batch/event/beacon 수만 PII-free release evidence에 남긴다.

운영 mode의 tenant는 `hakwonplus`로 명시하며 GET/HEAD/OPTIONS 외 허용은 다음뿐이다.

- 기존 계정의 정확한 `POST /api/v1/token/`, `POST /api/v1/token/refresh/` 인증.
- `POST /api/v1/students/me/activity/`의 정확한 두 키
  `{screen_id, device_class: "desktop"|"tablet"|"mobile"}`. `screen_id`는 운영 canary가
  실제 방문하는 `student.dashboard.home`, `student.session.list`, `student.grades.home`,
  `student.exam.list`, `student.video.home`, `student.clinic.home`, `student.guide.home`,
  `student.assignment.submit` 여덟 값만 허용한다. 시험 결과 분석, 영상 통계, 클리닉 달력과
  내 일정의 운영 검사는 해당 화면의 관측을 사용한다. 클리닉 검사는 두 일정 목록을 조회한
  뒤 탭을 전환하며 예약을 변경하지 않는다. 홈 학습 현황에서
  일정·과제·시험 내역으로 이동해 새로고침하는 흐름과 가이드에서 과제 제출 화면으로
  이동하고 돌아오는 흐름 모두 이 동일한 화면 열기 API를 사용한다.
  추가 키(과제 ID 등), 다른 screen/method와 `/activity/homework-open/`은 거부한다.
  이 요청은 append-only 화면 관측 감사 로그다.
  인증·관측 attempted/accepted를 각각 보고하며 전체 DB read-only 또는 총 쓰기 0으로
  표현하지 않는다. 진도·출결·성적·완료·결제·발송·product-usage mutation은 허용하지 않는다.

학생 홈의 기존 프로필은 PC와 모바일에서 각각 `내 정보`까지 연다. 운영 브라우저 검사는
같은 테넌트의 `GET /api/v1/core/me/`에서 학생으로 확인된 인증으로 요청한
`student.profile.home` 화면 관측을 로컬에서 202로 응답한다. 허용 본문은
`screen_id`와 `device_class` 두 필드이며 기기는 `desktop` 또는 `mobile`이다.
이 프로필 관측은 운영 API에 전송하지 않으므로 학생 활동 기록에도 추가되지 않는다.

영상 목록에서는 인증된 `GET /api/v1/student/video/me/` 응답에서 썸네일 주소를 등록한다.
쿼리가 없거나 학생 영상 홈이 시청 요청을 함께 받는 `?include_watch_requests=1`인 경우에만
등록하며 다른 값, 중복 또는 추가 파라미터가 있으면 등록하지 않는다.
이 응답이 해당 브라우저에 제공한 `cdn.hakwonplus.com`의 서명된 HLS `thumbnail.jpg`
URL만 이미지 GET으로 실제 조회한다.
`/student/video`에서 시작한 요청이어야 하고 인증·쿠키·테넌트·CSRF 헤더가 있거나 CDN이
리디렉션, 오류, JPEG 이외 응답을 반환하면 실패한다. 서명 검증은 CDN이 수행하며 URL의
서명 값은 검증 로그에 출력하지 않는다.

Backend 증거 소유자는 `apps/domains/students/tests/test_student_support.py`의
`test_dashboard_screen_observation_only_appends_one_audit_row`이며, 실제 API 호출의
SQL mutation이 `ops_audit_log` INSERT 1건이고 platform push 0,
ProductUsageEvent/DailyActor 변화 0임을 검사한다. 도메인 설명은 backend의
`docs/domain/student-support-audit.md`, 환경/IAM 경계는
`docs/operations/persistent-development-runtime.md`가 소유한다.
허용된 다섯 screen은 backend `apps/domains/students/services/activity.py`의 `SCREEN_PRESENTATION`에서
동일한 `record_student_screen_view` → `_create_activity` 경로를 사용한다.
허용된 다섯 화면 × 세 기기, 추가 데이터·다른 화면·다른 tenant·업무 mutation 거부는
`scripts/tests/development-release-canary.test.mjs`의 canary screen observation 회귀가 검증한다.
`e2e/student/student-content-resilience.mock.spec.ts`는 390/1100/1366px의 실제 화면 이동에서
앱이 보낸 관측 payload를 이 운영 계약으로 검사하고, 요청 자체는 로컬 mock에서 완료한다.
학부모는 이 학생 관측 요청을 보내지 않는 것도 확인한다. 새 canary 경로를 추가할 때는
해당 화면의 관측 계약을 함께 검토해야 하며, 거부를 무시하거나 실제 업무 쓰기를 허용하지 않는다.
운영 canary 직후 `production-guide-evidence`에는 `live-guide-*.png`만 별도로 보존한다.
이는 가이드의 정적 버튼·첫 단계·완료 기준·문제 해결 영역만 캡처하며 계정 헤더,
전체 화면, trace는 포함하지 않는다. 후속 Playwright 실행이 `test-results/`를 정리하기
전에 업로드하여 PC/390px 운영 가이드의 시각 확인 증거가 유지된다.
운영 read-only runner도 PR E2E와 동일하게 Playwright를 `--with-deps chromium`으로
설치하여 한글 표시에 필요한 시스템 글꼴을 갖춘다. PNG의 한글이 네모로 표시되면
기능 검증 성공과 구분하여 시각 검증 실패로 취급하고, 글꼴 설치 후 새 증거로 확인한다.
개발 실사용 Linux runner는 `fonts-noto-cjk`를 명시적으로 설치하고 `fc-list :lang=ko`가
비어 있으면 검사 시작 전에 실패한다. 설치 전 PR E2E와 같은 공식 HTTPS 미러 우선순위
(`archive.ubuntu.com` → `security.ubuntu.com` → Azure 미러)로 `/etc/apt/apt-mirrors.txt`를
바꿔 Azure 미러 DNS 장애가 release QA를 막지 않게 한다. 패키지 출처·서명 검증은 그대로다.
Ubuntu 미러 전체가 runner에서 해석되지 않으면 apt 설치 실패에 한해 공식 Noto 저장소의
`Sans2.004/17_NotoSansKR.zip`을 고정 SHA-256
`ac7eeb4e2b0d41de8ff31b2d6e1e2a41caf253fd5cefb380bfa1f40f1747b612`로 검증한 뒤 OTF만 설치하고
경고를 남긴다. 해시 불일치나 다운로드 실패는 그대로 실패하며 `fc-list :lang=ko` 확인도 유지한다.
글꼴 버전을 바꿀 때는 공식 release 크기·해시를 다시 확인해 함께 갱신한다. 제품 번들은 그대로 사용하며, 보존된 PC/390px PNG에서
한글 가독성을 직접 확인해야 시각 증거가 유효하다.

공식 main 배포는 먼저 `backend-readiness`에서 backend의 진행 중인 main release run과
successful manifest·active development host를 읽는다. 진행 중인 release만 최대
45분 동안 30초 간격으로 기다린다. 최신 run이 취소됐어도 이전 active run을 확인한다.
완료된 release는 성공 결과와 manifest의 source SHA, run ID, attempt 및 active host가
일치해야 한다. 성공한 V1 실행이 runtime 후보 조립, 격리 개발 검증, 배포 검증을 모두
건너뛴 경우에만 해당 attempt의 공식 job 기록과 이전 manifest를 발행한 성공 attempt를
별도로 확인하고 기존 host를 사용한다.

현재 backend main의 실행이 이미지 보안 검사 단계에서 종료된 경우에는 이전에 검증된
runtime으로 프런트 실사용을 계속할 수 있다. GitHub의 같은 실행 ID·attempt·source에
속하는 전체 job 기록에서 실제 이미지 보안 검사 실패, 개발·preprod·마이그레이션·배포·
배포 검증 미실행과 공유 lock 반환 성공을 확인한다. 현재 main과 이전 검증 성공 commit의
조상 관계 및 V1 workflow 일치 여부, 이전 manifest의 발행 실행과 활성 개발 host도 대조한다.
증거에는 `verified_prior_before_runtime`과 양쪽 run ID를 남긴다. 이미지 검사에 실패한
후보의 서버 배포는 기존 보안 검사와 검증을 거쳐야 한다. 프런트 승격은 이 runtime에서
검증한 새 동일 산출물의 필수 47건 및 양쪽 테스트 학원 정리를 요구한다.
취소, runtime 진입 후 실패, 버전·manifest·host 불일치, 불완전한 job 기록과 읽기 오류는 즉시 실패한다.
응답 형식이 유효한 active 실행 목록에서 건수와 실제 항목 수만 다르면
전체 active 상태 목록을 1초·2초 후 최대 두 번 다시 조회한다. 그동안 최신 실행을
대신 선택하거나 개발 QA를 시작하지 않는다. 목록 재조회도 기존 45분 제한을 따르며,
불일치가 계속되거나 응답 형식·권한·버전·manifest·host 검증이 잘못되면 실패한다.
재조회 횟수와 고정 오류 코드는 동일한 관측 증거에 남긴다. 대기는 별도 job과 임시 인증으로
수행해 real-use의 130분 job/인증 예산을 소모하지 않는다. 준비 완료 뒤 기존 QA가
최신 immutable backend revision, IAM, SSM 문서, host를 다시 검사하므로 대기 중
성공한 관측으로 이후 검증을 생략하지 않는다. 관측은 PII 없는
`backend-readiness-evidence`에 남긴다. 실패 시 고정된 단계·오류 코드와 해당되는 HTTP 상태만 추가한다. 대기 이후 새 release가 시작되어 다시
불일치하면 기존 preflight가 실패하며 QA나 운영 승격을 강행하지 않는다.

실패한 job만 재실행하면 이전 시도의 준비 결과가 남을 수 있다. 두 번째 시도부터
`development-canary`는 SSM 연결과 테스트 학원 생성 전에 `--check-now`로 현재
backend 실행, manifest, 개발 호스트를 다시 확인한다. 서버 배포도 진행 중인
화면 검사의 종료를 기다리므로 여기서 서로 기다리지 않는다. `backend_busy`면
작업을 시작하지 않고 종료한다. 서버 배포가 끝난 후 같은 후보를 재검증한다.
이때의 확인 결과는 `development-release-evidence`에 함께 보존한다.
서버 측 순서는 backend의 `docs/operations/persistent-development-runtime.md`에서 관리한다.

`scripts/run-development-release-canary.mjs`는 공식 main CI/OIDC에서만 실행된다.
public backend main을 immutable SHA로 resolve하여 successful manifest와 고정 SSM
document 내용 및 host parameter deny를 읽고, unique active 인스턴스의 release/digest,
profile, 종료 방지, inbound0, SSM Online을 확인한다. 원본 artifact의 hash와 revision을
실행 전후 비교한다. 신규 계정 password는 정확한 개발 SecureString 하나만 메모리에서
사용하며 운영 credential은 development job에 전달하지 않는다.
개발 API 포트 전달은 [SSM 포트 전달 계약](../scripts/ssm-binary-safe/README.md)의 고정 소스 custom SSM
plugin을 사용한다. 기존 plugin의 단독 LF→CR 변환이 smux1024/1 분할에서 HTTP
헤더를 손상시키므로, 해당 변환을 기존 shell 세션에만 제한한다. Go1.26.8·정확한
upstream commit·패치·회귀검사·OS별 실행 파일 digest를 고정하고, PR/main 필수
품질 검사에서 Linux 빌드와 실행을 확인한다. 개발 job은 같은 workflow run의
`binary-safe-ssm` artifact만 내려받아 고정 파일의 실행 mode를 복원한다.
이후 `ACADEMY_SSM_TOOLCHAIN_DIR`의 manifest와
실제 파일 hash/custom version이 일치하지 않으면 QA 생성 전에 실패한다. 포트
세션 자식의 PATH만 바꾸며 Setup/Cleanup 명령 세션과 전역 설치는 유지한다.
최종 증거의 `binarySafePortTransport`에 고정 provenance를 기록한다. 실패 시
기존 도구로 자동 fallback하거나 앱 요청 본문·패딩·재시도·timeout을 변경하지 않는다.
공식 Linux 재빌드·동일 산출물 실사용·정리0이 성공해야 운영 승격할 수 있다.
개발 배포 실사용의 `loginViaUI`는 새 QA 계정에 표시되는 일회성 `계정 안내`를 정확한
`확인` 동작으로 완료한 뒤 공지·Q&A·클리닉 흐름을 계속한다. 이 완료 쓰기는
`qa-ymath-realuse-*` 개발 tenant에서만 허용되며 운영 read-only 실행에는 적용하지 않는다.

실사용 fixture도 학생과 학부모의 초기 비밀번호 선택을 구분한다. 학생·학부모 공통
helper가 `phone_last4`로 만든 부모는 합성 전화번호의 뒤 4자리로 로그인하고, 같은
값을 후속 화면과 부분 생성 실패의 cleanup에 전달한다. OMR fixture처럼 고정된 개발
비밀번호를 쓰는 부모는 생성 요청에 `fixed`와 해당 값을 명시한다. 기존 부모의
비밀번호를 덮어써 테스트를 통과시키지 않는다. 로그인·OMR API 실패는
`METHOD /path returned <status>` 형식으로 기록해 기존 안전한 reporter가 상태와
허용된 경로만 추출하도록 하며, 계정명·비밀번호·원문 응답을 오류 문구에 넣지 않는다.

`student-parent-assessment-realuse.spec.ts`는 제출·제출함·코멘트·메시지 양식·수기 점수
정밀도·시험 순서·복사·출결·종료 강좌를 함께 검증하므로 전체 테스트 예산은 540초다.
각 하위 여정은 고정된 이름의 `test.step`으로 구분해 실패 단계를 추적한다. 개별 동작·
화면 이동·API·expect의 제한시간, retry 0, 역할·테넌트 격리와 cleanup zero 기준은 유지한다.

수동 가입 승인은 현재 `가입 승인 최종 확인` 창에서 신청자가 선택한 학생·학부모
비밀번호의 보존을 확인한다. 확인 창이 보인 뒤 승인 응답 대기와 클릭을 함께 await해,
선택자 실패가 남아 있는 응답 Promise의 오류나 정리 오류로 가려지지 않게 한다.

정오 자동 저장·단축키 mock은 브라우저의 현재 시각을 한 번 읽고, 그보다 1시간 앞선
시각으로 clock을 설치한 뒤 읽어 둔 현재 시각에 멈춘다. 이 간격은 테스트 전체 제한
180초보다 커서 설치·전송 지연으로 `pauseAt` 대상이 과거가 되는 경쟁을 막는다.
미입력 실행 취소·추가 저장 없음·500ms debounce·재접속 검증은 그대로 유지한다.

같은 카나리는 기본값이 꺼진 backend `SyntheticLongVideo=true` 분기를 명시적으로 선택해
학생 2명, 강의 2개별 session 1개(`session_ids` 2개), 900초 READY 영상 metadata만 만든다.
학생·학부모 자녀 격리 시나리오는 `linkedStudents` 배열 순서를 기본 자녀 계약으로
간주하지 않는다. 단일 자녀만 자동 확정하고, 다자녀 학부모는 테넌트·학부모별로 저장된
유효한 직접 선택이 없으면 학생 범위 API를 호출하지 않은 채 선택 화면에서 멈춘다. 각
쓰기·조회 전에 화면의 자녀 선택 탭으로 의도한 학생을 명시 선택한다.
클리닉 취소 시나리오의 학생 연락처는 mock-only 개발 발송의 학생+학부모 2건 접수를
검증하기 위한 합성 번호이며 운영 공급자나 운영 데이터에 연결하지 않는다.
러너 메모리의 무음 HLS fixture를
backend가 실제 반환한 `qa-fixtures/video-long/master.m3u8` signed URL에만 연결하며 R2에는
객체를 쓰지 않는다. READY fallback이 생성하는 별도 signed poster도 playback bootstrap과 정확한 session-video 목록 응답에서
현재 video item으로 반환된 `thumbnail_url`, HLS origin, Setup tenant/video path, 6시간 TTL과 최대 60초의 cross-host clock skew만 허용하는
bounded canonical query shape가 모두 일치할 때만 유효한 메모리
이미지로 치환한다. 브라우저의 response/request 이벤트 순서가 뒤집힐 수 있으므로 exact signed poster 후보만 응답 allowlist 등록을
최대 3초 동안 기다리며, 그 안에 같은 exact URL과 HLS origin이 확인되지 않으면 기존 release guard가 거부한다. 다른 CDN
path/query 형태는 즉시 거부하고, exact 형태여도 응답 URL이나 HLS origin이 일치하지 않으면 bounded wait 뒤 거부한다.
재생 시작 응답은 동일 playback 경로에서 query가 없거나 선택적인 양의 정수
`enrollment`만 있는 `POST`를 bootstrap으로 분류한다. 주기적인 접근 확인은
`GET ?access_check=1`과 선택적인 양의 정수
`enrollment` query로 별도 검증하며, method/query가 뒤바뀌거나 중복·추가된 경우에는
카나리를 실패시킨다.
브라우저의 CORS `OPTIONS` preflight는 공통 요청 경계에서 origin·path·query와
전송 대상을 이미 검증하므로 제품 payload 응답 증거에서는 제외한다. 실패한
preflight는 일반 request 오류 집계에 남는다.

장시간 재생이 완료 전에 실패하면 artifact에는 사용자·URL·토큰·원문 오류 대신
desktop/mobile별 마지막 통과 단계와 제한된 재생 상태만 고정 allowlist 값으로 남긴다.
재생 상태는 각 화면의 video mount 여부, 정수 초의 현재 위치·길이·벽시계·최근 저장 위치,
paused/ended, media ready/network 상태, bootstrap·renew·progress·access-check·media 요청과
브라우저 오류 수만 허용한다. 이 checkpoint와 failure snapshot은 실패 위치를 찾기 위한
관측 정보일 뿐, 성공 판정은 기존 690초 최종 증거와 cleanup 0을 모두 충족해야 한다.
Playwright가 failure snapshot 수집 자체를 중단한 경우에도 원문 오류는 공개하지 않고,
장시간 재생 결과에 한해 `test-timeout`, `fixture-timeout`, `context-closed`, `page-crashed`,
`playback-below-690`, `poll-timeout`, `video-evaluate-failed`, `route-handler-failed` 중
일치하는 고정 코드만 artifact에 남긴다. 코드가 없거나 여러 개여도 성공으로 간주하지 않는다.
장시간 재생 중 response 관측 작업은 하나의 poison-aware chain으로 직렬화한다. 첫 관측이
실패하면 뒤에 대기 중인 관측은 새 작업을 시작하지 않고 같은 최초 실패로 거부한다. 모든
예약 promise는 `allSettled`로 join해 in-flight 0을 만든 뒤 최초 실패를 다시 던진다.
listener의 비동기 실패가 unhandled rejection으로 worker를 종료시키거나 성공 증거에서
빠지는 것을 허용하지 않는다.
재생 시작은 이미 재생 중인 정상 상태를 중복 클릭하지 않고, 일시정지 상태에서는 화면의
실제 중앙 재생 버튼이 보이고 클릭되어 재생 상태로 전환되는 과정까지 확인한다.
1366×768과 390×844 두 Chromium context는 동시에 690초 이상 실제
재생하고 최초 signed URL의 TTL이 690초보다 긴 상태에서 발급 후 390~500초의
`/media/playback/renew/`를 각각 1회 확인한다. ACTIVE/PROCTORED 정상 갱신은 `play_url`을
반환하지 않으며, 갱신 전 `/playback/end/` 0, bootstrap 1회, 동일 `<video>` DOM·감시
session, 토큰 교체가 필수다. 최초 master/media 요청은 존재하되 갱신 전후 같은 source 요청
count를 유지하면서 `currentTime`이 5초 이상 계속 전진하고 재생 상태·배속·음량도 유지해야
한다. 이어서 진도 POST 성공값과 reload bootstrap의
서버 위치 및 복원된 media 위치가 2초 이내인지 확인하고, console/page/request 오류와
수평 overflow가 모두 0이어야 한다. 화면 이탈 후 사후 Inspect는 Setup이 반환한 exact
`tenant_id`와 `synthetic_long_video.video_id`를 `TenantId`/`VideoId`로 함께 전달한다.
`VideoId`는 `SyntheticLongVideo=true`인 Inspect에서만 허용하며 frontend는 두 ID가 양의
safe integer인지 확인한다. Backend는 tenant code/PK와 영상 PK, 삭제되지 않은 합성 fixture의
정확한 identity를 검증한 뒤 `synthetic_video_id` echo와 해당 영상만의
`synthetic_video_state`를 반환한다. echo가 Setup ID와 다르거나 scoped state가 없으면
실패한다. 기존 tenant 전체 `video_state`는 그대로 관측하되 다른 실사용 흐름이 만든
영상이나 soft-delete 행을 장시간 영상의 성공 조건에 합산하지 않는다. 성공 판정은
scoped state에만 기존 영상 1개, 접근/PROCTORED 접근/진도 각 2개, 재생 session 정확히
4개, active session 0, playback event 4개 이상, PLAYER_ERROR/violation 0을 적용한다.
초기 Inspect/Setup/Cleanup/post-cleanup Inspect는 `VideoId`를 보내지 않아 기본값 0의
기존 비지정 범위 계약을 유지한다. 서버 query와 fixture identity 규칙은 backend의
`docs/operations/persistent-development-runtime.md`가 소유한다.
계정·학습·수강·영상 시나리오 전체를 한 worker에서 순차 실행하므로 Playwright 자식
프로세스에는 105분을 허용한다. 130분 개발 카나리 job 안에서 결과 JSON 생성과 exact
Cleanup/Inspect 및 세션 종료 확인 시간을 별도로 남기며, 105분을 넘기면 실패
폐쇄하고 cleanup 0이 증명되기 전에는 운영 승격하지 않는다.

별도 `SyntheticMultipartVideo=true` 진단은 같은 개발 artifact와 고정 SSM Setup이
반환한 정확한 테넌트·강의·차시에서 실행한다. 관리자 영상 추가 화면에서 합성
101 MiB MP4를 선택하고 API가 이 영상과 upload ID에 대해 반환한 정확한 주소로
두 파트를 전송한다. 요청 경계는 개발 R2 bucket·raw key·서명 query를 검증하고
CORS와 ETag의 실제 응답을 확인한다. R2 요청에는 Origin과 필요한 전송 헤더만
사용한다. 응답 리다이렉트는 요청 경계에서 거부한다. 첫 번째 파트의 실제
성공 응답은 브라우저 업로드 코드에서 한 번만 유실시킨다. 브라우저가 같은 객체와
upload ID의 첫 파트 주소를 다시 발급받아 보내고, 두 번째 파트는 한 번만
보냈는지 확인한다. 완료 요청에는 마지막으로 받은 두 ETag가 있어야 한다.
검증 결과에는 주소나 ETag 없이 성공 PUT 3회, 응답 유실 1회와 재시도 일치 여부만 기록한다.

브라우저 완료와 새로고침 후 영상 상태, 서버의 조립 크기, 일반 Batch 미제출,
완료 객체와 미완료 업로드 정리 0을 함께 확인한다. 일반 영상 인코딩이 꺼진 개발
환경에서 저장소까지 검증한다. 운영 승격에는 별도의 기본 47건 카나리 통과가 필요하다.

고정 NonInteractiveCommands 세션의 Inspect/Setup/Cleanup과 합성 등록 계정용 AccountProbe만 사용하고 임의 shell 입력,
기존 qa tenant 재사용/reset, 광역 command stdout 조회는 허용하지 않는다. Setup이 실패해도
exact `DEVELOPMENT_QA_FAILED` safe schema에서 positive tenant ID가 검증되면 동일 256-bit run
capability로 cleanup/readback을 시도한다. 실패 schema에는 tenant code를 허용하지 않는다.
응답 유실로 exact ID를 얻지 못하면 다른 ID를 추측하지 않고 cleanup 미증명으로 실패한다.
서버는 생성 transaction에 기록한 tenant ID/code와 capability digest를 cleanup 요청과
결합한다. 이름 정규식이나 runner run 문자열만으로 destroy 권한을 주지 않는다.
missing/duplicate/foreign owner는 destroy 전 거부한다. 이미 부재한 AI 정리 범위는
원래 capability와 backend가 보존한 setup seal/정확 job ID cleanup receipt로만 증명한다.
초기 Inspect와 Setup에는 `TenantId`를 보내지 않는다. Setup이 반환한 exact positive integer
`tenant_id`만 메모리와 비밀값 없는 checkpoint에 보존해 post-playback Inspect, Cleanup과 그 직후 고정 Inspect에
`TenantId`로 전달하고, 각 응답의 `tenant_id` echo가 같아야 한다. Cleanup 성공 여부와 무관하게 post-cleanup
Inspect를 별도로 실행하며, exact tenant/users/token/activity/R2 object/QA process/listener와
`ai_jobs/ai_results/ai_redis_keys`가 모두 숫자 0인 데 더해 backend가 exact TenantId로
범위를 증명한 `r2_scope_proven=true`, `ai_scope_proven=true`인 경우에만
`postCleanupInspectObservation`을 통과시킨다. 이 readback이 없거나 하나라도
남아 있으면 promotion은 실패한다.
Cleanup 응답 자체도 AI scope와 세 건수 0을 요구한다. AI field 누락·문자열 0·미증명은
실패이며 `cleanup_ai/inspect_ai` 실패 단계와 숫자 건수만 안전한 진단에 보존한다.
Cleanup이 클리닉 모의 발송 로그 삭제 건수를 제공하면 `cleanup.deleted.clinic_mock_receipts`와
`crossTenantCleanup.deleted.clinic_mock_receipts`에 각 학원의 음이 아닌 안전한 정수만 기록한다.
이전 응답에서 생략한 건수는 보고에서도 생략한다. 기본 학원의 클리닉 기능 첨부는 신청·승인 때
확인한 수신자 역할과 모의 공급자를 담는다. 해당 첨부의 행 수와 정리 시점에 학원 전체에서
삭제한 로그 건수는 각각 확인한다. 두 학원의 삭제 건수도 각 학원의 보고에서 따로 확인한다.
실행 중/foreign/출처 불명 AI 작업은 backend에서 삭제하지 않으며, 과거 receipt나 원래
capability를 잃은 QA는 일반 정리로 채택하지 않는다. 새 backend helper/API image와
고정 SSM 문서 수렴 후 이 frontend gate를 사용한다. 정리 범위·receipt/복구 계약은
backend `docs/operations/persistent-development-runtime.md`를 따른다.
상세 감사 행 보존과 capability 신뢰 경계는 backend 상시 개발 런타임 문서가 소유한다.
`scripts/development-qa-operations.mjs`는 주/교차 테넌트와 수동 사진 QA에서 같은
고정 문서 실행·응답 판정·부분 Setup ID 수집을 사용하도록 소유한다. 전송 전에
후보 release/digest, tenant code, capability의 SHA-256과 시도 상태를 checkpoint에
기록하고, 응답 유실 또는 프로세스 실패 뒤 Setup을 재전송하지 않는다. 토큰·capability
원문·Setup payload·명령 인수는 기록하지 않는다. 같은 소유권과 후보가 유지된 경우만
checkpoint를 읽어 조회를 재개할 수 있으며, capability를 잃으면 기존 exact-target
복구 검토가 필요하다. 세션 ID 관측 실패나 비정상 종료가 있어도 이미 검증된 Setup ID를
먼저 보존해 정확한 정리·재조회를 가능하게 한다. 완료된 Cleanup은 정리 0의 증명이
아니며 기존 별도 Inspect와 세션 종료 게이트를 그대로 요구한다. checkpoint 파일은
동일 디렉터리의 임시 파일을 flush한 뒤 교체해 중단으로 이전 JSON을 자르지 않는다.
회귀는 `scripts/tests/development-qa-operations.test.mjs`의 정상 흐름, 전송 전 기록 실패,
응답 유실·재개, 부분 성공 후 정리, 후보/소유권 불일치, 동시 실행과 비밀값 제외를 소유한다.
같은 모듈의 `reserveQaDispatch`는 수동 QA의 승인된 분석 요청 목록·상한을 후보/테넌트/
fixture hash에 묶는다. 요청 전에 고유 시도 파일을 exclusive-create하고 flush하므로
프로세스 재시작이나 응답 유실 뒤 같은 요청을 재전송할 수 없다. 허용 목록 외 요청과
상한보다 긴 계획도 거부한다. 이 단위는 분석 dispatch이며 공급자의 내부 HTTP 재시도
횟수나 과금액을 증명하지 않는다. 운영 provider quota를 대체하지 않는다.
결과는 test 수/상태, release/image/artifact identity, cleanup 수와 실패 분류를
`test-results/development-release.json`으로 남긴다. runner는 첫 preflight assertion보다
먼저 null-safe 미완료 envelope를 쓴다. `preflightStage`는
`process|bundle|governance|iam|document|host|ssm|complete`만, `preflightChecks`는
bundle/governance/IAM/document/host/SSM의 boolean만 기록한다. 정상 진행 중 terminal은
`preflight_running|qa_running`, 종료 시 `preflight_failed|qa_failed|passed` 중 하나다.
governance 조회는 readiness와 동일하게 해당 job의 `GH_TOKEN`을 정확한 backend GitHub API
origin/repository 경로에만 보내며 raw 파일 요청에는 보내지 않는다. redirect는 거부한다.
metadata 조회 실패에는 선택적 `governanceFailure`로 고정 source
(`github-api|github-raw|other`), reason(`http|transport|json`), HTTP status 또는 null만 남긴다.
응답 본문·URL·토큰·원본 예외는 보존하지 않으며 이 진단이 manifest 검증이나 실패 판정을
완화하지 않는다. 회귀는 `scripts/tests/release-governance-metadata.test.mjs`가 소유한다.
따라서 Inspect 전에 실패해도 마지막 stage와 그 전까지 통과한 prerequisite만 식별하며,
경로·ARN·role/principal/session ID·raw output/error·secret·tenant capability·password·PII는
envelope에 넣지 않는다. 고정 document operation은
allowlist된 action/exit code/JSON line 수/session ID 관측 여부/status/error type만
기록한다. 단, exact `DEVELOPMENT_QA_FAILED` schema가 status/error_type/failure_stage/
tenant_id/residue 다섯 필드와 일치할 때 Cleanup 및 post-cleanup Inspect 진단에는 allowlist된
failure stage, 0 이상의 safe integer tenant ID, `activity_audits`/`outstanding_tokens`/
`listeners`/`processes`/`r2_objects`의 정확한 다섯 숫자만 추가한다. 필드가 빠지거나 더 있거나
값이 범위를 벗어나면 실패 payload 전체를 진단으로 채택하지 않으며 tenant code/capability/
provider 오류 원문은 기록하지 않는다. Inspect identity 검사는 status/잔여 0/release/digest 일치 여부를 네 개의
boolean으로만 기록한다. raw output·오류 message·session ID·token·capability·password·
사용자 정보는 증거에 기록하지 않는다. raw Playwright JSON은 메모리에서 검증하고 개발
trace/video/screenshot은 저장하지 않아 credential 노출을 막는다.

클리닉 수동 등록·통과는 클릭부터 API 응답 및 목록 반영까지의 시간을
`realUseObservation.clinicInteractionTimings`에 보존한다. 해당 실사용 파일별로
`release-clinic-interaction/v1`의 고정 action, 390/1366 viewport, 0~2시간의 정수
`responseMs`/`listVisibleMs`만 허용하고 목록 반영 시간이 응답 시간보다 짧으면 거부한다.
추가 필드·다른 파일의 관측·개인정보·원문 오류는 보존하지 않는다. 두 동작의 관측이
각 한 건씩 있어야 승격한다. 이 값은 격리 개발 환경의 실사용 표본이며 운영 p95가 아니다.
원문 Playwright 보고서나 첨부 이미지를 공개 artifact로 올리지 않는다.

사후 영상 Inspect의 수치 관측은 최상위 `postPlaybackInspectObservation`에 별도로 남긴다.
`aggregateVideoState`/`syntheticVideoState`는 각각 `videos`, `video_accesses`,
`proctored_video_accesses`, `video_progresses`, `playback_sessions`,
`active_playback_sessions`, `playback_events`, `player_errors`, `violated_events`의
정확한 아홉 필드와 0~1,000,000의 정수만 허용하며, 누락·추가 필드·잘못된 값이 있는
블록은 전체를 null로 남긴다. 다른 유효한 블록은 보존한다. ID echo는
`tenantIdMatches`/`videoIdMatches` boolean으로만, status/잔여/release/digest도 기존
네 비교 boolean으로만 남겨 ID·URL·오류 원문·알 수 없는 필드를 기록하지 않는다.
이 관측은 operation 응답을 해석한 직후 소유 session, exit code, JSON/status/tenant,
identity/scope 및 runtime assertion보다 먼저 기존 `persistEvidence` 경로로 저장한다.
명령이 nonzero여도 유효한 수치는 보존하지만 성공 증거가 되지는 않는다. 기존
`videoRuntimeObservation`은 scoped state의 모든 assertion을 통과한 뒤에만 채운다.
이 경계의 무브라우저 회귀는 `scripts/tests/release-video-scope.test.mjs`가 소유하며,
exact scope/echo, aggregate 추가 영상, malformed/raw 값 거부와 실패 전 저장을 검증한다.
기존 공식 `development-release-canary.test.mjs` 진입점이 이 회귀를 import하므로
별도 workflow나 수동 실행에만 의존하지 않는다.
관측의 유무는 `e2e/suites.mjs`의 `developmentRealUseCases`가 정한 전체 필수 실사용, 690초 재생 또는 cleanup0 조건을 대체하지 않는다.

장시간 재생 실패는 추가로 설정 timeout, test/result 상태, result 수, 실행 시간, 오류 수와
실패한 response 관측 종류(`bootstrap`, `access`, `session-list`, `renewal`, `progress`, `other`) 및
고정된 응답 계약 코드만 allowlist로 남긴다. 실패한 필수 실사용 파일은 원문 오류나 사용자
값을 남기지 않고 allowlist된 spec/source 파일명과 정수 line/column만 함께 남겨 실제 실패
지점을 찾을 수 있게 한다. test child 종료 관측도 exit code, 허용 signal, 종료 사유, 실행
시간만 남기며 stdout·stderr·process ID는 공개하지 않는다.
소유 SSM session도 종료 후 재조회한다. 강제 취소·접근 상실 등으로 cleanup 또는
소유 session 종료가 증명되지 않으면 promotion 실패이며 수동 exact-target 복구가
필요하다. 그런 상태를 cleanup0으로 보고하지 않는다. 정확한 session ID와 target에 대해
Active 0건, History 1건, `EndDate` 존재를 모두 요구한다. 그 조건에서 AWS가 반환하는
`Terminated`와 종료 API 직후의 `Terminating`만 terminalized로 인정한다. active 잔존,
누락·중복 history, 다른 session/target, 종료시각 누락과 그 밖의 status는 계속 실패한다.

runner는 Setup 전부터 `passed:false`/`cleanup:null`인 미완료 증거를 저장한다. 일반
실패/timeout은 finally로 들어가 test process를 먼저 stop/reap한 뒤 Cleanup을 시도하고,
소유 SSM session들의 종료 API와 Active/History readback 후 최종 증거를 쓴다. Cleanup
실패·소유 session ID/종료 readback 누락은 각각 실패 분류로 남아 승격을 차단한다.
전체 실사용 child 한도는 105분, 이를 제공하는 로컬·서버 SSM 터널은 110분, CI job은
설치·정리와 증거 업로드 여유를 포함해 130분이다. QA OIDC 요청은 7800초(130분)로,
backend 소유 QA 역할의 MaxSessionDuration=7800초와 맞춰 정리 중 인증 만료를 막는다.
실행 전 로컬 터널과 backend 기준 문서의 수명, 그리고 설치된 SSM 문서의 전체 내용을 대조한다.
별도 backend-readiness job의 50분·3600초 계약은 유지한다. 역할의 trust·action·resource,
고정 포트와 5분 idle 제한은 바꾸지 않는다. 서버 문서·역할의 실제 적용과 readback은
backend `docs/operations/persistent-development-runtime.md`를 따른다.
실행38843507538은 36건이 39분24초에 통과한 뒤 마지막 영상 검증 도중 50분 parent
timeout으로 중단됐다. 부분 진행은 성공 보고서가 아니며, 당시 양쪽 tenant/user/R2/
process/listener 정리 0은 확인됐지만 운영 승격은 차단됐다. 이후 실행40168553418은
기존 36건에 47.79분이 걸려 60분 한도로 마지막 영상을 완료하지 못했다. 마지막 영상의
17분과 추가 사진 흐름 2건의 각 7분 한도를 더한 78.79분을 기준으로 당시 85분을 설정했다.
실행45431752643에서는 41건이 71분31초에 통과했고 85분 한도에서 마지막 영상이 중단됐다.
당시 마지막 영상의 개별 17분과 앞선 검사 소요 편차를 반영해 전체 한도를 95분으로 정했다.
실행 51488378853은 42번째 공지 첨부 검사에서 중단되기까지 약 83분이 걸렸다.
이후 Q&A 4건과 마지막 영상의 17분 한도, 검사 간 지연을 포함할 수 있도록 전체 한도를
105분으로 조정했다. 양쪽 테스트 학원의 정리는 0으로 확인됐다. 운영 승격은 같은 산출물의 새 전체 실행에서만 판단한다. OMR 각 10분,
영상 test 17분, 단일 worker·재시도 0·필수 47건·690초 재생 및 cleanup0 요구는 유지한다.
학생·교직원 실사용 검사에서 로그인 안내를 처리할 때는 보호 경로의 앱 화면이나 안내창이
보일 때까지 기다린다. 비밀번호 권장과 첫 계정 안내가 차례로 표시되면 둘 다 확인한다.
인증을 마친 화면에서 안내가 없으면 다음 사용자 동작을 바로 진행한다.
공개 자료·영상 발행자와 학생 등록 담당자의 개발 로그인 검사는 실제 로그인 버튼을 사용한다.
서버가 429와 1~300초의 정수 `Retry-After`를 함께 반환하면 안내 시간보다 1초 더 기다린 뒤
같은 양식을 한 번만 다시 제출한다. 로그인 성공, 원래 화면 복귀와 권한 확인은 계속 필수다.
격리 학생·학부모 검사에서 쓰는 `loginApi`도 같은 조건으로만 한 번 더 시도한다.
토큰 응답 뒤에는 연결을 닫도록 요청한다. 오류 본문에서 대기시간을 추정하거나 서버가
지정한 시간을 줄이지 않는다. 유효한 대기시간이 없거나 두 번째 요청이 거절되거나
전송이 끊기면 검사에 실패한다. 일반 업무 요청과 개별 검사 및 전체 실행 제한 시간은 유지한다.
`development-release-progress.json`은 테스트 시작/종료마다 허용 spec 파일명·행·상태·
소요 시간만 저장해 child timeout 시 마지막 진행 지점을 보존한다. 제목·오류 원문·
API 데이터·인증정보는 기록하지 않는다. 이 진단 파일이나 일부 통과 결과로 전체 JSON
보고서와 cleanup0 검증을 대신해 승격할 수 없다.
artifact 비교는 archive/content SHA256 원문을 항상 함께 보존한다. 다만 source 변경이
version SHA와 Vite content-hash filename 치환뿐이고, 이전→현재 SHA 및 일대일 hashed
filename을 정규화한 모든 변경 파일이 byte-equal이면 제품 의미가 같은 증거로 인정한다.
정규화 후 한 파일이라도 다르거나 파일 수·크기 대응이 비고유하면 동일 artifact로
간주하지 않고 차이를 열거한 뒤 중단한다.
operation exit/JSON/status와 Inspect 네 비교의 PII-free 관측은 기존 exit 0, 단일 JSON,
허용 status, exact identity assertion을 대체하거나 완화하지 않는다. primary 작업 실패 후
Cleanup 결과는 별도 `cleanupObservation`에 exit/status/error type과 위 exact safe failure
진단만 남기며 기존 primary
operation 관측을 덮어쓰지 않는다. Playwright 실패는 고정 endpoint 또는 검토된 동적
endpoint shape allowlist와 일치한 API 경로 템플릿, HTTP method/status와 allowlist boundary
code만 `failureDiagnostics`에 남긴다. query 값, 응답 본문, 사용자명, token과 원문
capability는 evidence나 stdout에 넣지 않는다. 알 수 없는 shape는 전체 폐기하며 UUIDv7,
ULID, tenant slug와 object key를 일반 치환 문자열로 남기지 않는다. query도 허용된 키
이름만 남기고 값은 모두 버린다. 이 진단은
실패를 성공으로 바꾸거나 cleanup0 및 positive journey 조건을 완화하지 않는다.
직접 `APIRequestContext` 호출의 Promise가 전송 계층에서 거부되면 GET/HEAD만 500ms 뒤
정확히 한 번 재시도한다. POST/PUT/PATCH/DELETE는 재전송하지 않는다. 각 전송 실패는
allowlist된 path template이 있을 때만 method, read/mutation, initial/retry stage와
`context-disposed|timeout|transport` 코드로 남기며 URL/query 값, raw 오류, 사용자 식별자는
버린다. 두 번째 GET/HEAD 실패와 최초 mutation 실패는 일반화된 오류로 실패 폐쇄한다.

전송·브라우저 종료 진단은 같은 `observeReleaseTestResult` 정제 단계를 거쳐 공식
`development-release.json`의 `realUseObservation.contextObservations`에 보존한다.
공개 자료 검증의 상태·크기·파일 시그니처·형식·다운로드 disposition·manifest·scope
실패는 각각 고정 `resource-*` 코드로 구분한다. 기존 허용 조건은 동일하다.
fetch/fulfill 전용 처리 밖의 예외는 `route-handler/terminal` 관측으로 남기며,
정제된 method/path template/native code와 요청 순서·시간만 보존한다.
서명 URL, 응답 본문, 원문 예외는 저장하지 않고 재전송 정책도 바꾸지 않는다.
AccountProbe는 성공 exit와 정확한 proof를 모두 요구한다. 실패 시 후보의 고정
`account_probe_failure` allowlist 코드를 공식 `failures`에 보존한다. 일반 `probe-failed`는
후보가 이미 반환하는 `error_type`이 고정 예외 목록에 있을 때만 assertion/attribute/
import/database 등의 고정 코드로 구분한다. 목록 밖의 이름은 원래 일반 코드로 남긴다.
예외 메시지·traceback·임의 클래스 이름은 보관하지 않는다. 잘못되거나
누락·중복된 proof와 프로세스 실패도 고정 코드로 실패하며 브라우저에는 동일한
502 응답을 돌려준다. 비밀번호·토큰·SSM stdout 원문은 증거에 포함하지 않는다.
등록 fixture의 학생 이름은 소유권 prefix를 유지하면서 실제 50자 제한을 지킨다.
긴 시나리오 이름은 고정 hash suffix로 구분하여 기존 학부모 연결 두 사례가
서로 다른 50자 이름으로 저장·재조회·인증되는 경계도 검증한다.
공개 가입의 수동 승인 시나리오는 학생·학부모 로그인과 AccountProbe 뒤 승인 이력의
`approved` 상태·정확한 학생 연결을 다시 조회한다. 가입 이력은
[backend의 이력 보존 정책](https://github.com/guswls3028-art/academy-backend/blob/main/docs/domain/student-core.md)에 따라
일반 DELETE로 지우지 않는다. 시나리오 종료 시 가입 설정을 복원하고 브라우저를
닫으며, 합성 가입 이력은 실행 전체의 exact disposable-tenant Cleanup에서 제거한다.
양쪽 QA tenant/user·R2·프로세스 잔여 0 확인과 47건 전체 통과 조건은 유지한다.
`release-context-observation/v1`은 worker 내부의 고유 `observationOrdinal`, 선택적인
browser `contextOrdinal`, 증가하는 `snapshotSequence`로 한 관측의 교체 snapshot을
식별한다. assertion 전 snapshot은 실패해도 먼저 남기고, native context 종료나
browser disconnect가 관측되면 같은 관측의 최신 snapshot으로 교체한다. 정제기는
worker index와 observation ordinal별 가장 큰 sequence 하나만 보존하므로 이전
event 배열을 합산하지 않는다. 기존 retry/authentication/observation 집계는 최초
stdout envelope 한 번에만 기록하고 후속 snapshot에서 다시 더하지 않는다.
`emittingSpecFile`은 해당 snapshot의 stdout이 포함된 test result 파일이며 관측의
생성 위치나 실패 원인을 뜻하지 않는다. 같은 worker의 후속 파일에서 최신 snapshot을
출력하면 이 값도 바뀐다. worker teardown은 모든 context의 안전한 증거를 먼저 출력한
뒤 기존 순서로 assertion을 실행하며, 첫 assertion 실패 시 중단하는 동작은 유지한다.
이때 최종 snapshot을 한 번씩 출력하여 앞선 close/disconnect 이후 teardown assertion
전에 완료된 route 실패도 포함한다. 기존 집계 envelope는 다시 출력하지 않는다.

수집 범위는 Playwright JSON report의 test result에 귀속된 stdout이다. 현재 JSON
reporter는 실행 중인 test가 없는 정상 worker 종료의 orphan stdout을 보존하지 않으므로,
그 시점에만 출력된 snapshot은 공식 artifact에 남지 않을 수 있다. 이는 per-test 실패
진단과 구분되는 알려진 수집 한계이며 worker-only orphan 보존은 아직 해결되지 않았다.
`dropped*Count=0`은 수집된 payload의 상한 초과가 없다는 뜻이지 전체 worker 관측의
무누락을 보장하지 않는다. 현재 계약은 별도 reporter·원문 stdout 저장·side channel을
추가하지 않으며, test 종료 이후의 미관측 사건이나 원래 실사용 실패 원인을 추정하지 않는다.

이벤트는 `route-fetch`, `route-fulfill`, `api-request`의 initial/retry/recovered/terminal
단계와 console/pageerror, page close/crash, context close, browser disconnected만
담는다. 종료 event는 한 번씩 기록하며 context close가 disconnect보다 먼저 오는
경우도 보존한다. 관측 listener는 명시적 context 종료 또는 worker fixture 종료 시
해제한다. 실제 관측되지 않은 종료를 추정해 기록하지 않는다. 상대 경과 시간,
closing 여부, 활성 route 수와 고정된 native 오류·브라우저 분류·source kind만
허용한다. native 분류가 `other`이면 하위 전송 원인을 확정할 수 없고, recovered
조회나 재시도 수만으로 해당 요청이 최종 실패 원인이라고 판단하지 않는다.

클리닉 cross-tenant probe는 다른 QA 학원으로 기존 JWT를 보내므로 인증 단계의
정확한 HTTP 401을 기대한다. 현재 `TokenVersionJWTAuthentication`의 tenant binding이
participant 권한 검사보다 먼저 `tenant_mismatch`로 거부한다. 같은 학원 안의
형제 학생 404 및 정상 관리자 예약·재조회 검증은 별개로 유지한다. 여러 거부 status를
허용해 차이를 숨기지 않으며 운영 데이터로 이 격리 검증을 실행하지 않는다.

전송 event의 optional `nativeKind`는 Playwright가 전달한 Error의 첫 줄에서만
고정 signature를 분류한다. `socket-hang-up`, `response-aborted`, `decompression`을
구분하되 이를 `ECONNRESET` 같은 OS code로 추정 변환하지 않는다. Playwright의
오류 직렬화는 Node `code`/`cause`를 보존하지 않으므로 기존 `nativeCode:other`가
서버 원인을 뜻하지 않는다. 원문 message/call log/URL/headers는 저장하지 않는다.

실패 및 recovered route event에만 요청별 ordinal, 컨텍스트 기준 interception 시작 시각,
해당 전송 시도 시작부터 기록까지의 시간을 숫자로 보존한다(fulfill 실패이면 응답 전달
구간도 포함). 기존 `elapsedMs`는 컨텍스트 생성
후 event 시각이며 요청 소요시간이 아니다. page ordinal과 요청 시작/종료 시의
main-frame navigation request/`DOMContentLoaded` 누적 ordinal은 문서 전환 시점을
구분하는 관측값이다. `documentLoadOrdinal`은 실제 관측한 DOMContentLoaded 수이지
문서 identity나 모든 SPA/BFCache 전환의 증명이 아니다. page를 얻지 못하면 null로
남긴다. v1의 이전 snapshot은 이 optional 필드 없이 계속 읽으며 부재/null을 0 또는
정상으로 해석하지 않는다. listener는 기존 종료 경계에서 함께 해제한다.

`reportedTestErrors`는 Playwright가 실제 남긴 오류 순서와 allowlist source/kind만
보존한다. generic matcher의 숫자(점수/ID 포함)를 HTTP status로 추측하지 않는다.
API method+검토된 path+`returned NNN` 형식의 status만 별도로 보존하며 expected는
알 수 없으면 null이다. 영상의 기존 catch는 `video-primary` marker를 failure snapshot
전에 기록하고 원 오류를 다시 throw한다. 기존 finally/close/strict check 순서는
바꾸지 않으므로 나중의 `context-check` 오류가 원 오류를 대체해도 두 안전 관측이
남는다. 이것은 누락된 원 오류를 사후 복구하거나 assertion을 완화하는 계약이 아니다.

공개 영상 실사용도 catch에서 `public-video-primary`와 닫힌 `journeyStage`(로그인,
영역 편집, 등록/공개, 목록/상세, `player-ready`, 편집/숨김, 삭제/재등록)를 기록하고
원 오류를 다시 throw한다. 이 marker는 `public-video-realuse.spec.ts`에서만 허용한다.
finally의 삭제·close·strict 검사는 그대로이며, close가 원 오류를 대체해도 앞선 단계
관측은 남는다. 허용된 공급자 요청 실패에는 `publicProvider`의 고정 provider class,
thumbnail/embed/player 구분, headers/fetch/redirect/fulfill 작업과 실제 HTTP status만
추가한다(headers/fetch는 응답이 없으므로 null). 원문 URL·query·frame URL·header·본문·
오류 메시지/stack은 게시하지 않는다. 공식 parser는 추가 필드/임의 label/잘못된 status를
거부한다. 공급자 허용 범위, redirect 제한, 재시도/재전송과 실패·cleanup 판정은 바뀌지
않으며, 이 진단 추가 자체는 공급자 실패의 원인 규명이나 해결을 의미하지 않는다.

허용된 YouTube embed는 기존 header·credential·부모 origin 검사 뒤, 변경 없는 fetch 직전에
`releaseContextObservation/v1`의 `public-embed-request-identity` (`initial`) 이벤트를 남긴다.
`publicEmbedRequestIdentity`에는 `refererPresent`, `refererMatchesEmbeddingOrigin`,
`originParamMatches` 세 boolean만 담는다. 기준은 검증된 `boundary.webOrigin`이며 Referer에서
기준 origin을 만들지 않는다. 누락·빈 Referer는 present/match가 false, 잘못된 URL·다른 origin·
URL 자격정보는 match가 false다. origin parameter 일치는 기존 embed 허용 조건상 true다.
이는 가로챈 브라우저 요청의 관측이며 실제 wire header나 YouTube 수신을 증명하지 않는다.
HTTP 200인 bot 화면에도 정상 check/close snapshot으로 남고 새 실패 조건을 만들지 않는다.
context별 첫 두 요청만 기록하며 기존 이벤트 128개 상한·drop 계수는 유지한다. 공식 decoder는
해당 공개 영상 spec과 정확한 key/boolean/단계·요청 ordinal을 독립 검증한다. 두 요청 제한은
각 snapshot 안에 적용하므로 동일 이벤트가 정상/close snapshot에 반복되어도 거부하지 않는다.
원문 header·URL·query는 보존하지 않고 fetch/fulfill/redirect·재시도·실사용·cleanup 판정도 유지한다.

격리 development Playwright 자식에만 Node CLI `--max-http-header-size=65536`을 적용한다.
실제 worker가 이 64 KiB 한도를 상속하며, API-only loopback 회귀는 합성 32 KiB 헤더가
기본 16 KiB에서 거절되고 64 KiB에서 전달되며, 64 KiB를 넘으면 계속 거절됨을 확인한다.
이는 실제 공개 공급자 요청에서 관측한 `HPE_HEADER_OVERFLOW`에 대한 한정된 QA 전송
설정이다. provider 응답은 달라질 수 있고 packet/parsed byte 수를 전체 헤더 크기로
해석하지 않는다. `http-header-overflow`만 닫힌 진단으로 보존하고 원 실패는 유지한다.
전역 `NODE_OPTIONS`, 운영 환경, insecure parser, origin/redirect/UA 및 cleanup 정책은
변경하지 않는다. 동일 artifact 실사용과 cleanup 검증은 여전히 배포 조건이다.
공개 영상은 홈페이지 내장 iframe을 유지한다. 1366/390px에서 Play → 미디어 시간 진행
→ Pause를 관측하되, 외부 YouTube 재생 가용성을 앱 배포의 선결조건으로 삼지 않는다.
앱의 두 게시자 등록·저장·reload·게시·검색·상세·수정·숨김·삭제·재등록, 정확
embed origin/path/영상 ID/autoplay·origin 파라미터, 권한·tenant·strict 보안 경계와
cleanup은 모두 계속 필수다. 외부 관측 뒤에도 후반 앱 여정을 반드시 실행한다.
시나리오를 건너뛰거나 Playwright 실패 결과를 성공으로 다시 쓰지 않으며 수업 영상
검증은 변경하지 않는다. 지원 답변이나 외부 시청 전환은 배포 조건이 아니다.

각 폭은 `public-video-availability/v1`의 `publicVideoAvailability`를 하나씩 남긴다.
- `played-paused`: 정확 영상의 실제 시간 진행을 본 다음 실제 Pause와 미디어 정지를
  확인한 경우만 허용한다. 광고·미디어 오류·표시된 오류는 이 성공을 증명하지 못한다.
- `bot-confirmation`: 정확 영상 식별, 표시된 정확한 `bot-check` 안내, playerState -1,
  paused=true·ended=false·readyState=0·현재시간 0, 유한한 시작시간, media error 없음과
  광고 아님이 모두 확인된 별도 결과다. 같은 iframe의 기존 오류 영역과 새 안내 화면에서
  실제 표시된 안내 문구 전체를 대조한다. 숨겨진 안내는 제외하고 외부 본문은 기록하지 않는다.
  재생 성공이나 봇 문제 해결을 뜻하지 않는다.
- `not-demonstrated`: 외부 iframe 안의 재생 준비·Play·Pause 관측에서 재생을 입증하지
  못했다. `phase`는 ready/play/pause, `reason`은 provider-state/observation-timeout/
  control-timeout의 닫힌 값이다. buffering, 광고, 공급자 오류와 미확인 상태를 다른
  결과로 위장하지 않고 snapshot에 보존한다. 미디어가 없으면 playback=null이며,
  있으면 검증된 닫힌 snapshot만 허용한다. 이 결과는 실패 원인이 공급자라고 단정하거나
  사용자의 브라우저에서 재생이 불가능하다는 뜻도 아니다.

provider wait/control은 폭마다 총 60초 예산, 각 호출 최대 30초로 제한한다.
미디어는 단일 nonwaiting DOM query로 읽어 node 교체로 인한 추가 locator wait를 만들지
않는다. 다음 호출·sleep·timeout 후 read는 남은 예산 안에서만 시작한다. provider control의
Playwright TimeoutError만 해당 control 경계에서 기록한다. evaluate/transport/
context crash와 그 밖의 예외는 전파한다. 관측된 identityMatches=false는 즉시 실패하며,
식별을 아직 관측하지 못한 null(미반환/빈 ID 포함)은 재생 성공으로 인정하지 않는다.
관측 뒤 emitter 전에 원 앱 iframe의 연결 유지·단일 개수·가시성·같은 exact src를 다시
검사한다. iframe 제거·교체·숨김이나 잘못된 영상/params는 외부 가용성으로 통과하지 않는다. 외부 요청·redirect·
인증·tenant·strict browser 결함은 기존대로 실패한다. 전체 test의 catch로 앱 오류를
삼키지 않는다. parser는 원 spec의 닫힌 schema/enum/수치만 보존하며 추가 키·중복 폭·
누락·다른 spec·잘못된 관측을 거부한다. 정상 승격은 두 폭의 유효한 관측, 앱 47건 통과,
exact artifact identity와 cleanup0을 요구한다. `public-video-1366.png`,
`public-video-390.png`와 실제 관측을 보존한다. 공개 영상 240초 제한과 retries 0은 유지한다.

`public-video-primary`는 playing/paused 단계에만 optional `playback` 관측을 포함할 수
있다. 원래 판정과 같은 evaluate에서 얻은 paused/ended, ready/network state, 크기,
현재/시작/전체 시간, media error code, ad 상태, player state, identity 일치 여부와
오류 표시/닫힌 오류 분류만 허용한다. 시간은 null 또는 유한한 0..604800초, 크기는
0..16384 정수이며 모든 필드/enum을 emitter와 공식 parser가 검증한다. 추가 key나
잘못된 값이 있으면 emitter는 전체 optional 관측을 빼고 기존 primary marker를 유지한다.
원문 오류·영상 ID·URL·본문은 남기지 않는다. metadata getter/evaluate 예외는 전파하며
외부 가용성 결과로 바꾸지 않는다.
허용된 공급자의 실제 HTTP 400..599 응답은 `route-fetch` 관측으로 남기되 기존대로
한 번 fulfill한다. 응답이 있을 때만 마지막 fetch의 실제 0..30000ms 소요시간을
선택적으로 보존하며, 범위 밖 측정은 생략한다. 이 관측은 새 거절/재시도 조건이 아니다.
같은 두 공개 PNG 이름에는 봇 확인이나 재생 미확인 frame이 담길 수도 있다. 별도 provider
결과는 앱 검증 결과와 구분한다. 실제 앱 오류는 기존 `passed:false` 및
`public-video-primary` 단계로 남기며, 봇 확인 관측을 Play → Pause 성공 증명으로 쓰지 않는다.

첫 수업 복구 검사에서 오류가 나면 `student-parent-learning-realuse.spec.ts`에서만
`firstLessonRecoveryRealuse.ts`의 파일명·행·열을 기록한다. 전체 경로와 오류 원문은 남기지 않는다.

평가 복사 helper도 원 오류를 정리 뒤 그대로 throw하고 `assessment-copy`와
`assessment-copy-cleanup`의 닫힌 단계/kind만 남긴다. 이 두 단계는
`student-parent-assessment-realuse.spec.ts`에서만 허용하며 source 위치는
검토된 `verifyAssessmentCopy.ts` 파일명/행/열만 허용한다. 복사 대상 차시는
생성 즉시 부모 시나리오에 등록하고, 부모가 소유한 강의 수강 등록을 제거해
출결 참조가 정리된 후 삭제한다. 차시 GET 404와 최종 tenant/user/R2/process
cleanup 0 조건을 유지하며 운영의 출결/차시 삭제 보호 규칙을 완화하지 않는다.

수업일 검증도 같은 평가 spec에서 검토된 `verifySessionSchedules.ts` 파일명·행·열과
고정 단계만 남긴다. 단계는 초기 명단, 기본 일정·차시 생성, 관리자 출결·성적 범위,
학생 날짜, 수업일 이동, 충돌·삭제, 정리다. 정리 실패는 별도로 기록하며,
앞선 오류가 있으면 그 오류를 그대로 유지한다. 정리 실패 자체도 검증 실패다.

OMR cleanup의 실제 실패 지점은 remove/verify-absent/archive-action/verify-archive
단계와 기존 expected HTTP status 목록, received status만 기록한다(응답 없는 전송
실패는 null). cross-tenant probe는 실제 받은 status와 `errorCode:null`만 기록하고
본문을 읽지 않고 취소한다. 인증 단계의 exact 401 기대를 다른 status로 넓히지 않는다.
공식 parser는 이 marker의 source spec/schema/enum/status 범위를 검증하고 추가 필드나
원문을 거부한다. 각 종류는 128개로 제한하며 거부/초과는 별도 failure observation
counter로 남긴다. 진단을 거부하거나 수집하지 못해도 원 테스트의 실패는 그대로다.

OMR 실사용 검증은 최초 화면 작업 전에 실제 `/core/me/`의 역할과 안내 상태를
확인한다. 필요한 계정 안내는 정상 확인 버튼으로 완료하고 POST 200 및 재접속 후
완료 상태를 검증한다. 다른 병렬 흐름이 먼저 안내를 완료할 수 있으므로 첫 진입을
항상 미완료로 가정하지 않는다. 이 동선은 안내 UI를 숨기거나 상태를 직접 변경하지
않으며, 기존 업로드·검토·점수 저장·학생/학부모 재조회 조건을 그대로 유지한다.

실제 `/api/v1/clinic/...` 정적 경로와 검토된 동적 `:id` 템플릿 및 `OPTIONS`도
browser/direct-request 진단과 공식 parser에서 같은 allowlist로 보존한다. 이는
OPTIONS 재시도 정책을 바꾸지 않는다: browser route는 기존 GET/HEAD/OPTIONS,
direct APIRequestContext는 기존 GET/HEAD만 한 번 재시도한다. allowlist 밖 경로는
`pathTemplate:null`과 단계별 `unknownPathEventCounts`만 남기며 query·raw path·ID는
출력하지 않는다. unknown 수는 요청 수가 아니라 initial/recovered 등을 포함한
**이벤트 수**다. 각 관측의 이벤트와 legacy transport 진단은 128개까지이며 이후
개수는 `droppedEventCount`/`droppedRequestTransportDiagnosticCount`로 남긴다.
공식 보고서는 관측 128개까지 보존하고 추가 관측 snapshot 누락 수와 잘못된 schema
거부 수를 각각 `droppedContextObservationCount`/`rejectedContextObservationCount`로
기록한다. 추가 필드·허용되지 않은 값·원문 URL/오류·범위 밖 숫자가 있으면 해당
snapshot 전체를 거부한다. 진단의 누락/부재는 성공 증거가 아니며 기존 strict
assertion, 21개 필수 실사용 조건, cleanup0 및 승격 판정을 대체하지 않는다.
영상의 exact playback events/heartbeat/refresh/start/end/renew와
`/api/v1/student/video/videos/:id/playback/`도 관측 템플릿만 허용한다. 이 목록은
API 권한, mutation 허용 또는 재시도 정책과 별개다.

이 경계의 무브라우저 회귀는 `scripts/tests/release-context-observation.test.mjs`와
`scripts/tests/development-release-canary.test.mjs`의 fixture/공식 failure artifact
parser 테스트가 소유한다. snapshot 복사·중복/역순 교체·상한·개인정보 거부,
두 종료 순서·listener 해제, canonical clinic/OPTIONS, mutation 재전송 0 및 기존
500ms 조회 재시도 정책을 검증한다. 로컬 선택 테스트는 공식 real-use gate가 아니다.

로컬 child 제한은 QA operation 240초, tests 105분, tunnel은 tests보다 5분 긴 110분이다. timeout은 TERM 후
5초 뒤 KILL로 강제 종료하고 reap한다(Linux는 소유 process group). AWS metadata CLI도
20초 제한이다. SIGINT/SIGTERM은 작업 중 child를 중단하여 finally를 시도하고 무조건
실패 처리한다. 정리 중 추가 신호는 새 작업을 시작하지 않으며 cleanup 완료를 기다린다.
test child를 기다리는 동안 runner는 60초마다 내용 없는 진행 신호만 출력한다. 이는 CI가
장시간 정상 재생을 무출력 정지로 오인하지 않게 할 뿐 timeout이나 성공 조건을 완화하지 않는다.
고정 QA 및 port-session client의 stdin은 원격 close나 기존 timeout/stop까지 빈 pipe로
열어 두되 어떤 byte도 쓰지 않는다. Session Manager plugin이 닫힌 stdin의 EOF를 정상
종료로 오인해 원격 JSON 전에 끝나는 것을 막기 위한 경계이며, 다른 child의 stdin은 계속
닫혀 있다. stderr 폐기, 메모리 전용 raw stdout, allowlist 증거 규칙은 바꾸지 않는다.
`apiTunnelProcessObservation`은 실제 port-session client 종료 시의 exit code, signal,
stop reason, 경과 시간만 보존한다. 미종료 상태는 null이며 raw 출력·세션 식별자는
포함하지 않는다. 최종 cleanup 뒤 기존 evidence 쓰기에서 함께 저장하며, 관측 callback은
성공 여부나 gate 조건을 변경하지 않는다.
job timeout은 130분이며 main의 후속 push에 의한 자동 취소는 꺼져 있다. 한국어 글꼴 준비 단계는 10분으로 제한한다.
미러 다운로드가 지연되면 QA 데이터 생성 전에 실패하여 실사용 검사와 cleanup 시간을
잠식하지 않게 한다. 글꼴 존재 확인과 전체 실사용·cleanup0 승격 조건은 그대로 유지한다.

GitHub 강제 취소의 짧은 grace, SIGKILL, runner/host 소실, IAM·네트워크 상실에서는
finally 실행·evidence 업로드·tenant cleanup을 보장할 수 없다. 미완료 파일이 있으면
실패 상태가 유지되고, 파일이 없거나 job이 cancelled/failed여도 deploy success 조건을
만족하지 못한다. 서버 Port 세션의 최대 수명은 로컬 tunnel 제한보다 짧아서는 안 된다.
서버 세션 제한과 실제 적용·종료 증거의 정본은
[backend 세션 제한](https://github.com/guswls3028-art/academy-backend/blob/main/docs/operations/persistent-development-runtime.md#세션-제한과-장애-경계)이다.
세션 수명 제한은 tenant 자동 삭제 장치가 아니다. 그런 잔여는 HOLD 상태에서 exact ownership을
검토해 별도 복구해야 하고 capability 분실을 이유로 다른 run의 자원을 자동 채택하지 않는다.
문서의 시간 제한·Linux process-group escalation·실제 AWS 종료 동작은 로컬 Windows
child 종료 회귀나 IAM simulation만으로 검증됐다고 표현하지 않는다.

로컬 경계/실패 회귀는 `scripts/tests/development-release-canary.test.mjs`가 소유한다.
workflow 계약의 failure-first RED→GREEN, 실제 loopback HTTP/Chromium 중계,
추가 업무 method/skip 거부, 누락·retry·오류·cleanup 잔여·잘못된 identity 거부를
검증한다. `--list`는 실행하지 않은 discovery일 뿐 real-use 통과로 인정하지 않는다.
GitHub Ubuntu 24.04 이미지의 기존 AWS CLI/Session Manager plugin을 재사용하고
실행 버전을 출력한다. package/lockfile 변경이나 별도 latest installer는 없다.
학생 본인과 학부모 선택 자녀의 계정, 온라인 시험·과제 제출, 영상 진도,
클리닉 예약·취소와 질문·상담도 같은 배포 artifact의 개발 카나리에서 실행한다.
각 흐름은 저장 성공, reload/relogin 지속 상태와 해당 교사·학생 후속 투영을 확인한다.
장시간 영상의 두 학생 재생·갱신은 병렬로 유지하되, 단일 SSM loopback에 새로고침과
목록 복귀 요청이 동시에 몰리지 않도록 마지막 reload·진도 복원·종료 증명만 직렬화한다.
다른 자녀/tenant 접근 거부는 backend 계약과 함께 검증한다. 실제 메시지 provider는
호출하지 않고 개발용 durable outbox 접수·재시도 상태만 확인한다.
실제 frontend IAM role/document 적용과 21 PASS/0 SKIP/양쪽 cleanup0 증거가 모두 있어야
이 전환 HOLD를 해제할 수 있다.

## 4. 공급망과 변경 관리

- `.github/workflows/`의 외부 action은 모두 이동 가능한 major tag가 아니라
  검증한 40자 commit SHA로 고정한다. 주석의 major version은 업데이트 맥락일
  뿐 실행 입력이 아니다.
- `.github/dependabot.yml`은 pnpm/npm과 GitHub Actions 업데이트 PR을 매주
  만든다. React/React DOM과 타입, Tiptap 확장군은 각 런타임 묶음으로 함께
  갱신하고, 나머지 런타임·개발 의존성과 Actions의 minor/patch는 각각 묶어서 CI 중복을
  줄인다. lockfile 변경은 secretless route-mock을 포함한 dependency 검증을
  통과해야 merge하며, Dependabot에 deployment나 E2E credential을 제공하지
  않는다.
- Vite 8부터 운영 build는 Lightning CSS의 엄격한 문법 검증을 통과해야 한다.
  다중 `background-image`의 `!important`는 선언 끝에 한 번만 두며, 각 레이어
  사이에 넣지 않는다. 이 규칙은 모든 학생 테넌트 테마에 동일하게 적용한다.
  Rolldown 청크 경계는 `build.rolldownOptions.output.codeSplitting`이 소유한다.
  React core·아이콘·HEIC·Excel 경계만 우선 고정하고, Ant Design과 rc 계열은
  Rolldown의 기본 공유 모듈 그래프에 맡긴다. Ant Design에 별도 `maxSize` group을
  강제하면 내부 순환 의존이 여러 청크로 갈라져 초기 로드가 실패할 수 있다.
  PR의 closed-proxy gate는 route mock 뒤 실제 production bundle을 다시 빌드하고
  preview에서 `/promo`를 strict browser로 부팅해 pageerror와 빈 root를 차단한다.
- [GHSA-qwww-vcr4-c8h2](https://github.com/advisories/GHSA-qwww-vcr4-c8h2)는
  `react-router >=7.12.0 <8.3.0`의 실험적 RSC server action 경로에 영향을
  주며 공식 수정 버전은 8.3.0이다. 앱은 `BrowserRouter`/`Routes` 기반 SPA로
  RSC entry, server action, `@react-router/dev`, RSC router API를 사용하지
  않지만 audit 경고를 숨기지 않고 React/React DOM 19.2.7 및 `react-router`
  8.3.0으로 전환했다. v8은 Node 22.22 이상과 ESM을 요구하며 DOM 라우팅 API도
  `react-router-dom`이 아닌 `react-router`에서 가져온다. RSC 또는 framework
  mode 도입은 이 SPA 계약의 변경이므로 별도 보안·배포 검토가 필요하다.
- 현재 브라우저 라우터는 `react-router` 8.5.1이다. 8.4.0에 적용되는
  [GHSA-2rq8-3rm6-2w8f](https://github.com/advisories/GHSA-2rq8-3rm6-2w8f)와
  [GHSA-qhgm-jj2j-75wj](https://github.com/advisories/GHSA-qhgm-jj2j-75wj)의
  수정 버전이며, PR에서 워크스페이스 라우팅과 브라우저 화면 이동을 검증한다.
- `quality-check`는 lockfile 설치 직후 `pnpm audit --prod`를 차단 게이트로
  실행한다. production dependency advisory가 생기면 preview와 운영 배포로
  진행하지 않으며 audit ignore나 취약 버전 override로 통과시키지 않는다.
- ExcelJS 4.4의 공개 API와 브라우저 XLSX 경로를 유지하면서 Node ZIP 의존성은
  `exceljs>unzipper` 0.12.5, `archiver-utils>glob` 15.0.20,
  `readdir-glob>minimatch` 11.0.25로 고정한다. 두 archiver-utils 경로에서
  glob의 동기 API와 파일 제외 규칙을 함께 검증한다. glob 15에는 제거한
  `glob@14>minimatch` 고정을 적용하지 않고 glob이 요구하는 호환 버전을
  잠금 파일로 관리한다. `follow-redirects`는 1.16.2로
  고정해 다른 JavaScript 실행 영역에서 받은 민감 헤더 목록도 유지한다.
  보안 검사 다음의 `Excel dependency compatibility`는 재귀·한글·확장자·제외
  패턴과 XLSX 셀·날짜·수식·병합·스트리밍 ZIP 왕복을 확인한다. 실패 시 배포를
  중단하고 해당 의존성 조합을 수정하며 audit 예외로 넘기지 않는다.
- TypeScript ESLint의 `@typescript-eslint/typescript-estree>minimatch`는
  11.0.25로 고정한다. 기존 10.2.6의 패턴 증폭 문제
  ([GHSA-g3hv-75wg-m249](https://github.com/isaacs/minimatch/security/advisories/GHSA-g3hv-75wg-m249))를
  수정하며, 소비자가 사용하는 named `minimatch` API와 Node 22 범위를 유지한다.
  이전 major를 사용하는 ESLint·OpenAPI 소비자까지 일괄 교체하지 않는다.
  전체 의존성 감사에 남는 이전 major 경고를 숨기거나 해결된 것으로 보고하지
  않으며, 필수 lint·타입·build·브라우저 CI로 통합 호환성을 검증한다.
- ESLint와 OpenAPI 타입 생성 도구가 사용하는 `js-yaml`은 과도한 메모리 사용 문제
  ([GHSA-2xrw-5p2q-h55j](https://github.com/advisories/GHSA-2xrw-5p2q-h55j))를
  수정한 4.3.3으로 고정한다. 이 개발 의존성은 `pnpm audit --prod` 범위 밖이므로
  변경 시 전체 `pnpm audit`와 `pnpm lint`, `pnpm api-types:check`로 확인한다.
- 2026-09-20 개발 도구 전이 의존성의 최소 수정 버전을 `js-yaml` 4.3.2
  (GHSA-2883-xcg3-v3hh), `browserslist` 4.28.7 (GHSA-73wf-gq98-2v4g),
  `baseline-browser-mapping` 2.11.0 (GHSA-w5vr-8v7q-w6rv), `nanoid` 3.3.18
  (GHSA-2v37-7h3g-55p8)로 고정했다. Browserslist의 요구 범위에 맞춰
  caniuse-lite/electron-to-chromium/node-releases 데이터도 갱신했다.
  개발 의존성을 포함한 전체 `pnpm audit` 0건과 lint/API 타입 생성/typecheck/build,
  실제 bundle 부팅을 검증했다. 이 증거와 위 CI의 production-only audit는 구별한다.
- workflow 기본 token은 `contents:read`다. 프론트 배포는 GitHub contents
  write 권한을 사용하지 않는다.
- Cloudflare token 교체는 새 token을 해당 environment에 저장하고 preview,
  production deploy, 강제 실패 rollback을 모두 확인한 뒤 이전 global key를
  폐기한다.

## 5. 검증

```powershell
pnpm guard:e2e-safety
pnpm guard:runtime-recovery
pnpm audit --prod
pnpm typecheck
pnpm build
pnpm test:e2e:visual-audit
```

`.github/workflows/visual-audit.yml`은 매주 토요일 04:00 KST와 수동 dispatch에
실제 운영 route surface를 읽기 전용으로 렌더한다. 관리자 desktop/390px,
학생 desktop/390px, 선생님 390px, promo, system, tenant landing, developer의
9개 scope를 한 job에서 완전 직렬 실행해 checkout·의존성·Chromium 설치를 한 번만
수행한다. 운영 쓰기 플래그와 재시도는 항상 0이며 각 route의 screenshot, trace와
HTML report를 하나의 run artifact로 14일 보존한다.
실패는 빈 화면·오류 문구·design token/font 누락·control 잘림/겹침·가로
overflow·escaped HTML 중 어느 route에서 발생했는지 artifact로 추적한다.

workflow 변경은 YAML parse, 모든 `uses:`의 40자 SHA, secret 이름과 environment
binding, PR safe allowlist, production rollback 경로를 함께 검토한다. 로컬
`pnpm test:e2e:gate`가 production API를 가리키면 인증 외 mutation이 없어야
한다.

## 6. backend와 함께 배포되는 사용자 여정

backend와 frontend를 함께 바꾼 제품 작업은 두 저장소를 하나의 Git
transaction처럼 취급하지 않는다. 각 저장소의 exact SHA와 공식 release run이
독립적으로 성공한 뒤 backend 소유
[`change-risk-and-release-bundle.md`](https://github.com/guswls3028-art/academy-backend/blob/main/docs/operations/change-risk-and-release-bundle.md)의
fail-closed readback으로 pending approval, backend manifest·Dynamo lock,
frontend 운영 `version.json`을 함께 검증한다. 검증 결과를 별도 mutable queue나
릴리스 SSOT로 저장하지 않는다.

## 7. 과거 development-canary 사고 기록의 범위

2026-09-07~09-19의 정체 조사와 임시 OMR 제외 기록은 당시 상태를 담은
**historical-only** 자료다. 상세 원문은 이 파일의 Git 이력에서 확인한다.
당시의 "운영 미반영", "non-gating", 재실행 대기 또는 통과 수는 현재의
실행 지시·배포 승인·합격 증거로 재사용하지 않는다.

현재 OMR은 `playwright.development-release.config.ts`와
`scripts/run-development-release-canary.mjs`의 필수 개발 canary에 포함된다.
현재 배포는 위 실행 계약의 동일 artifact 검증·cleanup zero를 모두 충족해야 하며,
3.1의 IAM/SSM 전환 HOLD와 실제 적용·실사용·정리 증거에 관한 해제 조건은 유지한다.

과거 조사에서 남긴 만료 `ScoreEditDraft`의 삭제 차단, 참조 무결성 차단의
403 응답, playback/OMR transport 원인 미확정은 해결됐다고 간주하지 않는다.
이들은 최신 재현이 필요한 역사 발견이며, 후속 우선순위·재현·완료 판정은
[현재 안정화 실행 계획](https://github.com/guswls3028-art/academy-backend/blob/main/docs/refactor/hardening-plan.md)에서
추적한다. 과거 증상만으로 현재 장애나 원인을 확정하지 않는다.

### 출결 XLSX 실제 다운로드 검증

학생·학부모 학습 real-use는 소유한 합성 학생 두 명과 강의/차시만 사용해
1366px/390px의 출결 엑셀 다운로드 버튼을 실행한다. 생성 응답의 강의 ID와
고유 작업 ID를 확인하고 실제 Tools/R2 XLSX의 학생명 `=1+1`, `#N/A`,
차시명 `=1+1`, 전화번호 앞자리 0, 출결 상태가 수식/오류가 아닌 문자열로
보존되는지 읽는다. 임시 이름은 finally에서 복원하고 API로 재조회한 후
기존 학생·부모 화면 검증을 계속한다. 기존 47건 및 최종 cleanup 0을 유지한다.
합성 데이터만 담은 attendance-export-1366/390.png와 attendance-1366/390.xlsx는
development-release-evidence에 명시적으로 업로드해 화면과 실제 파일을 재검토한다.

브라우저 다운로드 허용은 성공한 출결 POST로 받은 최대 두 작업과 해당
강의 ID/개발 테넌트/정확한 XLSX 파일명에 묶는다. 서명 R2 GET의 MIME,
RFC 5987 파일명, 만료, ZIP 바이트를 확인하며 인증 헤더·본문·리디렉션·다른
테넌트/작업/파일은 거부한다. 기존 급여 XLSX와 같은 경계를 재사용한다.

## 역할별 앱 파일 접근

공개 홈페이지, 로그인, 공개 자료와 공통 라이브러리는 로그인 전에 사용할 수 있다. 운영 빌드는 실제 모듈 의존 관계를 따라 관리자·교직원, 학생·학부모, 개발 콘솔과 게시자 화면의 파일 권한을 분류한다. 구형 브라우저 번들, CSS와 별도 워커도 같은 배포 경계에 포함한다. 여러 앱이 공동 사용하는 파일은 해당 역할이 공유한다.

로그인한 브라우저는 같은 출처에서 짧은 파일 접근 자격을 발급받는다. Pages Function은 지정된 Academy API로 도메인과 학원, 현재 계정의 역할을 확인한다. 게시 전용 화면에는 서버의 게시 권한이 추가로 필요하다. 로그인 세션 세대, 호스트, 만료 시각을 서명하고 HTTP 전용 쿠키로 전달한다. 자격은 최대 90초이고 원래 액세스 토큰의 만료 시각을 넘지 않는다. 로그아웃 또는 계정 교체로 브라우저의 기존 세대 연결이 제거된다. 학생 지원창은 위임된 학생 지원 세션에 별도 자격을 사용한다. 브라우저에서 받는 정상적인 화면 파일은 해당 권한을 가진 사용자가 보관할 수 있다.

Pages는 등록되지 않은 빌드 파일과 권한이 없는 요청을 거절한다. 보호된 응답에는 브라우저와 CDN 모두 저장 금지를 적용한다. 서비스 워커 업데이트는 종전 로컬 셸 캐시를 정리한다. 인증 또는 게시 권한 서비스 장애 시 재시도로 회복하며 정적 파일로 대체하지 않는다. 배포 job은 해당 preview 또는 production 환경에 서명용 secret binding이 있는지와 Functions fail-closed 설정을 확인한다. Cloudflare가 두 환경에 같은 장애 시 차단 설정을 요구하므로 설정 요청 하나에 양쪽 값을 함께 보낸다. 서명 키는 배포 대상 환경에만 추가한다. 최초 생성하는 환경별 서명 키는 Git, 클라이언트 파일, 로그에 기록하지 않는다.

개발 릴리스 검증은 승격 대상 산출물의 파일 권한표와 같은 검사 코드를 사용한다. 합성 관리자·학생의 정상 로그인·새로고침, 비로그인 및 반대 역할의 파일 요청, 로그아웃 이후 접근을 확인한다. 운영 전파 검증은 동일 배포의 공개 파일 성공과 보호 파일의 익명 거절을 함께 요구한다. 예전 배포에서 이미 전달된 파일은 회수할 수 없다. 이 통제는 소스 저장소 공개 범위 및 과거 배포 고정 주소의 별도 접근 정책과 함께 검토한다.

이 보호 방식 이후의 후보 검증은 전용 Pages 프로젝트 `academy-frontend-role-preview`에서 수행한다. 기존 `academy-frontend` 프로젝트는 운영 학원 도메인과 롤백 이력을 유지한다. 이 프로젝트의 기본 Pages 주소 및 고정 배포·브랜치 주소는 Cloudflare Access에서 차단한다. 신규 검증 프로젝트에 보호 방식 도입 전 빌드를 올리지 않는다. 검증 프로젝트는 사용자 데이터나 도메인 연결이 없으며, 승인된 동일 산출물을 기존 운영 프로젝트로 승격한다.

### 배포 파일과 AI 학습 수집 범위

`pnpm build`는 Vite의 외부·인라인·숨김 소스맵 생성을 거부한다. SPA 후처리 뒤 `scripts/check-publish-files.mjs`가 업로드 대상 `dist/` 전체를 검사한다. 앱 파일은 빌드 권한표와 일치해야 하며, 정적 파일은 명시한 루트 파일과 용도별 미디어·라이선스 경로만 허용한다. 소스맵 지시문·응답 헤더, 경로 밖의 파일, 링크, 일반 압축 백업은 빌드 실패로 처리한다. OCR용 언어 데이터는 지정된 이름만 허용한다. 앱의 실행 권한 판정은 기존 역할별 권한표가 담당한다.

실패 시 출력된 상대 경로를 확인하고 원본·디버그 자료를 배포 입력에서 제외한다. 의도한 신규 공개 파일이면 사용처와 공개 가능 여부를 검토하고 허용 범위와 `scripts/tests/check-publish-files.test.mjs`를 함께 갱신한다. `pnpm build`를 다시 실행해 통과한 동일 산출물만 승격한다. 검사 범위는 파일 종류와 소스맵 참조이며, 허용된 미디어의 내용까지 판별하지는 않는다.

학원별 `/robots.txt`와 정적 대체 파일은 GPTBot, ClaudeBot, Google-Extended에 앱 파일·업무 화면·사용 안내 자료의 학습용 수집 제외 의사를 표시한다. 일반 검색의 로그인·홍보 페이지 규칙과 학원별 사이트맵은 유지하고 개발 콘솔은 전체 수집을 거부한다. `e2e/pwa-branding-contract.spec.ts`로 두 응답의 규칙과 학원별 사이트맵을 확인한다. 캐시 유효기간은 24시간이다. 이 요청은 수집자가 준수하는 경우에만 적용된다. GitHub 저장소, 사용자 직접 다운로드 및 기존 복사본에는 영향을 주지 않는다.

### 공개 파일의 정적 제공

로그인 전부터 필요한 공개 파일은 같은 빌드의 권한표와 실제 파일명으로 선별한다. HTML에서 참조하는 현대·구형 브라우저 진입 파일과 그 의존성을 우선하고, 남은 규칙 수만큼 여러 화면이 공유하는 공개 파일을 추가한다. 빌드는 Pages의 경로 규칙과 헤더 규칙 한도를 각각 지키며 `dist/_routes.json`과 `dist/_headers`를 함께 생성한다. 선택한 해시 파일은 Functions를 호출하지 않고 1년간 immutable로 제공한다. 버전 정보는 저장하지 않는다. 세 서비스 워커와 공통으로 사용하는 공개 파일 `/pwa-navigation.js`는 각각 정적 경로에서 재검증한다. 기존 OMR 정적 경로도 유지한다.

학생·학부모 홈, 교직원 업무 화면과 두 역할이 공유하는 화면에서 함께 읽는 작은 모듈은 `scripts/asset-access.mjs`의 목록별로 묶어 요청 수를 줄인다. 의존 모듈을 자동으로 묶지 않는다. 실제 빌드에서 각 묶음의 접근 역할이 달라지거나 묶음을 통과하는 정적 순환 참조가 생기면 빌드를 중단한다. 이때 해당 모듈을 분리하고 `pnpm build`와 `pnpm test:e2e:bundle-smoke`로 일반·구형 브라우저의 진입과 재접속을 확인한다.

선택하지 않은 공개 파일과 모든 보호 파일은 기존 Pages 검사 경로를 유지한다. 파일 접두어나 확장자로 역할 검사를 생략하지 않는다. 학원별 HTML, 앱 세션 발급, 복습 영상 승인과 일반 영상 CDN 서명은 변경하지 않는다. API·데이터 이전은 없다.

`pnpm build`의 분류·한도 테스트와 배포 산출물로 경로와 헤더가 일치하는지 확인한다. preview와 운영에서 공개 진입 파일의 MIME·캐시와 버전 일치, 비로그인 보호 파일 거부, 개발 검증에서 역할별 접근과 로그아웃을 확인한다. 경로·헤더가 일치하지 않으면 승격을 중단하고 기존 Pages 절차로 직전 정상 배포 전체를 복원한다.

Cloudflare 무료 한도는 [Pages Functions와 Workers가 공유](https://developers.cloudflare.com/pages/functions/pricing/)한다. 사용량 경고 시 UTC 자정부터 계정의 `pagesFunctionsInvocationsAdaptiveGroups`와 `workersInvocationsAdaptive` 요청 합계를 함께 확인한다. 표본 집계에는 오차가 있다. 배포 검증과 정상 이용에 필요한 여유를 함께 확인하고 기존 권한 검사와 실패 시 차단 정책을 유지한다.

Academy 웹 호스트의 WAF 규칙 `academy_exclude_unused_probe_paths`는 앱에서 쓰지 않는 WordPress·서버 설정 탐색 주소를 Pages 실행 전에 차단한다. API·동영상 CDN과 개발 콘솔은 대상에서 제외한다. 운영에서 해당 호스트의 `/wp-login.php`는 403, `/version.json`은 현재 배포 버전으로 응답하는지 확인한다. 별칭은 정식 호스트로의 이동 후 확인한다. 오탐이 확인되면 해당 존에서 이 규칙의 경로 또는 호스트를 좁히고 정상 요청을 다시 확인한다.

정적 버전 확인이 끝나도 preview의 Functions에 새 파일 권한표가 아직 도착하지 않을 수 있다.
현재 산출물에서 고른 교직원·학생 전용 JS 두 파일은 각각 익명 요청이 403이어야 한다.
같은 preview URL이 404를 반환한 경우에만 파일별 60초 이내, 최대 12회까지 확인한다.
200·리디렉션·그 밖의 오류나 지속된 404는 승격을 중단한다.
두 파일이 거부된 뒤에도 세션 경로만 늦게 도착할 수 있다. 같은 미리보기 호스트에
동일 출처 Origin으로 인증 정보 없이 `GET /__app-session`을 요청해 메서드 거부
405와 앱 쿠키 미발급을 확인한다. 앱 쿠키가 없는 404에만 60초 이내 최대 12회까지
확인한다. 다른 상태나 쿠키 발급, 통신 오류는 즉시 중단한다.
이후 같은 호스트에 `POST /__app-session`을 한 번만 요청한다.
이 검사는 403이면서 앱 쿠키가 없어야 통과하며, 404도 즉시 실패한다.
운영 검증은 그대로 유지한다. `scripts/tests/asset-access.test.mjs`가 실제 검사 구문을 모의 응답으로 실행한다.
