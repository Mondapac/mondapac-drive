@echo off
rem Mondapac Drive (local development only): double-click to show the dev seed admin's email,
rem password and current authenticator code. A new code appears every 30 s and is copied to the
rem clipboard; close the window or press Ctrl+C to stop. Another Market: totp.cmd --market ZZ
rem Needs run-local.cmd (or pnpm dev:seed) to have run once. See scripts\dev-totp.mjs.
setlocal
chcp 65001 >nul
node "%~dp0scripts\dev-totp.mjs" --watch --copy %*
if errorlevel 1 pause
endlocal
