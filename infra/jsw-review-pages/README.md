# 정성원 검수용 Pages

별도 Direct Upload 프로젝트 `academy-jsw-review`에서 기존 Pages Functions와 정적 빌드를 배포한다. Functions 컴파일 결과를 `reviewPages(compiledFunctions)`로 감싸고 모든 경로에 적용한다. 검수 도메인의 브라우저 화면만 이 프로젝트가 처리한다. 기본 Pages 주소, 운영 도메인, 전용 Worker가 받아야 할 API·영상 경로는 404를 반환한다. API 및 미디어 경계는 [검수 Edge 설정](../jsw-review-edge/README.md)을 따른다.

검수 전에 `node --test infra/jsw-review-pages/gate.test.mjs`를 실행하고 패키징된 동일 파일로 PC·390px 브라우저와 실제 개발 API를 확인한다. 배포 후 `/version.json`의 커밋, 정적 자산 지문, 두 역할의 로그인과 권한, Pages 기본 주소의 거절을 다시 확인한다.

역할별 화면 파일은 이 프로젝트의 빌드와 Pages Worker가 함께 보호한다. 같은 커밋에서 `pnpm install --frozen-lockfile`과 `pnpm build:jsw-review`를 실행한다. 빌드 명령은 Git SHA와 검수 전용 API·미디어 주소를 지정하고 모든 번들 파일의 역할을 확인한다. 지도를 포함한 `dist/_worker.js`와 모든 경로를 포함하는 `dist/_routes.json`을 생성하며, 업로드할 Worker로 익명·역할별 접근을 검사한다. 배포 대상은 이 명령이 완성한 `dist/` 전체다.

검수 Pages의 서비스 바인딩 `JSW_REVIEW_API`는 검수 전용 Worker `academy-jsw-review-api`로 연결한다. Pages 환경의 비밀 바인딩 `ACADEMY_APP_ASSET_SIGNING_KEY`에는 배포 전용 난수 키를 설정한다. 검수 도메인의 `POST /__app-session`은 같은 출처, `jeongseongwon-lab`과 현재 로그인 토큰을 확인하고 검수 API의 `/api/v1/core/me/`가 반환한 역할로 짧은 서명 쿠키를 발급한다. 서비스 바인딩 또는 서명 키가 없으면 발급이 503으로 끝나며 화면에서 재시도할 수 있다. 원장·교직원은 업무 화면, 학생·학부모는 학생 화면 파일을 받는다. 로그아웃하면 기존 화면 파일의 권한도 사라진다. 전용 API·일반 영상·복습 영상 경로는 기존 Worker가 소유한다.

검수 Pages 배포의 기본·과거 주소는 검수 도메인 밖에 있으므로 404를 유지한다. 역할별 JS·CSS·작업자 파일에는 브라우저 및 CDN 저장을 금지한다. 배포 전 익명 거절, 각 역할의 로그인·새로고침·로그아웃, 교차 역할 거절과 기존 검수 기능을 PC·390px에서 확인한다. 빌드 검증의 채팅과 분석표 브라우저 시나리오는 정적 파일을 HTTP 루프백 미리보기로 제공하고 `JSW_PACKAGED_REVIEW=1`을 지정하면 같은 패키지의 Worker와 격리 계정을 사용한다.
