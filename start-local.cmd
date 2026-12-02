@echo off
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0local-service.ps1" -Action Start -OpenBrowser
if errorlevel 1 pause
