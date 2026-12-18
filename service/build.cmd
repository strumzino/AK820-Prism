@echo off
setlocal
call "%~1" >nul
if errorlevel 1 exit /b 1
cl /nologo /std:c++17 /EHsc /O2 /MT /W4 service\host.cpp /Fo"%~2\host.obj" /Fe"%~2\PrismLighting.exe" /link /SUBSYSTEM:WINDOWS user32.lib shell32.lib hid.lib cfgmgr32.lib
if errorlevel 1 exit /b 1
cl /nologo /std:c++17 /EHsc /O2 /MT /W4 service\engine_test.cpp /Fo"%~2\engine_test.obj" /Fe"%~2\engine_test.exe"
exit /b %errorlevel%
