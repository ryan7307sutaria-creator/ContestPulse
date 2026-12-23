@echo off
setlocal
cd /d "%~dp0"
set PORT=4317
node server.mjs --open
if errorlevel 1 pause
