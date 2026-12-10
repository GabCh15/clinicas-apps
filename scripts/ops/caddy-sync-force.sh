#!/usr/bin/env bash
# Aplica deploy/caddy/Caddyfile aunque eso BORRE hosts del servidor.
#
# `caddy-sync` aborta si el servidor sirve un host que el repo no declara: es la
# guarda anti-borrado accidental. Cuando el borrado es deliberado (la limpieza
# de los hosts `prueba-*` que quedaron de la migración al VPS), esta tarea lo
# hace explícito:
#
#   1. Calcula los hosts que van a desaparecer (los que el servidor sirve y el
#      archivo del repo ya no declara) y los imprime ANTES de tocar nada.
#   2. Aborta si alguno de esos hosts no es `prueba-*`: fuera de la limpieza de
#      pruebas, un borrado nunca es automático.
#   3. Aplica igual que `caddy-sync`: respaldo, validación, recarga y
#      restauración del respaldo si el archivo nuevo no valida.
#
# Corre en el RUNNER, no en el servidor: `ops.yml` deja armado `$SSH`.

set -euo pipefail

if [ -z "${SSH:-}" ]; then
  echo "falta la variable SSH: esta tarea la lanza ops.yml" >&2
  exit 1
fi

if [ ! -f deploy/caddy/Caddyfile ]; then
  echo "falta deploy/caddy/Caddyfile"
  exit 1
fi

# shellcheck source=scripts/ops/caddy-hosts.sh
. scripts/ops/caddy-hosts.sh

NUEVOS="$(hostnames < deploy/caddy/Caddyfile || true)"
ACTUAL="$($SSH 'sudo cat /etc/caddy/Caddyfile' | hostnames || true)"
if [ -z "$ACTUAL" ]; then
  echo "no se pudo leer /etc/caddy/Caddyfile del servidor: no se toca nada"
  exit 1
fi

# Lo que el servidor sirve y el repo ya no declara: eso es lo que se va a borrar.
BORRADOS="$(comm -13 <(printf '%s\n' "$NUEVOS") <(printf '%s\n' "$ACTUAL") || true)"
if [ -n "$BORRADOS" ]; then
  echo "estos hosts se van a ELIMINAR del servidor:"
  printf '  %s\n' $BORRADOS
  # Lista cerrada: los hosts `prueba-*` de la migración y las clínicas que
  # salieron del desarrollo activo (ver scripts/ops/retirar-clinicas.sh).
  # `fades` es la app; el sitio SEO `clinicafades.es` sigue vigente porque es otro
  # despliegue (`/srv/otros/fades`) y no está en esta lista.
  RETIRADOS='^(sanchez-arranz|dentalara|fades)\.publiparadentistas\.com$'
  INTOCABLES="$(printf '%s\n' $BORRADOS | grep -Ev '^prueba-' | grep -Ev "$RETIRADOS" || true)"
  if [ -n "$INTOCABLES" ]; then
    echo "aborta: sólo se borran hosts prueba-* y las clínicas retiradas, y estos no son ninguna de las dos cosas:"
    printf '  %s\n' $INTOCABLES
    echo "agrégalos a deploy/caddy/Caddyfile (o quítalos del servidor a mano) y vuelve a lanzar; no se tocó nada"
    exit 1
  fi
else
  echo "no hay hosts que eliminar: el repo ya declara todos los hosts del servidor"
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
