@echo off
rem Starts InterviewAssistance: the local server (for signing in), then the desktop app. Quitting the app stops the
rem server again, if this started it.
rem   InterviewAssistance.vbs   for calls: no windows at all, so a screen share shows nothing of it
rem   run.bat                   the same, after this window shows for a moment
rem   run.bat console           the app's log in this window and the server's in a minimised one, for troubleshooting
rem   run.bat demo              a scripted call, with the log in this window
rem   run.bat server            only the server, in this window, until you close it (http://localhost:8787)
rem Without windows, the logs are logs\launcher.log and logs\server.log, and only a problem that stops the app shows
rem a message.
setlocal
cd /d "%~dp0"

rem No option: start again with no windows. -WindowStyle Hidden also hides this window until it closes.
if "%~1"=="" (
  powershell -NoProfile -WindowStyle Hidden -Command "Start-Process cmd -ArgumentList '/c .\run.bat hidden' -WindowStyle Hidden"
  exit /b 0
)
if /i "%~1"=="hidden" (
  if not exist logs\ mkdir logs
  call :launch hidden > logs\launcher.log 2>&1
  exit /b
)
call :launch %1
exit /b


:launch
set "MODE=%~1"
where node >nul 2>&1
if errorlevel 1 (
  call :fail "Node.js isn't installed. Install Node.js 24 from https://nodejs.org, then start InterviewAssistance again."
  exit /b 1
)

if exist node_modules\electron\dist\electron.exe goto installed
rem Setting up takes minutes and is worth watching, so it gets a window even when started without one.
if /i "%MODE%"=="hidden" (
  start "InterviewAssistance setup" cmd /c .\run.bat console
  exit /b 0
)
if not exist node_modules\ (
  echo First run: installing dependencies. This takes a few minutes.
  call npm install
  if errorlevel 1 goto install_failed
)
if not exist node_modules\electron\dist\electron.exe (
  echo Downloading Electron...
  node node_modules\electron\install.js
  if errorlevel 1 goto install_failed
)
:installed

if /i "%MODE%"=="server" goto server_only

set "SERVER_PID="
if not exist apps\server\.env (
  echo No apps\server\.env, so no server: the app runs in developer mode, with the keys in apps\desktop\.env.
  goto app
)
netstat -ano | findstr /r /c:":8787 .*LISTENING" >nul
if not errorlevel 1 (
  echo The server is already running on http://localhost:8787.
  goto app
)
echo Starting the server on http://localhost:8787 ...
rem Started through PowerShell for its process ID, so quitting can stop exactly this server and what it runs.
if /i "%MODE%"=="hidden" goto server_hidden
rem /k keeps its window open if the server fails, to show why.
for /f %%p in ('powershell -NoProfile -Command "(Start-Process cmd -ArgumentList '/k title InterviewAssistance server & npm run dev -w apps/server' -WindowStyle Minimized -PassThru).Id"') do set "SERVER_PID=%%p"
goto server_started
:server_hidden
for /f %%p in ('powershell -NoProfile -Command "(Start-Process cmd -ArgumentList '/c npm run dev -w apps/server >logs\server.log 2>&1' -WindowStyle Hidden -PassThru).Id"') do set "SERVER_PID=%%p"
:server_started
if not defined SERVER_PID (
  echo The server couldn't be started.
  goto app
)
powershell -NoProfile -Command "for ($i = 0; $i -lt 40; $i++) { try { if ((Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://localhost:8787/health).StatusCode -eq 200) { exit 0 } } catch {}; Start-Sleep -Milliseconds 500 }; exit 1"
rem If it didn't start, the app still does: its panel says when signing in fails.
if errorlevel 1 (
  echo The server didn't start: see its window, or logs\server.log.
) else (
  echo The server is ready.
)

:app
echo Starting the app. Quit it from the tray icon or Settings.
if /i "%MODE%"=="demo" (call npm run dev:demo) else (call npm run dev)
set "EXIT_CODE=%errorlevel%"
if defined SERVER_PID (
  echo Stopping the server...
  taskkill /pid %SERVER_PID% /t /f >nul 2>&1
)
if not "%EXIT_CODE%"=="0" (
  call :fail "InterviewAssistance stopped with an error."
  exit /b 1
)
exit /b 0

:server_only
if not exist apps\server\.env (
  call :fail "There's no apps\server\.env: copy apps\server\.env.example to it and add the keys first."
  exit /b 1
)
echo Starting the server on http://localhost:8787. Close this window to stop it.
call npm run dev -w apps/server
exit /b

:install_failed
call :fail "Installing failed: see the messages above."
exit /b 1


rem Reports a problem: in the window, or in a message box when there's no window.
:fail
echo %~1
if /i not "%MODE%"=="hidden" (
  echo.
  pause
  exit /b 1
)
set "IA_MESSAGE=%~1 The details are in %CD%\logs\launcher.log."
powershell -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show($env:IA_MESSAGE, 'InterviewAssistance', 'OK', 'Error', 'Button1', 'DefaultDesktopOnly')"
exit /b 1
