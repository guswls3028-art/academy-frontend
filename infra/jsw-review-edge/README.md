# 정성원영어 개발 호스트의 API와 복습 영상

`wrangler.toml`은 `dev.xn--oj4bo6fugp3an0c.com`의 두 경로만 소유한다. 정적 페이지의 Pages 배포, 일반 영상의 서명 검증, 격리 Django의 실행은 각각 별도 배포 단위다.

| 개발 호스트 경로 | 대상과 권한 |
| --- | --- |
| `/api/*` | `/api/v1/` 아래 허용한 요청을 고정 HTTPS 원본 `origin-jsw-review.xn--oj4bo6fugp3an0c.com`에 전달한다. Django가 사용자와 역할을 인증한다. 내부·결제·개발 관리·테넌트 관리 API, 다른 테넌트 지정은 404로 종료된다. |
| `/review-media/*` | 기존 Pages의 복습 영상 처리기가 동일한 전용 Django에서 매 요청의 재생 권한을 확인한다. 조각은 승인 응답이 지정한 계정의 서명 URL로 읽으며 범위는 `academy-development-jsw-review/tenants/12/video/hls/` 아래의 해당 자산이다. R2에는 바이트 범위만 전달한다. |
| `/media/*` | 백엔드 저장소의 `infra/cdn_worker/wrangler.jeongseongwon-review.toml`에 따라 전용 버킷과 일반 영상 서명을 검사한다. |
| 기타 앱 경로 | 개발 브랜치의 정적 Pages 앱이 처리한다. 앱 빌드의 API와 미디어 주소는 두 값 모두 개발 호스트를 지정한다. [테넌트 브랜딩](../../docs/TENANT-BRANDING.md) |

## 원본과 바인딩

1. 원본 전용 TLS 호스트만 별도로 준비하고 Tunnel의 해당 호스트를 로컬 프록시에 연결한다. 호스트가 없는 요청과 Tunnel의 나머지 경로는 닫는다. 원본 요청에서 서비스 토큰 검증을 먼저 완료한 뒤에만 전용 Django로 전달한다. 원본이 직접 반환하는 401 또는 403과 개발 호스트를 통한 합성 로그인을 각각 확인한다.
2. 승인된 비밀 저장소에서 생성한 32바이트 암호학적 난수를 소문자 64자리 hex로 저장한다. 동일 값을 Worker secret `JSW_ORIGIN_TOKEN` 및 로컬 검증기에 주입한다. 로컬 프록시는 `X-Jsw-Review-Origin-Token`을 검증한 직후 제거하고, 클라이언트 전달 헤더를 삭제한 뒤 `Host: dev.xn--oj4bo6fugp3an0c.com`, `X-Forwarded-Proto: https`를 직접 설정한다. Django 연결은 설정된 전용 프록시 IP에서만 받는다. 토큰과 인증 헤더, 서명 URL은 로그에 기록하지 않는다.
3. Worker 일반 변수 `JSW_R2_HOST`는 개발 전용 버킷이 위치한 계정의 `<32자리 계정 ID>.r2.cloudflarestorage.com`이다. 게시마다 승인된 계정 값으로 `--var JSW_R2_HOST:<호스트>`를 지정한다. Worker에 R2 API 키는 필요 없다. Django의 파일 저장 자격 증명은 전용 버킷 한정 자격 증명을 사용한다.
4. 전용 Worker의 `workers.dev`와 preview URL은 설정에서 비활성화한다. 정해진 개발 호스트의 두 경로를 fail-closed로 연결하고, 원본 검증·전용 바인딩·Django의 tenant 12 응답을 확인한 후 개발자에게 공개한다. 일반 Pages 배포에는 이 Worker를 포함하지 않는다.

전용 Worker는 요청의 목적지, 전달 헤더, 개발 세션·CSRF 쿠키를 제한한다. Django가 반환하는 JSON 오류와 재시도 정보는 클라이언트에 전달한다. 다른 사이트·관리 경로로의 리디렉션, 원본 연결 실패, API 자리에 반환된 HTML은 빈 502를 반환한다. 비밀 바인딩 누락은 503이며, R2 호스트 변수 오류는 복습 영상 경로에서 503이다. 문제 발생 시 원본의 내부 HTTP 상태, Worker 바인딩과 전용 경로부터 복구한 다음 같은 합성 요청을 다시 실행한다.

## 게시 전 로컬 검사

이 디렉터리에서 실행한다. 첫 명령은 업로드 없이 실제 배포 번들을 작성한다. 다음 명령은 해당 번들과 실제 복습 영상 처리기를 대상으로, 발신 요청을 프로세스 내부 합성 응답으로 대체하여 검사한다.

```sh
npx wrangler@4.93.1 deploy --dry-run --config wrangler.toml --outdir dist
node --test worker.test.mjs
npm exec --yes --package=wrangler@4.93.1 -- node --test worker.runtime.test.mjs
```

공개 전에는 개발 호스트의 로그인·쿠키, 권한 있는 파일 제출, 허용된 영상 조각의 206 응답을 확인한다. 정적 JS 경로와 일반 `/media/` 경로는 각자의 배포 단위로 처리되는지 확인한다.
