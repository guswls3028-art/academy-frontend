# 정성원 검수용 Pages

별도 Direct Upload 프로젝트 `academy-jsw-review`에서 기존 Pages Functions와 정적 빌드를 배포한다. 검수 Worker가 컴파일한 Pages Function과 같은 빌드의 파일 권한 지도를 사용하여 모든 경로를 처리한다. 검수 도메인의 브라우저 화면만 이 프로젝트가 처리한다. 기본 Pages 주소, 운영 도메인, 전용 Worker가 받아야 할 API·영상 경로는 404를 반환한다. API 및 미디어 경계는 [검수 Edge 설정](../jsw-review-edge/README.md)을 따른다.

검수 전에 `node --test infra/jsw-review-pages/gate.test.mjs`를 실행하고 패키징된 동일 파일로 PC·390px 브라우저와 실제 개발 API를 확인한다. 배포 후 `/version.json`의 커밋, 정적 자산 지문, 두 역할의 로그인과 권한, Pages 기본 주소의 거절을 다시 확인한다.

역할별 화면 파일은 이 프로젝트의 빌드와 Pages Worker가 함께 보호한다. 같은 커밋에서 `pnpm install --frozen-lockfile`과 `pnpm build:jsw-review`를 실행한다. 빌드 명령은 Git SHA와 검수 전용 API·미디어 주소를 지정하고 모든 번들 파일의 역할을 확인한다. 지도를 포함한 `dist/_worker.js`와 모든 경로를 포함하는 `dist/_routes.json`을 생성하며, 업로드할 Worker로 익명·역할별 접근을 검사한다. 배포 대상은 이 명령이 완성한 `dist/` 전체다.

검수 Pages의 서비스 바인딩 `JSW_REVIEW_API`는 검수 전용 Worker `academy-jsw-review-api`로 연결한다. Pages 환경의 비밀 바인딩 `ACADEMY_APP_ASSET_SIGNING_KEY`에는 배포 전용 난수 키를 설정한다. 검수 도메인의 `POST /__app-session`은 같은 출처, `jeongseongwon-lab`과 현재 로그인 토큰을 확인하고 검수 API의 `/api/v1/core/me/`가 반환한 역할로 짧은 서명 쿠키를 발급한다. 서비스 바인딩 또는 서명 키가 없으면 발급이 503으로 끝나며 화면에서 재시도할 수 있다. 원장·교직원은 업무 화면, 학생·학부모는 학생 화면 파일을 받는다. 로그아웃하면 기존 화면 파일의 권한도 사라진다. 전용 API·일반 영상·복습 영상 경로는 기존 Worker가 소유한다.

이 산출물은 검수 Pages 기본 주소와 배포별 주소에서 404를 반환한다. 예전 배포의 주소와 캐시 상태는 해당 배포에서 별도로 확인한다. 역할별 JS·CSS·작업자 파일에는 브라우저 및 CDN 저장을 금지한다. 배포 전 익명 거절, 각 역할의 로그인·새로고침·로그아웃, 교차 역할 거절과 기존 검수 기능을 PC·390px에서 확인한다. 빌드 검증의 채팅과 분석표 브라우저 시나리오는 정적 파일을 HTTP 루프백 미리보기로 제공하고 `JSW_PACKAGED_REVIEW=1`을 지정하면 같은 패키지의 Worker와 격리 계정을 사용한다.

**배포 환경과 산출물 지문.** Pages 프로젝트의 `deployment_configs.production.fail_open`과 `deployment_configs.preview.fail_open`은 모두 `false`여야 한다. 두 환경의 이 값은 같은 설정 요청에 포함하고, 배포할 환경에서 서비스 바인딩과 서명용 secret의 이름·유형을 확인한다. 업로더는 빌드 시점의 Git SHA를 `CF_PAGES_COMMIT_SHA`와 `GITHUB_SHA`에, 검수 호스트를 `VITE_API_BASE_URL`에, 그 호스트의 `/media`를 `VITE_MEDIA_CDN_BASE`에 적용한 동일 산출물을 사용한다. `pnpm build:jsw-review`가 이 값을 자동으로 설정한다. `node infra/jsw-review-pages/fingerprint.mjs dist`는 기존 검수 업로더와 같은 순서로 파일별 SHA-256과 상대 경로를 결합해 전체 SHA-256을 다시 계산한다. 검증한 디렉터리를 Wrangler 4.93.1로 `academy-jsw-review` 프로젝트에 Direct Upload하고, 배포 ID·Git SHA·산출물 지문을 기록한다.

실제 검수 계정으로 배포 전에 확인할 때는 지문을 검증한 산출물과 서비스 워커를 차단한 새 Playwright BrowserContext를 준비한다. `infra/jsw-review-pages/qa-adapter.mjs`에서 가져온 `await installReviewPackage(context, distDirectory)`를 탐색 전에 실행한다. 어댑터는 검수 호스트의 앱 요청에만 패키지 Worker를 적용하며 API·영상 요청과 사용자 인증은 검수 전용 서비스에서 처리한다. 파일 접근 검사는 이 컨텍스트의 페이지에서 같은 출처로 요청한다.
