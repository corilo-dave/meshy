@echo off
rem Downloads the maps, about 500 MB. Run it once, while there is internet.
cd /d "%~dp0"
set PY=.venv\Scripts\python
if exist python\python.exe set PY=python\python
echo Downloading the maps. This can take a while. Keep this window open.
%PY% -m tools.get_maps
if errorlevel 1 (echo That did not work. Is there internet? Try again later.) else (echo Done. Start Meshy again to see them.)
pause
