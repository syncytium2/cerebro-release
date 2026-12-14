@echo off
rem Start the cerebro app on this computer: a local server for the app in this folder, and the browser.
rem Needs Python 3 or Node. Nothing is installed and nothing is uploaded.
cd /d "%~dp0"
where py >nul 2>nul && (py -3 serve.py %* & goto :eof)
where python >nul 2>nul && (python serve.py %* & goto :eof)
where node >nul 2>nul && (node serve.mjs %* & goto :eof)
echo cerebro needs Python 3 (python.org) or Node (nodejs.org) on this computer to start. Neither was found.
pause
