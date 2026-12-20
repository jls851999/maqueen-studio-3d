#!/usr/bin/env bash
# Lanceur 1-clic pour Maqueen Studio 3D (serveur HTTP local requis pour l'API postMessage MakeCode)
PORT="${1:-8080}"
echo "🚀 Lancement de Maqueen Studio 3D sur http://localhost:${PORT}"
echo "   Appuyez sur Ctrl+C pour arrêter le serveur."
python3 -m http.server "${PORT}" --bind 127.0.0.1
