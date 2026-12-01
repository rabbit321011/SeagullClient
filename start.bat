@echo off
cd /d "%~dp0"
set "ELEC=%~dp0node_modules\electron\dist\electron.exe"
if exist "%ELEC%" (
  start "" "%ELEC%" "%~dp0"
) else (
  start "" /B cmd /c "pnpm start"
)
