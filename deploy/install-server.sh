#!/bin/bash
# Preparación ÚNICA del servidor: clona el repo y deja los scripts ejecutables.
# Después de esto, cada publicación es: ~/isocero/app/deploy/deploy.sh
set -euo pipefail

BASE_DIR="$HOME/isocero"
REPO_URL="https://github.com/tomas-heredia/raymarch.git"

mkdir -p "$BASE_DIR"

if [ ! -d "$BASE_DIR/app" ]; then
    git clone "$REPO_URL" "$BASE_DIR/app"
fi

chmod +x "$BASE_DIR/app/deploy/"*.sh

echo "Listo. Para publicar: $BASE_DIR/app/deploy/deploy.sh"
