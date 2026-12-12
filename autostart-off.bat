@echo off
chcp 65001 >nul
node "%~dp0src\manager.cjs" autostart off
echo.
pause
