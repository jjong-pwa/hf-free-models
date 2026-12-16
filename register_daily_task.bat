@echo off
chcp 65001 >nul
REM 매일 오전 7시에 모델 정보를 자동 수집하도록 Windows 작업 스케줄러에 등록합니다.
set "DIR=%~dp0"
set "DIR=%DIR:~0,-1%"
set "PY=python"
where py >nul 2>nul && set "PY=py -3"
schtasks /Create /F /SC DAILY /ST 07:00 /TN "HFFreeModelsCollect" /TR "cmd /c cd /d \"%DIR%\" && %PY% run_local.py --collect --no-serve"
if %errorlevel%==0 (echo 등록 완료: 매일 오전 7시에 수집합니다. 해제하려면 unregister_daily_task.bat 실행) else (echo 등록 실패)
pause
