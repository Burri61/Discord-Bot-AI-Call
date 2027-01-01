@echo off
cd /d "%~dp0"
runtime\node.exe scripts\portable.js
if errorlevel 1 pause
