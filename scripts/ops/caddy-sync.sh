#!/usr/bin/env bash
# Aplica deploy/caddy/Caddyfile (la fuente de verdad versionada) a
# /etc/caddy/Caddyfile. Idempotente: si el archivo ya es el mismo no se escribe
# ni se recarga; si el nuevo valida se aplica y se recarga; si no valida se
# descarta y queda el respaldo.
#
# Nunca quita hosts en silencio: si el servidor sirve un host que el archivo del
# repo no declara, la tarea se para ANTES de tocar nada y los imprime, para que
# se agreguen al repo (o se quiten a mano). No imprime valores de secretos: aquí
# no hay ninguno.
#
# Corre en el RUNNER, no en el servidor: compara el archivo del repo con el del
# VPS y sólo manda lo que cambia. `ops.yml` deja armado el comando en $SSH.

set -euo pipefail

if [ -z "${SSH:-}" ]; then
  echo "falta la variable SSH: esta tarea la lanza ops.yml" >&2
  exit 1
fi

if [ ! -f deploy/caddy/Caddyfile ]; then
  echo "falta deploy/caddy/Caddyfile"
  exit 1
fi

hostnames() {
  sed -n 's/^\([^[:space:]#][^{]*\){[[:space:]]*$/\1/p' \
    | tr ',' '\n' \
    | sed 's/^[[:space:]]*//; s/[[:space:]]*$//; s#^https\?://##' \
    | grep -E '^[A-Za-z0-9][A-Za-z0-9.-]*$|^:[0-9]+$' \
    | sort -u
}

NUEVOS="$(hostnames < deploy/caddy/Caddyfile || true)"
ACTUAL="$($SSH 'sudo cat /etc/caddy/Caddyfile' | hostnames || true)"
if [ -z "$ACTUAL" ]; then
  echo "no se pudo leer /etc/caddy/Caddyfile del servidor: no se toca nada"
  exit 1
fi

FALTAN="$(comm -13 <(printf '%s\n' "$NUEVOS") <(printf '%s\n' "$ACTUAL") || true)"
if [ -n "$FALTAN" ]; then
  echo "el Caddyfile del repo no declara estos hosts, que el servidor SÍ sirve:"
  printf '  %s\n' $FALTAN
  echo "agrégalos a deploy/caddy/Caddyfile (o quítalos del servidor a mano) y vuelve a lanzar; no se tocó nada"
  exit 1
fi

LOCAL_SHA="$(sha256sum deploy/caddy/Caddyfile | cut -d' ' -f1)"
REMOTE_SHA="$($SSH 'sudo sha256sum /etc/caddy/Caddyfile' | cut -d' ' -f1 || true)"
if [ -z "$REMOTE_SHA" ]; then
  echo "no se pudo leer el sha256 del servidor: no se toca nada"
  exit 1
fi
if [ "$LOCAL_SHA" = "$REMOTE_SHA" ]; then
  echo "el Caddyfile ya está igual ($LOCAL_SHA): no se escribe ni se recarga"
  exit 0
fi

RESPALDO="/etc/caddy/Caddyfile.bak.$(date +%Y%m%d%H%M%S)"
$SSH "sudo cp -p /etc/caddy/Caddyfile \"$RESPALDO\""
$SSH 'sudo tee /etc/caddy/Caddyfile.nuevo >/dev/null' < deploy/caddy/Caddyfile
if $SSH 'sudo caddy validate --config /etc/caddy/Caddyfile.nuevo --adapter caddyfile'; then
  $SSH "sudo mv /etc/caddy/Caddyfile.nuevo /etc/caddy/Caddyfile && sudo systemctl reload caddy && sleep 2 && systemctl is-active caddy && echo 'Caddyfile aplicado y Caddy recargado (respaldo en $RESPALDO)'"
else
  $SSH "sudo rm -f /etc/caddy/Caddyfile.nuevo; sudo cp -p \"$RESPALDO\" /etc/caddy/Caddyfile; echo 'no valida: respaldo restaurado, Caddy sin recargar'"
  exit 1
fi
