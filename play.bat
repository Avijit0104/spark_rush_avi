@echo off
rem Starts Spark Rush on this PC. Uses Node if you have it, otherwise the copy inside VS Code.
cd /d "%~dp0"
where node >nul 2>nul && (node server\dev.mjs %* & exit /b)
set ELECTRON_RUN_AS_NODE=1
set "CODE=%LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe"
if not exist "%CODE%" (echo Please install Node.js from nodejs.org, then run this again. & pause & exit /b 1)
"%CODE%" server\dev.mjs %*
