@echo off
rem Double-click to start Meshy. The first time, this also installs it, which needs the internet.
title Meshy - keep this window open
cd /d "%~dp0"
.venv\Scripts\python -c "import fastapi, meshcore, uvicorn" >nul 2>&1
if errorlevel 1 (
  echo Installing Meshy. This happens once and needs the internet...
  py -3 -m venv .venv 2>nul || python -m venv .venv
  .venv\Scripts\python -m pip install --quiet --disable-pip-version-check -r requirements.txt
  if errorlevel 1 (
    echo.
    echo Meshy could not be installed. It needs Python 3.11 or newer, and the internet this once.
    start "" notepad "%~dp0help.txt"
    pause
    exit /b 1
  )
  if not exist config.toml copy config.example.toml config.toml >nul
  echo Windows will now ask for permission. Choose Yes, so that phones at home can use Meshy.
  call "%~dp0allow-phones.bat"
)
if not exist config.toml copy config.example.toml config.toml >nul
echo Meshy is starting. Keep this window open: closing it stops Meshy.
.venv\Scripts\python -m meshy --open
if errorlevel 1 (
  echo.
  echo Meshy stopped because of a problem. Help is opening in another window.
  start "" notepad "%~dp0help.txt"
  pause
)
