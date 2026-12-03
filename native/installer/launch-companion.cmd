@echo off
setlocal
set SCRIPT_DIR=%~dp0
for %%I in ("%SCRIPT_DIR%..\..") do set REPO_ROOT=%%~fI
set PYTHONPATH=%REPO_ROOT%
python -u -m native.companion.companion %*
