@echo off
rem Doble clic: levanta el servidor local (si hace falta) y abre el editor.
rem "run.bat --no-abrir" hace lo mismo sin abrir el navegador.
setlocal
cd /d "%~dp0"
set "PORT=8765"

:buscar
set "URL=http://127.0.0.1:%PORT%/index.html"
call :es_editor
if not errorlevel 1 goto abrir
rem Si otro programa usa el puerto, probar el siguiente. curl: 7 y 28 = nadie responde.
curl.exe -s -o nul --connect-timeout 1 --max-time 3 "%URL%"
if %errorlevel%==7 goto levantar
if %errorlevel%==28 goto levantar
set /a PORT+=1
if %PORT% gtr 8775 goto sin_puerto
goto buscar

:levantar
echo Levantando el servidor en el puerto %PORT%...
rem Se ejecuta de verdad: el "python" de la Microsoft Store existe pero no anda.
set "PY="
python -c "" >nul 2>nul && set "PY=python"
if not defined PY py -3 -c "" >nul 2>nul && set "PY=py -3"
if defined PY goto con_python
where php >nul 2>nul && goto con_php
goto sin_servidor

:con_python
rem El tipo de .js se fija a mano: en algunos Windows el registro lo da como text/plain y los modulos no cargan.
start "Isocero - servidor (cerrar para apagar)" /min %PY% -c "import http.server as h; H=h.SimpleHTTPRequestHandler; H.extensions_map['.js']='text/javascript'; h.ThreadingHTTPServer(('127.0.0.1',%PORT%),H).serve_forever()"
goto esperar

:con_php
start "Isocero - servidor (cerrar para apagar)" /min php -S 127.0.0.1:%PORT%

:esperar
set /a INTENTOS=0
:reintentar
call :es_editor
if not errorlevel 1 goto abrir
set /a INTENTOS+=1
if %INTENTOS% geq 15 goto no_arranco
ping -n 2 127.0.0.1 >nul
goto reintentar

:abrir
echo Editor en %URL%
if /i not "%~1"=="--no-abrir" start "" "%URL%"
exit /b 0

:es_editor
curl.exe -s --connect-timeout 1 --max-time 3 "%URL%" 2>nul | findstr /c:"<title>Isocero" >nul
exit /b %errorlevel%

:sin_puerto
echo No hay un puerto libre entre 8765 y 8775.
pause
exit /b 1

:sin_servidor
echo No se encontro Python ni PHP. Instala Python desde https://www.python.org/downloads/
echo (marca "Add python.exe to PATH") y volve a abrir run.bat.
pause
exit /b 1

:no_arranco
echo El servidor no respondio en %URL%.
pause
exit /b 1
