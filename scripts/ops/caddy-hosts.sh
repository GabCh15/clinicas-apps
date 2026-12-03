#!/usr/bin/env bash
# Utilidades compartidas por las tareas que hablan de hosts de Caddy.
#
# Vive aparte porque `caddy-sync` (estricta: nunca borra un host) y
# `caddy-sync-force` (borra sólo hosts de prueba, a propósito y avisando) tienen
# que leer el Caddyfile exactamente igual: si las dos listas se calcularan con
# dos `sed` distintos, la comparación diría que sobra o falta un host donde no
# lo hay. Se consume con `source`; el `set -euo pipefail` lo pone el script que
# la consume, no este archivo.

# Hosts de un Caddyfile: uno por línea, sin comas ni esquema, ordenados.
# Incluye el listener `:80` (que no tiene nombre) para que la comparación entre
# repo y servidor no lo tome por un host nuevo.
hostnames() {
  sed -n 's/^\([^[:space:]#][^{]*\){[[:space:]]*$/\1/p' \
    | tr ',' '\n' \
    | sed 's/^[[:space:]]*//; s/[[:space:]]*$//; s#^https\?://##' \
    | grep -E '^[A-Za-z0-9][A-Za-z0-9.-]*$|^:[0-9]+$' \
    | sort -u
}
