# 정성원 검수용 Pages

별도 Direct Upload 프로젝트 `academy-jsw-review`에서 기존 Pages Functions와 정적 빌드를 배포한다. Functions 컴파일 결과를 `reviewPages(compiledFunctions)`로 감싸고 모든 경로에 적용한다. 검수 도메인의 브라우저 화면만 이 프로젝트가 처리한다. 기본 Pages 주소, 운영 도메인, 전용 Worker가 받아야 할 API·영상 경로는 404를 반환한다. API 및 미디어 경계는 [검수 Edge 설정](../jsw-review-edge/README.md)을 따른다.

검수 전에 `node --test infra/jsw-review-pages/gate.test.mjs`를 실행하고 패키징된 동일 파일로 PC·390px 브라우저와 실제 개발 API를 확인한다. 배포 후 `/version.json`의 커밋, 정적 자산 지문, 두 역할의 로그인과 권한, Pages 기본 주소의 거절을 다시 확인한다.
