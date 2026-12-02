@echo off
rem Double-click to open the Transit control panel (http://localhost:8181).
rem Close this window or press Ctrl+C to stop the panel and every service it started.
cd /d "%~dp0"
node control-panel\server.js --open
pause
