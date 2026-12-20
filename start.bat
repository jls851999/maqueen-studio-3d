@echo off
title Maqueen Studio 3D - Serveur Local
echo Lancement de Maqueen Studio 3D sur http://127.0.0.1:8080
echo Appuyez sur Ctrl+C pour arreter le serveur.
start "" http://127.0.0.1:8080
python -m http.server 8080 --bind 127.0.0.1
if errorlevel 1 (
    py -m http.server 8080 --bind 127.0.0.1
)
pause
