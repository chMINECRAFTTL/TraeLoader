@echo off
chcp 65001 >nul
where node >nul 2>nul
if errorlevel 1 (
  echo [TraeLoader] 未检测到 Node.js，请先安装：https://nodejs.org/
  pause
  exit /b 1
)
node "%~dp0src\manager.cjs" inject %*
if errorlevel 1 goto :end
node "%~dp0src\manager.cjs" autostart on
:end
echo.
pause
