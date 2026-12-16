#!/bin/bash
# El trabajo real del deploy. deploy.sh ya dejó el repo en el commit correcto.
# Sin base de datos ni secretos: construir la imagen y actualizar el stack.
set -euo pipefail

APP_DIR="$HOME/isocero/app"
DEPLOY_DIR="$APP_DIR/deploy"
STACK_NAME="isocero"

# Dirección pública. Por defecto, un subdominio de sslip.io que apunta a la IP del VPS
# (HTTPS gratis sin comprar dominio). Con dominio propio: ISOCERO_HOST=isocero.midominio.com ./deploy.sh
export ISOCERO_HOST="${ISOCERO_HOST:-isocero.76-13-166-178.sslip.io}"

cd "$APP_DIR"

# Etiqueta con el commit exacto: con un tag fijo, Swarm no reinicia el contenedor.
export ISOCERO_IMAGE_TAG=$(git rev-parse --short HEAD)
IMAGE="isocero-web:$ISOCERO_IMAGE_TAG"

echo "==> Build de la imagen ($IMAGE)"
docker build -t "$IMAGE" -f Dockerfile .

# "docker stack deploy" no sustituye ${VARIABLES} de forma confiable: se resuelven con envsubst.
echo "==> Desplegando el stack en https://$ISOCERO_HOST"
envsubst '$ISOCERO_IMAGE_TAG $ISOCERO_HOST' < "$DEPLOY_DIR/docker-stack.yml" > /tmp/isocero-stack.resolved.yml
docker stack deploy -c /tmp/isocero-stack.resolved.yml "$STACK_NAME" --resolve-image never
rm -f /tmp/isocero-stack.resolved.yml

echo "==> Listo. Estado del servicio:"
docker stack services "$STACK_NAME"

# Se queda con las últimas 5 imágenes, para poder volver atrás sin llenar el disco.
docker images "isocero-web" --format '{{.Tag}} {{.ID}}' \
    | tail -n +6 \
    | awk '{print $2}' \
    | xargs -r docker rmi 2>/dev/null || true
