@echo off
chcp 65001 >nul
setlocal DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
set "AG_UV=%USERPROFILE%\.local\bin\uv.exe"
if not exist "%AG_UV%" set "AG_UV=uv"
set "PYTHONIOENCODING=utf-8"
"%AG_UV%" run antigravity-zh build --output "%~dp0antigravity-2.39.0-zh-cn.asar"
set "AG_RC=%ERRORLEVEL%"
popd
pause
exit /b %AG_RC%
