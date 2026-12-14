@echo off
setlocal
chcp 65001 >nul
title 追风小熊 · Bear and Breeze
cd /d "%~dp0"

if not exist "serve.mjs" (
  echo.
  echo   [!] serve.mjs was not found. Please extract the WHOLE bear-bike folder first,
  echo       then double-click start.bat again.
  echo   [!] 没有找到 serve.mjs，请先把整个 bear-bike 文件夹完整解压，再双击 start.bat。
  echo.
  pause
  exit /b 1
)

set "NODE_EXE="
where node >nul 2>nul && set "NODE_EXE=node"
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_EXE if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles(x86)%\nodejs\node.exe"

if not defined NODE_EXE (
  echo.
  echo   Node.js was not found. Please install Node.js 18 or newer from https://nodejs.org
  echo   没有找到 Node.js。请先安装 Node.js 18 或更新版本，再重新双击 start.bat。
  echo.
  start "" "https://nodejs.org"
  pause
  exit /b 1
)

echo.
echo   正在为小熊打气并启动本地小站，浏览器会自动打开...
echo.
"%NODE_EXE%" serve.mjs
echo.
echo   本地小站已停止。
echo   If the browser did not open, copy the address printed above into your browser.
echo.
pause
