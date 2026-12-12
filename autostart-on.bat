@echo off
chcp 65001 >nul
node "%~dp0src\manager.cjs" autostart on %*
echo.
pause
