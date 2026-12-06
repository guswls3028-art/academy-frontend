@echo off
setlocal
chcp 65001 >nul
title Academy Frontend (9999 로컬 개발)
color 0B

pushd "%~dp0" || exit /b 1
if not exist "package.json" (
  echo [오류] package.json 이 없습니다. 경로를 확인하세요: %CD%
  pause
  popd
  exit /b 1
)

if exist "node_modules\.bin" set "PATH=%CD%\node_modules\.bin;%PATH%"

echo ========================================
echo   Academy Frontend - 9999 로컬 개발
echo ========================================
echo   폴더: %CD%
echo   로그인: http://localhost:5174/login/9999
echo   통합 업무 화면: http://localhost:5174/workspace
echo ========================================
echo.

where.exe pnpm >nul 2>&1
if errorlevel 1 (
  call npm run dev
) else (
  call pnpm dev
)
set "devExit=%errorlevel%"
if not "%devExit%"=="0" (
  echo [오류] 개발 서버를 실행하지 못했습니다. 위 오류와 포트 5174 사용 여부를 확인하세요.
)

pause
popd
exit /b %devExit%
