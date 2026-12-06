@echo off
rem Mondapac Drive: double-click to pull the latest main and run the whole stack locally.
rem Options are passed on, for example: run-local.cmd -Stop   or   run-local.cmd -Reset
rem See scripts\run-local.ps1.
setlocal
where pwsh >nul 2>nul
if %errorlevel%==0 (set "PS=pwsh") else (set "PS=powershell")
%PS% -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\run-local.ps1" %*
if errorlevel 1 pause
endlocal
