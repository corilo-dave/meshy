@echo off
rem Lets phones on your own network open Meshy. Windows asks for permission, once.
cd /d "%~dp0"
fltmc >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -Wait -Verb RunAs -FilePath '%~f0'"
  exit /b
)
set PORT=8080
set PY=.venv\Scripts\python
if exist python\python.exe set PY=python\python
for /f %%p in ('%PY% -c "import pathlib, meshy.config as c; print(c.load(pathlib.Path('config.toml')).web.port)"') do set PORT=%%p
for /f "delims=" %%p in ('%PY% -c "import sys; print(sys._base_executable)"') do set PROGRAM=%%p
rem If someone once pressed Cancel when Windows asked about Python, that still blocks phones.
powershell -NoProfile -Command "Get-NetFirewallApplicationFilter -Program $env:PROGRAM -ErrorAction SilentlyContinue | Get-NetFirewallRule | Where-Object { $_.Direction -eq 'Inbound' -and $_.Action -eq 'Block' } | Remove-NetFirewallRule; Get-NetFirewallRule -DisplayName 'Meshy phones' -ErrorAction SilentlyContinue | Remove-NetFirewallRule; New-NetFirewallRule -DisplayName 'Meshy phones' -Direction Inbound -Protocol TCP -LocalPort $env:PORT -RemoteAddress LocalSubnet -Action Allow -ErrorAction Stop | Out-Null"
if errorlevel 1 (
  echo That did not work. Phones may not be able to open Meshy.
) else (
  echo Done. Phones on your own network can now open Meshy.
)
timeout /t 6
