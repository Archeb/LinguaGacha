@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if /i "%PROCESSOR_ARCHITECTURE%"=="AMD64" set "arch=x64"
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" set "arch=arm64"
set "PATH=%CD%\build\dev-tools\node_modules\node-win-%arch%\bin;%PATH%"
node -e "process.exit(Number(process.versions.node.split('.')[0] !== '26'))" 2>nul
if errorlevel 1 (
    echo Preparing local Node.js 26...
    call npm.cmd install --prefix build\dev-tools --no-audit --no-fund --ignore-scripts node-win-%arch%@26 || goto failed
)
if not exist node_modules\.bin\electron-vite.cmd (
    call npm.cmd ci --include=optional || goto failed
)
node node_modules\npm\bin\npm-cli.js run dev
if not errorlevel 1 exit /b 0
:failed
echo Development launch failed. See the messages above.
pause
exit /b 1
