@echo off
rem Simpl helper launcher. Chrome needs an .exe or .bat to start a native messaging host.
powershell.exe -NoProfile -NonInteractive -Sta -ExecutionPolicy Bypass -File "%~dp0simpl-ytdl-host.ps1" %*
