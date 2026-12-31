@echo off
rem Double-click to start Meshy. The download has its own Python in the folder "python". A copy
rem of the repository uses the PC's Python, and installs what it needs the first time.
title Meshy - keep this window open
cd /d "%~dp0"
if not exist meshy\__main__.py (
  echo Meshy is still inside the ZIP file. Close this window, right-click the ZIP file,
  echo choose Extract All, and then double-click start.bat in the new folder.
  pause
  exit /b 1
)
set PY=.venv\Scripts\python
if exist python\python.exe (
  set PY=python\python
  if not exist config.toml call :phones
  goto run
)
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
  call :phones
)
:run
if not exist config.toml copy config.example.toml config.toml >nul
echo Meshy is starting. Keep this window open: closing it stops Meshy.
%PY% -m meshy --open
rem After an update, swap.py puts the old version back.
if errorlevel 1 if defined MESHY_UPDATED exit /b 1
rem 3: another copy is running already. Its words must stay in sight.
if errorlevel 3 (
  pause
  exit /b
)
if errorlevel 1 (
  echo.
  echo Meshy stopped because of a problem. Help is opening in another window.
  start "" notepad "%~dp0help.txt"
  pause
)
exit /b

:phones
if not exist config.toml copy config.example.toml config.toml >nul
echo Windows will now ask for permission. Choose Yes, so that phones at home can use Meshy.
call "%~dp0allow-phones.bat"
exit /b
