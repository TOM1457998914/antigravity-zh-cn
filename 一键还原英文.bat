@echo off
chcp 65001 >nul
setlocal DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
set "AG_UV=%USERPROFILE%\.local\bin\uv.exe"
if not exist "%AG_UV%" set "AG_UV=uv"
set "PYTHONIOENCODING=utf-8"
set "AG_TARGET=%~1"
if not defined AG_TARGET goto prompt
rem Keep a trailing backslash from escaping the closing quote in argv.
if "%AG_TARGET:~-1%"=="\" set "AG_TARGET=%AG_TARGET%."
"%AG_UV%" run antigravity-zh restore --interactive --app-dir="%AG_TARGET%"
goto done

:prompt
"%AG_UV%" run antigravity-zh restore --interactive

:done
set "AG_RC=%ERRORLEVEL%"
popd
pause
exit /b %AG_RC%
