@echo off
title AgroSync Server
echo.
echo  ==========================================
echo   AgroSync Production Manager v1.0
echo  ==========================================
echo.
echo  Starting server...
echo.
node server/index.js
echo.
echo  Server stopped. Press any key to exit.
pause > nul
