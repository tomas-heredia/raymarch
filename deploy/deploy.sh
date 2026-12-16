#!/bin/bash
# Punto de entrada del deploy (mismo esquema que Sistema-Gabriela-Mistral): trae el código y
# delega en run-deploy.sh. Están separados para que el "git checkout" no reescriba el script
# que bash está ejecutando en ese momento.
#
# Uso normal:      ./deploy.sh                 -> toma origin/main
# Volver atrás:    ./deploy.sh <commit-o-tag>  -> publica ese punto exacto
set -euo pipefail

REF="${1:-origin/main}"
APP_DIR="$HOME/isocero/app"

cd "$APP_DIR"

echo "==> Trayendo el código más nuevo del repo"
git fetch origin

echo "==> Parándome en: $REF"
git checkout --detach "$REF"

exec "$APP_DIR/deploy/run-deploy.sh"
