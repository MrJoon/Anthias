@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0" || exit /b 1
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 24+ / Node.js 24 이상을 설치하세요. https://nodejs.org/en/download
  pause
  exit /b 1
)
node.exe start.mjs
if errorlevel 1 pause
