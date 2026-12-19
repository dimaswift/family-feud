@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "EXE_NAME=100 к Одному.exe"
echo Сборка «%EXE_NAME%»...
C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /codepage:65001 /target:winexe /win32icon:app.ico /resource:app.ico,AppIcon.ico /out:"%EXE_NAME%" Launcher.cs /reference:System.Windows.Forms.dll,System.Drawing.dll,System.dll,System.Core.dll
if %errorlevel% equ 0 (
    echo [OK] «%EXE_NAME%» собран.
) else (
    echo [ОШИБКА] Сборка не удалась.
)
pause
